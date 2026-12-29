// "Check my notes" on the Plan. Cards can move on while what hangs on a chapter stays behind: a relationship step on the
// chapter where the scene used to be, a timeline moment in the wrong place, or an old chapter number inside a plot point.
// The AI compares them with the plan as it is now. The author sees every correction first; nothing changes before that.
import { state, $, esc, touch, toast } from './app.js';
import { chapterName, findChapter, sayTags, specialOf, tagReader } from './store.js';
import { completeJson, pickModel } from './ai.js';
import { bookSystem } from './prompts.js';
import { chaptersOf } from './relations.js';
import { hasPlan } from './couples.js';
import { keepCopy } from './drafts.js';
import { cardsBehind, cardsMatch } from './chapterwish.js';
import { fold } from './fold.js';
import { C, applyMoments, applyNotes, autoMomentsText, list, momentsNow, notesHere, num, pictureFor, readMoments, readNotes, redraw as redrawChapter } from './chapterplan.js';

const ROLE = 'You are a careful continuity editor. You put a novelist\'s notes in the right chapter and never change their story. Reply with JSON only.';
const S = p => ((state.ui.tidy ||= {})[p.id] ||= {});
const NUMBERED = /\bC\d+\b|\bchapter \d/i;

// What the author keeps on a chapter that names another chapter by number.
const numbered = p => chaptersOf(p).flatMap(c => [
  ...(NUMBERED.test(c.wish?.text || '') ? [{ chapterId: c.id, pointId: '', before: c.wish.text }] : []),
  ...(c.wish?.points || []).filter(x => NUMBERED.test(x.text)).map(x => ({ chapterId: c.id, pointId: x.id, before: x.text })),
]);

function prompt(p, notes, texts) {
  const chs = chaptersOf(p), name = id => { const c = findChapter(p, id).chapter; return `${chapterName(chs, c)}`; };
  return {
    system: bookSystem(p, ROLE),
    messages: [{ role: 'user', content: `${pictureFor(p, []).text}

${autoMomentsText(p)}RELATIONSHIP NOTES, WITH THE CHAPTER EACH ONE IS ON:
${notes.map((x, i) => `[R${i + 1}] ${name(x.chapterId)}, ${x.label}${x.stage ? ` (${x.stage})` : ''}: ${x.before || '(no note)'}`).join('\n') || '(none)'}

${texts.length ? `PLOT POINTS AND WISHES THAT NAME A CHAPTER BY NUMBER:\n${texts.map((x, i) => `[X${i + 1}] on ${name(x.chapterId)}: ${x.before}`).join('\n')}\n\n` : ''}The author changed chapters, and some notes stayed behind. The scene cards, together with what the author decided for a chapter, say what happens where. Find only what is in the wrong place or carries an old number. Do not improve, reword or add anything.
1. "notes": relationship notes from the R list that describe something another chapter shows. "chapter" is the tag of the chapter that shows it. Only when that chapter clearly shows this same moment. A step that no chapter shows any more, or a second copy of a step that is already on the right chapter, gets "remove": true.
2. "moments": timeline moments, by number, whose chapter is wrong in the same way, with the right "chapter". A second copy of a moment gets "remove": true. If a moment's words hold a chapter number that is wrong, give the corrected "text".
3. "texts": from the X list, when a chapter number or a tag like C3 in it is wrong or written as a tag: the complete text again with only that corrected, written as "Chapter 3"${chs.some(c => specialOf(c) === 'prologue') ? ' or "the prologue". Older texts were written when the prologue was counted as chapter 1, so their numbers can be one too high; look at what happens in the chapter to see which one is meant' : ''}.
If you are not sure about one, leave it out. Leave a list empty when there is nothing.

Return JSON exactly like: {"notes":[{"note":"R1","chapter":"C2"},{"note":"R7","remove":true}],"moments":[{"n":12,"chapter":"C4"}],"texts":[{"x":"X1","text":"..."}]}` }],
  };
}

const gone = raw => list(raw).map(x => (x?.remove === true ? { ...x, text: '', stage: '', chapter: '' } : { ...x, stage: undefined, text: x?.text || undefined }));

async function check(p) {
  const s = S(p), c = C();
  if (c.busy) { toast('The AI is still working on your chapters. Try again when it is done.'); return; }
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  c.busy = { id: 'tidy', what: 'tidy' }; s.preview = null; s.done = ''; redraw(p);
  try {
    const chs = chaptersOf(p), chapterOf = tagReader(chs), moments = momentsNow(p), notes = chs.flatMap(x => notesHere(p, x, { stages: true })), texts = numbered(p);
    const { value, cut } = await completeJson({ settings: state.settings, task: 'chat', action: 'tidy', maxTokens: 8000, ...prompt(p, notes, texts) }, 'notes', 'what is in the wrong chapter');
    if (cut) throw new Error('The AI stopped before it had gone through everything, so nothing was changed. Press the button again.');
    const used = new Set();
    const pv = {
      notes: readNotes(p, gone(value.notes), notes, chapterOf, { stages: true }),
      moments: readMoments(p, gone(value.moments), moments, chapterOf),
      texts: list(value.texts).map(x => { const t = texts[num(x?.x)], text = sayTags(chs, x?.text || '').trim(); return t && text && text !== t.before.trim() && !used.has(t) && used.add(t) ? { ...t, text, on: true } : null; }).filter(Boolean),
    };
    [...pv.notes, ...pv.moments].forEach(x => { if (!x.text && !x.to) x.on = false; }); // the author ticks what may go
    if (pv.notes.length + pv.moments.length + pv.texts.length) s.preview = pv;
    else s.done = 'Everything is in the right chapter.';
  } catch (e) { toast(e.message, 'error'); }
  c.busy = null; redraw(p);
}

