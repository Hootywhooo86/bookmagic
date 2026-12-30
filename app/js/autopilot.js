// "Write my book", on the Plan and on the Write page (called Autopilot in the code): writes scene after scene, for one
// chapter or the whole book, from their beats. Each scene is written with everything the normal "Write from beats" uses: the plan, the Codex, the style guide, relationship stages, secrets,
// the timeline and the story so far, so it remembers what came before.
// It can pause after each scene or chapter, so you can read, edit, redo it with a note, or stop.
import { state, esc, paras, touch, toast, recordWords, fmt } from './app.js';
import { allScenes, htmlToText, countWords, wordsPerScene, chapterNo, specialOf } from './store.js';
import { writeOrBackup, pickModel } from './ai.js';
import { readMood, autoMode } from './mood.js';
import { refreshMemo, memoState, autoMemoOn } from './memory.js';
import { beatsPrompt, isGroupScene } from './prompts.js';
import { planCheckList } from './guide.js';
import { settleTeller } from './pov.js';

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
  const todo = [], written = [], noBeats = [];
  for (const x of pick) {
    if (htmlToText(x.scene.html).trim() && !isHalf(x.scene)) written.push(x);
    else if (!(x.scene.summary || '').trim()) noBeats.push(x);
    else todo.push(x);
  }
  return { todo, written, noBeats };
}

// How far the book is, for the Plan: scenes written, scenes ready to write, and the first of those.
export function bookProgress(p) {
  const first = allScenes(p)[0]?.scene.id;
  if (!first) return { written: 0, todo: 0, noBeats: 0, next: '' };
  const t = targets(p, first, 'book');
  return { written: t.written.length, todo: t.todo.length, noBeats: t.noBeats.length, next: t.todo[0]?.scene.id || '' };
}

// ---------- "Write my book": one chapter, or all of it ----------
const chapterName = (chs, c) => (specialOf(c) || /^chapter/i.test(c.title) ? c.title : `${chapterNo(chs, c)}. ${c.title}`);
function whatToWrite(a) {
  const scenes = allScenes(a.p), chs = [...new Set(scenes.map(x => x.chapter))];
  const here = scenes.find(x => x.scene.id === a.sceneId)?.chapter;
  const options = chs.map(c => {
    const t = targets(a.p, c.scenes[0].id, 'chapter');
    return `<option value="${c.id}" ${a.scope === 'chapter' && c === here ? 'selected' : ''} ${t.todo.length ? '' : 'disabled'}>${esc(chapterName(chs, c))}${t.todo.length ? '' : t.written.length ? ' (written)' : ' (nothing planned)'}</option>`;
  });
  const before = a.scope === 'chapter' ? new Set(scenes.slice(0, scenes.findIndex(x => x.chapter === here)).filter(x => !htmlToText(x.scene.html).trim() || isHalf(x.scene)).map(x => x.chapter)).size : 0;
  return `<label class="lbl" for="ap-what">What should it write?</label>
        <select class="field" id="ap-what">${options.join('')}<option value="" ${a.scope === 'book' ? 'selected' : ''}>The whole book</option></select>
        ${before ? `<p class="small bad" id="ap-before">${before === 1 ? 'An earlier chapter isn\'t' : `${before} earlier chapters aren't`} fully written yet. The AI knows what you planned for ${before === 1 ? 'it' : 'them'}, but it can't follow on from words that aren't there. Writing in order works best.</p>` : ''}`;
}
// After a single chapter: the scenes of the next one that still has something to write.
function nextChapter(a) {
  const last = a.queue.at(-1);
  const later = targets(a.p, last.scene.id, 'book').todo.filter(x => x.chapter !== last.chapter);
  return later.filter(x => x.chapter === later[0]?.chapter);
}

// Starts on the chapter of sceneId, or the next one with something to write. The author can pick another, or the whole book.
export function openAutopilot(p, sceneId, host, { whole = false } = {}) {
  if (AP?.running) { panel(); return; }
  if (!targets(p, sceneId, 'chapter').todo.length) sceneId = (targets(p, sceneId, 'book').todo[0] || targets(p, allScenes(p)[0].scene.id, 'book').todo[0])?.scene.id || sceneId;
  AP = { p, sceneId: whole ? allScenes(p)[0].scene.id : sceneId, host, scope: whole ? 'book' : 'chapter', words: wordsPerScene(p), pause: 'chapter', moods: autoMode() !== 'off', moodSet: new Set(), running: false };
  panel();
}

