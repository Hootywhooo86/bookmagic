// "Add something new to your plan" on the Plan. For everything the author thinks of after the plan was made: a new idea,
// a storyline, couple, character or place they finished later. The AI reads the whole plan and says where it fits: the
// chapters that need it, and the ones where a hint could go. Every change is shown first and ticked by the author; the
// rest of the plan stays as it is. The idea itself is kept with the notes it belongs to, so every AI knows it from then on.
//   p.weaveDraft = { text, keys }          what is being asked (keys: see woven.js)
//   p.plants = [{ id, sceneId, text }]     hints for scenes that are already written, for the author to put in
import { state, $, esc, touch, toast } from './app.js';
import { CODEX_TYPES, chapterName, chapterTag, chapterTags, findChapter, findScene, newCodexEntry, sayTags, tagReader, uid } from './store.js';
import { completeJson, pickModel } from './ai.js';
import { bookSystem } from './prompts.js';
import { STAGES, chaptersOf } from './relations.js';
import { ensureLayers, findCouple, hasPlan, layerRows } from './couples.js';
import { arcsOf, KINDS } from './arcs.js';
import { applyLove, cleanStep } from './love.js';
import { addMoments } from './timeline.js';
import { keepCopy } from './drafts.js';
import { applyChanges, cardsNow, cleanChanges } from './cardchanges.js';
import { fold, openFold } from './fold.js';
import { personNamed } from './pov.js';
import { holdTellers } from './povview.js';
import { markWoven, printOf, sourcesNow } from './woven.js';
import { C, applyMoments, applyNotes, autoMomentsText, dressCard, leftoversView, list, momentsNow, notesHere, num, pictureFor, readMoments, readNotes, redraw as redrawChapter } from './chapterplan.js';

const ROLE = 'You are a story architect helping a novelist work something new into a plan they are happy with. You follow the author\'s idea, never replace it, and leave everything else alone. Reply with JSON only.';
const JOBS = { hint: 'Hint', happens: 'It happens', after: 'What it sets off' };
// One entry per book, while the app is open: { preview, fix, done }.
const S = p => ((state.ui.weave ||= {})[p.id] ||= {});
const draft = p => (p.weaveDraft ||= { text: '', keys: [] });
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const andList = l => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);

