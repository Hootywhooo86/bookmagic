// The prologue and the epilogue. Each is a chapter of its own (chapter.kind = 'prologue' | 'epilogue') that has no
// number: Chapter 1 stays Chapter 1. The switches are in Goals on the Plan, and in setup. A manuscript that holds
// several books (split.js) can have them for each book.
import { esc, touch, toast } from './app.js';
import { findChapter, newAct, newChapter, specialOf, regulars, htmlToText } from './store.js';
import { chaptersOf } from './relations.js';
import { bookParts } from './split.js';
import { keepCopy } from './drafts.js';

export const KINDS = ['prologue', 'epilogue'];
const NAME = { prologue: 'Prologue', epilogue: 'Epilogue' };
const hasText = c => c.scenes.some(s => htmlToText(s.html).trim());
const hasPlanIn = c => c.scenes.some(s => (s.summary || '').trim()) || !!c.wish?.text?.trim() || !!c.wish?.points?.length;

/** The prologue or epilogue of one book in this manuscript: only the very first, or the very last, chapter counts. */
export const endOf = (part, kind) => { const c = part && (kind === 'prologue' ? part.chapters[0] : part.chapters.at(-1)); return c && specialOf(c) === kind ? c : null; };

function put(p, part, kind, ch) {
  const others = part.chapters.filter(c => c !== ch);
  const next = kind === 'prologue' ? others[0] : others.at(-1);
  const { act } = findChapter(p, next.id);
  act.chapters.splice(act.chapters.indexOf(next) + (kind === 'prologue' ? 0 : 1), 0, ch);
  // The marker for "a new book starts here" belongs on whatever comes first.
  if (kind === 'prologue' && next.bookStart) { ch.bookStart = next.bookStart; delete next.bookStart; }
}

/** After chapters or acts were moved or added: a prologue goes back to the start of its book, an epilogue to the end. */
export function pinEnds(p) {
  for (const kind of KINDS) for (const part of bookParts(p)) {
    const ch = part.chapters.find(c => c.kind === kind);
    if (!ch || part.chapters.length < 2 || endOf(part, kind) === ch) continue;
    const { act } = findChapter(p, ch.id);
    if (ch.bookStart) { part.chapters[1].bookStart = ch.bookStart; delete ch.bookStart; }
    act.chapters.splice(act.chapters.indexOf(ch), 1);
    put(p, part, kind, ch);
  }
}

/** A new chapter at the end of an act, with the next free number. */
export function addChapter(p, act) {
  const c = newChapter(`Chapter ${regulars(chaptersOf(p)).length + 1}`);
  act.chapters.push(c);
  pinEnds(p);
  return c;
}

/** A new act at the end, with one chapter that carries on the numbering. */
export function addAct(p) {
  const a = newAct(`Act ${p.acts.length + 1}`);
  a.chapters[0].title = `Chapter ${regulars(chaptersOf(p)).length + 1}`;
  p.acts.push(a);
  pinEnds(p);
  return a;
}

/** Turn it on. Returns the new chapter. */
export function addEnd(p, kind, key = 'first') {
  const part = bookParts(p).find(x => x.key === key);
  if (!part || endOf(part, kind)) return null;
  const ch = newChapter(NAME[kind]);
  ch.kind = kind;
  put(p, part, kind, ch);
  return ch;
}
function removeEnd(p, kind, key) {
  const part = bookParts(p).find(x => x.key === key), ch = endOf(part, kind);
  if (!ch) return true;
  if (part.chapters.length < 2) { toast('That is the only chapter there is. Add another one first.'); return false; }
  if (hasText(ch) || hasPlanIn(ch)) {
    if (!confirm(`Take the ${kind} out of your book?${hasText(ch) ? ' It has writing in it.' : ''}\n\nA copy of the book as it is now is kept under Drafts.`)) return false;
    keepCopy(p, `taking out the ${kind}`);
  }
  if (ch.bookStart) part.chapters[1].bookStart = ch.bookStart;
  const { act } = findChapter(p, ch.id);
  act.chapters.splice(act.chapters.indexOf(ch), 1);
  if (!act.chapters.length) p.acts.splice(p.acts.indexOf(act), 1);
  return true;
}

export function endsSwitches(p) {
  const parts = bookParts(p);
  return `<div class="ends">${parts.map(x => `${parts.length > 1 ? `<div class="small">${esc(x.title)}</div>` : ''}${KINDS.map(k => `<label class="check small"><input type="checkbox" data-end="${k}" data-part="${esc(x.key)}" ${endOf(x, k) ? 'checked' : ''}> ${NAME[k]}</label>`).join('')}`).join('')}
    <div class="small muted">These don't count as chapters, so Chapter 1 stays Chapter 1.</div></div>`;
}
/** Returns { chapter } when one was added, true when something else was done, false when the change was not about this. */
export function handleEndChange(e, p) {
  const { end: kind, part } = e.target.dataset;
  if (!kind) return false;
  if (e.target.checked) {
    const chapter = addEnd(p, kind, part);
    touch(p);
    return { chapter };
  }
  if (removeEnd(p, kind, part)) { touch(p); return { removed: true }; }
  return true;
}
