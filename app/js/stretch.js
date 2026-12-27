// "Change the direction of several chapters" on the Plan. The author picks a run of chapters and says where the story
// should go, without knowing what happens in each one. The AI shares it out: first one line per chapter, then the scene
// cards a few chapters at a time, then whatever elsewhere no longer fits. The author sees all of it before anything
// changes, and a copy of the plan goes to Drafts. The direction stays on its chapters (chapter.aim, see chapterwish.js),
// so every AI that plans, writes or checks follows it. What is being typed is kept in p.aimDraft = { from, to, text }.
import { state, $, esc, touch, toast } from './app.js';
import { uid, chapterName, chapterNo, findChapter, findScene, specialOf } from './store.js';
import { completeJson, pickModel } from './ai.js';
import { bookSystem } from './prompts.js';
import { STAGES, chaptersOf } from './relations.js';
import { hasPlan } from './couples.js';
import { keepCopy } from './drafts.js';
import { aimsOf } from './chapterwish.js';
import { applyChanges, cardsNow, cleanChanges, isWritten } from './cardchanges.js';
import { fold, openFold } from './fold.js';
import { personNamed, tellerOf } from './pov.js';
import { holdTellers } from './povview.js';
import { C, PREFIX, applyMoments, applyNotes, autoMomentsText, dressCard, leftoversView, list, momentsNow, notesHere, num, pictureFor, redraw as redrawChapter } from './chapterplan.js';

const BATCH = 6; // chapters whose cards are planned per AI request
const ROLE = 'You are a story architect helping a novelist take part of their plan in a new direction. You follow the author\'s idea and never replace it. Reply with JSON only.';
// One entry per book, while the app is open: { preview, ideas, after, partial }.
const S = p => ((state.ui.stretch ||= {})[p.id] ||= {});
const working = () => (C().busy?.id === 'stretch' ? C().busy.what : '');

// ---------- which chapters ----------
function picked(p) {
  const chs = chaptersOf(p), d = p.aimDraft || {};
  let from = chs.findIndex(c => c.id === d.from), to = chs.findIndex(c => c.id === d.to);
  if (from < 0) from = Math.max(0, chs.findIndex(c => !specialOf(c)));
  if (to < 0) { const last = findChapter(p, chs[from].id).act.chapters.findLast(c => !specialOf(c)); to = last ? chs.indexOf(last) : from; }
  return { chs, from, to: Math.max(from, to), text: d.text || '' };
}
const draft = p => { const x = picked(p); return (p.aimDraft = { from: x.chs[x.from].id, to: x.chs[x.to].id, text: x.text }); };
function span(p, first, last) {
  const chs = chaptersOf(p), a = chapterNo(chs, first), b = chapterNo(chs, last);
  if (first === last) return first.title;
  return a && b ? `Chapters ${a} to ${b}` : `${a ? `Chapter ${a}` : first.title} to ${b ? `chapter ${b}` : last.title}`;
}

// ---------- what the AI is asked ----------
const tagOf = (chs, c) => `C${chs.indexOf(c) + 1}`;
function facts(p, work, text) {
  const chs = chaptersOf(p), a = tagOf(chs, work[0]), b = tagOf(chs, work.at(-1));
  return `${pictureFor(p, work).text}\n\nTHE AUTHOR WANTS A NEW DIRECTION FOR ${work.length > 1 ? `${a} TO ${b} (${work.length} chapters)` : a}:\n"""\n${text}\n"""\nTheir words may be loose; work out what they mean. This wins over the cards that are there now, the timeline and every older note. They have a direction, not a plan for each chapter: sharing it out over the chapters is your job. What they do not want must be gone completely. The cards there now are the old version: keep what still serves the new direction, and drop or change the rest. Scenes marked ALREADY WRITTEN have happened and stay as they are: work with them. What was decided for a single chapter still counts unless the new direction says otherwise.`;
}

const ideasPrompt = (p, work, text) => ({
  system: bookSystem(p, ROLE),
  messages: [{ role: 'user', content: `${facts(p, work, text || '(nothing yet: they are not sure what they want, only that the plan as it is does not feel right)')}

Give them 3 really different directions these chapters could take, to pick from or to spark their own. Each fits what comes before and leads to what comes after, and follows what they said above. "title": a few words. "text": two to four plain sentences: what drives these chapters, how the relationships move, and where they end up. It must make sense on its own, because the author adds it to their direction as it stands. No chapter by chapter list.

Return JSON exactly like: {"options":[{"title":"...","text":"..."}]}` }],
});

