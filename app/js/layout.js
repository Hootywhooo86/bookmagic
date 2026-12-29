// Book layout: the shape of everything the author plans to write, on one picture.
// Books come in groups (a single, a duet, a trilogy, a longer series). Each book has a length and the
// months it covers, so "these two books are first semester, the next two are Year 2" is visible at a
// glance, and the AI knows it too.
//   layout = { yearStart, groups: [{ id, name, books: [row] }], compare: [{ id, name, pages }] }
//   row    = { id, title, pages, chapters (0 = worked out from the pages), from, to (months 1-12), year, about }
// It lives on the series when the book is in one (every book there shows the same layout), else on the book.
// Rows are matched to real books by number: the first row is Book 1. A book that exists keeps its own
// title and length, and editing them here changes the book itself, so there is only ever one answer.
import { $, esc, touch, toast, fmt } from './app.js';
import { uid, projectWords, regulars, specialOf } from './store.js';
import { seriesOf, booksIn, pullSeries } from './series.js';
import { bookParts } from './split.js';
import { chaptersOf } from './relations.js';
import { pagesOf, chapterTarget, setChapters, syncLengthFields, WORDS_PER_PAGE, WORDS_PER_CHAPTER } from './storymap.js';
import { calendarOn } from './calendar.js';
import { fold } from './fold.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const mon = m => MONTHS[m - 1].slice(0, 3);
const LENGTHS = [[120, 'Novella'], [200, 'Short novel'], [300, 'Standard novel'], [400, 'Long novel'], [550, 'Very long novel'], [800, 'Epic']];
const SEASONS = [['fall', 'Fall semester (Aug to Dec)', 8, 5], ['spring', 'Spring semester (Jan to May)', 1, 5], ['summer', 'Summer (Jun and Jul)', 6, 2], ['school', 'Whole school year (Aug to May)', 8, 10]];
const MAX_GROUP = 10;
const kindName = n => ({ 1: 'Single book', 2: 'Duet', 3: 'Trilogy' }[n] || `Series of ${n}`);
const ORD = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

// ---------- the data ----------
const newRow = (pages = 300) => ({ id: uid(), title: '', pages, chapters: 0, from: 0, to: 0, year: 1, about: '' });
const newGroup = books => ({ id: uid(), name: '', books });
const rowsOf = L => L.groups.flatMap(g => g.books);

export function layoutOf(p) {
  const ser = seriesOf(p);
  if (ser && p.layout?.groups?.length && !ser.layout?.groups?.length) {
    // The book just joined a series: its layout becomes the series', starting at this book's number.
    ser.layout = p.layout;
    delete p.layout;
    if (ser.layout.groups.length) for (let n = 1; n < (p.bookNo || 1); n++) ser.layout.groups.unshift(newGroup([newRow()]));
  }
  const L = ((ser || p).layout ||= { yearStart: 8, groups: [], compare: [] });
  L.groups ||= []; L.compare ||= []; L.yearStart ||= 8;
  return L;
}

// Does this manuscript hold several books, or just one?
const isMarked = p => p.fullManuscript || bookParts(p).length > 1;
const holdsAll = p => isMarked(p) || !!p.holdsAll;
const firstNo = p => (seriesOf(p) ? p.bookNo || 1 : 1);

// The books that really exist, by number: { project } for a book of its own, { man, part } for a
// stretch of a manuscript that holds several.
function realBooks(p) {
  const out = new Map();
  const ser = seriesOf(p);
  const books = ser ? booksIn(ser) : [p];
  for (const b of books) if (!holdsAll(b)) out.set(ser ? b.bookNo || 1 : 1, { project: b });
  for (const b of books) if (holdsAll(b)) for (const part of bookParts(b)) if (!out.has(part.no)) out.set(part.no, { man: b, part });
  return out;
}

// Every real book has a row. Only once the author has started a layout.
function ensure(p) {
  const L = layoutOf(p), real = realBooks(p);
  if (L.groups.length) {
    const last = Math.min(99, Math.max(0, ...real.keys()));
    while (rowsOf(L).length < last) L.groups.push(newGroup([newRow()]));
    // A name planned here before the marker was set becomes the name of that part.
    rowsOf(L).forEach((r, i) => { const x = real.get(i + 1); if (x?.man === p && r.title && !x.part.own.trim()) setPartTitle(x, r.title); });
  }
  return { L, real };
}
function setPartTitle(x, v) { if (x.part.mark) x.part.mark.title = v; else x.man.firstBookTitle = v; x.part.own = v; }