// ---------- what the AI is asked ----------
function prompt(p, text, picks, notes, before, fix) {
  const chs = chaptersOf(p), tag = c => chapterTag(chs, c);
  return {
    system: bookSystem(p, ROLE),
    messages: [{ role: 'user', content: `${pictureFor(p, []).text}

${autoMomentsText(p)}${notes.length ? `RELATIONSHIP NOTES:\n${notes.map((x, i) => `[R${i + 1}] ${tag(findChapter(p, x.chapterId).chapter)}, ${x.label}${x.stage ? ` (${x.stage})` : ''}: ${x.before || '(no note)'}`).join('\n')}\n\n` : ''}THE AUTHOR WANTS TO ADD THIS TO THE PLAN ABOVE:
${text ? `Their new idea:\n"""\n${text}\n"""\n` : ''}${picks.length ? `${text ? 'It belongs with these notes of theirs' : 'These notes of theirs, which they wrote or changed after the plan was made'}. The cards may not show them yet, or only an older version:\n${picks.map(x => `"""\n${x.text}\n"""`).join('\n')}\n` : ''}${text && picks.length ? 'Fit in the new idea first, and whatever in those notes it needs that no card shows yet.\n' : ''}${fix ? `\nYou suggested this before:\n${before}\nThe author says about it: """\n${fix}\n"""\nFollow that, and give the complete list again.\n` : ''}
They like their plan and are working through it. Do not improve or rework it. Their words may be loose: work out what they mean, and build it on what these people have already done. Find the best place for it in the whole book, then make the fewest changes that make it feel planned from the start.

1. "fit": two to four plain sentences to the author: where it fits best and why there, and how it builds up. If the cards already show all of it, say that and leave the lists empty.
2. "changes": the cards it touches, in story order. Each has:
- "need": "must" for what the story cannot do without (the thing itself, the least a reader has to know before it, what it has to set off), or "could" for a place where a small hint, mention or echo would make it richer. Usually 2 to 10 musts, and up to 6 coulds in chapters that suit it.
- "job": "hint" (it is planted or foreshadowed before it happens), "happens" (the thing itself, one card for each step) or "after" (somebody reacts, or it has consequences).
- "type": "edit" for an existing scene tag, with its complete new summary: keep everything the card says and work the new part in. Or "add" for a new scene after the given scene tag, or after a chapter tag like "${tag(chs.at(-1))}" to put it first in that chapter. Prefer "edit"; add a scene only for something that needs its own. "remove" only when a card cannot be true any more and nothing in it is worth keeping.
- "title", "summary" (2 to 4 sentences), "pov" name and "threads" names (for a new storyline, use its name from "home"). "why": a few words on what it does there.
- A scene marked ALREADY WRITTEN cannot be changed here. Prefer a card that is not written yet. If a written one really needs something, use "edit" with, as "summary", only what the author should put in: one or two sentences, saying where in the scene.
- Hints come before what they hint at and never give it away. Nobody knows, is or does anything the plan makes impossible at that point. Do not pile everything into one chapter.
- Also "edit" (as a must) any card that the new part makes untrue.
3. "steps": only if it moves a relationship to a new stage: who, the stage (one of: ${STAGES.join(', ')}), the chapter tag, and "how" in one sentence.
4. "newMoments": the few big events and discoveries in it for the timeline, one short sentence each, with the chapter tag and who is in it. For a discovery also "learner" and "secret". Not for hints, and not for anything already in the timeline or in "steps".
5. "moments": moments already in the timeline, by number, that this makes untrue or moves. "text" is how it should read, or "" if it does not happen at all. "chapter" is the tag of its new chapter, or "".
6. "notes": relationship notes from the R list that this makes untrue, with the corrected "text", or "" if nothing is left of it, and "chapter" "".
7. "entries": people and places in it that the Codex does not have yet: "type" (${CODEX_TYPES.map(t => t.id).join(', ')}), "name", and a "description" of one to three sentences with only what the author said or clearly implied.
8. "home": which of the author's notes the new idea belongs with: "type" is "storyline" (villains, threats, secrets, family: anything that is not a love story), "couple", "codex" (it is only a fact about one person or place) or "plot" (none of these). "name" is the existing storyline or entry, a short name for a new storyline, or the two people as "A & B". For a new storyline also "kind" (one of: ${KINDS.join(', ')}) and "who".
9. "points": if it belongs to a storyline, the plot points that storyline does not have yet, in order, one or two sentences each. "after" is the number of the existing plot point it follows, 0 for the start.
10. "clashes": at most 5 places where it does not agree with something the author wrote themselves, in one plain sentence each, with "where": "Story map", "Layers", "Relationships", "Codex" or "Calendar". The author decides those.
Leave a list empty when there is nothing. Never write a tag like C3 or S12 in a text: say "Chapter 3" or "the prologue".

Return JSON exactly like: {"fit":"...","changes":[{"need":"must","job":"hint","type":"edit","scene":"S3","title":"...","summary":"...","pov":"name","threads":["thread name"],"why":"..."}],"steps":[{"who":["name","name"],"stage":"Flirting","chapter":"C5","how":"..."}],"newMoments":[{"text":"...","chapter":"C9","who":["name"],"learner":"","secret":""}],"moments":[{"n":12,"text":"...","chapter":""}],"notes":[{"note":"R1","text":"...","chapter":""}],"entries":[{"type":"character","name":"...","description":"..."}],"home":{"type":"storyline","name":"...","kind":"Villain","who":["name"]},"points":[{"after":2,"text":"..."}],"clashes":[{"where":"Layers","what":"..."}]}` }],
  };
}

// ---------- where the idea is kept ----------
// One note picked: it goes there. Otherwise where the AI says it belongs, if that exists.
function homeFor(p, picks, raw) {
  const type = String(raw?.type || '').toLowerCase(), name = String(raw?.name || '').trim(), low = name.toLowerCase();
  if (picks.length === 1) {
    const [kind, id] = picks[0].key.split(':');
    if (id) return { type: kind, id, label: picks[0].label };
    return { type: kind, label: picks[0].label };
  }
  if (type === 'storyline' && name) {
    const a = arcsOf(p).find(x => (x.title.trim() || x.kind).toLowerCase() === low);
    if (a) return { type: 'arc', id: a.id, label: a.title.trim() || a.kind };
    return { type: 'arc', id: '', label: name, kind: KINDS.find(k => k.toLowerCase() === String(raw.kind || '').toLowerCase()) || 'Something else', who: list(raw.who).map(String) };
  }
  if (type === 'couple') {
    const [a, b] = name.split(/\s*(?:&|\band\b)\s*/i).map(n => personNamed(p, n)), row = a && b && findCouple(p, a.id, b.id);
    if (row) return { type: 'love', id: row.key, label: row.label };
  }
  if (type === 'codex') {
    const e = p.codex.find(x => x.name.toLowerCase() === low) || personNamed(p, name);
    if (e) return { type: 'codex', id: e.id, label: e.name };
  }
  return { type: 'story', label: 'My Story map' };
}
const PLACES = { arc: 'Layers', concept: 'Layers', love: 'Relationships', codex: 'the Codex', story: 'the Plan' };

