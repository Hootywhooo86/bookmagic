// Layers: for harem books, where the heroine is with several love interests AND the love interests
// get together with each other (or fight, or used to be together). Three parts:
// - Brainstorm: dump the whole concept, then talk it through with the AI. It asks questions,
//   finds holes and checks that every layer works with the others.
// - Map it: the AI turns the concept and the talk into layers (who with whom) and, for each
//   chapter, what happens in each layer. It only fills empty spots, never overwrites the author.
// - The map: every layer down the side, chapters across. Click a chapter to see and edit what
//   happens in every relationship in it. The AI gets this when it writes a scene in that chapter.
import { state, $, esc, paras, touch, toast } from './app.js';
import { chapterTarget, uid, newChapter, newAct, newCodexEntry } from './store.js';
import { streamText, completeJson, pickModel } from './ai.js';
import { bookSystem, codexForPlanning } from './prompts.js';
import { STAGES, PACES, leadOf, chaptersOf, stageAt, setupsForPlanning, secretsForPlanning, sceneLine } from './relations.js';
import { timelineForPlanning } from './timeline.js';
import { calendarForPlanning } from './calendar.js';
import { layoutForPlanning } from './layout.js';
import { relevant } from './focus.js';
import { howBox, handleHowClick } from './help.js';
import { dynText, dynInput, dynDatalist, dynList } from './dynamics.js';
import { dueSteps } from './ladder.js';
import { KINDS, ensureLayers, layerRows, removeCouple, hasPlan, wishLines } from './couples.js';
import { stepsBar } from './guide.js';
import { fold, foldAll, openFold } from './fold.js';
import { arcsForPlanning, arcsView, hasArcs, handleArcClick, handleArcInput, handleArcChange, handleArcSubmit } from './arcs.js';

const L = () => (state.ui.layers ||= {});
const chars = p => p.codex.filter(e => e.type === 'character');
const nameOf = (p, id) => p.codex.find(e => e.id === id)?.name || '?';
const first = n => String(n || '').split(/\s+/)[0];

const paceOf = r => { const x = !r.main && PACES.find(y => y.id === r.owner.pace); return x ? `; their pace is ${x.label.toLowerCase()}` : ''; };
const noteAt = (c, key) => c.layer?.[key] || '';

// ---------- what the AI sees ----------
// For a scene: the plan for this chapter in each layer that touches someone in the scene.
export function layersBlock(p, chapterId, focus = null) {
  if (!p.layers && !chaptersOf(p).some(c => c.layer)) return '';
  const ch = chaptersOf(p).find(c => c.id === chapterId);
  if (!ch) return '';
  const castIds = focus ? focus.cast.map(e => e.id) : null;
  const rows = layerRows(p).filter(r => !castIds || r.who.some(id => castIds.includes(id)));
  const lines = [];
  for (const r of rows) {
    const note = noteAt(ch, r.key);
    const st = stageAt(p, r.key, chapterId);
    if (r.main && !note) continue; // the Relationships block already gives these stages
    // Nothing planned but a dynamic or a pace: worth saying only when they are all here.
    const together = !castIds || r.who.every(id => castIds.includes(id));
    if (!r.main && !note && !st && !r.arc && !(together && (r.dyn.length || r.owner.pace))) continue;
    const names = r.who.map(id => nameOf(p, id)).join(' & ');
    const offPage = !together ? ' [not all of them are in this scene: let it show in looks, thoughts, how they talk about each other]' : '';
    lines.push(`- ${names}${r.main ? '' : ` (${r.kind.toLowerCase()}${r.dyn.length ? `; dynamic: ${dynText(r.dyn)}` : ''})`}${st && !r.main ? `: ${st}` : ''}${paceOf(r)}${r.arc && !r.main ? `. Arc: ${r.arc}` : ''}${note ? `. IN THIS CHAPTER: ${note}` : ''}${offPage}`);
  }
  if (!lines.length) return '';
  return `THE RELATIONSHIP LAYERS IN THIS CHAPTER (the author's plan: who is with whom and what is happening between them; keep every layer alive and consistent, and never let one layer forget another):\n${lines.join('\n')}`;
}

// For planning and the brainstorm: the whole map.
export function layersForPlanning(p) {
  const chs = chaptersOf(p);
  const rows = layerRows(p);
  if (!rows.length) return '';
  return 'RELATIONSHIP LAYERS (chapter tags C1, C2…):\n' + rows.map(r => {
    const moves = chs.map((c, i) => {
      const st = c.rel?.[r.key], note = noteAt(c, r.key);
      return st || note ? `C${i + 1}${st ? ` [${st}]` : ''}${note ? ` ${note}` : ''}` : '';
    }).filter(Boolean);
    return `- ${r.who.map(id => nameOf(p, id)).join(' & ')} (${r.kind}${r.main ? ', the heroine and a love interest' : ''}${r.dyn.length ? `; dynamic: ${dynText(r.dyn, { hints: false })}` : ''})${r.arc ? `: ${r.arc}` : ''}\n${moves.length ? moves.map(m => `    ${m}`).join('\n') : '    (nothing mapped yet)'}`;
  }).join('\n');
}