const titleOf = (r, x) => (x?.project ? x.project.title : x?.part.own.trim() || r.title);
function lengthOf(r, x) {
  if (x?.project) return { pages: pagesOf(x.project), chapters: chapterTarget(x.project) };
  return { pages: r.pages || 0, chapters: r.chapters || Math.max(1, Math.round((r.pages || 0) * WORDS_PER_PAGE / WORDS_PER_CHAPTER)) };
}
const writtenIn = x => (x?.project ? projectWords(x.project) : x?.part.words || 0);

// Where a book sits on the story's months, counted from the first month of Year 1.
function spanOf(L, r) {
  if (!r.from) return null;
  const start = ((r.year || 1) - 1) * 12 + (r.from - L.yearStart + 12) % 12;
  return { start, end: start + ((r.to || r.from) - r.from + 12) % 12 };
}
const monthAt = (L, i) => (L.yearStart - 1 + i) % 12 + 1;
const yearAt = i => Math.floor(i / 12) + 1;
function whenText(L, r, { short = false } = {}) {
  const s = spanOf(L, r);
  if (!s) return '';
  const name = m => (short ? mon(m) : MONTHS[m - 1]);
  const a = `${name(r.from)}`, b = name(r.to || r.from), y1 = yearAt(s.start), y2 = yearAt(s.end);
  if (s.start === s.end) return `${a}, Year ${y1}`;
  return y1 === y2 ? `${a} to ${b}, Year ${y1}` : `${a}, Year ${y1} to ${b}, Year ${y2}`;
}

// Saving a book that is not open: bring in the newest shared Codex first, so an old copy never overwrites it.
function touchBook(b, p) { if (b !== p) pullSeries(b); touch(b); }

function setLength(p, r, x, { pages, chapters }) {
  r.picked = true;
  if (pages !== undefined) r.pages = Math.max(0, Math.min(3000, Math.round(Number(pages) || 0)));
  if (pages !== undefined) r.chapters = 0;
  if (chapters !== undefined) r.chapters = Math.max(0, Math.min(200, Math.round(Number(chapters) || 0)));
  const b = x?.project;
  if (!b) return;
  if (pages !== undefined) { b.goals.total = r.pages * WORDS_PER_PAGE; b.chapterGoal = 0; b.pagesAuto = false; }
  if (chapters !== undefined) setChapters(b, r.chapters);
  if (b !== p) touchBook(b, p); else syncLengthFields(b);
}

// ---------- used by other parts of the app ----------
// What was planned for a book that does not exist yet (new-book setup, and export from a manuscript).
export function plannedBook(owner, no) {
  const r = owner?.layout?.groups ? rowsOf(owner.layout)[no - 1] : null;
  return r ? { title: r.title, picked: !!r.picked, ...lengthOf(r, null) } : null;
}
export function applyPlanned(p, no, b) {
  const r = rowsOf(layoutOf(p))[no - 1];
  if (!r?.picked) return;
  b.goals.total = r.pages * WORDS_PER_PAGE; b.chapterGoal = r.chapters || 0; b.pagesAuto = false;
}
// Books moved along to make room at this number: their rows move with them.
export function shiftRows(p, no, count) {
  const L = layoutOf(p);
  if (no > rowsOf(L).length) return;
  let i = no - 1;
  for (const [k, g] of L.groups.entries()) {
    if (i < g.books.length) {
      const add = Array.from({ length: count }, () => newRow());
      if (i === 0) L.groups.splice(k, 0, newGroup(add)); else g.books.splice(i, 0, ...add);
      return;
    }
    i -= g.books.length;
  }
}

