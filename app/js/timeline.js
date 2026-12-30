// Timeline: the order things happen in, across every layer of the story.
// The AI reads the author's brain dump and pulls out events and discoveries ("Caleb learns Knox
// slept with Tate"), including backstory from before chapter 1, with what must come before what.
// The author adds and edits moments, drags them into another chapter (plandrag.js), and is asked about
// the ones that look out of order (someone finds out before the thing happened). Discoveries feed "Who knows what".
import { state, $, esc, touch, toast } from './app.js';
import { uid, newCodexEntry, chapterName, chapterNo, chapterTags, tagReader } from './store.js';
import { completeJson, pickModel } from './ai.js';
import { arcsText, hasArcs } from './arcs.js';
import { bookSystem, codexForPlanning, authorTalk } from './prompts.js';
import { wishLines } from './couples.js';
import { layoutForPlanning } from './layout.js';
import { calendarForPlanning } from './calendar.js';
import { chaptersOf, ensureRel } from './relations.js';
import { relevant } from './focus.js';
import { fold } from './fold.js';

const T = () => (state.ui.tl ||= { view: 'list', lane: '' });
const COLORS = ['#c59a5c', '#d98c7f', '#7fa877', '#7f9fcf', '#b48ac6', '#cdb34f', '#66b5a8', '#d0875a', '#9a918a', '#e68aa8'];

const LEAK = /\s*\([^()]*; (?:C\d+|PROLOGUE(?: \d+)?|EPILOGUE(?: \d+)?|no chapter yet)\)\s*$/;
export function ensureTimeline(p) {
  p.timeline ||= [];
  p.lanes ||= [];
  // The AI sometimes copied the lane and chapter tag it was shown into the moment itself: "... (Tate & Wren; C14)".
  for (const e of p.timeline) if (LEAK.test(e.text)) e.text = e.text.replace(LEAK, '');
  return p;
}

const charByName = (p, name) => {
  const n = String(name || '').toLowerCase().trim();
  if (!n) return null;
  return p.codex.find(e => e.type === 'character' && (e.name.toLowerCase() === n || e.name.toLowerCase().split(/\s+/)[0] === n.split(/\s+/)[0] || e.aliases.some(a => a.toLowerCase() === n)));
};
const laneOf = (p, id) => p.lanes.find(l => l.id === id);
export function laneByName(p, name) {
  if (!name) return null;
  let l = p.lanes.find(x => x.name.toLowerCase() === name.toLowerCase());
  if (!l) { l = { id: uid(), name, color: COLORS[p.lanes.length % COLORS.length] }; p.lanes.push(l); }
  return l;
}

// Where a moment sits: '__back' (before the book), a chapter id, or '' when it has no chapter (or that chapter is gone).
export const placeOf = (p, e, chs = chaptersOf(p)) => (e.backstory ? '__back' : chs.some(c => c.id === e.chapterId) ? e.chapterId : '');

// Position of an event in story time: backstory first, then by chapter, then by its order.
function rank(p) {
  const chs = chaptersOf(p);
  const at = new Map([['__back', -1], ...chs.map((c, i) => [c.id, i]), ['', 9999]]);
  const pos = new Map(p.timeline.map(e => [e, at.get(placeOf(p, e, chs))]));
  return [...p.timeline].sort((a, b) => pos.get(a) - pos.get(b) || a.order - b.order);
}

// Order problems: something that depends on an event happens before it.
// A moment with no chapter yet is listed last only because nobody placed it, so it can't be out of order with one that is placed.
export function conflicts(p) {
  const chs = chaptersOf(p);
  const list = rank(p);
  const pos = new Map(list.map((e, i) => [e.id, i]));
  const out = [];
  for (const e of list) {
    for (const dep of e.after || []) {
      const d = list[pos.get(dep)];
      if (d && pos.get(dep) > pos.get(e.id) && !placeOf(p, d, chs) === !placeOf(p, e, chs)) out.push({ item: e, dep: d });
    }
  }
  return out;
}

/** Put a moment in a place (see placeOf), before another moment there, or at the end when beforeId is empty. False if nothing changed. */
export function moveMoment(p, id, place, beforeId = '') {
  const ev = p.timeline.find(e => e.id === id);
  if (!ev || beforeId === id) return false;
  const chs = chaptersOf(p);
  const old = placeOf(p, ev, chs);
  const there = rank(p).filter(e => placeOf(p, e, chs) === place);
  if (old === place && (there[there.indexOf(ev) + 1]?.id || '') === beforeId) return false;
  const rest = there.filter(e => e !== ev);
  const at = beforeId ? rest.findIndex(e => e.id === beforeId) : -1;
  rest.splice(at < 0 ? rest.length : at, 0, ev);
  ev.backstory = place === '__back';
  ev.chapterId = ev.backstory ? '' : place;
  const others = rank(p).filter(e => !rest.includes(e));
  [...others, ...rest].forEach((e, i) => { e.order = i; });
  if (ev.love && old !== place) moveLoveStep(chs.find(c => c.id === old), chs.find(c => c.id === place), ev.love);
  syncKnows(p);
  return true;
}

