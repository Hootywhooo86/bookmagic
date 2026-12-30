// The "Ready to write" bar above every page of a book: which of the next chapters has all the AI needs, and the next
// two or three things worth doing, with a link to each. What counts is worked out in ready.js.
// The AI can draft what is missing from everything already entered. A draft only ever goes into an empty box or an
// empty scene card, and only after the author says yes. It can also look for plot holes across the chapters shown.
import { state, $, esc, go, project, toast, touch, hooks, plain } from './app.js';
import { chapterSaid, findChapter, findScene, htmlToText, sayTags, tagReader, uid } from './store.js';
import { completeJson, pickModel } from './ai.js';
import { bookSystem, wholeBook } from './prompts.js';
import { chaptersOf } from './relations.js';
import { hasPlan, layerRows } from './couples.js';
import { personNamed, pickTeller, povCast, povStyle } from './pov.js';
import { holdTellers } from './povview.js';
import { applyChanges, cardsNow, cleanChanges } from './cardchanges.js';
import { cardsMatch } from './chapterwish.js';
import { autoMomentsText, dressCard, list, pictureFor, showChapter } from './chapterplan.js';
import { openFold } from './fold.js';
import { NEXT, andList, grouped, readiness, scopeOf } from './ready.js';

const BATCH = 5; // chapters drafted in one go
// Per book, while the app is open: what the AI is busy with, and drafts waiting for a yes.
const B = p => ((state.ui.ready ||= {})[p.id] ||= { open: false, busy: '', draft: null, holes: null });
const upper = s => s[0].toUpperCase() + s.slice(1);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const missing = () => new Set(now?.must.flatMap(x => x.key) || []);
let now = null, nowFor = '';

// ---------- the bar ----------
function line(r) {
  const every = r.must.filter(x => !x.chapters.length);
  if (every.length) return `<b>Before you write:</b> ${esc(andList(grouped(every).slice(0, 2).map(x => x.short)))}${every.length > 2 ? ', and a little more' : ''}.`;
  const ready = r.chapters.filter(c => !c.needs.length), wait = r.chapters.find(c => c.needs.length);
  const a = !ready.length ? '' : ready.length > 4 ? `${ready.length} chapters are ready to write.` : `${upper(andList(ready.map(c => c.said)))} ${ready.length === 1 ? 'is' : 'are'} ready to write.`;
  const b = wait ? `${upper(wait.said)} still needs: ${esc(wait.needs.length > 2 ? `${wait.needs.slice(0, 2).map(x => x.short).join(', ')} and more` : andList(wait.needs.map(x => x.short)))}.` : '';
  return `${ready.length ? '<span class="good" aria-hidden="true">✓</span> ' : ''}${a} ${b}`;
}
/** Placed under the top bar by main.js, on every page of a book. */
export const readyBar = () => '<div id="ready" class="ready" hidden></div>';

function draw(p) {
  const el = $('#ready');
  if (!el) return;
  const r = now, s = B(p);
  el.hidden = !r.chapters.length;
  if (el.hidden) return;
  const n = grouped(r.must).length;
  const at = el.contains(document.activeElement) ? document.activeElement : null;
  const id = at?.id, pos = at?.selectionStart, top = $('.ready-panel')?.scrollTop;
  el.innerHTML = `<div class="ready-line"><span class="ready-says" role="status">${line(r)}</span><button class="link-btn" data-ready="open" aria-expanded="${s.open}" aria-controls="ready-panel">${s.open ? 'Close' : s.draft || s.holes ? 'Look at the draft' : n ? `Show what's left (${n})` : 'Show more'}</button></div>${s.open ? panel(p, r, s) : ''}`;
  if (top) $('.ready-panel').scrollTop = top;
  const again = id && document.getElementById(id);
  if (again) { again.focus({ preventScroll: true }); try { again.setSelectionRange(pos, pos); } catch { /* not a text box */ } }
}

