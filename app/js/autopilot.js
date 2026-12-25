// Autopilot: writes scene after scene from their beats. Each scene is written with everything the
// normal "Write from beats" uses: the plan, the Codex, the style guide, relationship stages, secrets,
// the timeline and the story so far, so it remembers what came before.
// After each scene it can pause so you can keep it, redo it with a note, or stop.
import { state, esc, paras, touch, toast, recordWords, fmt } from './app.js';
import { allScenes, htmlToText, countWords, wordsPerScene } from './store.js';
import { streamText, pickModel, backupPick, looksLikeRefusal } from './ai.js';
import { readMood, autoMode } from './mood.js';
import { refreshMemo, memoState, autoMemoOn } from './memory.js';
import { beatsPrompt, isGroupScene } from './prompts.js';

let AP = null;

// A scene Autopilot was stopped in the middle of. Once the author edits it, it is theirs and is left alone.
const isHalf = s => !!s.half && s.half === s.html.length;
const MODES = ['spicy', 'slow', 'romance', 'action', 'dark'];

function targets(p, sceneId, scope) {
  const list = allScenes(p);
  const at = list.findIndex(x => x.scene.id === sceneId);
  const here = list[at];
  let pick = list.slice(Math.max(0, at));
  if (scope === 'chapter') pick = list.filter(x => x.chapter.id === here.chapter.id);
  else if (scope === 'act') pick = pick.filter(x => x.act.id === here.act.id);
  const todo = [], written = [], noBeats = [];
  for (const x of pick) {
    if (htmlToText(x.scene.html).trim() && !isHalf(x.scene)) written.push(x);
    else if (!(x.scene.summary || '').trim()) noBeats.push(x);
    else todo.push(x);
  }
  return { todo, written, noBeats };
}