function outlinePrompt(p, work, text) {
  const chs = chaptersOf(p);
  return {
    system: bookSystem(p, ROLE),
    messages: [{ role: 'user', content: `${facts(p, work, text)}

First share the direction out over the chapters. For each of these ${work.length} chapters, in order, say in one or two sentences what happens in it and what is different at the end.
- Start from where the chapter before ${tagOf(chs, work[0])} leaves everyone, and end so that the chapter after ${tagOf(chs, work.at(-1))} can follow. If the direction itself changes where things end up, follow the direction.
- Build it up: causes before effects, each turning point in a chapter of its own, and the chapters between them for what leads up to it and what it sets off. Something changes in every chapter, and no two do the same job.
- Keep every relationship and storyline that belongs here moving, and give timeline moments that still hold a place, in order.
- Exactly these chapters: no more, no fewer.

Return JSON exactly like: {"chapters":[{"chapter":"${tagOf(chs, work[0])}","what":"..."}]}` }],
  };
}

const newVersion = (chs, done) => done.map(x => `[${tagOf(chs, x.ch)}] ${x.title}\n${x.cards.map(c => `    ${c.title}${c.pov ? ` (POV ${c.pov})` : ''}: ${c.summary}`).join('\n')}`).join('\n');

function cardsPrompt(p, work, text, outline, done, part) {
  const chs = chaptersOf(p), tags = part.map(c => tagOf(chs, c));
  return {
    system: bookSystem(p, ROLE),
    messages: [{ role: 'user', content: `${facts(p, work, text)}

HOW THE NEW DIRECTION IS SHARED OUT:
${work.map(c => `- ${tagOf(chs, c)}: ${outline[c.id] || '(follow the direction)'}`).join('\n')}

${done.length ? `ALREADY PLANNED IN THE NEW VERSION (carry on from these):\n${newVersion(chs, done)}\n\n` : ''}Now plan the scene cards of ${tags.join(', ')}. For each of these chapters give its complete new list of cards, in order: usually 1 to 3.
- "scene": the tag of a card that is in this same chapter now, like "S3", if you keep or rewrite that card. Leave it empty for a new one. Always list the scenes marked ALREADY WRITTEN, in their place. Any other card you do not list is taken out.
- Every card: a short title, a summary of 2 to 3 sentences on what happens and what changes, the POV character's name, and the names of the threads it moves.
- "title": the chapter's name, without the word Chapter or its number. Keep the old name if it still fits.

Return JSON exactly like: {"chapters":[{"chapter":"${tags[0]}","title":"...","scenes":[{"scene":"","title":"...","summary":"...","pov":"name","threads":["thread name"]}]}]}` }],
  };
}

function restPrompt(p, work, text, done, notes) {
  const chs = chaptersOf(p);
  return {
    system: bookSystem(p, ROLE),
    messages: [{ role: 'user', content: `${facts(p, work, text)}

THE NEW VERSION OF THESE CHAPTERS (it replaces the old cards):
${newVersion(chs, done)}

${autoMomentsText(p)}${notes.length ? `RELATIONSHIP NOTES:\n${notes.map((x, i) => `[R${i + 1}] ${tagOf(chs, findChapter(p, x.chapterId).chapter)}, ${x.label}${x.stage ? ` (${x.stage})` : ''}: ${x.before || '(no note)'}`).join('\n')}\n\n` : ''}Now make the rest of the book fit the new version.
1. "changes": cards in every OTHER chapter, before and after, that no longer make sense (they set up, continue or mention something that does not happen any more, or somebody is in the wrong place or knows the wrong thing). Make the smallest change that repairs each one and leave every other card alone. Never list a card from the chapters above. Each is "edit" (an existing scene tag, with its complete new title, summary, POV name and thread names), "add" (a new scene after the given tag) or "remove" (only when a card has no purpose left), with a short "why". For scenes marked ALREADY WRITTEN, say what should change with "edit"; the author will do it.
2. "moments": timeline moments, by number, that are no longer true or now happen in another chapter. "text" is the moment as it should read, or "" if it does not happen at all. "chapter" is the tag of the chapter it happens in now, or "" if that stays the same.
3. "notes": relationship notes from the R list that are no longer true, with the corrected note, or "" if nothing is left of it. "stage" is what the couple reaches in that chapter now, one of: ${STAGES.join(', ')}; or "" if they take no step there any more.
4. "leftovers": at most 5 places where the author's own words still say the old thing. "where" is one of "Story map", "Layers", "Relationships", "Codex", "Calendar", or a chapter's name if it is something they decided for a single chapter. "what" is one plain sentence. The author changes those.
Leave a list empty when there is nothing.

Return JSON exactly like: {"changes":[{"type":"edit","scene":"S40","title":"...","summary":"...","pov":"name","threads":["thread name"],"why":"..."}],"moments":[{"n":12,"text":"...","chapter":""}],"notes":[{"note":"R1","text":"...","stage":"..."}],"leftovers":[{"where":"Layers","what":"..."}]}` }],
  };
}

