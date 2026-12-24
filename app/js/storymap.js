// Story map: from "what my book is about" to a full plan.
// 1. Build my plan: the AI turns the premise into acts, chapters and the major moments, plus one
//    thread per relationship or plot line (harems get a thread for every love interest).
// 2. Threads grid: which threads appear in which scenes, so layering and forgotten threads are visible.
// 3. Fill the gaps: the AI proposes the scenes between the big moments (fallout, jealousy, consequences),
//    and the author ticks the ones to keep.
import { state, $, esc, touch, toast } from './app.js';
import { allScenes, newAct, newChapter, newScene, newCodexEntry, uid, htmlToText } from './store.js';
import { completeJson, pickModel } from './ai.js';
import { bookSystem } from './prompts.js';
import { calendarForPlanning } from './calendar.js';
import { extractTimeline, timelineForPlanning, rankedTimeline, syncKnows } from './timeline.js';
import { laddersForPlanning } from './ladder.js';
import { setupsForPlanning, lovers, stageAt, chaptersOf } from './relations.js';
import { layersForPlanning } from './layers.js';
import { roleWords, rolesForPlanning } from './roles.js';

const COLORS = ['#d7b58c', '#e3a99b', '#a9c3a0', '#9fb4d6', '#c9a3d4', '#e0c872', '#8fd0c4', '#d99a6c', '#b8b0a6', '#f0a0b8', '#a8c8e8', '#c8d890'];
const S = () => (state.ui.story ||= {});

export function ensureStory(p) {
  p.premise ??= '';
  p.keyMoments ??= '';
  p.threads ||= [];
  return p;
}

const charName = (p, id) => p.codex.find(e => e.id === id)?.name || '';
const isEmptyScene = s => !htmlToText(s.html).trim() && !s.summary.trim();

function castList(p) {
  const list = p.codex.filter(e => e.type === 'character').map(e => `- ${e.name}${roleWords(e) ? ` (${roleWords(e)})` : ''}: ${(e.description || 'no notes').slice(0, e.role === 'bg' ? 120 : 300)}`).join('\n');
  const roles = rolesForPlanning(p);
  return list && roles ? `${list}\n\n${roles}` : list;
}

function findChar(p, name, create) {
  if (!name) return null;
  const n = name.trim().toLowerCase();
  let e = p.codex.find(x => x.type === 'character' && (x.name.toLowerCase() === n || x.aliases.some(a => a.toLowerCase() === n) || x.name.toLowerCase().split(/\s+/)[0] === n.split(/\s+/)[0]));
  if (!e && create) { e = newCodexEntry('character', name.trim()); e.role = 'side'; e.description = ''; p.codex.push(e); }
  return e;
}

function threadIds(p, names = []) {
  return names.map(n => p.threads.find(t => t.name.toLowerCase() === String(n).toLowerCase())?.id).filter(Boolean);
}

// ---------- prompts ----------
const PLAN_ROLE = 'You are a story architect for romance and fiction authors. You plan books that hit genre expectations, with layered relationship arcs where every big moment has consequences. Reply with JSON only.';

function buildPrompt(p) {
  return {
    system: bookSystem(p, PLAN_ROLE),
    messages: [{ role: 'user', content: `WHAT THE BOOK IS ABOUT (the author's words; they may be loose):\n"""\n${p.premise}\n"""\n${p.keyMoments.trim() ? `\nMOMENTS THE AUTHOR ALREADY KNOWS HAPPEN:\n"""\n${p.keyMoments}\n"""\n` : ''}\nCAST:\n${castList(p) || '(none yet: invent the cast the premise needs)'}\n\n${timelineForPlanning(p) ? timelineForPlanning(p) + '\n\nFollow this timeline\'s order. Backstory stays off the page (it can be revealed or remembered).\n\n' : ''}${calendarForPlanning(p) ? calendarForPlanning(p) + '\n\n' : ''}Plan the book's MAJOR MOMENTS only: the turning points, firsts, betrayals, reveals and climaxes. Leave room between them; another step fills the gaps later.\n\n1. Threads: one thread for each relationship arc (if there are several love interests, each gets their own thread, e.g. "Rosa & Jax"), plus threads for group dynamics (jealousy, rivalry, alliances between the love interests) and the main outside plot. Give each a one-line arc from start to end.\n2. Structure: 3 acts, 8 to 14 chapters in all, 1 or 2 scenes per chapter. Every scene: a short title, a 2 to 3 sentence summary of what happens and what changes, the POV character's name, the names of the threads it moves${timelineForPlanning(p) ? ', and the numbers of the timeline items it covers' : ''}. Include every moment the author listed, in a sensible place. Use the cast's names; add a new character only if the premise needs one.\n\nReturn JSON exactly like: {"threads":[{"name":"...","who":["name","name"],"kind":"romance|group|plot","arc":"..."}],"acts":[{"title":"Act I: ...","chapters":[{"title":"Chapter 1: ...","scenes":[{"title":"...","summary":"...","pov":"name","threads":["thread name"],"covers":[1,2]}]}]}]}` }],
  };
}

