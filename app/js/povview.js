// "Who tells the story?" on the Plan and on Relationships: pick the POV characters, see how many scenes each one tells,
// and put right the planned scenes that are told by somebody else. Also mends such scenes in what the AI plans.
import { state, $, esc, touch, toast } from './app.js';
import { allScenes } from './store.js';
import { completeJson, pickModel } from './ai.js';
import { bookSystem, wholeBook } from './prompts.js';
import { applyChanges } from './cardchanges.js';
import { keepCopy } from './drafts.js';
import { fold } from './fold.js';
import { star } from './must.js';
import { povCast, povStyle, personNamed, pickTeller, setTeller, wrongScenes } from './pov.js';

const BATCH = 12;
const F = () => (state.ui.povFix ||= { book: '', items: null, busy: '' });
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const ROLE = 'You are a story architect who moves planned scenes to the right point of view without losing any of the story. Reply with JSON only.';

function retellPrompt(p, items, context) {
  const names = povCast(p).map(e => e.name);
  return {
    system: bookSystem(p, ROLE),
    messages: [{ role: 'user', content: `${context}\n\nTHESE PLANNED SCENES ARE TOLD BY SOMEBODY WHO DOES NOT TELL THE STORY:\n${items.map((x, i) => `[${i + 1}] ${x.where ? `${x.where}: ` : ''}"${x.title}", told by ${x.pov}: ${x.summary}`).join('\n')}

Give each one to a character who does tell the story: ${names.join(', ')}. Nobody else.
- Pick somebody who is in the scene. If none of them is there, pick the one it matters to most and show how it reaches them: a call, a message, being told, walking in on it. Never put somebody where the plan says they cannot be.
- Rewrite the summary (2 to 3 sentences) from that character's side. Keep what happens, what changes and everything later scenes need. Do not add new plot.
- Keep the title, unless it only fits the old point of view.
- "why": a few words on why this character.

Return JSON exactly like: {"scenes":[{"n":1,"title":"...","summary":"...","pov":"${names[0]}","why":"..."}]}` }],
  };
}

// Has the AI retell these. Items it does not answer for keep their story and get the best teller from the text.
async function retell(p, items, context, onStep = () => {}) {
  const cast = povCast(p), answers = new Map();
  let problem = null;
  try {
    for (let i = 0; i < items.length; i += BATCH) {
      onStep(i, items.length);
      const part = items.slice(i, i + BATCH);
      const { value } = await completeJson({ settings: state.settings, task: 'chat', action: 'pov', maxTokens: 6000, ...retellPrompt(p, part, context) }, 'scenes', 'these scenes from the right point of view');
      for (const x of [].concat(value.scenes || [])) {
        const item = part[Number(x?.n) - 1], who = personNamed(p, x?.pov);
        if (item && String(x.summary || '').trim() && cast.includes(who)) answers.set(item, { title: String(x.title || item.title), summary: String(x.summary).trim(), pov: who.name, why: String(x.why || '') });
      }
    }
  } catch (e) { problem = e; }
  return { answers, problem };
}

/**
 * Before anything the AI planned is shown or saved: scenes it gave to the wrong person are told again by the right one.
 * items: [{ title, summary, pov: a name, sceneId?, kind? }], changed in place. near: a point of view close by.
 */
export async function holdTellers(p, items, { context = '', near = () => '' } = {}) {
  const cast = povCast(p);
  if (!cast.length) return;
  const live = new Map(allScenes(p).map(x => [x.scene.id, x.scene]));
  const wrong = [];
  for (const x of items) {
    if (x.kind === 'remove' || x.kind === 'written' || (x.kind === 'edit' && !x.pov)) continue; // no point of view given: it stays as it is
    const who = personNamed(p, x.pov), old = x.kind === 'edit' ? live.get(x.sceneId) : null;
    if (cast.includes(who) || (old?.povOk && who?.id === old.pov)) { x.pov = who.name; continue; }
    if (x.pov) wrong.push(x); else x.pov = pickTeller(p, `${x.title}\n${x.summary}`, near(x))?.name || '';
  }
  if (!wrong.length) return;
  const { answers } = await retell(p, wrong, context || wholeBook(p));
  for (const x of wrong) {
    const a = answers.get(x);
    if (a) Object.assign(x, { title: a.title, summary: a.summary, pov: a.pov });
    else x.pov = pickTeller(p, `${x.title}\n${x.summary}`, near(x))?.name || '';
  }
}

