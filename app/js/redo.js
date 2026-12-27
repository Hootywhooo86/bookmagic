// Highlight a part of a scene and have only that part written again. A small box opens under the selection:
// say what should change (or nothing), read the new version, then use it, try again, or keep your own.
// Nothing on the page changes until the author presses "Use this".
import { state, $, esc, paras, toast, featureOn } from './app.js';
import { htmlToText, countWords } from './store.js';
import { writeOrBackup, pickModel } from './ai.js';
import { redoPartPrompt } from './prompts.js';

let R = null;      // { host, sceneId, range, text, note, out, busy, abort, tried }
let down = false;  // the mouse button is held: the selection is still being made
const MIN_WORDS = 3;

/** The same selection without the spaces and paragraph edges around it. Null if nothing is left. */
export function tighten(range, root) {
  const at = (node, off) => { const r = document.createRange(); r.setStart(node, off); return r; };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let first = null, last = null;
  for (let n; (n = walker.nextNode());) {
    if (!range.intersectsNode(n)) continue;
    const from = n === range.startContainer ? range.startOffset : 0;
    const to = n === range.endContainer ? range.endOffset : n.length;
    const s = n.data.slice(from, to);
    if (!s.trim()) continue;
    first ||= at(n, from + s.search(/\S/));
    last = at(n, from + s.trimEnd().length);
  }
  if (!first) return null;
  first.setEnd(last.startContainer, last.startOffset);
  return first;
}
/** The text of a selection, with a line for each paragraph. */
export function rangeText(range) {
  const d = document.createElement('div');
  d.append(range.cloneContents());
  return htmlToText(d.innerHTML);
}

const box = () => $('#redo-box');
export function closeRedo() {
  R?.abort?.abort();
  R = null;
  box()?.remove();
  if ('highlights' in CSS) CSS.highlights.delete('redo-part');
}

function onSelect(host) {
  if (down || R?.busy || R?.out || box()?.contains(document.activeElement)) return;
  const ed = $('#editor'), sel = getSelection();
  const inside = ed && ed.isContentEditable && sel?.rangeCount && !sel.isCollapsed && ed.contains(sel.anchorNode) && ed.contains(sel.focusNode);
  const range = inside && tighten(sel.getRangeAt(0), ed);
  const text = range ? rangeText(range) : '';
  if (countWords(text) < MIN_WORDS) return closeRedo();
  if (R && R.text === text) return;
  closeRedo();
  R = { host, sceneId: host.current(), range, text, note: '', out: '', tried: [] };
  // Keep the passage marked while the cursor is in the note box.
  if ('highlights' in CSS) CSS.highlights.set('redo-part', new Highlight(range));
  draw();
}

function draw() {
  const col = $('.editor-col');
  if (!R || !col) return;
  let el = box();
  if (!el) {
    el = document.createElement('div');
    el.id = 'redo-box'; el.className = 'popover redo-box';
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Write this part again');
    el.addEventListener('click', onClick);
    el.addEventListener('input', e => { if (e.target.id === 'redo-note') R.note = e.target.value; });
    el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'redo-note' && !R.busy) { e.preventDefault(); write(); } });
    col.append(el);
    place(el, col);
  }
  const shown = R.busy || R.out;
  el.innerHTML = `
    ${shown ? `<div class="label small gold">New version${R.busy ? ' <span class="pulse">writing…</span>' : ''}</div><div class="redo-new" id="redo-new">${paras(R.out)}</div>` : ''}
    ${R.busy ? '<div class="row-actions"><button class="btn btn-outline sm" data-redo="stop">Stop</button></div>' : `
      ${R.out ? '<div class="row-actions"><button class="btn btn-gold sm" data-redo="use">Use this</button><button class="btn-ghost label" data-redo="close">Keep mine</button></div>' : ''}
      <div class="ai-row"><input class="field sm" id="redo-note" maxlength="600" value="${esc(R.note)}" aria-label="What should change?" placeholder="What should change? (optional)"><button class="btn ${R.out ? 'btn-outline' : 'btn-gold'} sm" data-redo="write">${R.out ? 'Try again' : '✦ Write this again'}</button></div>
      ${R.out ? '' : '<button class="link-btn small" data-redo="more">More ways to rewrite it</button>' + (featureOn('check') ? '<button class="link-btn small" data-redo="check">🔎 Check it for mistakes</button>' : '')}`}`;
}

