// The made-up book on the front page. Nothing here is saved.
export const idFor = name => 'p-' + encodeURIComponent(name).replace(/%/g, '_');
const person = (name, description, role) => ({ id: idFor(name), type: 'character', name, aliases: [], track: true, description, role, voiceNotes: '', voiceSample: '' });
const cast = [
  person('Rosa Vega', 'She has long black hair and brown skin. New in town, and done with hockey players. She thinks.', 'pov'),
  person('Jax Miller', 'Blond, tattooed, team captain. Talks too much when he is nervous.', 'pov'),
  person('Rook Adler', 'Dark hair, beard. The goalie. Says about nine words a day.', 'main'),
  person('Callum Reid', 'Red hair and glasses. Keeps the stats, and everyone\'s secrets.', 'side'),
  person('Victor Crane', 'Silver hair. Owns the arena and wants the land under it.', 'villain'),
];
const CHAPTERS = [
  ['Move-in day', 'Rosa hauls her whole life onto campus. Jax offers to help and drops the box marked FRAGILE.', 0],
  ['Last call', 'Rosa takes a job at the bar where the team drinks. Rook leaves a tip and no name.', 0],
  ['Game day', 'Jax plays the best hockey of his life because Rosa is watching. So is Victor Crane.', 1],
  ['The cabin', 'Snowed in at a cabin in the mountains, Rook finally tells Rosa why he stopped talking.', 0],
  ['Under the lights', 'The winter ball. Callum has the proof, Victor has the microphone, and Rosa has had enough.', 0],
];
export function book(title, people, chapters, genre) {
  return { id: 'front-page-' + title, title, author: '', genre, codex: people, acts: [{ id: 'act', title: 'Act I', chapters: chapters.map(([t, summary, pov], i) => ({ id: 'c' + i, title: t, scenes: [{ id: 's' + i, title: t, summary, pov: people[pov]?.id, status: 'Idea', words: 0, html: '' }] })) }] };
}
export const demoBook = () => book('Home Ice', cast, CHAPTERS.map(([t, s, p], i) => [`Chapter ${i + 1}: ${t}`, s, p]), { genres: ['Romance'], flavours: ['Sports romance', 'Dark romance'] });
/** A one-chapter book from what a visitor typed. */
export const visitorBook = (names, what) => book('Your book', names.slice(0, 6).map(n => person(n, '', 'main')), [['Chapter 1', what, 0]]);