function place(L, i) {
  let n = i;
  for (const g of L.groups) { if (n < g.books.length) return { g, k: n }; n -= g.books.length; }
  return null;
}
function describe(L, real, i) {
  const r = rowsOf(L)[i], x = real.get(i + 1), { g, k } = place(L, i);
  const len = lengthOf(r, x), title = titleOf(r, x), n = g.books.length;
  return `Book ${i + 1}${title ? `, "${title}"` : ''} (${n > 1 ? `the ${ORD[k] || `${k + 1}th`} book of a ${n < 4 ? kindName(n).toLowerCase() : `series of ${n}`}${g.name ? ` called "${g.name}"` : ''}` : 'a standalone'}): about ${len.pages} pages, ${len.chapters} chapters${whenText(L, r) ? `; takes place ${whenText(L, r)}` : ''}${r.about.trim() ? `. What it covers: ${r.about.trim()}` : ''}`;
}
const hasSay = L => rowsOf(L).length > 1 || rowsOf(L).some(r => r.from || r.about.trim());
const yearNote = L => (rowsOf(L).some(r => r.from) ? ` A story year starts in ${MONTHS[L.yearStart - 1]}.` : '');

// The chapters each book gets in a manuscript that holds several, for a plan of this many chapters.
function chapterRanges(p, L, real, total) {
  const base = firstNo(p) - 1;
  const rows = rowsOf(L).slice(base);
  const lens = rows.map((r, i) => lengthOf(r, real.get(base + i + 1)).chapters);
  const sum = lens.reduce((a, b) => a + b, 0) || 1;
  let at = 0;
  return lens.map((n, i) => { const from = Math.round(at / sum * total) + 1; at += n; return { i: base + i, from, to: Math.round(at / sum * total) }; }).filter(x => x.to >= x.from);
}

export function layoutForPlanning(p) {
  const { L, real } = ensure(p);
  if (!L.groups.length || !hasSay(L)) return '';
  const rows = rowsOf(L);
  const list = `BOOK LAYOUT (the author's plan for the whole set of books; follow it):${yearNote(L)}\n${rows.map((_, i) => '- ' + describe(L, real, i)).join('\n')}`;
  if (rows.length < 2) return `${list}\nKeep this book inside the time it covers.`;
  if (holdsAll(p)) return `${list}\nThis manuscript holds these books one after another: ${chapterRanges(p, L, real, chapterTarget(p)).map(x => `chapters ${x.from} to ${x.to} are Book ${x.i + 1}`).join('; ')}. Give each book its own arc and its own ending, let the bigger story carry across the books of a duet, trilogy or series, and keep each book inside the time it covers.`;
  return `${list}\nYou are working on Book ${firstNo(p)} only. Keep it inside the time it covers, and leave what belongs to the later books for them.`;
}

export function layoutBlock(p, chapterId) {
  const { L, real } = ensure(p);
  if (!L.groups.length || !hasSay(L)) return '';
  const no = holdsAll(p) ? bookParts(p).find(x => x.chapters.some(c => c.id === chapterId))?.no : firstNo(p);
  // One manuscript for several books, with no markers yet: nobody can say which book this chapter is in.
  if (!no || !rowsOf(L)[no - 1] || (holdsAll(p) && !isMarked(p) && rowsOf(L).length > 1)) return '';
  const r = rowsOf(L)[no - 1];
  return `WHERE THIS BOOK SITS: ${describe(L, real, no - 1)}.${r.from ? `${yearNote(L)} Season, weather, holidays and time passing must fit those months.${calendarOn(p) ? ' If the story calendar gives this chapter an exact date, that date wins.' : ''}` : ''}`;
}

