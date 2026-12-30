// The read-through: a second AI, not the one that wrote the text, reads a page, a chapter or the whole book
// and lists slips, loose ends and facts that don't match the Codex, timeline, relationships and plan.
// It reads a chapter at a time (AIs miss far more in a long text), and notes the details it meets, so chapter 20 is
// checked against what chapter 2 said. Nothing in the book changes until the author presses "Use this fix".
import { state, esc, touch, toast, project } from './app.js';
import { allScenes, findScene, findChapter, htmlToText, countWords, uid } from './store.js';
import { completeJson } from './ai.js';
import { checkPrompt, looseEndsPrompt, SLIP_KINDS } from './prompts.js';
import { alive, readerFor, providerById, modelsFor } from './providers.js';
import { fold } from './fold.js';

const PIECE = 24000;         // characters per request: a long chapter goes in parts
const NOTES_MAX = 40000;     // details from earlier scenes sent along with each part
const BOOK_NOTES_MAX = 160000;
const PAGE_WORDS = 5;

let R = null;                // the run: { bookId, scope, queue, i, pick, backup, abort, busy, problem, missed, unplaced, found }
let skipSame = true;         // whole book: leave out scenes that have not changed since they were checked
const changed = () => document.dispatchEvent(new CustomEvent('bm-check'));
const scopeNow = () => state.ui.checkScope || 'chapter';

export const ensureCheck = p => (p.check ||= { slips: [], at: 0, model: '' });
const textOf = s => htmlToText(s.html);
const signature = t => { let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return `${t.length}:${h}`; };
const isSame = s => !!s.checked?.done && s.checked.sig === signature(textOf(s));
const modelName = pick => { const p = providerById(pick.provider); return ((p && modelsFor(p, state.settings).find(m => m.id === pick.model)?.label) || pick.model).replace(/\s*\(.*\)$/, ''); };

// ---------- finding a quote in the text, whatever kind of quote marks and spaces the AI sent back ----------
const PLAIN = { '“': '"', '”': '"', '„': '"', '‘': "'", '’': "'", '…': '...', '–': '-', '—': '-' };
function flatten(text) {
  let s = ''; const at = [];
  for (let i = 0; i < text.length; i++) {
    const c = /\s/.test(text[i]) ? ' ' : PLAIN[text[i]] || text[i];
    if (c === ' ' && (!s || s.endsWith(' '))) continue;
    for (const x of c) { s += x; at.push(i); }
  }
  return { s, at };
}
const flat = t => flatten(String(t || '')).s.trim();
const bare = q => flat(q).replace(/^"([^"]*)"$/, '$1');
export function findQuote(text, quote) {
  const { s, at } = flatten(text);
  for (const q of [flat(quote), bare(quote)]) {
    if (!q) continue;
    let i = s.indexOf(q);
    if (i < 0 && s.length === s.toLowerCase().length) i = s.toLowerCase().indexOf(q.toLowerCase());
    if (i >= 0) return { from: at[i], to: at[i + q.length - 1] + 1 };
  }
  return null;
}
/** The quote as a range in the editor, or null when it is not there (any more). */
export function rangeOf(root, quote) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = []; let text = '', block = null;
  for (let n; (n = walker.nextNode());) {
    const b = n.parentElement.closest('p, div, li, blockquote, h1, h2, h3');
    if (text && b !== block) text += '\n';
    block = b;
    nodes.push({ n, from: text.length });
    text += n.data;
  }
  const hit = findQuote(text, quote);
  if (!hit) return null;
  const node = i => nodes.findLast(x => x.from <= i);
  const a = node(hit.from), b = node(hit.to - 1), r = document.createRange();
  r.setStart(a.n, hit.from - a.from); r.setEnd(b.n, hit.to - b.from);
  return r;
}

// ---------- what to read ----------
const written = s => countWords(textOf(s)) > 0;