// ---------- asking ----------
function redraw(p) {
  const el = $('#stretch');
  if (el?.dataset.book === p.id) {
    const at = el.contains(document.activeElement) ? document.activeElement : null, id = at?.id, pos = at?.selectionStart;
    el.outerHTML = stretchView(p);
    const again = id && document.getElementById(id);
    if (again) { again.focus({ preventScroll: true }); try { again.setSelectionRange(pos, pos); } catch { /* not a text box */ } }
  }
  redrawChapter(p);
}
async function ask(p, what, run) {
  const s = C();
  if (s.busy) { toast('The AI is still working on your chapters. Try again when it is done.'); return; }
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  s.busy = { id: 'stretch', what }; redraw(p);
  try { await run(t => { s.busy.what = t; redraw(p); }); } catch (e) { toast(e.message, 'error'); }
  s.busy = null; redraw(p);
}
const get = (prompt, maxTokens, key, what, action = 'stretch') => completeJson({ settings: state.settings, task: 'chat', action, maxTokens, ...prompt }, key, what);

const ideas = p => ask(p, 'Thinking of directions…', async () => {
  const { chs, from, to, text } = picked(p);
  const { value } = await get(ideasPrompt(p, chs.slice(from, to + 1), text.trim()), 3000, 'options', 'directions for these chapters', 'stretch-ideas');
  S(p).ideas = list(value.options).filter(x => x?.text).slice(0, 5).map(x => ({ title: String(x.title || '').trim(), text: String(x.text).trim() }));
});

// The AI's new list of cards for one chapter, as changes to the cards that are there.
function planChapter(p, ch, raw, scenes, title) {
  const mine = scenes.filter(x => x.chapterId === ch.id);
  const items = [], cards = [], used = new Set();
  let anchor = '', last = -1; // the card a new one goes after, and how far down the old list we are
  const stay = (was, live) => cards.push({ title: was.title, summary: was.before, pov: live ? tellerOf(p, live)?.name || '' : '', written: !!live && isWritten(live), kept: true });
  // Written scenes at the start of the chapter stay there, also when the AI forgets to list them.
  const listed = new Set(list(raw.scenes).map(x => scenes[num(x?.scene)]?.id));
  for (const was of mine) {
    const live = findScene(p, was.id)?.scene;
    if (!live || !isWritten(live) || listed.has(was.id)) break;
    used.add(was.id); last++; anchor = was.id; stay(was, live);
  }
  for (const x of list(raw.scenes)) {
    const summary = String(x?.summary || '').trim(), old = mine.indexOf(scenes[num(x?.scene)]);
    const was = old > last ? mine[old] : null;
    if (!was && !summary) continue;
    const live = was && findScene(p, was.id)?.scene;
    const pov = String(x.pov || '');
    if (was) {
      used.add(was.id); last = old; anchor = was.id;
      const same = !summary || (summary === was.before.trim() && (!x.title || x.title === was.title) && (!pov || personNamed(p, pov)?.id === live?.pov));
      if (same || !live || isWritten(live)) { stay(was, live); continue; }
    }
    const item = { kind: was ? 'edit' : 'add', sceneId: anchor, chapterId: ch.id, before: was?.before || '', title: String(x.title || was?.title || 'New scene'), summary, pov, where: ch.title, why: '', on: true, raw: x };
    items.push(item); cards.push(item);
  }
  for (const was of mine.filter(x => !used.has(x.id))) {
    const live = findScene(p, was.id)?.scene;
    if (live && isWritten(live)) stay(was, live);
    else items.push({ kind: 'remove', sceneId: was.id, chapterId: ch.id, before: was.before, title: was.title, summary: '', pov: '', where: ch.title, why: '', on: true, raw: {} });
  }
  const name = String(raw.title || '').replace(PREFIX, '').trim();
  const full = name ? (title.match(PREFIX)?.[0].replace(/\s*[:.\-–]?\s*$/, ': ') || '') + name : title;
  return { ch, id: ch.id, on: true, was: title, title: full, before: mine.map(x => ({ title: x.title, summary: x.before })), items, cards };
}