// The buttons on an empty scene of the Write page: what they say, or '' when there is nothing planned to write from.
export function writeNowBox(p, sceneId) {
  const loc = allScenes(p).find(x => x.scene.id === sceneId);
  if (!loc || htmlToText(loc.scene.html).trim()) return '';
  const t = targets(p, sceneId, 'chapter');
  if (!t.todo.length) return `<p class="small">Want the AI to write this for you? First say what happens in this scene, under <b>Summary and beats</b> on the right, or build your <a href="#/b/${p.id}/plan">Plan</a>.</p>`;
  return `<p class="small">Want the AI to write it for you, from your plan?</p>
    <div class="row-actions"><button class="btn btn-gold" data-write-now="chapter">Write this chapter</button><button class="btn btn-outline" data-write-now="book">Write the whole book</button></div>`;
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
  // The page can't be typed on while a scene is arriving: the next words would wipe the typing out.
  const ed = document.getElementById('editor');
  if (ed) ed.contentEditable = String(!(a?.running && a.busy && !a.noting));
  document.body.classList.toggle('ap-on', !!a?.running); // hides the buttons on the empty page while it writes
  if (!a) { el.remove(); return; }
  const name = 'Write my book';
  el.className = a.running ? 'ap-float velvet' : 'modal-back';
  if (!a.running) {
    const t = targets(a.p, a.sceneId, a.scope);
    el.innerHTML = `
      <div class="modal velvet ap" role="dialog" aria-label="Is your full plan done?">
        <div class="row-between"><h2 class="display sm">Is your full plan done?</h2><button class="btn-ghost label" data-ap="close">Close</button></div>
        <p>Your book is written from your plan. Whatever is missing, the AI has to make up.</p>
        ${planCheckList(a.p, a.scope === 'chapter' ? allScenes(a.p).find(x => x.scene.id === a.sceneId).chapter.id : '')}
        <p class="small"><b>${t.todo.length} scene${t.todo.length === 1 ? '' : 's'}</b> will be written.${t.written.length ? ` ${t.written.length} already have text and are left alone.` : ''}</p>
        ${whatToWrite(a)}
        <label class="lbl" for="ap-pause">Stop so I can read and change things</label>
        <select class="field sm" id="ap-pause">${(a.scope === 'chapter' ? [['chapter', 'When the chapter is written'], ['scene', 'After each scene']] : [['chapter', 'After each chapter'], ['scene', 'After each scene'], ['', 'Don\'t stop, write it all']]).map(([v, l]) => `<option value="${v}" ${v === a.pause ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <details class="ap-more" ${a.more ? 'open' : ''}><summary class="small">Length and mode</summary>
        <label class="lbl" for="ap-words">About how many words per scene</label>
        <input class="field sm" id="ap-words" type="number" min="200" max="4000" step="100" value="${a.words}">
        <p class="muted small" id="ap-length">${lengthLine(a, t)}</p>
        <label class="check"><input type="checkbox" id="ap-moods" ${a.moods ? 'checked' : ''}> Pick each scene's mode from its beats (Steamy, Slow burn, Action and so on). A mode you set yourself stays.</label>
        </details>
        <p class="muted small">Keep this page open while it writes. Uses AI credits for each scene: see Account for what it costs.</p>
        <div class="row-actions"><button class="btn btn-gold" data-ap="start" ${t.todo.length ? '' : 'disabled'}>${a.scope === 'chapter' ? 'Yes, write this chapter' : 'Yes, write my book'}</button><button class="btn btn-outline" data-ap="plan">Not yet, back to my plan</button></div>
      </div>`;
    return;
  }
  const x = a.queue[a.i];
  el.innerHTML = a.noting ? `
      <div class="label gold">${name} · scene ${a.i + 1} of ${a.queue.length}</div>
      <p class="small pulse">Noting what happened in <b>${esc(x.scene.title)}</b>, so the next scene remembers it…</p>
      <div class="row-actions"><button class="btn btn-outline sm" data-ap="stop">Stop</button></div>` : a.review ? `
      <div class="label gold">${name} · scene ${a.i + 1} of ${a.queue.length}</div>
      ${a.pause === 'chapter' ? `<p class="small"><b>${esc(x.chapter.title)}</b> is written. Read it, type over anything, or highlight a part to have it written again. This box waits for you.</p>
      <div class="row-actions">
        <button class="btn btn-gold sm" data-ap="next">Write the next chapter</button>
        <button class="btn-ghost label" data-ap="stop">Stop here</button>
      </div>` : `<p class="small"><b>${esc(x.scene.title)}</b> is written (${countWords(a.out)} words). Read it, type over anything, or highlight a part to have it written again.</p>
      <input class="field sm" id="ap-note" placeholder="Not right? Say what to change, e.g. more banter, slower">
      <div class="row-actions">
        <button class="btn btn-gold sm" data-ap="next">${a.i + 1 < a.queue.length ? 'Keep it, write the next' : 'Keep it, finish'}</button>
        <button class="btn btn-outline sm" data-ap="redo">Redo with my note</button>
        <button class="btn-ghost label" data-ap="stop">Stop here</button>
      </div>`}` : `
      <div class="label gold">${name} · scene ${a.i + 1} of ${a.queue.length}</div>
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
  if (e.target.id === 'ap-what') {
    const first = allScenes(AP.p).find(x => !e.target.value || x.chapter.id === e.target.value);
    AP.sceneId = first.scene.id;
    AP.scope = e.target.value ? 'chapter' : 'book';
    if (AP.scope === 'chapter' && !AP.pause) AP.pause = 'chapter';
    AP.more = !!document.querySelector('#ap-panel .ap-more')?.open;
    panel();
    document.getElementById('ap-what')?.focus();
  }
  if (e.target.id === 'ap-pause') AP.pause = e.target.value;
}

async function onClick(e) {
  const a = AP;
  const el = document.getElementById('ap-panel');
  if (!a) return;
  if (e.target === el && !a.running) { AP = null; return panel(); }
  if (e.target.closest('.plan-check a, .plan-needs a')) { AP = null; return panel(); } // the link itself opens the page
  const b = e.target.closest('[data-ap]');
  if (!b) return;
  const op = b.dataset.ap;
  if (op === 'plan') location.hash = `#/b/${a.p.id}/plan`;
  if (op === 'close' || op === 'plan') { AP = null; return panel(); }
  if (op === 'start') {
    if (!pickModel(state.settings, 'draft')) return toast('Connect an AI first, in AI settings.', 'error');
    a.queue = targets(a.p, a.sceneId, a.scope).todo;
    a.oneByOne = a.scope === 'chapter' && a.pause === 'chapter';
    a.i = 0; a.running = true;
    return writeCurrent();
  }
  if (op === 'stop') { a.abort?.abort(); a.stopped = true; if (!a.busy) finish(); return; }
  if (op === 'next') {
    a.review = false;
    if (a.i + 1 === a.queue.length && a.oneByOne) a.queue.push(...nextChapter(a));
    return nextScene();
  }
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

async function writeCurrent(note = '') {
  const a = AP;
  const { scene } = a.queue[a.i];
  const before = htmlToText(scene.html); // with any changes the author made to it
  a.out = ''; a.busy = true; a.review = false;
  settleTeller(a.p, scene); // only the author's POV characters tell the story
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
  let writer = pickModel(state.settings, task), problem = '', cut = false, last = 0;
  try {
    const r = await writeOrBackup({ settings: state.settings, task, action: 'autopilot', ...prompt, signal: a.abort.signal }, {
      words: a.words,
      onText: t => {
        a.out = t;
        if (Date.now() - last < 250) return;
        last = Date.now();
        const ed = document.getElementById('editor');
        if (ed && a.host.current() === scene.id) ed.innerHTML = paras(a.out);
        panel();
      },
      onSwitch: (from, to) => toast(`${from?.model} would not write "${scene.title}", so ${to.model} is writing it.`),
    });
    writer = r.pick; cut = r.cut; a.out = r.out;
    if (r.refused) problem = `The AI would not write "${scene.title}". Pick an 18+ friendly model for this kind of scene in AI settings, then start again.`;
  } catch (err) { problem = err.message; }
  a.busy = false;
  if (!problem && !a.stopped && !a.out.trim()) problem = `The AI sent nothing back for "${scene.title}". Start again to carry on from here.`;
  if (!problem && cut) problem = `The AI ran out of room before the end of "${scene.title}". Try fewer words per scene, or finish it with Continue.`;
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
  const next = a.queue[a.i + 1];
  if (a.oneByOne && !next && nextChapter(a).length) { a.review = true; return panel(); } // offer to go on with the next chapter
  if (a.pause === 'scene' || (a.pause === 'chapter' && next && next.chapter !== a.queue[a.i].chapter)) { a.review = true; return panel(); }
  return nextScene();
}

function finish(a = AP) {
  if (!a || a !== AP) return;
  const done = a.queue ? a.queue.slice(0, a.i + 1).filter(x => htmlToText(x.scene.html).trim() && !isHalf(x.scene)).length : 0;
  const half = a.queue?.[a.i] && isHalf(a.queue[a.i].scene);
  AP = null;
  panel();
  toast(`${a.stopped ? 'Stopped' : 'Finished'}: ${done} scene${done === 1 ? '' : 's'} written.${half ? ' The last one is only part way. Start again and it writes that one afresh, or finish it yourself.' : ''}`);
}

// Leaving the Write page stops it. While it waits for the author to read, they can look through the book's other scenes.
export function leaveAutopilot() { if (!(AP?.review && location.hash.startsWith(`#/b/${AP.p.id}/write`))) stopAutopilot(); }
export function stopAutopilot() { if (AP) { AP.abort?.abort(); AP.stopped = true; AP = null; panel(); } }
