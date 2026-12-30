// "How your rules land" on the Style page: a bar that shows whether the author's rules are too few, just right or
// too many for the AI, and a check that finds rules pulling against each other and offers ways to settle them.
// The bar is counted here, on the device, while typing (no AI, no cost). The clash check asks the AI once, when pressed.
// Nothing on this page goes into the writing requests, and no rule changes until the author picks a suggestion.
import { state, $, esc, touch, toast } from './app.js';
import { completeJson, pickModel } from './ai.js';
import { genreText, narrationText } from './setup.js';
import { povRule } from './pov.js';
import { wholeBook } from './prompts.js';
import { fold, openFold } from './fold.js';

// Every box whose lines the AI follows. ideal: [from, to] is just right, then up to `heavy` is getting heavy.
// The numbers are a judgement call, not a law: more rules mean the AI ticks boxes instead of telling the story.
const BOXES = {
  houseRules: { tag: 'H', name: 'House rules', section: 'style-rules', ideal: [3, 12], heavy: 18 },
  formula: { tag: 'F', name: 'Chapter formula', section: 'style-formula', ideal: [2, 8], heavy: 12 },
  musts: { tag: 'M', name: 'Every chapter must', section: 'style-musts', ideal: [2, 7], heavy: 10 },
  writing: { tag: 'W', name: 'Your style, in your words', section: 'style-words' },
  sheet: { tag: 'S', name: 'Style sheet', section: 'style-sheet' },
};
const COUNTED = ['houseRules', 'formula', 'musts'];
const ALL = { ideal: [6, 24], heavy: 36 };
const ZONES = [['Too loose', 'loose'], ['Just right', 'right'], ['Getting heavy', 'heavy'], ['Too much', 'over']];

const bare = l => l.replace(/^\s*(?:[-•*–]|\d+[.)])\s*/, '').trim();
const linesOf = (p, key) => (p.style[key] || '').split('\n').map(bare).filter(Boolean);
const isHeading = l => /^#/.test(l) || (/:$/.test(l) && l.split(/\s+/).length <= 6);
const rulesOf = (p, key) => linesOf(p, key).filter(l => !isHeading(l));
// A long line holding several sentences is several rules to the AI.
const weight = l => (l.split(/\s+/).length <= 25 ? 1 : Math.max(1, (l.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g) || [l]).filter(x => x.trim()).length));
const countIn = (p, key) => rulesOf(p, key).reduce((n, l) => n + weight(l), 0);

// Where the marker sits, 0 to 100. The four zones are the same width, so the marker always stands in its own zone.
export function land(n, { ideal: [from, to], heavy }) {
  const at = (x, a, b, z) => ({ zone: z, pos: z * 25 + 2 + Math.min(1, (x - a) / Math.max(1, b - a)) * 21 });
  if (n < from) return at(n, 0, from, 0);
  if (n <= to) return at(n, from, to, 1);
  if (n <= heavy) return at(n, to + 1, heavy, 2);
  return at(n, heavy + 1, heavy * 2, 3);
}

