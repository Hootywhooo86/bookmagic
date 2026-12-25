// The love story: the moments each relationship moves (first kiss, falling, committed), tied to the
// scenes, chapters and timeline items where they happen.
// - Build my plan plans these steps first and then gives each one a scene (storymap.js).
// - "Connect the love story" reads a plan that already exists and finds them.
// Stages live on the chapter (chapter.rel), like the Relationships board and Layers tab, so an edit in one
// place shows everywhere, and the AI knows how close two people are when it writes a scene.
import { state, esc, touch, toast } from './app.js';
import { uid, allScenes, newScene, htmlToText } from './store.js';
import { completeJson, pickModel } from './ai.js';
import { bookSystem } from './prompts.js';
import { STAGES, chaptersOf, lovers, leadOf, stageAt } from './relations.js';
import { applyMap } from './layers.js';
import { layerRows, isLoveKind, otherCouples } from './couples.js';
import { keepCopy } from './drafts.js';
import { ensureTimeline, laneByName, rankedTimeline, timelineForPlanning } from './timeline.js';
import { fold } from './fold.js';

const V = () => (state.ui.lv ||= {});
const ROLE = 'You are a story architect for romance and fiction authors. You make every couple fall in love on the page, one earned step at a time. Reply with JSON only.';
const BATCH = 20; // chapters read per request

export const LOVE_RULES = `Relationship stages, in order: ${STAGES.join(', ')}. A step is a moment where a relationship reaches a new stage. Each step is caused by something that happens in the story (a rescue, a secret told, a fight, a night together), and builds on the step before it. "Falling" is the moment one of them realises they are in love: every love interest who ends up together needs one of their own, different from the others. Include relationships between the love interests themselves where the author has them. Never bring in a romance the author did not ask for, and none between family members unless the author wrote it.`;

export const peopleForLove = p => {
  const lead = leadOf(p), ls = lovers(p);
  const others = otherCouples(p);
  return ls.length || others ? [`THE LEAD: ${lead?.name || 'the narrator'}`, ls.length && `LOVE INTERESTS: ${ls.map(e => e.name).join(', ')}`, others].filter(Boolean).join('\n') : '';
};

const list = v => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
// Tidy one step from the AI. Returns null when it can't be used.
export function cleanStep(x) {
  const who = list(x?.who).flatMap(n => String(n).split(/\s*(?:&|,|\band\b)\s*/)).map(s => s.trim()).filter(Boolean);
  const stage = STAGES.find(s => s.toLowerCase() === String(x?.stage || '').trim().toLowerCase());
  if (who.length < 2 || !stage) return null;
  return { who, stage, how: String(x.how || x.moment || '').trim(), item: Number(x.item) || 0 };
}

export const rowOf = (p, who) => {
  const ids = who.map(n => {
    const t = n.toLowerCase();
    const cs = p.codex.filter(e => e.type === 'character');
    return (cs.find(e => e.name.toLowerCase() === t) || cs.find(e => e.name.toLowerCase().split(/\s+/)[0] === t.split(/\s+/)[0]) || cs.find(e => (e.aliases || []).some(a => a.toLowerCase() === t)))?.id;
  });
  return layerRows(p).find(r => r.who.length === ids.length && r.who.every(id => ids.includes(id)));
};

/**
 * Put love steps into the book: the stage and a note on the chapter, and a linked moment in the timeline.
 * steps: [{ who, stage, how, item, chapterId }]. tl: the timeline as it was numbered for the AI.
 * Stages the author has set are kept. Returns how many steps were placed.
 * own: the author picked these steps, so a new plan keeps them.
 */