// ---------- the picture ----------
function picture(p) {
  const { L, real } = ensure(p);
  const rows = rowsOf(L);
  const lens = rows.map((r, i) => lengthOf(r, real.get(i + 1)));
  const max = Math.max(1, ...lens.map(x => x.pages), ...L.compare.map(c => c.pages));
  const spans = rows.map(r => spanOf(L, r)).filter(Boolean);
  const lo = spans.length ? Math.min(...spans.map(s => s.start)) : 0;
  const hi = spans.length ? Math.max(...spans.map(s => s.end)) : -1;
  const n = hi - lo + 1;
  const pct = v => (v / n * 100).toFixed(3) + '%';
  const years = [];
  for (let i = lo; i <= hi; i++) { if (!years.length || years.at(-1).y !== yearAt(i)) years.push({ y: yearAt(i), at: i - lo, n: 0 }); years.at(-1).n++; }
  const lines = years.slice(1).map(y => `<i class="lay-line" style="left:${pct(y.at)}"></i>`).join('');
  const lenBar = (pages, text, cls = '', fill = 0) => `<span class="lay-len"><span class="lay-bar ${cls}" style="width:${(pages / max * 58).toFixed(2)}%">${fill ? `<i style="width:${Math.min(100, fill * 100).toFixed(1)}%"></i>` : ''}</span><span class="small muted">${text}</span></span>`;
  // The months are written inside the bar when it is wide enough, else beside it.
  const monthBar = (s, r, when) => {
    const wide = s.end - s.start + 1, text = r.from === (r.to || r.from) ? mon(r.from) : `${mon(r.from)} to ${mon(r.to)}`;
    const inside = wide / n >= 0.2, right = (s.end - lo + 1) / n <= 0.75;
    return `<span class="lay-span" style="left:${pct(s.start - lo)}; width:${pct(wide)}" title="${esc(when)}">${inside ? text : ''}</span>${inside ? '' : `<span class="lay-out small" style="${right ? `left:${pct(s.end - lo + 1)}` : `right:${pct(n - (s.start - lo))}`}">${text}</span>`}`;
  };
  let i = 0;
  const body = L.groups.map(g => `
    <div class="lay-g"><span class="label small gold">${esc(kindName(g.books.length))}</span>${g.name ? ` <b class="small">${esc(g.name)}</b>` : ''}</div>
    ${g.books.map(r => {
      const x = real.get(i + 1), len = lens[i], s = spanOf(L, r), w = writtenIn(x);
      i++;
      const when = whenText(L, r, { short: true });
      return `<div class="lay-row ${x?.project === p ? 'here' : ''}">
        <span class="lay-name small"><b>${i}.</b> ${esc(titleOf(r, x)) || `<span class="muted">Book ${i}</span>`}</span>
        ${lenBar(len.pages, `${fmt(len.pages)} pages · ${len.chapters} ch.${w ? ` · ${fmt(w)} words written` : ''}`, '', len.pages ? w / (len.pages * WORDS_PER_PAGE) : 0)}
        ${n > 0 ? `<span class="lay-time">${lines}${s ? `${monthBar(s, r, when)}` : '<span class="small muted lay-none">No months yet</span>'}</span>` : ''}
      </div>`;
    }).join('')}`).join('');
  const total = lens.reduce((a, x) => ({ pages: a.pages + x.pages, chapters: a.chapters + x.chapters }), { pages: 0, chapters: 0 });
  return `
    <div class="lay-pic ${n > 0 ? '' : 'no-time'}">
      <div class="lay-row lay-head"><span></span><span class="label small">How long</span>${n > 0 ? `<span class="lay-axis">
        <span class="lay-years">${years.map(y => `<b style="left:${pct(y.at)}; width:${pct(y.n)}">Year ${y.y}</b>`).join('')}</span>
        <span class="lay-months">${Array.from({ length: n }, (_, k) => `<i title="${MONTHS[monthAt(L, lo + k) - 1]}">${n <= 14 ? mon(monthAt(L, lo + k)) : n <= 36 ? mon(monthAt(L, lo + k))[0] : ''}</i>`).join('')}</span></span>` : ''}</div>
      ${body}
      ${L.compare.length ? `<div class="lay-g"><span class="label small">To compare with</span></div>${L.compare.map(c => `<div class="lay-row"><span class="lay-name small">${esc(c.name)} <button class="x" data-lay="del-compare" data-id="${c.id}" title="Remove" aria-label="Remove ${esc(c.name)}">✕</button></span>${lenBar(c.pages, `${fmt(c.pages)} pages`, 'other')}</div>`).join('')}` : ''}
    </div>
    ${rows.length > 1 ? `<p class="small muted">All ${rows.length} books together: <b>${fmt(total.pages)} pages</b>, ${fmt(total.chapters)} chapters.</p>` : ''}`;
}

// ---------- the section on the Plan page ----------
const opt = (v, t, on) => `<option value="${v}" ${on ? 'selected' : ''}>${esc(t)}</option>`;
const lengthOptions = (L, pages) => opt('', 'My own number', !LENGTHS.some(x => x[0] === pages) && !L.compare.some(c => c.pages === pages))
  + LENGTHS.map(([n, t]) => opt(n, `${t} (about ${n} pages)`, n === pages)).join('')
  + L.compare.filter(c => !LENGTHS.some(x => x[0] === c.pages)).map(c => opt(c.pages, `As long as ${c.name} (${c.pages} pages)`, c.pages === pages)).join('');
