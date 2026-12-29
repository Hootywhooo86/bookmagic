// Story calendar: puts the book on a real calendar, so things happen at the right time of year.
// Off for every book until the author switches it on, so a spin-off with nothing to do with school
// never sees it. Each chapter gets a date; packs of real-world dates (semesters, holidays, sport
// seasons) say what is going on and when. A free on-device check warns when a chapter mentions
// something out of season (a Halloween party in September, a hockey game in July) or when the
// dates run backwards. The AI is told the date and what's going on whenever it writes.
import { state, $, esc, touch, toast } from './app.js';
import { uid, specialOf, chapterTags, htmlToText, tagReader } from './store.js';
import { completeText, parseJsonLoose, pickModel } from './ai.js';
import { bookSystem, wholeBook } from './prompts.js';
import { chaptersOf } from './relations.js';
import { fold } from './fold.js';

const C = () => (state.ui.cal ||= {});
const DAY = 864e5;

// ---------- dates (all in UTC, stored as YYYY-MM-DD) ----------
export const parseDate = s => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? new Date(s + 'T00:00:00Z') : null);
export const isoDate = d => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * DAY);
const daysBetween = (a, b) => Math.round((b - a) / DAY);
export const niceDate = (d, { year = true, weekday = true } = {}) => d.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: weekday ? 'short' : undefined, month: 'short', day: 'numeric', year: year ? 'numeric' : undefined });
const longDate = d => d.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

function easter(y) { // Anonymous Gregorian algorithm
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(y, month - 1, day));
}
// The nth weekday (0 = Sunday) of a month; n = -1 is the last one.
function nthWeekday(y, month, weekday, n) {
  if (n < 0) { const last = new Date(Date.UTC(y, month, 0)); return addDays(last, -((last.getUTCDay() - weekday + 7) % 7)); }
  const first = new Date(Date.UTC(y, month - 1, 1));
  return addDays(first, (weekday - first.getUTCDay() + 7) % 7 + (n - 1) * 7);
}
// A date spec: "10-31", "nth:11:4:4" (4th Thursday of November), "easter"; "@-1" moves it by days.
export function resolveSpec(spec, y) {
  const [base, off] = String(spec || '').split('@');
  let d = null;
  if (/^\d{2}-\d{2}$/.test(base)) d = new Date(Date.UTC(y, Number(base.slice(0, 2)) - 1, Number(base.slice(3))));
  else if (base.startsWith('nth:')) { const [, m, w, n] = base.split(':').map(Number); d = nthWeekday(y, m, w, n); }
  else if (base === 'easter') d = easter(y);
  if (!d || isNaN(d)) return null;
  return off ? addDays(d, Number(off)) : d;
}
// Every real stretch of time a rule covers, for the years around a range.
function windows(rule, y0, y1) {
  const out = [];
  for (let y = y0 - 1; y <= y1 + 1; y++) {
    const a = resolveSpec(rule.from, y);
    let b = resolveSpec(rule.to || rule.from, y);
    if (!a || !b) continue;
    if (b < a) b = resolveSpec(rule.to, y + 1);
    out.push([a, b]);
  }
  return out;
}
const overlaps = (rule, lo, hi) => windows(rule, lo.getUTCFullYear(), hi.getUTCFullYear()).some(([a, b]) => a <= hi && b >= lo);
const covering = (rule, d) => windows(rule, d.getUTCFullYear(), d.getUTCFullYear()).find(([a, b]) => a <= d && b >= d);
function nextStart(rule, d) {
  const ws = windows(rule, d.getUTCFullYear(), d.getUTCFullYear() + 1).filter(([a]) => a > d).sort((x, y) => x[0] - y[0]);
  return ws[0]?.[0] || null;
}
function lastEnd(rule, d) {
  const ws = windows(rule, d.getUTCFullYear() - 1, d.getUTCFullYear()).filter(([, b]) => b < d).sort((x, y) => y[1] - x[1]);
  return ws[0]?.[1] || null;
}
function describeWindow(rule, year = 2025) {
  const [a, b] = windows(rule, year, year).find(([x]) => x.getUTCFullYear() === year) || [];
  if (!a) return '';
  const f = d => niceDate(d, { year: false, weekday: false });
  return +a === +b ? f(a) : `${f(a)} to ${f(b)}`;
}