const STAR = '<span class="must">*</span>';
function row(p, x, s, { must = true } = {}) {
  const more = x.all.length - 1, k = esc(x.keys.join(' '));
  const label = !more ? x.label : `${andList(x.all.slice(0, 4).map(y => upper(chapterSaid(chaptersOf(p), y.ch))))}${more > 3 ? ` and ${more - 3} more` : ''}: ${x.short}`;
  const act = x.draft === 'pov' ? `<button class="btn btn-outline sm" data-ready="pov" data-keys="${k}">${esc(povNames(p, x))}</button>`
    : x.draft ? `<button class="btn btn-outline sm" data-ready="draft" data-keys="${k}" ${s.busy ? 'disabled' : ''}>${s.busy === x.key ? 'Drafting…' : more >= BATCH ? `Draft the first ${BATCH} for me` : 'Draft it for me'}</button>` : '';
  return `<li><div class="grow"><b>${esc(label)}</b>${must ? ` ${STAR}` : ''}<div class="small muted">${esc(x.why)}</div></div>
      <div class="ready-acts">${act}<button class="link-btn" data-ready="go" data-key="${esc(x.key)}">Fill it in</button><button class="link-btn muted" data-ready="skip" data-keys="${k}">Not for this book</button></div></li>`;
}
function panel(p, r, s) {
  const must = grouped(r.must), better = grouped(r.better), top = must.slice(0, 3), rest = must.slice(3);
  const seg = (v, t) => `<button class="${r.scope === v ? 'on' : ''}" data-ready="scope" data-scope="${v}" aria-pressed="${r.scope === v}">${t}</button>`;
  const planned = hasPlan(p);
  return `
    <div class="ready-panel" id="ready-panel" role="region" aria-label="What's left before writing">
      <div class="row-between ready-head"><h2 class="display sm">${must.length ? 'What\'s left before you write' : 'You have enough to write'}</h2>
        <div class="seg sm" role="group" aria-label="How much to get ready">${seg('next', 'The next few chapters')}${seg('book', 'The whole book')}</div></div>
      ${s.draft ? draftView(p, s) : ''}${s.holes ? holesView(p, s.holes) : ''}
      ${must.length ? `<p class="small muted">${STAR} means the AI would have to make it up. You'll see the same mark on the page itself. Everything else can wait.</p>
      <ul class="ready-list">${top.map(x => row(p, x, s)).join('')}</ul>
      ${rest.length ? `<details data-ready-more="rest" ${s.rest ? 'open' : ''}><summary>${plural(rest.length, 'more thing')} after that</summary><ul class="ready-list">${rest.map(x => row(p, x, s)).join('')}</ul></details>` : ''}`
      : `<p class="small muted">Nothing the AI needs is missing${r.scope === 'next' ? ' for these chapters' : ''}. You can start.</p>`}
      ${planned ? `<div class="ready-chapters"><ul class="small">${r.chapters.slice(0, 12).map(c => `<li>${c.needs.length ? '○' : '<span class="good">✓</span>'} <button class="link-btn" data-ready="chapter" data-id="${esc(c.ch.id)}">${esc(c.ch.title)}</button> <span class="muted">${c.needs.length ? `needs: ${esc(andList(c.needs.map(x => x.short)))}` : 'is ready'}</span></li>`).join('')}</ul>
        ${r.chapters.length > 12 ? `<p class="small muted">And ${plural(r.chapters.length - 12, 'more chapter')}, ${r.chapters.slice(12).filter(c => !c.needs.length).length} of them ready.</p>` : ''}
        <div class="row-actions"><button class="btn btn-outline sm" data-ready="holes" ${s.busy ? 'disabled' : ''}>${s.busy === 'holes' ? 'Looking for plot holes…' : r.scope === 'book' ? 'Find plot holes in the whole plan' : `Find plot holes in ${r.chapters.length === 1 ? 'this chapter' : `these ${r.chapters.length} chapters`}`}</button></div></div>` : ''}
      ${better.length ? `<details data-ready-more="better" ${s.better ? 'open' : ''}><summary>Would make it better, never needed (${better.length})</summary><ul class="ready-list">${better.slice(0, 20).map(x => row(p, x, s, { must: false })).join('')}</ul></details>` : ''}
      ${r.skipped.length ? `<details data-ready-more="skipped" ${s.skipped ? 'open' : ''}><summary>Not for this book (${r.skipped.length})</summary><ul class="ready-list">${r.skipped.map(x => `<li><div class="grow">${esc(x.label)}</div><button class="link-btn" data-ready="unskip" data-keys="${esc(x.key)}">Ask me again</button></li>`).join('')}</ul></details>` : ''}
    </div>`;
}