export function applyLove(p, steps, tl = [], { own = false } = {}) {
  ensureTimeline(p);
  const chs = chaptersOf(p);
  const at = new Map(chs.map((c, i) => [c.id, i]));
  const good = steps.filter(s => at.has(s.chapterId)).sort((a, b) => at.get(a.chapterId) - at.get(b.chapterId));
  // If a chapter holds two steps for one couple, the chapter's stage is the later one.
  const last = new Map();
  good.forEach(s => {
    const k = s.who.map(n => n.toLowerCase()).sort().join('|') + s.chapterId;
    const prev = last.get(k);
    last.set(k, prev ? { ...s, how: [prev.how, s.how].filter(Boolean).join(' Then: ') } : s);
  });
  const use = [...last.values()];
  applyMap(p, { layers: use.map(s => ({ who: s.who, chapters: [{ chapter: at.get(s.chapterId) + 1, note: s.how, stage: s.stage }] })) }, { auto: !own });
  let placed = 0;
  for (const s of use) {
    const row = rowOf(p, s.who);
    const ch = chs[at.get(s.chapterId)];
    if (!row || ch.rel?.[row.key] !== s.stage) continue; // the author had something else here
    placed++;
    if (p.timeline.some(e => e.love?.key === row.key && e.love.stage === s.stage && e.chapterId === ch.id)) continue;
    const known = tl[s.item - 1];
    if (known && !known.backstory && !known.love && p.timeline.includes(known)) { known.love = { key: row.key, stage: s.stage }; known.chapterId ||= ch.id; continue; }
    p.timeline.push({
      id: uid(), text: s.how || `${row.label}: ${s.stage}`, laneId: laneByName(p, row.label).id, kind: 'event', backstory: false,
      who: [...row.who], chapterId: ch.id, after: [], order: p.timeline.reduce((m, e) => Math.max(m, e.order + 1), 0), added: false,
      love: { key: row.key, stage: s.stage }, loveAuto: true, // replaced when the plan is rebuilt, unless the author edits it
    });
  }
  // Each step follows the couple's step before it.
  for (const row of layerRows(p)) {
    let prev = null;
    for (const e of rankedTimeline(p, { all: true }).filter(x => x.love?.key === row.key)) {
      if (prev && !(e.after || []).includes(prev.id)) e.after = [...(e.after || []), prev.id];
      prev = e;
    }
  }
  return placed;
}

// ---------- read an existing plan ----------
function connectPrompt(p, from, to) {
  const chs = chaptersOf(p);
  const tl = timelineForPlanning(p);
  const so = layerRows(p).map(r => ({ r, st: from ? stageAt(p, r.key, chs[from - 1].id) : '' })).filter(x => x.st).map(x => `${x.r.label}: ${x.st}`).join('; ');
  return {
    system: bookSystem(p, ROLE),
    messages: [{ role: 'user', content: `${peopleForLove(p)}\n\n${wishesForPlanning(p)}${tl ? tl + '\n\n' : ''}THE PLAN, CHAPTERS ${from + 1} TO ${to}:\n${chs.slice(from, to).map((c, i) => `[C${from + i + 1}] ${c.title}\n${c.scenes.map(s => `    - ${s.title}: ${s.summary || '(no summary)'}`).join('\n')}`).join('\n')}\n\n${so ? `WHERE EACH RELATIONSHIP STANDS BEFORE THIS: ${so}\n\n` : ''}${LOVE_RULES}\n\nRead these chapters and list every step the relationships take in them. Use only what the plan shows or clearly implies; do not invent steps. For each: who, the new stage, the chapter tag, "how" (one sentence: what happens and why it moves them), and "item" (the number of the timeline item it is, or 0).\n\nReturn JSON exactly like: {"steps":[{"who":["name","name"],"stage":"First kiss","chapter":"C3","how":"...","item":0}]}` }],
  };
}