// ---------- ready-made packs (typical US dates; every one can be changed) ----------
// kind: 'term' = a semester (shows "week 3 of ..."), 'season' = going on for a while, 'day' = one event.
// words: if a chapter mentions one of these outside every window that lists it, the check warns.
export const PACKS = [
  { id: 'uni', name: 'University year (US semesters)', who: false, what: 'Move-in, fall and spring semesters, midterms, homecoming, Thanksgiving break, finals, winter break, spring break, graduation, summer.', rules: [
    { name: 'Move-in and welcome week', from: '08-16', to: '08-27', kind: 'season', words: ['move-in', 'move in day', 'welcome week', 'freshman orientation', 'orientation week'] },
    { name: 'Fall semester', from: '08-25', to: '12-19', kind: 'term', words: [] },
    { name: 'Labor Day', from: 'nth:9:1:1', to: 'nth:9:1:1', kind: 'day', words: ['labor day'] },
    { name: 'Homecoming (one weekend somewhere in here)', from: '09-15', to: '11-05', kind: 'season', words: ['homecoming'], note: 'Usually one weekend in late September or October; check your school.' },
    { name: 'Fall midterms', from: '09-29', to: '10-31', kind: 'season', words: ['midterm', 'midterms'] },
    { name: 'Thanksgiving break', from: 'nth:11:4:4@-3', to: 'nth:11:4:4@3', kind: 'season', words: ['thanksgiving break'] },
    { name: 'Fall finals', from: '12-05', to: '12-19', kind: 'season', words: ['finals week', 'final exam', 'final exams'] },
    { name: 'Winter break', from: '12-15', to: '01-18', kind: 'season', words: ['winter break', 'christmas break'] },
    { name: 'Spring semester', from: '01-12', to: '05-12', kind: 'term', words: [] },
    { name: 'Spring midterms', from: '02-20', to: '03-20', kind: 'season', words: ['midterm', 'midterms'] },
    { name: 'Spring break', from: '03-01', to: '03-31', kind: 'season', words: ['spring break'], note: 'One week in March at most schools.' },
    { name: 'Spring finals', from: '04-24', to: '05-16', kind: 'season', words: ['finals week', 'final exam', 'final exams'] },
    { name: 'Graduation', from: '05-01', to: '06-10', kind: 'season', words: ['graduation', 'commencement'] },
    { name: 'Summer break', from: '05-08', to: '08-24', kind: 'season', words: ['summer break', 'summer vacation'] },
  ] },
  { id: 'holidays', name: 'Holidays and parties (US)', who: false, what: 'Halloween, Thanksgiving and Friendsgiving, Christmas, New Year\'s Eve, Valentine\'s Day, Mardi Gras, St. Patrick\'s Day, Easter, the Fourth of July.', rules: [
    { name: 'Halloween (parties often the weekend before)', from: '10-23', to: '11-01', kind: 'day', words: ['halloween', 'trick-or-treat', 'trick or treat'] },
    { name: 'Thanksgiving', from: 'nth:11:4:4@-10', to: 'nth:11:4:4@3', kind: 'day', words: ['thanksgiving', 'friendsgiving'], note: 'Fourth Thursday of November. Friendsgiving is usually the week or two before.' },
    { name: 'Christmas', from: '12-24', to: '12-26', kind: 'day', words: ['christmas eve', 'christmas morning', 'christmas day'] },
    { name: 'New Year\'s Eve', from: '12-31', to: '01-01', kind: 'day', words: ['new year\'s eve', 'new years eve', 'new year\'s day'] },
    { name: 'Valentine\'s Day', from: '02-12', to: '02-15', kind: 'day', words: ['valentine\'s day', 'valentines day'] },
    { name: 'Mardi Gras', from: 'easter@-52', to: 'easter@-47', kind: 'day', words: ['mardi gras', 'fat tuesday'] },
    { name: 'St. Patrick\'s Day', from: '03-14', to: '03-17', kind: 'day', words: ['st. patrick\'s', 'st patrick\'s', 'saint patrick\'s', 'st. paddy\'s', 'st paddy\'s'] },
    { name: 'Easter', from: 'easter@-2', to: 'easter@1', kind: 'day', words: ['easter'] },
    { name: 'Fourth of July', from: '07-03', to: '07-05', kind: 'day', words: ['fourth of july', '4th of july', 'independence day'] },
  ] },
  { id: 'hockey', name: 'College hockey (NCAA Division I)', who: true, what: 'Summer training, preseason practice, games from the first weekend of October, conference tournaments in March, the NCAA tournament and the Frozen Four in April.', rules: [
    { name: 'Hockey off-season (summer training, no games)', from: '04-13', to: '09-20', kind: 'season', words: [] },
    { name: 'Hockey preseason practice and exhibitions', from: '09-21', to: 'nth:10:5:1@-1', kind: 'season', words: ['exhibition game'] },
    { name: 'Hockey games (opening weekend to the Frozen Four)', from: 'nth:10:5:1@-7', to: 'nth:4:4:2@2', kind: 'season', words: ['hockey game', 'puck drop', 'faceoff', 'face-off', 'power play', 'penalty box', 'third period', 'overtime goal', 'hat trick'], note: 'Regular season opens the first weekend of October (Oct 2, 2026). Teams knocked out of their conference tournament are done by mid-March.' },
    { name: 'Conference tournaments', from: '03-06', to: '03-23', kind: 'season', words: ['conference tournament', 'conference final', 'conference championship'] },
    { name: 'NCAA tournament regionals', from: '03-25', to: '03-31', kind: 'season', words: ['ncaa tournament', 'regional final'] },
    { name: 'Frozen Four', from: 'nth:4:4:2', to: 'nth:4:4:2@2', kind: 'season', words: ['frozen four'], note: 'Second week of April (April 8 and 10, 2027).' },
  ] },
  { id: 'football', name: 'College football', who: true, what: 'Summer workouts, fall camp in August, the season from late August, conference title games, bowls and the playoff, spring game in April.', rules: [
    { name: 'Football fall camp', from: '07-28', to: '08-28', kind: 'season', words: ['fall camp', 'two-a-days', 'training camp'] },
    { name: 'Football season', from: '08-22', to: '12-08', kind: 'season', words: ['football game', 'kickoff', 'tailgate', 'tailgating', 'touchdown', 'game day'] },
    { name: 'Bowl games and playoff', from: '12-12', to: '01-22', kind: 'season', words: ['bowl game', 'playoff game', 'national championship game'] },
    { name: 'Spring practice and spring game', from: '03-01', to: '04-30', kind: 'season', words: ['spring game'] },
  ] },
  { id: 'basketball', name: 'College basketball', who: true, what: 'Practice from late September, games from early November, conference tournaments and March Madness to early April.', rules: [
    { name: 'Basketball preseason practice', from: '09-22', to: 'nth:11:1:1@-1', kind: 'season', words: ['midnight madness'] },
    { name: 'Basketball games', from: 'nth:11:1:1@-10', to: '04-08', kind: 'season', words: ['basketball game', 'tip-off', 'tipoff', 'buzzer beater', 'buzzer-beater'] },
    { name: 'March Madness', from: '03-15', to: '04-08', kind: 'season', words: ['march madness', 'sweet sixteen', 'elite eight', 'final four'] },
  ] },
  { id: 'weather', name: 'Seasons and weather (northern US)', who: false, what: 'Snow, fall leaves, pool and beach days. Skip this if your school is somewhere warm.', rules: [
    { name: 'Snow is possible', from: '11-01', to: '04-15', kind: 'season', words: ['snow', 'snowing', 'snowfall', 'snowball', 'blizzard', 'snowstorm'] },
    { name: 'Fall leaves', from: '09-20', to: '11-20', kind: 'season', words: ['falling leaves', 'autumn leaves', 'fall leaves', 'leaves were changing', 'leaf-peeping'] },
    { name: 'Warm enough to swim outside', from: '05-15', to: '09-20', kind: 'season', words: ['pool party', 'beach day', 'lake day'] },
  ] },
];