// ---------- the red marks on the pages ----------
function mark() {
  const keys = missing(), pages = new Set(now?.must.map(x => x.page.split('/')[0]) || []);
  document.querySelectorAll('[data-must]').forEach(el => { el.hidden = !el.dataset.must.split(' ').some(k => keys.has(k)); });
  document.querySelectorAll('[data-must-tab]').forEach(el => { el.hidden = !pages.has(el.dataset.mustTab); });
}

// ---------- keeping it up to date ----------
export function refreshReady(p = project()) {
  if (!p) { now = null; nowFor = ''; return; }
  try { now = readiness(p); nowFor = p.id; } catch (e) { console.warn(e); return; }
  draw(p); mark();
}
let timer = 0, frame = 0;
export function startReady(root) {
  hooks.touch.push(p => {
    if (p.id !== nowFor) return;
    clearTimeout(timer);
    timer = setTimeout(() => refreshReady(), 500);
  });
  // Pages redraw themselves: put the marks back before they are painted.
  new MutationObserver(() => { if (now && !frame) frame = requestAnimationFrame(() => { frame = 0; mark(); }); }).observe(root, { childList: true, subtree: true });
  document.addEventListener('click', onClick);
  document.addEventListener('input', onInput);
  document.addEventListener('toggle', e => { const k = e.target.dataset?.readyMore, p = project(); if (k && p) B(p)[k] = e.target.open; }, true);
  document.addEventListener('keydown', e => { const p = project(); if (e.key === 'Escape' && p && B(p).open && $('#ready')?.contains(document.activeElement)) { B(p).open = false; draw(p); $('[data-ready="open"]')?.focus(); } });
}
// Show the page again after a draft went in. Not while the AI is writing scenes there.
function showPage() {
  if (document.body.classList.contains('ap-on')) { refreshReady(); return; }
  const y = scrollY; go(location.hash);
  setTimeout(() => scrollTo(0, y), 60);
}

// ---------- going to the place ----------
const FOLDS = { story: 'story-map', plan: 'story-map', teller: 'tellers', couples: 'rel-who', love: 'rel-board', dyn: 'rel-board', voice: 'entry-voice', manner: 'entry-voice', concept: 'layers-concept', arc: 'layers-arcs', style: 'style-rules', ladder: 'style-ladders' };
function target(x) {
  const kind = x.key.split(':')[0], id = x.key.slice(kind.length + 1), q = CSS.escape(id);
  return { story: '[data-book="premise"]', plan: '[data-story="build"]', genre: '.genre-edit', heat: '.genre-edit .heat', told: '[data-told="style"]', teller: '#pov-card', couples: '[data-fold="rel-who"]', people: '[data-new="character"]',
    cards: `.plan-ch[data-chapter="${q}"]`, pov: `.plan-ch[data-chapter="${q}"]`, about: '[data-f="description"]', voice: '[data-f="voiceSample"]', manner: '[data-f="manner"]', love: `[data-rel="arc"][data-id="${q}"]`, dyn: `[data-rel="dyn"][data-id="${q}"]`,
    concept: '[data-fold="layers-concept"]', arc: '#arcs', style: '[data-fold="style-rules"]', ladder: '#ladders' }[kind];
}
function leadTo(p, x) {
  const kind = x.key.split(':')[0];
  if (FOLDS[kind]) openFold(FOLDS[kind]);
  if (['genre', 'heat'].includes(kind)) state.ui.genreOpen = true;
  if (x.ch) { openFold(`act:${findChapter(p, x.ch.id)?.act.id}`); openFold(`ch:${x.ch.id}`); }
  B(p).open = false;
  go(`#/b/${p.id}/${x.page}`);
  arrive(target(x));
}
function arrive(where, tries = 12) {
  setTimeout(() => {
    const el = document.querySelector(where);
    if (!el) { if (tries) arrive(where, tries - 1); return; }
    el.scrollIntoView({ block: el.offsetHeight > innerHeight / 2 ? 'start' : 'center' });
    const box = el.matches('textarea, input, select, button') ? el : [...el.querySelectorAll('textarea, input, select')].find(t => !t.value) || el.querySelector('button.pick, textarea');
    box?.focus({ preventScroll: true });
  }, 80);
}

