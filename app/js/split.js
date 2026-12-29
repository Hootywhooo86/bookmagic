// Split one long manuscript into a series.
// The author writes everything in one manuscript and drops a marker on any chapter: "a new book
// starts here" (chapter.bookStart = { id, title }). Each stretch between markers is one book, and
// can be exported to a book of its own whenever the author likes. The manuscript is never cut:
// it stays whole, joins the same series (p.fullManuscript) and can send later changes across.
//   p.firstBookTitle: the name of the first stretch, which needs no marker.
//   p.splitBooks: { [marker id or 'first']: id of the book made from it }.
import { state, $, esc, touch, go, toast, fmt, project, addProject } from './app.js';
import { uid, chapterName, regulars } from './store.js';
import { chaptersOf } from './relations.js';
import { memoText } from './memory.js';
import { rankedTimeline } from './timeline.js';
import { keepCopy } from './drafts.js';
import { applyPlanned, layoutOf, shiftRows } from './layout.js';
import { seriesOf, seriesById, newSeries, joinSeries, booksIn } from './series.js';

const wordsIn = chapters => chapters.reduce((n, c) => n + c.scenes.reduce((k, s) => k + (s.words || 0), 0), 0);

// ---------- markers ----------
// The books in this manuscript, in order: [{ key, no, title, own, mark, chapters, words }].
export function bookParts(p) {
  const parts = [];
  for (const c of chaptersOf(p)) {
    if (!parts.length) parts.push({ key: 'first', own: p.firstBookTitle || '', mark: null, chapters: [] });
    else if (c.bookStart) parts.push({ key: c.bookStart.id, own: c.bookStart.title || '', mark: c.bookStart, chapters: [] });
    parts.at(-1).chapters.push(c);
  }
  const base = seriesOf(p) ? p.bookNo || 1 : 1;
  return parts.map((x, i) => ({ ...x, no: base + i, title: x.own.trim() || `${p.title}, Book ${base + i}`, words: wordsIn(x.chapters) }));
}

// The book that starts at this chapter, when the manuscript has markers.
export function partAt(p, chapterId) {
  const parts = bookParts(p);
  return parts.length > 1 ? parts.find(x => x.chapters[0].id === chapterId) : null;
}

export function toggleMark(p, chapterId) {
  const chs = chaptersOf(p);
  const c = chs.find(x => x.id === chapterId);
  if (!c) return;
  if (c.bookStart) { delete c.bookStart; touch(p); return; }
  if (c === chs[0]) { toast('Your first book already starts here. Put the marker on the chapter where the next book begins.'); return; }
  c.bookStart = { id: uid(), title: '' };
  touch(p);
  toast(`Book ${partAt(p, c.id).no} now starts at ${c.title}. Click its ⚑ line to name it or export it.`);
}

// Before chapters are deleted: a marker on one of them moves to the next chapter that stays.
export function passMark(p, gone) {
  const chs = chaptersOf(p);
  const marked = gone.filter(c => c.bookStart).at(-1);
  const next = chs.slice(chs.indexOf(gone.at(-1)) + 1)[0];
  if (marked && next && !next.bookStart) next.bookStart = marked.bookStart;
}

// Before a chapter is moved: the start of a book stays put, on the chapter that comes next. Only when it
// is that book's last chapter does the marker travel with it.
export function keepMark(p, c) {
  if (!c.bookStart) return;
  passMark(p, [c]);
  if (chaptersOf(p).some(x => x !== c && x.bookStart === c.bookStart)) delete c.bookStart;
}

// The line shown above the chapter where a book starts (Write and Plan).
export function markLine(p, chapterId) {
  const x = partAt(p, chapterId);
  if (!x) return '';
  return `<div class="book-mark"><button data-split-open title="Name this book or export it">⚑ Book ${x.no}${x.own.trim() ? ` · ${esc(x.own)}` : ''} <span class="muted">${fmt(x.words)} words</span></button>${x.mark ? `<button class="x" data-split-mark="${chapterId}" title="Remove this marker. Your chapters stay.">✕</button>` : ''}</div>`;
}
export function markButton(p, c) {
  if (c.bookStart || c === chaptersOf(p)[0]) return '';
  return `<button data-split-mark="${c.id}" title="A new book starts at this chapter" aria-label="A new book starts at ${esc(c.title)}">⚑</button>`;
}
export function handleSplitClick(e, p, rerender) {
  if (e.target.closest('[data-split-open]')) { openSplit(p); return true; }
  const m = e.target.closest('[data-split-mark]');
  if (!m) return false;
  toggleMark(p, m.dataset.splitMark);
  rerender();
  return true;
}

