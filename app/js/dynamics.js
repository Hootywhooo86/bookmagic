// Relationship dynamics: each love interest has his own (enemies to lovers, student / teacher,
// father figure…), and so does each layer between the others. They are set in setup and on the
// Relationships and Layers pages, and travel with a shared character to the next book in a series.
import { esc } from './app.js';

export const DYNAMICS = [
  'Friends to lovers', 'Enemies to lovers', 'Rivals to lovers', 'Strangers to lovers', 'Student / teacher', 'Classmates',
  'Father figure (not related)', 'Protector / bodyguard', 'Forbidden', 'Second chance', 'Childhood friends', "Brother's best friend",
  'Boss / employee', 'Age gap', 'Grumpy x sunshine', 'Fake dating', 'Forced proximity', 'Slow burn', 'Instant attraction', 'Touch her and die',
];

// What each dynamic feels like on the page, so the AI writes them differently.
const HINTS = {
  'friends to lovers': 'comfort, in-jokes and history; the turn is noticing the familiar in a new way, and the fear of losing the friendship',
  'enemies to lovers': 'friction and barbs that slowly carry heat; respect is earned before trust; the turn must be earned on the page, never sudden',
  'rivals to lovers': 'competition and one-upping, grudging admiration, wanting to win and wanting him',
  'strangers to lovers': 'curiosity and discovery; every small thing learned about each other matters',
  'student / teacher': 'a power imbalance and a line they should not cross; attraction shows in restraint, rules, stolen moments and the risk of being caught',
  'classmates': 'peers in the same everyday world: shared classes, gossip, banter, being seen together',
  'father figure (not related)': 'steady, protective and guiding; care shown through acts of service, rules for her safety, quiet pride in her; never written as blood family',
  'protector / bodyguard': 'he notices threats before she does; tension between keeping her safe and her freedom',
  'forbidden': 'the cost of being found out hangs over every touch',
  'second chance': 'old wounds and what has changed; the past keeps surfacing',
  'childhood friends': 'shared memories and old roles they have to grow out of',
  "brother's best friend": 'loyalty to someone else gets in the way; secrecy',
  'boss / employee': 'power and professionalism versus want',
  'age gap': 'different life stages; he is sure of himself, she surprises him',
  'grumpy x sunshine': 'he is hard on everyone and soft only for her; she gets under his guard',
  'fake dating': 'pretending in public, confusion in private about what is real',
  'forced proximity': 'no escape from each other; small shared spaces',
  'slow burn': 'tension builds over many chapters before anything happens',
  'instant attraction': 'the spark is there from the first look; the obstacle is everything else',
  'touch her and die': 'fiercely possessive and protective of her with other people',
};

export const dynList = x => (Array.isArray(x) ? x : String(x || '').split(',')).map(s => s.trim()).filter(Boolean);

// "enemies to lovers (friction and barbs that…)" for the AI.
export function dynText(list, { hints = true } = {}) {
  const l = dynList(list);
  if (!l.length) return '';
  return l.map(d => { const h = hints && HINTS[d.toLowerCase()]; return h ? `${d} (${h})` : d; }).join('; ');
}

// A text box with suggestions; several dynamics separated by commas.
export function dynInput(attrs, list, placeholder = 'Dynamic, e.g. Enemies to lovers') {
  return `<input class="field xs dyn-in" list="dyn-list" ${attrs} value="${esc(dynList(list).join(', '))}" placeholder="${esc(placeholder)}" title="The dynamic of this relationship. Pick from the list or type your own; separate several with commas.">`;
}
export const dynDatalist = () => `<datalist id="dyn-list">${DYNAMICS.map(d => `<option value="${esc(d)}">`).join('')}</datalist>`;

// Tap-to-pick chips (used in setup).
export function dynChips(attr, list) {
  const on = dynList(list).map(s => s.toLowerCase());
  const custom = dynList(list).filter(d => !DYNAMICS.some(x => x.toLowerCase() === d.toLowerCase()));
  return `<div class="chips-pick dyn-chips">${[...DYNAMICS, ...custom].map(d => `<button class="pick ${on.includes(d.toLowerCase()) ? 'on' : ''}" ${attr}="${esc(d)}">${esc(d)}</button>`).join('')}</div>`;
}

export function toggleDyn(list, d) {
  const l = dynList(list);
  return l.some(x => x.toLowerCase() === d.toLowerCase()) ? l.filter(x => x.toLowerCase() !== d.toLowerCase()) : [...l, d];
}