// A love story step is also a stage on its chapter: take that along, unless the new chapter already has one for this couple.
function moveLoveStep(from, to, { key, stage }) {
  if (!from || !to || from.rel?.[key] !== stage || to.rel?.[key]) return;
  (to.rel ||= {})[key] = stage; delete from.rel[key];
  (to.relAuto ||= {})[key] = {}; // the author chose this chapter
  if (from.layer?.[key] && !to.layer?.[key]) { (to.layer ||= {})[key] = from.layer[key]; delete from.layer[key]; }
  delete from.relAuto?.[key];
}

// One step earlier or later. At the edge of a chapter it goes into the next one.
export function stepMoment(p, id, step) {
  const chs = chaptersOf(p);
  const places = ['__back', ...chs.map(c => c.id), ''];
  const ev = p.timeline.find(e => e.id === id);
  if (!ev) return false;
  const inside = place => rank(p).filter(e => placeOf(p, e, chs) === place && (!T().lane || e.laneId === T().lane));
  const place = placeOf(p, ev, chs), here = inside(place), i = here.indexOf(ev);
  if (here[i + step]) return moveMoment(p, id, place, here[step < 0 ? i - 1 : i + 2]?.id || '');
  const next = places[places.indexOf(place) + step];
  return next !== undefined && moveMoment(p, id, next, step > 0 ? inside(next)[0]?.id || '' : '');
}

// ---------- AI: brain dump to timeline ----------
// have: the moments already in the timeline, numbered, when carrying on or reading the brain dump again.
// Everything else the author decided that bears on what happens and when.
const alsoDecided = p => [wishLines(p) && `HOW EACH LOVE STORY SHOULD GO:\n${wishLines(p)}`, layoutForPlanning(p), calendarForPlanning(p), authorTalk(p, { ai: false })].filter(Boolean).map(x => `\n\n${x}`).join('');

function extractPrompt(p, have = [], carryOn = false) {
  const chs = chaptersOf(p), tags = chapterTags(chs);
  const more = have.length ? `\n\nALREADY IN THE TIMELINE (numbered):\n${have.map((e, i) => `${i + 1}. ${e.text}`).join('\n')}\n\n${carryOn ? 'Your list stopped early. Carry on from where it stopped, to the end of the story.' : 'Look for anything in the brain dump that this list misses.'} Return ONLY moments that are not covered above, numbered from ${have.length + 1}. Do not repeat, reword, split or combine moments already listed. "after" may use the numbers above. If nothing is missing, return {"items":[]}.` : '';
  return {
    system: bookSystem(p, 'You are a story continuity planner. You turn an author\'s loose brain dump into an ordered timeline of events across every layer of the story, including who finds out what and when. You keep the author\'s order exactly where they gave one. Reply with JSON only.'),
    messages: [{ role: 'user', content: `THE AUTHOR'S BRAIN DUMP:\n"""\n${p.premise}\n${p.keyMoments ? '\n' + p.keyMoments : ''}${p.layers?.concept?.trim() ? '\n' + p.layers.concept.trim() : ''}${hasArcs(p) ? '\n\nOTHER STORYLINES (give each its own lane):\n' + arcsText(p) : ''}\n"""\n\n${codexForPlanning(p, { max: 20000 }) || 'CAST: (use the names in the brain dump)'}\n(The Codex notes above tell you who and what everything is. From them, list only things that clearly happened, such as events in someone\'s past.)${alsoDecided(p)}\n${chs.length > 1 ? `\nCHAPTERS SO FAR:\n${chs.map((c, i) => `[${tags[i]}] ${c.title}: ${c.scenes.map(s => s.summary).filter(Boolean).join(' ').slice(0, 200)}`).join('\n')}\n` : ''}\nList every event and every discovery in story order, from earliest to latest.\n- Events that happen before the book starts are backstory (e.g. two characters' past together, an ex).\n- A discovery is when one character learns something (e.g. "Caleb learns Knox slept with Tate"). Give the learner and the secret in a few words.\n- Give each item a lane: the relationship or storyline it belongs to (e.g. "Knox & Tate", "Tate's past with Ryan", "The bar"). Reuse lane names.\n- "after" lists the numbers of earlier items this one cannot happen without (e.g. someone finds out about it). Leave it empty when one simply comes later than the other.\n- If the brain dump says or implies when it happens, give a chapter tag${chs.length > 1 ? ' from the list' : ''}; otherwise leave it empty.\n- Keep each item one short sentence. Do not invent big new plot; you may add an obvious missing step and mark it "added": true.\n\nReturn JSON exactly like: {"items":[{"n":1,"text":"...","lane":"...","kind":"backstory|event|discovery","who":["name"],"learner":"name or empty","secret":"what they learn, or empty","after":[],"chapter":"C3 or empty","added":false}]}${more}` }],
  };
}