// Returns how many steps were placed, or null if it could not run.
export async function connectLove(p, rerender) {
  const v = V();
  if (v.busy) return null;
  if (!layerRows(p).length) { toast('Pick your love interests in the Relationships tab first.'); return null; }
  if (!chaptersOf(p).some(c => c.scenes.some(s => s.summary.trim()))) { toast('Build your plan first, then connect the love story.'); return null; }
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return null; }
  v.busy = true; rerender();
  let placed = 0, failed = false;
  try {
    const total = chaptersOf(p).length;
    for (let from = 0; from < total; from += BATCH) {
      const to = Math.min(total, from + BATCH);
      v.step = `chapters ${from + 1} to ${to}`; rerender();
      const tl = rankedTimeline(p);
      const ids = chaptersOf(p).map(c => c.id);
      const { value } = await completeJson({ settings: state.settings, task: 'chat', action: 'love', maxTokens: 5000, ...connectPrompt(p, from, to) }, 'steps', 'the love story');
      const steps = list(value.steps).map(x => { const s = cleanStep(x); return s && { ...s, chapterId: ids[Number(String(x.chapter || '').replace(/\D/g, '')) - 1] }; }).filter(Boolean);
      placed += applyLove(p, steps, tl);
      touch(p);
    }
    toast(placed ? `Connected ${placed} love story moments to your chapters and timeline.` : 'The AI found no new love story moments in this plan.');
  } catch (e) { toast(`${placed ? `Connected ${placed} moments, then stopped. ` : ''}${e.message}`, 'error'); failed = true; }
  v.busy = false; v.step = ''; rerender();
  return failed ? null : placed;
}

// ---------- view ----------
// Every step each couple takes, in chapter order.
export const loveSteps = p => layerRows(p).map(r => ({ row: r, steps: chaptersOf(p).map((c, i) => ({ n: i + 1, ch: c, stage: c.rel?.[r.key], how: c.layer?.[r.key] || '' })).filter(x => x.stage) }));

const missing = p => loveSteps(p).filter(x => isLoveKind(x.row.kind) && x.row.who.length === 2 && !x.steps.some(s => s.stage === 'Falling') && !p.loveWishes?.[x.row.key]).map(x => x.row);

export function loveView(p) {
  if (!layerRows(p).length || !chaptersOf(p).some(c => c.scenes.some(s => s.summary.trim()))) return '';
  const v = V();
  const all = loveSteps(p);
  const any = all.some(x => x.steps.length);
  const miss = any ? missing(p) : [];
  return `
    <section class="velvet card love-card" id="love-story" ${fold('love-story', { open: false })}>
      <h2 class="display sm">Falling in love</h2>
      <p class="muted small">Every step each couple takes, and the chapter where it happens. The same steps show in Relationships and in your timeline, and the AI follows them when it writes. Hover over a step to see what causes it. Not how you want it? Press <b>Change</b> next to a couple.</p>
      <div class="row-actions"><button class="btn btn-gold sm" data-love="connect" ${v.busy ? 'disabled' : ''}>${v.busy ? `Reading your plan… ${esc(v.step || '')}` : any ? '✦ Look for more love moments' : '✦ Connect the love story'}</button>
        <a class="link-btn small" href="#/b/${p.id}/love">Change who is with whom, or a step, in Relationships</a></div>
      ${all.map(({ row, steps }) => `
        <div class="love-row"><b>${esc(row.label)}</b>
          <span class="love-steps">${steps.map(s => `<a class="love-step ${s.stage === 'Falling' ? 'falling' : ''}" href="#/b/${p.id}/write/${s.ch.scenes[0]?.id || ''}" title="${esc(s.how || s.ch.title)}">${s.stage === 'Falling' ? '💕 ' : ''}${esc(s.stage)} <span class="muted">ch ${s.n}</span></a>`).join('<span class="muted">→</span>') || '<span class="muted small">No steps yet</span>'}</span>
          <button class="link-btn small" data-love-edit="open" data-key="${row.key}" ${v.busy ? 'disabled' : ''}>✎ Change</button>
        </div>${v.edit?.key === row.key && v.edit.book === p.id ? editView(p, row) : ''}`).join('')}
      ${miss.length ? `<div class="tl-warn"><p class="small">No falling-in-love moment yet for ${esc(miss.map(r => r.label).join(', '))}.</p><button class="btn btn-outline sm" data-love="fill" ${v.busy ? 'disabled' : ''}>✦ Suggest scenes for them</button></div>` : ''}
    </section>`;
}

// What to ask Fill the gaps for when a couple never falls in love.
export const missingLoveAsk = p => `Show the moment these couples fall in love, each in their own way, with the steps that lead up to it: ${missing(p).map(r => r.label).join(', ')}`;