// Put the author's words and the plot points they ticked there. False when that note is gone.
function keepIdea(p, home, text, points) {
  const add = (o, k, gap = '\n\n') => { if (text && !(o[k] || '').includes(text)) o[k] = [(o[k] || '').trim(), text].filter(Boolean).join(gap); };
  if (home.type === 'arc') {
    let a = arcsOf(p).find(x => x.id === home.id);
    if (!a && home.id) return false;
    if (!a) {
      a = { id: uid(), title: home.label, kind: home.kind, who: [...new Set(home.who.map(n => personNamed(p, n)?.id).filter(Boolean))], text: '', points: [] };
      arcsOf(p).push(a); home.id = a.id;
    }
    add(a, 'text');
    // From last to first, so the numbers the AI was shown stay right. Points with one number keep their order.
    for (const x of [...points].reverse()) {
      const i = x.afterId ? a.points.findIndex(y => y.id === x.afterId) : -1;
      a.points.splice(x.afterId && i < 0 ? a.points.length : i + 1, 0, { id: uid(), text: x.text });
    }
  } else if (home.type === 'love') {
    const row = layerRows(p).find(r => r.key === home.id);
    if (!row) return false;
    add(row.owner, row.main ? 'loveNote' : 'arc', ' Later: ');
  } else if (home.type === 'codex') {
    const e = p.codex.find(x => x.id === home.id);
    if (!e) return false;
    add(e, 'description');
  } else if (home.type === 'concept') add(ensureLayers(p), 'concept');
  else add(p, 'keyMoments');
  return true;
}
const keyOf = home => (home.id ? `${home.type}:${home.id}` : home.type);

// ---------- asking ----------
function redraw(p) {
  const el = $('#weave');
  if (el?.dataset.book === p.id) {
    const at = el.contains(document.activeElement) ? document.activeElement : null, id = at?.id, pos = at?.selectionStart;
    el.outerHTML = weaveView(p);
    const again = id && document.getElementById(id);
    if (again) { again.focus({ preventScroll: true }); try { again.setSelectionRange(pos, pos); } catch { /* not a text box */ } }
  }
  redrawChapter(p);
}

const said = pv => `${pv.fit}\n${pv.items.map(c => `- [${c.need}] ${c.where}: ${c.title}: ${c.summary}`).join('\n')}`;

