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
  /\bflirt/, /\bchemistry\b/, /\battract/, /\bcrush\b/, /\bfalling for\b/, /\bfeelings for\b/, /\bdate\b/, /\bdance(s|d)? with\b/, /\bromantic\b/, /\bintimate\b/, /\bunresolved\b/,
];
const FIGHT = [
  /\bfight(s|ing)?\b/, /\bbattle\b/, /\bbrawl/, /\bambush/, /\battack(s|ed|ing)?\b/, /\bpunch/, /\bkick(s|ed)?\b/, /\bstab/, /\bslash/, /\bswing(s)? (at|the)\b/,
  /\bsword/, /\bblade\b/, /\bknife\b/, /\bdagger/, /\bgun\b/, /\bpistol/, /\brifle/, /\bshot\b/, /\bshoot/, /\bfired?\b/, /\bbullet/,
  /\bblood\b/, /\bbleed/, /\bwound/, /\bbruise/, /\bbroken (rib|nose|arm)/, /\bdodge/, /\bduck(s|ed)?\b/, /\bparr(y|ied)/, /\bgrapple/, /\bchoke/,
  /\bchase\b/, /\bescape\b/, /\bkill(s|ed)?\b/, /\bthug/, /\bgang\b/, /\bfistfight/, /\bshootout/, /\bwar\b/, /\bcombat/, /\bviolen/,
];
const DARK = [
  /\btortur/, /\binterrogat/, /\bcaptiv/, /\bcaptor/, /\bhostage/, /\bkidnap/, /\babduct/, /\bprisoner\b/, /\bchained\b/, /\bchains\b/, /\bshackle/, /\brestrain/, /\btied (up|to)\b/,
  /\bcell\b/, /\bdungeon/, /\bbasement\b/, /\bdread\b/, /\bterror/, /\bterrified\b/, /\bhelpless/, /\bmanipulat/, /\bgaslight/, /\btrauma/, /\bnightmare/,
  /\bscream(s|ed|ing)?\b/, /\bbeg(s|ged|ging)?\b/, /\bbreak (her|him|them)\b/, /\bbroken\b/, /\bpunish/, /\bcruel/, /\bmenac/, /\bobsess/, /\bstalk/, /\bpsycholog/, /\bmind games\b/, /\bdark\b/,
];
const ROMANCE = [
  /\bi love you\b/, /\bin love\b/, /\bconfess/, /\badmit(s|ted)? (he|she|they) (love|care|want)/, /\bjealous/, /\bpossessive\b/, /\baftercare\b/, /\bafterwards?\b/,
  /\bheld (her|him|me)\b/, /\bholds? (her|him|me)\b/, /\bholding (her|him|me)\b/, /\bcomfort/, /\breassur/, /\btender/, /\bvulnerab/, /\bcried\b/, /\bcry(ing)?\b/, /\btears?\b/,
  /\bapolog/, /\bi'm sorry\b/, /\bforgive/, /\bheartbr/, /\bmissed (you|her|him)\b/, /\bmiss you\b/, /\bpromise/, /\bcherish/, /\bsafe with\b/, /\bprotect(s|ed|ive)?\b/,
  /\bbook boyfriend\b/, /\bsweet\b/, /\bforehead kiss/, /\bcuddl/, /\bwakes? up (next to|beside)\b/, /\bmeans? everything\b/, /\bemotional\b/, /\bfeelings\b/, /\breconcil/, /\bmake up\b/,
];
const COOL = [/\bmeeting\b/, /\binvestigat/, /\bplan(s|ning)?\b/, /\bfamily dinner\b/, /\bbanter\b/, /\bjoke/, /\bfunny\b/, /\bfriends?\b/, /\bwork\b/, /\bclue\b/];

const count = (list, t) => list.reduce((n, re) => n + ((t.match(new RegExp(re.source, 'g')) || []).length), 0);

// mood: 'draft' (Banter), 'slow', 'romance', 'spicy', 'action', 'dark'
// What's next counts most (your direction), then the last few paragraphs (where the scene is right
// now), then the beats (the whole scene's plan, which matters most before much is written).
export function readMood({ beats = '', direction = '', recent = '' }) {
  const dir = direction.toLowerCase(), plan = beats.toLowerCase();
  const near = recent.slice(-700).toLowerCase(), earlier = recent.slice(-1800, -700).toLowerCase();
  const planW = recent.trim().length < 300 ? 2 : 1;
  const score = list => count(list, dir) * 3 + count(list, near) * 2 + count(list, plan) * planW + count(list, earlier);
  // Your direction says what comes next, so when it clearly points somewhere, follow it.
  const d = { spicy: count(STEAMY, dir), action: count(FIGHT, dir), slow: count(SLOW, dir), dark: count(DARK, dir), romance: count(ROMANCE, dir) };
  const dTop = Object.entries(d).sort((x, y) => y[1] - x[1]);
  if (dTop[0][1] >= 2 && dTop[0][1] > dTop[1][1]) return { mood: dTop[0][0], score: dTop[0][1] * 3 };
  if (dir.trim() && dTop[0][1] === 0 && count(COOL, dir) > 0) return { mood: 'draft', score: count(COOL, dir) };
  const s = { spicy: score(STEAMY), action: score(FIGHT), slow: score(SLOW), dark: score(DARK), romance: score(ROMANCE) };
  const cool = count(COOL, dir) * 3 + count(COOL, plan) + count(COOL, near);
  const need = { spicy: 4, action: 5, slow: 4, dark: 5, romance: 4 };
  const ranked = Object.entries(s).sort((x, y) => y[1] - x[1]);
  const [top, val] = ranked[0], second = ranked[1][1];
  // Steamy wins ties with slow burn (kissing is in both); otherwise the leader must be clearly ahead.
  if (val >= need[top] && (val > second * 1.2 || (top === 'spicy' && val >= second))) return { mood: top, score: val };
  if (val <= 2 && (cool > 0 || dir.trim() || plan.trim())) return { mood: 'draft', score: cool };
  return null; // not sure: leave it as it is
}

export const MOOD_NAMES = { draft: 'Banter', slow: 'Slow burn', romance: '💕 Romance', spicy: '🔥 Steamy', action: '⚔ Action', dark: '🖤 Dark' };