export const talkText = p => ensureLayers(p).chat.slice(-16).map(m => `${m.role === 'user' ? 'AUTHOR' : 'YOU'}: ${m.content}`).join('\n\n').slice(-12000);

// For building the plan: everything the author decided in Relationships and Layers. What came out of an
// earlier plan (its stages, notes, arcs and setups) is left out, so a new plan is not a copy of the old one.
export function relationshipsForPlanning(p) {
  const l = ensureLayers(p);
  const lead = leadOf(p);
  const rows = layerRows(p).filter(r => r.who.length > 1);
  const fromPlan = r => (p.threads || []).some(t => t.arc && t.arc === r.arc && (t.who || []).length === r.who.length && r.who.every(id => t.who.includes(id)));
  const inTimeline = new Set((p.timeline || []).map(e => e.secretId).filter(Boolean));
  const setups = (p.setups || []).filter(s => !s.auto);
  const secrets = (p.secrets || []).filter(s => !inTimeline.has(s.id));
  const talk = talkText(p);
  const parts = [
    rows.length && `THE RELATIONSHIPS (the author chose these; the book is built around them${lead ? `, and ${lead.name} is the lead` : ''}):\n${rows.map(r => {
      const pace = PACES.find(x => x.id === r.owner.pace);
      return `- ${r.who.map(id => nameOf(p, id)).join(' & ')} (${r.kind.toLowerCase()})${r.dyn.length ? `; dynamic: ${dynText(r.dyn)}` : ''}${pace ? `; pace: ${pace.label.toLowerCase()}` : ''}${r.arc && !fromPlan(r) ? `; how it goes: ${r.arc}` : ''}`;
    }).join('\n')}`,
    l.concept.trim() && `HOW THE RELATIONSHIPS FIT TOGETHER (the author's words; they may be loose):\n"""\n${l.concept.trim()}\n"""`,
    talk && `THE AUTHOR TALKED IT THROUGH WITH AN AI (follow what AUTHOR says or agrees to; what YOU says is only a suggestion):\n"""\n${talk}\n"""`,
    setups.length && `BIG MOMENTS AND WHAT THEY LEAD TO (put each one in the book, and its consequences after it):\n${setups.map(s => `- ${s.cause}${s.effects.length ? ` -> ${s.effects.map(f => f.text).join('; ')}` : ' -> (you decide what follows)'}`).join('\n')}`,
    secrets.length && `SECRETS:\n${secrets.map(s => `- ${s.text}`).join('\n')}`,
  ].filter(Boolean);
  return parts.length ? parts.join('\n\n') + '\n\nLet these relationships drive the plot: each one moves in its own way and at its own pace, and a move in one is felt in the others.' : '';
}

// ---------- the brainstorm partner ----------
const ROLE = `You are a story architect and brainstorming partner for romance with several love interests (harem / reverse harem / why choose). In these books the relationships are layered: the heroine is with several partners, and the partners also get together with each other, compete, bond, or carry history. You help the author make sure every layer works.

How you work:
- Ask sharp questions, two or three at a time, never a wall of them. Questions that unlock the next layer: why these two, what changes between them and when, what the others feel about it, what it costs.
- Every relationship has its own dynamic (enemies to lovers, friends to lovers, student / teacher, father figure not related by blood…). A dynamic decides what flirting, tension and care look like in that pair, so make each one play out differently, and keep a pair's dynamic even when the others are different.
- Track every pairing separately AND the group: the heroine with each partner, each partner with each other partner, and the group as a whole.
- Check that the layers interlock: a move in one layer should ripple into the others (jealousy, compersion, rivalry turning into attraction, alliances, secrets).
- Flag problems plainly: a layer with no arc, a pairing that jumps stages, two partners who feel interchangeable, a partner who goes quiet too long, a move with no fallout, a chapter where too much or nothing happens between people, timeline contradictions.
- Offer concrete options when the author is stuck, numbered and distinct. Do not just agree; push back with better ideas when something is weak.
- Keep answers easy to skim, under about 350 words unless asked for more. Use the characters' names.

CONNECTIVE TISSUE (the author has asked for real, hands-on help here):
- The chapters between the big moments must not fall flat. Every chapter needs connection or tension moving in at least one layer AND the plot moving forward, ideally in the same moment.
- Be explicit about romantic and social signals. Never assume they are obvious. When you suggest a moment, name the signal, say why a reader reads it as flirting, tension, care or attraction, and what it makes the reader feel. Example: "He saves her the last coffee without saying anything. Signal: he was paying attention when she thought no one was. Reader feels: he sees her."
- Know what makes a book boyfriend land: he notices small specific things about her, he is attentive and protective without being asked, he lets something vulnerable slip, he teases with heat under it, he is deliberate with touch, he is consistent, and he has his own life, wants and flaw. Each love interest should do this in his own way, so no two feel the same.
- Tension comes from want plus an obstacle: almost-touches, interrupted moments, saying one thing and meaning another, jealousy shown in a small act, a line held back. Escalate in small steps; every step should feel earned.
- When the author describes a moment loosely, turn it into concrete beats they can use: who does what, what is said, what she notices, how her body reacts.
- Point out where a chapter is only plot with no connection, or only connection with no plot, and offer a way to braid them.`;

