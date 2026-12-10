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
// More triggers for romance and erotica, including group scenes and the run-up to sex.
STEAMY.push(/\bkiss(es|ed|ing)? (down|along) (her|his|my) (neck|throat|body|stomach)\b/, /\bpins? (her|him|me) (to|against)\b/, /\bpinned (her|him|me)\b/, /\bslid (his|her) hand (up|under|down)\b/, /\bunder (her|his|my) (skirt|shirt|dress)\b/,
  /\bshirt off\b/, /\bpulls? (her|his|my) (shirt|dress|top) (off|over)\b/, /\bon (her|his|my) knees\b/, /\bspread (her|my) (legs|thighs)\b/, /\bfuck/, /\bdick\b/, /\bpussy\b/, /\bcondom/, /\blube\b/,
  /\bbetween them\b/, /\bboth of them\b/, /\ball (three|four|five) of them\b/, /\bshared? her\b/, /\btake turns\b/, /\bspit[- ]?roast/, /\bwatch(es|ed|ing)? (him|them) (touch|kiss|take)\b/,
  /\bshower together\b/, /\bbath together\b/, /\bgood girl\b/, /\bbeg for\b/, /\baroused?\b/, /\bneed you\b/, /\bplease,? (don't stop|more)\b/, /\bhookup\b/, /\bhook up\b/, /\bfirst night together\b/);
SLOW.push(/\bbanter(ed|ing)? with heat\b/, /\bhe (smirk|grin)s?\b/, /\bhis jaw (tightened|clenched)\b/, /\bdon't look at (him|her|me) like that\b/, /\bforbidden\b/, /\bshouldn't want\b/,
  /\bpretend(ed|ing)? (not to|it doesn't)\b/, /\btoo aware\b/, /\bachingly\b/, /\bslow dance\b/, /\bfake dat/, /\bone bed\b/, /\bonly one bed\b/, /\bforced proximity\b/, /\bstuck together\b/, /\bclose call\b/);
ROMANCE.push(/\bchoose (you|me|us|them)\b/, /\bpick (one|me)\b/, /\bour girl\b/, /\bclaim(ed|s)? (her|him|me)\b/, /\bbelong (with|to)\b/, /\bdon't leave\b/, /\bcome home\b/,
  /\bgroveling\b/, /\bgrovel/, /\bkissed (her|my) forehead\b/, /\bwiped (her|my) tears\b/, /\bmorning after\b/, /\bbreakfast in bed\b/, /\bdate night\b/, /\bproposal\b/, /\bpropos(e|ed)\b/, /\bmarry\b/);
FIGHT.push(/\bsucker punch/, /\bswung\b/, /\btackl/, /\bheadbutt/, /\belbow(ed)? (him|her)\b/, /\bbroke (his|her) (nose|jaw|arm)\b/, /\bcrash(ed|es)? into\b/, /\brival (pack|gang|crew)\b/, /\bfangs?\b/, /\bambushed\b/, /\bbar fight\b/, /\bcar chase\b/);
DARK.push(/\bstalker\b/, /\bobsessive\b/, /\bcage\b/, /\bcollar(ed)?\b/, /\blocked (in|up)\b/, /\bdrugged\b/, /\bblackmail/, /\bthreat(en)?/, /\bhunt(ed|ing)? (her|him|me)\b/, /\bpunishment\b/, /\bvillain/, /\bmafia\b/, /\bcartel\b/, /\bbratva\b/, /\bdon't scream\b/, /\bno one will hear\b/);

// Your own trigger words (AI settings > Setting the mood): comma or new-line separated words or phrases.
const ownCache = { key: '', lists: {} };
function ownLists() {
  const w = state.settings.moodWords || {};
  const key = JSON.stringify(w);
  if (ownCache.key !== key) {
    ownCache.key = key; ownCache.lists = {};
    for (const [m, text] of Object.entries(w)) {
      ownCache.lists[m] = String(text || '').split(/[,\n]/).map(x => x.trim().toLowerCase()).filter(Boolean)
        .map(x => new RegExp('\\b' + x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+') + '\\b'));
    }
  }
  return ownCache.lists;
}
const withOwn = (mood, list) => { const own = ownLists()[mood]; return own?.length ? list.concat(own) : list; };
export const MOOD_WORD_MODES = [['slow', '🕯 Slow burn'], ['romance', '💕 Romance'], ['spicy', '🔥 Steamy'], ['action', '⚔ Action'], ['dark', '🖤 Dark'], ['draft', 'Banter']];

const COOL = [/\bmeeting\b/, /\binvestigat/, /\bplan(s|ning)?\b/, /\bfamily dinner\b/, /\bbanter\b/, /\bjoke/, /\bfunny\b/, /\bfriends?\b/, /\bwork\b/, /\bclue\b/];

const count = (list, t) => list.reduce((n, re) => n + ((t.match(new RegExp(re.source, 'g')) || []).length), 0);

// mood: 'draft' (Banter), 'slow', 'romance', 'spicy', 'action', 'dark'
// What's next counts most (your direction), then the last few paragraphs (where the scene is right
// now), then the beats (the whole scene's plan, which matters most before much is written).
export function readMood({ beats = '', direction = '', recent = '' }) {
  const dir = direction.toLowerCase(), plan = beats.toLowerCase();
  const STEAMY_ = withOwn('spicy', STEAMY), FIGHT_ = withOwn('action', FIGHT), SLOW_ = withOwn('slow', SLOW), DARK_ = withOwn('dark', DARK), ROMANCE_ = withOwn('romance', ROMANCE), COOL_ = withOwn('draft', COOL);
  const near = recent.slice(-700).toLowerCase(), earlier = recent.slice(-1800, -700).toLowerCase();
  const planW = recent.trim().length < 300 ? 2 : 1;
  const score = list => count(list, dir) * 3 + count(list, near) * 2 + count(list, plan) * planW + count(list, earlier);
  // Your direction says what comes next, so when it clearly points somewhere, follow it.
  const d = { spicy: count(STEAMY_, dir), action: count(FIGHT_, dir), slow: count(SLOW_, dir), dark: count(DARK_, dir), romance: count(ROMANCE_, dir) };
  const dTop = Object.entries(d).sort((x, y) => y[1] - x[1]);
  if (dTop[0][1] >= 2 && dTop[0][1] > dTop[1][1]) return { mood: dTop[0][0], score: dTop[0][1] * 3 };
  if (dir.trim() && dTop[0][1] === 0 && count(COOL_, dir) > 0) return { mood: 'draft', score: count(COOL_, dir) };
  const s = { spicy: score(STEAMY_), action: score(FIGHT_), slow: score(SLOW_), dark: score(DARK_), romance: score(ROMANCE_) };
  const cool = count(COOL_, dir) * 3 + count(COOL_, plan) + count(COOL_, near);
  const need = { spicy: 4, action: 5, slow: 4, dark: 5, romance: 4 };
  const ranked = Object.entries(s).sort((x, y) => y[1] - x[1]);
  const [top, val] = ranked[0], second = ranked[1][1];
  // Steamy wins ties with slow burn (kissing is in both); otherwise the leader must be clearly ahead.
  if (val >= need[top] && (val > second * 1.2 || (top === 'spicy' && val >= second))) return { mood: top, score: val };
  if (val <= 2 && (cool > 0 || dir.trim() || plan.trim())) return { mood: 'draft', score: cool };
  return null; // not sure: leave it as it is
}

export const MOOD_NAMES = { draft: 'Banter', slow: 'Slow burn', romance: '💕 Romance', spicy: '🔥 Steamy', action: '⚔ Action', dark: '🖤 Dark' };
