// "Find them for me": the AI reads whole books the author uploaded and brings back the strongest moments
// of each kind (body reactions, inner thoughts, banter…). It reads a part at a time, keeps going while the author
// does other things, and remembers which parts are read. Nothing teaches the AI until the author keeps it.
import { state, $, esc, touch, toast, project } from './app.js';
import { uid, countWords } from './store.js';
import { pickModel } from './ai.js';
import { providerById } from './providers.js';
import { costText, priceOf } from './check.js';
import { ensureStyle } from './style.js';
import { KINDS, kindsFor, kindLabel } from './kinds.js';
import { pagesOf, pageOfQuote, squash, ensureMarks, findMoments } from './taste.js';

const PAGES_PER_PART = 2;    // about 5,000 words a request
const KEEP = 8;              // waiting finds per kind, per book: the best ones, not a pile
const SHOWN = 3;             // per kind, before "Show more"
const AT_ONCE = 3;

let R = null;                // the run: { bookId, queue, total, read, found, pick, busy, problem, missed, abort }
const more = new Set();      // kinds the author opened up with "Show more"
const changed = () => document.dispatchEvent(new CustomEvent('bm-hunt'));

export const ensureHunt = p => {
  const s = ensureStyle(p);
  const h = (s.hunt ||= { note: '', read: {}, finds: [], skipped: [] });
  if (!h.read) { // written by the first version, which only knew "this part is read for these kinds"
    const [kinds, note = ''] = String(h.key || '').split('|');
    h.note = note; h.read = {};
    for (const [id, list] of Object.entries(h.done || {})) h.read[id] = Object.fromEntries(list.map(i => [i, kinds.split(',').filter(Boolean)]));
    delete h.key; delete h.done;
  }
  return h;
};
// What the author picked to look for, per book. All nine and the ones for the book's genre are on to begin with;
// when the genre changes, the kinds that come with it are switched on too.
export function findState(p) {
  const f = ((state.ui.tasteFind ||= {})[p.id] ||= { kinds: kindsFor(p).base.map(k => k.id), note: '', seen: [] });
  const fresh = kindsFor(p).fit.map(k => k.id).filter(id => !f.seen.includes(id));
  if (fresh.length) { f.seen.push(...fresh); f.kinds = [...new Set([...f.kinds, ...fresh])]; }
  return f;
}
const shownKinds = p => { const { base, fit, rest } = kindsFor(p), on = findState(p).kinds; return { base, fit: [...fit, ...rest.filter(k => on.includes(k.id))], rest: rest.filter(k => !on.includes(k.id)) }; };
const noteKey = f => f.note.trim().toLowerCase();
const tag = q => squash(q).slice(0, 80);

const partsOf = src => {
  const pages = pagesOf(src.text), out = [];
  for (let i = 0; i < pages.length; i += PAGES_PER_PART) out.push(pages.slice(i, i + PAGES_PER_PART).flat().join('\n\n'));
  return out;
};
const cache = new Map();     // splitting a long book is slow enough to notice, and the page redraws often
const split = src => {
  let c = cache.get(src.id);
  if (c?.text !== src.text) { const list = partsOf(src); c = { text: src.text, parts: list, words: list.map(countWords) }; cache.set(src.id, c); }
  return c;
};
const parts = src => split(src).parts;

// ---------- what is left to read ----------
const chosen = (p, only) => {
  const all = ensureStyle(p).sources;
  if (only) return all.filter(x => x.id === only);
  const off = state.ui.huntOff || [];
  return all.filter(x => !off.includes(x.id));
};
// Each part remembers which kinds it was read for, so adding a kind later only looks for that one.
function leftToRead(p, only) {
  const h = ensureHunt(p), f = findState(p), same = h.note === noteKey(f);
  const jobs = []; let total = 0;
  for (const src of chosen(p, only)) {
    const list = parts(src), read = same ? h.read[src.id] || {} : {};
    total += list.length;
    list.forEach((t, i) => { const kinds = f.kinds.filter(k => !read[i]?.includes(k)); if (kinds.length) jobs.push({ srcId: src.id, i, n: list.length, kinds }); });
  }
  const some = jobs.filter(j => j.kinds.length < f.kinds.length);
  return { jobs, total, added: jobs.length && some.length === jobs.length && jobs.length === total ? [...new Set(some.flatMap(j => j.kinds))] : [] };
}