// ---------- making a book out of a part ----------
// What happened in this part, for the books after it. The end matters most, so long ones lose the start.
function recapOf(chapters) {
  const lines = chapters.flatMap(c => c.scenes.map(s => (s.summary || '').trim() || memoText(s)).filter(Boolean).map(t => `${c.title}: ${t}`));
  const out = [];
  let size = 0;
  for (const l of lines.reverse()) { if (size + l.length > 1700) { if (!out.length) out.unshift(l.slice(0, 1700)); break; } out.unshift(l); size += l.length + 1; }
  return out.join('\n');
}

// "Chapter 14: Low tide" becomes "Chapter 1: Low tide" when it opens a book.
function renumber(chapters) {
  let n = 0;
  for (const c of chapters) c.title = c.title.replace(/^(chapter\s+)\d+\b/i, (_, w) => w + (++n));
}

export function carve(p, part) {
  const all = chaptersOf(p);
  const from = all.indexOf(part.chapters[0]);
  const at = new Map(all.map((c, i) => [c.id, i - from]));
  const size = part.chapters.length;
  // Where a chapter sits against this book: 'before', 'in', 'after', or '' when it is not set.
  const where = id => { const i = at.get(id); return i === undefined ? '' : i < 0 ? 'before' : i < size ? 'in' : 'after'; };

  const b = structuredClone(p);
  for (const k of ['firstBookTitle', 'splitBooks', 'fullManuscript', 'recap', 'welcome', 'layout', 'holdsAll']) delete b[k];
  Object.assign(b, { id: uid(), title: part.title, created: Date.now(), updated: Date.now(), drafts: [], draftName: 'Draft 1', chats: [], history: {}, splitFrom: p.id, bookNo: part.no, recap: recapOf(part.chapters), chapterGoal: Math.max(3, regulars(part.chapters).length) });
  if (b.layers) b.layers.chat = [];

  b.acts.forEach(a => { a.chapters = a.chapters.filter(c => where(c.id) === 'in'); });
  b.acts = b.acts.filter(a => a.chapters.length);
  const chs = chaptersOf(b);
  chs.forEach(c => { delete c.bookStart; });
  if (p.splitRenumber !== false) renumber(chs);
  if (p.premise?.trim()) b.premise = `(This is Book ${part.no}, "${part.title}". The notes below are for the whole series.)\n\n${p.premise}`;

  // Everyone starts this book where the last one left them.
  const first = chs[0];
  // A prologue has its own time, so Chapter 1 gets it as well.
  for (const start of new Set([first, regulars(chs)[0] || first])) {
    const own = new Set(Object.keys(start.rel || {}).filter(k => start.rel[k]));
    for (const c of all.slice(0, from)) for (const [key, stage] of Object.entries(c.rel || {})) if (stage && !own.has(key)) (start.rel ||= {})[key] = stage;
  }
  const dated = all.slice(0, from).filter(c => c.date).at(-1);
  if (dated && b.calendar) b.calendar.start = dated.dateEnd || dated.date;

  // Secrets: what was true or known before this book is true and known from its start.
  b.secrets = (b.secrets || []).filter(x => where(x.chapterId) !== 'after');
  for (const x of b.secrets) {
    if (where(x.chapterId) !== 'in') x.chapterId = '';
    for (const [who, ch] of Object.entries(x.knows || {})) {
      if (ch === 'always' || where(ch) === 'in') continue;
      if (where(ch) === 'before') x.knows[who] = 'always'; else delete x.knows[who];
    }
  }
  // Timeline: earlier books become backstory, later ones are not known yet.
  const order = new Map(rankedTimeline(p, { all: true }).map((e, i) => [e.id, i]));
  b.timeline = (b.timeline || []).filter(e => e.backstory || where(e.chapterId) !== 'after');
  for (const e of b.timeline) {
    e.order = order.get(e.id);
    if (e.backstory || where(e.chapterId) === 'in') continue;
    if (where(e.chapterId) === 'before') e.backstory = true;
    e.chapterId = '';
  }
  // Setups and payoffs: keep the ones that touch this book, and earlier ones still waiting for a payoff.
  b.setups = (b.setups || []).filter(s => {
    const c = where(s.chapterId), fx = s.effects.map(f => where(f.chapterId));
    return c === 'in' || c === '' || fx.includes('in') || (c === 'before' && !fx.includes('before'));
  });
  for (const s of b.setups) {
    if (where(s.chapterId) === 'before') { s.cause += ' (in an earlier book)'; s.chapterId = first.id; }
    else if (where(s.chapterId) === 'after') s.chapterId = '';
    for (const f of s.effects) {
      const w = where(f.chapterId);
      if (w === 'before') f.text += ' (in an earlier book)'; else if (w === 'after') f.text += ' (in a later book)';
      if (w !== 'in') f.chapterId = '';
    }
  }
  return b;
}