// Models sometimes send one name instead of a list, or a number instead of text.
const asList = v => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
const asText = v => (v == null || typeof v === 'object' ? '' : String(v).trim());
const cleanItems = items => asList(items).filter(it => it && asText(it.text)).map(it => ({
  ...it, text: asText(it.text), lane: asText(it.lane), learner: asText(it.learner), secret: asText(it.secret),
  who: asList(it.who), after: asList(it.after),
}));

export async function extractTimeline(p, rerender, { quiet = false } = {}) {
  ensureTimeline(p); ensureRel(p);
  if (!(p.premise || '').trim() && !(p.keyMoments || '').trim() && !p.layers?.concept?.trim() && !hasArcs(p)) { toast('Write your brain dump in the Story map first.'); return false; }
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return false; }
  const t = T();
  t.busy = 'extract'; t.found = 0; rerender?.();
  const again = p.timeline.length > 0;
  let ok = false, cut = false, made = 0, problem = '';
  try {
    // A long brain dump may not fit in one reply. Each time the AI stops early, ask it to carry on.
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      const have = [...p.timeline];
      let r;
      try { r = await completeJson({ settings: state.settings, task: 'chat', action: 'timeline', maxTokens: 6000, ...extractPrompt(p, have, pass > 0) }, 'items', pass ? 'the rest of your timeline' : 'your timeline'); }
      catch (e) { if (!made) throw e; problem = e.message; break; }
      const items = cleanItems(r.value.items);
      if (!items.length && !have.length) throw new Error('The AI read your brain dump but found no events in it. Add a few things that happen, then try again.');
      const n = addItems(p, items, have);
      made += n; t.found = made; ok = true; cut = r.cut;
      if (n) { syncKnows(p); touch(p); }
      if (!cut || !n) break;
      rerender?.();
    }
    if (problem || cut) toast(`The timeline got ${made} new moments, but the AI stopped before the end.${problem ? ' ' + problem : ''} Press "Read my brain dump again" to look for the rest.`, 'error');
    else if (!quiet) toast(!again ? `Your timeline has ${made} moments in ${p.lanes.length} lanes.` : made ? `Added ${made} moment${made === 1 ? '' : 's'} your timeline was missing.` : 'Nothing is missing: everything in your brain dump is already in the timeline.');
  } catch (e) { toast(e.message, 'error'); }
  t.busy = null; rerender?.();
  return ok;
}

const MAX_PASSES = 10;
const plainText = s => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Add the AI's moments to the timeline. have: the moments it was shown, so "after" can point back to them.
function addItems(p, items, have) {
  const chapterOf = tagReader(chaptersOf(p));
  const byN = new Map(have.map((ev, i) => [i + 1, ev]));
  const fresh = [];
  const base = p.timeline.reduce((m, e) => Math.max(m, e.order + 1), 0);
  items.forEach((it, i) => {
    let n = Number(it.n ?? have.length + i + 1);
    // Numbers that restart at 1 would clash with the moments already listed.
    if (have.length && Number(items[0].n ?? have.length + 1) <= have.length) n += have.length;
    const dup = p.timeline.find(x => plainText(x.text) === plainText(it.text));
    if (dup) { byN.set(n, dup); return; }
    const lane = laneByName(p, it.lane || 'Main story');
    const ev = {
      id: uid(), text: it.text, laneId: lane.id, kind: ['backstory', 'event', 'discovery'].includes(it.kind) ? it.kind : 'event',
      backstory: it.kind === 'backstory', who: it.who.map(x => charByName(p, x)?.id).filter(Boolean),
      chapterId: chapterOf(it.chapter), after: [], order: base + i, added: !!it.added,
    };
    if (ev.kind === 'discovery' && it.learner) {
      let learner = charByName(p, it.learner);
      if (!learner) { learner = newCodexEntry('character', it.learner); learner.role = 'side'; p.codex.push(learner); }
      ev.learnerId = learner.id;
      const text = it.secret || it.text;
      let sec = p.secrets.find(s => s.text.toLowerCase() === text.toLowerCase());
      if (!sec) { sec = { id: uid(), text, chapterId: '', knows: {} }; p.secrets.push(sec); }
      ev.secretId = sec.id;
    }
    byN.set(n, ev);
    fresh.push({ ev, after: it.after });
    p.timeline.push(ev);
  });
  for (const { ev, after } of fresh) ev.after = after.map(n => byN.get(Number(n))?.id).filter(id => id && id !== ev.id);
  return fresh.length;
}

