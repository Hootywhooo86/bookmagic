// Couples: who is with whom. Any two characters can be a couple, not only the lead and a love interest.
// A couple with the lead lives on the love interest (entry.love) and its key is that character's id.
// Every other couple lives in p.layers.pairs, shared with the Layers tab, and its key is the pair's id.
// Stages (chapter.rel), notes (chapter.layer) and wishes (p.loveWishes) are stored under that key.
//
// The plan is built from the relationships, and the relationships can be filled in from a plan. So that this
// never goes in a circle, chapter.relAuto[key] = { stage, note } remembers what was read out of (or made with)
// the plan. Once the author changes one it no longer matches, and counts as theirs. A new plan keeps only theirs.
import { allScenes, htmlToText, uid, regulars } from './store.js';
import { chaptersOf, leadOf, lovers } from './relations.js';
import { dynList } from './dynamics.js';
import { aimsOf, hasWish, wishText } from './chapterwish.js';

export const KINDS = ['Romance', 'Hooking up', 'Falling for each other', 'Rivalry / jealousy', 'Friendship', 'Exes / history', 'Family', 'Group (3 or more)', 'Unspoken tension'];
const LOVE_KINDS = ['Romance', 'Hooking up', 'Falling for each other'];
export const isLoveKind = kind => LOVE_KINDS.includes(kind);

const nameOf = (p, id) => p.codex.find(e => e.id === id)?.name || '?';
const first = n => String(n || '').split(/\s+/)[0];
const sameTwo = (who, a, b) => who.length === 2 && a !== b && who.includes(a) && who.includes(b);

export function ensureLayers(p) {
  p.layers ||= { concept: '', chat: [], pairs: [] };
  p.layers.chat ||= []; p.layers.pairs ||= [];
  // Plans built before couples without the lead had a lane of their own: take them from the romance threads, once.
  if (!p.layers.fromThreads && p.threads?.length) {
    p.layers.fromThreads = true;
    const lead = leadOf(p);
    for (const t of p.threads) {
      const who = [...new Set(t.who || [])];
      if (t.kind !== 'romance' || who.length !== 2 || who.includes(lead?.id) || !who.every(id => p.codex.some(e => e.id === id))) continue;
      if (!p.layers.pairs.some(x => sameTwo(x.who, ...who))) p.layers.pairs.push({ id: uid(), who, kind: 'Romance', arc: t.arc || '', dynamics: [] });
    }
  }
  return p.layers;
}

// Every relationship as one row: the lead with each love interest first, then everyone else.
export function layerRows(p) {
  ensureLayers(p);
  const lead = leadOf(p);
  const main = lovers(p).map(e => ({ key: e.id, who: [lead?.id, e.id].filter(Boolean), kind: 'Romance', arc: e.loveNote || '', main: true, dyn: dynList(e.dynamics), owner: e }));
  const rest = p.layers.pairs.map(x => ({ key: x.id, who: x.who, kind: x.kind, arc: x.arc || '', pair: x, dyn: dynList(x.dynamics), owner: x }));
  return [...main, ...rest].map(r => ({ ...r, label: r.who.map(id => first(nameOf(p, id))).join(' & ') }));
}

export const findCouple = (p, a, b) => layerRows(p).find(r => sameTwo(r.who, a, b));

// Make two people a couple. Returns its row (the one that was there, if they already are one).
export function addCouple(p, a, b, info = {}) {
  const there = findCouple(p, a, b);
  if (there) return there;
  const lead = leadOf(p)?.id;
  if (a === lead || b === lead) {
    p.lead ||= lead; // marking love interests must never change who the lead is
    p.codex.find(e => e.id === (a === lead ? b : a)).love = true;
  } else ensureLayers(p).pairs.push({ id: uid(), who: [a, b], kind: info.kind || 'Romance', arc: info.arc || '', dynamics: info.dynamics || [], pace: info.pace || '' });
  return findCouple(p, a, b);
}

// How the author said each couple's story should go ("Change my plan to match"), one line per couple.
export const wishLines = p => layerRows(p).filter(r => p.loveWishes?.[r.key]).map(r => {
  const w = p.loveWishes[r.key];
  return `- ${r.label}: ${[w.text, w.steps?.length ? `steps in order: ${w.steps.map(s => `${s.stage}${s.how ? ` (${s.how})` : ''}`).join(' > ')}` : 'no love story steps'].filter(Boolean).join('. ')}`;
}).join('\n');

export const hasPlan = p => !!p.planBuilt || allScenes(p).some(x => (x.scene.summary || '').trim());

// What the author decided for a couple in one chapter, without what came from the plan itself.
function authorStep(p, c, key) {
  let stage = c.rel?.[key] || '', note = c.layer?.[key] || '';
  const auto = c.relAuto?.[key];
  if (auto) {
    if (auto.stage === stage) stage = '';
    if (auto.note === note) note = '';
  } else if (stage && (p.timeline || []).some(e => e.love?.key === key && e.love.stage === stage && e.chapterId === c.id)) {
    stage = note = ''; // from before relAuto: only the planner links a stage to a moment
  }
  return { stage, note };
}