function gapPrompt(p, direction) {
  const scenes = allScenes(p);
  const outline = scenes.map((x, i) => `[S${i + 1}] ${x.chapter.title} / ${x.scene.title}${x.scene.major ? ' (MAJOR)' : ''} · POV ${charName(p, x.scene.pov) || 'none'} · threads: ${(x.scene.threads || []).map(id => p.threads.find(t => t.id === id)?.name).filter(Boolean).join(', ') || 'none'}\n    ${x.scene.summary || '(no summary)'}`).join('\n');
  const threads = p.threads.map(t => `- ${t.name} [${t.kind}]: ${t.arc || ''}`).join('\n');
  return {
    system: bookSystem(p, PLAN_ROLE),
    messages: [{ role: 'user', content: `WHAT THE BOOK IS ABOUT:\n"""\n${p.premise || '(not written yet)'}\n"""\n\nCAST:\n${castList(p)}\n\nTHREADS:\n${threads || '(none)'}\n\n${timelineForPlanning(p) ? timelineForPlanning(p) + '\n\n' : ''}${setupsForPlanning(p) ? setupsForPlanning(p) + '\n\n' : ''}${laddersForPlanning(p) ? laddersForPlanning(p) + '\n\n' : ''}${layersForPlanning(p) ? layersForPlanning(p) + '\n\nKeep every relationship layer alive, including the ones between the love interests. Where a chapter has plot but no connection or tension in any layer, that is a gap too: fill it with a scene that braids both.\n\n' : ''}${lovers(p).length ? 'WHERE EACH RELATIONSHIP ENDS UP: ' + lovers(p).map(e => `${e.name}: ${stageAt(p, e.id, chaptersOf(p).at(-1)?.id) || 'not set'}`).join('; ') + '\n\n' : ''}${calendarForPlanning(p) ? calendarForPlanning(p) + '\n\n' : ''}THE PLAN SO FAR, IN ORDER:\n${outline}\n\n${direction ? `THE AUTHOR WANTS THIS TO HAPPEN (work it in and follow its consequences):\n${direction}\n\n` : ''}Find the gaps: setups marked NO PAYOFF YET first, then places where the story jumps, where a big moment has no fallout yet (e.g. a one-night stand that should make someone jealous a few days later), where a thread disappears for too long, or where a relationship moves too fast. Propose 4 to 10 new scenes to fill them. Keep every thread alive and let them collide: what one love interest does should ripple to the others.\n\nEach proposal says which scene it goes after (a tag like "S3"), a short title, a 2 to 3 sentence summary, the POV character's name, the thread names it moves, and one line on why it is needed.\n\nReturn JSON exactly like: {"proposals":[{"after":"S3","title":"...","summary":"...","pov":"name","threads":["thread name"],"why":"..."}]}` }],
  };
}