// ---------- reading ----------
export function startHunt(p, only) {
  if (R?.busy) return;
  const pick = pickModel(state.settings, 'taste');
  if (!pick) return toast('Connect an AI first, in AI settings.', 'error');
  const f = findState(p), h = ensureHunt(p);
  if (!f.kinds.length) return toast('Pick at least one kind of moment.');
  if (!chosen(p, only).length) return toast('Tick at least one book.');
  if (h.note !== noteKey(f)) { h.note = noteKey(f); h.read = {}; }
  let { jobs } = leftToRead(p, only);
  if (!jobs.length) { chosen(p, only).forEach(s => { for (const i in h.read[s.id]) h.read[s.id][i] = h.read[s.id][i].filter(k => !f.kinds.includes(k)); }); jobs = leftToRead(p, only).jobs; } // look again
  R = { bookId: p.id, note: f.note.trim(), queue: jobs, total: jobs.length, read: 0, found: 0, pick, busy: false, problem: '', missed: [] };
  run();
}

async function readPart(job) {
  const r = R, p = project(r.bookId), src = p && ensureStyle(p).sources.find(x => x.id === job.srcId);
  if (!src) return; // the book or the file was removed meanwhile
  const text = parts(src)[job.i];
  // Fewer from each part of a long book, more from a short sample, so every length ends up with a good handful per kind.
  const max = Math.max(3, Math.min(12, Math.ceil(job.kinds.length * 5 / job.n) + 1));
  const { finds, pick } = await findMoments(p, src, text, job.kinds, r.note, { max, pick: r.pick, signal: r.abort.signal, whole: true });
  if (r.abort.signal.aborted) throw new Error('stopped');
  r.pick = pick; // if the backup AI had to step in, stay with it
  const now = project(r.bookId); // a sync may have brought in a newer copy meanwhile
  if (!now) return;
  const h = ensureHunt(now);
  const known = new Set([...ensureMarks(now).map(m => tag(m.text)), ...h.finds.map(x => tag(x.quote)), ...h.skipped]);
  for (const x of finds) {
    if (known.has(tag(x.quote))) continue;
    known.add(tag(x.quote));
    h.finds.push({ ...x, sourceId: src.id, sourceName: src.name });
    r.found++;
  }
  for (const k of KINDS) {
    const list = h.finds.filter(x => x.sourceId === src.id && x.kind === k.id).sort((a, b) => b.score - a.score);
    const drop = new Set(list.slice(KEEP));
    if (drop.size) h.finds = h.finds.filter(x => !drop.has(x));
  }
  const read = (h.read[src.id] ||= {});
  read[job.i] = [...new Set([...(read[job.i] || []), ...job.kinds])];
  touch(now);
}

async function run() {
  const r = R;
  r.busy = true; r.problem = ''; r.abort = new AbortController();
  changed();
  let failed = 0;
  const next = async () => {
    const job = r.queue.shift();
    try { await readPart(job); failed = 0; r.read++; }
    catch (e) {
      if (r.abort.signal.aborted) { r.queue.unshift(job); return; }
      // One unreadable answer should not end a whole book. No credit or no connection won't get better by going on.
      if (/^Could not get/.test(e.message) && r.total > 1 && ++failed < 3) r.missed.push(job);
      else { r.queue.unshift(job); r.problem = e.message; r.abort.abort(); }
    }
    changed();
  };
  const lane = async () => { while (r.queue.length && !r.abort.signal.aborted) await next(); };
  await next(); // the first one alone: it shows whether the AI answers at all
  const lanes = providerById(r.pick.provider)?.noKey ? 1 : AT_ONCE; // an AI on the author's own computer does one at a time
  await Promise.all(Array.from({ length: lanes }, lane));
  r.busy = false;
  if (!r.queue.length) toast(r.found ? 'Your books are read. The moments it found are on the Style page.' : 'It finished reading, but found nothing new.');
  changed();
}