// ---------- putting an existing plan right ----------
function redraw(p) {
  const el = $('#pov-card');
  if (el?.dataset.book === p.id) el.outerHTML = tellersCard(p);
}

async function workOut(p) {
  const f = F();
  if (f.busy) return;
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  const items = wrongScenes(p).filter(x => !x.written).map(x => ({ kind: 'edit', sceneId: x.scene.id, chapterId: x.chapter.id, before: x.scene.summary, was: x.who.name, wasId: x.who.id, title: x.scene.title, summary: x.scene.summary, pov: x.who.name, where: x.chapter.title, on: true }));
  if (!items.length) return;
  const cast = povCast(p).map(e => e.id).join();
  Object.assign(f, { book: p.id, items: null, busy: 'Reading your plan…' }); redraw(p);
  const { answers, problem } = await retell(p, items, wholeBook(p), (i, n) => { f.busy = n > BATCH ? `Scene ${i + 1} of ${n}…` : 'Working it out…'; redraw(p); });
  f.busy = '';
  if (povCast(p).map(e => e.id).join() !== cast) toast('You changed who tells the story meanwhile, so press Fix these scenes again.');
  else {
    if (answers.size) f.items = items.filter(x => answers.has(x)).map(x => ({ ...x, ...answers.get(x) }));
    if (problem) toast(problem.message, 'error');
    else if (answers.size < items.length) toast(answers.size ? `The AI left out ${plural(items.length - answers.size, 'scene')}. Press Fix these scenes again afterwards.` : 'The AI gave no answer that fits your POV characters, so nothing was changed. Try again.', answers.size ? undefined : 'error');
  }
  redraw(p);
}

function apply(p) {
  const f = F();
  keepCopy(p, 'fixing who tells it');
  // Scenes given to somebody else by hand meanwhile are the author's.
  const now = new Map(allScenes(p).map(x => [x.scene.id, x.scene]));
  const { done, skipped } = applyChanges(p, f.items.filter(x => now.get(x.sceneId)?.pov === x.wasId && !now.get(x.sceneId).povOk), (s, c) => { s.pov = personNamed(p, c.pov).id; });
  f.items = null;
  touch(p);
  toast(`${plural(done, 'scene')} fixed. The cards from before are kept under Drafts.${skipped ? ` ${skipped} left alone because you changed ${skipped === 1 ? 'it' : 'them'} meanwhile.` : ''}`);
}

// ---------- view ----------
const byPerson = list => { const n = new Map(); list.forEach(x => n.set(x.who, (n.get(x.who) || 0) + 1)); return [...n].map(([e, k]) => `${esc(e.name)} (${k})`).join(', '); };

