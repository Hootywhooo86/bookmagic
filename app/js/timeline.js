// Timeline: the order things happen in, across every layer of the story.
// The AI reads the author's brain dump and pulls out events and discoveries ("Caleb learns Knox
// slept with Tate"), including backstory from before chapter 1, with what must come before what.
// The author reorders with arrows, places events in chapters, and sees warnings when the order
// breaks (someone finds out before the thing happened). Discoveries feed "Who knows what".
import { state, $, esc, touch, toast } from './app.js';
import { uid, newCodexEntry } from './store.js';
import { completeJson, pickModel } from './ai.js';
import { bookSystem } from './prompts.js';
import { chaptersOf, ensureRel } from './relations.js';
import { relevant } from './focus.js';

const T = () => (state.ui.tl ||= { view: 'list', lane: '' });
const COLORS = ['#c59a5c', '#d98c7f', '#7fa877', '#7f9fcf', '#b48ac6', '#cdb34f', '#66b5a8', '#d0875a', '#9a918a', '#e68aa8'];

export function ensureTimeline(p) {
  p.timeline ||= [];
  p.lanes ||= [];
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

// Position of an event in story time: backstory first, then by chapter, then by its order.
function rank(p) {
  const chs = chaptersOf(p);
  const ci = e => (e.backstory ? -1 : e.chapterId ? chs.findIndex(c => c.id === e.chapterId) : 9999);
  return [...p.timeline].sort((a, b) => ci(a) - ci(b) || a.order - b.order);
}

// Order problems: something that depends on an event happens before it.
export function conflicts(p) {
  const list = rank(p);
  const pos = new Map(list.map((e, i) => [e.id, i]));
  const out = [];
  for (const e of list) {
    for (const dep of e.after || []) {
      const d = p.timeline.find(x => x.id === dep);
      if (d && pos.get(dep) > pos.get(e.id)) out.push({ id: e.id, text: `"${e.text}" happens before "${d.text}", but it depends on it.` });
    }
  }
  return out;
}

// ---------- AI: brain dump to timeline ----------
// have: the moments already in the timeline, numbered, when carrying on or reading the brain dump again.
function extractPrompt(p, have = [], carryOn = false) {
  const chs = chaptersOf(p);
  const more = have.length ? `\n\nALREADY IN THE TIMELINE (numbered):\n${have.map((e, i) => `${i + 1}. ${e.text}`).join('\n')}\n\n${carryOn ? 'Your list stopped early. Carry on from where it stopped, to the end of the story.' : 'Look for anything in the brain dump that this list misses.'} Return ONLY moments that are not covered above, numbered from ${have.length + 1}. Do not repeat, reword, split or combine moments already listed. "after" may use the numbers above. If nothing is missing, return {"items":[]}.` : '';
  return {
    system: bookSystem(p, 'You are a story continuity planner. You turn an author\'s loose brain dump into an ordered timeline of events across every layer of the story, including who finds out what and when. You keep the author\'s order exactly where they gave one. Reply with JSON only.'),
    messages: [{ role: 'user', content: `THE AUTHOR'S BRAIN DUMP:\n"""\n${p.premise}\n${p.keyMoments ? '\n' + p.keyMoments : ''}\n"""\n\nCAST: ${p.codex.filter(e => e.type === 'character').map(e => e.name).join(', ') || '(use the names in the brain dump)'}\n${chs.length > 1 ? `\nCHAPTERS SO FAR:\n${chs.map((c, i) => `[C${i + 1}] ${c.title}: ${c.scenes.map(s => s.summary).filter(Boolean).join(' ').slice(0, 200)}`).join('\n')}\n` : ''}\nList every event and every discovery in story order, from earliest to latest.\n- Events that happen before the book starts are backstory (e.g. two characters' past together, an ex).\n- A discovery is when one character learns something (e.g. "Caleb learns Knox slept with Tate"). Give the learner and the secret in a few words.\n- Give each item a lane: the relationship or storyline it belongs to (e.g. "Knox & Tate", "Tate's past with Ryan", "The bar"). Reuse lane names.\n- "after" lists the numbers of earlier items this one depends on (it cannot happen before them).\n- If the brain dump says or implies when it happens, give a chapter tag${chs.length > 1 ? ' from the list' : ''}; otherwise leave it empty.\n- Keep each item one short sentence. Do not invent big new plot; you may add an obvious missing step and mark it "added": true.\n\nReturn JSON exactly like: {"items":[{"n":1,"text":"...","lane":"...","kind":"backstory|event|discovery","who":["name"],"learner":"name or empty","secret":"what they learn, or empty","after":[],"chapter":"C3 or empty","added":false}]}${more}` }],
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
  if (!(p.premise || '').trim() && !(p.keyMoments || '').trim()) { toast('Write your brain dump in the Story map first.'); return false; }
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
  const chs = chaptersOf(p);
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
      chapterId: chs[Number(String(it.chapter || '').replace(/\D/g, '')) - 1]?.id || '', after: [], order: base + i, added: !!it.added,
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
  if (back.length) parts.push('BACKSTORY (happened before the book):\n' + back.slice(0, 15).join('\n'));
  if (here.length) parts.push('ON THE TIMELINE FOR THIS CHAPTER (in order):\n' + here.join('\n'));
  return parts.join('\n\n');
}

// Love moments the planner added itself are left out of planning, so a rebuild plans them afresh.
export const rankedTimeline = (p, { all = false } = {}) => rank(ensureTimeline(p)).filter(e => all || !e.loveAuto);
export { syncKnows };

export function timelineForPlanning(p) {
  ensureTimeline(p);
  const list = rankedTimeline(p);
  if (!list.length) return '';
  return 'THE TIMELINE (in story order; keep this order):\n' + list.map((e, i) => `${i + 1}. ${e.backstory ? '[backstory] ' : ''}${e.text} (${laneOf(p, e.laneId)?.name || 'main'})`).join('\n');
}

// ---------- view ----------
export function timelineView(p) {
  ensureTimeline(p);
  const t = T();
  const chs = chaptersOf(p);
  const list = rank(p);
  const bad = conflicts(p);
  const badIds = new Set(bad.map(b => b.id));
  const shown = t.lane ? list.filter(e => e.laneId === t.lane) : list;
  const chOpts = e => `<option value="" ${!e.chapterId && !e.backstory ? 'selected' : ''}>Not placed yet</option><option value="__back" ${e.backstory ? 'selected' : ''}>Backstory (before ch 1)</option>${chs.map((c, i) => `<option value="${c.id}" ${c.id === e.chapterId ? 'selected' : ''}>${i + 1}. ${esc(c.title.replace(/^Chapter\s*\d+\s*[:.-]?\s*/i, ''))}</option>`).join('')}`;
  const card = e => {
    const l = laneOf(p, e.laneId);
    const learner = p.codex.find(c => c.id === e.learnerId);
    return `
      <div class="tl-item ${e.kind} ${badIds.has(e.id) ? 'bad' : ''}" data-tl-id="${e.id}" style="--c:${l?.color || '#999'}">
        <div class="tl-move"><button data-tl="up" data-id="${e.id}" title="Earlier">▲</button><button data-tl="down" data-id="${e.id}" title="Later">▼</button></div>
        <div class="grow">
          <div class="tl-meta small"><span class="tl-lane">${esc(l?.name || 'Main story')}</span>${e.kind === 'discovery' ? `<span class="tl-kind">👁 ${learner ? esc(learner.name.split(/\s+/)[0]) + ' finds out' : 'discovery'}</span>` : e.backstory ? '<span class="tl-kind">backstory</span>' : ''}${e.love ? `<span class="tl-kind" title="A step in this love story">💕 ${esc(e.love.stage)}</span>` : ''}${e.added ? '<span class="tl-kind" title="The AI added this step to connect the others">suggested</span>' : ''}</div>
          <input class="tl-text" data-tl-text="${e.id}" value="${esc(e.text)}">
          ${e.after?.length ? `<div class="small muted">After: ${e.after.map(id => p.timeline.find(x => x.id === id)?.text).filter(Boolean).map(esc).join(' · ')}</div>` : ''}
        </div>
        <select class="field xs" data-tl="place" data-id="${e.id}">${chOpts(e)}</select>
        <button class="x" data-tl="del" data-id="${e.id}" title="Remove">✕</button>
      </div>`;
  };
  // Group the list: backstory, each chapter, then not placed.
  const groups = [['Backstory, before the book starts', shown.filter(e => e.backstory)], ...chs.map((c, i) => [`${i + 1}. ${c.title}`, shown.filter(e => e.chapterId === c.id)]), ['Not placed in a chapter yet', shown.filter(e => !e.backstory && !e.chapterId)]].filter(([, xs]) => xs.length);
  const lanesTable = () => {
    const ls = p.lanes.filter(l => list.some(e => e.laneId === l.id));
    return `<div class="board-wrap"><table class="board tl-lanes">
      <thead><tr><th class="lane-h">When</th>${ls.map(l => `<th><span class="tdot" style="background:${l.color}"></span>${esc(l.name)}</th>`).join('')}</tr></thead>
      <tbody>${list.map(e => `<tr class="${badIds.has(e.id) ? 'bad' : ''}"><th class="lane-h small muted">${e.backstory ? 'Backstory' : e.chapterId ? esc(chs.find(c => c.id === e.chapterId)?.title || '') : 'Not placed'}</th>${ls.map(l => `<td>${l.id === e.laneId ? `<span class="${e.kind === 'discovery' ? 'gold' : ''}">${e.kind === 'discovery' ? '👁 ' : ''}${esc(e.text)}</span>` : ''}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
  };
  return `
    <section class="velvet card timeline" id="timeline">
      <div class="row-between"><h2 class="display sm">Timeline</h2>
        <div class="seg">${['list', 'lanes'].map(v => `<button class="${t.view === v ? 'on' : ''}" data-tl="view" data-v="${v}">${v === 'list' ? 'In order' : 'Side by side'}</button>`).join('')}</div></div>
      <p class="muted small">Everything that happens, in order, across every layer: backstory, events, and who finds out what. The AI pulls it from your Story map and keeps it in the order you described. Use ▲▼ to move things, and the menu to put them in a chapter. When someone finds out something in a chapter, "Who knows what" updates too.</p>
      <div class="row-actions">
        <button class="btn btn-gold sm" data-tl="extract" ${t.busy ? 'disabled' : ''}>${t.busy === 'extract' ? `Reading your brain dump…${t.found ? ` ${t.found} moments so far` : ''}` : p.timeline.length ? '✦ Read my brain dump again' : '✦ Build my timeline from the Story map'}</button>
        ${p.lanes.length ? `<select class="field xs" data-tl="lane-filter"><option value="">All lanes</option>${p.lanes.map(l => `<option value="${l.id}" ${t.lane === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select>` : ''}
        ${p.timeline.length ? '<button class="btn-ghost label" data-tl="clear">Clear timeline</button>' : ''}
      </div>
      ${bad.length ? `<div class="tl-warn">${bad.map(b => `<p class="small bad">! ${esc(b.text)}</p>`).join('')}</div>` : ''}
      ${p.timeline.length ? (t.view === 'lanes' ? lanesTable() : groups.map(([title, xs]) => `<div class="tl-group"><div class="label small gold">${esc(title)}</div>${xs.map(card).join('')}</div>`).join('')) : ''}
      <div class="setup-add">
        <input class="field" id="tl-new" placeholder="Add a moment, e.g. Knox finds out Tate is Ryan's ex">
        <select class="field sm" id="tl-new-lane"><option value="">Lane…</option>${p.lanes.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}<option value="__new">+ New lane</option></select>
        <button class="btn btn-outline sm" data-tl="add">Add</button>
      </div>
    </section>`;
}

export function handleTimelineClick(e, p, rerender) {
  const b = e.target.closest('[data-tl]');
  if (!b || b.tagName === 'SELECT') return false;
  ensureTimeline(p);
  const op = b.dataset.tl;
  const t = T();
  if (op === 'extract') extractTimeline(p, rerender);
  else if (op === 'view') { t.view = b.dataset.v; rerender(); }
  else if (op === 'clear') { if (confirm('Clear the whole timeline?')) { p.timeline = []; p.lanes = []; touch(p); rerender(); } }
  else if (op === 'del') { p.timeline = p.timeline.filter(x => x.id !== b.dataset.id); p.timeline.forEach(x => { x.after = (x.after || []).filter(id => id !== b.dataset.id); }); touch(p); rerender(); }
  else if (op === 'up' || op === 'down') {
    // Move within story order; crossing into another chapter group moves it there.
    const list = rank(p);
    const i = list.findIndex(x => x.id === b.dataset.id);
    const j = op === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= list.length) return true;
    const a = list[i], o = list[j];
    if (a.backstory !== o.backstory || a.chapterId !== o.chapterId) { a.backstory = o.backstory; a.chapterId = o.chapterId; }
    [list[i], list[j]] = [list[j], list[i]];
    list.forEach((x, k) => { x.order = k; });
    syncKnows(p); touch(p); rerender();
  } else if (op === 'add') {
    const v = $('#tl-new').value.trim();
    if (!v) { toast('Type what happens first.'); return true; }
    let laneId = $('#tl-new-lane').value;
    if (laneId === '__new' || !laneId) laneId = laneByName(p, laneId === '__new' ? (v.split(/\s+/).slice(0, 3).join(' ')) : 'Main story').id;
    p.timeline.push({ id: uid(), text: v, laneId, kind: /\b(finds out|learns|discovers|realises|realizes|sees)\b/i.test(v) ? 'discovery' : 'event', backstory: false, who: [], chapterId: '', after: [], order: p.timeline.length });
    touch(p); rerender();
  } else return false;
  return true;
}

export function handleTimelineChange(e, p, rerender) {
  const t = e.target;
  if (t.dataset.tl === 'place') {
    const ev = p.timeline.find(x => x.id === t.dataset.id);
    ev.backstory = t.value === '__back';
    ev.chapterId = ev.backstory ? '' : t.value;
    ev.order = 1e6; // goes to the end of its new group
    const list = rank(p); list.forEach((x, k) => { x.order = k; });
    syncKnows(p); touch(p); rerender(); return true;
  }
  if (t.dataset.tl === 'lane-filter') { T().lane = t.value; rerender(); return true; }
  return false;
}

export function handleTimelineInput(e, p) {
  const id = e.target.dataset?.tlText;
  if (!id) return false;
  const ev = p.timeline.find(x => x.id === id);
  if (ev) { ev.text = e.target.value; delete ev.loveAuto; delete ev.loveAuto; touch(p); }
  return true;
}
