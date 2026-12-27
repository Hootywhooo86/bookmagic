// Rearrange and rename right on the Plan page.
// Scenes drag within a chapter or into another one; whole chapters drag by their title, also into another act.
// Timeline moments drag the same way, into any chapter of the timeline.
// Mouse: grab the card (or chapter title) anywhere that isn't a box you type in. Touch: use the ⠿ grip, so
// scrolling still works. Keyboard: focus the grip and press the arrow keys. Click an act or scene name to rename it.
import { touch, toast, esc } from './app.js';
import { findScene, findChapter, regulars } from './store.js';
import { keepMark } from './split.js';
import { pinEnds } from './ends.js';
import { openFold } from './fold.js';
import { moveMoment, stepMoment, placeOf } from './timeline.js';

const START = 6;    // pixels the pointer travels before a press becomes a drag
const EDGE = 90;    // distance from the top or bottom of the window where the page starts to scroll

/** Put a scene before another scene, or at the end of the chapter when beforeId is empty. False if nothing changed. */
export function moveScene(p, sceneId, chapterId, beforeId = '') {
  const from = findScene(p, sceneId);
  const to = findChapter(p, chapterId)?.chapter;
  if (!from || !to || beforeId === sceneId) return false;
  const old = from.chapter.scenes.indexOf(from.scene);
  if (from.chapter === to && (to.scenes[old + 1]?.id || '') === beforeId) return false;
  from.chapter.scenes.splice(old, 1);
  const at = beforeId ? to.scenes.findIndex(s => s.id === beforeId) : -1;
  to.scenes.splice(at < 0 ? to.scenes.length : at, 0, from.scene);
  return true;
}

/** Put a chapter before another chapter, or at the end of the act when beforeId is empty. False if nothing changed.
 *  Chapters called "Chapter 3: ..." that were numbered by their place get their new number; other names stay as they are. */
export function moveChapter(p, chapterId, actId, beforeId = '') {
  const from = findChapter(p, chapterId);
  const to = p.acts.find(a => a.id === actId);
  if (!from || !to || beforeId === chapterId || from.chapter.kind) return false; // a prologue or epilogue stays where it is
  const old = from.act.chapters.indexOf(from.chapter);
  if (from.act === to && (to.chapters[old + 1]?.id || '') === beforeId) return false;
  const numbered = /^(\s*chapter\s+)(\d+)(?!\d)/i;
  const inOrder = () => regulars(p.acts.flatMap(a => a.chapters));
  const byPlace = new Set(inOrder().filter((c, i) => Number(c.title.match(numbered)?.[2]) === i + 1));
  keepMark(p, from.chapter);
  from.act.chapters.splice(old, 1);
  const at = beforeId ? to.chapters.findIndex(c => c.id === beforeId) : -1;
  to.chapters.splice(at < 0 ? to.chapters.length : at, 0, from.chapter);
  pinEnds(p);
  inOrder().forEach((c, i) => { if (byPlace.has(c)) c.title = c.title.replace(numbered, (_, word) => word + (i + 1)); });
  return true;
}

// Which gap the pointer is over: { toId (chapter or act), beforeId, mark (element that shows the line), after }.
function dropSpot(main, kind, x, y) {
  const away = r => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
  const nearest = els => els.map(el => ({ el, r: el.getBoundingClientRect() })).sort((a, b) => away(a.r) - away(b.r))[0];
  if (kind === 'chapter') {
    const act = nearest([...main.querySelectorAll('.plan-act')]);
    if (!act) return null;
    if ('folded' in act.el.dataset) return { toId: act.el.dataset.act, beforeId: '', mark: act.el.querySelector('h2'), after: true }; // closed: goes at its end
    const over = nearest([...act.el.querySelectorAll('.plan-ch')]);
    if (!over) return { toId: act.el.dataset.act, beforeId: '', mark: act.el.querySelector('h2'), after: true };
    const after = y > over.r.top + over.r.height / 2;
    const next = after ? over.el.nextElementSibling : over.el;
    return { toId: act.el.dataset.act, beforeId: next?.dataset.chapter || '', mark: over.el, after };
  }
  if (kind === 'moment') {
    const group = nearest([...main.querySelectorAll('.tl-group')]);
    if (!group) return null;
    const over = nearest([...group.el.querySelectorAll('.tl-item')]);
    if (!over) return { toId: group.el.dataset.place, beforeId: '', mark: group.el.querySelector('.tl-group-head'), after: true };
    const after = y > over.r.top + over.r.height / 2;
    const items = [...group.el.querySelectorAll('.tl-item')]; // the box for editing may sit between them
    const next = after ? items[items.indexOf(over.el) + 1] : over.el;
    return { toId: group.el.dataset.place, beforeId: next?.dataset.tlId || '', mark: over.el, after };
  }
  const ch = nearest([...main.querySelectorAll('.plan-act:not([data-folded]) .plan-ch')]);
  if (!ch) return null;
  if ('folded' in ch.el.dataset) return { toId: ch.el.dataset.chapter, beforeId: '', mark: ch.el, after: true }; // closed: goes at its end
  const card = nearest([...ch.el.querySelectorAll('.scard')]);
  const isScene = !!card.el.dataset.scene;
  const after = isScene && x > card.r.left + card.r.width / 2;
  const next = after ? card.el.nextElementSibling : card.el;
  return { toId: ch.el.dataset.chapter, beforeId: next?.dataset.scene || '', mark: card.el, after };
}