export function tellersCard(p, { short = false } = {}) {
  if (povStyle(p) === 'none') return '';
  const chars = p.codex.filter(e => e.type === 'character'), cast = povCast(p);
  if (!chars.length) return '';
  const f = F(), mine = f.book === p.id, items = mine && !short ? f.items : null;
  const count = {};
  allScenes(p).forEach(x => { count[x.scene.pov] = (count[x.scene.pov] || 0) + 1; });
  const shown = chars.filter(e => e.role !== 'bg' || count[e.id]);
  const wrong = wrongScenes(p), planned = wrong.filter(x => !x.written), written = wrong.filter(x => x.written);
  return `
    <section class="velvet card tellers" id="pov-card" data-book="${esc(p.id)}" ${fold(short ? 'tellers-rel' : 'tellers')}>
      <h2 class="display sm">Who tells the story? ${star('teller')}</h2>
      <p class="muted small">${povStyle(p) === 'single' ? 'Your book has one narrator. Click the person who tells it.' : 'Click everyone who gets chapters from their own point of view (POV).'} Only they do, everywhere: in the plan, the ideas and the writing. This is the same as <b>${povStyle(p) === 'single' ? 'Narrator' : 'Main / POV'}</b> in the Codex.</p>
      <div class="chips-pick">${shown.map(e => `<button class="pick ${cast.includes(e) ? 'on' : ''}" data-teller="${esc(e.id)}" aria-pressed="${cast.includes(e)}" ${mine && f.busy ? 'disabled' : ''}>${esc(e.name)}${count[e.id] ? ` <span class="muted small">${plural(count[e.id], 'scene')}</span>` : ''}</button>`).join('')}</div>
      ${cast.length ? '' : '<div class="tl-warn"><p class="small"><b>Nobody is picked yet</b>, so the AI may give anybody a chapter.</p></div>'}
      ${wrong.length ? `<div class="tl-warn">
        <p class="small"><b>${plural(wrong.length, 'scene')} ${wrong.length === 1 ? 'is' : 'are'} told by somebody who isn't picked:</b> ${byPerson(wrong)}.</p>
        ${short ? `<p class="small"><a href="#/b/${esc(p.id)}/plan">Fix ${wrong.length === 1 ? 'it' : 'them'} on your Plan</a></p>` : `
        ${planned.length && !items ? `<div class="row-actions"><button class="btn btn-gold sm" data-pov-fix="go" ${mine && f.busy ? 'disabled' : ''}>${mine && f.busy ? esc(f.busy) : planned.length === 1 ? 'Fix this scene' : `Fix these ${planned.length} scenes`}</button><span class="muted small">The AI retells them through your POV characters. You see every change first.</span></div>` : ''}
        ${items ? '' : `<details><summary class="small">Show which ones</summary>${wrong.map(x => `<p class="small">${esc(x.chapter.title)} / <a href="#/b/${esc(p.id)}/write/${esc(x.scene.id)}">${esc(x.scene.title)}</a>, told by ${esc(x.who.name)}${x.written ? ' (already written)' : ''} <button class="link-btn small" data-pov-fix="keep" data-id="${esc(x.scene.id)}">Keep it this way</button></p>`).join('')}</details>`}
        ${written.length ? `<p class="small">${plural(written.length, 'scene')} already ${written.length === 1 ? 'has' : 'have'} writing in ${written.length === 1 ? 'it' : 'them'}, so ${written.length === 1 ? 'it is' : 'they are'} left alone. Open ${written.length === 1 ? 'it' : 'them'} to change ${written.length === 1 ? 'it' : 'them'} yourself.</p>` : ''}`}
      </div>` : ''}
      ${items ? `
      <div class="gap-list">${items.map((x, i) => `
        <div class="gap-item ${x.on ? '' : 'off'}">
          <label class="check small"><input type="checkbox" data-pov-on="${i}" ${x.on ? 'checked' : ''}> <b>${esc(x.title)}</b> <span class="muted">· ${esc(x.where)} · told by <s>${esc(x.was)}</s> <b>${esc(x.pov)}</b></span></label>
          <p class="small muted"><s>${esc(x.before)}</s></p><p class="small">${esc(x.summary)}</p>
          ${x.why ? `<p class="small muted">Why: ${esc(x.why)}</p>` : ''}
        </div>`).join('')}</div>
      <div class="row-actions"><button class="btn btn-gold sm" data-pov-fix="apply">Change the ticked scenes</button><button class="btn-ghost label" data-pov-fix="drop">Don't change anything</button></div>` : ''}
    </section>`;
}

export function handleTellerClick(e, p, rerender) {
  const t = e.target.closest('[data-teller]');
  if (t) {
    const who = p.codex.find(x => x.id === t.dataset.teller);
    setTeller(p, who, who.role !== 'pov');
    F().items = null; // worked out for other people
    touch(p); rerender(); return true;
  }
  const b = e.target.closest('[data-pov-fix]');
  if (!b) return false;
  const op = b.dataset.povFix;
  if (op === 'go') { workOut(p); return true; }
  if (op === 'keep') { allScenes(p).find(x => x.scene.id === b.dataset.id).scene.povOk = true; touch(p); }
  else if (op === 'drop') F().items = null;
  else if (op === 'apply') { if (!F().items.some(x => x.on)) { toast('Tick at least one scene first.'); return true; } apply(p); }
  rerender();
  return true;
}
export function handleTellerInput(e) {
  const i = e.target.dataset.povOn;
  if (i === undefined) return false;
  F().items[Number(i)].on = e.target.checked;
  e.target.closest('.gap-item').classList.toggle('off', !e.target.checked);
  return true;
}
