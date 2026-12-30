// Villain arcs and other storylines: everything in the book that is not a love story.
// The author writes each one in their own words on the Layers page, says who is in it, and keeps a short list
// of plot points (typed, or picked from the AI's ideas). The plan is built from them, the timeline reads them,
// and a scene with those people in it gets the arc, so the villain stays the same villain.
//   p.layers.arcs = [{ id, title, kind, who: [character ids], text, points: [{ id, text }] }]
// People stay Codex characters: a villain's description and redemption live there, not here.
import { state, $, esc, touch, toast } from './app.js';
import { uid, newCodexEntry } from './store.js';
import { completeJson, pickModel } from './ai.js';
import { bookSystem } from './prompts.js';
import { ensureLayers } from './couples.js';
import { fold, openFold } from './fold.js';
import { fitButton, handleFitClick } from './woven.js';

export const KINDS = ['Villain', 'Outside threat', 'Mystery or secret', 'Family', 'Rival', 'Work, school or sport', 'Something else'];
const A = () => (state.ui.arcs ||= { ideas: {} });
const chars = p => p.codex.filter(e => e.type === 'character');
const people = (p, a) => a.who.map(id => p.codex.find(e => e.id === id)).filter(Boolean);
const filled = a => !!(a.text.trim() || a.points.some(x => x.text.trim()));

export function arcsOf(p) {
  const l = ensureLayers(p);
  l.arcs ||= [];
  return l.arcs;
}
export const hasArcs = p => arcsOf(p).some(filled);
/** The author's own words only, for reading events out of them. */
export const arcsText = p => arcsOf(p).filter(filled).map(a => [a.title.trim() || a.kind, a.text.trim(), ...a.points.map(x => x.text.trim())].filter(Boolean).join('\n')).join('\n\n');

// ---------- what the AI sees ----------
const nameLine = (p, a) => {
  const who = people(p, a).map(e => e.name).join(', ');
  return `${a.title.trim() || a.kind} (${a.kind.toLowerCase()}${who ? `; who: ${who}` : ''})`;
};
const pointList = a => a.points.filter(x => x.text.trim()).map((x, i) => `    ${i + 1}. ${x.text.trim()}`).join('\n');

// For planning and the brainstorm: every arc in full.
export function arcsForPlanning(p) {
  const list = arcsOf(p).filter(filled);
  if (!list.length) return '';
  return `VILLAIN ARCS AND OTHER STORYLINES (the author's words; they may be loose):\n${list.map(a => {
    const pts = pointList(a);
    return `- ${nameLine(p, a)}${a.text.trim() ? `:\n    """${a.text.trim()}"""` : ''}${pts ? `\n    Plot points that must happen, in this order:\n${pts}` : ''}`;
  }).join('\n')}\nThese give the book its outside plot. Each one builds in steps, and each step puts pressure on the relationships: it pushes people together, pulls them apart or forces a secret out. Give the villain moves of their own, not only reactions.`;
}

// For one scene: only the arcs whose own people are in it. The main characters and love interests are in nearly
// every scene, so they bring an arc along only when nobody else is in it. Otherwise the villain would hang over every kiss.
const carriers = (p, a) => {
  const own = people(p, a).filter(e => !e.love && e.role !== 'pov' && e.role !== 'main');
  return own.length ? own : people(p, a);
};
// Storylines with nobody picked for them, which no scene can bring along. Drafting gets these with the planning notes.
export const looseArcs = p => arcsOf(p).filter(a => filled(a) && !people(p, a).length)
  .map(a => `- ${nameLine(p, a)}: ${[a.text.trim(), pointList(a) && `its steps across the whole book:\n${pointList(a)}`].filter(Boolean).join('\n    ')}`).join('\n');

export function arcsBlock(p, focus) {
  const cast = new Set((focus?.cast || []).map(e => e.id));
  const list = arcsOf(p).filter(a => filled(a) && carriers(p, a).some(e => cast.has(e.id)));
  if (!list.length) return '';
  return `STORYLINES THESE PEOPLE ARE IN (background for you: keep motives and behaviour true to it, but do not reveal, explain or jump ahead to anything this scene's beats and the story so far have not reached):\n${list.map(a => {
    const pts = pointList(a);
    return `- ${nameLine(p, a)}${a.text.trim() ? `: ${a.text.trim().slice(0, 4000)}` : ''}${pts ? `\n    Its steps across the whole book:\n${pts.slice(0, 3000)}` : ''}`;
  }).join('\n')}`;
}

