// What the book still needs before the AI can write it well. One list, used by the "Ready to write" bar (readybar.js),
// the red * marks and the pop-up on "Write my book" (guide.js), so they never disagree.
// "Must" is only what the writing AI (prompts.js) would otherwise make up: genre and heat, how the story is told and by
// whom, what is planned for the scene, who the main people are, how the tellers sound, and how each couple's story goes.
// Everything the author already typed counts, wherever they typed it. Nothing here changes the book.
//   p.ready = { scope: 'next' | 'book', skip: { [key]: true } }   skip: "not for this book"
import { allScenes, chapterSaid, htmlToText } from './store.js';
import { mentionsIn } from './codex.js';
import { hasPlan, isLoveKind, layerRows } from './couples.js';
import { chaptersOf, leadOf } from './relations.js';
import { povCast, povStyle, writingTeller } from './pov.js';
import { hasWish, wishText } from './chapterwish.js';
import { isLoveStory } from './guide.js';

export const NEXT = 3; // how many chapters "the next few" are
const some = v => !!String(v || '').trim();
const first = n => String(n || '').trim().split(/\s+/)[0];
const blank = s => !(s.words > 0) && !htmlToText(s.html).trim();
export const andList = l => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);

// ---------- what counts as filled in ----------
const keptTraits = e => (e.refs || []).flatMap(r => (r.traits || []).filter(t => !t.out));
/** Anything at all the AI can read about who this is. */
export const hasNotes = e => some(e.description) || some(e.manner) || !!e.docs?.length || (e.interview || []).some(x => some(x.a)) || keptTraits(e).length > 0 || (e.refs || []).some(r => some(r.as));
const hasVoice = e => some(e.voiceSample) || some(e.voiceNotes) || keptTraits(e).some(t => t.part === 'voice');
/** The people whose missing notes would show on the page. */
export const isMain = (p, e) => ['pov', 'main', 'second', 'villain'].includes(e.role) || !!e.love || e === leadOf(p);
/** Is it written anywhere how this couple's story goes? */
export function coupleTold(p, r) {
  const w = p.loveWishes?.[r.key], all = r.who.map(id => p.codex.find(e => e.id === id)).filter(Boolean);
  const together = text => all.length > 1 && mentionsIn(all.map(e => ({ ...e, track: true })), text || '').length === all.length;
  return some(r.arc) || some(w?.text) || !!w?.steps?.length
    || chaptersOf(p).some(c => c.rel?.[r.key] || some(c.layer?.[r.key]))
    || together(p.layers?.concept)
    || (p.layers?.arcs || []).some(a => r.who.every(id => a.who?.includes(id)) && (some(a.text) || a.points?.some(x => some(x.text))));
}
/** Nobody is picked to tell the story, and the scene cards don't say either. */
export function noTellers(p) {
  if (povStyle(p) === 'none' || povCast(p).length || !p.codex.some(e => e.type === 'character')) return false;
  const planned = allScenes(p).filter(x => some(x.scene.summary));
  return !planned.length || planned.some(x => !x.scene.pov);
}

export const scopeOf = p => (p.ready?.scope === 'book' ? 'book' : 'next');
export const isSkipped = (p, key) => !!p.ready?.skip?.[key];

/**
 * { scope, chapters, must, better, skipped }. chapters: the ones looked at, [{ ch, said, needs }].
 * An item: { key, page, label, short, why, chapters: [ids; none = every chapter], ... }. only: look at just these chapters.
 */