// ---------- actions ----------
export async function buildPlan(p, rerender) {
  ensureStory(p);
  if (!p.premise.trim()) { toast('Write a few lines about what your book is about first.'); return; }
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  const s = S(); s.busy = 'build'; rerender();
  ensureStory(p);
  // Read the brain dump into a timeline first, so the plan follows the author's order.
  if (!(p.timeline || []).length) { s.busy = 'timeline'; rerender(); await extractTimeline(p, null, { quiet: true }); s.busy = 'build'; rerender(); }
  const tl = rankedTimeline(p);
  try {
    const { value: j, cut } = await completeJson({ settings: state.settings, task: 'chat', action: 'plan', maxTokens: 8000, ...buildPrompt(p) }, 'acts', 'your plan');
    if (cut) throw new Error('The AI stopped before the plan was finished, so nothing was changed. Press the button again.');
    if (!j?.acts?.length) throw new Error('The AI did not send back a plan. Try again, or try a different model.');
    // Threads: keep the author's, add new ones.
    for (const t of j.threads || []) {
      if (!t.name || p.threads.some(x => x.name.toLowerCase() === t.name.toLowerCase())) continue;
      const who = (t.who || []).map(n => findChar(p, n, true)).filter(Boolean);
      p.threads.push({ id: uid(), name: t.name, kind: t.kind || 'romance', arc: t.arc || '', who: who.map(e => e.id), color: COLORS[p.threads.length % COLORS.length] });
      // A romance thread pairs the lead with a love interest: mark him for the Relationships tab.
      if ((t.kind || 'romance') === 'romance' && who.length === 2) {
        const lead = p.codex.find(e => e.id === p.lead) || p.codex.find(e => e.role === 'pov') || who[0];
        p.lead ||= lead.id;
        who.filter(e => e.id !== p.lead).forEach(e => { e.love = true; });
      }
    }
    // Remove the empty placeholder scenes/chapters/acts, keep anything the author has written.
    p.acts.forEach(a => a.chapters.forEach(c => { c.scenes = c.scenes.filter(sc => !isEmptyScene(sc)); }));
    p.acts.forEach(a => { a.chapters = a.chapters.filter(c => c.scenes.length); });
    p.acts = p.acts.filter(a => a.chapters.length);
    let made = 0;
    for (const a of j.acts) {
      const act = newAct(a.title || `Act ${p.acts.length + 1}`); act.chapters = [];
      for (const c of a.chapters || []) {
        const ch = newChapter(c.title || 'Chapter'); ch.scenes = [];
        for (const sc of c.scenes || []) {
          const scene = newScene(sc.title || 'Scene');
          scene.summary = sc.summary || '';
          scene.pov = findChar(p, sc.pov, true)?.id || '';
          scene.threads = threadIds(p, sc.threads);
          scene.major = true;
          (sc.covers || []).forEach(n => { const ev = tl[Number(n) - 1]; if (ev && !ev.backstory) ev._ch = ch; });
          ch.scenes.push(scene); made++;
        }
        if (ch.scenes.length) act.chapters.push(ch);
      }
      if (act.chapters.length) p.acts.push(act);
    }
    // Timeline items land in the chapter of the scene that covers them.
    tl.forEach(ev => { if (ev._ch) { ev.chapterId = ev._ch.id; delete ev._ch; } });
    syncKnows(p);
    p.planBuilt = true;
    touch(p);
    toast(`Your plan is ready: ${made} major moments and ${p.threads.length} threads. Next, press Fill the gaps.`);
  } catch (e) { toast(e.message, 'error'); }
  s.busy = null; rerender();
}

export async function fillGaps(p, rerender) {
  ensureStory(p);
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  const s = S();
  s.direction = $('#gap-dir')?.value.trim() || '';
  s.busy = 'gaps'; s.proposals = null; rerender();
  try {
    const { value } = await completeJson({ settings: state.settings, task: 'chat', action: 'gaps', maxTokens: 5000, ...gapPrompt(p, s.direction) }, 'proposals', 'ideas for the gaps');
    const scenes = allScenes(p);
    s.proposals = (Array.isArray(value.proposals) ? value.proposals : []).filter(x => x.title && x.summary).map(x => {
      const idx = Number(String(x.after || '').replace(/\D/g, '')) - 1;
      const at = scenes[Math.max(0, Math.min(scenes.length - 1, isNaN(idx) ? scenes.length - 1 : idx))];
      return { ...x, afterId: at?.scene.id, afterTitle: at ? `${at.chapter.title} / ${at.scene.title}` : '', on: true };
    });
    if (!s.proposals.length) toast('The AI found no gaps this time. Try adding a direction.');
  } catch (e) { toast(e.message, 'error'); }
  s.busy = null; rerender();
}