// ---------- keeping what it found ----------
function keep(p, list, dislike = false) {
  const h = ensureHunt(p), marks = ensureMarks(p);
  for (const f of list) marks.push({ id: uid(), sourceId: f.sourceId, sourceName: f.sourceName, text: f.quote, kinds: [f.kind], note: '', dislike, ai: f.ai, at: Date.now(), auto: true });
  h.finds = h.finds.filter(x => !list.includes(x));
  touch(p);
}
const byKind = (p, only) => {
  const list = ensureHunt(p).finds.filter(x => !only || x.sourceId === only);
  return KINDS.map(k => ({ k, list: list.filter(x => x.kind === k.id).sort((a, b) => b.score - a.score) })).filter(x => x.list.length);
};
const bestOf = (p, only) => byKind(p, only).flatMap(x => x.list.slice(0, 2));

/** Drop everything waiting from a file that was removed. */
export function forgetSource(p, id) {
  const h = ensureStyle(p).hunt;
  if (h) { h.finds = h.finds.filter(x => x.sourceId !== id); if (h.read) delete h.read[id]; if (h.done) delete h.done[id]; }
  cache.delete(id);
}
export const huntFindsFor = (p, srcId) => (ensureStyle(p).hunt?.finds || []).filter(x => x.sourceId === srcId);

// ---------- what the author sees ----------
export function kindChips(p) {
  const on = findState(p).kinds, { base, fit, rest } = shownKinds(p), own = kindsFor(p);
  const all = [...own.base, ...own.fit].every(k => on.includes(k.id));
  const chips = list => list.map(k => `<button class="chip-btn ${on.includes(k.id) ? 'on' : ''}" aria-pressed="${on.includes(k.id)}" data-hunt="kind" data-k="${k.id}" title="${esc(k.hint)}">${k.label}</button>`).join('');
  return `<div class="kind-pick">
    <div class="kind-chips">${chips(base)}</div>
    ${fit.length ? `<p class="small kind-for">For your genre <a href="#/b/${p.id}/plan" class="muted">(change it on the Plan page)</a></p><div class="kind-chips">${chips(fit)}</div>` : ''}
    ${state.ui.moreKinds && rest.length ? `<p class="small kind-for">From other genres</p><div class="kind-chips">${chips(rest)}</div>` : ''}
    <button class="link-btn" data-hunt="all">${all ? 'Clear all' : 'Pick all'}</button>${rest.length ? ` <button class="link-btn" data-hunt="other">${state.ui.moreKinds ? 'Hide other genres' : 'Show kinds from other genres'}</button>` : ''}
  </div>`;
}

function costLine(p, only) {
  const pick = pickModel(state.settings, 'taste');
  if (!pick) return '';
  const h = leftToRead(p, only), jobs = h.jobs.length ? h.jobs : null;
  const books = new Map(chosen(p, only).map(s => [s.id, split(s)]));
  const all = jobs || [...books].flatMap(([srcId, b]) => b.parts.map((_, i) => ({ srcId, i })));
  const chars = all.reduce((n, j) => n + books.get(j.srcId).parts[j.i].length, 0), n = all.length;
  const words = all.reduce((n, j) => n + books.get(j.srcId).words[j.i], 0);
  if (!n) return '';
  const pr = priceOf(pick), tokens = chars / 4 + n * 900;
  const cost = pr && { low: tokens * pr.in + n * 900 * pr.out, high: tokens * 1.15 * pr.in + n * 4500 * pr.out };
  return `${words.toLocaleString()} words, read in ${n} part${n === 1 ? '' : 's'}. ` + costText(cost, pick);
}