const adders = first => [1, 2, 3, 4].map(n => `<button class="btn ${first && n === 2 ? 'btn-gold' : 'btn-outline'} sm" data-lay="add" data-n="${n}">+ ${n === 4 ? 'Longer series' : kindName(n)}</button>`).join('');

export function layoutView(p) {
  const { L, real } = ensure(p);
  const ser = seriesOf(p);
  if (!L.groups.length) return `
    <section class="velvet card layout" id="layout" ${fold('book-layout', { open: false })}>
      <h2 class="display sm">Book layout</h2>
      <p class="muted small">See the shape of everything you plan to write: which books are singles, duets or trilogies, how long each one is, and which months of the story it covers. The AI follows it when it plans and writes.</p>
      <p class="small">What is ${ser ? `the series ${esc(ser.name)} made of` : `"${esc(p.title)}" part of`}? You can add more groups after this.</p>
      <div class="row-actions">${adders(true)}</div>
    </section>`;
  const rows = rowsOf(L);
  const maxYear = Math.max(1, ...rows.map(r => r.year || 1));
  const lastReal = Math.max(0, ...real.keys());
  let i = 0;
  const groups = L.groups.map((g, gi) => {
    const start = i;
    const cards = g.books.map(r => {
      const x = real.get(i + 1), len = lengthOf(r, x); i++;
      return `
      <div class="lay-book" data-row="${r.id}">
        <div class="lay-line1">
          <b class="gold">Book ${i}</b>
          <input class="field sm grow" id="lay-title-${r.id}" data-lay-f="title" value="${esc(titleOf(r, x))}" placeholder="Title, if you have one" aria-label="Title of book ${i}">
          ${x?.project && x.project !== p ? `<a class="link-btn small" href="#/b/${x.project.id}/plan">Open</a>` : x?.project === p ? '<span class="chip">This book</span>' : ''}
        </div>
        <div class="lay-line2">
          <label class="small">Length <select class="field sm" id="lay-len-${r.id}" data-lay-f="len">${lengthOptions(L, len.pages)}</select></label>
          <label class="small">Pages <input class="field sm num" type="number" min="0" step="10" id="lay-pages-${r.id}" data-lay-f="pages" value="${len.pages}"></label>
          <label class="small">Chapters <input class="field sm num" type="number" min="1" max="200" id="lay-chapters-${r.id}" data-lay-f="chapters" value="${len.chapters}"></label>
          <label class="small">From <select class="field sm" id="lay-from-${r.id}" data-lay-f="from">${opt(0, 'Not set', !r.from)}${MONTHS.map((m, k) => opt(k + 1, m, r.from === k + 1)).join('')}</select></label>
          <label class="small">To <select class="field sm" id="lay-to-${r.id}" data-lay-f="to" ${r.from ? '' : 'disabled'}>${MONTHS.map((m, k) => opt(k + 1, m, (r.to || r.from) === k + 1)).join('')}</select></label>
          <label class="small">In <select class="field sm" id="lay-year-${r.id}" data-lay-f="year" ${r.from ? '' : 'disabled'}>${Array.from({ length: maxYear + 2 }, (_, k) => opt(k + 1, `Year ${k + 1}`, (r.year || 1) === k + 1)).join('')}</select></label>
        </div>
        <textarea class="field" rows="2" id="lay-about-${r.id}" data-lay-f="about" placeholder="What this book covers, e.g. they meet, the fake dating starts, it ends at the Thanksgiving fight" aria-label="What book ${i} covers">${esc(r.about)}</textarea>
      </div>`;
    }).join('');
    const free = start + 1 > lastReal; // nothing in or after this group exists yet
    const prevFree = gi > 0 && start - L.groups[gi - 1].books.length + 1 > lastReal;
    return `
    <div class="lay-group" data-group="${g.id}">
      <div class="lay-ghead">
        <select class="field sm" id="lay-size-${g.id}" data-lay-g="size" aria-label="Single, duet or trilogy">${Array.from({ length: Math.max(MAX_GROUP, g.books.length) }, (_, k) => opt(k + 1, kindName(k + 1), g.books.length === k + 1)).join('')}</select>
        <input class="field sm grow" id="lay-name-${g.id}" data-lay-g="name" value="${esc(g.name)}" placeholder="Name it, e.g. First semester" aria-label="Name of this group">
        <select class="field sm" id="lay-when-${g.id}" data-lay-g="when" aria-label="When it happens"><option value="">${g.books.some(r => r.from) ? 'Change when it happens' : 'When does it happen?'}</option>${Array.from({ length: maxYear + 1 }, (_, y) => `<optgroup label="Year ${y + 1}">${SEASONS.map(s => opt(`${y + 1}:${s[0]}`, `Year ${y + 1}: ${s[1]}`, false)).join('')}</optgroup>`).join('')}</select>
        ${prevFree ? `<button class="link-btn small" data-lay="up" data-id="${g.id}" title="Move this group up">↑ Move up</button>` : ''}
        ${free ? `<button class="x" data-lay="del" data-id="${g.id}" title="Remove from the layout" aria-label="Remove this group from the layout">✕</button>` : ''}
      </div>
      ${cards}
    </div>`;
  }).join('');
  const base = firstNo(p);
  const mine = rows.slice(base - 1).reduce((a, r, k) => { const l = lengthOf(r, real.get(base + k)); return { pages: a.pages + l.pages, chapters: a.chapters + l.chapters }; }, { pages: 0, chapters: 0 });
  const all = holdsAll(p);
  const canMark = all && !isMarked(p) && rows.length > base && markSpots(p, L, real).length;
  const own = rows[base - 1];
  const calMonth = calendarOn(p) && own?.from && p.calendar.start ? Number(p.calendar.start.slice(5, 7)) : 0;
  return `
    <section class="velvet card layout" id="layout" ${fold('book-layout', { open: false })}>
      <div class="row-between"><h2 class="display sm">Book layout</h2><span class="muted small">${ser ? `Shared by every book in ${esc(ser.name)}` : 'Saves as you type'}</span></div>
      <p class="muted small">How long each book is, and which months of the story it covers. The AI follows it when it plans and writes.</p>
      <div id="lay-picture">${picture(p)}</div>
      ${rows.length > 1 ? `
      <div class="lay-hold">
        ${isMarked(p) ? '<p class="small">This manuscript holds several of these books. The ⚑ markers show where each one starts.</p>'
        : `<label class="small check"><input type="checkbox" id="lay-holds" data-lay-holds ${all ? 'checked' : ''}> I'm writing these books in one long manuscript (this one), and will split it later</label>`}
        ${all && (mine.pages !== pagesOf(p) || mine.chapters !== chapterTarget(p)) ? `<p class="small">This manuscript is set to ${fmt(pagesOf(p))} pages and ${chapterTarget(p)} chapters. The books in it add up to ${fmt(mine.pages)} pages and ${mine.chapters} chapters. <button class="btn btn-outline sm" data-lay="match">Make the manuscript match</button></p>` : ''}
        ${canMark ? '<p class="small">Your chapters are long enough to mark where each book starts. <button class="btn btn-outline sm" data-lay="marks">⚑ Put the markers in for me</button></p>' : ''}
      </div>` : ''}
      ${calMonth && calMonth !== own.from ? `<p class="small">Your Story calendar starts in ${MONTHS[calMonth - 1]}, but this book starts in ${MONTHS[own.from - 1]}. <button class="btn btn-outline sm" data-lay="cal">Start the calendar in ${MONTHS[own.from - 1]}</button></p>` : ''}
      <div class="label small gold lay-sub">Your books</div>
      ${groups}
      <div class="row-actions lay-next"><span class="small">Next comes a</span>${adders(false)}</div>
      <div class="lay-extra">
        <div class="setup-add"><label class="small" for="lay-cmp">Compare with a book you know</label>
          <input class="field sm" id="lay-cmp" placeholder="Its title" maxlength="80"><input class="field sm num" id="lay-cmp-pages" type="number" min="1" placeholder="Pages" aria-label="How many pages it has"><button class="btn btn-outline sm" data-lay="compare">Add to the picture</button></div>
        <label class="small">Every story year starts in <select class="field sm" id="lay-ys" data-lay-ys>${MONTHS.map((m, k) => opt(k + 1, m, L.yearStart === k + 1)).join('')}</select> <span class="muted">(August for a school year, January for a normal one)</span></label>
      </div>
    </section>`;
}