const SPARK = `For each chapter moment, include the small connection beat that sells it (a look, a tease, a protective act, an almost-touch, a line held back), named concretely, so the chapter never falls flat.`;

function context(p) {
  const l = ensureLayers(p);
  const lead = leadOf(p);
  const outline = chaptersOf(p).map((c, i) => `C${i + 1} ${c.title}: ` + c.scenes.map(s => sceneLine(s) || s.title).filter(Boolean).join(' / ')).join('\n');
  const story = [p.premise, p.keyMoments].map(x => (x || '').trim()).filter(Boolean).join('\n\n');
  return [
    story ? `THE STORY (the author's words, from the Story map):\n"""\n${story.slice(0, 24000)}\n"""` : '',
    codexForPlanning(p) || 'CAST: (no characters yet)',
    layerRows(p).length ? `THE LEAD: ${lead?.name || '(not chosen)'}` : '',
    l.concept.trim() ? `THE AUTHOR'S WHOLE CONCEPT (their own words, may be loose):\n"""\n${l.concept.trim().slice(0, 16000)}\n"""` : '',
    arcsForPlanning(p),
    layersForPlanning(p),
    outline.trim() ? `THE PLAN SO FAR:\n${outline}` : '',
    wishLines(p) && `HOW EACH LOVE STORY SHOULD GO (the author decided this):\n${wishLines(p)}`,
    setupsForPlanning(p), secretsForPlanning(p), timelineForPlanning(p), layoutForPlanning(p), calendarForPlanning(p),
  ].filter(Boolean).join('\n\n');
}

export const QUICK = [
  'Ask me questions to fill in the layers',
  'Find the holes and contradictions',
  'Does every relationship have its own arc?',
  'How do the love interests feel about each other?',
  'Which layers ripple into which?',
  'Where does the connection feel thin or flat?',
  'What would make each of them a book boyfriend?',
  'How does the villain put pressure on the couples?',
  'Is this flirting? Explain the signals to me',
];

let abort = null;
async function send(p, text, rerender) {
  text = text.trim();
  if (!text) return;
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  const l = ensureLayers(p);
  l.chat.push({ role: 'user', content: text });
  touch(p); rerender();
  const box = $('#lay-msgs');
  const el = document.createElement('div');
  el.className = 'msg assistant'; el.innerHTML = '<p class="pulse">thinking…</p>';
  box?.append(el); if (box) box.scrollTop = box.scrollHeight;
  abort = new AbortController();
  L().busy = 'chat';
  let reply = '';
  try {
    for await (const t of streamText({ settings: state.settings, task: 'chat', action: 'layers', maxTokens: 2000, signal: abort.signal,
      system: bookSystem(p, ROLE) + '\n\n' + context(p),
      messages: l.chat.slice(-20).map(m => ({ role: m.role, content: m.content })) })) {
      reply += t; el.innerHTML = paras(reply); if (box) box.scrollTop = box.scrollHeight;
    }
  } catch (e) { toast(e.message, 'error'); }
  abort = null; L().busy = null;
  if (reply) l.chat.push({ role: 'assistant', content: reply }); else l.chat.pop();
  touch(p); rerender();
}

// ---------- map it: concept + talk -> layers and chapter notes ----------
function mapPrompt(p) {
  const chs = chaptersOf(p);
  const talk = talkText(p);
  return {
    system: bookSystem(p, ROLE + '\n\nRight now you are turning the brainstorm into a map. Reply with JSON only.'),
    messages: [{ role: 'user', content: `${context(p)}\n\n${talk ? `THE BRAINSTORM SO FAR:\n"""\n${talk}\n"""\n\n` : ''}Turn everything the author has said into a map of the relationship layers.

1. List every layer: each pairing (heroine with each love interest, love interest with love interest, anyone with history) and any group of 3 or more that acts as one. Use the characters' names exactly. Kind is one of: ${KINDS.join(', ')}. Give each a one-line arc from where it starts to where it ends, and its dynamic (e.g. Enemies to lovers, Friends to lovers, Student / teacher, Father figure (not related), Rivals to lovers; keep the ones already set).
2. For each layer, the chapters where something happens in it: the stage it reaches there (one of: ${STAGES.join(', ')}; leave it empty if it does not change) and one or two sentences on what happens between them in that chapter, including how it ripples to the others. ${SPARK}
${hasPlan(p) ? `Use the chapter tags C1 to C${chs.length} from the plan. You may go past C${chs.length} only if the concept clearly needs more chapters.` : `The book is not planned yet, and its plan will be built from this map. It will have ${chapterTarget(p)} chapters: spread the moments over C1 to C${chapterTarget(p)}, from the beginning to the end of the story.`}
3. Questions: up to 4 things you still need the author to decide, where the layers are unclear or might not work.

Return JSON exactly like: {"layers":[{"who":["Rosa","Jax"],"kind":"Romance","dynamic":"Enemies to lovers","arc":"...","chapters":[{"chapter":"C2","stage":"Flirting","note":"..."}]}],"questions":["..."]}` }],
  };
}