function live(p, only) {
  const mine = R?.bookId === p.id ? R : null;
  if (R?.busy) return `
    <p class="small pulse" aria-live="polite">${mine ? `Reading… ${mine.read + mine.missed.length} of ${mine.total} parts done${mine.found ? `, ${mine.found} moment${mine.found === 1 ? '' : 's'} found so far` : ''}` : 'Reading books for another of your stories. You can start here when it is done.'}</p>
    ${mine ? `<p class="muted small">You can use the rest of Bookmagic while it reads. Just keep this window open. You can look through what it found as soon as it is done, or press Stop.</p><button class="btn btn-outline sm" data-hunt="stop">Stop</button>` : ''}`;
  const { jobs, total, added } = leftToRead(p, only);
  const label = !total || added.length ? `Look for the new kind${added.length === 1 ? '' : 's'}` : jobs.length === total ? (only ? 'Find them in the whole book' : 'Find them for me') : jobs.length ? 'Carry on reading' : 'Look again';
  return `
    ${mine?.problem ? `<p class="small bad">${esc(mine.problem)}</p>` : ''}
    ${mine?.missed.length ? `<p class="small bad">${mine.missed.length} part${mine.missed.length === 1 ? '' : 's'} could not be read. Press the button to try ${mine.missed.length === 1 ? 'it' : 'them'} again.</p>` : ''}
    ${added.length ? `<p class="small">Already read for the others, so this time it only looks for: ${added.map(k => esc(kindLabel(k))).join(', ')}.</p>` : ''}
    ${jobs.length && jobs.length < total ? `<p class="small">${total - jobs.length} of ${total} parts are read already.</p>` : ''}
    <p class="small muted" data-hunt-cost>${costLine(p, only)}</p>
    <button class="btn btn-gold sm" data-hunt="start">${label}</button>`;
}

function results(p, only) {
  if (R?.busy && R.bookId === p.id) return ''; // the order still changes; a list that jumps about is no good to click in
  const groups = byKind(p, only);
  if (!groups.length) return '';
  const n = groups.reduce((a, x) => a + x.list.length, 0), best = bestOf(p, only).length;
  return `
    <div class="hunt-head"><b>${n} moment${n === 1 ? '' : 's'} to look through</b>, best first.
      <div class="row-actions"><button class="btn btn-gold sm" data-hunt="best">Keep the top ${best} for me</button><button class="btn-ghost sm" data-hunt="clear">Skip all of these</button></div>
      <p class="muted small">That keeps up to two of each kind. Or go through them yourself. The AI only learns from the ones you keep.</p></div>
    ${groups.map(({ k, list }) => `
    <div class="hunt-kind"><h3>${k.label} <span class="muted small">(${list.length})</span></h3>
      <div class="hunt-list">${(more.has(k.id) ? list : list.slice(0, SHOWN)).map(f => `
        <div class="tmark" data-find="${f.id}">
          <blockquote>${esc(f.quote)}</blockquote>
          <div class="tmark-ai"><b>${esc(f.ai.name)}</b>${f.ai.term ? ` <span class="muted small">· <i>${esc(f.ai.term)}</i></span>` : ''}<p>${esc(f.ai.what)}</p></div>
          <div class="row-actions"><button class="btn btn-gold sm" data-hunt="keep" data-id="${f.id}">Yes, I love this</button><button class="btn btn-outline sm" data-hunt="nope" data-id="${f.id}">Not my style</button><button class="btn-ghost sm" data-hunt="skip" data-id="${f.id}">Skip</button></div>
          <a class="link-btn small" href="#/b/${p.id}/style/${f.sourceId}" data-hunt="see" data-id="${f.id}">See it in ${only ? 'the book' : esc(f.sourceName)}</a>
        </div>`).join('')}</div>
      ${list.length > SHOWN ? `<button class="link-btn" data-hunt="more" data-k="${k.id}">${more.has(k.id) ? 'Show fewer' : `Show ${list.length - SHOWN} more`}</button>` : ''}
    </div>`).join('')}`;
}

/** The part that changes while it reads. only: one file's id, or empty for every ticked book. */
export const huntBox = (p, only = '') => `<div class="hunt-live" data-src="${only}">${live(p, only)}${results(p, only)}</div>`;