// ---------- the book's calendar ----------
export function ensureCalendar(p) {
  p.calendar ||= { on: false, start: '', setting: '', school: '', packs: {}, rules: [], ok: [] };
  const c = p.calendar;
  c.packs ||= {}; c.rules ||= []; c.ok ||= [];
  return c;
}
export const calendarOn = p => !!p.calendar?.on;

function addPack(p, id, who = '') {
  const c = ensureCalendar(p);
  const pack = PACKS.find(x => x.id === id);
  if (!pack || c.packs[id]) return;
  c.packs[id] = { who };
  for (const r of pack.rules) c.rules.push({ id: uid(), pack: id, ...r, words: [...r.words] });
}
function removePack(p, id) {
  const c = ensureCalendar(p);
  delete c.packs[id];
  c.rules = c.rules.filter(r => r.pack !== id);
}
const packLabel = (p, id) => {
  const pack = PACKS.find(x => x.id === id);
  const who = p.calendar?.packs?.[id]?.who;
  return id === 'school' ? (p.calendar.school || 'Your school') : id === 'mine' ? 'Your own dates' : `${pack?.name || id}${who ? ` (${who})` : ''}`;
};

// When each chapter happens. A chapter with no date sits between the chapters around it.
export function chapterSpans(p) {
  const chs = chaptersOf(p);
  const start = parseDate(p.calendar?.start);
  const own = chs.map(c => { const a = parseDate(c.date); const b = parseDate(c.dateEnd); return a ? [a, b && b >= a ? b : a] : null; });
  return chs.map((ch, i) => {
    if (own[i]) return { ch, i, lo: own[i][0], hi: own[i][1], dated: true };
    // A prologue can be years earlier or later, so it says nothing about the chapters after it, and they say nothing about it.
    if (specialOf(ch) === 'prologue') return { ch, i, lo: null, hi: null, dated: false };
    let lo = start, hi = null;
    for (let j = i - 1; j >= 0 && specialOf(chs[j]) !== 'prologue'; j--) if (own[j]) { lo = own[j][1]; break; }
    for (let j = i + 1; j < chs.length; j++) if (own[j]) { hi = own[j][0]; break; }
    return { ch, i, lo, hi, dated: false };
  });
}

// What's going on around a date, from the book's rules.
function goingOn(p, d) {
  const c = ensureCalendar(p);
  const now = [], soon = [], past = [];
  for (const r of c.rules) {
    const w = covering(r, d);
    const label = r.pack && r.pack !== 'mine' && r.pack !== 'uni' && r.pack !== 'holidays' && r.pack !== 'weather' && c.packs[r.pack]?.who ? `${r.name} (${c.packs[r.pack].who})` : r.name;
    if (w) {
      if (r.kind === 'term') now.push(`${label}, week ${Math.floor(daysBetween(w[0], d) / 7) + 1}`);
      else if (r.kind === 'day') now.push(`${label} is today or this weekend`);
      else now.push(label);
      continue;
    }
    if (r.kind === 'term') continue;
    const n = nextStart(r, d);
    if (n && daysBetween(d, n) <= 45) soon.push({ label, days: daysBetween(d, n) });
    const l = lastEnd(r, d);
    if (l && daysBetween(l, d) <= 10 && r.kind === 'day') past.push(label);
  }
  soon.sort((a, b) => a.days - b.days);
  const inDays = n => n <= 1 ? 'tomorrow' : n < 14 ? `in ${n} days` : `in ${Math.round(n / 7)} weeks`;
  return { now, soon: soon.slice(0, 5).map(s => `${s.label} ${inDays(s.days)}`), past };
}

