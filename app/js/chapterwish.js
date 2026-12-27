// What the author decided should happen in one chapter: their own words and their plot points, kept on the
// chapter as chapter.wish = { text, points: [{ id, text }] }. Written on the Plan page (chapterplan.js), and read
// by every AI that plans, chats, writes or checks. No imports, so any module can use it.
// A direction for several chapters in a row (stretch.js) is kept on each of them as chapter.aim = { id, text }, so it
// stays right when chapters are moved, deleted or put in a draft.
const lines = w => (w?.points || []).map(x => x.text.trim()).filter(Boolean);
export const hasWish = c => !!(c?.wish && (c.wish.text.trim() || lines(c.wish).length));
/** One chapter's wish on one line. */
export const wishText = w => [w?.text.trim().replace(/\s*\n+\s*/g, ' '), lines(w).length && `Plot points, in order: ${lines(w).map((x, i) => `${i + 1}) ${x}`).join(' ')}`].filter(Boolean).join(' ');

/** The directions for several chapters, in story order: [{ id, text, chapters, from, to }]. from and to count every part, from 1. */
export function aimsOf(p) {
  const out = new Map();
  p.acts.flatMap(a => a.chapters).forEach((c, i) => {
    if (!c.aim?.text.trim()) return;
    if (!out.has(c.aim.id)) out.set(c.aim.id, { ...c.aim, chapters: [], from: i + 1 });
    const x = out.get(c.aim.id); x.chapters.push(c); x.to = i + 1;
  });
  return [...out.values()];
}
const aimsText = p => { const l = aimsOf(p); return l.length ? `THE DIRECTION THE AUTHOR GAVE FOR SEVERAL CHAPTERS IN A ROW (this wins over the timeline and older notes; what they decided for a single chapter wins over it):\n${l.map(x => `- C${x.from}${x.to > x.from ? ` to C${x.to}` : ''}: ${x.text.trim().replace(/\s*\n+\s*/g, ' ')}`).join('\n')}` : ''; };

/** Every chapter the author decided something about, for planning, chatting and checking the whole book. */
export function chapterWishes(p, { except = '' } = {}) {
  const list = p.acts.flatMap(a => a.chapters).map((c, i) => hasWish(c) && c.id !== except && `- C${i + 1} ${c.title}: ${wishText(c.wish)}`).filter(Boolean);
  return [aimsText(p), list.length && `WHAT THE AUTHOR DECIDED FOR SINGLE CHAPTERS (this wins over the timeline and older notes):\n${list.join('\n')}`].filter(Boolean).join('\n\n');
}

/** For writing or checking a scene in this chapter. */
export function chapterWishBlock(p, chapterId) {
  const chs = p.acts.flatMap(a => a.chapters), c = chs.find(x => x.id === chapterId);
  const aim = c?.aim && aimsOf(p).find(x => x.id === c.aim.id);
  const direction = aim ? `THE DIRECTION THE AUTHOR GAVE FOR ${aim.chapters.length} CHAPTERS IN A ROW (this one is number ${aim.chapters.indexOf(c) + 1} of them. Show only this scene's own part, the one in its beats; leave the rest for its own chapter):\n${aim.text.trim()}` : '';
  return [direction, hasWish(c) ? `WHAT THE AUTHOR DECIDED FOR THIS CHAPTER (it wins over the timeline and older notes. It covers the whole chapter: this scene shows only its own part, the one in its beats):\n${wishText(c.wish)}` : ''].filter(Boolean).join('\n\n');
}