async function workOut(p, fix = '') {
  const c = C(), s = S(p), d = draft(p);
  if (c.busy) { toast('The AI is still working on your chapters. Try again when it is done.'); return; }
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  // "Work it out again" is about the same idea, also when the box has something else in it by now.
  const old = fix ? s.preview : null, text = old ? old.text : d.text.trim(), keys = old ? old.keys : d.keys;
  const picks = sourcesNow(p).filter(x => keys.includes(x.key));
  c.busy = { id: 'weave', what: 'weave' }; s.done = null; redraw(p);
  try {
    // The book as the AI sees it: anything may be edited while it thinks.
    const chs = chaptersOf(p), scenes = cardsNow(p), chapterOf = tagReader(chs), moments = momentsNow(p);
    const notes = chs.flatMap(x => notesHere(p, x)), prints = Object.fromEntries(picks.map(x => [x.key, printOf(p, x.key)]));
    const arcPoints = new Map(arcsOf(p).map(a => [a.id, a.points.filter(x => x.text.trim()).map(x => x.id)]));
    const { value, cut } = await completeJson({ settings: state.settings, task: 'chat', action: 'weave', maxTokens: 8000, ...prompt(p, text, picks, notes, old ? said(old) : '', fix) }, 'changes', 'where this fits');
    if (cut) throw new Error('The AI stopped before it had gone through the whole plan, so nothing was changed. Press the button again.');
    const say = t => sayTags(chs, t || '').trim(), order = new Map(scenes.map((x, i) => [x.id, i]));
    const items = cleanChanges(p, value.changes, scenes, chapterOf).map(x => {
      const need = String(x.raw.need).toLowerCase() === 'could' ? 'could' : 'must', job = String(x.raw.job || '').toLowerCase();
      const first = scenes.findIndex(y => y.chapterId === x.chapterId);
      return { ...x, summary: say(x.summary), why: say(x.why), need, job: JOBS[job] ? job : '', on: need === 'must', at: x.sceneId ? order.get(x.sceneId) + (x.kind === 'add' ? .5 : 0) : first - .5 };
    }).sort((a, b) => a.at - b.at);
    await holdTellers(p, items);
    const home = homeFor(p, picks, value.home), had = arcPoints.get(home.id) || [];
    const known = new Set(p.codex.flatMap(e => [e.name, ...(e.aliases || [])]).map(n => n.toLowerCase()));
    const pv = {
      text, keys: picks.map(x => x.key), prints, items, home: { ...home, on: true }, fit: say(value.fit),
      steps: list(value.steps).map(x => { const st = cleanStep(x), chapterId = chapterOf(x?.chapter); return st && chapterId ? { ...st, how: say(st.how), chapterId, on: true } : null; }).filter(Boolean),
      fresh: list(value.newMoments).filter(x => x?.text).map(x => ({ text: say(x.text), chapterId: chapterOf(x.chapter), who: list(x.who).map(String), learner: String(x.learner || '').trim(), secret: say(x.secret), on: true })),
      moments: readMoments(p, value.moments, moments, chapterOf),
      notes: readNotes(p, value.notes, notes, chapterOf),
      entries: list(value.entries).filter(x => x?.name && !known.has(String(x.name).trim().toLowerCase()) && !personNamed(p, x.name)).map(x => ({ type: CODEX_TYPES.some(t => t.id === x.type) ? x.type : 'character', name: String(x.name).trim(), description: say(x.description), on: true })),
      points: home.type === 'arc' ? list(value.points).filter(x => x?.text).map(x => ({ text: say(x.text), afterId: had[Math.min(had.length, Number(x.after) || 0) - 1] || '', on: true })) : [],
      leftovers: list(value.clashes).filter(x => x?.what).slice(0, 5).map(x => ({ where: String(x.where || ''), what: say(x.what) })),
    };
    s.fix = '';
    if (items.length || pv.steps.length || pv.fresh.length || pv.moments.length || pv.notes.length || pv.entries.length || pv.points.length) s.preview = pv;
    else { s.preview = null; s.done = { text: pv.fit || 'The AI says your plan already shows this.', leftovers: pv.leftovers }; if (!text) { markWoven(p, pv.keys); d.keys = []; touch(p); } }
  } catch (e) { toast(e.message, 'error'); }
  c.busy = null; redraw(p);
}

