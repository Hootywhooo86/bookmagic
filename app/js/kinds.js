// The kinds of moment Bookmagic can look for in books the author loves: nine that suit any story,
// plus the ones that belong to the genre they are writing (picked in setup, or on the Plan page).
import { lovers } from './relations.js';

const has = (list, re) => (list || []).some(x => re.test(x));
const adult = g => !/young adult|middle grade/i.test(g.audience || '');
// Open-door books only. Erotica counts even when no heat level was picked.
const explicit = g => adult(g) && !/^(sweet|warm)$/.test(g.heat || '') && (/^(steamy|spicy)$/.test(g.heat || '') || has(g.genres, /erotica/i));
const several = (g, p) => has(g.flavours, /why choose/i) || lovers(p).length > 2;
const any = (g, re) => has(g.genres, re) || has(g.flavours, re);

// sex: only for adult books, and only used when a steamy scene is written. scene: a longer passage says more than a line.
export const KINDS = [
  { id: 'body', label: '🫀 Body reaction', hint: 'a flush, a catch of breath, hands, a micro-gesture' },
  { id: 'thought', label: '💭 Inner thoughts', hint: 'what goes through their head in the moment' },
  { id: 'emotion', label: '🥀 Feeling shown, not said', hint: 'you feel it without being told the feeling' },
  { id: 'bb', label: '💘 Book boyfriend moment', hint: 'the line or act that makes you swoon' },
  { id: 'tension', label: '⚡ Tension & longing', hint: 'the almost, the wanting, the held breath' },
  { id: 'dialogue', label: '💬 Dialogue & banter', hint: 'how they talk, tease, push back' },
  { id: 'spice', label: '🔥 Touch & heat', hint: 'how touch and desire are written' },
  { id: 'setting', label: '🌙 Senses & setting', hint: 'smell, sound, the room around them' },
  { id: 'rhythm', label: '🎵 Rhythm & pacing', hint: 'short lines, long lines, where it breathes' },

  { id: 'sexone', label: '🛏️ Sex scene, one on one', hint: 'an explicit scene between two people', sex: true, scene: true, fits: explicit,
    look: 'an explicit sex scene between two people: how it is told, how explicit the words are, and how action, talk, thoughts and feeling are mixed' },
  { id: 'sexgroup', label: '🔗 Group sex scene', hint: 'three or more people, and nobody gets forgotten', sex: true, scene: true, fits: (g, p) => explicit(g) && (several(g, p) || has(g.genres, /erotica/i)),
    look: 'an explicit sex scene with three or more people: how each person stays present, who does what with whom, how attention moves from one to the next, how it stays clear who is speaking or touching' },
  { id: 'escalate', label: '📈 How it escalates', hint: 'the steps from the first touch to the peak, and after', sex: true, scene: true, fits: explicit,
    look: 'how a sex scene builds: what comes first, what each step adds, where it slows, teases or pauses, how it turns to the next step, the peak and the aftermath' },
  { id: 'track', label: '👀 Keeping track during sex', hint: 'positions, hands, clothes, who is where', sex: true, scene: true, fits: explicit,
    look: 'how the writer keeps a sex scene physically clear: positions and changes of position, where hands and mouths are, which clothes are on or off, furniture, breath and tiredness, protection and check-ins, so that nothing jumps or contradicts itself' },
  { id: 'share', label: '👑 Sharing & jealousy', hint: 'several love interests, each with his own place', fits: several,
    look: 'several love interests in one story or scene: how each one stays distinct, rivalry, jealousy, sharing, and how the group settles' },
  { id: 'dread', label: '🕯️ Dread & danger', hint: 'when you feel something is wrong', fits: g => any(g, /horror|thriller|dark romance|mafia/i) },
  { id: 'clue', label: '🔎 Clues & suspense', hint: 'secrets, hints and the need to know', fits: g => any(g, /mystery|thriller|crime|suspense/i) },
  { id: 'fight', label: '⚔️ Fights & action', hint: 'fast, clear and you feel every hit', fits: g => any(g, /fantasy|romantasy|science fiction|dystopian|adventure|western|thriller|mafia/i) },
  { id: 'world', label: '🗺️ World slipped in', hint: 'magic, places and rules without a lecture', fits: g => any(g, /fantasy|romantasy|science fiction|dystopian|paranormal|shifter|fae/i) },
  { id: 'period', label: '🕰️ Feel of the time', hint: 'manners, clothes and words of the period', fits: g => any(g, /historical|western/i) },
  { id: 'funny', label: '😂 Funny lines', hint: 'what makes you laugh, and why it lands', fits: g => any(g, /comedy|romcom|cozy/i) },
  { id: 'game', label: '🏆 Games & team life', hint: 'the match, the locker room, the team', fits: g => any(g, /sports/i) },

  { id: 'other', label: 'Something else', hint: '' },
];
export const kindOf = id => KINDS.find(k => k.id === id);
export const kindLabel = id => kindOf(id)?.label || id;

/** The kinds for this book. base: any story. fit: matches its genre. rest: other genres, one click away. */
export function kindsFor(p) {
  const g = p.genre || {};
  const own = KINDS.filter(k => k.fits && (!k.sex || adult(g)));
  return { base: KINDS.filter(k => !k.fits && k.id !== 'other'), fit: own.filter(k => k.fits(g, p)), rest: own.filter(k => !k.fits(g, p)) };
}

// Which kept moments suit the scene being written. sex: 'one', 'group', 'none', or empty when no scene is being written.
export function suits(m, sex) {
  const ks = m.kinds.map(kindOf).filter(Boolean);
  if (!sex || !ks.length || !ks.every(k => k.sex)) return true;
  if (sex === 'none') return false;
  return sex === 'group' || !ks.every(k => k.id === 'sexgroup');
}
export const leads = (m, sex) => (sex === 'one' || sex === 'group') && m.kinds.some(k => kindOf(k)?.sex);
