// The prologue and the epilogue. Each is a chapter of its own (chapter.kind = 'prologue' | 'epilogue') that has no
// number: Chapter 1 stays Chapter 1. They are added with the switches in Goals and setup or the buttons beside
// + Chapter on the Plan, and any chapter can be turned into one (or back) when it is opened. A manuscript that
// holds several books (split.js) can have them for each book. Deleting a chapter lives here too.
import { esc, touch, toast } from './app.js';
import { findChapter, newAct, newChapter, specialOf, regulars, htmlToText } from './store.js';
import { chaptersOf } from './relations.js';
import { bookParts, keepMark, passMark } from './split.js';
import { keepCopy } from './drafts.js';

export const KINDS = ['prologue', 'epilogue'];
const NAME = { prologue: 'Prologue', epilogue: 'Epilogue' };
const hasText = c => c.scenes.some(s => htmlToText(s.html).trim());
const hasPlanIn = c => c.scenes.some(s => (s.summary || '').trim()) || !!c.wish?.text?.trim() || !!c.wish?.points?.length || !!c.aim || !!c.talk?.length;
const partOf = (p, ch) => bookParts(p).find(x => x.chapters.includes(ch));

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

const NUMBERED = /^(\s*chapter\s+)(\d+)(?!\d)/i;
/** Do something that moves, adds or removes chapters. Chapters called "Chapter 3: ..." that were numbered by their
 *  place get their new number afterwards; other names stay as they are. */
export function keepNumbers(p, change) {
  const inOrder = () => regulars(chaptersOf(p));
  const byPlace = new Set(inOrder().filter((c, i) => Number(c.title.match(NUMBERED)?.[2]) === i + 1));
  change();
  inOrder().forEach((c, i) => { if (byPlace.has(c)) c.title = c.title.replace(NUMBERED, (_, word) => word + (i + 1)); });
}

// Take a chapter out of its act. An act with nothing left in it goes too.
function takeOut(p, ch) {
  const chs = chaptersOf(p), { act } = findChapter(p, ch.id);
  if (p.planStart === ch.id) p.planStart = chs[chs.indexOf(ch) + 1]?.id || '';
  act.chapters.splice(act.chapters.indexOf(ch), 1);
  if (!act.chapters.length && p.acts.length > 1) p.acts.splice(p.acts.indexOf(act), 1);
}

/** What this chapter is now: 'prologue', 'epilogue' or '' for a chapter with a number. */
export const kindOf = (p, ch) => KINDS.find(k => endOf(partOf(p, ch), k) === ch) || '';

/** Turn a chapter into the prologue or epilogue of its book, or (kind = '') back into a chapter with the next free
 *  number. Everything in it stays. False, with a message, when that can't be done. */
export function setKind(p, ch, kind) {
  const part = partOf(p, ch);
  if (kindOf(p, ch) === kind) return false;
  const old = kind && endOf(part, kind);
  const sibling = part.chapters.find(c => c !== ch && c !== old);
  if (!sibling) { toast('That is the only chapter there is. Add another one first.'); return false; }
  if (old && (hasText(old) || hasPlanIn(old))) { toast(`Your book already has ${kind === 'prologue' ? 'a prologue' : 'an epilogue'}. Open that one and delete it or make it a chapter first.`); return false; }
  keepNumbers(p, () => {
    if (old) { keepMark(p, old); takeOut(p, old); }
    keepMark(p, ch);
    const name = ch.title.replace(/^\s*(?:chapter\s+\d+|prologue|epilogue)\b\s*[:.\-–]?\s*/i, '').trim();
    takeOut(p, ch);
    const now = partOf(p, sibling);
    if (kind) {
      ch.kind = kind;
      ch.title = NAME[kind] + (name ? `: ${name}` : '');
      put(p, now, kind, ch);
    } else {
      // To the end of its book, so no other chapter gets a new number.
      delete ch.kind;
      const last = now.chapters.at(-1), before = endOf(now, 'epilogue') === last;
      const { act } = findChapter(p, last.id);
      ch.title = name || 'Chapter';
      act.chapters.splice(act.chapters.indexOf(last) + (before ? 0 : 1), 0, ch);
      ch.title = `Chapter ${regulars(chaptersOf(p)).indexOf(ch) + 1}${name ? `: ${name}` : ''}`;
    }
    pinEnds(p);
  });
  dropOldChapterLinks(p);
  return true;
}