// ---------- what can be seen without an AI ----------
const SMALL = new Set('a an the and or of to in on at is are be it its that this with for by as from every each all always never not no do don\'t dont avoid without must should any than'.split(' '));
const wordsIn = l => new Set(l.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').split(/\s+/).filter(w => w && !SMALL.has(w)));
const isNo = l => /\b(never|no|not|don['’]t|avoid|without)\b/i.test(l);
const VAGUE = /\b(good|great|nice|engaging|interesting|well[- ]written|high[- ]quality|amazing|better|compelling|beautiful(ly)?)\b/i;

function alike(a, b) {
  const x = wordsIn(a), y = wordsIn(b);
  if (Math.min(x.size, y.size) < 2) return false;
  const both = [...x].filter(w => y.has(w)).length;
  return both / (x.size + y.size - both) >= 0.75;
}
// "2,500 to 3,500 words" for a whole chapter, as [low, high].
function chapterLength(key, l) {
  if (/\b(scene|sentence|paragraph|prologue|epilogue|least|most|minimum|maximum|under|over|up to)\b/i.test(l) || (key !== 'formula' && !/chapter/i.test(l))) return null;
  const m = l.match(/(\d[\d,.]*)(k?)\s*(?:(?:-|–|to|and)\s*(\d[\d,.]*)(k?)\s*)?words\b/i);
  if (!m) return null;
  const num = (s, k) => (k ? Number(s.replace(',', '.')) * 1000 : Number(s.replace(/[,.]/g, '')));
  const lo = num(m[1], m[2] || (m[3] && m[4])), hi = m[3] ? num(m[3], m[4]) : lo;
  return lo >= 200 ? [lo, hi] : null;
}

const rule = (key, text) => ({ key, text });
const drop = r => ({ rule: r, text: '' });
function plainClashes(p) {
  const all = COUNTED.concat('writing').flatMap(key => rulesOf(p, key).map(text => rule(key, text)));
  const out = [];
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j];
      if (a.text.length < 200 && b.text.length < 200 && alike(a.text, b.text)) {
        const clash = isNo(a.text) !== isNo(b.text);
        out.push({ kind: clash ? 'clash' : 'repeat', rules: [a, b],
          why: clash ? 'One asks for it and the other forbids it, so the AI has to guess which one you mean.' : 'These say the same thing. Once is enough, and it leaves room for the story.',
          options: a.key === b.key && a.text === b.text ? [{ label: 'Keep it once', edits: [drop(b)] }] : [{ label: 'Keep the first one', edits: [drop(b)] }, { label: 'Keep the second one', edits: [drop(a)] }] });
        continue;
      }
      const x = chapterLength(a.key, a.text), y = chapterLength(b.key, b.text);
      if (x && y && (x[1] < y[0] || y[1] < x[0])) {
        out.push({ kind: 'clash', rules: [a, b], why: 'These ask for two different chapter lengths. The AI can only follow one.',
          options: [{ label: 'Keep the first length', edits: [drop(b)] }, { label: 'Keep the second length', edits: [drop(a)] }] });
      }
    }
  }
  const tense = p.narration?.style && (p.narration.tense === 'present' ? 'present' : 'past');
  if (tense) {
    const other = tense === 'past' ? 'present' : 'past';
    for (const r of all) {
      if (r.text.length > 90 || isNo(r.text) || !new RegExp(`\\b${other} tense\\b`, 'i').test(r.text) || new RegExp(`\\b${tense} tense\\b`, 'i').test(r.text)
        || /flashback|dream|memor|except|only|when|text|letter|diary|prologue|epilogue/i.test(r.text)) continue;
      out.push({ kind: 'clash', rules: [r], why: `This book is set up to be told in ${tense} tense (Plan, "How it's told"), and this rule asks for ${other} tense.`,
        options: [{ label: `Change the rule to ${tense} tense`, edits: [{ rule: r, text: r.text.replace(new RegExp(`\\b${other}(?= tense\\b)`, 'i'), m => (m[0] === m[0].toUpperCase() ? tense[0].toUpperCase() + tense.slice(1) : tense)) }] },
          { label: 'Remove the rule', edits: [drop(r)] }] });
    }
  }
  return out;
}