// ---------- the free check ----------
const chapterText = (p, ch) => [ch.title, ...ch.scenes.flatMap(s => [s.title, s.summary, htmlToText(s.html || '')]),
  ...(p.timeline || []).filter(e => e.chapterId === ch.id).map(e => e.text)].join('\n').toLowerCase();
const wordRe = w => new RegExp(`(^|[^a-z])${w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z])`);

export function calendarIssues(p) {
  if (!calendarOn(p)) return [];
  const c = ensureCalendar(p);
  const spans = chapterSpans(p);
  const out = [];
  let prev = null;
  for (const s of spans) {
    if (s.dated && prev && s.lo < prev.lo) out.push({ key: `back:${s.ch.id}`, chapterId: s.ch.id, text: `${s.ch.title} (${niceDate(s.lo)}) is dated before ${prev.ch.title} (${niceDate(prev.lo)}). If it's a flashback, press "It's fine".` });
    if (s.dated && specialOf(s.ch) !== 'prologue') prev = s;
    if (!s.lo || !s.hi) continue;
    const text = chapterText(p, s.ch);
    const byWord = new Map();
    for (const r of c.rules) for (const w of r.words || []) if (w.trim()) (byWord.get(w.toLowerCase()) || byWord.set(w.toLowerCase(), []).get(w.toLowerCase())).push(r);
    const flagged = new Set();
    for (const [w, rules] of byWord) {
      if (!wordRe(w).test(text)) continue;
      if (rules.some(r => overlaps(r, s.lo, s.hi))) continue;
      const r = rules[0];
      if (flagged.has(r.name)) continue;
      flagged.add(r.name);
      const when = s.dated ? (+s.lo === +s.hi ? niceDate(s.lo) : `${niceDate(s.lo)} to ${niceDate(s.hi)}`) : `somewhere between ${niceDate(s.lo)} and ${niceDate(s.hi)}`;
      out.push({ key: `word:${s.ch.id}:${w}`, chapterId: s.ch.id, text: `${s.ch.title} mentions "${w}", but it's set ${when}. ${r.name}: ${rules.map(x => describeWindow(x)).filter(Boolean).join(' or ')}.` });
    }
  }
  return out.filter(x => !c.ok.includes(x.key));
}

// ---------- what the AI is told ----------
export function calendarBlock(p, chapterId) {
  if (!calendarOn(p)) return '';
  const spans = chapterSpans(p);
  const s = spans.find(x => x.ch.id === chapterId);
  if (s && !s.lo && specialOf(s.ch) === 'prologue') return 'STORY CALENDAR: this book follows a real calendar, but the prologue has no date yet and may be set at another time. Do not name a date or season unless the beats do.';
  if (!s || !s.lo) return '';
  const c = p.calendar;
  const d = s.dated ? s.lo : s.lo;
  const when = s.dated ? `${longDate(s.lo)}${+s.hi !== +s.lo ? ` to ${longDate(s.hi)}` : ''}` : `somewhere after ${longDate(s.lo)}${s.hi ? ` and before ${longDate(s.hi)}` : ''}`;
  const g = goingOn(p, d);
  const prevDated = spans.slice(0, s.i).reverse().find(x => x.dated && specialOf(x.ch) !== 'prologue');
  const nextDated = spans.slice(s.i + 1).find(x => x.dated);
  return [`STORY CALENDAR (this book follows a real calendar; keep everything true to the date):`,
    `This chapter happens: ${when}.`,
    c.setting || c.school ? `Where: ${[c.school, c.setting].filter(Boolean).join(', ')}.` : '',
    prevDated && prevDated !== s ? `The previous dated chapter was ${longDate(prevDated.lo)}${s.dated ? ` (${daysBetween(prevDated.hi, s.lo)} days earlier)` : ''}.` : '',
    nextDated ? `The next dated chapter is ${longDate(nextDated.lo)}.` : '',
    g.now.length ? `Going on now: ${g.now.join('; ')}.` : '',
    g.soon.length ? `Coming up: ${g.soon.join('; ')}.` : '',
    g.past.length ? `Just happened: ${g.past.join('; ')}.` : '',
    `Nothing may happen outside its real season (no games out of season, no holiday before its date, no exams in the wrong weeks). Weather, daylight, clothes and the mood on campus must fit the date and place. When time passes, say so in a way that matches these dates.`,
  ].filter(Boolean).join('\n');
}