// ---------- the AI ----------
const ROLE = 'You are a story architect helping a novelist fill in the last missing pieces of their plan. You work only from what they already told you, and never change what they decided. Reply with JSON only.';
async function ask(p, what, run) {
  const s = B(p);
  if (s.busy) return;
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  s.busy = what; refreshReady();
  try { await run(s); s.open = true; } catch (e) { toast(e.message, 'error'); }
  s.busy = ''; refreshReady();
  const v = $('.ready-panel'); if (v && (s.draft || s.holes)) v.scrollTop = 0;
}

const HOLES = `A plot hole is a problem a reader of the finished book would notice: something with no cause, something set up and never used, somebody who knows or is somewhere they cannot, a big moment with no fallout, a step skipped between two people. A card that is older than what the author decided, two notes that word the same thing differently, chapter numbers, names and drafts are never plot holes. Never report one that the notes already answer. If there are none, give an empty list; do not invent any.`;
const FIX = '"fix" is one plot point, in one to three plain sentences, that would repair it: who does what, and what it changes. "chapter" is the tag of the chapter the fix belongs in.';

// Empty scene cards, for a few chapters at a time.
const draftCards = (p, x) => ask(p, x.key, async s => {
  const chs = chaptersOf(p), chapters = x.all.slice(0, BATCH).map(y => findChapter(p, y.ch.id)?.chapter).filter(Boolean);
  const scenes = cardsNow(p), chapterOf = tagReader(chs);
  const empty = new Set(chapters.flatMap(c => c.scenes.filter(y => !y.summary.trim() && !htmlToText(y.html).trim()).map(y => y.id)));
  const tags = scenes.map((y, i) => empty.has(y.id) && `S${i + 1}`).filter(Boolean);
  const { value, cut } = await completeJson({
    settings: state.settings, task: 'chat', action: 'ready-cards', maxTokens: 8000, system: bookSystem(p, ROLE),
    messages: [{ role: 'user', content: `${pictureFor(p, chapters).text}\n\n${autoMomentsText(p)}THESE SCENE CARDS ARE STILL EMPTY: ${tags.join(', ')}. Plan them, so the author can go straight on to writing.

- Use what the author already told you before you add anything: what they decided for the chapter and its plot points first, then moments and notes that belong there, setups that need a payoff, and the next step for each couple.
- Every card must follow from the cards before it and lead into the ones after it. Nobody acts closer, or knows more, than they do by then.
- Fill every empty card with "edit". Where one chapter really needs another scene, use "add" after one of its cards, at most two for a chapter. Never touch a card that already says something.
- "summary": 2 to 4 plain sentences: who is there, what happens, what changes. "title": short.
- "made": in a few words, what in this scene is your own idea and not from the author's notes. "" if nothing is.
- Never write a tag like C3 in a text: say "Chapter 3" or "the prologue".

Then check these chapters against the rest of the plan. "holes": at most 4 plot holes in or around them, the worst first. ${HOLES} ${FIX}

Return JSON exactly like: {"changes":[{"type":"edit","scene":"S3","title":"...","summary":"...","pov":"name","threads":["thread name"],"made":"..."},{"type":"add","scene":"S3","title":"...","summary":"...","pov":"name","threads":[],"made":""}],"holes":[{"hole":"...","fix":"...","chapter":"C5"}]}` }],
  }, 'changes', 'a draft of these chapters');
  const mine = new Set(chapters.map(c => c.id));
  const items = cleanChanges(p, value.changes, scenes, chapterOf).filter(c => (c.kind === 'edit' ? empty.has(c.sceneId) : c.kind === 'add' && mine.has(c.chapterId)));
  if (!items.length) throw new Error('The AI sent back no scenes for these chapters. Try again.');
  if (povStyle(p) !== 'none') for (const c of items) c.pov ||= pickTeller(p, `${c.title}\n${c.summary}`)?.name || '';
  await holdTellers(p, items);
  for (const c of items) { c.title = sayTags(chs, c.title); c.summary = sayTags(chs, c.summary); c.made = sayTags(chs, c.raw.made || '').trim(); }
  s.draft = { kind: 'cards', items, cut };
  s.holes = readHoles(p, value.holes, chapterOf);
  if (!s.holes.items.length) s.holes = null;
});