/** Someone called a chapter "Prologue" or "Epilogue": then that is what it is. */
export function kindFromName(p, ch) {
  const kind = specialOf(ch);
  return !ch.kind && kind && kindOf(p, ch) !== kind ? setKind(p, ch, kind) : false;
}

/** Ask, then delete a chapter. The chapters after it move up a number. Returns true when it is gone. */
export function deleteChapter(p, ch) {
  const chs = chaptersOf(p), full = hasText(ch) || hasPlanIn(ch);
  if (chs.length < 2) { toast('That is the only chapter there is. Add another one first.'); return false; }
  const later = !specialOf(ch) && regulars(chs).at(-1) !== ch;
  if (!confirm(`Delete "${ch.title}"${ch.scenes.length ? ' and its scenes' : ''}?${hasText(ch) ? ' It has writing in it.' : ''}${later ? '\n\nThe chapters after it move up one number.' : ''}${full ? '\n\nA copy of the book as it is now is kept under Drafts, on the Plan.' : ''}`)) return false;
  if (full) keepCopy(p, `deleting ${ch.title}`);
  keepNumbers(p, () => { passMark(p, [ch]); takeOut(p, ch); });
  dropOldChapterLinks(p);
  return true;
}

// Anything that pointed at a chapter that no longer exists goes back to "not placed".
export function dropOldChapterLinks(p) {
  const live = new Set(chaptersOf(p).map(c => c.id));
  const ok = id => !id || live.has(id);
  (p.timeline || []).forEach(e => { if (!ok(e.chapterId)) e.chapterId = ''; });
  (p.setups || []).forEach(x => { if (!ok(x.chapterId)) x.chapterId = ''; (x.effects || []).forEach(f => { if (!ok(f.chapterId)) f.chapterId = ''; }); });
  (p.secrets || []).forEach(x => {
    if (!ok(x.chapterId)) x.chapterId = '';
    for (const [who, when] of Object.entries(x.knows || {})) if (when !== 'always' && !ok(when)) delete x.knows[who];
  });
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
  // A chapter that is already called that, but stands somewhere else, is the one they mean.
  const named = part.chapters.find(c => specialOf(c) === kind);
  if (named && setKind(p, named, kind)) return named;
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

/** The buttons beside + Chapter, for the ends this act's book doesn't have yet. */
export function endButtons(p, act) {
  const parts = bookParts(p), part = parts.find(x => x.chapters.includes(act.chapters.at(-1))) || parts.at(-1);
  return KINDS.filter(k => part && !endOf(part, k)).map(k => `<button class="btn-ghost label" data-plan="add-end" data-kind="${k}" data-part="${esc(part.key)}" title="It has no number, so your chapters keep theirs">+ ${NAME[k]}</button>`).join('');
}

/** The line above the act a book starts in ('prologue') or below the act it ends in ('epilogue'), while it has none. */
export function endLine(p, act, kind) {
  const parts = bookParts(p);
  return parts.filter(x => !endOf(x, kind) && act.chapters.includes(kind === 'prologue' ? x.chapters[0] : x.chapters.at(-1)))
    .map(x => `<button class="end-line" data-plan="add-end" data-kind="${kind}" data-part="${esc(x.key)}"><b>+ Add ${kind === 'prologue' ? 'a prologue' : 'an epilogue'}</b>${parts.length > 1 ? ` to ${esc(x.title)}` : ''} <span class="muted small">It has no number, so your chapters keep theirs.</span></button>`).join('');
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
