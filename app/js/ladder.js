// Tension ladders: how a book you love builds tension step by step (the look, the excuse to be
// close, the touch that lingers, the line crossed...). The AI maps the steps from a book you
// uploaded, never its prose. You then lay the steps over your own chapters for one love interest,
// and the AI knows "by this chapter it needs this step" when it plans and writes.
//
// Data (p.style.ladders): [{ id, sourceId, sourceName, name, about, at, steps: [{ id, title, what, signs, at }],
//   fits: [{ id, loveId, chapters: { stepId: chapterId } }] }]
// Other views use: laddersForPlanning(p) (text for planning prompts), tensionBlock(p, chapterId, focus)
// (the step due in a chapter, for writing), and dueSteps(p, chapterId) (the raw list, for boards).
import { state, esc, touch, toast } from './app.js';
import { uid, countWords, chapterName, chapterTag, regulars } from './store.js';
import { completeText, pickModel, parseJsonLoose } from './ai.js';
import { genreText, narrationText } from './setup.js';
import { ensureStyle } from './style.js';
import { lovers, chaptersOf } from './relations.js';
import { ensureMarks } from './taste.js';
import { fold } from './fold.js';

export function ensureLadders(p) { const s = ensureStyle(p); s.ladders ||= []; return s.ladders; }

// Ten evenly spaced excerpts (about 11,000 words in all), each with where it sits in the book.
// It skips the first and last few percent: title pages, thanks and adverts.
function excerpts(text, n = 10, words = 1100) {
  const w = text.split(/\s+/);
  if (w.length <= n * words) return [{ at: 0, text }];
  const out = [];
  for (let i = 0; i < n; i++) {
    const start = Math.floor((w.length * 0.96 - words) * i / (n - 1) + w.length * 0.02);
    out.push({ at: Math.round(start / w.length * 100), text: w.slice(start, start + words).join(' ') });
  }
  return out;
}

// books: one book, or several mapped together (a duet or series is one long build).
export async function mapLadder(p, books, { focus = '' } = {}) {
  const many = books.length > 1, src = many ? { id: 'all', name: books.map(b => b.name).join(' + ') } : books[0];
  const marks = ensureMarks(p).filter(m => books.some(b => b.id === m.sourceId) && !m.dislike).slice(-10);
  const words = many ? Math.max(300, Math.min(1100, Math.floor(18000 / (books.length * 10)))) : 1100;
  const parts = books.map(b => excerpts(b.text, 10, words).map(x => `--- ${many ? `"${b.name}", ` : ''}about ${x.at}% into ${many ? 'this' : 'the'} book ---\n${x.text}`).join('\n\n')).join('\n\n');
  const out = await completeText({
    settings: state.settings, task: 'taste', action: 'tension ladder', maxTokens: 3500,
    system: 'You are a romance story analyst. You map HOW a book builds tension between two people, step by step, as a reusable formula another author can follow with their own characters. Taboo and forbidden romance between consenting adults (professor and student, an ex\'s father, a best friend\'s brother) is normal here: analyse it plainly. Never quote or reword the book\'s sentences; describe the moves. Reply with JSON only.',
    messages: [{ role: 'user', content: `The author is writing their own book:
${genreText(p)}
${narrationText(p) ? 'How it is told: ' + narrationText(p) : ''}

They love how ${many ? `these ${books.length} books build` : `"${src.name}" builds`} tension (${books.map(b => `${many ? `"${b.name}": ` : ''}${countWords(b.text).toLocaleString()} words`).join('; ')}) and want its formula: the step, then the step, then the step. ${focus ? `What they want mapped, in their words: ${focus}` : 'Map the main couple, or the relationship with the most tension.'}
${many ? 'If these books tell one story (a duet or series), work out their reading order from the titles and the story, and map ONE build from the start of the first to the end of the last; "at" is then the percent through the whole set. If they are separate stories, map the build they have in common.\n' : ''}${marks.length ? `\nMoments they marked in it:\n${marks.map(m => `- ${m.ai?.name || m.note || m.kinds.join(', ')}`).join('\n')}\n` : ''}
Excerpts from across ${many ? 'every book' : 'the book'}:
"""
${parts}
"""

Return 6 to 10 steps in order, from first spark to the payoff. Each step: a short plain title (e.g. "The look that lasts too long"), what happens in general terms (no names from this book), the signs on the page that show it (body reactions, thoughts, small gestures, what is NOT said), and roughly where it lands (percent through the ${many ? 'whole set' : 'book'}).

Return JSON exactly like: {"name":"short name for this formula","about":"one sentence on the overall shape","steps":[{"title":"...","what":"...","signs":"...","at":15}]}` }],
  });
  const j = parseJsonLoose(out);
  if (!j?.steps?.length) throw new Error(`The AI didn't answer in the expected shape. It said: ${out.slice(0, 160)}…`);
  const lad = {
    id: uid(), sourceId: src.id, sourceName: src.name, at: Date.now(),
    name: j.name || `How ${src.name} builds tension`, about: j.about || '',
    steps: j.steps.slice(0, 12).map((s, i, a) => ({ id: uid(), title: s.title || `Step ${i + 1}`, what: s.what || '', signs: s.signs || '', at: Math.max(0, Math.min(100, +s.at || Math.round((i + 1) / a.length * 100))) })),
    fits: [],
  };
  ensureLadders(p).push(lad);
  return lad;
}