export function calendarForPlanning(p) {
  if (!calendarOn(p)) return '';
  const c = p.calendar;
  const spans = chapterSpans(p).filter(s => s.dated);
  return [`STORY CALENDAR: the book follows a real calendar${c.start ? ` starting ${longDate(parseDate(c.start))}` : ''}${c.school || c.setting ? ` (${[c.school, c.setting].filter(Boolean).join(', ')})` : ''}. Put every event at a time of year when it can really happen.`,
    'Real dates to respect:\n' + c.rules.filter(r => r.words?.length || r.kind === 'term').map(r => `- ${r.name}: ${describeWindow(r)}${r.note ? ` (${r.note})` : ''}`).join('\n'),
    spans.length ? 'Chapter dates so far:\n' + spans.map(s => `- ${s.ch.title}: ${niceDate(s.lo)}`).join('\n') : ''].filter(Boolean).join('\n');
}

// A short tag for the Write page: "Fri, Sep 12, 2025".
export function chapterDateLabel(p, chapterId) {
  if (!calendarOn(p)) return '';
  const s = chapterSpans(p).find(x => x.ch.id === chapterId);
  if (!s?.dated) return '';
  return +s.lo === +s.hi ? niceDate(s.lo) : `${niceDate(s.lo, { year: false })} to ${niceDate(s.hi)}`;
}

// ---------- AI helpers ----------
const rulesText = p => ensureCalendar(p).rules.map(r => `- ${r.name}: ${describeWindow(r)}${r.note ? ` (${r.note})` : ''}`).join('\n');
const chaptersText = (p, withText = false, tags = chapterTags(chaptersOf(p))) => chapterSpans(p).map(s => `[${tags[s.i]}] ${s.ch.title}${s.dated ? ` — dated ${isoDate(s.lo)}${+s.hi !== +s.lo ? ' to ' + isoDate(s.hi) : ''}` : ' — no date yet'}: ${s.ch.scenes.map(x => x.summary || (withText ? htmlToText(x.html || '').slice(0, 500) : '')).filter(Boolean).join(' ').slice(0, withText ? 900 : 400)}`).join('\n');

async function suggestDates(p, rerender) {
  const c = ensureCalendar(p);
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  const chs = chaptersOf(p);
  const chapterOf = tagReader(chs);
  const redo = chs.every(ch => parseDate(ch.date));
  if (redo && !confirm('Every chapter already has a date. Let the AI suggest new dates for all of them?')) return;
  C().busy = 'dates'; rerender();
  try {
    const out = await completeText({ settings: state.settings, task: 'chat', maxTokens: 3000,
      system: bookSystem(p, 'You are a continuity planner who places a novel\'s chapters on a real calendar. Reply with JSON only.'),
      messages: [{ role: 'user', content: `The book starts on ${c.start || '(pick a sensible start date)'}.${c.school || c.setting ? ` Setting: ${[c.school, c.setting].filter(Boolean).join(', ')}.` : ''}\n\nREAL DATES TO RESPECT:\n${rulesText(p)}\n\n${wholeBook(p, { plan: false })}\n\nCHAPTERS (keep any date already given):\n${chaptersText(p)}\n\nGive every chapter a date in story order, so each event lands when it can really happen (games in season, parties on the right holiday, exams in exam weeks).${chaptersOf(p).some(c => specialOf(c)) ? ' A prologue can be set long before or after Chapter 1, and an epilogue some time after the last chapter: go by what happens in them.' : ''} Leave sensible gaps; a chapter may span a few days. "chapter" is its tag. Reply exactly like: {"chapters":[{"chapter":"C1","date":"YYYY-MM-DD","end":"YYYY-MM-DD or empty","why":"one short line"}]}` }] });
    const list = parseJsonLoose(out)?.chapters || [];
    let n = 0;
    for (const it of list) {
      const ch = chs.find(c => c.id === chapterOf(it.chapter ?? it.n));
      if (!ch || !parseDate(it.date) || (!redo && parseDate(ch.date))) continue;
      ch.date = it.date; ch.dateEnd = parseDate(it.end) ? it.end : ''; n++;
    }
    touch(p);
    toast(n ? `Dated ${n} chapter${n === 1 ? '' : 's'}. Change any date below.` : 'The AI did not send back any dates. Try again.');
  } catch (e) { toast(e.message, 'error'); }
  C().busy = null; rerender();
}

async function aiCheck(p, rerender) {
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  C().busy = 'check'; rerender();
  const chapterOf = tagReader(chaptersOf(p));
  try {
    const out = await completeText({ settings: state.settings, task: 'chat', maxTokens: 3000,
      system: bookSystem(p, 'You are a sharp continuity editor who checks a novel against the real calendar and real-world schedules (school terms, holidays, sports seasons, weather, daylight). Reply with JSON only.'),
      messages: [{ role: 'user', content: `${wholeBook(p, { plan: false })}\n\nCHAPTERS:\n${chaptersText(p, true)}\n\nFind every place where the timing does not work: an event out of its real season, a holiday on the wrong date, a sport played when it isn't in season (including real practice and game schedules), exams or breaks in the wrong weeks, weather or daylight wrong for the date and place, "two weeks later" that doesn't match the dates, characters in two places at once, or too little time for something to happen. Only real problems. For each give the chapter tag, the problem in one sentence, and a fix in one sentence.\n\nReply exactly like: {"problems":[{"chapter":"C3","problem":"...","fix":"..."}]}` }] });
    const list = parseJsonLoose(out)?.problems || [];
    const chs = chaptersOf(p);
    C().ai = list.map(x => ({ ch: chs.find(c => c.id === chapterOf(x.chapter))?.title || x.chapter || '', problem: x.problem, fix: x.fix }));
    C().aiFor = p.id;
    if (!list.length) toast('The AI found no timing problems.');
  } catch (e) { toast(e.message, 'error'); }
  C().busy = null; rerender();
}