// ---------- the author said yes ----------
function apply(p, rerender) {
  const s = S(p), pv = s.preview;
  if (!pv) return;
  if (C().busy) { toast('The AI is still working on your chapters. Try again when it is done.'); return; }
  keepCopy(p, 'adding something new');
  const on = l => l.filter(x => x.on);
  // Notes the author changed since the AI read them stay on the list of things that are new.
  const same = pv.keys.filter(k => printOf(p, k) === pv.prints[k]);
  // New people first, so cards, steps and moments can name them.
  for (const x of on(pv.entries)) {
    const e = newCodexEntry(x.type, x.name);
    e.description = x.description;
    if (x.type === 'character') e.role = pv.home.kind === 'Villain' && pv.home.who?.some(n => n.toLowerCase() === x.name.toLowerCase()) ? 'villain' : 'side';
    if (p.seriesId) e.shared = true;
    p.codex.push(e); same.push(`codex:${e.id}`);
  }
  let left = 0;
  const points = on(pv.points);
  if ((pv.home.on && pv.text) || points.length) {
    if (keepIdea(p, pv.home, pv.home.on ? pv.text : '', points)) { if (!pv.keys.includes(keyOf(pv.home))) same.push(keyOf(pv.home)); } else left++;
  }
  // A new storyline gets its own thread, so its cards can be followed on the Plan like the others.
  const named = c => list(c.raw.threads).some(n => String(n).toLowerCase() === pv.home.label.toLowerCase());
  if (pv.home.type === 'arc' && pv.home.id && !(p.threads ||= []).some(t => t.name.toLowerCase() === pv.home.label.toLowerCase()) && on(pv.items).some(named)) {
    p.threads.push({ id: uid(), name: pv.home.label, kind: 'plot', arc: '', who: [...arcsOf(p).find(a => a.id === pv.home.id).who], color: '#9fb4d6' });
  }
  const written = on(pv.items).filter(x => x.kind === 'written' && findScene(p, x.sceneId));
  const { done, skipped } = applyChanges(p, pv.items, dressCard(p));
  left += skipped;
  for (const x of written) (p.plants ||= []).push({ id: uid(), sceneId: x.sceneId, text: x.summary });
  left += applyNotes(p, on(pv.notes)) + applyMoments(p, on(pv.moments));
  const steps = on(pv.steps);
  if (steps.length) left += steps.length - applyLove(p, steps, [], { own: true });
  const chs = chaptersOf(p), tags = chapterTags(chs), tagOf = id => tags[chs.findIndex(x => x.id === id)] || '';
  addMoments(p, on(pv.fresh).map(x => ({ ...x, kind: x.learner ? 'discovery' : 'event', lane: pv.home.type === 'arc' || pv.home.type === 'love' ? pv.home.label : 'Main story', chapter: tagOf(x.chapterId) })));
  markWoven(p, same);
  const d = draft(p);
  if (d.text.trim() === pv.text) d.text = '';
  d.keys = d.keys.filter(k => !pv.keys.includes(k));
  s.preview = null;
  s.done = { text: `${plural(done, 'card')} changed. Edit them as you like. The plan from before is kept under Drafts, at the top of this page.`, leftovers: pv.leftovers };
  touch(p, { now: true }); rerender();
  $('#weave')?.scrollIntoView({ block: 'start' }); // the list was long: show what is done and what is left
  toast(`Added to your plan: ${plural(done, 'card')} changed.${left ? ` ${plural(left, 'thing')} left alone because ${left === 1 ? 'it was' : 'they were'} changed or set by you.` : ''}`);
}

// ---------- view ----------
/** One line near the top of the Plan, when the author's notes have moved on since the plan was made. */
export function newsLine(p) {
  if (!hasPlan(p)) return '';
  const news = sourcesNow(p).filter(x => x.news);
  if (!news.length) return '';
  const some = news.slice(0, 4).map(x => x.label), more = news.length - some.length;
  return `<p class="small weave-news"><b>New or changed since your plan was made:</b> ${esc(andList(more ? [...some, `${more} more`] : some))}. <button class="link-btn small" data-weave="go">See where ${news.length === 1 ? 'it fits' : 'they fit'} in</button> <button class="link-btn small" data-weave="known">${news.length === 1 ? 'It is' : 'They are'} in my plan already</button></p>`;
}