// Where the ⚑ markers go: the chapter each later book starts at, by the lengths planned here.
function markSpots(p, L, real) {
  const all = chaptersOf(p), chs = regulars(all), base = firstNo(p), rows = rowsOf(L), out = [];
  let at = 0;
  for (let i = base - 1; i < rows.length - 1; i++) {
    at += lengthOf(rows[i], real.get(i + 1)).chapters;
    if (!chs[at]) continue;
    const before = all[all.indexOf(chs[at]) - 1]; // a prologue in front of it belongs to that book
    out.push({ chapter: before && specialOf(before) === 'prologue' ? before : chs[at], title: rows[i + 1].title });
  }
  return out;
}

// Update what's on screen while the author types, without touching the box they are typing in.
export function refreshLayout(p) {
  const pic = $('#lay-picture');
  if (!pic) return;
  pic.innerHTML = picture(p);
  const { L, real } = ensure(p);
  rowsOf(L).forEach((r, i) => {
    const x = real.get(i + 1), len = lengthOf(r, x);
    const set = (f, v) => { const el = $(`#lay-${f}-${r.id}`); if (el && el !== document.activeElement) el.value = v; };
    set('title', titleOf(r, x)); set('pages', len.pages); set('chapters', len.chapters);
    const sel = $(`#lay-len-${r.id}`);
    if (sel && sel !== document.activeElement) sel.innerHTML = lengthOptions(L, len.pages);
  });
}