export function applyGaps(p, rerender) {
  const s = S();
  let n = 0;
  // Insert from last to first so earlier positions stay valid.
  for (const g of [...(s.proposals || [])].filter(x => x.on).reverse()) {
    const loc = allScenes(p).find(x => x.scene.id === g.afterId);
    const scene = newScene(g.title);
    scene.summary = g.summary;
    scene.pov = findChar(p, g.pov, false)?.id || '';
    scene.threads = threadIds(p, g.threads);
    scene.gap = true;
    if (loc) loc.chapter.scenes.splice(loc.chapter.scenes.indexOf(loc.scene) + 1, 0, scene);
    else p.acts.at(-1).chapters.at(-1).scenes.push(scene);
    n++;
  }
  s.proposals = null;
  touch(p);
  toast(`${n} scene${n === 1 ? '' : 's'} added to your plan.`);
  rerender();
}

// ---------- views ----------
export function storyMap(p) {
  ensureStory(p);
  const s = S();
  const built = p.planBuilt || allScenes(p).some(x => x.scene.summary.trim());
  return `
    <section class="velvet card storymap corners glow">
      <div class="row-between"><h2 class="display sm">Story map</h2>${p.planBuilt ? '<span class="muted small">✎ Edit anything below; it saves as you type</span>' : ''}</div>
      <div class="sm-grid">
        <div>
          <label class="lbl">What's your book about?</label>
          <textarea class="field" rows="6" data-book="premise" placeholder="Write it however it comes out. Who she is, who the guys are, what goes wrong, how it ends.">${esc(p.premise)}</textarea>
        </div>
        <div>
          <label class="lbl">Everything else in your head <span class="muted">(order, secrets, who finds out what)</span></label>
          <textarea class="field" rows="6" data-book="keyMoments" placeholder="Brain dump, any order. e.g.&#10;Knox and Tate grew up together (taboo).&#10;Tate is Ryan's ex, Knox doesn't know.&#10;Caleb finds out Knox slept with Tate before the cabin trip.">${esc(p.keyMoments)}</textarea>
        </div>
      </div>
      <div class="row-actions">
        <button class="btn btn-gold sm" data-story="build" ${s.busy ? 'disabled' : ''}>${s.busy === 'timeline' ? 'Reading your brain dump…' : s.busy === 'build' ? 'Planning your book…' : built ? '✦ Build the plan again' : '✦ Build my plan'}</button>
        <span class="muted small">${built ? 'Rebuilding keeps every scene you have written or summarised and adds new major moments.' : 'The AI lays out the major moments in acts and chapters, and makes a thread for every relationship.'}</span>
      </div>
    </section>
    ${threadsView(p)}
    ${gapsView(p)}`;
}

function threadsView(p) {
  if (!p.threads.length) return '';
  const scenes = allScenes(p);
  const last = {};
  scenes.forEach((x, i) => (x.scene.threads || []).forEach(id => { last[id] = i; }));
  return `
    <section class="velvet card threads">
      <div class="row-between"><h2 class="display sm">Threads</h2><span class="muted small">Each row is a relationship or plot line. Each column is a scene, in order.</span></div>
      <div class="tgrid-wrap"><table class="tgrid">
        <thead><tr><th></th>${scenes.map((x, i) => `<th title="${esc(x.chapter.title + ' / ' + x.scene.title)}">${i + 1}</th>`).join('')}</tr></thead>
        <tbody>${p.threads.map(t => {
          const gaps = []; let run = 0, prevSeen = false;
          scenes.forEach(x => { if ((x.scene.threads || []).includes(t.id)) { if (prevSeen && run >= 5) gaps.push(run); run = 0; prevSeen = true; } else run++; });
          return `<tr>
            <th><span class="tdot" style="background:${t.color}"></span><input class="tname" data-thread-name="${t.id}" value="${esc(t.name)}" title="${esc(t.arc || '')}"><button class="x" data-story="del-thread" data-id="${t.id}" title="Remove thread">✕</button>${gaps.length ? `<span class="tgap" title="This thread disappears for ${Math.max(...gaps)} scenes in a row">gap</span>` : ''}</th>
            ${scenes.map(x => `<td data-story="cell" data-t="${t.id}" data-s="${x.scene.id}" class="${(x.scene.threads || []).includes(t.id) ? 'on' : ''}" style="--c:${t.color}"></td>`).join('')}
          </tr>`;
        }).join('')}</tbody>
      </table></div>
      <div class="row-actions"><input class="field sm" id="thread-new" placeholder="New thread, e.g. Rosa & Kai"><button class="btn btn-outline sm" data-story="add-thread">+ Thread</button><span class="muted small">Click a square to add or remove a thread from a scene.</span></div>
    </section>`;
}