// A discovery placed in a chapter tells "Who knows what" when that person finds out.
function syncKnows(p) {
  for (const e of p.timeline) {
    if (e.kind !== 'discovery' || !e.secretId || !e.learnerId) continue;
    const s = p.secrets.find(x => x.id === e.secretId);
    if (!s) continue;
    s.knows ||= {};
    if (e.chapterId) s.knows[e.learnerId] = e.chapterId;
    else if (e.backstory) s.knows[e.learnerId] = 'always';
  }
}

// What the AI is told about the timeline when it writes a scene in a chapter.
export function timelineBlock(p, chapterId, focus = null) {
  ensureTimeline(p);
  if (!p.timeline.length) return '';
  const list = rank(p).filter(e => relevant(focus, e.text));
  const back = list.filter(e => e.backstory).map(e => `- ${e.text}`);
  const here = list.filter(e => e.chapterId === chapterId).map(e => `- ${e.text}`);
  const parts = [];
  if (back.length) parts.push('BACKSTORY (happened before the book):\n' + back.slice(0, 40).join('\n'));
  if (here.length) parts.push('ON THE TIMELINE FOR THIS CHAPTER (in order):\n' + here.join('\n'));
  return parts.join('\n\n');
}

// Love moments the planner added itself are left out of planning, so a rebuild plans them afresh.
export const rankedTimeline = (p, { all = false } = {}) => rank(ensureTimeline(p)).filter(e => all || !e.loveAuto);
export { syncKnows };
/** Put moments the author said yes to in the timeline. items: see extractPrompt. */
export function addMoments(p, items) { ensureTimeline(p); ensureRel(p); addItems(p, cleanItems(items), [...p.timeline]); syncKnows(p); }

// Moments the author has not put in a chapter. A scene can't look them up by chapter, so the writer gets them as a list.
export const unplacedMoments = p => rankedTimeline(p).filter(e => !placeOf(p, e)).map(e => `- ${e.text}`).join('\n');

// where: also say which chapter each moment is in. Left out when a plan is being built, so an old plan does not shape the new one.
export function timelineForPlanning(p, { where = false } = {}) {
  ensureTimeline(p);
  const list = rankedTimeline(p), chs = chaptersOf(p), tags = chapterTags(chs);
  if (!list.length) return '';
  return 'THE TIMELINE (in story order; keep this order):\n' + list.map((e, i) => `${i + 1}. ${e.backstory ? '[backstory] ' : ''}${e.text} (${laneOf(p, e.laneId)?.name || 'main'}${where && !e.backstory ? `; ${tags[chs.findIndex(c => c.id === e.chapterId)] || 'no chapter yet'}` : ''})`).join('\n');
}