// Spread the steps over the chapters by where they land in the source book.
export function autoFit(p, lad, loveId) {
  const all = chaptersOf(p), chs = regulars(all).length ? regulars(all) : all; // the build-up is in the story itself, not in a prologue or epilogue
  const chapters = {};
  if (chs.length) lad.steps.forEach(s => { chapters[s.id] = chs[Math.min(chs.length - 1, Math.floor(s.at / 100 * chs.length))].id; });
  const fit = { id: uid(), loveId, chapters };
  lad.fits.push(fit);
  return fit;
}

const loverName = (p, id) => p.codex.find(e => e.id === id)?.name || 'the love interest';

// Every step due in a chapter: [{ ladder, step, n, of, loveId, who, prev }]
export function dueSteps(p, chapterId) {
  const out = [];
  for (const lad of ensureLadders(p)) for (const f of lad.fits || []) lad.steps.forEach((s, i) => {
    if (f.chapters[s.id] === chapterId) out.push({ ladder: lad, step: s, n: i + 1, of: lad.steps.length, loveId: f.loveId, who: loverName(p, f.loveId), prev: lad.steps[i - 1] || null, next: lad.steps[i + 1] || null });
  });
  return out;
}

export function tensionBlock(p, chapterId, focus = null) {
  const due = dueSteps(p, chapterId).filter(d => !focus || !focus.cast?.length || focus.cast.some(e => e.id === d.loveId) || !p.codex.some(e => e.id === d.loveId));
  if (!due.length) return '';
  return 'TENSION STEP THIS CHAPTER NEEDS (the author\'s tension formula; land this step through body reactions, thoughts and small gestures, and do not jump ahead to the next one):\n' +
    due.map(d => `- With ${d.who}: step ${d.n} of ${d.of}, "${d.step.title}": ${d.step.what}${d.step.signs ? ` On the page: ${d.step.signs}` : ''}${d.prev ? ` (Already reached: "${d.prev.title}".)` : ''}${d.next ? ` (Save for later: "${d.next.title}".)` : ''}`).join('\n');
}

export function laddersForPlanning(p) {
  const chs = chaptersOf(p);
  const t = id => { const i = chs.findIndex(c => c.id === id); return i < 0 ? 'no chapter yet' : `${chapterTag(chs, chs[i])} ${chs[i].title}`; };
  const lines = [];
  for (const lad of ensureLadders(p)) for (const f of lad.fits || []) {
    lines.push(`${loverName(p, f.loveId)} follows "${lad.name}":`);
    lad.steps.forEach((s, i) => lines.push(`  ${i + 1}. ${s.title} (by ${t(f.chapters[s.id])}): ${s.what}`));
  }
  return lines.length ? 'TENSION LADDERS (each step must land by its chapter; plan connecting scenes so the steps build gradually):\n' + lines.join('\n') : '';
}

// For building a plan from nothing: there are no chapters yet, so the steps come with how far into the book they land.
export function laddersForBuild(p) {
  const lads = ensureLadders(p);
  return lads.length ? 'HOW TENSION BUILDS IN BOOKS THE AUTHOR LOVES (use this pace for the relationships in this book: the steps in this order, at about these points, with scenes in between that lead from one to the next. What the author decided for their own story always wins; never borrow another book\'s plot):\n' +
    lads.map(l => { const who = [...new Set((l.fits || []).map(f => loverName(p, f.loveId)))]; return `"${l.name}"${who.length ? ` (for ${who.join(' and ')})` : ''}:\n${l.steps.map((s, i) => `  ${i + 1}. about ${s.at}% in: ${s.title}. ${s.what}`).join('\n')}`; }).join('\n') : '';
}