export function weaveView(p) {
  if (!hasPlan(p)) return '';
  const s = S(p), d = draft(p), pv = s.preview, busy = C().busy, mine = busy?.id === 'weave', all = sourcesNow(p);
  const chip = x => `<button class="pick ${d.keys.includes(x.key) ? 'on' : ''}" data-weave="pick" data-key="${esc(x.key)}">${esc(x.label)}${x.news ? ` <span class="muted">· ${x.news}</span>` : ''}</button>`;
  const news = all.filter(x => x.news || d.keys.includes(x.key)), rest = all.filter(x => !news.includes(x));
  const groups = [...new Set(rest.map(x => x.group))];
  const plants = (p.plants || []).map(x => ({ ...x, at: findScene(p, x.sceneId) })).filter(x => x.at);
  return `
    <section class="velvet card weave" id="weave" data-book="${p.id}" ${fold('weave')}>
      <h2 class="display sm">Add something new to your plan</h2>
      <p class="muted small">Thought of something later, or finished more of your Layers, Relationships or Codex? The AI reads your whole plan and shows you which chapters need it and where a hint could go. You say yes or no to each one, and the rest of your plan stays as it is.</p>
      <label class="lbl" for="weave-text">What do you want to add?</label>
      <textarea class="field" id="weave-text" rows="4" data-weave-in="text" placeholder="Say it however it comes out. e.g. Ryan has been paying Lexi's rent the whole time, and Tate finds the receipts.">${esc(d.text)}</textarea>
      ${all.length ? `<span class="lbl">Which of your notes is it about?</span>
      <p class="muted small">Pick one or more, or none if it is a new idea. To fit in a whole note as you wrote it, pick it and leave the box empty.</p>
      ${news.length ? `<div class="chips-pick">${news.map(chip).join('')}</div>` : ''}
      ${rest.length ? `<details ${s.rest ? 'open' : ''}><summary class="small" data-weave="rest">${news.length ? 'Pick from the rest of my notes' : 'Pick from my notes'}</summary>${groups.map(g => `<p class="small muted">${g}</p><div class="chips-pick">${rest.filter(x => x.group === g).map(chip).join('')}</div>`).join('')}</details>` : ''}` : ''}
      <div class="row-actions"><button class="btn ${pv ? 'btn-outline' : 'btn-gold'} sm" data-weave="work" ${busy ? 'disabled' : ''}>${mine ? 'Reading your plan…' : 'Show me where it fits'}</button>
        <span class="muted small">${mine ? 'You can keep working on this page meanwhile.' : 'Nothing changes until you say yes.'}</span></div>
      ${pv ? previewView(p, pv, busy) : ''}
      ${s.done ? `<p class="small">✓ ${esc(s.done.text)}</p>${leftoversView(p, s.done.leftovers)}` : ''}
      ${plants.length ? `<span class="lbl">To put in scenes you have already written</span>${plants.map(x => `
        <div class="gap-item"><b class="small">${esc(x.at.chapter.title)} / ${esc(x.at.scene.title)}</b><p class="small">${esc(x.text)}</p>
          <div class="row-actions"><a class="link-btn small" href="#/b/${p.id}/write/${x.sceneId}">Open the scene</a><button class="link-btn small" data-weave="planted" data-id="${x.id}">Done</button></div></div>`).join('')}` : ''}
    </section>`;
}

const tick = (key, i, on) => `<input type="checkbox" data-weave-in="on" data-list="${key}" data-i="${i}" ${on ? 'checked' : ''}> `;
function applyText(pv) {
  const n = pv.items.filter(x => x.on && x.kind !== 'written').length;
  return n ? `Yes, change ${n === 1 ? 'this card' : `these ${n} cards`}` : 'Yes, save this';
}
function previewView(p, pv, busy) {
  const chs = chaptersOf(p), place = id => { const c = findChapter(p, id)?.chapter; return c ? esc(chapterName(chs, c)) : 'No chapter yet'; };
  const what = { edit: 'Change', add: 'New card', remove: 'Take out', written: 'Already written' };
  const card = ([c, i]) => {
    const pov = !['remove', 'written'].includes(c.kind) && personNamed(p, c.pov)?.name;
    return `
        <div class="gap-item ${c.on ? '' : 'off'}">
          <label class="check small">${tick('items', i, c.on)}<b>${place(c.chapterId)}</b> <span class="muted">· ${c.job ? `${JOBS[c.job]} · ` : ''}${what[c.kind]}: ${esc(c.title)}${pov ? ` · POV ${esc(pov)}` : ''}</span></label>
          ${c.kind === 'edit' || c.kind === 'remove' ? (c.before ? `<p class="small muted"><s>${esc(c.before)}</s></p>` : '') : ''}
          ${c.kind === 'remove' ? '' : `<p class="small">${c.kind === 'written' ? 'For you to put in: ' : ''}${esc(c.summary)}</p>`}
          ${c.why ? `<p class="small muted">Why: ${esc(c.why)}</p>` : ''}
        </div>`;
  };
  const row = (key, x, i, name, text, old = '') => `
        <div class="gap-item ${x.on ? '' : 'off'}"><label class="check small">${tick(key, i, x.on)}<b>${name}</b></label>${old && old !== text ? `<p class="small muted"><s>${esc(old)}</s></p>` : ''}<p class="small">${text ? esc(text) : 'Taken out'}</p></div>`;
  const items = pv.items.map((c, i) => [c, i]), must = items.filter(x => x[0].need === 'must'), could = items.filter(x => x[0].need === 'could');
  const rest = [
    ...(pv.text ? [row('home', pv.home, 0, `Keep your idea with ${esc(pv.home.label)} <span class="muted">· in ${PLACES[pv.home.type]}</span>`, pv.text)] : []),
    ...pv.points.map((x, i) => row('points', x, i, `New plot point <span class="muted">· ${esc(pv.home.label)}</span>`, x.text)),
    ...pv.entries.map((x, i) => row('entries', x, i, `New in your Codex: ${esc(x.name)}`, x.description || 'No notes yet')),
    ...pv.steps.map((x, i) => row('steps', x, i, `${esc(x.who.join(' & '))}: ${esc(x.stage)} <span class="muted">· ${place(x.chapterId)}</span>`, x.how || x.stage)),
    ...pv.fresh.map((x, i) => row('fresh', x, i, `Timeline <span class="muted">· ${place(x.chapterId)}</span>`, x.text)),
    ...pv.moments.map((x, i) => row('moments', x, i, `Timeline${x.to ? ` <span class="muted">· moves to ${place(x.to)}</span>` : ''}`, x.text, x.before)),
    ...pv.notes.map((x, i) => row('notes', x, i, `${esc(x.label)} <span class="muted">· ${place(x.to || x.chapterId)}</span>`, x.text, x.before)),
  ];
  return `
      <div class="chapter-preview" id="weave-preview">
        <span class="lbl">Where it fits</span>
        ${pv.fit ? `<p>${esc(pv.fit)}</p>` : ''}
        ${must.length ? `<span class="lbl">These chapters need it</span>${must.map(card).join('')}` : ''}
        ${could.length ? `<span class="lbl">These chapters could mention it</span><p class="muted small">Not needed, but it would feel more planned. Tick the ones you like.</p>${could.map(card).join('')}` : ''}
        ${rest.length ? `<span class="lbl">So the rest of your notes match</span>${rest.join('')}` : ''}
        ${leftoversView(p, pv.leftovers)}
        <div class="row-actions"><button class="btn btn-gold sm" data-weave="apply" ${busy ? 'disabled' : ''}>${applyText(pv)}</button><button class="btn-ghost label" data-weave="drop">No, don't change anything</button></div>
        <label class="lbl" for="weave-fix">Not quite right?</label>
        <textarea class="field" id="weave-fix" rows="2" data-weave-in="fix" placeholder="e.g. Not before Chapter 20, and Knox should be the one who finds out">${esc(S(p).fix || '')}</textarea>
        <div class="row-actions"><button class="btn btn-outline sm" data-weave="again" ${busy ? 'disabled' : ''}>Work it out again</button></div>
      </div>`;
}