export function enablePlanDrag(main, p, rerender) {
  const placeName = place => (place === '__back' ? 'the backstory' : place ? findChapter(p, place).chapter.title : '"No chapter yet"');
  const finish = (kind, id, toId, beforeId) => {
    if (kind === 'moment') {
      const ev = p.timeline.find(x => x.id === id);
      const was = ev && placeOf(p, ev);
      if (!moveMoment(p, id, toId, beforeId)) return false;
      touch(p);
      rerender();
      if (was !== toId) toast(`Moved to ${placeName(toId)}.`);
      return true;
    }
    const from = findScene(p, id)?.chapter;
    const end = kind === 'chapter' && findChapter(p, id).chapter.kind;
    if (end) { toast(end === 'prologue' ? 'The prologue always comes first. To take it out, untick it under Goals.' : 'The epilogue always comes last. To take it out, untick it under Goals.'); return false; }
    if (!(kind === 'chapter' ? moveChapter : moveScene)(p, id, toId, beforeId)) return false;
    touch(p);
    rerender();
    if (kind === 'chapter') toast(`Moved "${findChapter(p, id).chapter.title}" in ${findChapter(p, id).act.title}.`);
    else if (findScene(p, id).chapter !== from) toast(`Moved "${findScene(p, id).scene.title}" to ${findScene(p, id).chapter.title}.`);
    return true;
  };

  main.ondragstart = e => { if (e.target.closest?.('.scard, .plan-ch-title, .tl-item')) e.preventDefault(); }; // the browser's own link dragging

  main.onpointerdown = e => {
    const card = e.target.closest('.scard[data-scene], .plan-ch-title, .tl-item'); // what follows the pointer
    if (!card || e.button || !e.isPrimary) return;
    const grip = e.target.closest('.grip');
    if (!grip && (e.pointerType !== 'mouse' || e.target.closest('textarea, select, input, button:not(.name, .tl-text)'))) return;
    const kind = card.dataset.tlId ? 'moment' : card.dataset.scene ? 'scene' : 'chapter';
    const id = card.dataset.tlId || card.dataset.scene || card.parentElement.dataset.chapter;
    const source = kind === 'chapter' ? card.parentElement : card;
    const box = card.getBoundingClientRect();
    const x0 = e.clientX, y0 = e.clientY;
    let x = x0, y = y0, ghost = null, spot = null, frame = 0;

    const unmark = () => main.querySelectorAll('.drop-before, .drop-after').forEach(el => el.classList.remove('drop-before', 'drop-after'));
    const place = () => {
      ghost.style.transform = `translate(${x - x0}px, ${y - y0}px) rotate(1deg)`;
      unmark();
      spot = dropSpot(main, kind, x, y);
      spot?.mark.classList.add(spot.after ? 'drop-after' : 'drop-before');
    };
    const scroll = () => {
      const speed = y < EDGE ? y - EDGE : y > innerHeight - EDGE ? y - innerHeight + EDGE : 0;
      if (speed) { const was = scrollY; scrollBy(0, speed / 5); if (scrollY !== was) place(); }
      frame = requestAnimationFrame(scroll);
    };
    const begin = () => {
      ghost = card.cloneNode(true);
      ghost.classList.add('drag-ghost');
      ghost.removeAttribute('data-scene');
      ghost.removeAttribute('data-tl-id');
      ghost.querySelectorAll('textarea').forEach((t, i) => { t.value = card.querySelectorAll('textarea')[i].value; });
      Object.assign(ghost.style, { left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px' });
      if (kind === 'chapter') Object.assign(ghost.style, { width: 'max-content', height: 'auto' });
      main.querySelector('.plan').append(ghost);
      document.body.classList.add('dragging-scene');
      source.classList.add('drag-from');
      getSelection()?.removeAllRanges();
      frame = requestAnimationFrame(scroll);
    };
    const end = () => {
      cancelAnimationFrame(frame);
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', end);
      removeEventListener('blur', end);
      removeEventListener('keydown', key, true);
      if (!ghost) return;
      ghost.remove();
      unmark();
      source.classList.remove('drag-from');
      document.body.classList.remove('dragging-scene');
      // Letting go over a link must not also count as a click.
      const swallow = ev => { ev.preventDefault(); ev.stopPropagation(); };
      addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => removeEventListener('click', swallow, true), 0);
    };
    const move = ev => {
      if (ev.pointerId !== e.pointerId) return;
      if (!main.isConnected) return end();
      x = ev.clientX; y = ev.clientY;
      if (!ghost) { if (Math.hypot(x - x0, y - y0) < START) return; begin(); }
      place();
    };
    const up = ev => {
      if (ev.pointerId !== e.pointerId) return;
      const to = ghost && main.isConnected ? spot : null;
      end();
      if (to) finish(kind, id, to.toId, to.beforeId);
    };
    const key = ev => { if (ev.key === 'Escape' && ghost) { ev.preventDefault(); ev.stopPropagation(); end(); } };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', end);
    addEventListener('blur', end);
    addEventListener('keydown', key, true);
  };

  main.onkeydown = e => {
    if (!e.target.matches?.('.grip')) return;
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const moment = e.target.closest('.tl-item')?.dataset.tlId;
    if (moment) {
      if (stepMoment(p, moment, step)) { touch(p); rerender(); main.querySelector(`[data-tl-id="${moment}"] .grip`)?.focus(); }
      return;
    }
    const card = e.target.closest('.scard');
    const kind = card ? 'scene' : 'chapter';
    const id = card ? card.dataset.scene : e.target.closest('.plan-ch').dataset.chapter;
    const homes = card ? p.acts.flatMap(a => a.chapters) : p.acts;
    const inside = home => card ? home.scenes : home.chapters;
    const home = homes.find(h => inside(h).some(x => x.id === id));
    const i = inside(home).findIndex(x => x.id === id);
    const stays = i + step >= 0 && i + step < inside(home).length;
    const to = stays ? home : homes[homes.indexOf(home) + step];
    if (!to) return;
    const before = stays ? inside(home)[step < 0 ? i - 1 : i + 2] : step > 0 ? inside(to)[0] : null;
    if (!stays) openFold(`${card ? 'ch' : 'act'}:${to.id}`); // so the moved one stays in view
    if (finish(kind, id, to.id, before?.id || '')) main.querySelector(`[data-${kind}="${id}"] .grip`)?.focus();
  };
}

// ---- click an act's or scene's name to rename it (a chapter opens instead: see chapterplan.js) ----
export const nameButton = (kind, item) => `<button class="name" data-name="${kind}" data-id="${item.id}" title="Click to rename">${esc(item.title)}</button>`;

/** Swaps the clicked name for a box to type in. Enter or clicking away saves, Escape puts the old name back. */
export function handleRenameClick(e, p) {
  const b = e.target.closest('[data-name]');
  if (!b) return false;
  const { name: kind, id } = b.dataset;
  const item = kind === 'act' ? p.acts.find(a => a.id === id) : findScene(p, id)?.scene;
  if (!item) return true;
  const box = document.createElement('textarea'); // long names wrap instead of being cut off
  box.className = 'field name-box';
  box.rows = 1;
  box.value = item.title;
  box.setAttribute('aria-label', `Name of this ${kind}`);
  const fit = () => { box.style.height = 'auto'; box.style.height = box.scrollHeight + 2 + 'px'; };
  let done = false;
  const close = (save, refocus) => {
    if (done) return;
    done = true;
    const title = box.value.replace(/\s+/g, ' ').trim();
    if (save && title && title !== item.title) { item.title = title; touch(p); }
    if (!box.isConnected) return;
    // Only this name is redrawn, so the click that ended the typing still lands on what it was aimed at.
    box.insertAdjacentHTML('beforebegin', nameButton(kind, item));
    const again = box.previousElementSibling;
    box.remove();
    if (refocus) again.focus();
  };
  box.oninput = fit;
  box.onblur = () => close(true);
  box.onkeydown = k => {
    if (k.key === 'Enter' && !k.isComposing) { k.preventDefault(); close(true, true); }
    if (k.key === 'Escape') { k.preventDefault(); close(false, true); }
  };
  b.replaceWith(box);
  fit(); box.focus(); box.select();
  return true;
}
