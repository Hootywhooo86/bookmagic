// What the author decided should happen in one chapter: their own words and their plot points, kept on the
// chapter as chapter.wish = { text, points: [{ id, text }] }. Written on the Plan page (chapterplan.js), and read
// by every AI that plans, chats, writes or checks. No imports, so any module can use it.
const lines = w => (w?.points || []).map(x => x.text.trim()).filter(Boolean);
export const hasWish = c => !!(c?.wish && (c.wish.text.trim() || lines(c.wish).length));
/** One chapter's wish on one line. */
export const wishText = w => [w?.text.trim().replace(/\s*\n+\s*/g, ' '), lines(w).length && `Plot points, in order: ${lines(w).map((x, i) => `${i + 1}) ${x}`).join(' ')}`].filter(Boolean).join(' ');

/** Every chapter the author decided something about, for planning, chatting and checking the whole book. */
export function chapterWishes(p, { except = '' } = {}) {
  const list = p.acts.flatMap(a => a.chapters).map((c, i) => hasWish(c) && c.id !== except && `- C${i + 1} ${c.title}: ${wishText(c.wish)}`).filter(Boolean);
  return list.length ? `WHAT THE AUTHOR DECIDED FOR SINGLE CHAPTERS (this wins over the timeline and older notes):\n${list.join('\n')}` : '';
}

/** For writing or checking a scene in this chapter. */
export function chapterWishBlock(p, chapterId) {
  const c = p.acts.flatMap(a => a.chapters).find(x => x.id === chapterId);
  return hasWish(c) ? `WHAT THE AUTHOR DECIDED FOR THIS CHAPTER (it wins over the timeline and older notes. It covers the whole chapter: this scene shows only its own part, the one in its beats):\n${wishText(c.wish)}` : '';
}