async function lookUpSchool(p, rerender) {
  const c = ensureCalendar(p);
  const school = ($('#cal-school')?.value || c.school || '').trim();
  if (!school) { toast('Type your school\'s name first (a real one, or the one it\'s based on).'); return; }
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  c.school = school;
  const sports = Object.keys(c.packs).filter(k => ['hockey', 'football', 'basketball'].includes(k));
  C().busy = 'school'; rerender();
  try {
    const out = await completeText({ settings: state.settings, task: 'chat', maxTokens: 2500,
      system: 'You know US and Canadian university academic calendars and college sports schedules. Reply with JSON only.',
      messages: [{ role: 'user', content: `School: ${school}.${sports.length ? ` Sports that matter: ${sports.join(', ')}.` : ''}\n\nGive this school's typical academic year as precisely as you know it: semester or quarter starts and ends, move-in, fall break, homecoming, midterms, Thanksgiving break, finals, winter break, spring break, graduation${sports.length ? `, and for its ${sports.join(' and ')} team${sports.length > 1 ? 's' : ''}: conference, when practice starts, first game, conference tournament, postseason` : ''}. Also say whether it snows there and in which months. Use month-day dates (MM-DD). Name the semester rules with the word "semester" or "quarter".\n\nReply exactly like: {"setting":"city, state; one line about the climate","rules":[{"name":"...","from":"MM-DD","to":"MM-DD","kind":"term|season|day","words":["words that only make sense in this window"],"note":"short"}]}` }] });
    const j = parseJsonLoose(out) || {};
    const rules = (j.rules || []).filter(r => r.name && /^\d{2}-\d{2}$/.test(r.from || ''));
    if (!rules.length) throw new Error('The AI did not send back a calendar. Try again, or try a different model.');
    c.rules = c.rules.filter(r => r.pack !== 'school');
    c.packs.school = { who: '' };
    for (const r of rules) c.rules.push({ id: uid(), pack: 'school', name: r.name, from: r.from, to: /^\d{2}-\d{2}$/.test(r.to || '') ? r.to : r.from, kind: ['term', 'season', 'day'].includes(r.kind) ? r.kind : 'season', words: (r.words || []).map(String).filter(Boolean), note: r.note || '' });
    if (j.setting && !c.setting) c.setting = j.setting;
    touch(p);
    toast(`Added ${rules.length} dates for ${school}. AI memory can be a year out of date, so check them against the school's own calendar.`);
  } catch (e) { toast(e.message, 'error'); }
  C().busy = null; rerender();
}