const workOut = p => ask(p, 'Reading your plan…', async step => {
  const s = S(p), { chs, from, to, text: typed } = picked(p);
  const work = chs.slice(from, to + 1), text = typed.trim();
  s.preview = s.after = null; redraw(p);
  // The book as the AI sees it: anything may be edited while it thinks.
  const scenes = cardsNow(p), chapterIds = chs.map(c => c.id), titles = new Map(chs.map(c => [c.id, c.title]));
  const moments = momentsNow(p).map(e => ({ id: e.id, before: e.text, chapterId: e.chapterId }));
  const notes = chs.flatMap(c => notesHere(p, c, { stages: true }));
  // Stopped half way? The next press carries on from there, if nothing changed.
  const key = JSON.stringify([chapterIds, work.map(c => c.id), text, scenes]);
  if (s.partial?.key !== key) s.partial = { key, outline: null, done: [] };
  const part = s.partial;
  if (!part.outline) {
    const { value } = await get(outlinePrompt(p, work, text), 6000, 'chapters', 'a plan for these chapters');
    const got = {};
    for (const x of list(value.chapters)) { const id = chapterIds[num(x?.chapter)]; if (id && x.what) got[id] = String(x.what).trim(); }
    if (!work.some(c => got[c.id])) throw new Error('The AI did not say what happens in these chapters, so nothing was changed. Press the button again.');
    part.outline = got;
  }
  let stuck = 0;
  while (part.done.length < work.length) {
    const next = work.slice(part.done.length, part.done.length + BATCH);
    step(`Planning ${span(p, next[0], next.at(-1)).toLowerCase()}…`);
    const { value, cut } = await get(cardsPrompt(p, work, text, part.outline, part.done, next), 7000, 'chapters', `the cards for ${span(p, next[0], next.at(-1)).toLowerCase()}`);
    let raw = list(value.chapters).filter(x => list(x?.scenes).some(y => y?.summary || y?.scene));
    if (cut) raw = raw.slice(0, -1); // the last one may be missing scenes
    // In order, up to the first one the AI left out: that one is asked for again.
    const got = [];
    for (const c of next) { const x = raw.find(r => chapterIds[num(r.chapter)] === c.id); if (!x) break; got.push(planChapter(p, c, x, scenes, titles.get(c.id))); }
    if (!got.length) { if (++stuck > 1) throw new Error('The AI got stuck part way. Your plan is unchanged. Press the button again to carry on from there.'); continue; }
    stuck = 0;
    await holdTellers(p, got.flatMap(x => x.items), { context: `${pictureFor(p, work).text}\n\nTHE NEW VERSION OF SOME CHAPTERS:\n${newVersion(chs, [...part.done, ...got])}` });
    part.done.push(...got);
  }
  step('Checking the rest of the book…');
  const { value, cut } = await get(restPrompt(p, work, text, part.done, notes), 8000, 'changes', 'what else has to change');
  if (cut) throw new Error('The AI stopped before it had gone through the whole plan, so nothing was changed. Press the button again to carry on from there.');
  const inside = new Set(work.map(c => c.id));
  const items = cleanChanges(p, value.changes, scenes, chapterIds).filter(x => !inside.has(x.chapterId));
  await holdTellers(p, items);
  const used = new Set();
  const once = k => !used.has(k) && !!used.add(k);
  s.preview = {
    text, ids: work.map(c => c.id), name: span(p, work[0], work.at(-1)), chapters: part.done, items,
    moments: list(value.moments).map(x => {
      const m = moments[num(x?.n)], after = String(x?.text || '').trim(), place = x?.chapter ? chapterIds[num(x.chapter)] : '';
      if (!m) return null;
      const move = after && place && place !== m.chapterId ? place : '';
      return (after !== m.before || move) && once(m.id) ? { ...m, text: after, to: move, on: true } : null;
    }).filter(Boolean),
    notes: list(value.notes).map(x => {
      const r = notes[num(x?.note)], after = String(x?.text || '').trim();
      if (!r) return null;
      const stage = STAGES.find(y => y.toLowerCase() === String(x.stage || '').trim().toLowerCase());
      const newStage = stage && stage !== r.stage ? stage : x.stage === '' && r.stage ? '' : undefined;
      return (after !== r.before || newStage !== undefined) && once(`${r.chapterId} ${r.key}`) ? { ...r, text: after, newStage, on: true } : null;
    }).filter(Boolean),
    leftovers: list(value.leftovers).filter(x => x?.what).slice(0, 5).map(x => ({ where: String(x.where || ''), what: String(x.what) })),
  };
  s.partial = null;
});