function readHoles(p, raw, chapterOf) {
  const chs = chaptersOf(p), say = t => sayTags(chs, t || '').trim();
  return { items: list(raw).filter(h => h?.hole).map(h => ({ hole: say(h.hole), fix: say(h.fix), chapterId: chapterOf(h.chapter) })) };
}
const findHoles = (p, chapters) => ask(p, 'holes', async s => {
  const chs = chaptersOf(p), chapterOf = tagReader(chs), whole = scopeOf(p) === 'book';
  const { value } = await completeJson({
    settings: state.settings, task: 'chat', action: 'ready-holes', maxTokens: 6000, system: bookSystem(p, ROLE),
    messages: [{ role: 'user', content: `${pictureFor(p, whole ? null : chapters).text}\n\n${autoMomentsText(p)}Find the plot holes ${whole ? 'in this plan' : 'in the chapters to work on, checked against everything before and after them'}. At most ${whole ? 10 : 6}, the worst first. ${HOLES} ${FIX} Never write a tag like C3 in "hole" or "fix": say "Chapter 3" or "the prologue".

Return JSON exactly like: {"holes":[{"hole":"...","fix":"...","chapter":"C5"}]}` }],
  }, 'holes', 'the plot holes');
  s.holes = readHoles(p, value.holes, chapterOf);
});

// One box: who somebody is, how they sound, how a couple's story goes.
const BOX = {
  about: x => (x.entry.type === 'character' ? `Write the Codex notes for ${x.entry.name}: who they are, what they want, what they are afraid of, how they treat people, and what they look like only if the author said so. 80 to 160 words.` : `Write the Codex notes for ${x.entry.name} (${x.entry.type}): what it is, how it looks and feels, and why it matters in this story. 50 to 100 words.`),
  voice: x => `Write the voice notes for ${x.entry.name}: how they talk and think on the page. Sentence length, words they reach for and words they never use, how they joke, swear, deflect or go quiet, and what changes when they are angry or falling for somebody. Make it clearly different from everybody else in the Codex. Short, concrete lines, 60 to 120 words. Not a sample scene.`,
  manner: x => `Write ${x.entry.name}'s mannerisms, actions and reactions: 5 to 8 small, specific things they do, one short line each, that show who they are. Nothing generic, and nothing another character already does.`,
  love: x => `Write how the story of ${x.row.label} goes: where they start, what draws them in, what keeps them apart, the turn, and where they end up. Follow the plan where it already shows them. 60 to 120 words.`,
};
const draftText = (p, x) => ask(p, x.key, async s => {
  const kind = x.key.split(':')[0];
  const { value } = await completeJson({
    settings: state.settings, task: 'chat', action: 'ready-text', maxTokens: 2500, system: bookSystem(p, ROLE),
    messages: [{ role: 'user', content: `${wholeBook(p)}\n\n${BOX[kind](x)}
Use everything the author already wrote or said about this, anywhere above, and never contradict it. Plain notes for the author to change, no headings. Never write a tag like C3: say "Chapter 3".
"made": a short list of what you made up because the notes do not say, so the author can check it. Empty if nothing.

Return JSON exactly like: {"text":"...","made":["..."]}` }],
  }, 'text', 'a draft');
  const chs = chaptersOf(p), text = plain(sayTags(chs, value.text));
  if (!text) throw new Error('The AI sent back an empty draft. Try again.');
  s.draft = { kind: 'text', key: x.key, label: x.label, text, made: list(value.made).map(m => sayTags(chs, m).trim()).filter(Boolean) };
});
/** The box a draft belongs in: [object, field]. */
function boxOf(p, key) {
  const kind = key.split(':')[0], id = key.slice(kind.length + 1);
  if (kind === 'love') { const r = layerRows(p).find(y => y.key === id); return r && [r.owner, r.main ? 'loveNote' : 'arc']; }
  const e = p.codex.find(y => y.id === id);
  return e && [e, { about: 'description', voice: 'voiceNotes', manner: 'manner' }[kind]];
}