// ---------- clicks and typing ----------
export function handleWeaveClick(e, p, rerender) {
  const b = e.target.closest('[data-weave]');
  if (!b) return false;
  const s = S(p), d = draft(p), op = b.dataset.weave;
  if (op === 'rest') { s.rest = !b.parentElement.open; return true; } // the browser opens and closes it
  if (op === 'work') {
    if (!d.text.trim() && !sourcesNow(p).some(x => d.keys.includes(x.key))) { toast('Say what you want to add, or pick one of your notes.'); $('#weave-text')?.focus(); return true; }
    workOut(p);
  } else if (op === 'again') {
    if (!s.fix?.trim()) { toast('Say what should be different first.'); $('#weave-fix')?.focus(); return true; }
    workOut(p, s.fix.trim());
  } else if (op === 'apply') apply(p, rerender);
  else if (op === 'go') {
    d.keys = sourcesNow(p).filter(x => x.news).map(x => x.key);
    touch(p); openFold('weave'); redraw(p);
    $('#weave').scrollIntoView({ block: 'start', behavior: 'smooth' });
  } else if (op === 'known') { markWoven(p); touch(p); rerender(); }
  else {
    if (op === 'pick') { const k = b.dataset.key; d.keys = d.keys.includes(k) ? d.keys.filter(x => x !== k) : [...d.keys, k]; }
    else if (op === 'drop') s.preview = null;
    else if (op === 'planted') p.plants = p.plants.filter(x => x.id !== b.dataset.id);
    touch(p); redraw(p);
  }
  return true;
}

export function handleWeaveInput(e, p) {
  const t = e.target, k = t.dataset.weaveIn;
  if (!k) return false;
  const s = S(p);
  if (k === 'on') {
    const pv = s.preview;
    (t.dataset.list === 'home' ? pv.home : pv[t.dataset.list][Number(t.dataset.i)]).on = t.checked;
    t.closest('.gap-item').classList.toggle('off', !t.checked);
    $('[data-weave="apply"]').textContent = applyText(pv);
  } else if (k === 'fix') s.fix = t.value;
  else { draft(p).text = t.value; touch(p); }
  return true;
}