export const madeBook = (p, part) => { const id = p.splitBooks?.[part.key]; return id ? state.projects.find(b => b.id === id) : null; };

// Other books in the series that come after the manuscript move along to make room for its parts.
function makeRoom(p, parts) {
  const last = parts.at(-1).no;
  const later = booksIn(seriesOf(p)).filter(b => b !== p && b.splitFrom !== p.id && (b.bookNo || 0) > (p.bookNo || 1));
  const shift = later.length ? last + 1 - Math.min(...later.map(b => b.bookNo)) : 0;
  if (shift > 0) shiftRows(p, Math.min(...later.map(b => b.bookNo)), shift);
  if (shift > 0) for (const b of later) { b.bookNo += shift; touch(b); }
  for (const x of parts) { const b = madeBook(p, x); if (b && b.bookNo !== x.no) { b.bookNo = x.no; touch(b); } }
}

// Export parts to new books. series: an existing series id, or a name for a new one.
export async function exportParts(p, keys, { seriesId = '', name = '' } = {}) {
  if (!seriesOf(p)) joinSeries(p, seriesById(seriesId) || newSeries(name.trim() || p.title));
  p.fullManuscript = true;
  layoutOf(p); // a layout made before the series existed moves to it
  const parts = bookParts(p);
  makeRoom(p, parts);
  const made = [];
  for (const part of parts.filter(x => keys.includes(x.key))) {
    const b = carve(p, part);
    applyPlanned(p, part.no, b);
    await addProject(b);
    (p.splitBooks ||= {})[part.key] = b.id;
    await touch(b, { now: true });
    made.push(b);
  }
  await touch(p, { now: true });
  return made;
}

// Send the manuscript's chapters to a book made earlier. What it has now is kept under its Drafts.
export async function updateBook(p, part) {
  const b = madeBook(p, part);
  const fresh = carve(p, part);
  keepCopy(b);
  b.drafts.at(-1).name = `${b.draftName} (before the update from the full manuscript)`;
  b.acts = fresh.acts;
  if (!b.recap?.trim()) b.recap = fresh.recap;
  for (const k of ['secrets', 'timeline', 'setups', 'threads', 'lanes']) {
    const have = new Set((b[k] || []).map(x => x.id));
    b[k] = [...(b[k] || []), ...(fresh[k] || []).filter(x => !have.has(x.id))];
  }
  await touch(b, { now: true });
}