// ---------- drafts, waiting for a yes ----------
const cardCount = d => { const n = d.items.filter(c => c.on).length; return n ? `Put ${plural(n, 'card')} in my plan` : 'Tick a card first'; };
function draftView(p, s) {
  const d = s.draft;
  const foot = yes => `<div class="row-actions"><button class="btn btn-gold sm" data-ready="use">${yes}</button><button class="btn-ghost label" data-ready="drop">Throw this draft away</button></div>`;
  if (d.kind === 'text') return `
      <div class="ready-draft"><label class="lbl" for="ready-text">Draft: ${esc(d.label)}</label>
        <textarea class="field" id="ready-text" rows="7">${esc(d.text)}</textarea>
        ${d.made.length ? `<p class="small"><b>Made up, so check these:</b> ${esc(d.made.join('; '))}</p>` : '<p class="small muted">All of it comes from what you already told Bookmagic.</p>'}
        ${foot('Use this')}</div>`;
  let last = '';
  return `
      <div class="ready-draft"><h3 class="label">Drafted from your notes</h3>
        <p class="small muted">Change the words here, or untick what you don't want. Cards you already filled in are not touched.${d.cut ? ' The AI stopped early, so some chapters are still missing.' : ''}</p>
        ${d.items.map((c, i) => {
          const ch = findChapter(p, c.chapterId)?.chapter, head = ch && ch.id !== last ? `<span class="lbl">${esc(ch.title)}</span>` : '';
          last = c.chapterId;
          return `${head}<div class="gap-item ${c.on ? '' : 'off'}"><label class="check small"><input type="checkbox" data-ready-on="${i}" ${c.on ? 'checked' : ''}> <b>${esc(c.title)}</b> <span class="muted">${c.kind === 'add' ? 'New card' : ''}${c.pov ? `${c.kind === 'add' ? ', ' : ''}told by ${esc(personNamed(p, c.pov)?.name || c.pov)}` : ''}</span></label>
          <textarea class="field" rows="3" id="ready-c${i}" data-ready-text="${i}" aria-label="What happens in ${esc(c.title)}">${esc(c.summary)}</textarea>
          ${c.made ? `<p class="small muted">Made up, so check it: ${esc(c.made)}</p>` : ''}</div>`;
        }).join('')}
        ${foot(cardCount(d))}</div>`;
}
function holesView(p, h) {
  return `<div class="ready-draft"><h3 class="label">${h.items.length ? 'Plot holes it found' : 'No plot holes found'}</h3>
      ${h.items.map((x, i) => {
        const ch = findChapter(p, x.chapterId)?.chapter;
        return `<div class="conn-beat"><div class="grow"><b>${esc(x.hole)}</b>${x.fix ? `<div>A fix: ${esc(x.fix)}</div>` : ''}</div>${!ch || !x.fix ? '' : x.used ? `<span class="small">✓ Added. <button class="link-btn small" data-ready="chapter" data-id="${esc(ch.id)}">Open the chapter</button> and press Change the cards to match.</span>` : `<button class="btn btn-outline sm" data-ready="fix" data-i="${i}">Add to ${esc(chapterSaid(chaptersOf(p), ch))}</button>`}</div>`;
      }).join('') || '<p class="small muted">The AI read these chapters against the rest of your plan and saw nothing a reader would trip over.</p>'}
      <div class="row-actions"><button class="btn-ghost label" data-ready="holes-done">Close this list</button></div></div>`;
}

function use(p, s) {
  const d = s.draft;
  if (d.kind === 'text') {
    const [o, f] = boxOf(p, d.key) || [];
    if (!o) toast('That is no longer in your book, so the draft was not used.');
    else if (String(o[f] || '').trim()) { toast('You wrote something there meanwhile, so it was left alone. Copy what you want from the draft.', 'error'); return; }
    else { o[f] = d.text.trim(); touch(p); toast('Saved. Change it any time on its own page.'); }
  } else {
    if (!d.items.some(c => c.on)) { toast('Tick at least one card first.'); return; }
    const chapters = [...new Set(d.items.map(c => c.chapterId))].map(id => findChapter(p, id)?.chapter).filter(Boolean);
    const fresh = chapters.filter(c => c.scenes.every(x => !x.summary.trim()) && d.items.every(x => x.on || x.chapterId !== c.id));
    const { done, skipped } = applyChanges(p, d.items.filter(c => c.summary.trim()), dressCard(p));
    fresh.forEach(cardsMatch); // these cards were made from what the author wants in the chapter
    touch(p);
    toast(`${plural(done, 'card')} added to your plan.${skipped ? ` ${skipped} left alone because you changed ${skipped === 1 ? 'it' : 'them'} meanwhile.` : ''}`);
  }
  s.draft = null;
  showPage();
}