// ---------- view ----------
export function calendarView(p) {
  const c = ensureCalendar(p);
  const t = C();
  if (!c.on) {
    const others = state.projects.filter(x => x.id !== p.id && x.calendar?.on);
    return `
    <section class="velvet card calendar" id="calendar" ${fold('calendar', { open: false })}>
      <div class="row-between"><h2 class="display sm">Story calendar</h2><span class="chip">Off for this book</span></div>
      <p class="muted small">Puts this book on a real calendar, so things happen at the right time of year: no Halloween party in September, no hockey game in July, finals in finals week. You give each chapter a date, and Bookmagic warns you when something doesn't fit. The AI is told the date every time it writes.</p>
      <p class="muted small">It's switched on <b>per book</b>. Books that don't need it (a spin-off that has nothing to do with school) just leave it off.</p>
      <div class="row-actions">
        <button class="btn btn-gold sm" data-cal="on">Switch it on for this book</button>
        ${others.length ? `<select class="field sm" data-cal="copy-from"><option value="">…or copy the calendar from another book</option>${others.map(x => `<option value="${x.id}">${esc(x.title)}</option>`).join('')}</select>` : ''}
      </div>
    </section>`;
  }
  const spans = chapterSpans(p);
  const issues = calendarIssues(p);
  const issuesBy = id => issues.filter(x => x.chapterId === id);
  const ruleRow = r => `
    <div class="cal-rule">
      <input class="field xs grow" data-cal-rule="name" data-id="${r.id}" value="${esc(r.name)}">
      <span class="small muted cal-when" title="${esc(r.note || '')}">${esc(describeWindow(r))}</span>
      <input class="field xs cal-md" data-cal-rule="from" data-id="${r.id}" value="${esc(r.from)}" title="Starts (MM-DD)">
      <input class="field xs cal-md" data-cal-rule="to" data-id="${r.id}" value="${esc(r.to)}" title="Ends (MM-DD)">
      <input class="field xs grow" data-cal-rule="words" data-id="${r.id}" value="${esc((r.words || []).join(', '))}" placeholder="Words to watch for" title="If a chapter outside these dates mentions one of these words, you get a warning">
      <button class="x" data-cal="del-rule" data-id="${r.id}" title="Remove">✕</button>
    </div>`;
  const groups = [...new Set(c.rules.map(r => r.pack || 'mine'))];
  return `
  <section class="velvet card calendar" id="calendar" ${fold('calendar', { open: false })}>
    <div class="row-between"><h2 class="display sm">Story calendar</h2>${issues.length ? `<span class="chip warn">${issues.length} to check</span>` : ''}<button class="btn-ghost label" data-cal="off">Switch off for this book</button></div>
    <p class="muted small">Give each chapter a date. Bookmagic checks for free that nothing happens at the wrong time of year, and tells the AI the date (and what's going on: week of the semester, hockey season, holidays coming up) whenever it writes.</p>

    <div class="cal-setup">
      <label class="small">The book starts on <input type="date" class="field sm" data-cal="start" value="${esc(c.start)}"></label>
      <label class="small grow">School <input class="field sm" id="cal-school" data-cal="school" value="${esc(c.school)}" placeholder="e.g. University of Minnesota, or the one yours is based on"></label>
      <label class="small grow">Where and what it's like <input class="field sm" data-cal="setting" value="${esc(c.setting)}" placeholder="e.g. Minneapolis; snowy winters"></label>
    </div>

    <div class="label small gold">What this book follows</div>
    <p class="muted small">Tick what's part of this story. Each one adds typical real dates you can change below.</p>
    <ul class="cal-packs">${PACKS.map(x => `
      <li><label class="switch-row"><input type="checkbox" data-cal-pack="${x.id}" ${c.packs[x.id] ? 'checked' : ''}><span class="switch" aria-hidden="true"></span>
        <span><b>${esc(x.name)}</b><br><span class="muted small">${esc(x.what)}</span></span></label>
        ${x.who && c.packs[x.id] ? `<input class="field xs" data-cal-who="${x.id}" value="${esc(c.packs[x.id].who || '')}" placeholder="Who plays? e.g. Knox">` : ''}</li>`).join('')}
    </ul>
    <div class="row-actions">
      <button class="btn btn-outline sm" data-cal="school-ai" ${t.busy ? 'disabled' : ''}>${t.busy === 'school' ? 'Looking it up…' : 'Use my school\'s real calendar'}</button>
    </div>

    <div class="label small gold" style="margin-top:18px">When each chapter happens</div>
    <p class="muted small">Pick a date (and an end date if the chapter runs over several days). A chapter with no date sits between the ones around it.</p>
    <div class="row-actions">
      <button class="btn btn-gold sm" data-cal="suggest" ${t.busy ? 'disabled' : ''}>${t.busy === 'dates' ? 'Placing your chapters…' : 'Suggest dates for my chapters'}</button>
      <button class="btn btn-outline sm" data-cal="check" ${t.busy ? 'disabled' : ''}>${t.busy === 'check' ? 'Checking…' : 'Deep check with AI'}</button>
    </div>
    ${issues.length ? `<p class="small bad">! ${issues.length} timing problem${issues.length === 1 ? '' : 's'} found (free check).</p>` : spans.some(s => s.dated) ? '<p class="small good">✓ No timing problems found in the free check.</p>' : ''}
    <div class="cal-chapters">${spans.map(s => {
      const g = s.lo ? goingOn(p, s.lo) : null;
      const iss = issuesBy(s.ch.id);
      return `
      <div class="cal-ch ${iss.length ? 'bad' : ''}">
        <div class="cal-ch-head">
          <b class="grow">${esc(s.ch.title)}</b>
          <input type="date" class="field xs" data-cal-ch="date" data-id="${s.ch.id}" value="${esc(s.ch.date || '')}" title="Date">
          <span class="small muted">to</span>
          <input type="date" class="field xs" data-cal-ch="end" data-id="${s.ch.id}" value="${esc(s.ch.dateEnd || '')}" title="End date (optional)">
        </div>
        <div class="small muted">${s.dated ? `<span class="gold">${esc(niceDate(s.lo))}</span>` : s.lo ? `Somewhere after ${esc(niceDate(s.lo))}${s.hi ? ` and before ${esc(niceDate(s.hi))}` : ''}` : 'No date yet'}${g && g.now.length ? ` · ${esc(g.now.join(' · '))}` : ''}${g && g.soon.length ? ` · <span class="muted">Coming up: ${esc(g.soon.slice(0, 3).join(', '))}</span>` : ''}</div>
        ${iss.map(x => `<p class="small bad">! ${esc(x.text)} <button class="link-btn" data-cal="ok" data-key="${esc(x.key)}">It's fine</button></p>`).join('')}
      </div>`;
    }).join('')}</div>

    ${t.ai && t.aiFor === p.id ? `
    <div class="cal-ai">
      <div class="row-between"><div class="label small gold">AI deep check</div><button class="btn-ghost label" data-cal="ai-close">Close</button></div>
      ${t.ai.length ? t.ai.map(x => `<p class="small"><b>${esc(x.ch)}</b>: ${esc(x.problem)}${x.fix ? ` <span class="muted">Fix: ${esc(x.fix)}</span>` : ''}</p>`).join('') : '<p class="small good">✓ No timing problems found.</p>'}
    </div>` : ''}

    <details class="cal-rules" ${t.rulesOpen ? 'open' : ''}>
      <summary class="label small">Real dates this book follows (${c.rules.length}) <span class="link-btn">see and change</span></summary>
      <p class="muted small">Dates are month-day (10-31 is October 31). "Words to watch for": if a chapter outside these dates mentions one, you get a warning. Typical US dates; change them to fit your school.</p>
      ${groups.map(g => `<div class="cal-group"><div class="label small">${esc(packLabel(p, g))}</div>${c.rules.filter(r => (r.pack || 'mine') === g).map(ruleRow).join('')}</div>`).join('')}
      <div class="setup-add">
        <input class="field" id="cal-new-name" placeholder="Add your own, e.g. Knox's away tournament in Boston">
        <input class="field xs cal-md" id="cal-new-from" placeholder="From 11-14">
        <input class="field xs cal-md" id="cal-new-to" placeholder="To 11-16">
        <button class="btn btn-outline sm" data-cal="add-rule">Add</button>
      </div>
    </details>
  </section>`;
}