function tips(p, total) {
  const all = COUNTED.flatMap(k => rulesOf(p, k));
  const out = [];
  const big = COUNTED.map(k => ({ k, n: countIn(p, k), b: BOXES[k] })).filter(x => x.n > x.b.ideal[1]).sort((a, b) => b.n / b.b.ideal[1] - a.n / a.b.ideal[1])[0];
  if (big) out.push(`<b>${big.b.name}</b> is the fullest box (${big.n}). Keep what matters in every chapter, and put things about one person in their Codex entry instead.`);
  else if (total > ALL.ideal[1]) out.push('Every box is fine by itself, but together they are a lot. Drop the ones the AI already gets right.');
  const vague = all.find(l => l.split(/\s+/).length <= 8 && VAGUE.test(l));
  if (vague) out.push(`"${esc(vague)}" is hard to act on. Say what it looks like on the page, for example "short, teasing replies".`);
  const nos = all.filter(l => /^(never|no|don['’]t|do not|avoid)\b/i.test(l)).length;
  if (nos >= 5 && nos / all.length > 0.6) out.push(`${nos} of your ${all.length} rules say what <i>not</i> to do. Turn a few into what you do want, so the AI has something to reach for.`);
  const long = p.style.sheet.trim() ? 'sheet' : 'writing'; // the AI gets the sheet once there is one, otherwise the author's words
  if (p.style[long].split(/\s+/).length > 1200) out.push(`<b>${BOXES[long].name}</b> is very long. The AI reads all of it every time, so trim the parts you don't need.`);
  return out.slice(0, 3);
}

// ---------- asking the AI ----------
const S = p => ((state.ui.ruleCheck ||= {})[p.id] ||= {});

function askPrompt(p) {
  const ids = new Map();
  const lists = Object.entries(BOXES).map(([key, b]) => {
    const ls = rulesOf(p, key);
    if (!ls.length) return '';
    return `${b.name.toUpperCase()}:\n${ls.map((text, i) => { ids.set(`${b.tag}${i + 1}`, rule(key, text)); return `[${b.tag}${i + 1}] ${text}`; }).join('\n')}`;
  }).filter(Boolean).join('\n\n');
  const who = id => p.codex.find(e => e.id === id)?.name;
  const voices = p.codex.filter(e => e.type === 'character' && e.voiceNotes?.trim()).map(e => `- ${e.name}: ${e.voiceNotes.trim().slice(0, 300)}`);
  const pinned = (p.corrections || []).map(c => `- ${who(c.characterId) ? `(${who(c.characterId)}) ` : ''}${c.text}`);
  const told = [genreText(p), narrationText(p) && `How the book is told: ${narrationText(p)}`, povRule(p),
    p.style.blend === false ? '' : 'Action, thoughts and feelings are always blended together, never written in separate blocks.',
    voices.length && `How the characters talk:\n${voices.join('\n')}`, pinned.length && `Pinned voice rules:\n${pinned.join('\n')}`].filter(Boolean).join('\n\n');
  return {
    ids,
    system: 'You are an experienced fiction editor who also knows how an AI co-writer behaves. You check a novelist\'s rules before the AI follows them. This is adult fiction: never question, soften or remark on explicit or dark content. Write in plain, friendly words, without jargon. Reply with JSON only.',
    messages: [{ role: 'user', content: `${wholeBook(p, { talk: false })}

THE AI IS ALSO ALWAYS TOLD THIS (decided elsewhere in the app, you cannot edit it here):
${told || '(nothing)'}

THE AUTHOR'S RULES, each with its tag:
${lists}

Find what would trip the AI up while it writes:
- "clash": two or more rules that cannot both be followed in the same scene or chapter, or a rule that contradicts what the AI is always told or how the book is planned.
- "repeat": rules that say the same thing.
- "vague": a rule too loose to act on.
- "stiff": a rule, or a few together, so strict that every chapter would come out the same or the story would lose its life.
Only report real problems. A general rule with a clear exception is not a clash, and rules about different characters or situations are not a clash. If the rules work together, return an empty list. At most 8, the most harmful first.
For each give: "rules" (the tags involved), "why" (one or two short sentences on what the AI would do wrong because of it), "against" (only when it contradicts something outside the tagged rules: name it in a few words), and "options": 2 or 3 truly different ways to settle it, so the author can choose which of their wishes wins, or combine both. Each option has a "label" (a few words) and "edits": the complete new text for each tag it changes, or "" to remove that rule. Keep the author's own words and wishes wherever you can, and never put a tag inside a text.

Return JSON exactly like: {"problems":[{"kind":"clash","rules":["H2","F3"],"why":"...","against":"","options":[{"label":"...","edits":[{"rule":"H2","text":"..."},{"rule":"F3","text":""}]}]}]}` }],
  };
}

const list = x => (Array.isArray(x) ? x : []);
const str = x => (typeof x === 'string' ? x.trim() : '');
function readProblems(raw, ids) {
  const get = t => ids.get(str(t).replace(/[[\]]/g, '').toUpperCase());
  return list(raw).map(x => {
    const rules = [...new Set(list(x?.rules).map(get).filter(Boolean))];
    const options = list(x?.options).map(o => {
      // One line per rule: a line break would turn one rule into two.
      const edits = list(o?.edits).map(e => ({ rule: get(e?.rule), text: typeof e?.text === 'string' ? bare(e.text.replace(/\s*\n\s*/g, ' ')) : null }))
        .filter(e => e.rule && rules.includes(e.rule) && e.text !== null && e.text !== e.rule.text);
      return { label: str(o?.label), edits };
    }).filter(o => o.label && o.edits.length).slice(0, 3);
    return { kind: ['clash', 'repeat', 'vague', 'stiff'].includes(x?.kind) ? x.kind : 'clash', rules, why: str(x?.why), against: str(x?.against), options };
  }).filter(x => x.rules.length && x.why).slice(0, 8);
}

async function ask(p) {
  const s = S(p);
  if (s.busy) return;
  if (!Object.keys(BOXES).some(k => rulesOf(p, k).length)) return toast('Write a rule or two first.');
  if (!pickModel(state.settings, 'chat')) return toast('Connect an AI first, in AI settings.', 'error');
  s.busy = true; refreshRules(p);
  try {
    const { ids, ...prompt } = askPrompt(p);
    const { value } = await completeJson({ settings: state.settings, task: 'chat', action: 'rules', own: false, maxTokens: 6000, ...prompt }, 'problems', 'a check of your rules');
    s.found = readProblems(value.problems, ids);
    s.asked = stamp(p);
  } catch (err) { toast(err.message, 'error'); }
  s.busy = false; refreshRules(p);
}

// ---------- on the page ----------
const stamp = p => Object.keys(BOXES).map(k => p.style[k] || '').join('\u0001');
const here = (p, r) => rulesOf(p, r.key).includes(r.text);
// Problems whose rules are all still there. One the author has already changed disappears by itself.
function problems(p) {
  const s = S(p), skip = s.skip || [];
  const key = x => x.kind + x.rules.map(r => r.key + r.text).join('|');
  const ai = (s.found || []).filter(x => x.rules.every(r => here(p, r)));
  const same = (a, b) => a.rules.length === b.rules.length && a.rules.every(r => b.rules.some(q => q.key === r.key && q.text === r.text));
  return [...ai, ...plainClashes(p).filter(x => !ai.some(y => same(x, y)))].map(x => ({ ...x, id: key(x) })).filter(x => !skip.includes(x.id));
}

const KIND = { clash: 'These pull against each other', repeat: 'Said more than once', vague: 'Hard to act on', stiff: 'May flatten the story' };
const kindOf = x => (x.kind === 'clash' && x.rules.length === 1 ? 'Doesn\'t fit the rest of the book' : x.kind === 'repeat' && x.rules.length === 1 ? 'Already covered' : KIND[x.kind]);
const bar = (at, label) => `<div class="land-bar" role="img" aria-label="${esc(label)}">${ZONES.map(([, c], i) => `<i class="${c}${i === at.zone ? ' on' : ''}"></i>`).join('')}<b style="left:${at.pos}%"></b></div>`;

function overall(p, found) {
  const n = COUNTED.reduce((t, k) => t + countIn(p, k), 0), at = land(n, ALL);
  const clashes = found.filter(x => x.kind === 'clash').length;
  let say = !n ? 'No rules yet. Add a few below and watch the bar move.'
    : ['The AI has little to go on, so the writing may sound generic. A few more clear rules will help.',
      'Enough to keep your style steady, with room left for the story.',
      'The AI can follow this, but it starts to write to the rules instead of the story. Trim a few if the writing feels flat.',
      'This many rules can take the life out of the writing, and some will be skipped. Cut it down to the ones you care about most.'][at.zone];
  if (n && clashes && at.zone < 2) say = `${at.zone ? 'The amount is fine' : 'You have room for a few more'}. Settle what clashes below, so the AI doesn't have to guess.`;
  return { n, at, clashes, say };
}

function problemView(x, i) {
  return `<div class="land-item">
    <p><b>${kindOf(x)}</b></p>
    ${x.rules.map(r => `<p class="land-rule"><span>${esc(r.text)}</span> <button class="link-btn" data-land="show" data-key="${r.key}" data-text="${esc(r.text)}">${BOXES[r.key].name}</button></p>`).join('')}
    <p class="small">${esc(x.why)}${x.against ? ` <span class="muted">Goes against: ${esc(x.against)}</span>` : ''}</p>
    ${x.options.map((o, j) => `<div class="land-opt"><button class="btn btn-outline sm" data-land="use" data-i="${i}" data-j="${j}">${esc(o.label)}</button>
      <div class="small">${o.edits.map(e => (e.text ? `Becomes: ${esc(e.text)}` : `<span class="muted">Removes: ${esc(e.rule.text)}</span>`)).join('<br>')}</div></div>`).join('')}
    <button class="link-btn" data-land="skip" data-i="${i}">Leave it as it is</button>
  </div>`;
}

let shown = []; // the problems as drawn, so a button always means what the author saw
function cardBody(p) {
  const s = S(p);
  shown = problems(p);
  const o = overall(p, shown), other = shown.length - o.clashes;
  const old = s.asked && s.asked !== stamp(p);
  return `
    ${bar(o.at, `${o.n} rules. ${ZONES[o.at.zone][0]}.`)}
    <div class="land-names small" aria-hidden="true">${ZONES.map(([n], i) => `<span class="${i === o.at.zone ? 'on' : ''}">${n}</span>`).join('')}</div>
    <p><b>${o.n ? `${ZONES[o.at.zone][0]}, with ${o.n} rule${o.n === 1 ? '' : 's'}${o.clashes ? `, but ${o.clashes === 1 ? 'one thing clashes' : `${o.clashes} things clash`}` : ''}.` : 'Nothing to weigh yet.'}</b> ${o.say}</p>
    ${tips(p, o.n).map(t => `<p class="small">${t}</p>`).join('')}
    <div class="row-actions">
      <button class="btn btn-gold sm" data-land="ask" ${s.busy ? 'disabled' : ''}>${s.busy ? 'Reading your rules…' : s.asked ? 'Check them again' : 'Check my rules for clashes'}</button>
      <span class="muted small">${s.asked ? (old ? 'Your rules changed since the last check.' : shown.length ? '' : 'The AI found nothing that clashes.') : 'The AI reads every rule next to your book and suggests fixes. You choose what changes.'}</span>
      ${s.undo ? '<button class="link-btn" data-land="undo">Undo the last change</button>' : ''}
    </div>
    ${shown.length ? `<div class="land-list">${o.clashes && other ? `<p class="muted small">${shown.length} things to look at.</p>` : ''}${shown.map(problemView).join('')}</div>` : ''}`;
}

export const rulesCard = p => `<section class="velvet card wide" id="rules-land" data-book="${p.id}" ${fold('style-land')}>
    <h2 class="display sm">How your rules land</h2>
    <div class="land-body">${cardBody(p)}</div>
  </section>`;

const miniBody = (p, key) => {
  const n = countIn(p, key);
  if (!n) return '';
  const at = land(n, BOXES[key]);
  return `${bar(at, `${n} rules. ${ZONES[at.zone][0]}.`)}<span class="small">${ZONES[at.zone][0]} <span class="muted">(${n})</span></span>`;
};
export const miniBar = (p, key) => `<div class="land-mini" data-mini="${key}">${miniBody(p, key)}</div>`;

// A box whose clashing lines can be marked: the same text sits behind it, see-through except for the marks.
export const markedBox = (p, key, area) => `<div class="rule-field" data-marks="${key}"><div class="rule-back" aria-hidden="true"><div>${marks(p, key)}</div></div>${area}</div>`;
function marks(p, key) {
  const bad = new Set(problems(p).flatMap(x => x.rules).filter(r => r.key === key).map(r => r.text));
  return `${(p.style[key] || '').split('\n').map(l => (bad.has(bare(l)) ? `<mark>${esc(l)}</mark>` : esc(l))).join('\n')}\n`;
}
function lineUp(field) {
  const area = $('textarea', field), back = $('.rule-back', field);
  back.style.width = `${area.clientWidth}px`; back.style.height = `${area.clientHeight}px`; // without its scrollbar
  back.firstElementChild.style.transform = `translateY(${-area.scrollTop}px)`;
}
const sizes = new ResizeObserver(es => es.forEach(e => lineUp(e.target.parentElement)));
export function startMarks(main) {
  sizes.disconnect();
  main.querySelectorAll('.rule-field').forEach(f => {
    const area = $('textarea', f);
    area.addEventListener('scroll', () => lineUp(f), { passive: true });
    sizes.observe(area); lineUp(f);
  });
}

/** Redraw the bars and marks only, so whoever is typing keeps their place. */
export function refreshRules(p) {
  const card = $('#rules-land');
  if (!card || card.dataset.book !== p.id) return;
  $('.land-body', card).innerHTML = cardBody(p);
  document.querySelectorAll('[data-mini]').forEach(el => { el.innerHTML = miniBody(p, el.dataset.mini); });
  document.querySelectorAll('[data-marks]').forEach(el => { $('.rule-back > div', el).innerHTML = marks(p, el.dataset.marks); lineUp(el); });
}

// Put the texts into the boxes without redrawing the page.
function write(p, texts) {
  for (const [key, text] of Object.entries(texts)) {
    p.style[key] = text;
    const area = $(`textarea[data-s="${key}"]`);
    if (area) area.value = text;
  }
  touch(p); refreshRules(p);
}

function use(p, option) {
  if (!option.edits.every(e => here(p, e.rule))) { toast('That rule has changed since. Check them again.'); return refreshRules(p); }
  const before = {}, after = {};
  for (const { rule: r, text } of option.edits) {
    before[r.key] ??= p.style[r.key];
    const lines = (after[r.key] ?? p.style[r.key]).split('\n');
    // Of two identical lines the later one goes, so the author's order stays.
    const at = lines.findLastIndex(l => bare(l) === r.text);
    if (at < 0) continue;
    if (text) lines[at] = lines[at].replace(r.text, () => text); else lines.splice(at, 1);
    after[r.key] = lines.join('\n');
  }
  S(p).undo = { before, after };
  write(p, after);
  toast('Done. The AI follows the new version from now on.');
}

function undo(p) {
  const u = S(p).undo;
  S(p).undo = null;
  if (!u) return;
  if (Object.entries(u.after).some(([k, v]) => p.style[k] !== v)) { toast('You have edited that box since, so it was left alone.'); return refreshRules(p); }
  write(p, u.before);
}

function show(key, text) {
  openFold(BOXES[key].section);
  const area = $(`textarea[data-s="${key}"]`);
  if (!area) return;
  let from = 0;
  for (const l of area.value.split('\n')) {
    if (bare(l) === text) {
      area.scrollIntoView({ block: 'center' });
      area.focus({ preventScroll: true });
      area.setSelectionRange(from, from + l.length);
      const mark = [...area.parentElement.querySelectorAll('mark')].find(m => bare(m.textContent) === text);
      if (mark) area.scrollTop = Math.max(0, mark.offsetTop - 20);
      return;
    }
    from += l.length + 1;
  }
}

/** Returns true when the click was for this card. */
export function handleRulesClick(e, p) {
  const b = e.target.closest('[data-land]');
  if (!b) return false;
  const a = b.dataset.land, x = shown[b.dataset.i];
  if (a === 'ask') ask(p);
  if (a === 'show') show(b.dataset.key, b.dataset.text);
  if (a === 'use' && x) use(p, x.options[b.dataset.j]);
  if (a === 'skip' && x) { (S(p).skip ||= []).push(x.id); refreshRules(p); }
  if (a === 'undo') undo(p);
  return true;
}