// ---------- change a couple's story, and the plan with it ----------
// What the author decided for each couple. Kept with the book, so a later rebuild follows it too.
export function wishesForPlanning(p) {
  const rows = layerRows(p).filter(r => p.loveWishes?.[r.key]);
  if (!rows.length) return '';
  return `HOW THE AUTHOR WANTS THESE LOVE STORIES TO GO (this wins over everything else above, including the timeline):\n${rows.map(r => { const w = p.loveWishes[r.key]; return `- ${r.label}: ${[w.text, w.steps?.length ? `steps in order: ${w.steps.map(s => `${s.stage}${s.how ? ` (${s.how})` : ''}`).join(' > ')}` : 'no love story steps'].filter(Boolean).join('. ')}`; }).join('\n')}\n\n`;
}

export function openLoveEdit(p, key, text = '') {
  const x = loveSteps(p).find(l => l.row.key === key);
  if (!x) return;
  V().edit = { book: p.id, key, text, steps: x.steps.map(s => ({ stage: s.stage, chapterId: s.ch.id, how: s.how })), preview: null };
}

const isWritten = s => !!htmlToText(s.html).trim();

function editView(p, row) {
  const v = V(), ed = v.edit;
  const chs = chaptersOf(p);
  const busy = v.busy ? 'disabled' : '';
  if (ed.preview) return previewView(p, row);
  return `
    <div class="love-edit">
      <label class="lbl">What do you want to change for ${esc(row.label)}?</label>
      <textarea class="field" rows="3" data-love-in="text" placeholder="Say it however it comes out. e.g. He should fall for her much later, after she goes missing. No kiss before Halloween.">${esc(ed.text)}</textarea>
      <label class="lbl">Or change the steps yourself</label>
      ${ed.steps.map((s, i) => `
        <div class="love-edit-row">
          <select class="field xs" data-love-in="stage" data-i="${i}">${STAGES.map(x => `<option ${x === s.stage ? 'selected' : ''}>${x}</option>`).join('')}</select>
          <select class="field xs" data-love-in="chapterId" data-i="${i}"><option value="">AI picks the chapter</option>${chs.map((c, n) => `<option value="${c.id}" ${c.id === s.chapterId ? 'selected' : ''}>${n + 1}. ${esc(c.title.replace(/^Chapter\s*\d+\s*[:.-]?\s*/i, ''))}</option>`).join('')}</select>
          <input class="field sm grow" data-love-in="how" data-i="${i}" value="${esc(s.how)}" placeholder="What happens?">
          <button class="x" data-love-edit="del" data-i="${i}" title="Remove this step">✕</button>
        </div>`).join('') || '<p class="muted small">No steps yet.</p>'}
      <button class="btn-ghost label" data-love-edit="add">+ Step</button>
      <div class="row-actions">
        <button class="btn btn-gold sm" data-love-edit="plan" ${busy}>${v.changing ? 'Working out what changes…' : '✦ Change my plan to match'}</button>
        <button class="btn btn-outline sm" data-love-edit="steps" ${busy}>Save the steps only</button>
        <button class="btn-ghost label" data-love-edit="close" ${busy}>Cancel</button>
      </div>
      <p class="muted small">The AI works out which scenes have to change and shows you first. Nothing changes until you say so.</p>
    </div>`;
}

function previewView(p, row) {
  const { preview: pv } = V().edit;
  const chs = chaptersOf(p);
  const title = c => ({ edit: 'Change', add: 'New scene', remove: 'Take out', written: 'Already written, so left alone' })[c.kind];
  return `
    <div class="love-edit">
      <p><b>${esc(row.label)}, the new way:</b> ${pv.steps.map(s => `${esc(s.stage)} <span class="muted">ch ${chs.findIndex(c => c.id === s.chapterId) + 1}</span>`).join(' → ') || 'no love story steps'}</p>
      ${pv.changes.map((c, i) => `
        <div class="gap-item ${c.on || c.kind === 'written' ? '' : 'off'}">
          <label class="check small">${c.kind === 'written' ? '' : `<input type="checkbox" data-love-in="on" data-i="${i}" ${c.on ? 'checked' : ''}> `}<b>${title(c)}: ${esc(c.title)}</b> <span class="muted">· ${esc(c.where)}</span></label>
          ${c.kind === 'edit' || c.kind === 'remove' ? `<p class="small muted"><s>${esc(c.before)}</s></p>` : ''}
          ${c.kind !== 'remove' && c.summary ? `<p class="small">${c.kind === 'written' ? 'You may want to change it to: ' : ''}${esc(c.summary)}</p>` : ''}
          ${c.why ? `<p class="small muted">Why: ${esc(c.why)}</p>` : ''}
        </div>`).join('') || '<p class="muted small">No scenes need to change, only the steps.</p>'}
      <div class="row-actions">
        <button class="btn btn-gold sm" data-love-edit="apply">Change my plan</button>
        <button class="btn-ghost label" data-love-edit="back">Go back</button>
      </div>
      <p class="muted small">Untick anything you don't want. A copy of the plan you have now is kept under Drafts.</p>
    </div>`;
}