function gapsView(p) {
  const s = S();
  if (!allScenes(p).some(x => x.scene.summary.trim())) return '';
  const props = s.proposals;
  return `
    <section class="velvet card gaps">
      <h2 class="display sm">Fill the gaps</h2>
      <p class="muted small">The AI reads your whole plan and suggests the scenes in between: fallout, jealousy, make-ups, the slow build. You pick which ones to keep.</p>
      <div class="ai-row"><input class="field" id="gap-dir" value="${esc(s.direction || '')}" placeholder="Optional: something that should happen, e.g. the one-night stand with Jax makes Rook jealous a few days later"><button class="btn btn-gold sm" data-story="gaps" ${s.busy ? 'disabled' : ''}>${s.busy === 'gaps' ? 'Reading your plan…' : '✦ Fill the gaps'}</button></div>
      ${props?.length ? `
        <div class="gap-list">${props.map((g, i) => `
          <div class="gap-item ${g.on ? '' : 'off'}">
            <label class="check small"><input type="checkbox" data-story="gap-toggle" data-i="${i}" ${g.on ? 'checked' : ''}> <b>${esc(g.title)}</b> <span class="muted">· after ${esc(g.afterTitle)}${g.pov ? ' · POV ' + esc(g.pov) : ''}</span></label>
            <p class="small">${esc(g.summary)}</p>
            ${g.why ? `<p class="small muted">Why: ${esc(g.why)}</p>` : ''}
          </div>`).join('')}</div>
        <button class="btn btn-gold sm" data-story="gaps-apply">Add ${props.filter(x => x.on).length} scenes to my plan</button>` : ''}
    </section>`;
}

export function threadChips(p, s) {
  ensureStory(p);
  if (!p.threads.length) return '';
  return `<div class="tchips">${(s.threads || []).map(id => p.threads.find(t => t.id === id)).filter(Boolean).map(t => `<span class="tchip" style="--c:${t.color}">${esc(t.name)}</span>`).join('')}${s.gap ? '<span class="tchip new">gap filler</span>' : ''}</div>`;
}

// Returns true when it handled the click.
export function handleStoryClick(e, p, rerender) {
  const b = e.target.closest('[data-story]');
  if (!b) return false;
  const op = b.dataset.story;
  const s = S();
  if (op === 'build') buildPlan(p, rerender);
  else if (op === 'gaps') fillGaps(p, rerender);
  else if (op === 'gaps-apply') applyGaps(p, rerender);
  else if (op === 'gap-toggle') { s.direction = $('#gap-dir')?.value || s.direction; const g = s.proposals[Number(b.dataset.i)]; g.on = !g.on; rerender(); }
  else if (op === 'cell') {
    const sc = allScenes(p).find(x => x.scene.id === b.dataset.s).scene;
    sc.threads ||= [];
    sc.threads = sc.threads.includes(b.dataset.t) ? sc.threads.filter(x => x !== b.dataset.t) : [...sc.threads, b.dataset.t];
    touch(p); rerender();
  } else if (op === 'add-thread') {
    const v = $('#thread-new').value.trim();
    if (!v) { toast('Type a name for the thread.'); return true; }
    p.threads.push({ id: uid(), name: v, kind: 'romance', arc: '', who: [], color: COLORS[p.threads.length % COLORS.length] });
    touch(p); rerender();
  } else if (op === 'del-thread') {
    p.threads = p.threads.filter(t => t.id !== b.dataset.id);
    allScenes(p).forEach(x => { x.scene.threads = (x.scene.threads || []).filter(id => id !== b.dataset.id); });
    touch(p); rerender();
  }
  return true;
}

export function handleStoryInput(e, p) {
  const t = e.target;
  if (t.dataset.threadName) { const th = p.threads.find(x => x.id === t.dataset.threadName); if (th) { th.name = t.value; touch(p); } return true; }
  return false;
}