export function handleCalendarClick(e, p, rerender) {
  const b = e.target.closest('[data-cal]');
  if (!b || b.tagName === 'SELECT' || b.tagName === 'INPUT') return false;
  const c = ensureCalendar(p);
  const op = b.dataset.cal;
  if (op === 'on') {
    c.on = true;
    if (!c.rules.length) { addPack(p, 'uni'); addPack(p, 'holidays'); }
    if (!c.start) { const y = new Date().getUTCFullYear(); c.start = `${y}-08-25`; }
    touch(p); rerender(); toast('Story calendar on for this book. Tick what it follows, then date your chapters.');
  } else if (op === 'off') {
    if (!confirm('Switch the story calendar off for this book? Your dates are kept in case you switch it back on.')) return true;
    c.on = false; touch(p); rerender();
  } else if (op === 'suggest') suggestDates(p, rerender);
  else if (op === 'check') aiCheck(p, rerender);
  else if (op === 'school-ai') lookUpSchool(p, rerender);
  else if (op === 'ai-close') { C().ai = null; rerender(); }
  else if (op === 'ok') { c.ok.push(b.dataset.key); touch(p); rerender(); }
  else if (op === 'del-rule') { c.rules = c.rules.filter(r => r.id !== b.dataset.id); C().rulesOpen = true; touch(p); rerender(); }
  else if (op === 'add-rule') {
    const name = $('#cal-new-name').value.trim(), from = $('#cal-new-from').value.trim(), to = $('#cal-new-to').value.trim() || from;
    if (!name || !/^\d{2}-\d{2}$/.test(from) || !/^\d{2}-\d{2}$/.test(to)) { toast('Give it a name and dates like 11-14 (month-day).'); return true; }
    c.rules.push({ id: uid(), pack: 'mine', name, from, to, kind: 'season', words: [] });
    C().rulesOpen = true; touch(p); rerender();
  } else return false;
  return true;
}

export function handleCalendarChange(e, p, rerender) {
  const t = e.target;
  const c = ensureCalendar(p);
  if (t.dataset.cal === 'copy-from') {
    const src = state.projects.find(x => x.id === t.value);
    if (!src?.calendar) return true;
    const s = src.calendar;
    p.calendar = { on: true, start: s.start, setting: s.setting, school: s.school, packs: JSON.parse(JSON.stringify(s.packs || {})), rules: (s.rules || []).map(r => ({ ...r, id: uid(), words: [...(r.words || [])] })), ok: [] };
    touch(p); rerender(); toast(`Copied the calendar from "${src.title}". Chapter dates are not copied.`);
    return true;
  }
  if (t.dataset.cal === 'start') { c.start = t.value; touch(p); rerender(); return true; }
  if (t.dataset.calPack) {
    if (t.checked) addPack(p, t.dataset.calPack); else removePack(p, t.dataset.calPack);
    touch(p); rerender(); return true;
  }
  if (t.dataset.calCh) {
    const ch = chaptersOf(p).find(x => x.id === t.dataset.id);
    if (ch) { if (t.dataset.calCh === 'date') ch.date = t.value; else ch.dateEnd = t.value; touch(p); rerender(); }
    return true;
  }
  if (t.dataset.calRule || t.dataset.calWho || t.dataset.cal === 'school' || t.dataset.cal === 'setting') { rerender(); return true; }
  return false;
}

export function handleCalendarInput(e, p) {
  const t = e.target;
  const c = p.calendar;
  if (!c) return false;
  if (t.dataset.cal === 'school' || t.dataset.cal === 'setting') { c[t.dataset.cal] = t.value; touch(p); return true; }
  if (t.dataset.calWho) { c.packs[t.dataset.calWho] = { ...(c.packs[t.dataset.calWho] || {}), who: t.value }; touch(p); return true; }
  if (t.dataset.calRule) {
    const r = c.rules.find(x => x.id === t.dataset.id);
    if (!r) return true;
    const k = t.dataset.calRule;
    if (k === 'words') r.words = t.value.split(',').map(x => x.trim()).filter(Boolean);
    else if (k === 'from' || k === 'to') { if (/^\d{2}-\d{2}$/.test(t.value.trim()) || /^(nth:|easter)/.test(t.value.trim())) r[k] = t.value.trim(); }
    else r[k] = t.value;
    C().rulesOpen = true;
    touch(p); return true;
  }
  return false;
}
