// Series: several books sharing one universe.
// A series keeps the shared story bible (Codex entries marked "shared"), the style guide and the
// story facts. Every book in the series pulls them in when it opens and pushes changes back when it
// saves, so Book 3 knows what Book 1 established. Each book can also keep a recap that the AI reads
// when writing the later books.
import { wholeBook } from './prompts.js';
import { state, hooks, touch, toast } from './app.js';
import { idb, uid } from './store.js';

export async function loadSeries() {
  state.series = (await idb.get('series')) || [];
}
let saveTimer = null;
export function saveSeries() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => idb.set('series', structuredClone(state.series)), 400);
  try { hooks.onSeries?.(); } catch {}
}

export const seriesById = id => (state.series || []).find(s => s.id === id);
export const seriesOf = p => (p?.seriesId ? seriesById(p.seriesId) : null);
export const booksIn = s => state.projects.filter(p => p.seriesId === s.id).sort((a, b) => !!b.fullManuscript - !!a.fullManuscript || (a.bookNo || 99) - (b.bookNo || 99));
// A manuscript that was split into books (split.js) sits in the series but is not one of its books.
export const bookLabel = p => (p.fullManuscript ? 'Full manuscript' : `Book ${p.bookNo || 1}`);
export const nextBookNo = (s, p = null) => { const bs = booksIn(s).filter(b => b !== p && !b.fullManuscript); return Math.max(bs.length, ...bs.map(b => b.bookNo || 0)) + 1; };

export function newSeries(name) {
  const s = { id: uid(), name: name || 'New series', codex: [], style: null, facts: [], created: Date.now() };
  (state.series ||= []).push(s);
  saveSeries();
  return s;
}

// Pull the shared universe into a book (called when a book opens).
export function pullSeries(p) {
  const s = seriesOf(p);
  if (!s) return;
  for (const se of s.codex) {
    const i = p.codex.findIndex(e => e.id === se.id);
    if (i >= 0) p.codex[i] = { ...structuredClone(se), shared: true, love: p.codex[i].love, pace: p.codex[i].pace, devChat: p.codex[i].devChat };
    else p.codex.push({ ...structuredClone(se), shared: true });
  }
  if (s.style && p.useSeriesStyle !== false) p.style = structuredClone(s.style);
  // Layers between shared characters (their kind, arc and dynamic) carry to every book.
  if (s.pairs?.length) {
    p.layers ||= { concept: '', chat: [], pairs: [] }; p.layers.pairs ||= [];
    const has = new Set(p.codex.map(e => e.id));
    for (const sp of s.pairs) {
      if (!sp.who.every(id => has.has(id))) continue;
      const mine = p.layers.pairs.find(x => x.who.length === sp.who.length && x.who.every(id => sp.who.includes(id)));
      if (mine) Object.assign(mine, { kind: sp.kind, arc: sp.arc, dynamics: structuredClone(sp.dynamics || []) });
      else p.layers.pairs.push({ ...structuredClone(sp), id: sp.id });
    }
  }
  const mine = p.facts || [];
  const ids = new Set(mine.map(f => f.id));
  p.facts = [...mine.map(f => ({ ...f, text: s.facts.find(x => x.id === f.id)?.text ?? f.text })), ...s.facts.filter(f => !ids.has(f.id)).map(f => ({ ...f }))];
}

// Push a book's shared parts back to its series (called on every save).
function pushSeries(p) {
  const s = seriesOf(p);
  if (!s) return;
  const strip = e => { const c = structuredClone(e); delete c.love; delete c.pace; delete c.devChat; delete c.shared; return c; };
  for (const e of p.codex) {
    const i = s.codex.findIndex(x => x.id === e.id);
    if (e.shared) { if (i >= 0) s.codex[i] = strip(e); else s.codex.push(strip(e)); }
    else if (i >= 0) s.codex.splice(i, 1);
  }
  if (p.useSeriesStyle !== false && p.style) s.style = structuredClone(p.style);
  const shared = new Set(p.codex.filter(e => e.shared).map(e => e.id));
  const pairs = (p.layers?.pairs || []).filter(x => x.who.every(id => shared.has(id)));
  if (pairs.length || s.pairs) {
    s.pairs ||= [];
    for (const x of pairs) {
      const v = { id: x.id, who: [...x.who], kind: x.kind, arc: x.arc || '', dynamics: [...(x.dynamics || [])] };
      const i = s.pairs.findIndex(y => y.who.length === x.who.length && y.who.every(id => x.who.includes(id)));
      if (i >= 0) s.pairs[i] = { ...v, id: s.pairs[i].id }; else s.pairs.push(v);
    }
    // A layer deleted in this book (all its people are here and shared) leaves the series too.
    const here = new Set(p.codex.map(e => e.id));
    s.pairs = s.pairs.filter(y => !y.who.every(id => here.has(id) && shared.has(id)) || pairs.some(x => x.who.length === y.who.length && x.who.every(id => y.who.includes(id))));
  }
  // Story facts are universe facts in a series.
  s.facts = (p.facts || []).map(f => ({ id: f.id, text: f.text }));
  saveSeries();
}
hooks.onTouch = pushSeries;

