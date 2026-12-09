// Auto mood: reads where the scene is heading (beats, your direction, the last few paragraphs)
// and picks Banter, Slow burn or Steamy, so the right AI writes the next part.
// Runs on this device with word lists: free, instant, no credits.
import { state } from './app.js';

export const AUTO_MODES = [
  { id: 'auto', label: 'Full auto', hint: 'Switches the AI by itself when the mood changes, and tells you.' },
  { id: 'suggest', label: 'One-tap suggestion', hint: 'Shows a suggestion; one tap switches.' },
  { id: 'off', label: 'Off', hint: 'Only you switch, with the toolbar button.' },
];
export const autoMode = () => state.settings.autoMood || 'suggest';

const STEAMY = [
  /\bnaked\b/, /\bnude\b/, /\bundress(es|ed|ing)?\b/, /\bstrip(s|ped|ping)?\b/, /\bunbutton/, /\bunzip/, /\bbra\b/, /\bpanties\b/, /\bunderwear\b/, /\bboxers\b/,
  /\bthrust/, /\bmoan/, /\bgroan/, /\bgasp(s|ed|ing)? (his|her) name/, /\bgrind/, /\barch(es|ed|ing)? (her|his|into)/, /\bstraddl/,
  /\bnipples?\b/, /\bbreasts?\b/, /\bcock\b/, /\bshaft\b/, /\bclit/, /\bwet(ness)?\b/, /\bhard length\b/, /\berection\b/, /\bbetween (her|his|my) (thighs|legs)\b/,
  /\borgasm/, /\bclimax/, /\bcame\b/, /\bcum\b/, /\bcomes? undone\b/, /\bhis mouth on (her|my)\b/, /\binside (her|him|me)\b/,
  /\bsex\b/, /\bsex scene\b/, /\bsmut\b/, /\bspicy\b/, /\bsteamy\b/, /\bexplicit\b/, /\bopen[- ]door\b/, /\bfirst time together\b/, /\bsleep(s|ing)? together\b/, /\bmake love\b/, /\bmaking love\b/,
  /\bthreesome\b/, /\bfoursome\b/, /\bshare (her|him)\b/, /\bin bed\b/, /\btake (her|him) to bed\b/, /\btongue\b/, /\bhickey\b/,
];
const SLOW = [
  /\blong(s|ed|ing)\b/, /\bache(s|d)?\b/, /\byearn/, /\btension\b/, /\bslow[- ]burn\b/, /\bpining\b/, /\bpine(s|d)?\b/,
  /\balmost kiss/, /\bnearly kiss/, /\balmost touch/, /\bwanted to (kiss|touch)\b/, /\bwant(s|ed)? to kiss\b/, /\bfirst kiss\b/, /\bkiss(es|ed)?\b/,
  /\bhis eyes (on|lingered|dropped|darkened)/, /\bher eyes (on|lingered|dropped)/, /\blinger/, /\bstare[sd]?\b/, /\bgaze\b/, /\blooked at (her|him) like\b/,
  /\bbreath (caught|hitched)\b/, /\bheart (raced|pounded|stuttered|skipped)\b/, /\bpulse\b/, /\bshiver/, /\bblush/, /\bflush(ed)?\b/, /\bbutterflies\b/,
  /\bbrush(es|ed)? (of )?(his|her) (fingers|hand|arm)\b/, /\bhis hand on (her|my) (back|waist|arm)\b/, /\bclose enough to\b/, /\btoo close\b/,
  /\bjealous/, /\bflirt/, /\bchemistry\b/, /\battract/, /\bcrush\b/, /\bfalling for\b/, /\bfeelings for\b/, /\bdate\b/, /\bdance(s|d)? with\b/, /\bromantic\b/, /\bintimate\b/, /\bunresolved\b/,
];
const FIGHT = [
  /\bfight(s|ing)?\b/, /\bbattle\b/, /\bbrawl/, /\bambush/, /\battack(s|ed|ing)?\b/, /\bpunch/, /\bkick(s|ed)?\b/, /\bstab/, /\bslash/, /\bswing(s)? (at|the)\b/,
  /\bsword/, /\bblade\b/, /\bknife\b/, /\bdagger/, /\bgun\b/, /\bpistol/, /\brifle/, /\bshot\b/, /\bshoot/, /\bfired?\b/, /\bbullet/,
  /\bblood\b/, /\bbleed/, /\bwound/, /\bbruise/, /\bbroken (rib|nose|arm)/, /\bdodge/, /\bduck(s|ed)?\b/, /\bparr(y|ied)/, /\bgrapple/, /\bchoke/,
  /\bchase\b/, /\bescape\b/, /\bkill(s|ed)?\b/, /\bthug/, /\bgang\b/, /\bfistfight/, /\bshootout/, /\bwar\b/, /\bcombat/, /\bviolen/,
];
const COOL = [/\bmeeting\b/, /\binvestigat/, /\bplan(s|ning)?\b/, /\bfamily dinner\b/, /\bbanter\b/, /\bjoke/, /\bfunny\b/, /\bfriends?\b/, /\bwork\b/, /\bclue\b/];

const count = (list, t) => list.reduce((n, re) => n + ((t.match(new RegExp(re.source, 'g')) || []).length), 0);

// mood: 'draft' (Banter), 'slow', 'spicy', 'action'
export function readMood({ beats = '', direction = '', recent = '' }) {
  const ahead = `${direction} ${beats}`.toLowerCase();
  const back = recent.slice(-1500).toLowerCase();
  const hot = count(STEAMY, ahead) * 2 + count(STEAMY, back);
  const warm = count(SLOW, ahead) * 2 + count(SLOW, back);
  const cool = count(COOL, ahead);
  const fight = count(FIGHT, ahead) * 2 + count(FIGHT, back);
  if (hot >= 4 && hot >= fight) return { mood: 'spicy', score: hot };
  if (fight >= 5 && fight > warm) return { mood: 'action', score: fight };
  if (warm >= 4 && warm > hot) return { mood: 'slow', score: warm };
  if (hot + warm + fight <= 1 && (cool > 0 || ahead.trim())) return { mood: 'draft', score: cool };
  return null; // not sure: leave it as it is
}

export const MOOD_NAMES = { draft: 'Banter', slow: 'Slow burn', spicy: '🔥 Steamy', action: '⚔ Action' };
