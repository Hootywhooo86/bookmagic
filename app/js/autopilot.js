// Autopilot: writes scene after scene from their beats. Each scene is written with everything the
// normal "Write from beats" uses: the plan, the Codex, the style guide, relationship stages, secrets,
// the timeline and the story so far, so it remembers what came before.
// After each scene it can pause so you can keep it, redo it with a note, or stop.
import { state, esc, paras, touch, toast } from './app.js';
import { allScenes, htmlToText, countWords } from './store.js';
import { streamText, pickModel } from './ai.js';
import { readMood, autoMode } from './mood.js';
import { beatsPrompt, isGroupScene } from './prompts.js';

let AP = null;

function targets(p, sceneId, scope) {
  const list = allScenes(p);
  const at = list.findIndex(x => x.scene.id === sceneId);
  const here = list[at];
  let pick = list.slice(Math.max(0, at));
  if (scope === 'chapter') pick = list.filter(x => x.chapter.id === here.chapter.id);
  else if (scope === 'act') pick = pick.filter(x => x.act.id === here.act.id);
  const todo = [], written = [], noBeats = [];
  for (const x of pick) {
    if (htmlToText(x.scene.html).trim()) written.push(x);
    else if (!(x.scene.summary || '').trim()) noBeats.push(x);
    else todo.push(x);
  }
  return { todo, written, noBeats };
}

export function openAutopilot(p, sceneId, host) {
  if (AP?.running) { panel(); return; }
  AP = { p, sceneId, host, scope: 'chapter', words: 900, pause: true, running: false };
  panel();
}

function panel() {
  let el = document.getElementById('ap-panel');
  if (!el) {
    el = document.createElement('div');
    el.id = 'ap-panel';
    document.body.append(el);
    el.addEventListener('click', onClick);
    el.addEventListener('change', onChange);
  }
  const a = AP;
  if (!a) { el.remove(); return; }
  el.className = a.running ? 'ap-float velvet' : 'modal-back';
  if (!a.running) {
    const t = targets(a.p, a.sceneId, a.scope);
    el.innerHTML = `
      <div class="modal velvet ap" role="dialog" aria-label="Autopilot">
        <div class="row-between"><h2 class="display sm">✦ Autopilot</h2><button class="btn-ghost label" data-ap="close">Close</button></div>
        <p>Writes your scenes one after another from their beats (the summary in each scene's Scene tab), remembering everything before them: your plan, Codex, style guide, relationships, secrets and the story so far.</p>
        <label class="lbl">Which scenes</label>
        <div class="seg">${[['chapter', 'This chapter'], ['act', 'To the end of this act'], ['book', 'To the end of the book']].map(([v, l]) => `<button class="${a.scope === v ? 'on' : ''}" data-ap="scope" data-v="${v}">${l}</button>`).join('')}</div>
        <p class="small"><b>${t.todo.length} scene${t.todo.length === 1 ? '' : 's'}</b> will be written.${t.written.length ? ` ${t.written.length} already have text and are left alone.` : ''}${t.noBeats.length ? ` <span class="bad">${t.noBeats.length} have no beats yet and are skipped:</span> ${t.noBeats.slice(0, 4).map(x => esc(x.scene.title)).join(', ')}${t.noBeats.length > 4 ? '…' : ''}` : ''}</p>
        <label class="lbl" for="ap-words">About how many words per scene</label>
        <input class="field sm" id="ap-words" type="number" min="200" max="4000" step="100" value="${a.words}">
        <label class="check"><input type="checkbox" id="ap-pause" ${a.pause ? 'checked' : ''}> Pause after each scene so I can check it and steer</label>
        <p class="muted small">Steamy scenes (switched to 🔥 Steamy in the AI tab) use your steamy model. Uses AI credits for each scene: see Account for what it costs.</p>
        <div class="row-actions"><button class="btn btn-gold" data-ap="start" ${t.todo.length ? '' : 'disabled'}>Start writing</button></div>
      </div>`;
    return;
  }
  const x = a.queue[a.i];
  el.innerHTML = a.review ? `
      <div class="label gold">✦ Autopilot · scene ${a.i + 1} of ${a.queue.length}</div>
      <p class="small"><b>${esc(x.scene.title)}</b> is written (${countWords(a.out)} words). Read it on the page.</p>
      <input class="field sm" id="ap-note" placeholder="Not right? Say what to change, e.g. more banter, slower">
      <div class="row-actions">
        <button class="btn btn-gold sm" data-ap="next">${a.i + 1 < a.queue.length ? 'Keep it, write the next' : 'Keep it, finish'}</button>
        <button class="btn btn-outline sm" data-ap="redo">Redo with my note</button>
        <button class="btn-ghost label" data-ap="stop">Stop here</button>
      </div>` : `
      <div class="label gold">✦ Autopilot · scene ${a.i + 1} of ${a.queue.length}</div>
      <p class="small pulse">Writing <b>${esc(x.scene.title)}</b>… ${countWords(a.out)} words</p>
      <div class="row-actions"><button class="btn btn-outline sm" data-ap="stop">Stop</button></div>`;
}