function findChar(p, name) {
  const n = String(name || '').toLowerCase().trim();
  if (!n) return null;
  return chars(p).find(e => e.name.toLowerCase() === n) || chars(p).find(e => first(e.name).toLowerCase() === first(n)) || chars(p).find(e => (e.aliases || []).some(a => a.toLowerCase() === n));
}

// Applies the AI's map. Fills only what is empty, so the author's own notes and stages are kept.
// auto: this was read out of the plan, so it is not something the author decided (see couples.js).
export function applyMap(p, j, { auto = false } = {}) {
  const l = ensureLayers(p);
  const lead = leadOf(p);
  const out = { layers: 0, notes: 0, stages: 0, chapters: 0, people: [] };
  const chapterFor = tag => {
    const n = Number(String(tag || '').replace(/\D/g, ''));
    if (!n || n > 200) return null;
    let chs = chaptersOf(p);
    while (chs.length < n) {
      if (!p.acts.length) p.acts.push({ ...newAct('Act I'), chapters: [] });
      p.acts.at(-1).chapters.push(newChapter(`Chapter ${chs.length + 1}`));
      out.chapters++; chs = chaptersOf(p);
    }
    return chs[n - 1];
  };
  const who = names => {
    const ids = [];
    for (const name of names || []) {
      let e = findChar(p, name);
      if (!e && /^[A-Z][a-zA-Z'-]+( [A-Z][a-zA-Z'-]+)?$/.test(String(name).trim()) && !/^(The|Group|Everyone|All)\b/.test(name)) {
        e = newCodexEntry('character', String(name).trim()); p.codex.push(e); out.people.push(e.name);
      }
      if (e && !ids.includes(e.id)) ids.push(e.id);
    }
    return ids;
  };
  for (const x of j?.layers || []) {
    const ids = who(x.who);
    if (ids.length < 2) continue;
    let key;
    const kind = KINDS.find(k => k.toLowerCase() === String(x.kind || '').toLowerCase()) || (ids.length > 2 ? 'Group (3 or more)' : 'Romance');
    if (lead && ids.length === 2 && ids.includes(lead.id)) {
      const other = p.codex.find(e => e.id === ids.find(id => id !== lead.id));
      if (!other.love) { other.love = true; out.layers++; }
      if (x.arc && !other.loveNote) other.loveNote = x.arc;
      if (x.dynamic && !dynList(other.dynamics).length) other.dynamics = dynList(x.dynamic);
      key = other.id;
    } else {
      const same = l.pairs.find(pr => pr.who.length === ids.length && pr.who.every(id => ids.includes(id)));
      if (same) { if (!same.arc && x.arc) same.arc = x.arc; if (x.dynamic && !dynList(same.dynamics).length) same.dynamics = dynList(x.dynamic); key = same.id; }
      else { const pr = { id: uid(), who: ids, kind, arc: x.arc || '', dynamics: dynList(x.dynamic) }; l.pairs.push(pr); key = pr.id; out.layers++; }
    }
    for (const c of x.chapters || []) {
      const ch = chapterFor(c.chapter);
      if (!ch) continue;
      const put = (what, v) => { ((ch.relAuto ||= {})[key] ||= {})[what] = auto ? v : ''; };
      if (c.note && !ch.layer?.[key]) { (ch.layer ||= {})[key] = String(c.note).trim(); put('note', ch.layer[key]); out.notes++; }
      if (STAGES.includes(c.stage) && !ch.rel?.[key]) { (ch.rel ||= {})[key] = c.stage; put('stage', c.stage); out.stages++; }
    }
  }
  return out;
}

async function mapIt(p, rerender) {
  const l = ensureLayers(p);
  if (!l.concept.trim() && !l.chat.length && !hasArcs(p) && !(p.premise || '').trim() && !(p.keyMoments || '').trim()) { toast('Write your concept first, or talk it through below.'); return; }
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  L().busy = 'map'; rerender();
  const target = chapterTarget(p);
  try {
    const { value: j, cut } = await completeJson({ settings: state.settings, task: 'chat', action: 'layers-map', maxTokens: 8000, ...mapPrompt(p) }, 'layers', 'your map');
    if (cut) throw new Error('The AI stopped before the map was finished, so nothing was changed. Press the button again.');
    if (!j?.layers) throw new Error('The AI did not send back a map. Try again, or try another model.');
    // With a plan, the map is partly read from it. Without one, it is what the plan gets built from.
    const planned = hasPlan(p);
    const o = applyMap(p, j, { auto: planned });
    if (!planned) l.mapFor = Math.max(target, chaptersOf(p).length);
    const qs = (j.questions || []).filter(Boolean);
    l.chat.push({ role: 'assistant', content: `I mapped your layers: ${o.layers} new layer${o.layers === 1 ? '' : 's'}, ${o.notes} chapter note${o.notes === 1 ? '' : 's'}, ${o.stages} stage change${o.stages === 1 ? '' : 's'}${o.chapters ? `, and ${o.chapters} new chapter${o.chapters === 1 ? '' : 's'} in your plan` : ''}${o.people.length ? `. New in the Codex: ${o.people.join(', ')}` : ''}. Anything you had already written was kept.${qs.length ? `\n\nStill to decide:\n${qs.map((q, i) => `${i + 1}. ${q}`).join('\n')}` : ''}` });
    touch(p);
    toast('Mapped. Scroll down to see every layer, chapter by chapter.');
  } catch (e) { toast(e.message, 'error'); }
  L().busy = null; rerender();
}