function splitLong(text) {
  if (text.length <= PIECE) return [text];
  const out = []; let cur = '';
  for (let para of text.split('\n')) {
    while (para.length > PIECE) { if (cur) { out.push(cur); cur = ''; } out.push(para.slice(0, PIECE)); para = para.slice(PIECE); }
    if (cur && cur.length + para.length > PIECE) { out.push(cur); cur = ''; }
    cur += (cur ? '\n' : '') + para;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

// One entry per request. Never two chapters in one, because relationships and secrets stand differently in each.
function piecesFor(p, scope, sceneId, { skip = false } = {}) {
  const here = findScene(p, sceneId);
  const chapters = scope === 'book' ? p.acts.flatMap(a => a.chapters) : here ? [here.chapter] : [];
  const out = [];
  for (const ch of chapters) {
    let cur = null;
    const close = () => { if (cur) out.push(cur); cur = null; };
    for (const s of ch.scenes) {
      if (!written(s) || (skip && isSame(s))) continue;
      const text = textOf(s), sig = signature(text), parts = splitLong(text);
      if (cur && cur.size + text.length > PIECE) close();
      parts.forEach((t, k) => {
        if (parts.length > 1) close();
        cur ||= { chapterId: ch.id, title: ch.title, size: 0, items: [] };
        cur.items.push({ sceneId: s.id, text: t, sig, first: k === 0, last: k === parts.length - 1, before: k ? parts[k - 1].slice(-1500) : '' });
        cur.size += t.length;
        if (parts.length > 1) close();
      });
    }
    close();
  }
  return out;
}

const noteLine = (x, t) => `${x.chapter.title}, ${x.scene.title}: ${t}`;
// Details noted in earlier scenes. A scene that changed since is left out: its old details may be the very thing that was fixed.
function detailsBefore(p, item) {
  const list = allScenes(p), at = list.findIndex(x => x.scene.id === item.sceneId);
  const lines = list.slice(0, item.first === false ? at + 1 : at)
    .filter(x => x.scene.checked?.notes?.length && x.scene.checked.sig === signature(textOf(x.scene)))
    .flatMap(x => x.scene.checked.notes.map(t => noteLine(x, t)));
  // Too many: keep the opening (looks, ages, who is who) and the latest.
  let size = lines.reduce((n, l) => n + l.length, 0);
  while (size > NOTES_MAX) size -= lines.splice(Math.floor(lines.length / 3), 1)[0].length;
  return lines;
}
const fineFor = (p, ids) => ensureCheck(p).slips.filter(x => x.status === 'fine' && (!ids || ids.includes(x.sceneId))).slice(-60).map(x => `${x.quote ? `"${x.quote}": ` : ''}${x.problem}`);

function promptFor(p, piece) {
  const found = findChapter(p, piece.chapterId);
  const items = piece.items.map((x, i) => ({ tag: `S${i + 1}`, scene: findScene(p, x.sceneId)?.scene, text: x.text })).filter(x => x.scene);
  if (!found || !items.length) return null; // deleted since
  const list = allScenes(p), at = list.findIndex(x => x.scene.id === items[0].scene.id);
  const before = piece.items[0].before || (at > 0 ? textOf(list[at - 1].scene).slice(-1500) : '');
  return checkPrompt(p, found.chapter, items, {
    details: detailsBefore(p, piece.items[0]), fine: fineFor(p, items.map(x => x.scene.id)), before,
    part: piece.items.some(x => !x.first || !x.last),
  });
}

// ---------- who reads, and what it costs ----------
function writersOf(p, ids) {
  const set = new Set();
  allScenes(p).forEach(x => { if (ids.has(x.scene.id) && x.scene.lastWriter?.model && written(x.scene)) set.add(x.scene.lastWriter.model); });
  return [...set];
}
function readerPick(writers) {
  const t = state.settings.tasks.check;
  return t?.provider && t.model ? alive(state.settings, 'check', { provider: t.provider, model: t.model }) : readerFor(state.settings, writers);
}

let prices = null; // OpenRouter's public price list: model id -> dollars per token
async function loadPrices() {
  if (prices) return;
  prices = {};
  try {
    const r = await fetch('https://openrouter.ai/api/v1/models');
    if (!r.ok) throw new Error(String(r.status));
    for (const m of (await r.json()).data || []) prices[m.id] = { in: Number(m.pricing?.prompt), out: Number(m.pricing?.completion) };
    changed();
  } catch { setTimeout(() => { prices = null; }, 60000); }
}
function known(pick) {
  const pr = pick?.provider === 'openrouter' && (prices?.[pick.model] || Object.entries(prices || {}).find(([id]) => pick.model.startsWith(id + '-'))?.[1]);
  return pr && pr.in >= 0 && pr.out >= 0 ? pr : null;
}
/** Dollars per token { in, out }, or null. Looks the list up the first time and fires 'bm-check' when it is in. */
export function priceOf(pick) { if (pick?.provider === 'openrouter') loadPrices(); return known(pick); }
/** "Rough cost: 5 to 10 cents" for { low, high } dollars, or why it can't be said. */
export const costText = (cost, pick) => (cost ? `Rough cost: <b>${cost.high < 0.01 ? money(cost.high) : cost.low < 0.01 ? `up to ${money(cost.high)}` : `${money(cost.low)} to ${money(cost.high)}`}</b>.` : pick.provider === 'openrouter' ? 'The price could not be looked up right now.' : `${esc(providerById(pick.provider).name)} doesn't share its prices here, so check them on their site.`);
const money = n => (n < 0.01 ? 'under 1 cent' : `$${n.toFixed(2)}`);

let est = null; // the last estimate, kept while nothing changed
function estimate(p, scope, sceneId, pick, writers) {
  const key = [p.id, p.updated, scope, sceneId, skipSame, pick?.model].join('|');
  if (est?.key !== key) {
    const pieces = scope === 'page' ? piecesFor(p, 'chapter', sceneId).slice(0, 1) : piecesFor(p, scope, sceneId, { skip: scope === 'book' && skipSame });
    const n = pieces.length;
    // Measure a few real requests and take the average for the rest.
    const probe = [...new Set([0, Math.floor(n / 2), n - 1])].filter(i => pieces[i]).map(i => { const q = promptFor(p, pieces[i]); return q ? q.system.length + q.messages[0].content.length - pieces[i].size : 0; });
    const around = probe.length ? probe.reduce((a, b) => a + b, 0) / probe.length : 0;
    const text = pieces.reduce((a, x) => a + x.size, 0);
    const scenes = pieces.reduce((a, x) => a + x.items.length, 0);
    const notes = scope === 'book' ? Math.min(NOTES_MAX, scenes * 350) : 0; // details pile up as it reads
    const last = scope === 'book' ? Math.min(BOOK_NOTES_MAX, scenes * 1200) : 0;
    est = { key, pieces: n, words: Math.round(text / 5.6), in: ((around + notes) * n + text + last) / 4, runs: n + (last ? 1 : 0) };
  }
  const pr = known(pick);
  // Answers are short, but some AIs think a lot first, and thinking is charged too.
  const cost = pr ? { low: est.in * pr.in + est.runs * 1500 * pr.out, high: est.in * 1.15 * pr.in + est.runs * 8000 * pr.out } : null;
  return { ...est, cost, writers };
}

// ---------- reading ----------
const clean = x => String(x ?? '').trim();
function addSlips(p, list, piece, { book = false } = {}) {
  const c = ensureCheck(p);
  let added = 0;
  for (const x of Array.isArray(list) ? list : []) {
    if (!x || !clean(x.problem)) continue;
    const tag = Number(String(x.scene || '').replace(/\D/g, '')) - 1;
    let item = piece.items[tag], quote = clean(x.quote);
    if (!book) {
      // A quote that is not in the text can't be shown or fixed, and is often a sign the AI made the mistake up.
      const has = i => i && quote && findQuote(i.text, quote);
      item = has(item) ? item : piece.items.find(has);
      if (!item) { R.unplaced++; continue; }
    } else { if (!item) continue; quote = ''; }
    const same = y => y.sceneId === item.sceneId && (quote ? flat(y.quote) === flat(quote) && (y.status === 'fine' || y.kind === x.kind) : flat(y.problem) === flat(x.problem));
    if (c.slips.some(same)) continue;
    const fix = clean(x.fix);
    c.slips.push({ id: uid(), sceneId: item.sceneId, quote, kind: SLIP_KINDS[x.kind] ? x.kind : 'fact', problem: clean(x.problem), against: clean(x.against), fix: flat(fix) === flat(quote) && fix === quote ? '' : fix, book, status: 'open' });
    added++;
  }
  R.found += added;
}

function takeAnswer(p, piece, value, cut) {
  const c = ensureCheck(p), now = new Set(piece.items.map(x => x.sceneId));
  // What was found here last time makes way for this reading. What the author said is fine stays.
  c.slips = c.slips.filter(x => x.status === 'fine' || x.book || !now.has(x.sceneId) || !piece.items.some(i => i.sceneId === x.sceneId && (piece.page ? findQuote(i.text, x.quote) : i.first || findQuote(i.text, x.quote))));
  addSlips(p, value.slips, piece);
  if (!piece.page) piece.items.forEach((it, k) => {
    const s = findScene(p, it.sceneId)?.scene;
    if (!s) return;
    const notes = (Array.isArray(value.notes) ? value.notes : []).filter(n => clean(n?.text) && Number(String(n.scene || '').replace(/\D/g, '')) === k + 1).slice(0, 12).map(n => clean(n.text).slice(0, 220));
    const had = !it.first && s.checked?.sig === it.sig ? s.checked : null;
    const ok = !cut && (it.first || had?.ok);
    s.checked = { sig: it.sig, at: Date.now(), notes: [...(had?.notes || []), ...notes], ok, done: ok && it.last };
  });
  c.at = Date.now();
}

async function ask(prompt, what) {
  return completeJson({
    settings: state.settings, task: 'check', action: 'check', pick: R.pick, backup: R.backup, job: 'Read-through',
    effort: 'medium', temperature: 0.2, maxTokens: 8000, signal: R.abort.signal, ...prompt,
  }, 'slips', what);
}

async function run() {
  const r = R;
  r.busy = true; r.problem = ''; r.abort = new AbortController();
  changed();
  let failed = 0;
  while (r.i < r.queue.length) {
    const p = project(r.bookId);
    if (!p) { R = null; return; }
    const piece = r.queue[r.i];
    try {
      if (piece.ends) await readEnds(p);
      else {
        const prompt = promptFor(p, piece);
        if (prompt) {
          const { value, cut, pick } = await ask({ ...prompt, ...(piece.note ? { messages: [{ ...prompt.messages[0], content: prompt.messages[0].content + piece.note }] } : {}) }, `the read-through of ${piece.title}`);
          if (r.abort.signal.aborted) break;
          const book = project(r.bookId); // a sync may have brought in a newer copy meanwhile
          if (!book) break;
          takeAnswer(book, piece, value, cut);
          ensureCheck(book).model = modelName(pick);
          if (cut) r.missed.push(piece);
          touch(book);
        }
      }
      failed = 0;
    } catch (e) {
      if (r.abort.signal.aborted) break;
      // One unreadable answer should not end a whole book. Anything else (no credit, no connection) will not get better by going on.
      if (!/^Could not get/.test(e.message) || r.queue.length === 1 || ++failed > 1) { r.problem = e.message; break; }
      r.missed.push(piece);
    }
    r.i++;
    changed();
  }
  r.busy = false;
  if (r.i >= r.queue.length) {
    r.done = true;
    toast(`Read-through done: ${r.found ? `${r.found} thing${r.found === 1 ? '' : 's'} to look at, in the Check tab.` : r.missed.length ? 'see the Check tab for the parts it could not finish.' : 'nothing found.'}`);
  }
  changed();
}

async function readEnds(p) {
  const list = allScenes(p), have = list.filter(x => written(x.scene));
  const build = max => have.map((x, i) => ({ ...x, tag: `S${i + 1}`, said: (x.scene.memo?.text || x.scene.summary || '').trim(), details: x.scene.checked?.sig === signature(textOf(x.scene)) ? (x.scene.checked.notes || []).slice(0, max) : [] }));
  let prompt;
  for (const max of [40, 6, 3, 0]) {
    prompt = looseEndsPrompt(p, build(max), { fine: fineFor(p), unwritten: list.length - have.length });
    if (prompt.messages[0].content.length < BOOK_NOTES_MAX) break;
  }
  const { value } = await ask(prompt, 'the loose ends');
  if (R.abort.signal.aborted) return;
  const book = project(p.id);
  if (!book) return;
  const c = ensureCheck(book);
  c.slips = c.slips.filter(x => x.status === 'fine' || !x.book);
  addSlips(book, value.slips, { items: have.map(x => ({ sceneId: x.scene.id })) }, { book: true });
  touch(book);
}

function start(p, scope, host) {
  if (R?.busy) return;
  let queue;
  if (scope === 'page') {
    const pg = host.page();
    if (!pg || countWords(pg.text) < PAGE_WORDS) return toast('There is nothing on this page to check yet.');
    const { chapter, scene } = findScene(p, host.current());
    queue = splitLong(pg.text).map(text => ({ chapterId: chapter.id, title: pg.marked ? 'the part you highlighted' : 'this page', size: text.length, page: true,
      items: [{ sceneId: scene.id, text, sig: '', first: true, last: false, before: pg.before.slice(-4000) }] }));
  } else {
    queue = piecesFor(p, scope, host.current(), { skip: scope === 'book' && skipSame });
    if (!queue.length) return toast(scope === 'book' && allScenes(p).some(x => written(x.scene)) ? 'Nothing has changed since the last check. Untick the box to read it all again.' : 'There is nothing written here yet.');
    if (scope === 'book' && allScenes(p).filter(x => written(x.scene)).length > 1) queue.push({ ends: true, title: 'loose ends across the book', items: [] });
  }
  begin(p, scope, queue);
}

function begin(p, scope, queue) {
  const writers = writersOf(p, new Set(queue.flatMap(q => q.items.map(x => x.sceneId))));
  const pick = readerPick(writers);
  if (!pick) return toast('Connect an AI first, in AI settings.', 'error');
  const other = readerFor(state.settings, [...writers, pick.model]);
  R = { bookId: p.id, scope, queue, i: 0, pick, backup: other && other.model !== pick.model ? other : null, busy: false, problem: '', missed: [], unplaced: 0, found: 0 };
  run();
}

// ---------- the Check tab ----------
export function checkPanel(p, sceneId) {
  const c = ensureCheck(p), scope = scopeNow();
  const busy = R?.busy, mine = R?.bookId === p.id ? R : null;
  const here = findScene(p, sceneId);
  const ids = new Set(scope === 'page' ? [sceneId] : scope === 'chapter' ? here.chapter.scenes.map(s => s.id) : allScenes(p).map(x => x.scene.id));
  const writers = writersOf(p, ids), pick = readerPick(writers);
  if (!busy && pick?.provider === 'openrouter') loadPrices();
  return `
    <div class="pblock">
      <label class="lbl">Check for mistakes</label>
      <p class="muted small help">A second AI reads your writing and lists slips, loose ends and facts that don't match your Codex, timeline, relationships and plan. Nothing changes until you say so.</p>
      ${busy ? running(mine) : setup(p, scope, sceneId, pick, writers)}
      ${mine && !busy ? after(mine) : ''}
    </div>
    ${results(p, c)}`;
}

function setup(p, scope, sceneId, pick, writers) {
  if (!pick) return '<div class="hint velvet small"><div>No AI connected yet. <a href="#/settings">Connect one with your own key</a>.</div></div>';
  const e = estimate(p, scope, sceneId, pick, writers);
  const own = writers.some(w => w === pick.model);
  const some = allScenes(p).some(x => x.scene.checked?.done);
  return `
      <div class="seg" role="group" aria-label="What to check">${[['page', 'This page'], ['chapter', 'This chapter'], ['book', 'Whole book']].map(([v, l]) => `<button class="${scope === v ? 'on' : ''}" aria-pressed="${scope === v}" data-check="scope" data-v="${v}">${l}</button>`).join('')}</div>
      <p class="small check-what">${scope === 'page' ? 'Checks the part you highlight. If nothing is highlighted, it checks what you can see on the screen.' : scope === 'chapter' ? `Checks <b>${esc(findScene(p, sceneId).chapter.title)}</b> against everything before it.` : 'Reads chapter by chapter, then looks for loose ends across the whole book.'}</p>
      ${scope === 'book' && some ? `<label class="check small"><input type="checkbox" data-check="skip" ${skipSame ? 'checked' : ''}> Skip scenes that haven't changed since their last check. Untick this if you changed your Codex or plan.</label>` : ''}
      <p class="small">Read by <b>${esc(modelName(pick))}</b> · <a href="#/settings">change</a>${writers.length && !own ? `<br><span class="muted">Not the AI that wrote it (${esc(writers.slice(0, 3).map(w => w.split('/').pop()).join(', '))}).</span>` : ''}</p>
      ${own ? '<p class="small bad">This AI also wrote part of what it will check, and an AI often misses its own mistakes. Pick another one, or Automatic, under Read-through in AI settings.</p>' : ''}
      ${e.pieces ? `<p class="small" id="check-cost">${scope === 'page' ? '' : `About ${e.words.toLocaleString()} words. `}${costText(e.cost, pick)}</p>` : ''}
      <button class="btn btn-gold sm" data-check="start">Check ${{ page: 'this page', chapter: 'this chapter', book: 'the whole book' }[scope]}</button>`;
}

function running(r) {
  if (!r) return '<p class="small pulse">Reading another of your books. You can start here when it is done.</p>';
  const x = r.queue[r.i], n = r.queue.length;
  return `
      <p class="small pulse" aria-live="polite">${x?.ends ? 'Looking for loose ends across the book…' : `Reading <b>${esc(x?.title || '')}</b>…`}${n > 1 ? ` (${Math.min(r.i + 1, n)} of ${n})` : ''}</p>
      <p class="muted small">${r.found ? `${r.found} found so far. ` : ''}${n > 1 ? 'You can keep writing. Just keep Bookmagic open.' : ''}</p>
      <button class="btn btn-outline sm" data-check="stop">Stop</button>`;
}

function after(r) {
  const left = r.queue.length - r.i, missed = [...new Set(r.missed.map(x => x.title))];
  return [
    r.problem && `<p class="small bad">${esc(r.problem)}</p>`,
    !r.done && left ? `<p class="small">Stopped with ${left} of ${r.queue.length} part${r.queue.length === 1 ? '' : 's'} left. <button class="link-btn" data-check="carry-on">Carry on from there</button></p>` : '',
    r.done && !r.found && !missed.length ? '<p class="small good">✓ Nothing found. An AI can miss things, so this is a good sign, not a promise.</p>' : '',
    r.done && missed.length ? `<p class="small bad">It could not finish ${esc(missed.slice(0, 4).join(', '))}${missed.length > 4 ? ` and ${missed.length - 4} more` : ''}. <button class="link-btn" data-check="missed">Try ${missed.length === 1 ? 'that' : 'those'} again</button></p>` : '',
    r.unplaced ? `<p class="muted small">Left out ${r.unplaced} remark${r.unplaced === 1 ? '' : 's'} because the AI quoted words that aren't in your text.</p>` : '',
  ].filter(Boolean).join('');
}

function results(p, c) {
  const byScene = new Map();
  c.slips.filter(x => x.status === 'open').forEach(x => { if (!byScene.has(x.sceneId)) byScene.set(x.sceneId, []); byScene.get(x.sceneId).push(x); });
  const rows = allScenes(p).filter(x => byScene.has(x.scene.id)).map(x => { const text = textOf(x.scene); return { ...x, slips: byScene.get(x.scene.id).map(s => ({ ...s, gone: !!s.quote && !findQuote(text, s.quote), at: s.quote ? findQuote(text, s.quote)?.from ?? 1e9 : 1e9 })).sort((a, b) => a.at - b.at) }; });
  const fine = c.slips.filter(x => x.status === 'fine' && findScene(p, x.sceneId));
  const n = rows.reduce((k, x) => k + x.slips.length, 0);
  const chapters = [...new Set(rows.map(x => x.chapter))];
  return `
    ${n ? `<div class="pblock check-head"><b>${n} thing${n === 1 ? '' : 's'} to look at</b>${c.model ? ` <span class="muted small">found by ${esc(c.model)}</span>` : ''}</div>` : ''}
    ${chapters.map(ch => `
    <div class="pblock" ${fold(`check:${ch.id}`)}>
      <div class="label small gold">${esc(ch.title)} (${rows.filter(x => x.chapter === ch).reduce((k, x) => k + x.slips.length, 0)})</div>
      ${rows.filter(x => x.chapter === ch).map(x => `<div class="check-scene muted small">${esc(x.scene.title)}</div>${x.slips.map(slip).join('')}`).join('')}
    </div>`).join('')}
    ${fine.length ? `<details class="pblock check-fine"><summary class="small muted">${fine.length} you said ${fine.length === 1 ? 'is' : 'are'} fine</summary>${fine.map(x => `<p class="small">${x.quote ? `<q>${esc(x.quote)}</q> ` : ''}${esc(x.problem)} <button class="link-btn" data-check="reopen" data-id="${x.id}">Put back</button></p>`).join('')}</details>` : ''}`;
}

function slip(x) {
  return `
      <div class="deep-flag slip" data-slip="${x.id}">
        <span class="chip">${SLIP_KINDS[x.kind]}</span>
        ${x.quote ? `<q>${esc(x.quote)}</q>` : ''}
        <p class="small slip-problem">${esc(x.problem)}</p>
        ${x.against ? `<p class="small">Compare: ${esc(x.against)}</p>` : ''}
        ${x.gone ? '<p class="small">This line has changed since.</p>' : x.fix ? `<p class="small sugg"><span class="label">Try</span> ${esc(x.fix)}</p>` : ''}
        <div class="row-actions">
          ${x.gone ? '' : `<button class="link-btn" data-check="show" data-id="${x.id}">Show me</button>`}
          ${x.fix && x.quote && !x.gone ? `<button class="link-btn" data-check="fix" data-id="${x.id}">Use this fix</button>` : ''}
          <button class="link-btn" data-check="done" data-id="${x.id}" title="Take it off the list">Done</button>
          <button class="link-btn" data-check="fine" data-id="${x.id}" title="Not a mistake. It won't be listed again.">It's fine</button>
        </div>
      </div>`;
}

/** host: { current(), page(), go(sceneId), select(range), replace(range, text) } from the Write page. Returns true when the click was for this tab. */
export function handleCheckClick(el, p, host) {
  const op = el.dataset.check, c = ensureCheck(p);
  if (op === 'scope') { state.ui.checkScope = el.dataset.v; return changed(); }
  if (op === 'skip') { skipSame = el.checked; return changed(); }
  if (op === 'start') return start(p, scopeNow(), host);
  if (op === 'stop') { R?.abort?.abort(); return; }
  if (op === 'carry-on') { if (R && !R.busy) run(); return; }
  if (op === 'missed') { if (R && !R.busy) begin(p, R.scope, R.missed); return; }
  const x = c.slips.find(s => s.id === el.dataset.id);
  if (!x) return;
  if (op === 'fine' || op === 'reopen') { x.status = op === 'fine' ? 'fine' : 'open'; touch(p); return changed(); }
  if (op === 'done') { c.slips = c.slips.filter(s => s !== x); touch(p); return changed(); }
  if (op === 'show' || op === 'fix') {
    if (!findScene(p, x.sceneId)) return;
    const ed = host.go(x.sceneId);
    if (!x.quote) return;
    const range = rangeOf(ed, x.quote);
    if (!range) { toast('Could not find that line. It may have changed.'); return changed(); }
    if (op === 'show') return host.select(range);
    if (!ed.isContentEditable) return toast('A scene is being written right now. Try again when it is done.');
    host.replace(range, x.fix);
    c.slips = c.slips.filter(s => s !== x); touch(p); changed();
    toast('Fixed. Press Ctrl+Z (Cmd+Z on a Mac) if you want yours back.');
  }
}