// Storylines whose people are not in this scene, in a line each, so nothing written here contradicts them.
export function arcsElsewhere(p, focus) {
  const cast = new Set(focus.cast.map(e => e.id));
  return arcsOf(p).filter(a => filled(a) && people(p, a).length && !carriers(p, a).some(e => cast.has(e.id)))
    .map(a => `- ${nameLine(p, a)}: ${[a.text.trim(), ...a.points.map(x => x.text.trim())].filter(Boolean).join(' / ').slice(0, 400)}`);
}

// ---------- plot points from the AI ----------
function ideasPrompt(p, a, context) {
  return {
    system: bookSystem(p, 'You are a story architect helping a novelist turn a loose storyline into plot points. You follow the author\'s idea and never replace it. Reply with JSON only.'),
    messages: [{ role: 'user', content: `${context}\n\nTHE STORYLINE TO WORK ON: ${nameLine(p, a)}\n"""\n${a.text.trim() || '(nothing written yet: build it from the people and the story)'}\n"""\n${pointList(a) ? `\nPLOT POINTS THE AUTHOR ALREADY HAS (do not repeat them; fill in what is missing around them):\n${pointList(a)}\n` : ''}
Suggest 5 to 8 plot points for this storyline, in story order, from the first small sign of it to how it ends. Each is one or two plain sentences: who does what, and what it changes. Together they must escalate, come from a motive that makes sense, and cause trouble in the relationships.${a.kind === 'Villain' ? ' Give the villain a plan and moves of their own, and respect whether the author wants them redeemed.' : ''} Fit them to the plan if there is one, and contradict nothing the author wrote. For each, "why" says in a few words what it does for the love stories or the plot.

Return JSON exactly like: {"points":[{"text":"...","why":"..."}]}` }],
  };
}

async function suggest(p, a, context, rerender) {
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  const s = A();
  if (s.busy) return;
  // The author may have moved to another page by the time the AI answers. The ideas are kept either way.
  const redraw = () => { if ($('#arcs')) rerender(); };
  s.busy = a.id; redraw();
  try {
    const { value } = await completeJson({ settings: state.settings, task: 'chat', action: 'arcs', maxTokens: 4000, ...ideasPrompt(p, a, context) }, 'points', 'plot points');
    const got = (Array.isArray(value.points) ? value.points : []).map(x => (typeof x === 'string' ? { text: x } : x)).filter(x => x?.text).map(x => ({ text: String(x.text).trim(), why: String(x.why || '').trim() }));
    if (got.length) s.ideas[a.id] = got; else toast('The AI had no ideas this time. Write a little more about the arc, then try again.');
  } catch (e) { toast(e.message, 'error'); }
  s.busy = null; redraw();
}

// ---------- view ----------
const redeemRow = e => `<div class="arc-redeem small"><span>Is ${esc(e.name)} redeemed in the end?</span><span class="seg sm">${[['yes', 'Yes'], ['no', 'No, stays a villain'], ['', 'Not sure yet']].map(([v, l]) => `<button class="${(e.redemption || '') === v ? 'on' : ''}" data-arc="redeem" data-who="${e.id}" data-v="${v}">${l}</button>`).join('')}</span></div>`;