// Who tells a planned scene: the one its card names first. No AI needed.
const picks = (p, x) => x.all.flatMap(y => y.scenes).map(sc => [sc, povCast(p).length ? pickTeller(p, `${sc.title}\n${sc.summary}`) : null]).filter(y => y[1]);
function povNames(p, x) {
  const who = [...new Set(picks(p, x).map(y => y[1].name.split(' ')[0]))];
  return who.length === 1 ? `Give ${picks(p, x).length === 1 ? 'it' : 'them'} to ${who[0]}` : 'Pick for me';
}
function setTellers(p, x) {
  const done = picks(p, x).filter(([sc]) => findScene(p, sc.id) && !sc.pov);
  done.forEach(([sc, e]) => { sc.pov = e.id; });
  touch(p);
  toast(done.slice(0, 4).map(([sc, e]) => `"${sc.title}" is told by ${e.name}`).join('. ') + (done.length > 4 ? `, and ${done.length - 4} more. ` : '. ') + 'Change it on the scene\'s card.');
  showPage();
}

// ---------- clicks and typing ----------
function onClick(e) {
  const b = e.target.closest('[data-ready]'), p = project();
  if (!p) return;
  const s = B(p);
  if (!b) { if (s.open && !e.target.closest('#ready, #toasts') && e.target.isConnected) { s.open = false; draw(p); } return; }
  const op = b.dataset.ready, keys = (b.dataset.keys || b.dataset.key || '').split(' ');
  const items = grouped([...now.must, ...now.better]), item = items.find(x => x.keys.includes(keys[0]));
  if (op === 'open') { s.open = !s.open; refreshReady(p); }
  else if (op === 'scope') { (p.ready ||= {}).scope = b.dataset.scope; touch(p); refreshReady(p); }
  else if (op === 'skip' || op === 'unskip') {
    const skip = ((p.ready ||= {}).skip ||= {});
    keys.forEach(k => { if (op === 'skip') skip[k] = true; else delete skip[k]; });
    touch(p); refreshReady(p);
  } else if (op === 'go' && item) leadTo(p, item);
  else if (op === 'chapter') { showChapter(p, b.dataset.id); s.open = false; go(`#/b/${p.id}/plan`); arrive(`.plan-ch[data-chapter="${CSS.escape(b.dataset.id)}"]`); }
  else if (op === 'pov' && item) setTellers(p, item);
  else if (op === 'draft' && item) {
    if (s.draft && !confirm('You have a draft waiting. Throw it away and make this one?')) return;
    if (item.draft === 'cards') draftCards(p, item); else draftText(p, item);
  } else if (op === 'holes') findHoles(p, now.chapters.map(c => c.ch));
  else if (op === 'holes-done') { s.holes = null; draw(p); }
  else if (op === 'fix') {
    const h = s.holes.items[Number(b.dataset.i)], ch = findChapter(p, h.chapterId)?.chapter;
    if (!ch) return;
    const w = (ch.wish ||= { text: '', points: [] });
    w.points.push({ id: uid(), text: h.fix }); h.used = true;
    touch(p); refreshReady(p);
    if (state.route.name === 'plan') showPage();
  } else if (op === 'use' && s.draft) use(p, s);
  else if (op === 'drop') { s.draft = null; draw(p); }
}
function onInput(e) {
  const t = e.target, p = project(), d = p && B(p).draft;
  if (!d) return;
  if (t.id === 'ready-text') d.text = t.value;
  else if (t.dataset.readyText) d.items[t.dataset.readyText].summary = t.value;
  else if (t.dataset.readyOn) {
    d.items[t.dataset.readyOn].on = t.checked;
    t.closest('.gap-item').classList.toggle('off', !t.checked);
    $('[data-ready="use"]').textContent = cardCount(d);
  }
}