function apply(p, rerender) {
  const s = S(p), pv = s.preview;
  if (!pv) return;
  if (C().busy) { toast('The AI is still working on a chapter. Try again when it is done.'); return; }
  const chosen = pv.chapters.filter(x => x.on);
  keepCopy(p, `changing ${pv.name}`);
  const dress = dressCard(p);
  const { done, skipped } = applyChanges(p, [...chosen.flatMap(x => x.items), ...pv.items], (scene, c) => { dress(scene, c); if (chosen.some(x => x.items.includes(c))) delete scene.gap; });
  let left = skipped;
  const aim = { id: uid(), text: pv.text };
  for (const x of chosen) {
    const ch = findChapter(p, x.id)?.chapter;
    if (!ch) { left++; continue; }
    ch.aim = { ...aim };
    if (x.title !== x.was) { if (ch.title === x.was) ch.title = x.title; else left++; }
  }
  left += applyMoments(p, pv.moments) + applyNotes(p, pv.notes);
  s.preview = s.ideas = null;
  s.after = { name: pv.name, leftovers: pv.leftovers };
  if (chosen.length && p.aimDraft?.text.trim() === pv.text) p.aimDraft.text = '';
  touch(p, { now: true }); rerender();
  toast(`${pv.name}: ${done} card${done === 1 ? '' : 's'} changed.${left ? ` ${left} thing${left === 1 ? '' : 's'} left alone because you changed ${left === 1 ? 'it' : 'them'} meanwhile.` : ''}`);
}

// ---------- view ----------
export function stretchView(p) {
  const chs = chaptersOf(p);
  if (!hasPlan(p) || chs.length < 2) return '';
  const s = S(p), { from, to, text } = picked(p), busy = C().busy ? 'disabled' : '', pv = s.preview, now = working(), aims = aimsOf(p);
  const options = (on, min) => chs.map((c, i) => (i < min ? '' : `<option value="${c.id}" ${i === on ? 'selected' : ''}>${esc(chapterName(chs, c))}</option>`)).join('');
  return `
    <section class="velvet card stretch" id="stretch" data-book="${p.id}" ${fold('stretch')}>
      <h2 class="display sm">Change the direction of several chapters</h2>
      <p class="muted small">Know where the story should go, but not what happens in each chapter? Pick the chapters and say it in your own words. The AI works out each chapter and shows you before anything changes. The other chapters stay, and so does everything you have written.</p>
      <div class="row-actions stretch-pick">
        <label class="small">From <select class="field sm" data-str-in="from">${options(from, 0)}</select></label>
        <label class="small">to <select class="field sm" data-str-in="to">${options(to, from)}</select></label>
        <span class="muted small">${to - from + 1} chapter${to > from ? 's' : ''}</span>
      </div>
      <label class="lbl" for="str-text">What direction do you want for these chapters?</label>
      <textarea class="field" id="str-text" rows="5" data-str-in="text" placeholder="The big picture is enough, also what you don't want. e.g. Slow it down. Tate and Caleb should still be fighting it, Knox gets close first, and it ends with everyone finding out about Ryan. No cabin trip yet.">${esc(text)}</textarea>
      <div class="row-actions">
        <button class="btn ${pv ? 'btn-outline' : 'btn-gold'} sm" data-str="work" ${busy}>${now && now !== IDEAS ? esc(now) : pv ? 'Work it out again' : 'Work out these chapters'}</button>
        <button class="btn btn-outline sm" data-str="ideas" ${busy}>${now === IDEAS ? IDEAS : 'Give me 3 directions to pick from'}</button>
        <span class="muted small">${now ? 'You can keep working on this page meanwhile.' : 'You see every chapter first.'}</span></div>
      ${s.ideas?.length ? `<div class="stretch-ideas">${s.ideas.map((o, i) => `<div class="conn-beat"><div class="grow"><b>${i + 1}. ${esc(o.title)}</b><div>${esc(o.text)}</div></div>${o.used ? '<span class="small muted">✓ Added</span>' : `<button class="link-btn small" data-str="use" data-i="${i}">+ Use this</button>`}</div>`).join('')}</div>` : ''}
      ${pv ? previewView(p, pv) : ''}
      ${s.after ? `<p class="small">✓ ${esc(s.after.name)}: the cards below are changed. Edit them as you like, or open one chapter to talk it through. The plan from before is kept under Drafts, at the top of this page.</p>${leftoversView(p, s.after.leftovers)}` : ''}
      ${aims.length ? `<div class="stretch-aims"><span class="lbl">Directions you gave</span><p class="muted small">The AI follows these when it plans, writes and checks.</p>${aims.map(a => `
        <div class="gap-item"><b class="small">${esc(span(p, a.chapters[0], a.chapters.at(-1)))}</b><p class="small">${esc(a.text)}</p>
          <div class="row-actions"><button class="link-btn small" data-str="edit" data-id="${a.id}">Change it</button><button class="btn-ghost label" data-str="forget" data-id="${a.id}">Remove</button></div></div>`).join('')}</div>` : ''}
    </section>`;
}
const IDEAS = 'Thinking of directions…';