export function readiness(p, { scope = scopeOf(p), only = null } = {}) {
  const chs = chaptersOf(p), open = chs.filter(c => c.scenes.some(s => blank(s)));
  const work = only ? chs.filter(c => only.includes(c.id)) : scope === 'book' ? open : open.slice(0, NEXT);
  const near = !!only || scope !== 'book'; // people are only needed once they turn up
  const must = [], better = [], skipped = [];
  const put = (list, x) => { x = { chapters: [], ...x }; (isSkipped(p, x.key) ? skipped : list).push(x); };
  if (!chs.length || !work.length) return { scope, chapters: [], must, better, skipped };

  const planned = hasPlan(p), told = povStyle(p) !== 'none';
  const cast = p.codex.filter(e => e.type === 'character'), narrators = povCast(p);
  // Who is in each chapter, by its cards and by what the author wants in it.
  const here = new Map(work.map(c => {
    const text = [...c.scenes.map(s => `${s.title}\n${s.summary}`), hasWish(c) ? wishText(c.wish) : ''].join('\n');
    const who = new Set(mentionsIn(cast, text));
    const tell = new Set(told ? c.scenes.filter(s => blank(s)).map(s => writingTeller(p, s)).filter(Boolean) : []);
    // Nothing planned yet: the tellers will be in it.
    if (told && !c.scenes.some(s => some(s.summary))) narrators.forEach(e => tell.add(e));
    tell.forEach(e => who.add(e));
    return [c.id, { who, tell, text }];
  }));
  const inChapters = test => work.filter(c => test(here.get(c.id))).map(c => c.id);

  // ---- every chapter needs these ----
  const g = p.genre || {};
  if (!g.genres?.length && !g.flavours?.length) put(must, { key: 'genre', page: 'plan', label: 'Your genre', short: 'your genre', why: 'Every scene is written for the readers of your genre.' });
  else if (!g.heat && g.genres?.some(x => /romance|romantasy/i.test(x)) && !g.genres.includes('Erotica')) put(must, { key: 'heat', page: 'plan', label: 'How spicy it gets', short: 'the heat level', why: 'Without it the AI has to guess when to close the door.' });
  if (!p.narration?.style) put(must, { key: 'told', page: 'plan', label: 'How it\'s told: "I" or "she", past or present', short: 'how it\'s told', why: 'Otherwise it can change from one scene to the next.' });
  if (!cast.length) put(must, { key: 'people', page: 'codex', label: 'Your main characters', short: 'your characters', why: 'Add at least the people the story is about.' });
  else if (noTellers(p)) put(must, { key: 'teller', page: 'plan', label: 'Who tells the story', short: 'who tells the story', why: 'Nobody is picked, so the AI may give anybody a chapter.' });
  const rows = layerRows(p).filter(r => r.who.length > 1);
  if (cast.length > 1 && !rows.length && isLoveStory(p)) put(must, { key: 'couples', page: 'love', label: 'Who is with whom', short: 'who is with whom', why: 'It is a love story, and no couple is picked yet.' });

  // ---- the plan ----
  const about = some(p.premise) || some(p.keyMoments) || some(p.layers?.concept);
  if (!about) put(planned ? better : must, { key: 'story', page: 'plan', label: 'What your book is about', short: 'what the book is about', why: planned ? 'A few lines on the Story map keep every scene pointed the same way.' : 'The plan is built from this. A few loose lines are enough.' });
  if (!planned) put(must, { key: 'plan', page: 'plan', label: 'The plan', short: 'a plan', why: about ? 'You have told it enough to begin. Press Build my plan on the Story map, then change what you like.' : 'Built for you from what you told it, once the parts above are there.' });
  else for (const c of work) {
    const said = chapterSaid(chs, c), Said = said[0].toUpperCase() + said.slice(1);
    const empty = c.scenes.filter(s => blank(s) && !some(s.summary));
    if (empty.length) put(must, { key: `cards:${c.id}`, page: 'plan', chapters: [c.id], ch: c, label: `${Said}: ${empty.length === c.scenes.length ? 'what happens in it' : `what happens in ${andList(empty.slice(0, 3).map(s => `"${s.title}"`))}`}`, short: 'what happens in it', draft: 'cards',
      why: hasWish(c) ? 'You wrote what you want in it. The scene cards are still empty, and the AI writes from those.' : 'An empty scene card is skipped when the book is written.' });
    const lost = told && c.scenes.filter(s => blank(s) && some(s.summary) && !writingTeller(p, s));
    if (lost?.length && !noTellers(p)) put(must, { key: `pov:${c.id}`, page: 'plan', chapters: [c.id], ch: c, scenes: lost, label: `${Said}: who tells ${andList(lost.slice(0, 3).map(s => `"${s.title}"`))}`, short: 'who tells it', draft: narrators.length ? 'pov' : '', why: 'The AI only uses a character\'s voice when it knows the scene is theirs.' });
  }

  // ---- the people ----
  const ids = (e, part = 'who') => inChapters(x => x[part].has(e));
  for (const e of cast.filter(e => e.role !== 'bg')) {
    const at = ids(e), tells = ids(e, 'tell'), name = first(e.name);
    if (near && !at.length) continue;
    const main = isMain(p, e), page = `codex/${e.id}`;
    if (!hasNotes(e)) put(main ? must : better, { key: `about:${e.id}`, page, entry: e, chapters: near ? at : [], label: `Who ${e.name} is`, short: `who ${name} is`, draft: 'text', why: main ? 'Nothing is written about them, so the AI would make them up.' : 'They are in your plan, with no notes yet.' });
    const teller = told && (tells.length || narrators.includes(e));
    if (!hasVoice(e) && (main || teller)) put(teller ? must : better, { key: `voice:${e.id}`, page, entry: e, chapters: near ? (teller && tells.length ? tells : at) : [], label: `How ${e.name} sounds`, short: `${name}'s voice`, draft: 'text', why: teller ? 'They tell part of the story, and need to sound like nobody else in it.' : 'Gives their lines a sound of their own.' });
    if (main && hasNotes(e) && !some(e.manner) && !keptTraits(e).some(t => ['mannerisms', 'reactions'].includes(t.part))) put(better, { key: `manner:${e.id}`, page, entry: e, chapters: near ? at : [], label: `${e.name}'s mannerisms`, draft: 'text', why: 'The small habits and reactions that make somebody feel real.' });
    if (e.role === 'villain' && !(p.layers?.arcs || []).some(a => a.who?.includes(e.id))) put(better, { key: `arc:${e.id}`, page: 'layers', label: `${e.name}'s storyline`, why: 'What they want and what they do about it, chapter after chapter.' });
  }
  for (const r of rows.filter(r => r.main || isLoveKind(r.kind))) {
    const who = r.who.map(id => cast.find(e => e.id === id));
    const at = inChapters(x => who.every(e => x.who.has(e)));
    if (near && !at.length) continue;
    if (!coupleTold(p, r)) put(must, { key: `love:${r.key}`, page: 'love', row: r, chapters: near ? at : [], label: `How ${r.label}'s story goes`, short: `${r.label}'s story`, draft: 'text', why: 'Where they start and where they end up. Without it the AI writes them as strangers.' });
    if (!r.dyn.length) put(better, { key: `dyn:${r.key}`, page: 'love', row: r, label: `${r.label}'s dynamic`, why: 'Keeps this couple from flirting and fighting like all the others.' });
  }

  // ---- never missing, only nicer ----
  const text = [...here.values()].map(x => x.text).join('\n');
  for (const e of mentionsIn(p.codex.filter(e => e.type !== 'character' && !some(e.description) && !e.docs?.length), text)) put(better, { key: `about:${e.id}`, page: `codex/${e.id}`, entry: e, label: `What ${e.name} is like`, draft: 'text', why: 'It is named in your plan, with no notes yet.' });
  if (rows.length && !some(p.layers?.concept)) put(better, { key: 'concept', page: 'layers', label: 'How all the relationships fit together', why: 'Who is jealous of whom, and what one couple does to another.' });
  const st = p.style || {};
  if (![st.houseRules, st.sheet, st.writing, st.formula].some(some) && !st.sources?.length) put(better, { key: 'style', page: 'style', label: 'Your style', why: 'House rules, or a book you love, so it sounds like you.' });
  if (isLoveStory(p) && !st.ladders?.length) put(better, { key: 'ladder', page: 'style', label: 'A tension ladder', why: 'How slowly the tension builds, step by step, from a book you love.' });

  const chapters = work.map(ch => ({ ch, said: chapterSaid(chs, ch), needs: must.filter(x => !x.chapters.length || x.chapters.includes(ch.id)) }));
  // The first chapter first, so one chapter gets ready before the next is started. What every chapter needs comes before all.
  const place = x => (x.chapters.length ? work.findIndex(c => c.id === x.chapters[0]) : -1);
  if (near) must.sort((a, b) => place(a) - place(b));
  return { scope, chapters, must, better, skipped };
}

/** For reading: the same job in several chapters is one line. Every item keeps its keys in "keys". */
export function grouped(items) {
  const out = [];
  for (const x of items) {
    const kind = x.ch && x.key.split(':')[0], same = kind && out.find(y => y.kind === kind);
    if (!same) { out.push({ ...x, kind, keys: [x.key], all: [x] }); continue; }
    same.keys.push(x.key); same.all.push(x);
  }
  return out;
}