function onChange(e) {
  if (!AP) return;
  if (e.target.id === 'ap-words') AP.words = Math.max(200, Math.min(4000, Number(e.target.value) || 900));
  if (e.target.id === 'ap-pause') AP.pause = e.target.checked;
}

async function onClick(e) {
  const a = AP;
  const el = document.getElementById('ap-panel');
  if (!a) return;
  if (e.target === el && !a.running) { AP = null; return panel(); }
  const b = e.target.closest('[data-ap]');
  if (!b) return;
  const op = b.dataset.ap;
  if (op === 'close') { AP = null; return panel(); }
  if (op === 'scope') { a.scope = b.dataset.v; return panel(); }
  if (op === 'start') {
    if (!pickModel(state.settings, 'draft')) return toast('Connect an AI first, in AI settings.', 'error');
    a.queue = targets(a.p, a.sceneId, a.scope).todo;
    a.i = 0; a.running = true;
    return writeCurrent();
  }
  if (op === 'stop') { a.abort?.abort(); a.stopped = true; if (!a.busy) finish(); return; }
  if (op === 'next') { a.review = false; a.i++; return a.i < a.queue.length ? writeCurrent() : finish(); }
  if (op === 'redo') { const note = document.getElementById('ap-note')?.value.trim(); a.review = false; return writeCurrent(note || 'Write it differently this time.'); }
}

async function writeCurrent(note = '') {
  const a = AP;
  const { scene } = a.queue[a.i];
  a.out = ''; a.busy = true; a.review = false;
  a.host.show(scene.id);
  panel();
  if (autoMode() === 'auto') {
    // Full auto mood: each scene gets the AI that fits its beats.
    const r = readMood({ beats: scene.summary || '', direction: note });
    if (r) { scene.spicy = r.mood === 'spicy'; scene.slow = r.mood === 'slow'; scene.action = r.mood === 'action'; scene.dark = r.mood === 'dark'; scene.romance = r.mood === 'romance'; }
  }
  const prompt = beatsPrompt(a.p, scene.id, { words: a.words });
  if (note) prompt.messages[0].content += `\n\nTHE AUTHOR'S NOTE ON THE LAST ATTEMPT (follow it): ${note}`;
  const task = scene.spicy ? (isGroupScene(a.p, scene) ? 'group' : 'spicy') : scene.slow ? 'slow' : scene.romance ? 'romance' : scene.action ? 'action' : scene.dark ? 'dark' : 'draft';
  a.abort = new AbortController();
  let last = 0;
  try {
    for await (const t of streamText({ settings: state.settings, task, action: 'autopilot', ...prompt, signal: a.abort.signal })) {
      a.out += t;
      if (Date.now() - last > 250) {
        last = Date.now();
        const ed = document.getElementById('editor');
        if (ed && a.host.current() === scene.id) ed.innerHTML = paras(a.out);
        panel();
      }
    }
  } catch (err) { toast(err.message, 'error'); a.stopped = true; }
  a.busy = false;
  if (a.out.trim() && !a.stopped) {
    scene.html = paras(a.out.trim());
    scene.words = countWords(a.out);
    scene.lastWriter = { task, model: pickModel(state.settings, task)?.model || '' };
    if (scene.status === 'Idea') scene.status = 'Draft';
    touch(a.p);
    a.host.show(scene.id);
  }
  if (a.stopped || !a.out.trim()) return finish();
  if (a.pause) { a.review = true; return panel(); }
  a.i++;
  return a.i < a.queue.length ? writeCurrent() : finish();
}

function finish() {
  const a = AP;
  if (!a) return;
  const done = a.queue ? a.queue.slice(0, a.i + 1).filter(x => htmlToText(x.scene.html).trim()).length : 0;
  AP = null;
  panel();
  toast(a.stopped ? `Autopilot stopped. ${done} scene${done === 1 ? '' : 's'} written.` : `Autopilot finished: ${done} scene${done === 1 ? '' : 's'} written.`);
}

export function stopAutopilot() { if (AP) { AP.abort?.abort(); AP.stopped = true; AP = null; panel(); } }