// Under the selection, or above it when there is no room below.
function place(el, col) {
  const a = R.range.getBoundingClientRect(), c = col.getBoundingClientRect();
  const width = Math.min(460, c.width - 24);
  el.style.width = width + 'px';
  el.style.left = Math.max(12, Math.min(a.left - c.left, c.width - width - 12)) + 'px';
  const below = Math.min(a.bottom, c.bottom - 170, innerHeight - 170);
  el.style.top = (Math.max(below, c.top + 10) - c.top + col.scrollTop + 10) + 'px';
}

function onClick(e) {
  const op = e.target.closest('[data-redo]')?.dataset.redo;
  if (!op || !R) return;
  if (op === 'write') return write();
  if (op === 'stop') { R.abort?.abort(); return; }
  if (op === 'close') return closeRedo();
  if (op === 'check') { const { host, range } = R; host.check(range); return; }
  if (op === 'more') { const { host, range } = R; closeRedo(); host.moreRewrites(range); return; }
  if (op === 'use') {
    const { host, sceneId, range, text, out } = R;
    if (host.current() !== sceneId || rangeText(range) !== text) { toast('That part of the page has changed since. Highlight it again.', 'error'); return closeRedo(); }
    closeRedo();
    host.replace(range, out);
    toast('Replaced. Press Ctrl+Z (Cmd+Z on a Mac) if you want yours back.');
  }
}

async function write() {
  const r = R;
  const task = r.host.task();
  if (!pickModel(state.settings, task)) return toast('Connect an AI first, in AI settings.', 'error');
  if (r.out) r.tried.push(r.out);
  const ed = $('#editor');
  const before = document.createRange(); before.selectNodeContents(ed); before.setEnd(r.range.startContainer, r.range.startOffset);
  const after = document.createRange(); after.selectNodeContents(ed); after.setStart(r.range.endContainer, r.range.endOffset);
  const prompt = redoPartPrompt(r.host.book(), r.sceneId, { before: rangeText(before), text: r.text, after: rangeText(after), note: r.note.trim(), tried: r.tried.at(-1) || '' });
  r.out = ''; r.busy = true; r.abort = new AbortController();
  draw();
  let problem = '';
  try {
    const res = await writeOrBackup({ settings: state.settings, task, action: 'redo', ...prompt, signal: r.abort.signal }, {
      words: countWords(r.text),
      onText: t => { r.out = t; const n = R === r && $('#redo-new'); if (n) { n.innerHTML = paras(t); n.scrollTop = n.scrollHeight; } },
      onSwitch: (from, to) => toast(`${from?.model} would not write this, so ${to.model} is writing it.`),
    });
    r.out = res.out.trim();
    if (res.refused) problem = 'The AI would not write this part. Pick an 18+ friendly model for this kind of scene in AI settings.';
    else if (!r.out && !r.abort.signal.aborted) problem = 'The AI sent nothing back. Try again.';
    else if (res.cut) problem = 'The AI ran out of room before the end. Try a shorter part.';
  } catch (err) { problem = err.message; }
  if (R !== r) return; // closed while it was writing
  r.busy = false;
  // Half an answer would leave a hole in the scene, so only a finished one can be used.
  if (problem || r.abort.signal.aborted) r.out = '';
  if (problem) toast(problem, 'error');
  draw();
  box()?.scrollIntoView({ block: 'nearest' });
}

let listening = false;
export function watchSelection(host) {
  if (listening) return;
  listening = true;
  let timer;
  const soon = () => { clearTimeout(timer); timer = setTimeout(() => onSelect(host), 180); };
  document.addEventListener('selectionchange', soon);
  document.addEventListener('pointerdown', e => { down = !e.target.closest?.('#redo-box'); });
  document.addEventListener('pointerup', () => { if (down) { down = false; soon(); } });
  document.addEventListener('pointercancel', () => { down = false; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && R) closeRedo(); });
}
