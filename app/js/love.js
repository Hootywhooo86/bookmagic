// The love story: the moments each relationship moves (first kiss, falling, committed), tied to the
// scenes, chapters and timeline items where they happen.
// - Build my plan plans these steps first and then gives each one a scene (storymap.js).
// - "Connect the love story" reads a plan that already exists and finds them.
// Stages live on the chapter (chapter.rel), like the Relationships board and Layers tab, so an edit in one
// place shows everywhere, and the AI knows how close two people are when it writes a scene.
import { state, esc, touch, toast } from './app.js';
import { uid } from './store.js';
import { completeJson, pickModel } from './ai.js';
import { bookSystem } from './prompts.js';
import { STAGES, chaptersOf, lovers, leadOf, stageAt } from './relations.js';
import { applyMap, layerRows } from './layers.js';
import { ensureTimeline, laneByName, rankedTimeline, timelineForPlanning } from './timeline.js';

const V = () => (state.ui.lv ||= {});
const ROLE = 'You are a story architect for romance and fiction authors. You make every couple fall in love on the page, one earned step at a time. Reply with JSON only.';
const BATCH = 20; // chapters read per request

export const LOVE_RULES = `Relationship stages, in order: ${STAGES.join(', ')}. A step is a moment where a relationship reaches a new stage. Each step is caused by something that happens in the story (a rescue, a secret told, a fight, a night together), and builds on the step before it. "Falling" is the moment one of them realises they are in love: every love interest who ends up together needs one of their own, different from the others. Include relationships between the love interests themselves where the author has them. Never bring in a romance the author did not ask for, and none between family members unless the author wrote it.`;

export const peopleForLove = p => {
  const lead = leadOf(p), ls = lovers(p);
  return ls.length ? `THE LEAD: ${lead?.name || 'the narrator'}\nLOVE INTERESTS: ${ls.map(e => e.name).join(', ')}` : '';
};

const list = v => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
// Tidy one step from the AI. Returns null when it can't be used.
export function cleanStep(x) {
  const who = list(x?.who).flatMap(n => String(n).split(/\s*(?:&|,|\band\b)\s*/)).map(s => s.trim()).filter(Boolean);
  const stage = STAGES.find(s => s.toLowerCase() === String(x?.stage || '').trim().toLowerCase());
  if (who.length < 2 || !stage) return null;
  return { who, stage, how: String(x.how || x.moment || '').trim(), item: Number(x.item) || 0 };
}

const rowOf = (p, who) => {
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
 */
export function applyLove(p, steps, tl = []) {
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
  applyMap(p, { layers: use.map(s => ({ who: s.who, chapters: [{ chapter: at.get(s.chapterId) + 1, note: s.how, stage: s.stage }] })) });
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
    messages: [{ role: 'user', content: `${peopleForLove(p)}\n\n${tl ? tl + '\n\n' : ''}THE PLAN, CHAPTERS ${from + 1} TO ${to}:\n${chs.slice(from, to).map((c, i) => `[C${from + i + 1}] ${c.title}\n${c.scenes.map(s => `    - ${s.title}: ${s.summary || '(no summary)'}`).join('\n')}`).join('\n')}\n\n${so ? `WHERE EACH RELATIONSHIP STANDS BEFORE THIS: ${so}\n\n` : ''}${LOVE_RULES}\n\nRead these chapters and list every step the relationships take in them. Use only what the plan shows or clearly implies; do not invent steps. For each: who, the new stage, the chapter tag, "how" (one sentence: what happens and why it moves them), and "item" (the number of the timeline item it is, or 0).\n\nReturn JSON exactly like: {"steps":[{"who":["name","name"],"stage":"First kiss","chapter":"C3","how":"...","item":0}]}` }],
  };
}

// Returns how many steps were placed, or null if it could not run.
export async function connectLove(p, rerender) {
  const v = V();
  if (v.busy) return null;
  if (!lovers(p).length) { toast('Pick your love interests in the Relationships tab first.'); return null; }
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

const missing = p => loveSteps(p).filter(x => x.row.main && !x.steps.some(s => s.stage === 'Falling')).map(x => x.row);

export function loveView(p) {
  if (!lovers(p).length || !chaptersOf(p).some(c => c.scenes.some(s => s.summary.trim()))) return '';
  const v = V();
  const all = loveSteps(p).filter(x => x.row.main || x.steps.length);
  const any = all.some(x => x.steps.length);
  const miss = any ? missing(p) : [];
  return `
    <section class="velvet card love-card" id="love-story">
      <h2 class="display sm">Falling in love</h2>
      <p class="muted small">Every step each couple takes, and the chapter where it happens. The same steps show in Relationships and in your timeline, and the AI follows them when it writes. Hover over a step to see what causes it.</p>
      <div class="row-actions"><button class="btn btn-gold sm" data-love="connect" ${v.busy ? 'disabled' : ''}>${v.busy ? `Reading your plan… ${esc(v.step || '')}` : any ? '✦ Look for more love moments' : '✦ Connect the love story'}</button>
        <a class="link-btn small" href="#/b/${p.id}/love">Change a step in Relationships</a></div>
      ${any ? all.map(({ row, steps }) => `
        <div class="love-row"><b>${esc(row.label)}</b>
          <span class="love-steps">${steps.map(s => `<a class="love-step ${s.stage === 'Falling' ? 'falling' : ''}" href="#/b/${p.id}/write/${s.ch.scenes[0]?.id || ''}" title="${esc(s.how || s.ch.title)}">${s.stage === 'Falling' ? '💕 ' : ''}${esc(s.stage)} <span class="muted">ch ${s.n}</span></a>`).join('<span class="muted">→</span>') || '<span class="muted small">No steps yet</span>'}</span>
        </div>`).join('') : ''}
      ${miss.length ? `<div class="tl-warn"><p class="small">No falling-in-love moment yet for ${esc(miss.map(r => r.label).join(', '))}.</p><button class="btn btn-outline sm" data-love="fill" ${v.busy ? 'disabled' : ''}>✦ Suggest scenes for them</button></div>` : ''}
    </section>`;
}

// What to ask Fill the gaps for when a couple never falls in love.
export const missingLoveAsk = p => `Show the moment these couples fall in love, each in their own way, with the steps that lead up to it: ${missing(p).map(r => r.label).join(', ')}`;