function arcCard(p, a) {
  const s = A();
  const ideas = s.ideas[a.id] || [];
  const at = `data-id="${a.id}"`;
  return `
    <div class="arc" ${fold('arc-' + a.id)}>
      <div class="arc-head"><span class="label gold">${esc(a.kind)}</span><input class="field" data-arc-in="title" ${at} value="${esc(a.title)}" placeholder="Name it, e.g. Victor wants his money back" aria-label="Name of this storyline"><button class="x" data-arc="del" ${at} title="Remove this storyline" aria-label="Remove this storyline">✕</button></div>
      <div class="arc-grid">
        <div>
          <label class="lbl" for="arc-t-${a.id}">What happens</label>
          <textarea class="field" id="arc-t-${a.id}" rows="9" data-arc-in="text" ${at} placeholder="${a.kind === 'Villain' ? 'Write it however it comes out. What do they want, and why? What do they do to get it? Who do they hurt? How does it end?' : 'Write it however it comes out. How does it start, what goes wrong, who gets pulled in, how does it end?'}">${esc(a.text)}</textarea>
          <div class="arc-meta"><label class="small">Kind <select class="field sm" data-arc-kind ${at}>${KINDS.map(k => `<option ${k === a.kind ? 'selected' : ''}>${k}</option>`).join('')}</select></label></div>
          <span class="lbl">Who is in it</span>
          <div class="chips-pick">${chars(p).map(c => `<button class="pick ${a.who.includes(c.id) ? 'on' : ''}" data-arc="who" ${at} data-who="${c.id}">${esc(c.name)}</button>`).join('')}</div>
          <form class="setup-add" data-arc-form="person" ${at}><input class="field sm" name="v" maxlength="80" placeholder="Someone new, e.g. Victor" aria-label="Add someone new"><button class="btn btn-outline sm">Add</button></form>
          ${people(p, a).filter(e => e.role === 'villain').map(redeemRow).join('')}
          ${people(p, a).length ? `<p class="muted small">Describe them in the Codex: ${people(p, a).map(e => `<a href="#/b/${p.id}/codex/${e.id}">${esc(e.name)}</a>`).join(', ')}</p>` : ''}
        </div>
        <div>
          <span class="lbl">Plot points</span>
          <p class="muted small">The moments that must happen, in order. The plan puts each one in the book.</p>
          <ol class="arc-points">${a.points.map((x, i) => `<li><textarea class="field" rows="2" data-arc-in="point" ${at} data-pt="${x.id}" aria-label="Plot point ${i + 1}">${esc(x.text)}</textarea>
            <span class="arc-move"><button data-arc="up" ${at} data-pt="${x.id}" ${i ? '' : 'disabled'} title="Earlier" aria-label="Move earlier">↑</button><button data-arc="down" ${at} data-pt="${x.id}" ${i < a.points.length - 1 ? '' : 'disabled'} title="Later" aria-label="Move later">↓</button><button class="x" data-arc="del-point" ${at} data-pt="${x.id}" title="Remove" aria-label="Remove this plot point">✕</button></span></li>`).join('')}</ol>
          <form class="setup-add" data-arc-form="point" ${at}><input class="field sm" name="v" placeholder="Add a plot point, e.g. Victor buys the house next door" aria-label="Add a plot point"><button class="btn btn-outline sm">Add</button></form>
          <div class="row-actions"><button class="btn btn-gold sm" data-arc="suggest" ${at} ${s.busy ? 'disabled' : ''}>${s.busy === a.id ? 'Thinking of plot points…' : 'Suggest plot points'}</button>${filled(a) ? fitButton(p, `arc:${a.id}`) : ''}</div>
          ${ideas.length ? `<div class="arc-ideas"><div class="row-between"><span class="lbl">Ideas. Add the ones you like</span><span><button class="link-btn small" data-arc="use-all" ${at}>Add all</button> <button class="link-btn small" data-arc="no-ideas" ${at}>Dismiss</button></span></div>
            ${ideas.map((x, i) => `<div class="conn-beat"><div class="grow"><div>${esc(x.text)}</div>${x.why ? `<div class="small muted">${esc(x.why)}</div>` : ''}</div><button class="link-btn small" data-arc="use" ${at} data-i="${i}">+ Add</button></div>`).join('')}</div>` : ''}
        </div>
      </div>
    </div>`;
}