// Replace every reference to one Codex id with another inside a book.
function remapId(p, from, to) {
  for (const a of p.acts) for (const c of a.chapters) {
    for (const o of [c.rel, c.layer, c.relAuto]) if (o?.[from]) { o[to] = o[from]; delete o[from]; }
    for (const sc of c.scenes) if (sc.pov === from) sc.pov = to;
  }
  for (const d of p.drafts || []) for (const a of d.acts) for (const c of a.chapters) for (const sc of c.scenes) if (sc.pov === from) sc.pov = to;
  for (const t of p.threads || []) t.who = (t.who || []).map(x => (x === from ? to : x));
  for (const c of p.corrections || []) if (c.characterId === from) c.characterId = to;
  for (const x of p.layers?.pairs || []) x.who = x.who.map(y => (y === from ? to : y));
  for (const a of p.layers?.arcs || []) a.who = [...new Set(a.who.map(y => (y === from ? to : y)))];
  if (p.lead === from) p.lead = to;
  if (p.loveWishes?.[from]) { p.loveWishes[to] ??= p.loveWishes[from]; delete p.loveWishes[from]; }
}

// Put a book into a series. Entries with the same name as one already in the series become that
// entry, so "Jax" in Book 2 is the same Jax as in Book 1.
export function joinSeries(p, s) {
  p.seriesId = s.id;
  p.bookNo ||= nextBookNo(s, p);
  p.useSeriesStyle ??= true;
  let merged = 0;
  for (const e of [...p.codex]) {
    const same = s.codex.find(x => x.type === e.type && x.name.toLowerCase() === e.name.toLowerCase());
    if (same && same.id !== e.id) {
      remapId(p, e.id, same.id);
      const keep = { love: e.love, pace: e.pace };
      // Keep whichever has more notes.
      const base = (e.description || '').length > (same.description || '').length ? { ...e, id: same.id } : structuredClone(same);
      Object.assign(e, base, keep);
      merged++;
    }
    e.shared = true;
  }
  if (!s.style && p.style) s.style = structuredClone(p.style);
  if (s.facts.length) { const ids = new Set((p.facts || []).map(f => f.id)); p.facts = [...(p.facts || []), ...s.facts.filter(f => !ids.has(f.id))]; }
  pullSeries(p);
  pushSeries(p);
  touch(p);
  return merged;
}

export function leaveSeries(p) {
  p.seriesId = null;
  delete p.fullManuscript;
  p.codex.forEach(e => { delete e.shared; });
  touch(p);
}

// What the AI knows about earlier books in the series.
export function earlierBooks(p) {
  const s = seriesOf(p);
  if (!s) return '';
  const before = booksIn(s).filter(b => b !== p && !b.fullManuscript && (b.bookNo || 0) < (p.bookNo || 0));
  const which = p.fullManuscript ? `This is the full manuscript of the "${s.name}" series, several books in one.` : `This is book ${p.bookNo || 1} of the "${s.name}" series.`;
  if (!before.length) return which;
  return `${which} WHAT HAPPENED IN THE EARLIER BOOKS (stay consistent with it):\n` +
    before.map(b => `- Book ${b.bookNo}, "${b.title}": ${(b.recap || b.premise || 'no recap yet').slice(0, 1800)}`).join('\n');
}

export function recapPrompt(p, scenesText) {
  return {
    system: 'You write series recaps for a novelist: what a later book must remember. Plain, specific, past tense. No preamble.',
    messages: [{ role: 'user', content: `Book: "${p.title}"\n\n${wholeBook(p, { plan: false, talk: false })}\n\nSCENE SUMMARIES, IN ORDER:\n${scenesText}\n\nWrite a recap for the next book in the series, about 250 to 400 words: how each relationship stands at the end, what everyone knows and does not know, secrets, injuries, promises, where everyone lives and works, and any open threads. Use names.` }],
  };
}

export function toastJoined(p, s, merged) {
  toast(`"${p.title}" is now ${p.fullManuscript ? 'in' : `book ${p.bookNo} of`} ${s.name}.${merged ? ` ${merged} matching character${merged === 1 ? '' : 's'} linked to the series.` : ''}`);
}