export function openAutopilot(p, sceneId, host) {
  if (AP?.running) { panel(); return; }
  AP = { p, sceneId, host, scope: 'chapter', words: wordsPerScene(p), pause: true, moods: autoMode() !== 'off', moodSet: new Set(), running: false };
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
        <p class="muted small" id="ap-length">${lengthLine(a, t)}</p>
        <label class="check"><input type="checkbox" id="ap-moods" ${a.moods ? 'checked' : ''}> Pick each scene's mode from its beats (Steamy, Slow burn, Action and so on). A mode you set yourself stays.</label>
        <label class="check"><input type="checkbox" id="ap-pause" ${a.pause ? 'checked' : ''}> Pause after each scene so I can check it and steer</label>
        <p class="muted small">Keep this page open while it writes. Uses AI credits for each scene: see Account for what it costs.</p>
        <div class="row-actions"><button class="btn btn-gold" data-ap="start" ${t.todo.length ? '' : 'disabled'}>Start writing</button></div>
      </div>`;
    return;
  }
  const x = a.queue[a.i];
  el.innerHTML = a.noting ? `
      <div class="label gold">✦ Autopilot · scene ${a.i + 1} of ${a.queue.length}</div>
      <p class="small pulse">Noting what happened in <b>${esc(x.scene.title)}</b>, so the next scene remembers it…</p>
      <div class="row-actions"><button class="btn btn-outline sm" data-ap="stop">Stop</button></div>` : a.review ? `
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

function lengthLine(a, t) {
  const n = t.todo.length;
  return `${n ? `That is about ${fmt(n * a.words)} words, or ${fmt(Math.round(n * a.words / 275))} pages. ` : ''}${a.words === wordsPerScene(a.p) && a.words !== 900 ? 'Set from the length you planned for the book.' : ''}`;
}

function onChange(e) {
  if (!AP) return;
  if (e.target.id === 'ap-words') { AP.words = Math.max(200, Math.min(4000, Number(e.target.value) || 900)); const l = document.getElementById('ap-length'); if (l) l.innerHTML = lengthLine(AP, targets(AP.p, AP.sceneId, AP.scope)); }
  if (e.target.id === 'ap-moods') AP.moods = e.target.checked;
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
  if (op === 'next') { a.review = false; return nextScene(); }
  if (op === 'redo') { const note = document.getElementById('ap-note')?.value.trim(); a.review = false; return writeCurrent(note || 'Write it differently this time.'); }
}

// Keep what is written and go on. The next scene is told what really happened in this one, not only what was
// planned, so its memory note is written first (when automatic notes are on).
async function nextScene() {
  const a = AP;
  const { scene } = a.queue[a.i];
  if (a.i + 1 < a.queue.length && autoMemoOn() && pickModel(state.settings, 'memory') && ['none', 'stale'].includes(memoState(scene))) {
    a.noting = a.busy = true; panel();
    try { await refreshMemo(a.p, scene); } catch { /* the next scene still has the beats and this scene's last page */ }
    a.noting = a.busy = false;
    if (a.stopped) return finish(a);
  }
  a.i++;
  return a.i < a.queue.length ? writeCurrent() : finish(a);
}

// One AI reply for the scene, shown on the page as it arrives. Returns how it ended.
async function draft(a, scene, prompt, task, pick) {
  a.out = ''; a.cut = false;
  let last = 0;
  for await (const t of streamText({ settings: state.settings, task, action: 'autopilot', ...prompt, ...(pick ? { pick } : {}), signal: a.abort.signal, onStop: r => { if (r === 'length') a.cut = true; } })) {
    a.out += t;
    if (Date.now() - last > 250) {
      last = Date.now();
      const ed = document.getElementById('editor');
      if (ed && a.host.current() === scene.id) ed.innerHTML = paras(a.out);
      panel();
    }
  }
}
// "I can't help with that" instead of a scene. Only a short reply counts: a character may well say "I can't".
const refused = (a, out) => countWords(out) < Math.min(150, a.words / 3) && looksLikeRefusal(out);

async function writeCurrent(note = '') {
  const a = AP;
  const { scene } = a.queue[a.i];
  const before = a.out;
  a.out = ''; a.busy = true; a.review = false;
  a.host.show(scene.id);
  panel();
  // Each scene gets the AI that fits its beats, unless the author already chose a mode for it.
  if (a.moods && !a.host.picked(scene.id) && (a.moodSet.has(scene.id) || !MODES.some(m => scene[m]))) {
    const r = readMood({ beats: scene.summary || '', direction: note });
    if (r) { MODES.forEach(m => { scene[m] = r.mood === m; }); a.moodSet.add(scene.id); a.host.show(scene.id); }
  }
  const prompt = beatsPrompt(a.p, scene.id, { words: a.words });
  if (note) prompt.messages[0].content += `\n\nYOUR LAST ATTEMPT AT THIS SCENE:\n"""\n${before.trim()}\n"""\n\nTHE AUTHOR'S NOTE ON IT (follow it, and write the whole scene again): ${note}`;
  const task = scene.spicy ? (isGroupScene(a.p, scene) ? 'group' : 'spicy') : scene.slow ? 'slow' : scene.romance ? 'romance' : scene.action ? 'action' : scene.dark ? 'dark' : 'draft';
  a.abort = new AbortController();
  let writer = pickModel(state.settings, task), problem = '';
  try {
    let no = false;
    try { await draft(a, scene, prompt, task); no = !a.stopped && refused(a, a.out); }
    catch (err) { if (!/declined|refus/i.test(err.message)) throw err; no = true; }
    if (no) {
      const backup = backupPick(state.settings, writer);
      a.out = '';
      if (backup) {
        toast(`${writer?.model} would not write "${scene.title}", so ${backup.model} is writing it.`);
        writer = backup;
        await draft(a, scene, prompt, task, backup);
        if (!a.stopped && refused(a, a.out)) a.out = '';
      }
      if (!a.out.trim() && !a.stopped) problem = `The AI would not write "${scene.title}". Pick an 18+ friendly model for this kind of scene in AI settings, then start Autopilot again.`;
    }
  } catch (err) { problem = err.message; }
  a.busy = false;
  if (!problem && !a.stopped && !a.out.trim()) problem = `The AI sent nothing back for "${scene.title}". Start Autopilot again to carry on from here.`;
  if (!problem && a.cut) problem = `The AI ran out of room before the end of "${scene.title}". Try fewer words per scene, or finish it with Continue.`;
  if (problem) { toast(problem, 'error'); a.stopped = true; }
  const had = htmlToText(scene.html).trim() && !isHalf(scene);
  // Stopped part way: keep what arrived, unless the scene still has a complete version from before.
  if (a.out.trim() && !(a.stopped && had)) {
    scene.html = paras(a.out.trim());
    const words = countWords(a.out);
    recordWords(a.p, words - (scene.words || 0));
    scene.words = words;
    if (a.stopped) scene.half = scene.html.length; else delete scene.half;
    scene.lastWriter = { task, model: writer?.model || '' };
    if (scene.status === 'Idea') scene.status = 'Draft';
    touch(a.p);
  }
  if (AP !== a) return; // the author left the page: what was written is saved, and they stay where they went
  a.host.show(scene.id);
  if (a.stopped) return finish(a);
  if (a.pause) { a.review = true; return panel(); }
  return nextScene();
}

function finish(a = AP) {
  if (!a || a !== AP) return;
  const done = a.queue ? a.queue.slice(0, a.i + 1).filter(x => htmlToText(x.scene.html).trim() && !isHalf(x.scene)).length : 0;
  const half = a.queue?.[a.i] && isHalf(a.queue[a.i].scene);
  AP = null;
  panel();
  toast(`Autopilot ${a.stopped ? 'stopped' : 'finished'}: ${done} scene${done === 1 ? '' : 's'} written.${half ? ' The last one is only part way. Start Autopilot again and it writes that one afresh, or finish it yourself.' : ''}`);
}

export function stopAutopilot() { if (AP) { AP.abort?.abort(); AP.stopped = true; AP = null; panel(); } }