const tick = (what, i, on) => `<input type="checkbox" data-str-in="on" data-list="${what}" data-i="${i}" ${on ? 'checked' : ''}> `;
const applyText = pv => { const n = pv.chapters.filter(x => x.on).length; return n ? `Change ${n === 1 ? 'this chapter' : `these ${n} chapters`}` : 'Make these changes'; };
function previewView(p, pv) {
  const chs = chaptersOf(p), label = { edit: 'Change', add: 'New card', remove: 'Take out', written: 'Already written, so left alone' };
  const by = x => { const n = x.kept ? x.pov : personNamed(p, x.pov)?.name; return n ? ` <span class="muted">· POV ${esc(n)}</span>` : ''; };
  const chapter = (x, i) => `
        <div class="gap-item ${x.on ? '' : 'off'}">
          <label class="check small">${tick('chapters', i, x.on)}<b>${esc(x.title)}</b>${x.title !== x.was ? ` <span class="muted">· was ${esc(x.was)}</span>` : ''}</label>
          ${x.cards.map(c => `<p class="small"><b>${esc(c.title)}</b>${by(c)}${c.written ? ' <span class="muted">· already written, stays</span>' : c.kept ? ' <span class="muted">· stays</span>' : ''}<br>${esc(c.summary)}</p>`).join('')}
          ${x.items.length ? `<details class="small muted"><summary>What it was</summary>${x.before.map(c => `<p><b>${esc(c.title)}</b><br>${esc(c.summary || 'No summary')}</p>`).join('')}</details>` : ''}
        </div>`;
  const card = (c, i) => `
        <div class="gap-item ${c.on || c.kind === 'written' ? '' : 'off'}">
          <label class="check small">${c.kind === 'written' ? '' : tick('items', i, c.on)}<b>${label[c.kind]}: ${esc(c.title)}</b> <span class="muted">· ${esc(c.where)}</span></label>
          ${c.before && c.kind !== 'add' && c.kind !== 'written' ? `<p class="small muted"><s>${esc(c.before)}</s></p>` : ''}
          ${c.kind !== 'remove' ? `<p class="small">${c.kind === 'written' ? 'You may want to change it to: ' : ''}${esc(c.summary)}</p>` : ''}
          ${c.why ? `<p class="small muted">Why: ${esc(c.why)}</p>` : ''}
        </div>`;
  const place = id => { const c = chs.find(y => y.id === id); return c ? esc(chapterName(chs, c)) : ''; };
  const swap = (what, x, i, name, extra) => `
        <div class="gap-item ${x.on ? '' : 'off'}"><label class="check small">${tick(what, i, x.on)}<b>${name}</b></label>
          ${x.before && x.before !== x.text ? `<p class="small muted"><s>${esc(x.before)}</s></p>` : ''}<p class="small">${x.text ? esc(x.text) : x.before ? 'Taken out' : ''}${extra}</p></div>`;
  return `
      <div class="chapter-preview" id="str-preview">
        <span class="lbl">${esc(pv.name)}, the new version</span>
        ${pv.chapters.map(chapter).join('')}
        ${pv.items.length ? `<span class="lbl">Other chapters that no longer fit</span>${pv.items.map(card).join('')}` : ''}
        ${pv.moments.length || pv.notes.length ? `<span class="lbl">Timeline and relationship notes</span>${pv.moments.map((m, i) => swap('moments', m, i, 'Timeline', m.to ? ` <span class="muted">Now in ${place(m.to)}</span>` : '')).join('')}${pv.notes.map((x, i) => swap('notes', x, i, `${esc(x.label)} <span class="muted">· ${place(x.chapterId)}</span>`, x.newStage === undefined ? '' : ` <span class="muted">${x.newStage ? `Stage: ${esc(x.stage || 'none')} becomes ${esc(x.newStage)}` : `No longer ${esc(x.stage)} here`}</span>`)).join('')}` : ''}
        ${leftoversView(p, pv.leftovers)}
        <div class="row-actions"><button class="btn btn-gold sm" data-str="apply">${applyText(pv)}</button><button class="btn-ghost label" data-str="drop">Don't change anything</button></div>
        <p class="muted small">Untick any chapter you want to keep as it is. Not right? Change what you wrote above and press Work it out again.</p>
      </div>`;
}