// ---------- view ----------
const placeOptions = (chs, sel) => `<option value="" ${sel ? '' : 'selected'}>No chapter yet</option><option value="__back" ${sel === '__back' ? 'selected' : ''}>Backstory (before chapter 1)</option>${chs.map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(chapterName(chs, c))}</option>`).join('')}`;
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// The box for a new moment or for changing one. The answers are kept in T().form until Save.
function openForm(p, ev, { place = '', afterId = '' } = {}) {
  T().form = {
    book: p.id, id: ev?.id || '', afterId, at: ev ? '' : place, text: ev?.text || '', laneId: ev?.laneId || p.timeline.find(x => x.id === afterId)?.laneId || T().lane || '', laneName: '',
    place: ev ? placeOf(p, ev) : place, discovery: ev?.kind === 'discovery', learnerId: ev?.learnerId || '',
    secret: p.secrets?.find(x => x.id === ev?.secretId)?.text || '', who: [...(ev?.who || [])], after: [...(ev?.after || [])],
  };
}

function formView(p) {
  const f = T().form;
  const people = p.codex.filter(c => c.type === 'character');
  const others = rank(p).filter(x => x.id !== f.id && !f.after.includes(x.id));
  return `
    <div class="love-edit tl-form">
      <label class="lbl" for="tl-f-text">${f.id ? 'Change this moment' : 'What happens?'}</label>
      <textarea class="field" id="tl-f-text" rows="2" data-tlf="text" placeholder="e.g. Knox finds out Tate is Ryan's ex">${esc(f.text)}</textarea>
      <div class="tl-form-row">
        <label class="small">When<select class="field sm" data-tlf="place">${placeOptions(chaptersOf(p), f.place)}</select></label>
        <label class="small">Storyline<select class="field sm" data-tlf="laneId"><option value="">Main story</option>${p.lanes.filter(l => l.name !== 'Main story').map(l => `<option value="${l.id}" ${l.id === f.laneId ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}<option value="__new" ${f.laneId === '__new' ? 'selected' : ''}>+ New storyline</option></select></label>
        ${f.laneId === '__new' ? `<label class="small">Its name<input class="field sm" data-tlf="laneName" value="${esc(f.laneName)}" placeholder="e.g. Knox & Tate"></label>` : ''}
      </div>
      <label class="check small"><input type="checkbox" data-tlf="discovery" ${f.discovery ? 'checked' : ''}> Someone finds something out here</label>
      ${f.discovery ? `<div class="tl-form-row">
        <label class="small">Who finds out?<select class="field sm" data-tlf="learnerId"><option value="">Pick someone…</option>${people.map(c => `<option value="${c.id}" ${c.id === f.learnerId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <label class="small grow">What do they learn?<input class="field sm" data-tlf="secret" value="${esc(f.secret)}" placeholder="e.g. Tate dated Ryan"></label>
      </div>` : ''}
      ${people.length ? `<label class="lbl">Who is in it?</label><div class="chips-pick dyn-chips">${people.map(c => `<button class="pick ${f.who.includes(c.id) ? 'on' : ''}" data-tl="f-who" data-id="${c.id}">${esc(c.name)}</button>`).join('')}</div>` : ''}
      ${others.length || f.after.length ? `<label class="lbl">Has to happen after (if anything)</label>
      ${f.after.map(id => p.timeline.find(x => x.id === id)).filter(Boolean).map(x => `<div class="tl-dep small"><span>${esc(x.text)}</span><button class="x" data-tl="f-undep" data-id="${x.id}" title="It doesn't have to">✕</button></div>`).join('')}
      <select class="field sm" data-tlf="dep"><option value="">+ Pick a moment…</option>${others.map(x => `<option value="${x.id}">${esc(clip(x.text, 90))}</option>`).join('')}</select>` : ''}
      <div class="row-actions">
        <button class="btn btn-gold sm" data-tl="f-save">${f.id ? 'Save' : 'Add to the timeline'}</button>
        <button class="btn-ghost label" data-tl="f-close">Cancel</button>
      </div>
    </div>`;
}

function saveForm(p) {
  const f = T().form;
  const text = f.text.replace(/\s+/g, ' ').trim();
  if (!text) { toast('Type what happens first.'); return null; }
  if (f.laneId === '__new' && !f.laneName.trim()) { toast('Give the new storyline a name.'); return null; }
  if (f.discovery && !f.learnerId) { toast('Pick who finds out.'); return null; }
  ensureRel(p);
  let ev = p.timeline.find(x => x.id === f.id);
  const isNew = !ev;
  if (isNew) {
    ev = { id: uid(), kind: 'event', backstory: false, chapterId: '', order: p.timeline.reduce((m, x) => Math.max(m, x.order + 1), 0), added: false };
    p.timeline.push(ev);
  }
  // Undo what this moment told "Who knows what" before; syncKnows puts the new answer in.
  const was = p.secrets.find(x => x.id === ev.secretId);
  if (was?.knows && ev.learnerId && was.knows[ev.learnerId] === (ev.backstory ? 'always' : ev.chapterId)) delete was.knows[ev.learnerId];
  Object.assign(ev, { text, laneId: (f.laneId === '__new' ? laneByName(p, f.laneName.trim()) : laneOf(p, f.laneId) || laneByName(p, 'Main story')).id, who: [...f.who], after: [...f.after] });
  delete ev.loveAuto; // it is the author's now, so a rebuild keeps it
  if (f.discovery) {
    const learns = f.secret.trim() || text;
    let sec = was || p.secrets.find(x => x.text.toLowerCase() === learns.toLowerCase());
    if (!sec) { sec = { id: uid(), text: learns, chapterId: '', knows: {} }; p.secrets.push(sec); }
    sec.text = learns;
    Object.assign(ev, { kind: 'discovery', learnerId: f.learnerId, secretId: sec.id });
  } else { ev.kind = 'event'; delete ev.learnerId; delete ev.secretId; }
  if (isNew && f.afterId && f.place === f.at) {
    const there = rank(p).filter(x => placeOf(p, x) === f.place && x !== ev);
    moveMoment(p, ev.id, f.place, there[there.findIndex(x => x.id === f.afterId) + 1]?.id || '');
  } else if (placeOf(p, ev) !== f.place) moveMoment(p, ev.id, f.place);
  syncKnows(p);
  T().form = null;
  return ev;
}

// Moments that look out of order, each as a question with buttons that settle it.
function checksView(p, bad) {
  if (!bad.length) return '';
  const chs = chaptersOf(p);
  const where = e => { const pl = placeOf(p, e, chs); return pl === '__back' ? 'Backstory' : pl ? (c => (chapterNo(chs, c) ? `Chapter ${chapterNo(chs, c)}` : c.title))(chs.find(c => c.id === pl)) : 'No chapter yet'; };
  return `
    <div class="tl-warn tl-checks">
      <div class="row-between"><b>${bad.length === 1 ? 'One thing to check' : `${bad.length} things to check`}</b>${bad.length > 1 ? '<button class="link-btn small" data-tl="fix-all">They are all fine as they are</button>' : ''}</div>
      <p class="small muted">These might be in the wrong order. Nothing is broken: tell Bookmagic which way it goes.</p>
      ${bad.map(({ item, dep }) => {
        const ids = `data-id="${item.id}" data-dep="${dep.id}"`;
        const same = placeOf(p, item, chs) === placeOf(p, dep, chs);
        return `
        <div class="tl-check">
          <p class="small"><span class="muted">First, ${where(item)}:</span> ${esc(item.text)} <button class="link-btn small" data-tl="edit" data-id="${item.id}">✎ Edit</button></p>
          <p class="small"><span class="muted">Then, ${where(dep)}:</span> ${esc(dep.text)} <button class="link-btn small" data-tl="edit" data-id="${dep.id}">✎ Edit</button></p>
          <p class="small">Does the second one need to happen before the first?</p>
          <div class="row-actions">
            <button class="btn btn-outline sm" data-tl="fix-ok" ${ids}>No, this order is right</button>
            ${same ? `<button class="btn btn-outline sm" data-tl="fix-dep" ${ids}>Yes, swap them</button>`
              : `<button class="btn btn-outline sm" data-tl="fix-dep" ${ids}>Yes, move the second to ${where(item).replace('Ch', 'ch').replace('Ba', 'ba')}</button><button class="btn btn-outline sm" data-tl="fix-item" ${ids}>Yes, move the first to ${where(dep).replace('Ch', 'ch').replace('Ba', 'ba')}</button>`}
          </div>
        </div>`; }).join('')}
    </div>`;
}

export function timelineView(p) {
  ensureTimeline(p);
  const t = T();
  if (t.form && (t.form.book !== p.id || (t.form.id && !p.timeline.some(e => e.id === t.form.id)))) t.form = null;
  const chs = chaptersOf(p);
  const list = rank(p);
  const bad = conflicts(p);
  const badIds = new Set(bad.map(b => b.item.id));
  const shown = t.lane ? list.filter(e => e.laneId === t.lane) : list;
  const f = t.form;
  // The box opens where the moment is, or at the top when that isn't on the page.
  const inList = f && t.view === 'list' && shown.some(e => e.id === (f.id || f.afterId));
  const inGroup = f && !f.id && !f.afterId && f.at !== 'top' && t.view === 'list' && p.timeline.length > 0;
  const card = e => {
    if (inList && f.id === e.id) return formView(p);
    const l = laneOf(p, e.laneId);
    const learner = p.codex.find(c => c.id === e.learnerId);
    return `
      <div class="tl-item ${e.kind} ${badIds.has(e.id) ? 'bad' : ''}" data-tl-id="${e.id}" style="--c:${l?.color || '#999'}">
        <button class="grip" title="Drag to move this moment" aria-label="Move this moment. Drag it, or press the arrow keys.">⠿</button>
        <div class="tl-move"><button data-tl="up" data-id="${e.id}" title="Earlier">▲</button><button data-tl="down" data-id="${e.id}" title="Later">▼</button></div>
        <div class="grow">
          <div class="tl-meta small"><span class="tl-lane">${esc(l?.name || 'Main story')}</span>${e.kind === 'discovery' ? `<span class="tl-kind">👁 ${learner ? esc(learner.name.split(/\s+/)[0]) + ' finds out' : 'discovery'}</span>` : e.backstory ? '<span class="tl-kind">backstory</span>' : ''}${e.love ? `<span class="tl-kind" title="A step in this love story">💕 ${esc(e.love.stage)}</span>` : ''}${e.added ? '<span class="tl-kind" title="The AI added this step to connect the others">suggested</span>' : ''}</div>
          <button class="tl-text" data-tl="edit" data-id="${e.id}" title="Click to change it">${esc(e.text)}</button>
          ${e.after?.length ? `<div class="small muted">After: ${e.after.map(id => p.timeline.find(x => x.id === id)?.text).filter(Boolean).map(esc).join(' · ')}</div>` : ''}
          <div class="tl-acts"><button class="link-btn small" data-tl="edit" data-id="${e.id}">✎ Edit</button><button class="link-btn small" data-tl="new-after" data-id="${e.id}">+ Add one after this</button></div>
        </div>
        <select class="field xs" data-tl="place" data-id="${e.id}" aria-label="When it happens">${placeOptions(chs, placeOf(p, e, chs))}</select>
        <button class="x" data-tl="del" data-id="${e.id}" title="Remove">✕</button>
      </div>${inList && !f.id && f.afterId === e.id ? formView(p) : ''}`;
  };
  // The list: backstory, every chapter (empty ones too, so there is somewhere to drop a moment), then not placed.
  const groups = [['__back', 'Backstory, before the book starts'], ...chs.map(c => [c.id, chapterName(chs, c)]), ['', 'No chapter yet']]
    .map(([id, title]) => ({ id, title, items: shown.filter(e => placeOf(p, e, chs) === id) }));
  const lanesTable = () => {
    const ls = p.lanes.filter(l => list.some(e => e.laneId === l.id));
    return `<div class="board-wrap"><table class="board tl-lanes">
      <thead><tr><th class="lane-h">When</th>${ls.map(l => `<th><span class="tdot" style="background:${l.color}"></span>${esc(l.name)}</th>`).join('')}</tr></thead>
      <tbody>${list.map(e => `<tr class="${badIds.has(e.id) ? 'bad' : ''}"><th class="lane-h small muted">${e.backstory ? 'Backstory' : e.chapterId ? esc(chs.find(c => c.id === e.chapterId)?.title || '') : 'No chapter yet'}</th>${ls.map(l => `<td>${l.id === e.laneId ? `<button class="tl-cell ${e.kind === 'discovery' ? 'gold' : ''}" data-tl="edit" data-id="${e.id}" title="Click to change it">${e.kind === 'discovery' ? '👁 ' : ''}${esc(e.text)}</button>` : ''}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
  };
  const addButton = '<button class="btn btn-outline sm" data-tl="new">+ Add a moment</button>';
  return `
    <section class="velvet card timeline" id="timeline" ${fold('timeline', { open: false })}>
      <div class="row-between"><h2 class="display sm">Timeline</h2>${bad.length ? `<span class="chip warn">${bad.length} to check</span>` : ''}
        <div class="seg">${['list', 'lanes'].map(v => `<button class="${t.view === v ? 'on' : ''}" data-tl="view" data-v="${v}">${v === 'list' ? 'In order' : 'Side by side'}</button>`).join('')}</div></div>
      <p class="muted small">Everything that happens, in order, across every layer: backstory, events, and who finds out what. The AI pulls it from your Story map and keeps it in the order you described. Drag a moment to put it in another chapter, press <b>Edit</b> to change it, or <b>Add a moment</b> of your own. When someone finds out something in a chapter, "Who knows what" updates too.</p>
      <div class="row-actions">
        <button class="btn btn-gold sm" data-tl="extract" ${t.busy ? 'disabled' : ''}>${t.busy === 'extract' ? `Reading your brain dump…${t.found ? ` ${t.found} moments so far` : ''}` : p.timeline.length ? 'Read my brain dump again' : 'Build my timeline from the Story map'}</button>
        ${addButton}
        ${p.lanes.length ? `<select class="field xs" data-tl="lane-filter"><option value="">All lanes</option>${p.lanes.map(l => `<option value="${l.id}" ${t.lane === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select>` : ''}
        ${p.timeline.length ? '<button class="btn-ghost label" data-tl="clear">Clear timeline</button>' : ''}
      </div>
      ${f && !inList && !inGroup ? formView(p) : ''}
      ${checksView(p, bad)}
      ${p.timeline.length ? (t.view === 'lanes' ? lanesTable() : groups.map(g => `
        <div class="tl-group ${g.items.length ? '' : 'empty'}" data-place="${g.id}">
          <div class="tl-group-head"><span class="label small gold">${esc(g.title)}</span>${g.items.length ? '' : '<span class="small muted">nothing here yet</span>'}<button class="link-btn small" data-tl="new-in" data-id="${g.id}">+ Add</button></div>
          ${inGroup && f.at === g.id ? formView(p) : ''}${g.items.map(card).join('')}</div>`).join('')) : ''}
      ${p.timeline.length > 5 ? `<div class="row-actions">${addButton}</div>` : ''}
    </section>`;
}

const showForm = () => { const el = document.querySelector('.tl-form'); el?.scrollIntoView({ block: 'nearest' }); el?.querySelector('textarea').focus({ preventScroll: true }); };

export function handleTimelineClick(e, p, rerender) {
  const b = e.target.closest('[data-tl]');
  if (!b || b.tagName === 'SELECT') return !!e.target.closest('.tl-form');
  ensureTimeline(p);
  const op = b.dataset.tl;
  const t = T();
  if (op === 'extract') extractTimeline(p, rerender);
  else if (op === 'view') { t.view = b.dataset.v; rerender(); }
  else if (op === 'clear') { if (confirm('Clear the whole timeline?')) { p.timeline = []; p.lanes = []; touch(p); rerender(); } }
  else if (op === 'del') { p.timeline = p.timeline.filter(x => x.id !== b.dataset.id); p.timeline.forEach(x => { x.after = (x.after || []).filter(id => id !== b.dataset.id); }); touch(p); rerender(); }
  else if (op === 'up' || op === 'down') { if (stepMoment(p, b.dataset.id, op === 'up' ? -1 : 1)) { touch(p); rerender(); } }
  else if (op === 'edit') { openForm(p, p.timeline.find(x => x.id === b.dataset.id)); rerender(); showForm(); }
  else if (op === 'new') { openForm(p, null); t.form.at = 'top'; rerender(); showForm(); }
  else if (op === 'new-in') { openForm(p, null, { place: b.dataset.id }); rerender(); showForm(); }
  else if (op === 'new-after') { openForm(p, null, { place: placeOf(p, p.timeline.find(x => x.id === b.dataset.id)), afterId: b.dataset.id }); rerender(); showForm(); }
  else if (op === 'f-close') { t.form = null; rerender(); }
  else if (op === 'f-who') { const w = t.form.who, id = b.dataset.id; t.form.who = w.includes(id) ? w.filter(x => x !== id) : [...w, id]; b.classList.toggle('on'); }
  else if (op === 'f-undep') { t.form.after = t.form.after.filter(id => id !== b.dataset.id); rerender(); }
  else if (op === 'f-save') {
    const isNew = !t.form.id;
    const ev = saveForm(p);
    if (!ev) return true;
    if (t.lane && ev.laneId !== t.lane) t.lane = ''; // never hide what was just saved
    touch(p); rerender();
    document.querySelector(`[data-tl-id="${ev.id}"]`)?.scrollIntoView({ block: 'nearest' });
    toast(isNew ? 'Added to your timeline.' : 'Saved.');
  } else if (op === 'fix-all') { conflicts(p).forEach(({ item, dep }) => { item.after = item.after.filter(id => id !== dep.id); }); touch(p); rerender(); }
  else if (op.startsWith('fix-')) {
    const item = p.timeline.find(x => x.id === b.dataset.id), dep = p.timeline.find(x => x.id === b.dataset.dep);
    if (op === 'fix-ok') item.after = item.after.filter(id => id !== dep.id);
    else if (op === 'fix-dep') moveMoment(p, dep.id, placeOf(p, item), item.id);
    else {
      const there = rank(p).filter(x => placeOf(p, x) === placeOf(p, dep) && x !== item);
      moveMoment(p, item.id, placeOf(p, dep), there[there.indexOf(dep) + 1]?.id || '');
    }
    touch(p); rerender();
  } else return false;
  return true;
}

export function handleTimelineChange(e, p, rerender) {
  const t = e.target;
  if (t.dataset.tl === 'place') {
    moveMoment(p, t.dataset.id, t.value);
    touch(p); rerender(); return true;
  }
  if (t.dataset.tlf) {
    const f = T().form;
    if (!f) return true;
    if (t.dataset.tlf === 'dep') { if (t.value) f.after.push(t.value); } else handleTimelineInput(e);
    if (['dep', 'discovery', 'laneId'].includes(t.dataset.tlf)) rerender(); // these change which questions show
    return true;
  }
  if (t.dataset.tl === 'lane-filter') { T().lane = t.value; rerender(); return true; }
  return false;
}

// Keeps the box's answers as they are typed or picked.
export function handleTimelineInput(e) {
  const k = e.target.dataset?.tlf, f = T().form;
  if (!k) return false;
  if (f && k !== 'dep') f[k] = k === 'discovery' ? e.target.checked : e.target.value;
  return true;
}
