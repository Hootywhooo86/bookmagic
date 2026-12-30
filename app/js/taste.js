// Teach by example: read a book you love inside Bookmagic, mark the moments that grab you
// (a body reaction, a thought, a micro-gesture), and the AI names what the author is doing,
// gives you the word for it and turns it into a recipe. The co-writer then uses the technique
// in your book, in its own words. The original wording is never sent when it writes.
import { state, $, $$, esc, touch, toast, go } from './app.js';
import { uid, countWords } from './store.js';
import { completeText, completeJson, pickModel, parseJsonLoose } from './ai.js';
import { genreText, narrationText } from './setup.js';
import { ensureStyle } from './style.js';
import { findQuote } from './check.js';
import { KINDS, kindLabel, kindOf, kindsFor, suits, leads } from './kinds.js';
import { findState, kindChips, huntBox, huntFindsFor, handleHuntClick, handleHuntInput } from './hunt.js';

const PAGE_WORDS = 2500;
export const squash = s => String(s || '').replace(/\s+/g, '');

export function ensureMarks(p) { const s = ensureStyle(p); s.marks ||= []; return s.marks; }

// Split a book into paragraphs, then into pages of about 2,500 words.
export function pagesOf(text) {
  let ps = text.split(/\n\s*\n/).map(x => x.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
  // PDFs often come out with single line breaks only.
  if (ps.length < countWords(text) / 400) ps = text.split(/\n/).map(x => x.trim()).filter(Boolean);
  const pages = [];
  let cur = [], n = 0;
  for (const x of ps) {
    cur.push(x); n += countWords(x);
    if (n >= PAGE_WORDS) { pages.push(cur); cur = []; n = 0; }
  }
  if (cur.length) pages.push(cur);
  return pages.length ? pages : [['(This file has no text.)']];
}

export const pageOfQuote = (pages, quote) => {
  const q = squash(quote).slice(0, 80);
  const i = pages.findIndex(pg => squash(pg.join('')).includes(q));
  return i < 0 ? 0 : i;
};

// ---------- what the AI writes with ----------
// It can only follow so many at once, so when there are more, every kind of moment gets its share.
// In each kind, the ones the author marked by hand go before the ones the AI found, newest first.
export const LOVE_MAX = 18;
const clipTo = (t, n) => (t.length > n ? t.slice(0, n) + '…' : t);
export function spread(marks, max = LOVE_MAX) {
  if (marks.length <= max) return marks;
  const kinds = new Map();
  [...marks].reverse().sort((a, b) => !!a.auto - !!b.auto).forEach(m => { const k = m.kinds[0] || 'other'; if (!kinds.has(k)) kinds.set(k, []); kinds.get(k).push(m); });
  const out = new Set();
  for (let i = 0; out.size < max; i++) for (const list of kinds.values()) if (list[i] && out.size < max) out.add(list[i]);
  return marks.filter(m => out.has(m));
}
// Technique recipes plus the marked passages themselves (Dan, Dec 17: seeing the author's sentences helps).
// sex: what kind of scene is being written ('one', 'group' or 'none'); empty for planning and chat. A steamy scene leads
// with the sex scene moments, and every other scene leaves those out so they don't pull it off course.
export function tasteBlock(p, sex = '') {
  const marks = ensureMarks(p).filter(m => (m.ai || m.note) && suits(m, sex));
  const loved = marks.filter(m => !m.dislike);
  const first = spread(loved.filter(m => leads(m, sex)), 9);
  const love = [...first, ...spread(loved.filter(m => !leads(m, sex)), LOVE_MAX - first.length)];
  const not = marks.filter(m => m.dislike).slice(-8);
  if (!love.length && !not.length) return '';
  const quote = m => `\n  Example they marked: "${clipTo(m.text, m.kinds.some(k => kindOf(k)?.scene) ? 700 : 350)}"`;
  const line = m => (m.ai
    ? `- ${m.ai.name}${m.ai.term ? ` (${m.ai.term})` : ''}: ${m.ai.what} How: ${(m.ai.how || []).join('; ')}.${m.note ? ` The author says: "${m.note}"` : ''}`
    : `- ${m.kinds.map(kindLabel).map(x => x.replace(/^\S+\s/, '')).join(', ')}: the author says "${m.note}"`) + quote(m);
  const parts = [];
  if (love.length) parts.push(`WHAT THE AUTHOR LOVES (techniques from passages they marked in books they admire, each with the passage itself so you can see it done; use the technique often, in this book's own words, with these characters; study the examples, never copy their sentences):\n${love.map(line).join('\n')}`);
  if (not.length) parts.push(`NOT THIS AUTHOR'S STYLE (they marked these as things they don't want):\n${not.map(line).join('\n')}`);
  return parts.join('\n\n');
}

// For the style sheet builder: the marked passages themselves, with the author's notes.
export function marksForSheet(p) {
  const marks = ensureMarks(p);
  if (!marks.length) return '';
  return [...spread(marks.filter(m => !m.dislike)), ...marks.filter(m => m.dislike).slice(-8)].map(m => `${m.dislike ? 'NOT WANTED' : 'LOVED'} [${m.kinds.map(kindLabel).join(', ')}] "${m.text.slice(0, 500)}"${m.note ? `\n  Author's note: ${m.note}` : ''}${m.ai ? `\n  Technique: ${m.ai.name}: ${m.ai.what}` : ''}`).join('\n');
}

// ---------- AI ----------
const COACH = `You are a warm, plain-spoken writing coach for a romance author. The author is not a trained writer and is autistic: they can point at what they love in a book but often don't have the words for it. Your job is to see what they are pointing at, name it in plain words, give them the proper craft term, and turn it into a recipe their AI co-writer can follow with completely different characters, situations and wording. Never copy or lightly reword the source's phrases. Adult and explicit material is normal here: analyse it plainly, without judging or softening. Reply with JSON only.`;

const SHAPE = `"name": a short plain name for the technique (e.g. "His body gives him away"),
"term": the craft term writers use (e.g. "visceral reaction", "physical beat", "free indirect thought", "subtext"),
"what": one or two plain sentences on what the writer is doing here,
"why": one sentence on why it lands for the reader,
"how": 3 to 5 short steps to do it (concrete, e.g. "Show one small involuntary movement before any thought"),
"avoid": one line on the clumsy version to avoid,
"example": an ORIGINAL 1 to 3 sentence example in this book's point of view and tense, with new names and a new situation, sharing no phrases with the passage`;

function bookLine(p) {
  return [genreText(p), narrationText(p) ? 'How the author\'s book is told: ' + narrationText(p) : ''].filter(Boolean).join('\n');
}

async function ask(p, user, maxTokens = 1500) {
  const out = await completeText({ settings: state.settings, task: 'taste', action: 'style coach', maxTokens, system: COACH, messages: [{ role: 'user', content: user }] });
  const j = parseJsonLoose(out);
  if (!j) throw new Error(`The AI didn't answer in the expected shape. It said: ${out.slice(0, 160)}…`);
  return j;
}

export async function explainMark(p, m) {
  const j = await ask(p, `${bookLine(p)}

The author marked this passage in "${m.sourceName}" as ${m.dislike ? 'something they DON\'T want in their writing' : 'something they love'}.
What they think it is: ${m.kinds.map(kindLabel).join(', ') || '(not sure)'}
In their own words: ${m.note || '(nothing)'}

THE PASSAGE:
"""
${m.text.slice(0, 2500)}
"""

Look closely at what is happening on the page (the body, the thoughts, the gestures, the rhythm) and explain the technique${m.dislike ? ' they want to avoid' : ''}. If their own words point somewhere specific, follow them. Return JSON:
{${SHAPE}}`);
  m.ai = { name: j.name || 'Technique', term: j.term || '', what: j.what || '', why: j.why || '', how: Array.isArray(j.how) ? j.how.slice(0, 6) : [], avoid: j.avoid || '', example: j.example || '' };
  return m;
}

/**
 * Moments worth learning from in a piece of an uploaded book. Used for one page and for whole books (hunt.js).
 * Returns { finds, pick }: pick is the AI that answered (the backup may have stepped in).
 */
export async function findMoments(p, src, text, kinds, note, { max = 6, pick, signal, whole = false } = {}) {
  const list = KINDS.filter(k => kinds.includes(k.id)), scenes = list.filter(k => k.scene), sex = list.some(k => k.sex);
  const looking = list.length ? list.map(k => `\n- "${k.id}": ${k.label.replace(/^\S+\s/, '')} (${k.look || k.hint})`).join('') : ' any moment that makes the characters feel alive, especially body reactions and inner thoughts';
  const loved = ensureMarks(p).filter(m => !m.dislike && m.ai).slice(-6).map(m => `- ${m.ai.name}`).join('\n');
  const { value, pick: used } = await completeJson({
    settings: state.settings, task: 'taste', action: whole ? 'find moments' : 'style coach', job: 'Style coach', maxTokens: 6000, system: COACH, signal, ...(pick ? { pick } : {}),
    messages: [{ role: 'user', content: `${bookLine(p)}

The author is reading "${src.name}" to learn the style they love. Find up to ${max} passages (one to four sentences each) in the text below that are strong examples of: ${looking}${note ? `\nWhat they're after, in their words: ${note}` : ''}${loved ? `\nThey have already marked techniques like:\n${loved}\nLook for these and for things that work in a similar way.` : ''}

Only pick passages a writer could really learn from. Fewer is fine, and an empty list is fine. Skip title pages, copyright, contents, dedications and adverts. Mix the kinds when the text has good examples of several.${scenes.length ? `
For ${scenes.map(k => `"${k.id}"`).join(', ')}: read the whole scene first. The passage can be up to eight sentences in a row. In "how", give 5 to 8 steps that cover the whole scene in order, including what the writer keeps track of along the way, so another writer could follow them with other people.${sex ? ' If the text has a sex scene, always bring back something from it, for each of these kinds that it shows well.' : ''}` : ''}${sex ? '\nEveryone in these scenes must be an adult: leave out any sexual passage where someone is, or might be, under 18.' : ''}
Copy each passage EXACTLY as it appears, character for character, so it can be found in the book.

THE TEXT:
"""
${text}
"""

Return JSON: {"finds":[{"quote":"exact text","kind":"one of ${(list.length ? list : KINDS).map(k => k.id).join('|')}","score":1 to 10 for how strong an example it is, ${SHAPE.replace(/\n/g, ' ')}}]}` }],
  }, 'finds', whole ? `the moments in part of ${src.name}` : 'the moments on this page');
  const finds = [];
  for (const f of Array.isArray(value.finds) ? value.finds : []) {
    // Take the words from the book itself, so a changed quote mark can't lose the place. Not in the book: leave it out.
    const at = f?.quote && findQuote(text, f.quote);
    if (!at) continue;
    const kind = KINDS.some(k => k.id === f.kind) ? f.kind : 'other';
    if (list.length && !kinds.includes(kind)) continue;
    finds.push({ id: uid(), quote: text.slice(at.from, at.to), kind, score: Math.max(1, Math.min(10, +f.score || 5)),
      ai: { name: f.name || 'Technique', term: f.term || '', what: f.what || '', why: f.why || '', how: Array.isArray(f.how) ? f.how.slice(0, 8) : [], avoid: f.avoid || '', example: f.example || '' } });
  }
  return { finds, pick: used };
}

// ---------- shared card ----------
export function markCard(m, { reader = false } = {}) {
  const a = m.ai;
  return `
  <div class="tmark ${m.dislike ? 'dis' : ''}" data-mark="${m.id}">
    <div class="tmark-head">
      ${m.dislike ? '<span class="chip warn">Not my style</span>' : ''}${m.kinds.map(k => `<span class="chip gold">${esc(kindLabel(k))}</span>`).join(' ')}
      <span class="grow"></span>
      ${reader ? `<button class="link-btn small" data-t="goto" data-id="${m.id}">Show</button>` : `<a class="link-btn small" href="#/b/${state.route.params.book}/style/${m.sourceId}">${esc(m.sourceName)}</a>`}
      <button class="x" data-t="del" data-id="${m.id}" title="Remove">✕</button>
    </div>
    <blockquote>${esc(m.text.length > 320 ? m.text.slice(0, 320) + '…' : m.text)}</blockquote>
    ${m.note ? `<p class="small"><span class="muted">You said:</span> ${esc(m.note)}</p>` : ''}
    ${a ? `<div class="tmark-ai">
      <div><b>${esc(a.name)}</b>${a.term ? ` <span class="muted small">· the word for it: <i>${esc(a.term)}</i></span>` : ''}</div>
      <p>${esc(a.what)}${a.why ? ` <span class="muted">${esc(a.why)}</span>` : ''}</p>
      ${a.how?.length ? `<ol class="small">${a.how.map(h => `<li>${esc(h)}</li>`).join('')}</ol>` : ''}
      ${a.avoid ? `<p class="small muted">Avoid: ${esc(a.avoid)}</p>` : ''}
      ${a.example ? `<p class="small tmark-ex"><span class="label gold">In your book it could read</span><br>${esc(a.example)}</p>` : ''}
    </div>` : `<button class="btn btn-outline sm" data-t="explain" data-id="${m.id}">What is this? Ask the AI</button>`}
  </div>`;
}

export async function handleMarkClick(e, p, rerender) {
  const b = e.target.closest('[data-t]');
  if (!b) return false;
  const marks = ensureMarks(p);
  const m = marks.find(x => x.id === b.dataset.id);
  if (b.dataset.t === 'del' && m) { marks.splice(marks.indexOf(m), 1); touch(p); rerender(); return true; }
  if (b.dataset.t === 'explain' && m) {
    if (!pickModel(state.settings, 'taste')) { toast('Connect an AI first, in AI settings.', 'error'); return true; }
    b.disabled = true; b.textContent = 'Looking closely…';
    try { await explainMark(p, m); touch(p); } catch (err) { toast(err.message, 'error'); }
    rerender(); return true;
  }
  return false;
}

// ---------- the reader ----------
export function renderReader(main, p, sourceId) {
  const s = ensureStyle(p);
  const marks = ensureMarks(p);
  const src = s.sources.find(x => x.id === sourceId);
  if (!src) { go(`#/b/${p.id}/style`); return; }
  const pages = pagesOf(src.text);
  state.ui.tastePage ||= {};
  let page = Math.min(state.ui.tastePage[src.id] ?? src.page ?? 0, pages.length - 1);
  const find = findState(p);
  let finds = state.ui.tasteFinds?.src === src.id && state.ui.tasteFinds.page === page ? state.ui.tasteFinds.list : [];

  const mine = () => marks.filter(m => m.sourceId === src.id);
  const draw = () => {
    if ($('.marks-more')) state.ui.allMarks = $('.marks-more').open;
    const scrolled = $('.reader-side')?.scrollTop || 0;
    finds = state.ui.tasteFinds?.src === src.id && state.ui.tasteFinds.page === page ? state.ui.tasteFinds.list : [];
    main.innerHTML = `
    <div class="reader-page">
      <div class="reader-col">
        <div class="row-between reader-top">
          <a class="link-btn" href="#/b/${p.id}/style">← Style guide</a>
          <div class="pager">
            <button class="btn-ghost" data-r="prev" ${page ? '' : 'disabled'}>‹ Back</button>
            <span class="small muted">Page ${page + 1} of ${pages.length}</span>
            <input type="range" min="1" max="${pages.length}" value="${page + 1}" data-r="jump" aria-label="Jump to page">
            <button class="btn-ghost" data-r="next" ${page < pages.length - 1 ? '' : 'disabled'}>Next ›</button>
          </div>
        </div>
        <h1 class="display sm">${esc(src.name)}</h1>
        <p class="muted small reader-tip">Select any words that grab you, then press <b>I like this</b> (or <b>Not my style</b>). Tell it what you noticed if you can. Loose words are fine.</p>
        <article class="reader-text" id="reader-text">${pages[page].map(x => `<p>${esc(x)}</p>`).join('')}</article>
        <div class="pager bottom">
          <button class="btn btn-outline sm" data-r="prev" ${page ? '' : 'disabled'}>‹ Back</button>
          <button class="btn btn-outline sm" data-r="next" ${page < pages.length - 1 ? '' : 'disabled'}>Next page ›</button>
        </div>
      </div>
      <aside class="reader-side">
        <section class="velvet card">
          <h2 class="display sm">What you've marked here <span class="muted small">(${mine().length})</span></h2>
          ${mine().length ? (list => list.slice(0, 3).join('') + (list.length > 3 ? `<details class="marks-more"${state.ui.allMarks ? ' open' : ''}><summary class="small">${list.length - 3} more</summary>${list.slice(3).join('')}</details>` : ''))(mine().slice().reverse().map(m => markCard(m, { reader: true }))) : '<p class="empty">Nothing yet. Select some words in the book to start.</p>'}
          <p class="muted small">Everything you mark here teaches the AI. It uses the technique, never the author's sentences. All your marks are on the Style page.</p>
        </section>
        <section class="velvet card">
          <h2 class="display sm">Let the AI look too</h2>
          <p class="muted small">Pick what you want it to look for. It can read just this page, or go through the whole book and bring back the best moments of each kind. Keep the ones that feel right.</p>
          ${kindChips(p)}
          <input class="field" data-hunt-note placeholder="Anything else, in your words (optional)" value="${esc(find.note)}">
          <button class="btn btn-outline sm" data-r="scan">Find moments on this page</button>
          <div id="finds">${finds.map(f => `
            <div class="tmark find" data-find="${f.id}">
              <div class="tmark-head"><span class="chip gold">${esc(kindLabel(f.kind))}</span><span class="grow"></span></div>
              <blockquote>${esc(f.quote)}</blockquote>
              <div class="tmark-ai"><b>${esc(f.ai.name)}</b>${f.ai.term ? ` <span class="muted small">· <i>${esc(f.ai.term)}</i></span>` : ''}<p>${esc(f.ai.what)}</p></div>
              <div class="row-actions"><button class="btn btn-gold sm" data-r="keep" data-id="${f.id}">Yes, I love this</button><button class="btn btn-outline sm" data-r="nope" data-id="${f.id}">Not my style</button><button class="btn-ghost sm" data-r="skip" data-id="${f.id}">Skip</button></div>
            </div>`).join('')}</div>
          <div class="hunt-whole"><h3>In the whole book</h3>${pickModel(state.settings, 'taste') ? huntBox(p, src.id) : '<p class="small">No AI connected yet. <a href="#/settings">Connect one with your own key</a>.</p>'}</div>
        </section>
      </aside>
    </div>`;
    $('.reader-side').scrollTop = scrolled;
    paintMarks();
  };

  // Show marked passages in the text (CSS highlights; the text itself is untouched).
  const paintMarks = () => {
    if (!window.CSS?.highlights || typeof Highlight === 'undefined') return;
    const art = $('#reader-text'); if (!art) return;
    const chars = [];
    const walker = document.createTreeWalker(art, NodeFilter.SHOW_TEXT);
    for (let n; (n = walker.nextNode());) for (let i = 0; i < n.data.length; i++) if (!/\s/.test(n.data[i])) chars.push([n, i]);
    const key = chars.map(([n, i]) => n.data[i]).join('');
    const rangeFor = text => {
      const q = squash(text); if (!q) return null;
      const at = key.indexOf(q); if (at < 0) return null;
      const [sn, so] = chars[at]; const [en, eo] = chars[at + q.length - 1];
      const r = new Range(); r.setStart(sn, so); r.setEnd(en, eo + 1); return r;
    };
    const love = [], dis = [], found = [];
    for (const m of mine()) { const r = rangeFor(m.text); if (r) (m.dislike ? dis : love).push(r); }
    for (const f of [...finds, ...huntFindsFor(p, src.id)]) { const r = rangeFor(f.quote); if (r) found.push(r); }
    CSS.highlights.set('taste-love', new Highlight(...love));
    CSS.highlights.set('taste-not', new Highlight(...dis));
    CSS.highlights.set('taste-find', new Highlight(...found));
  };

  const setPage = n => { page = Math.max(0, Math.min(pages.length - 1, n)); state.ui.tastePage[src.id] = page; src.page = page; touch(p); draw(); main.scrollIntoView?.({ block: 'start' }); window.scrollTo(0, 0); };

  const addMark = async (text, kinds, note, dislike, ai = null) => {
    const m = { id: uid(), sourceId: src.id, sourceName: src.name, text, kinds, note, dislike: !!dislike, ai, at: Date.now() };
    marks.push(m); touch(p); draw();
    if (!ai && pickModel(state.settings, 'taste')) {
      try { await explainMark(p, m); touch(p); } catch (err) { toast(err.message, 'error'); }
      if (state.route.name === 'style' && state.route.params.item === src.id) draw();
    }
  };

  // The floating "I like this" button over a selection, then the little form.
  const floater = () => document.getElementById('taste-float');
  const hideFloat = () => floater()?.remove();
  const onSelect = () => {
    const sel = getSelection();
    const art = $('#reader-text');
    if (!sel || sel.isCollapsed || !art || !art.contains(sel.anchorNode) || !art.contains(sel.focusNode)) return hideFloat();
    const text = sel.toString().trim();
    if (text.length < 3) return hideFloat();
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    let f = floater();
    if (!f) { f = document.createElement('div'); f.id = 'taste-float'; f.className = 'taste-float velvet'; document.body.append(f); }
    f.innerHTML = `<button class="btn btn-gold sm" data-f="love">I like this</button><button class="btn btn-outline sm" data-f="not">Not my style</button>`;
    f.style.top = `${Math.max(8, rect.top + scrollY - 48)}px`;
    f.style.left = `${Math.min(innerWidth - 260, Math.max(8, rect.left + scrollX))}px`;
    f.dataset.text = text;
    f.onmousedown = ev => ev.preventDefault();
    f.onclick = ev => { const b = ev.target.closest('[data-f]'); if (b) { hideFloat(); openForm(f.dataset.text, b.dataset.f === 'not'); } };
  };

  const openForm = (text, dislike) => {
    document.getElementById('taste-form')?.remove();
    const back = document.createElement('div');
    back.id = 'taste-form'; back.className = 'modal-back';
    const picked = new Set();
    back.innerHTML = `
      <div class="modal velvet taste-modal" role="dialog" aria-label="Mark this passage">
        <div class="row-between"><h2 class="display sm">${dislike ? 'Not my style' : 'What grabbed you?'}</h2><button class="btn-ghost label" data-close>Cancel</button></div>
        <blockquote>${esc(text.length > 600 ? text.slice(0, 600) + '…' : text)}</blockquote>
        <p class="muted small">Tap what it is${dislike ? ' that you don\'t want' : ''}. Pick more than one, or none if you're not sure: the AI will work it out.</p>
        <div class="kind-chips">${[...kindsFor(p).base, ...kindsFor(p).fit, kindOf('other')].map(k => `<button class="chip-btn" data-k="${k.id}" title="${esc(k.hint)}">${k.label}${k.hint ? `<span class="muted small"> ${esc(k.hint)}</span>` : ''}</button>`).join('')}</div>
        <textarea class="field" id="taste-note" rows="3" placeholder="${dislike ? 'What puts you off? Any words are fine, e.g. too much telling, he sounds like a robot' : 'In your own words, any way you like, e.g. the way his hand stops on the door, you know he wants her but he doesn\'t say it'}"></textarea>
        <div class="row-actions"><button class="btn btn-gold" data-save>${pickModel(state.settings, 'taste') ? 'Save and explain it to me' : 'Save'}</button></div>
      </div>`;
    back.addEventListener('click', ev => {
      if (ev.target === back || ev.target.closest('[data-close]')) return back.remove();
      const k = ev.target.closest('[data-k]');
      if (k) { const id = k.dataset.k; picked.has(id) ? picked.delete(id) : picked.add(id); k.classList.toggle('on', picked.has(id)); return; }
      if (ev.target.closest('[data-save]')) {
        const note = $('#taste-note', back).value.trim();
        back.remove(); getSelection()?.removeAllRanges();
        addMark(text, [...picked], note, dislike);
      }
    });
    document.body.append(back);
    $('#taste-note', back).focus();
  };

  // Bring one passage into view, e.g. from "See it in the book".
  const showQuote = q => {
    const want = squash(q).slice(0, 60);
    const el = [...$$('#reader-text p')].find(x => { const t = squash(x.textContent); return t.includes(want) || (t.length > 20 && want.startsWith(t.slice(-60))); });
    el?.scrollIntoView({ block: 'center' });
  };

  draw();
  if (state.ui.tasteShow) { const q = state.ui.tasteShow; state.ui.tasteShow = ''; requestAnimationFrame(() => showQuote(q)); }

  main.onmouseup = () => setTimeout(onSelect, 0);
  main.onkeyup = e => { if (e.shiftKey) onSelect(); };
  document.addEventListener('mousedown', function off(e) {
    if (!document.body.contains(main) || state.route.params.item !== src.id) { hideFloat(); document.removeEventListener('mousedown', off); return; }
    if (!e.target.closest('#taste-float')) hideFloat();
  });
  main.oninput = e => { if ('huntNote' in e.target.dataset) handleHuntInput(e); };
  main.onchange = e => { if (e.target.dataset.r === 'jump') setPage(+e.target.value - 1); };
  main.onclick = async e => {
    if (await handleMarkClick(e, p, draw)) return;
    if (handleHuntClick(e, p, draw, { goTo: (n, q) => { if (n !== page) setPage(n); showQuote(q); } })) return;
    const g = e.target.closest('[data-t="goto"]');
    if (g) { const m = marks.find(x => x.id === g.dataset.id); if (m) { const n = pageOfQuote(pages, m.text); if (n !== page) setPage(n); } return; }
    const b = e.target.closest('[data-r]');
    if (!b) return;
    const r = b.dataset.r;
    if (r === 'prev') setPage(page - 1);
    if (r === 'next') setPage(page + 1);
    if (r === 'scan') {
      if (!pickModel(state.settings, 'taste')) return toast('Connect an AI first, in AI settings.', 'error');
      b.disabled = true; b.textContent = 'Reading the page…';
      try {
        const { finds: list } = await findMoments(p, src, pages[page].join('\n\n'), find.kinds, find.note);
        state.ui.tasteFinds = { src: src.id, page, list };
        if (!list.length) toast('Nothing on this page stood out. Try the next page, or pick other kinds of moment.');
      } catch (err) { toast(err.message, 'error'); }
      draw();
    }
    if (r === 'keep' || r === 'nope' || r === 'skip') {
      const f = finds.find(x => x.id === b.dataset.id);
      if (!f) return;
      state.ui.tasteFinds.list = finds.filter(x => x !== f);
      if (r === 'skip') return draw();
      addMark(f.quote, [f.kind], '', r === 'nope', f.ai);
    }
  };
}