// ---------- the pop-up ----------
export function openSplit(p) {
  document.getElementById('split-pop')?.remove();
  const pop = document.createElement('div');
  pop.id = 'split-pop';
  pop.className = 'modal-back';
  let changed = false, busy = false;
  let pick = { seriesId: '', name: p.title };

  const draw = () => {
    const parts = bookParts(p);
    const ser = seriesOf(p);
    const chs = chaptersOf(p);
    const free = chs.slice(1).filter(c => !c.bookStart);
    const waiting = parts.filter(x => !madeBook(p, x));
    pop.innerHTML = `
      <div class="modal velvet split" role="dialog" aria-label="Split into a series">
        <div class="row-between"><h2 class="display sm">Split into a series</h2><button class="btn-ghost label" data-close>Close</button></div>
        <p class="muted small">Keep writing everything here, in one manuscript. Mark the chapter where each new book starts, then export any of them to a book of its own. Your manuscript stays whole.</p>
        <div class="split-list">${parts.map(x => {
          const b = madeBook(p, x);
          return `
          <div class="split-part">
            <span class="label gold">⚑ Book ${x.no}</span>
            <input class="field" data-split-title="${x.key}" value="${esc(x.own)}" placeholder="${esc(`${p.title}, Book ${x.no}`)}" aria-label="Title of book ${x.no}">
            <span class="small muted">${x.chapters.length === 1 ? esc(x.chapters[0].title) : `${esc(x.chapters[0].title)} to ${esc(x.chapters.at(-1).title)}`} · ${regulars(x.chapters).length} chapter${regulars(x.chapters).length === 1 ? '' : 's'} · ${fmt(x.words)} words</span>
            <span class="row-actions">
              ${b ? `<a class="btn btn-gold sm" href="#/b/${b.id}/write" data-close>Open the book</a><button class="btn btn-outline sm" data-split-do="update" data-key="${x.key}" title="Replace its chapters with the ones in this manuscript">Update it from here</button>`
              : parts.length > 1 ? `<button class="btn btn-outline sm" data-split-do="export" data-key="${x.key}">Export to new book</button>` : ''}
              ${x.mark ? `<button class="link-btn small" data-split-do="unmark" data-key="${x.key}">Remove marker</button>` : ''}
            </span>
          </div>`;
        }).join('')}</div>
        ${free.length ? `<div class="split-add"><label class="small" for="split-ch">A new book starts at</label>
          <select class="field sm" id="split-ch"><option value="">Pick a chapter…</option>${free.map(c => `<option value="${c.id}">${esc(chapterName(chs, c))}</option>`).join('')}</select>
          <button class="btn btn-outline sm" data-split-do="mark">⚑ Add marker</button></div>` : chs.length < 2 ? '<p class="small">Add a second chapter first. Then you can mark where the next book starts.</p>' : ''}
        ${parts.length > 1 ? `
        <div class="split-foot">
          ${ser ? `<p class="small">The books go into your series <b>${esc(ser.name)}</b>.</p>` : `
          <div class="split-add">
            ${state.series?.length ? `<label class="small" for="split-series">Series</label><select class="field sm" id="split-series"><option value="">New series</option>${state.series.map(s => `<option value="${s.id}" ${s.id === pick.seriesId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>` : ''}
            ${pick.seriesId ? '' : `<label class="small" for="split-name">Series name</label><input class="field" id="split-name" value="${esc(pick.name)}" maxlength="80">`}
          </div>`}
          <label class="small check"><input type="checkbox" id="split-renumber" ${p.splitRenumber !== false ? 'checked' : ''}> Start every book at Chapter 1</label>
          <p class="muted small">Each new book gets its own chapters and shares your characters, places and style guide. Relationships and secrets start where the book before left them.</p>
          ${waiting.length > 1 ? `<button class="btn btn-gold" data-split-do="all">Export ${waiting.length === parts.length ? `all ${parts.length}` : `the other ${waiting.length}`} to new books</button>` : ''}
        </div>` : ''}
      </div>`;
  };

  const onKey = e => { if (e.key === 'Escape') close(); };
  const close = () => {
    pop.remove();
    document.removeEventListener('keydown', onKey);
    if (changed && project()?.id === p.id) { const y = scrollY; go(location.hash); requestAnimationFrame(() => scrollTo(0, y)); }
  };

  pop.addEventListener('input', e => {
    const k = e.target.dataset.splitTitle;
    if (k) {
      if (k === 'first') p.firstBookTitle = e.target.value; else bookParts(p).find(x => x.key === k).mark.title = e.target.value;
      changed = true; touch(p);
    }
    if (e.target.id === 'split-name') pick.name = e.target.value;
  });
  pop.addEventListener('change', e => {
    if (e.target.id === 'split-series') { pick.seriesId = e.target.value; draw(); }
    if (e.target.id === 'split-renumber') { p.splitRenumber = e.target.checked; touch(p); }
  });
  pop.addEventListener('click', async e => {
    const link = e.target.closest('a[data-close]');
    if (link) { changed = false; close(); return; }
    if (e.target === pop || e.target.closest('[data-close]')) { close(); return; }
    const b = e.target.closest('[data-split-do]');
    if (!b || busy) return;
    const op = b.dataset.splitDo;
    const part = bookParts(p).find(x => x.key === b.dataset.key);
    changed = true; busy = true;
    try {
      if (op === 'mark') { const id = $('#split-ch', pop).value; if (id) toggleMark(p, id); else toast('Pick the chapter where the new book starts.'); }
      else if (op === 'unmark') toggleMark(p, part.chapters[0].id);
      else if (op === 'update') {
        const t = madeBook(p, part);
        if (confirm(`Replace the chapters in "${t.title}" with the ones in this manuscript?\n\nThe version it has now is kept there, under Drafts in its Plan.`)) { await updateBook(p, part); toast(`"${t.title}" is up to date.`); }
      } else {
        const keys = op === 'all' ? bookParts(p).filter(x => !madeBook(p, x)).map(x => x.key) : [part.key];
        const made = await exportParts(p, keys, pick);
        toast(made.length === 1 ? `"${made[0].title}" is now its own book in ${seriesOf(p).name}.` : `${made.length} new books are in ${seriesOf(p).name}. Find them in your library.`);
      }
    } catch (err) { toast('That did not work: ' + err.message, 'error'); }
    busy = false;
    draw();
  });
  document.addEventListener('keydown', onKey);
  draw();
  document.body.append(pop);
}