/** The whole section for the Style page. */
export function huntCard(p) {
  const sources = ensureStyle(p).sources, off = state.ui.huntOff || [];
  if (!sources.length) return '<p class="empty">Upload a book you love under Style examples first. Then the AI can look through it for you.</p>';
  if (!pickModel(state.settings, 'taste')) return '<p class="small">No AI connected yet. <a href="#/settings">Connect one with your own key</a>.</p>';
  return `
    ${sources.length > 1 ? `<div class="hunt-books">${sources.map(x => `<label class="check"><input type="checkbox" data-hunt-src="${x.id}" ${off.includes(x.id) ? '' : 'checked'}> ${esc(x.name)}</label>`).join('')}</div>` : `<p class="small">Looks through <b>${esc(sources[0].name)}</b>.</p>`}
    ${kindChips(p)}
    <input class="field" data-hunt-note placeholder="Anything else, in your words (optional)" value="${esc(findState(p).note)}">
    ${huntBox(p)}`;
}

function redraw() {
  const box = $('.hunt-live'), p = project();
  if (!box || !p) return;
  box.innerHTML = live(p, box.dataset.src) + results(p, box.dataset.src);
}
document.addEventListener('bm-hunt', redraw);
document.addEventListener('bm-check', () => { // the price list arrived
  const el = $('[data-hunt-cost]'), p = project();
  if (el && p) el.innerHTML = costLine(p, el.closest('.hunt-live').dataset.src);
});

export function handleHuntInput(e) {
  if ('huntNote' in e.target.dataset) { const p = project(); if (p) findState(p).note = e.target.value; return true; }
  if (e.target.dataset.huntSrc) {
    const id = e.target.dataset.huntSrc, off = (state.ui.huntOff || []).filter(x => x !== id);
    state.ui.huntOff = e.target.checked ? off : [...off, id];
    redraw(); return true;
  }
  return false;
}

/** Returns true when the click was for this. rerender: redraw the whole page, for when the author's marks changed. */
export function handleHuntClick(e, p, rerender, { goTo } = {}) {
  const b = e.target.closest('[data-hunt]');
  if (!b) return false;
  const op = b.dataset.hunt, only = $('.hunt-live')?.dataset.src || '', h = ensureHunt(p), f = findState(p);
  if (op === 'other') { state.ui.moreKinds = !state.ui.moreKinds; b.closest('.kind-pick').outerHTML = kindChips(p); return true; }
  if (op === 'kind' || op === 'all') {
    const own = kindsFor(p), usual = [...own.base, ...own.fit].map(k => k.id);
    if (op === 'all') f.kinds = usual.every(k => f.kinds.includes(k)) ? [] : [...new Set([...f.kinds, ...usual])];
    else f.kinds = f.kinds.includes(b.dataset.k) ? f.kinds.filter(x => x !== b.dataset.k) : [...f.kinds, b.dataset.k];
    b.closest('.kind-pick').outerHTML = kindChips(p);
    redraw(); return true;
  }
  if (op === 'start') { startHunt(p, only); return true; }
  if (op === 'stop') { R?.abort?.abort(); return true; }
  if (op === 'more') { more.has(b.dataset.k) ? more.delete(b.dataset.k) : more.add(b.dataset.k); redraw(); return true; }
  if (op === 'best') {
    const list = bestOf(p, only);
    keep(p, list); toast(`Kept ${list.length}. They are under "What you love, and why" on the Style page.`);
    rerender(); return true;
  }
  const skip = list => { h.skipped = [...h.skipped, ...list.map(x => tag(x.quote))].slice(-400); h.finds = h.finds.filter(x => !list.includes(x)); touch(p); };
  if (op === 'clear') { skip(h.finds.filter(x => !only || x.sourceId === only)); redraw(); return true; }
  const x = h.finds.find(y => y.id === b.dataset.id);
  if (!x) return true;
  if (op === 'skip') { skip([x]); redraw(); }
  if (op === 'keep' || op === 'nope') { keep(p, [x], op === 'nope'); rerender(); }
  if (op === 'see') {
    const src = ensureStyle(p).sources.find(s => s.id === x.sourceId);
    if (!src) return true;
    const n = pageOfQuote(pagesOf(src.text), x.quote);
    if (goTo) { e.preventDefault(); goTo(n, x.quote); }
    else { (state.ui.tastePage ||= {})[src.id] = n; state.ui.tasteShow = x.quote; } // the link opens the book there
  }
  return true;
}