export function arcsView(p) {
  const arcs = arcsOf(p);
  const lone = chars(p).filter(e => e.role === 'villain' && !arcs.some(a => a.who.includes(e.id)));
  return `
    <section class="velvet card arcs" id="arcs" ${fold('layers-arcs')}>
      <h2 class="display sm">Villain arcs and other storylines</h2>
      <p class="muted small">Everything that is not a love story: the villain, a threat, a secret, family trouble. Write each one in your own words. When you build your plan, its plot points come from here. Finished one, or thought of more, after your plan was built? Press <b>Fit this into my plan</b> and you see which chapters it belongs in. Saved as you type.</p>
      ${arcs.map(a => arcCard(p, a)).join('')}
      <div class="row-actions">
        ${lone.map(e => `<button class="btn btn-outline sm" data-arc="new" data-who="${e.id}">+ ${esc(e.name)}'s arc</button>`).join('')}
        <button class="btn btn-outline sm" data-arc="new" data-kind="Villain">+ Villain arc</button>
        <button class="btn btn-outline sm" data-arc="new" data-kind="Something else">+ Other storyline</button>
      </div>
    </section>`;
}

// ---------- events (called by the Layers page; true when it was ours) ----------
const arcOf = (p, el) => arcsOf(p).find(a => a.id === el.dataset.id);
const addPoint = (a, text) => a.points.push({ id: uid(), text });

export function handleArcClick(e, p, context, rerender) {
  if (handleFitClick(e, p)) return true;
  const b = e.target.closest('[data-arc]');
  if (!b) return false;
  const op = b.dataset.arc, a = arcOf(p, b), s = A();
  if (op === 'new') {
    const e = p.codex.find(x => x.id === b.dataset.who);
    const fresh = { id: uid(), title: e ? `${e.name}'s arc` : '', kind: e ? 'Villain' : b.dataset.kind, who: e ? [e.id] : [], text: '', points: [] };
    arcsOf(p).push(fresh);
    touch(p); openFold('layers-arcs'); rerender();
    $(e ? `#arc-t-${fresh.id}` : `[data-arc-in="title"][data-id="${fresh.id}"]`)?.focus();
    return true;
  }
  if (op === 'redeem') { p.codex.find(x => x.id === b.dataset.who).redemption = b.dataset.v; touch(p); rerender(); return true; }
  if (!a) return true;
  if (op === 'suggest') { suggest(p, a, context(p), rerender); return true; }
  const i = a.points.findIndex(x => x.id === b.dataset.pt);
  if (op === 'del') {
    if (filled(a) && !confirm(`Remove "${a.title.trim() || a.kind}" and its plot points? The people in it stay in your Codex.`)) return true;
    p.layers.arcs = arcsOf(p).filter(x => x !== a); delete s.ideas[a.id];
  }
  else if (op === 'who') a.who = a.who.includes(b.dataset.who) ? a.who.filter(x => x !== b.dataset.who) : [...a.who, b.dataset.who];
  else if (op === 'del-point') a.points.splice(i, 1);
  else if (op === 'up' || op === 'down') a.points.splice(i + (op === 'up' ? -1 : 1), 0, a.points.splice(i, 1)[0]);
  else if (op === 'use') { addPoint(a, s.ideas[a.id][b.dataset.i].text); s.ideas[a.id].splice(b.dataset.i, 1); }
  else if (op === 'use-all') { s.ideas[a.id].forEach(x => addPoint(a, x.text)); s.ideas[a.id] = []; }
  else if (op === 'no-ideas') s.ideas[a.id] = [];
  touch(p); rerender();
  return true;
}

export function handleArcInput(t, p) {
  const f = t.dataset.arcIn, a = f && arcOf(p, t);
  if (!a) return false;
  if (f === 'point') a.points.find(x => x.id === t.dataset.pt).text = t.value; else a[f] = t.value;
  touch(p);
  return true;
}

export function handleArcChange(t, p, rerender) {
  if (t.dataset.arcKind === undefined) return false;
  arcOf(p, t).kind = t.value;
  touch(p); rerender();
  return true;
}

export function handleArcSubmit(e, p, rerender) {
  const form = e.target.closest('[data-arc-form]');
  if (!form) return false;
  const a = arcOf(p, form), v = form.elements.v.value.trim(), what = form.dataset.arcForm;
  if (!a || !v) return true;
  if (what === 'point') addPoint(a, v);
  else {
    // Someone already in the Codex is picked, not made twice.
    let who = chars(p).find(c => [c.name, ...(c.aliases || [])].some(n => n.toLowerCase() === v.toLowerCase()));
    if (!who) {
      who = newCodexEntry('character', v);
      who.role = a.kind === 'Villain' ? 'villain' : 'side';
      p.codex.push(who);
      toast(`${v} is now in your Codex as a ${a.kind === 'Villain' ? 'villain' : 'side character'}.`);
    }
    if (!a.who.includes(who.id)) a.who.push(who.id);
  }
  touch(p); rerender();
  $(`[data-arc-form="${what}"][data-id="${a.id}"] input`)?.focus();
  return true;
}