// ---------- clicks and typing ----------
export function handleStretchClick(e, p, rerender) {
  const b = e.target.closest('[data-str]');
  if (!b) return false;
  const s = S(p), op = b.dataset.str;
  if (op === 'work') {
    if (!picked(p).text.trim()) { toast('Say what direction you want first, or ask for 3 to pick from.'); $('#str-text')?.focus(); return true; }
    workOut(p);
  } else if (op === 'ideas') ideas(p);
  else if (op === 'apply') apply(p, rerender);
  else if (op === 'drop') { s.preview = null; redraw(p); }
  else if (op === 'use') {
    const o = s.ideas[Number(b.dataset.i)], d = draft(p);
    o.used = true; d.text = [d.text.trim(), o.text].filter(Boolean).join('\n\n');
    touch(p); redraw(p);
  } else if (op === 'forget') {
    chaptersOf(p).forEach(c => { if (c.aim?.id === b.dataset.id) delete c.aim; });
    touch(p); redraw(p); toast('Direction removed. The cards stay as they are.');
  } else {
    // From an opened chapter, or a direction given before.
    const a = op === 'edit' && aimsOf(p).find(x => x.id === b.dataset.id), d = draft(p);
    if (a) Object.assign(d, { from: a.chapters[0].id, to: a.chapters.at(-1).id, text: a.text });
    else {
      const chs = chaptersOf(p), i = chs.findIndex(c => c.id === b.dataset.id);
      d.from = chs[i].id;
      if (chs.findIndex(c => c.id === d.to) <= i) d.to = chs[Math.min(chs.length - 1, i + 4)].id;
    }
    touch(p); openFold('stretch'); redraw(p);
    $('#stretch').scrollIntoView({ block: 'start', behavior: 'smooth' });
    $('#str-text').focus({ preventScroll: true });
  }
  return true;
}

export function handleStretchInput(e, p) {
  const t = e.target, k = t.dataset.strIn;
  if (!k) return false;
  if (k === 'on') {
    const pv = S(p).preview;
    pv[t.dataset.list][Number(t.dataset.i)].on = t.checked;
    t.closest('.gap-item').classList.toggle('off', !t.checked);
    $('[data-str="apply"]').textContent = applyText(pv);
    return true;
  }
  const d = draft(p);
  d[k] = t.value;
  touch(p);
  if (k !== 'text') {
    const chs = chaptersOf(p), at = id => chs.findIndex(c => c.id === id);
    if (at(d.to) < at(d.from)) d.to = d.from;
    redraw(p);
  }
  return true;
}