function findRow(p, el) {
  const id = el.closest('[data-row]')?.dataset.row;
  const { L, real } = ensure(p);
  const i = rowsOf(L).findIndex(r => r.id === id);
  return i < 0 ? null : { L, real, r: rowsOf(L)[i], x: real.get(i + 1) };
}

export function handleLayoutInput(e, p) {
  const t = e.target;
  if (t.dataset.layG === 'name') { const g = layoutOf(p).groups.find(x => x.id === t.closest('[data-group]').dataset.group); if (g) { g.name = t.value; touch(p); refreshLayout(p); } return true; }
  const f = t.dataset.layF;
  if (!['title', 'pages', 'chapters', 'about'].includes(f)) return false;
  const hit = findRow(p, t);
  if (!hit) return true;
  const { r, x } = hit;
  if (f === 'about') r.about = t.value;
  else if (f === 'title') {
    r.title = t.value;
    if (x?.project) {
      x.project.title = t.value;
      if (x.project === p) { const a = $('.title-input'), b = $('.book-title'); if (a) a.value = t.value; if (b) b.textContent = t.value; }
      else touchBook(x.project, p);
    } else if (x) { setPartTitle(x, t.value); if (x.man !== p) touchBook(x.man, p); }
  } else setLength(p, r, x, { [f]: t.value });
  touch(p);
  if (f !== 'about') refreshLayout(p);
  return true;
}

export function handleLayoutChange(e, p, rerender) {
  const t = e.target;
  const again = () => { const id = t.id; touch(p); rerender(); document.getElementById(id)?.focus({ preventScroll: true }); };
  if ('layHolds' in t.dataset) { p.holdsAll = t.checked; again(); return true; }
  if ('layYs' in t.dataset) { layoutOf(p).yearStart = Number(t.value); again(); return true; }
  if (t.dataset.layG) {
    const { L, real } = ensure(p);
    const g = L.groups.find(x => x.id === t.closest('[data-group]').dataset.group);
    if (!g) return true;
    if (t.dataset.layG === 'size') { resize(L, real, g, Number(t.value)); again(); }
    else if (t.dataset.layG === 'when' && t.value) { const [y, s] = t.value.split(':'); spread(L, g, Number(y), SEASONS.find(x => x[0] === s)); again(); }
    return true;
  }
  const f = t.dataset.layF;
  if (!f) return false;
  if (!['len', 'from', 'to', 'year'].includes(f)) return true;
  const hit = findRow(p, t);
  if (!hit) return true;
  const { r, x } = hit;
  if (f === 'len') { if (!t.value) { $(`#lay-pages-${r.id}`)?.focus(); return true; } setLength(p, r, x, { pages: t.value }); }
  else { r[f] = Number(t.value); if (f === 'from' && !r.to) r.to = r.from; }
  again();
  return true;
}