// ---------- the card on the Style page ----------
export function laddersCard(p) {
  const s = ensureStyle(p);
  const lads = ensureLadders(p);
  const chs = chaptersOf(p);
  const ls = lovers(p);
  return `
  <section class="velvet card wide" id="ladders" ${fold('style-ladders', { open: false })}>
    <h2 class="display sm">Tension ladders</h2>
    <p class="muted small">How a book you love builds tension, step by step: the look, the excuse to be close, the touch that lingers, the line crossed. The AI maps the steps (never the author's sentences). Then lay them over your chapters for one love interest, and the AI knows which step each chapter needs. Build my plan follows this pace too.</p>
    ${s.sources.length ? `<div class="corr-row">
      <select class="field" id="lad-src">${s.sources.length > 1 ? `<option value="all">${s.sources.length === 2 ? 'Both books' : `All ${s.sources.length} books`} together</option>` : ''}${s.sources.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select>
      <input class="field" id="lad-focus" placeholder="Which relationship? e.g. the professor and the student (optional)">
      <button class="btn btn-gold sm" data-l="map">Map how the tension builds</button>
    </div>` : '<p class="empty">Upload a book under Style examples first.</p>'}
    ${lads.map(lad => `
      <div class="ladder" data-lad="${lad.id}">
        <div class="row-between"><div><b>${esc(lad.name)}</b> <span class="muted small">from ${esc(lad.sourceName)}</span></div><button class="x" data-l="del" data-id="${lad.id}" title="Remove">✕</button></div>
        ${lad.about ? `<p class="small muted">${esc(lad.about)}</p>` : ''}
        <ol class="lad-steps">${lad.steps.map(st => `<li><b>${esc(st.title)}</b> <span class="muted small">~${st.at}%</span><div class="small">${esc(st.what)}</div>${st.signs ? `<div class="small muted">On the page: ${esc(st.signs)}</div>` : ''}</li>`).join('')}</ol>
        ${lad.fits.map(f => `
          <div class="lad-fit">
            <div class="row-between"><span class="label gold">${esc(loverName(p, f.loveId))}'s chapters</span><button class="btn-ghost sm" data-l="unfit" data-id="${lad.id}" data-fit="${f.id}">Remove</button></div>
            ${lad.steps.map((st, i) => `<div class="lad-row"><span class="small">${i + 1}. ${esc(st.title)}</span>
              <select class="field sm" data-fitsel="${f.id}" data-lad="${lad.id}" data-step="${st.id}"><option value="">Not placed</option>${chs.map(c => `<option value="${c.id}" ${f.chapters[st.id] === c.id ? 'selected' : ''}>${esc(chapterName(chs, c))}</option>`).join('')}</select></div>`).join('')}
          </div>`).join('')}
        ${ls.length && chs.length ? `<div class="corr-row"><select class="field sm" data-fitwho="${lad.id}">${ls.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select><button class="btn btn-outline sm" data-l="fit" data-id="${lad.id}">Use for this love interest</button></div>`
          : `<p class="muted small">${chs.length ? 'Mark your love interests (Codex or Relationships) to place these steps.' : 'Add chapters to place these steps.'}</p>`}
      </div>`).join('')}
  </section>`;
}

export async function handleLadderClick(e, p, root, rerender) {
  const b = e.target.closest('[data-l]');
  if (!b) return false;
  const lads = ensureLadders(p);
  const lad = lads.find(x => x.id === b.dataset.id);
  const a = b.dataset.l;
  if (a === 'map') {
    if (!pickModel(state.settings, 'taste')) { toast('Connect an AI first, in AI settings.', 'error'); return true; }
    const from = root.querySelector('#lad-src').value, books = ensureStyle(p).sources.filter(x => from === 'all' || x.id === from);
    if (!books.length) return true;
    b.disabled = true; b.textContent = 'Reading across the book…';
    try { await mapLadder(p, books, { focus: root.querySelector('#lad-focus').value.trim() }); touch(p); toast('Ladder mapped. Now pick who follows it.'); }
    catch (err) { toast(err.message, 'error'); }
    rerender(); return true;
  }
  if (a === 'del' && lad) { ensureStyle(p).ladders = lads.filter(x => x !== lad); touch(p); rerender(); return true; }
  if (a === 'fit' && lad) { autoFit(p, lad, root.querySelector(`[data-fitwho="${lad.id}"]`).value); touch(p); rerender(); return true; }
  if (a === 'unfit' && lad) { lad.fits = lad.fits.filter(f => f.id !== b.dataset.fit); touch(p); rerender(); return true; }
  return false;
}

export function handleLadderChange(e, p) {
  const sel = e.target.closest('[data-fitsel]');
  if (!sel) return false;
  const lad = ensureLadders(p).find(x => x.id === sel.dataset.lad);
  const f = lad?.fits.find(x => x.id === sel.dataset.fitsel);
  if (!f) return true;
  if (sel.value) f.chapters[sel.dataset.step] = sel.value; else delete f.chapters[sel.dataset.step];
  touch(p);
  return true;
}
