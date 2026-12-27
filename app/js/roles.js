// Character roles: what part each person plays in the book, explained in plain words,
// and what the AI should do differently for each one.
//   pov     Main / POV: the main characters, who tell the story (in a one-narrator book: the narrator)
//   main    Main (not narrating): only offered when one narrator tells the whole book
//   second  Secondary main: best friends and the like, who get their own book later
//   villain Villain: with or without a redemption arc (e.redemption: 'yes' | 'no' | '')
//   side    Side: people with a real part to play (a parent, a coach, a professor)
//   bg      Background: teammates, classmates, extras; named, a few lines, kept for later books

export const ROLES = [
  { id: 'pov', label: 'Main / POV', single: 'Narrator', help: 'A main character who tells part of the story. Only these people get chapters from their point of view.' },
  { id: 'main', label: 'Main', help: 'A main character who does not narrate.', singleOnly: true },
  { id: 'second', label: 'Secondary main', help: 'A best friend or sidekick who will get their own book. Gets more page time and a plot of their own, but no point of view in this one.' },
  { id: 'villain', label: 'Villain', help: 'Works against the main characters. You can give them a redemption arc.' },
  { id: 'side', label: 'Side', help: 'Has a real part to play, like a parent, coach or professor.' },
  { id: 'bg', label: 'Background', help: 'Teammates, classmates, the barista: a name and a few lines. Saved for future books.' },
];

// Which role buttons to offer for a narration style ('single' | 'multi' | 'none').
export function rolesFor(pov) {
  return ROLES.filter(r => (r.id === 'pov' ? pov !== 'none' : r.singleOnly ? pov !== 'multi' : true))
    .map(r => ({ ...r, label: r.id === 'pov' && pov === 'single' ? r.single : r.label }));
}
export const roleLabel = (id, pov = 'multi') => (rolesFor(pov).find(r => r.id === id) || ROLES.find(r => r.id === id))?.label || '';

// Short words for AI prompts.
export function roleWords(e) {
  if (e.role === 'pov') return 'main character, POV';
  if (e.role === 'main') return 'main character';
  if (e.role === 'second') return 'secondary main (gets their own book later)';
  if (e.role === 'villain') return e.redemption === 'yes' ? 'villain with a redemption arc' : e.redemption === 'no' ? 'villain, no redemption' : 'villain';
  if (e.role === 'side') return 'side character';
  if (e.role === 'bg') return 'background character';
  return '';
}

// What the AI should do with someone in this role, when they are in a scene or the plan.
export function roleGuide(e) {
  if (e.role === 'second') return `${e.name} is a secondary main who will lead a later book: give them real presence, their own wants and a small plot of their own, and let readers start falling for them, without stealing focus from the main characters. They never tell a scene: we see them through the main characters.`;
  if (e.role === 'villain' && e.redemption === 'yes') return `${e.name} is a villain who will be redeemed: they are dangerous now, but let a crack of humanity show (a reason, a loyalty, a regret) so the later turn feels earned. Never excuse what they do too early.`;
  if (e.role === 'villain') return `${e.name} is a villain: give them a motive that makes sense to them, real menace and intelligence, never a cartoon.`;
  if (e.role === 'bg') return `${e.name} is a background character: keep them brief, but keep their name, look and way of talking consistent with what has already been written.`;
  return '';
}

// For planning prompts: one block on what the roles mean for the plan.
export function rolesForPlanning(p) {
  const chars = p.codex.filter(e => e.type === 'character');
  const second = chars.filter(e => e.role === 'second'), vil = chars.filter(e => e.role === 'villain');
  const lines = [];
  if (second.length) lines.push(`SECONDARY MAINS (${second.map(e => e.name).join(', ')}): each will lead a later book in the series. Give each one a small subplot thread of their own in this book, enough scenes to make readers care, and plant seeds for their own story (a crush, a secret, a wound) without resolving it. Their scenes are told by a main character who is there, never by them.`);
  if (vil.length) lines.push(`VILLAINS: ${vil.map(e => `${e.name}${e.redemption === 'yes' ? ' (redemption arc: show early cracks, a turning point, and earn it)' : e.redemption === 'no' ? ' (no redemption: they stay a villain)' : ''}`).join('; ')}. Each needs a clear motive and pressure on the main characters across the book.`);
  if (chars.some(e => e.role === 'bg')) lines.push('BACKGROUND CHARACTERS appear only in passing (a line, a look, part of a crowd). Never give them a thread.');
  return lines.join('\n');
}