// Share a semester (or a year) out between the books of a group: a duet in the fall is Aug-Sep and Oct-Dec.
function spread(L, g, year, [, , first, months]) {
  const n = g.books.length;
  const at = (year - 1) * 12 + (first - L.yearStart + 12) % 12;
  g.books.forEach((r, i) => {
    const a = Math.min(months - 1, Math.floor(i * months / n));
    const b = Math.max(a, Math.floor((i + 1) * months / n) - 1);
    r.from = monthAt(L, at + a); r.to = monthAt(L, at + b); r.year = yearAt(at + a);
  });
}

// Make a group bigger or smaller. Books that already exist keep their number: when one comes later, a
// bigger group takes in the next book, and a smaller one lets its last books stand on their own.
function resize(L, real, g, n) {
  const lastReal = Math.max(0, ...real.keys());
  const endOf = () => { let c = 0; for (const x of L.groups) { c += x.books.length; if (x === g) return c; } return c; };
  while (g.books.length < n) {
    const next = L.groups[L.groups.indexOf(g) + 1];
    if (next && lastReal > endOf()) { g.books.push(next.books.shift()); if (!next.books.length) L.groups.splice(L.groups.indexOf(next), 1); }
    else g.books.push(newRow(g.books.at(-1).pages || 300));
  }
  const out = [];
  while (g.books.length > n) {
    const end = endOf(), r = g.books.pop();
    if (lastReal >= end || out.length || r.title || r.about.trim() || r.from) out.unshift(r);
  }
  if (out.length) L.groups.splice(L.groups.indexOf(g) + 1, 0, newGroup(out));
}

export function handleLayoutClick(e, p, rerender) {
  const b = e.target.closest('[data-lay]');
  if (!b) return false;
  const { L, real } = ensure(p);
  const op = b.dataset.lay;
  const gi = L.groups.findIndex(g => g.id === b.dataset.id);
  if (op === 'add') {
    const own = real.get(firstNo(p));
    const pages = rowsOf(L).at(-1)?.pages || (own?.project ? pagesOf(own.project) : 0) || 300;
    L.groups.push(newGroup(Array.from({ length: Number(b.dataset.n) }, () => newRow(pages))));
  } else if (op === 'del') {
    const g = L.groups[gi];
    if (g.books.some(r => r.title || r.about.trim() || r.from) && !confirm(`Remove ${g.name ? `"${g.name}"` : `this ${kindName(g.books.length).toLowerCase()}`} from the layout?`)) return true;
    L.groups.splice(gi, 1);
  } else if (op === 'up') L.groups.splice(gi - 1, 0, L.groups.splice(gi, 1)[0]);
  else if (op === 'compare') {
    const name = $('#lay-cmp').value.trim(), pages = Math.round(Number($('#lay-cmp-pages').value) || 0);
    if (!name || pages < 1) { toast('Type the book\'s title and how many pages it has.'); return true; }
    L.compare.push({ id: uid(), name, pages: Math.min(3000, pages) });
  } else if (op === 'del-compare') L.compare = L.compare.filter(c => c.id !== b.dataset.id);
  else if (op === 'match') {
    const base = firstNo(p);
    const lens = rowsOf(L).slice(base - 1).map((r, k) => lengthOf(r, real.get(base + k)));
    p.goals.total = lens.reduce((n, x) => n + x.pages, 0) * WORDS_PER_PAGE;
    p.chapterGoal = Math.min(200, lens.reduce((n, x) => n + x.chapters, 0));
    p.pagesAuto = false;
  } else if (op === 'marks') {
    const spots = markSpots(p, L, real);
    for (const s of spots) s.chapter.bookStart = { id: uid(), title: s.title };
    toast(`Marked where ${spots.length === 1 ? 'the next book starts' : `the next ${spots.length} books start`}. Look for the ⚑ lines in your chapters below.`);
  } else if (op === 'cal') p.calendar.start = `${p.calendar.start.slice(0, 4)}-${String(rowsOf(L)[firstNo(p) - 1].from).padStart(2, '0')}-01`;
  else return false;
  touch(p); rerender();
  return true;
}