function changePrompt(p, row, ed) {
  const chs = chaptersOf(p);
  const names = row.who.map(id => p.codex.find(e => e.id === id)?.name).filter(Boolean);
  const show = xs => xs.map(s => `- ${s.stage}, ${s.chapterId ? `C${chs.findIndex(c => c.id === s.chapterId) + 1}` : 'chapter: you choose'}${s.how ? `: ${s.how}` : ''}`).join('\n') || '(none)';
  let n = 0;
  const plan = chs.map((c, i) => `[C${i + 1}] ${c.title}\n${c.scenes.map(s => `    [S${++n}]${isWritten(s) ? ' (ALREADY WRITTEN)' : ''} ${s.title}: ${s.summary || '(no summary)'}`).join('\n')}`).join('\n');
  const others = loveSteps(p).filter(x => x.row.key !== row.key && x.steps.length).map(x => `- ${x.row.label}: ${x.steps.map(s => `${s.stage} C${s.n}`).join(' > ')}`).join('\n');
  const tl = timelineForPlanning(p);
  return {
    system: bookSystem(p, ROLE),
    messages: [{ role: 'user', content: `${peopleForLove(p)}\n\n${wishesForPlanning(p)}${tl ? tl + '\n\n' : ''}THE PLAN:\n${plan}\n\n${others ? `THE OTHER LOVE STORIES (leave them as they are unless this change forces something):\n${others}\n\n` : ''}THE AUTHOR IS CHANGING THE LOVE STORY OF ${names.join(' & ')}.\nThe steps in the plan now:\n${show(loveSteps(p).find(x => x.row.key === row.key).steps.map(s => ({ stage: s.stage, chapterId: s.ch.id, how: s.how })))}\n\nThe steps the author wants:\n${show(ed.steps)}\n${ed.text.trim() ? `\nIn the author's own words (this wins over the steps):\n"""\n${ed.text.trim()}\n"""\n` : ''}\nThe author's wish wins over the timeline and the old plan. Stages: ${STAGES.join(', ')}.\n\n1. "steps": the full new list of steps for this couple, in order, each with its chapter. Keep the chapters the author picked unless their own words say otherwise.\n2. "changes": the smallest set of scene changes that makes the plan tell this new version, start to end. Check every scene: take out or rewrite moments that now come too early, too late or not at all, show each new step on the page with a cause, and fix later scenes that lean on what changed (jealousy, secrets, who knows what). Leave every other scene alone.\n- "edit": an existing scene tag, with its complete new title and summary (2 to 3 sentences; keep what still holds).\n- "add": a new scene after the given scene tag, with a title, summary and POV name.\n- "remove": only when a scene has no purpose left.\nGive each a short "why". For scenes marked ALREADY WRITTEN, say what should change with "edit"; the author will do it.\n3. "arc": one line on how this relationship goes now.\n\nReturn JSON exactly like: {"steps":[{"stage":"First kiss","chapter":"C5","how":"..."}],"arc":"...","changes":[{"type":"edit","scene":"S3","title":"...","summary":"...","why":"..."},{"type":"add","scene":"S7","title":"...","summary":"...","pov":"name","why":"..."},{"type":"remove","scene":"S9","why":"..."}]}` }],
  };
}

const num = t => Number(String(t || '').replace(/\D/g, '')) - 1;

async function previewChange(p, row, rerender) {
  const v = V(), ed = v.edit;
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  v.busy = true; v.changing = true; rerender();
  // Remember the book as the AI saw it: scenes may be edited while it thinks.
  const scenes = allScenes(p).map(x => ({ id: x.scene.id, title: x.scene.title, before: x.scene.summary, where: x.chapter.title }));
  const chIds = chaptersOf(p).map(c => c.id);
  try {
    const { value, cut } = await completeJson({ settings: state.settings, task: 'chat', action: 'love-change', maxTokens: 8000, ...changePrompt(p, row, ed) }, 'steps', 'the changes to your plan');
    if (cut) throw new Error('The AI stopped before it had gone through the whole plan, so nothing was changed. Press the button again.');
    const names = row.who.map(id => p.codex.find(e => e.id === id)?.name || '?');
    const steps = list(value.steps).map(x => { const s = cleanStep({ ...x, who: names }); return s && { stage: s.stage, how: s.how, chapterId: chIds[num(x.chapter)] }; }).filter(s => s?.chapterId);
    const seen = new Set();
    const changes = list(value.changes).map(x => {
      const at = scenes[num(x?.scene)];
      const kind = String(x?.type || '').toLowerCase();
      if (!at || !['edit', 'add', 'remove'].includes(kind)) return null;
      if (kind !== 'remove' && !String(x.summary || '').trim()) return null;
      if (kind !== 'add') { if (seen.has(at.id)) return null; seen.add(at.id); }
      const live = allScenes(p).find(y => y.scene.id === at.id);
      const written = kind !== 'add' && live && isWritten(live.scene);
      return { kind: written ? 'written' : kind, sceneId: at.id, before: at.before, title: String(kind === 'remove' ? at.title : x.title || at.title), summary: String(x.summary || '').trim(), pov: String(x.pov || ''), where: `${kind === 'add' ? 'after ' : ''}${at.where} / ${at.title}`, why: String(x.why || ''), on: !written };
    }).filter(Boolean);
    if (v.edit === ed) ed.preview = { steps, changes, arc: String(value.arc || '').trim() };
  } catch (e) { toast(e.message, 'error'); }
  v.busy = false; v.changing = false; rerender();
}

// Replace this couple's steps everywhere they show: chapters, notes and timeline.
function setSteps(p, row, steps) {
  ensureTimeline(p);
  for (const c of chaptersOf(p)) if (c.rel?.[row.key]) { delete c.rel[row.key]; if (c.layer) delete c.layer[row.key]; if (c.relAuto) delete c.relAuto[row.key]; }
  const mine = new Set(p.timeline.filter(e => e.love?.key === row.key).map(e => e.id));
  p.timeline = p.timeline.filter(e => !(mine.has(e.id) && e.loveAuto));
  const left = new Set(p.timeline.map(e => e.id));
  p.timeline.forEach(e => {
    e.after = (e.after || []).filter(id => left.has(id) && !(mine.has(e.id) && mine.has(id)));
    if (mine.has(e.id)) delete e.love;
  });
  const names = row.who.map(id => p.codex.find(e => e.id === id)?.name || '?');
  applyLove(p, steps.map(s => ({ ...s, who: names, item: 0 })), [], { own: true });
}

const saveWish = (p, row, ed, steps) => {
  const old = p.loveWishes?.[row.key]?.text;
  const text = [old, ed.text.trim()].filter(Boolean).join(' Then the author added: ');
  (p.loveWishes ||= {})[row.key] = { text, steps: steps.map(s => ({ stage: s.stage, how: s.how })) };
};

function applyChange(p, row) {
  const v = V(), ed = v.edit, { steps, changes, arc } = ed.preview;
  keepCopy(p, `changing ${row.label}`);
  let done = 0, skipped = 0;
  const lastAdded = new Map(); // several new scenes after the same one keep their order
  for (const c of changes.filter(x => x.on && x.kind !== 'written')) {
    const at = allScenes(p).find(x => x.scene.id === c.sceneId);
    if (c.kind === 'add') {
      const s = newScene(c.title); s.summary = c.summary; s.gap = true;
      const n = c.pov.trim().toLowerCase();
      s.pov = (n && p.codex.find(e => e.type === 'character' && (e.name.toLowerCase() === n || e.name.toLowerCase().split(/\s+/)[0] === n.split(/\s+/)[0]))?.id) || '';
      s.threads = (p.threads || []).filter(t => row.who.every(id => (t.who || []).includes(id))).map(t => t.id);
      const after = allScenes(p).find(x => x.scene.id === lastAdded.get(c.sceneId)) || at;
      if (!after) { skipped++; continue; }
      after.chapter.scenes.splice(after.chapter.scenes.indexOf(after.scene) + 1, 0, s);
      lastAdded.set(c.sceneId, s.id); done++;
      continue;
    }
    // Written or edited by hand since the preview: leave it.
    if (!at || isWritten(at.scene) || at.scene.summary !== c.before) { skipped++; continue; }
    if (c.kind === 'edit') { at.scene.title = c.title; at.scene.summary = c.summary; done++; } else c.drop = true;
  }
  // Scenes are taken out last, so new ones placed after them still land.
  for (const c of changes.filter(x => x.drop)) {
    const at = allScenes(p).find(x => x.scene.id === c.sceneId);
    if (at.chapter.scenes.length < 2) { at.scene.summary = ''; at.scene.title = 'New scene'; } // never leave a chapter with nothing in it
    else at.chapter.scenes.splice(at.chapter.scenes.indexOf(at.scene), 1);
    done++;
  }
  setSteps(p, row, steps);
  saveWish(p, row, ed, steps);
  if (arc) {
    (p.threads || []).filter(t => (t.who || []).length === row.who.length && row.who.every(id => t.who.includes(id))).forEach(t => { t.arc = arc; });
    if (row.main) row.owner.loveNote = arc; else row.owner.arc = arc;
  }
  v.edit = null;
  touch(p);
  toast(`${row.label} changed: ${done} scene${done === 1 ? '' : 's'} updated in your plan.${skipped ? ` ${skipped} left alone because you changed ${skipped === 1 ? 'it' : 'them'} meanwhile.` : ''}`);
}

export function handleLoveClick(e, p, rerender) {
  const b = e.target.closest('[data-love-edit]');
  if (!b) return false;
  const v = V(), op = b.dataset.loveEdit;
  if (op === 'open') { if (v.edit?.key === b.dataset.key) v.edit = null; else openLoveEdit(p, b.dataset.key); rerender(); return true; }
  const ed = v.edit;
  const row = ed && layerRows(p).find(r => r.key === ed.key);
  if (!row) { v.edit = null; rerender(); return true; }
  if (op === 'close') v.edit = null;
  else if (op === 'back') ed.preview = null;
  else if (op === 'add') ed.steps.push({ stage: STAGES[Math.min(STAGES.length - 1, STAGES.indexOf(ed.steps.at(-1)?.stage) + 1)], chapterId: '', how: '' });
  else if (op === 'del') ed.steps.splice(Number(b.dataset.i), 1);
  else if (op === 'plan') { previewChange(p, row, rerender); return true; }
  else if (op === 'apply') applyChange(p, row);
  else if (op === 'steps') {
    if (ed.steps.some(s => !s.chapterId)) { toast('Pick a chapter for each step first, or press Change my plan to match and the AI picks.'); return true; }
    if (ed.text.trim()) { toast('To use what you wrote in the box, press Change my plan to match.'); return true; }
    setSteps(p, row, ed.steps); saveWish(p, row, ed, ed.steps); v.edit = null; touch(p);
    toast(`${row.label}: steps saved. The scenes in your plan are unchanged.`);
  }
  rerender();
  return true;
}

export function handleLoveInput(e) {
  const t = e.target, k = t.dataset.loveIn, ed = V().edit;
  if (!k) return false;
  if (!ed) return true;
  if (k === 'text') ed.text = t.value;
  else if (k === 'on') { ed.preview.changes[Number(t.dataset.i)].on = t.checked; t.closest('.gap-item').classList.toggle('off', !t.checked); }
  else ed.steps[Number(t.dataset.i)][k] = t.value;
  return true;
}