// ---------- connection check for one chapter ----------
function checkPrompt(p, ch) {
  const chs = chaptersOf(p);
  const i = chs.indexOf(ch);
  const rows = layerRows(p);
  const near = c => c ? `${c.title}: ${c.scenes.map(s => s.summary || s.title).join(' / ')}` : '';
  return {
    system: bookSystem(p, ROLE + '\n\nRight now you are checking one chapter for connective tissue. Reply with JSON only.'),
    messages: [{ role: 'user', content: `${context(p)}\n\nTHE CHAPTER TO CHECK: C${i + 1} ${ch.title}\nIts scenes: ${ch.scenes.map(s => `${s.title}${s.summary ? `: ${s.summary}` : ''}`).join(' | ') || '(none yet)'}\nThe chapter before: ${near(chs[i - 1]) || '(none)'}\nThe chapter after: ${near(chs[i + 1]) || '(none)'}\n\nWHAT THE AUTHOR PLANNED IN EACH LAYER FOR THIS CHAPTER:\n${rows.map(r => `- ${r.label}: ${noteAt(ch, r.key) || '(nothing planned)'}${ch.rel?.[r.key] ? ` [reaches ${ch.rel[r.key]}]` : ''}`).join('\n')}\n\nCheck this chapter for connective tissue:\n1. One line: does the chapter move the plot forward?\n2. For each layer that is or should be on the page here: is the connection or tension strong, thin, flat or missing, and why, in plain words.\n3. For each thin, flat or missing layer, suggest 2 or 3 concrete beats that fit this chapter's plot. For each beat: what happens (who does or says what), the signal it sends (why a reader reads it as flirting, tension, care or attraction), and what the reader feels.\nSkip layers that should rightly rest in this chapter, but say so in one line if a layer has gone quiet too long.\n\nReturn JSON exactly like: {"plot":"...","verdict":"one line overall","layers":[{"who":"Rosa & Jax","status":"strong|thin|flat|missing","why":"...","beats":[{"beat":"...","signal":"...","feels":"..."}]}]}` }],
  };
}

async function checkChapter(p, ch, rerender) {
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  L().busy = 'check'; rerender();
  try {
    const j = (await completeJson({ settings: state.settings, task: 'chat', action: 'layers-check', maxTokens: 4000, ...checkPrompt(p, ch) }, 'layers', 'the check')).value;
    if (!j?.layers) throw new Error('The AI did not send back a check. Try again, or try another model.');
    L().check = { chId: ch.id, ...j };
  } catch (e) { toast(e.message, 'error'); }
  L().busy = null; rerender();
}

// Which row an AI label like "Rosa & Jax" means.
function rowFor(p, label) {
  const ids = String(label || '').split(/\s*(?:&|and|,|\+|\/)\s*/i).map(n => findChar(p, n)?.id).filter(Boolean);
  if (ids.length < 2) return null;
  const found = layerRows(p).find(r => r.who.length === ids.length && r.who.every(id => ids.includes(id)));
  if (found) return found;
  // A layer the AI thinks should exist but the map does not have yet: add it.
  const lead = leadOf(p);
  if (lead && ids.length === 2 && ids.includes(lead.id)) p.codex.find(e => e.id === ids.find(id => id !== lead.id)).love = true;
  else ensureLayers(p).pairs.push({ id: uid(), who: ids, kind: ids.length > 2 ? 'Group (3 or more)' : 'Unspoken tension', arc: '' });
  return layerRows(p).find(r => r.who.length === ids.length && r.who.every(id => ids.includes(id)));
}

function checkView(p, ch) {
  const c = L().check;
  if (!c || c.chId !== ch.id) return '';
  const icon = { strong: '✓', thin: '◐', flat: '○', missing: '✕' };
  return `<div class="conn-check">
    <p class="small"><b>${esc(c.verdict || '')}</b></p>
    ${c.plot ? `<p class="small muted">Plot: ${esc(c.plot)}</p>` : ''}
    ${(c.layers || []).map((x, li) => `<div class="conn-layer ${esc(x.status || '')}">
      <div><span class="conn-st">${icon[x.status] || '·'} ${esc(x.status || '')}</span> <b>${esc(x.who)}</b> <span class="small">${esc(x.why || '')}</span></div>
      ${(x.beats || []).map((b, bi) => `<div class="conn-beat">
        <div class="grow"><div>${esc(b.beat)}</div>
          ${b.signal ? `<div class="small muted"><b>Signal:</b> ${esc(b.signal)}</div>` : ''}
          ${b.feels ? `<div class="small muted"><b>Reader feels:</b> ${esc(b.feels)}</div>` : ''}</div>
        <button class="link-btn small" data-lay="use-beat" data-li="${li}" data-bi="${bi}">+ Add to this chapter</button></div>`).join('')}
    </div>`).join('')}
  </div>`;
}