// The author's own steps, and what they decided for a whole chapter (wish), each with the chapter it falls in when the book is planned with this many chapters.
// Steps in chapters that already have writing are left out: those chapters stay as they are.
export function fixedSteps(p, chapters) {
  const chs = regulars(chaptersOf(p)); // the prologue and epilogue are planned on their own (endWishes)
  // A map made before the plan may stop short of the last chapter it was made for.
  // Written chapters kept from before the last build sit in front of the plan (p.planStart is its first chapter).
  const start = Math.max(0, chs.findIndex(c => c.id === p.planStart));
  const from = hasPlan(p) ? chs.length - start : Math.max(chs.length, p.layers?.mapFor || 0);
  const place = i => (from === chapters || from < 2 ? Math.min(i + 1, chapters) : 1 + Math.round(i / (from - 1) * (chapters - 1)));
  const rows = layerRows(p).filter(r => r.who.length > 1);
  const out = [];
  chs.forEach((c, i) => {
    if (c.scenes.some(s => htmlToText(s.html).trim())) return;
    for (const r of rows) {
      const x = authorStep(p, c, r.key);
      if (x.stage || x.note) out.push({ key: r.key, who: r.who.map(id => nameOf(p, id)), n: place(Math.max(0, i - start)), ...x });
    }
    if (hasWish(c)) out.push({ key: '', who: [], stage: '', note: wishText(c.wish), wish: c.wish, n: place(Math.max(0, i - start)) });
  });
  // A direction for several chapters in a row, for those that will be planned again.
  for (const a of aimsOf(p)) {
    const at = a.chapters.filter(c => !c.scenes.some(s => htmlToText(s.html).trim())).map(c => chs.indexOf(c)).filter(i => i >= 0).map(i => place(Math.max(0, i - start)));
    if (at.length) out.push({ key: '', who: [], stage: '', note: a.text.trim(), aim: { id: a.id, text: a.text }, n: Math.min(...at), to: Math.max(...at) });
  }
  return out;
}

// What the author decided for a prologue or epilogue, as lines for the planner.
export function endWishes(p, c) {
  const steps = layerRows(p).filter(r => r.who.length > 1).map(r => ({ r, ...authorStep(p, c, r.key) })).filter(x => x.stage || x.note);
  return [hasWish(c) && wishText(c.wish), c.aim?.text.trim() && `The direction for this part of the book: ${c.aim.text.trim()}`, ...steps.map(x => `${x.r.who.map(id => nameOf(p, id)).join(' & ')}${x.stage ? `: ${x.stage}` : ''}${x.note ? `. ${x.note}` : ''}`)].filter(Boolean);
}
// Before it is planned again: keep only what the author decided about the couples in it.
export function dropAutoSteps(p, c) {
  for (const r of layerRows(p)) {
    const x = authorStep(p, c, r.key);
    if (c.rel?.[r.key] && !x.stage) delete c.rel[r.key];
    if (c.layer?.[r.key] && !x.note) delete c.layer[r.key];
    if (c.relAuto) delete c.relAuto[r.key];
  }
}

// Take a relationship off the board. A pair goes with its steps; a love interest is only unmarked.
export function removeCouple(p, row) {
  if (row.main) { row.owner.love = false; return; }
  p.layers.pairs = p.layers.pairs.filter(x => x !== row.pair);
  for (const c of chaptersOf(p)) { if (c.layer) delete c.layer[row.key]; if (c.rel) delete c.rel[row.key]; if (c.relAuto) delete c.relAuto[row.key]; }
  if (p.loveWishes) delete p.loveWishes[row.key];
  // Moments the planner made for them go; the author's own moments stay.
  p.timeline = (p.timeline || []).filter(e => !(e.loveAuto && e.love?.key === row.key));
  const left = new Set(p.timeline.map(e => e.id));
  p.timeline.forEach(e => { if (e.love?.key === row.key) delete e.love; e.after = (e.after || []).filter(id => left.has(id)); });
}

// Put someone else on one side of a couple. Their steps, notes and timeline moments move along.
// Returns the new row, or null when that couple is already there.
export function swapPerson(p, row, side, id) {
  const who = row.who.map((x, i) => (i === side ? id : x));
  if (who[0] === who[1] || findCouple(p, ...who)) return null;
  const lead = leadOf(p)?.id, gone = row.who[side];
  let now;
  if (!row.main && !who.includes(lead)) { row.pair.who = who; now = findCouple(p, ...who); }
  else {
    if (row.main) row.owner.love = false; else p.layers.pairs = p.layers.pairs.filter(x => x !== row.pair);
    now = addCouple(p, ...who, { dynamics: [...row.dyn], pace: row.owner.pace, arc: row.main ? '' : row.arc });
    const move = o => { if (o && row.key in o) { o[now.key] = o[row.key]; delete o[row.key]; } };
    for (const c of chaptersOf(p)) { if (now.main) { delete c.rel?.[now.key]; delete c.layer?.[now.key]; delete c.relAuto?.[now.key]; } move(c.rel); move(c.layer); move(c.relAuto); }
    move(p.loveWishes);
  }
  for (const e of p.timeline || []) if (e.love?.key === row.key) { e.love.key = now.key; e.who = [...new Set((e.who || []).map(x => (x === gone ? id : x)))]; }
  // Their plot thread follows them, so a new plan does not bring the old couple back.
  for (const t of p.threads || []) if (sameTwo(t.who || [], ...row.who)) {
    t.who = t.who.map(x => (x === gone ? id : x));
    t.name = t.name.replaceAll(nameOf(p, gone), nameOf(p, id)).replaceAll(first(nameOf(p, gone)), first(nameOf(p, id)));
  }
  return now;
}

// The couples without the lead, for prompts that list the love interests.
export const otherCouples = p => {
  const rows = layerRows(p).filter(r => !r.main && r.who.length > 1);
  return rows.length ? `OTHER RELATIONSHIPS (between these characters, not with the lead): ${rows.map(r => `${r.who.map(id => nameOf(p, id)).join(' & ')} (${r.kind.toLowerCase()}${r.arc ? `: ${r.arc}` : ''})`).join('; ')}` : '';
};