function apply(p, rerender) {
  const s = S(p), pv = s.preview;
  if (!pv) return;
  if (C().busy) { toast('The AI is still working on your chapters. Try again when it is done.'); return; }
  keepCopy(p, 'putting notes in the right chapter');
  let left = 0;
  for (const x of pv.texts.filter(x => x.on)) {
    const c = findChapter(p, x.chapterId)?.chapter, at = x.pointId ? c?.wish?.points.find(y => y.id === x.pointId) : c?.wish;
    if (!at || at.text !== x.before) { left++; continue; }
    const behind = cardsBehind(c);
    at.text = x.text;
    if (!behind) cardsMatch(c); // only a number changed
  }
  left += applyNotes(p, pv.notes) + applyMoments(p, pv.moments);
  const n = [...pv.texts, ...pv.notes, ...pv.moments].filter(x => x.on).length - left;
  s.preview = null; s.done = `${n} correction${n === 1 ? '' : 's'} made.`;
  touch(p, { now: true }); rerender();
  toast(`${s.done}${left ? ` ${left} left alone because you changed ${left === 1 ? 'it' : 'them'} meanwhile.` : ''}`);
}

function redraw(p) {
  const el = $('#tidy');
  if (el?.dataset.book === p.id) el.outerHTML = tidyView(p);
  redrawChapter(p);
}

export function tidyView(p) {
  if (!hasPlan(p)) return '';
  const s = S(p), pv = s.preview, busy = C().busy, chs = chaptersOf(p);
  const place = id => { const c = findChapter(p, id)?.chapter; return c ? esc(chapterName(chs, c)) : 'No chapter yet'; };
  const row = (key, x, i, what) => `
        <div class="gap-item ${x.on ? '' : 'off'}"><label class="check small"><input type="checkbox" data-tidy-in="${key}" data-i="${i}" ${x.on ? 'checked' : ''}> <b>${what}</b></label>
          ${x.to ? `<p class="small">${place(x.chapterId)} <span class="muted">moves to</span> <b>${place(x.to)}</b></p>` : `<p class="small muted">On ${place(x.chapterId)}</p>`}
          ${x.before && x.text !== x.before ? `<p class="small muted"><s>${esc(x.before)}</s></p>` : ''}<p class="small">${x.text ? esc(x.text) : x.to ? '' : 'Tick this if it can go'}</p></div>`;
  return `
    <section class="velvet card" id="tidy" data-book="${p.id}" ${fold('tidy')}>
      <h2 class="display sm">Check that your notes are in the right chapter</h2>
      <p class="muted small">Changed or moved chapters? Relationship steps, timeline moments and chapter numbers in your plot points can stay behind on the old chapter. The AI finds them and shows you where each one belongs.</p>
      <div class="row-actions"><button class="btn ${pv ? 'btn-outline' : 'btn-gold'} sm" data-tidy="check" ${busy ? 'disabled' : ''}>${busy?.id === 'tidy' ? 'Reading your plan…' : pv ? 'Check again' : 'Check my notes'}</button><span class="muted small">${esc(s.done || 'You see every correction first.')}</span></div>
      ${pv ? `<div class="chapter-preview">
        ${pv.notes.length ? `<span class="lbl">Relationships</span>${pv.notes.map((x, i) => row('notes', x, i, `${esc(x.label)}${x.stage ? `: ${esc(x.stage)}` : ''}`)).join('')}` : ''}
        ${pv.moments.length ? `<span class="lbl">Timeline</span>${pv.moments.map((x, i) => row('moments', x, i, 'Moment')).join('')}` : ''}
        ${pv.texts.length ? `<span class="lbl">Chapter numbers in what you wrote</span>${pv.texts.map((x, i) => row('texts', x, i, x.pointId ? 'Plot point' : 'What you want in this chapter')).join('')}` : ''}
        <div class="row-actions"><button class="btn btn-gold sm" data-tidy="apply">Make these corrections</button><button class="btn-ghost label" data-tidy="drop">Don't change anything</button></div>
        <p class="muted small">Untick anything that is already right. Notes that may be old or double are only taken out if you tick them.</p>
      </div>` : ''}
    </section>`;
}

export function handleTidyClick(e, p, rerender) {
  const op = e.target.closest('[data-tidy]')?.dataset.tidy;
  if (!op) return false;
  if (op === 'check') check(p);
  else if (op === 'apply') apply(p, rerender);
  else { S(p).preview = null; redraw(p); }
  return true;
}
export function handleTidyInput(e, p) {
  const t = e.target, k = t.dataset.tidyIn;
  if (!k) return false;
  S(p).preview[k][Number(t.dataset.i)].on = t.checked;
  t.closest('.gap-item').classList.toggle('off', !t.checked);
  return true;
}