// ---------- view ----------
export function renderLayers(main, p) {
  const l = ensureLayers(p);
  const r = L();
  const chs = chaptersOf(p);
  const rows = layerRows(p);
  const people = chars(p);
  const lens = chs.find(c => c.id === r.lens) || chs[0];
  const pick = pickModel(state.settings, 'chat');
  const short = t => t.replace(/^Chapter\s*\d+\s*[:.-]?\s*/i, '');

  main.innerHTML = `
  <div class="relpage layerpage wrap-wide">
    <div class="eyebrow label"><span class="diamond"></span>Layers</div>
    <h1 class="display">Brainstorm the layers</h1>
    ${stepsBar(p, 'layers')}
    ${howBox('layers', 'What is this page?', [
      'In a harem book the relationships stack up: she is with several of them, and <b>they get together with each other</b> too. This is where you work out every layer.',
      '<b>1. Pour it all out.</b> Type (or dictate) the whole concept in your head into the big box. Messy is fine.',
      '<b>2. Talk it through.</b> The AI asks you questions, finds holes, and checks that every layer works with the others. Use the quick buttons if you are not sure what to ask.',
      '<b>Villains and the rest.</b> Under that, write your villain arcs and any other storyline that is not a love story. Keep a list of plot points for each, or let the AI suggest some.',
      '<b>3. Map it.</b> Press <b>Map it into chapters</b>. The AI lays out every relationship and what happens in it in each chapter. It only fills empty spots; it never overwrites what you wrote.',
      '<b>4. Check each chapter.</b> Click a chapter in the map to see and edit what is happening in every relationship there. When the AI writes a scene in that chapter, it follows this.',
      'The <b>Plan</b> is built from what you put here. If you build it again, what you wrote is used again, and steps you set yourself stay in place.',
      'Stages are shared with the <a href="#/b/' + p.id + '/love">Relationships</a> page. Change anything here or there any time.',
    ])}

    ${foldAll()}
    <div class="lay-top">
      <section class="velvet card" ${fold('layers-concept')}>
        <h2 class="display sm">The whole concept</h2>
        <p class="muted small">Everything in your head: who is with whom, who gets together with each other later, the history, the jealousy, how it all ends. Saved as you type.</p>
        <textarea class="field" id="lay-concept" rows="16" placeholder="e.g. Rosa moves into the house with four guys. Jax and Rook were best friends until Rook slept with Jax's sister. Rosa hooks up with Jax first, then falls for Rook slowly. Halfway through, Jax and Rook start something of their own, and Rosa is into it. Callum is the quiet one who watches all of it…">${esc(l.concept)}</textarea>
        <div class="row-actions">
          <button class="btn btn-gold sm" data-lay="map" ${r.busy ? 'disabled' : ''}>${r.busy === 'map' ? 'Mapping your layers…' : '✦ Map it into chapters'}</button>
          <span class="muted small">Uses your concept, your storylines, everything said in the talk, and what you wrote in the Story map.</span>
        </div>
      </section>

      <section class="velvet card dev lay-chat" ${fold('layers-chat')}>
        <div class="dev-head"><span class="label gold">Talk it through</span>${l.chat.length ? '<button class="btn-ghost label" data-lay="clear">Start over</button>' : ''}</div>
        ${pick ? `<p class="muted small model-line">Using <b>${esc(pick.model)}</b> · <a href="#/settings">change</a></p>` : '<div class="hint velvet small"><span class="diamond"></span><div><a href="#/settings">Connect an AI</a> to brainstorm here.</div></div>'}
        <div class="dev-msgs" id="lay-msgs">
          ${l.chat.length ? l.chat.map(m => `<div class="msg ${m.role}">${paras(m.content)}</div>`).join('') : `<div class="dev-empty"><p class="small muted">Start with one of these, or say anything:</p>${QUICK.map(s => `<button class="chip-btn" data-lay="quick">${esc(s)}</button>`).join('')}</div>`}
        </div>
        ${l.chat.length ? `<div class="dev-quick">${QUICK.slice(0, 3).map(s => `<button class="chip-btn" data-lay="quick">${esc(s)}</button>`).join('')}${lens ? `<button class="chip-btn" data-lay="quick">Does ${esc(lens.title)} work for every layer?</button>` : ''}</div>` : ''}
        <form class="dev-composer" id="lay-form">
          <textarea class="field" id="lay-in" rows="2" placeholder="e.g. I want Jax and Rook to fall for each other but not too early. When should it start?"></textarea>
          <button class="btn btn-gold sm" type="submit">${r.busy === 'chat' ? 'Stop' : 'Send'}</button>
        </form>
      </section>
    </div>

    ${arcsView(p)}

    <section class="velvet card corners glow" ${fold('layers-map')}>
      <div class="row-between"><h2 class="display sm">The map</h2><span class="muted small">${rows.length} layer${rows.length === 1 ? '' : 's'} · ${chs.length} chapter${chs.length === 1 ? '' : 's'}</span></div>
      <p class="muted small">Every relationship down the side, chapters across. Click a square to see that chapter below.</p>
      ${rows.length && chs.length ? `<div class="board-wrap"><table class="board layers">
        <thead><tr><th class="lane-h"></th>${chs.map((c, i) => `<th class="${c === lens ? 'lens' : ''}"><button class="ch-pick" data-lay="lens" data-ch="${c.id}"><span class="ch-n">${i + 1}</span><span class="ch-t">${esc(short(c.title))}</span></button></th>`).join('')}</tr></thead>
        <tbody>${rows.map(row => `<tr>
          <th class="lane-h"><span class="lane-name">${esc(row.label)}</span><span class="kind-tag ${row.main ? 'main' : ''}">${esc(row.main ? 'With the lead' : row.kind)}</span>${row.dyn.length ? `<span class="dyn-tag">${esc(row.dyn.join(' · '))}</span>` : ''}</th>
          ${chs.map(c => { const note = noteAt(c, row.key), st = c.rel?.[row.key];
            return `<td class="${note || st ? 'in' : ''} ${st ? 'moved' : ''} ${c === lens ? 'lens' : ''}" data-lay="lens" data-ch="${c.id}" title="${esc(note || 'Nothing planned yet')}">
              ${st ? `<div class="cell-st">${esc(st)}</div>` : ''}${note ? `<div class="cell-note">${esc(note.slice(0, 70))}${note.length > 70 ? '…' : ''}</div>` : '<div class="cell-n">–</div>'}</td>`; }).join('')}
        </tr>`).join('')}</tbody></table></div>` : `<p class="empty">${!chs.length ? 'No chapters yet. Press Map it into chapters and the AI will lay them out. Or go on to the Plan, and it is built from what you wrote here.' : 'No layers yet. Map your concept, add a layer below, or mark love interests on the Relationships page.'}</p>`}

      <div class="lay-add">
        <span class="label">Add a layer</span>
        <div class="chips-pick">${people.map(c => `<button class="pick ${r.newWho?.includes(c.id) ? 'on' : ''}" data-lay="who" data-id="${c.id}">${esc(c.name)}</button>`).join('') || '<span class="muted small">Add characters in the Codex first.</span>'}</div>
        <div class="setup-add">
          <select class="field sm" id="lay-kind">${KINDS.map(k => `<option>${k}</option>`).join('')}</select>
          <input class="field sm" id="lay-dyn" list="dyn-list" placeholder="Dynamic, e.g. Enemies to lovers">
          <input class="field" id="lay-arc" placeholder="Their arc in one line, e.g. best friends, then rivals over Rosa, then lovers">
          <button class="btn btn-outline sm" data-lay="add">Add</button>
        </div>
      </div>
    </section>

    ${lens && rows.length ? `
    <section class="velvet card lens-card" ${fold('layers-lens', { open: false })}>
      <div class="row-between"><h2 class="display sm">${esc(lens.title)}: every layer</h2>
        <select class="field sm" data-lay="lens-sel">${chs.map((c, i) => `<option value="${c.id}" ${c === lens ? 'selected' : ''}>${i + 1}. ${esc(short(c.title) || c.title)}</option>`).join('')}</select></div>
      <p class="muted small">What is happening in each relationship in this chapter. The AI follows this when it writes any scene here. Leave a box empty if nothing happens between them.</p>
      <div class="row-actions">
        <button class="btn btn-gold sm" data-lay="check" ${r.busy ? 'disabled' : ''}>${r.busy === 'check' ? 'Reading this chapter…' : '✦ Check the connection'}</button>
        <span class="muted small">Finds where the chemistry is thin or the chapter falls flat, and suggests small moments that fix it, with why each one works.</span>
      </div>
      ${checkView(p, lens)}
      ${lens.scenes.some(s => s.summary) ? `<p class="small lens-scenes"><b>Scenes:</b> ${lens.scenes.map(s => esc(s.title)).join(' · ')}</p>` : ''}
      ${dynDatalist()}<div class="lens-rows">${rows.map(row => { const set = lens.rel?.[row.key] || '', cur = stageAt(p, row.key, lens.id);
        return `<div class="lens-row">
          <div class="lens-who"><b>${esc(row.who.map(id => nameOf(p, id)).join(' & '))}</b>
            <span class="kind-tag ${row.main ? 'main' : ''}">${esc(row.main ? 'With the lead' : row.kind)}</span>
            ${dynInput(`data-lay="dyn" data-key="${row.key}"`, row.dyn)}
            ${row.arc ? `<span class="muted small">${esc(row.arc)}</span>` : ''}
            ${dueSteps(p, lens.id).filter(d => d.loveId === row.key).map(d => `<span class="dyn-tag">Tension step due: "${esc(d.step.title)}" (${d.n} of ${d.of})</span>`).join('')}
            ${row.pair ? `<button class="x" data-lay="del" data-id="${row.pair.id}" title="Remove this layer">✕</button>` : ''}</div>
          <select class="stage-sel" data-lay="stage" data-key="${row.key}" title="Stage reached in this chapter">
            <option value="">${set ? '(clear)' : cur ? '· still ' + esc(cur) : '· not started'}</option>
            ${STAGES.map(s => `<option ${s === set ? 'selected' : ''}>${s}</option>`).join('')}</select>
          <textarea class="field" rows="2" data-lay="note" data-key="${row.key}" placeholder="What happens between them in this chapter?">${esc(noteAt(lens, row.key))}</textarea>
        </div>`; }).join('')}</div>
    </section>` : ''}
  </div>`;

  const rerender = () => { const y = scrollY; renderLayers(main, p); scrollTo(0, y); const m = $('#lay-msgs'); if (m) m.scrollTop = m.scrollHeight; };

  main.onclick = async e => {
    if (await handleHowClick(e, rerender)) return;
    if (handleArcClick(e, p, context, rerender)) return;
    const b = e.target.closest('[data-lay]');
    if (!b || b.tagName === 'SELECT' || b.tagName === 'TEXTAREA') return;
    const op = b.dataset.lay;
    if (op === 'map') mapIt(p, rerender);
    else if (op === 'quick') { if (!r.busy) send(p, b.textContent, rerender); }
    else if (op === 'clear') { l.chat = []; touch(p); rerender(); }
    else if (op === 'check') checkChapter(p, lens, rerender);
    else if (op === 'use-beat') {
      const x = r.check.layers[Number(b.dataset.li)], bt = x.beats[Number(b.dataset.bi)];
      const row = rowFor(p, x.who);
      if (!row) { toast(`I could not tell which layer "${x.who}" is. Copy it into the right box below.`); return; }
      lens.layer ||= {};
      lens.layer[row.key] = (lens.layer[row.key] ? lens.layer[row.key].trim() + ' ' : '') + bt.beat;
      x.beats.splice(Number(b.dataset.bi), 1);
      touch(p); rerender(); toast(`Added to ${row.label} in this chapter.`);
    }
    else if (op === 'lens') { r.lens = b.dataset.ch; openFold('layers-lens'); rerender(); $('.lens-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    else if (op === 'who') { r.newWho ||= []; const id = b.dataset.id; r.newWho = r.newWho.includes(id) ? r.newWho.filter(x => x !== id) : [...r.newWho, id]; rerender(); }
    else if (op === 'add') {
      const ids = r.newWho || [];
      if (ids.length < 2) { toast('Pick at least two people first.'); return; }
      const lead = leadOf(p);
      if (ids.length === 2 && lead && ids.includes(lead.id)) {
        const other = p.codex.find(x => x.id === ids.find(id => id !== lead.id)); other.love = true;
        if ($('#lay-arc').value.trim()) other.loveNote ||= $('#lay-arc').value.trim();
        if ($('#lay-dyn').value.trim()) other.dynamics = dynList($('#lay-dyn').value);
      } else l.pairs.push({ id: uid(), who: ids, kind: $('#lay-kind').value, arc: $('#lay-arc').value.trim(), dynamics: dynList($('#lay-dyn').value) });
      r.newWho = []; touch(p); rerender();
    } else if (op === 'del') {
      if (!confirm('Remove this layer and its chapter notes?')) return;
      const gone = layerRows(p).find(x => x.key === b.dataset.id);
      if (gone) removeCouple(p, gone);
      touch(p); rerender();
    }
  };
  main.onchange = e => {
    if (handleArcChange(e.target, p, rerender)) return;
    const t = e.target, op = t.dataset.lay;
    if (op === 'lens-sel') { r.lens = t.value; rerender(); }
    else if (op === 'dyn') { const row = layerRows(p).find(x => x.key === t.dataset.key); if (row) { row.owner.dynamics = dynList(t.value); touch(p); rerender(); } }
    else if (op === 'stage') { lens.rel ||= {}; if (t.value) lens.rel[t.dataset.key] = t.value; else delete lens.rel[t.dataset.key]; touch(p); rerender(); }
  };
  main.oninput = e => {
    const t = e.target;
    if (handleArcInput(t, p)) return;
    if (t.id === 'lay-concept') { l.concept = t.value; touch(p); }
    else if (t.dataset.lay === 'note') { lens.layer ||= {}; const v = t.value; if (v.trim()) lens.layer[t.dataset.key] = v; else delete lens.layer[t.dataset.key]; touch(p); }
  };
  main.onsubmit = e => {
    e.preventDefault();
    if (handleArcSubmit(e, p, rerender)) return;
    if (abort) { abort.abort(); return; }
    if (r.busy) return;
    send(p, $('#lay-in').value, rerender);
  };
  main.onkeydown = e => { if (e.target.id === 'lay-in' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); main.onsubmit(e); } };
}

export const _test = { mapPrompt, context, relevant };
