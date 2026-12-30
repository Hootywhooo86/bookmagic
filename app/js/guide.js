// The order a love story is planned in: who is with whom (Relationships), how it all fits together
// (Layers), then the Plan, which is built from both. Until the plan exists, a strip at the top of
// each of those pages says where the author is and what comes next. Every step can be skipped.
import { esc } from './app.js';
import { ensureLayers, hasPlan, isLoveKind, layerRows, fixedSteps } from './couples.js';
import { hasArcs, looseArcs } from './arcs.js';
import { mentionsIn } from './codex.js';
import { allScenes, regulars, specialOf } from './store.js';
import { chaptersOf } from './relations.js';
import { ensureStyle } from './style.js';
import { povCast, povStyle, wrongScenes } from './pov.js';
import { coupleTold, grouped, hasNotes, isMain, isSkipped, noTellers, readiness } from './ready.js';

const STEPS = [
  { id: 'love', label: 'Who is with whom', text: 'Pick every couple, then their dynamic and how their story goes. Leave blank what you don\'t know yet.', next: 'Next: how it all fits together' },
  { id: 'layers', label: 'How it all fits together', text: 'Pour out your concept, or talk it through with the AI. Add your villain arcs and other storylines too. If you want to decide what happens in which chapter, press <b>Map it into chapters</b>. You can also skip this one.', next: 'Next: the plan' },
  { id: 'plan', label: 'The plan', text: 'Check the Story map below, then press <b>Build my plan</b>. It is built from everything you told Bookmagic in the first two steps.' },
];

export const isLoveStory = p => (p.genre?.genres || []).some(g => /romance|romantasy|erotica/i.test(g)) || layerRows(p).length > 0;

export function stepsBar(p, at) {
  if (hasPlan(p) || !isLoveStory(p)) return '';
  const i = STEPS.findIndex(s => s.id === at);
  return `
    <nav class="velvet card plan-steps" aria-label="Steps to your plan">
      <ol class="stepper">${STEPS.map((s, n) => `<li class="${n === i ? 'on' : ''}"><a href="#/b/${p.id}/${s.id}" ${n === i ? 'aria-current="step"' : ''}><span>${n + 1}</span>${s.label}</a></li>`).join('')}</ol>
      <div class="row-between"><p class="small">${STEPS[i].text}</p>
        ${STEPS[i + 1] ? `<a class="btn btn-gold sm" href="#/b/${p.id}/${STEPS[i + 1].id}">${STEPS[i].next}</a>` : ''}</div>
    </nav>`;
}

// On the Story map: what the plan will be built from, and what is still empty.
export function builtFrom(p, chapters) {
  if (!isLoveStory(p) && !hasArcs(p)) return '';
  const rows = layerRows(p);
  const l = p.layers;
  const n = fixedSteps(p, chapters).length;
  const told = [l.concept.trim() && 'your concept', hasArcs(p) && 'your villain arcs and storylines', l.chat.length && 'your talk with the AI'].filter(Boolean).join(', ');
  return `
    <div class="built-from small">
      <b>The plan is built from</b>
      <span>✓ the Story map above</span>
      <span>${rows.length ? `✓ <a href="#/b/${p.id}/love">Relationships</a>: ${esc(rows.map(r => r.label).join(', '))}` : `○ <a href="#/b/${p.id}/love">Relationships</a>: nobody yet`}</span>
      <span>${told ? `✓ <a href="#/b/${p.id}/layers">Layers</a>: ${told}` : `○ <a href="#/b/${p.id}/layers">Layers</a>: nothing yet (optional)`}</span>
      ${n ? `<span>✓ ${n} step${n === 1 ? '' : 's'} already set in ${n === 1 ? 'a chapter' : 'chapters'}</span>` : ''}
    </div>`;
}

// Before "Write my book": every part of the planning, what is in it and what is still missing.
// The book is written from these, so an empty one is something the AI will have to make up.
const some = (names, n = 4) => esc(names.slice(0, n).join(', ')) + (names.length > n ? ` and ${names.length - n} more` : '');
const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export function planCheck(p) {
  const l = ensureLayers(p), st = ensureStyle(p);
  const scenes = allScenes(p), chs = chaptersOf(p);
  const planned = scenes.filter(x => (x.scene.summary || '').trim());
  const empty = scenes.filter(x => !(x.scene.summary || '').trim() && !x.scene.words && !isSkipped(p, `cards:${x.chapter.id}`));
  const people = p.codex.filter(e => e.type === 'character'), rest = p.codex.length - people.length;
  const noNotes = people.filter(e => e.role !== 'bg' && isMain(p, e) && !hasNotes(e) && !isSkipped(p, `about:${e.id}`)).map(e => e.name);
  // The AI reads somebody's notes in the scenes that name them. Nobody names them: nobody reads them.
  const text = planned.map(x => x.scene.summary).join('\n');
  const inPlan = new Set(mentionsIn(p.codex, text));
  const unused = people.filter(e => e.role !== 'bg' && !inPlan.has(e) && !scenes.some(x => x.scene.pov === e.id)).map(e => e.name);
  const rows = layerRows(p), untold = rows.filter(r => r.who.length > 1 && (r.main || isLoveKind(r.kind)) && !coupleTold(p, r) && !isSkipped(p, `love:${r.key}`)).map(r => r.label);
  const notes = chs.filter(c => Object.values(c.layer || {}).some(Boolean)).length;
  const layers = [l.concept.trim() && 'your concept', hasArcs(p) && 'villain arcs and storylines', l.chat.length && 'your talk with the AI', notes && `notes for ${count(notes, 'chapter')}`].filter(Boolean);
  const time = p.timeline || [], loose = time.filter(e => !e.backstory && !chs.some(c => c.id === e.chapterId)).length;
  const style = [st.houseRules.trim() && 'house rules', (st.sheet.trim() || st.writing.trim()) && 'your style', st.formula.trim() && 'chapter formula', st.musts?.trim() && 'what every chapter must have'].filter(Boolean);
  const tellers = povCast(p), wrong = wrongScenes(p).filter(x => !x.written);
  const row = (page, name, has, missing = '') => ({ page, name, has, missing });
  return [
    row('plan', 'Scenes', planned.length && `${count(planned.length, 'scene')} planned in ${count(regulars(chs).length, 'chapter')}${[...new Set(chs.map(specialOf).filter(Boolean))].map(k => ` and ${k === 'prologue' ? 'a prologue' : 'an epilogue'}`).join('')}`, empty.length ? `${count(empty.length, 'scene has', 'scenes have')} nothing planned and will be skipped: ${some(empty.map(x => x.scene.title), 3)}` : ''),
    povStyle(p) !== 'none' && people.length && row('plan', 'Who tells the story', tellers.length ? some(tellers.map(e => e.name), 12) : !noTellers(p) && 'set on each scene card', tellers.length ? (wrong.length ? `${count(wrong.length, 'scene is', 'scenes are')} still told by ${some([...new Set(wrong.map(x => x.who.name))])}: fix ${wrong.length === 1 ? 'it' : 'them'} on your Plan first` : '') : noTellers(p) && !isSkipped(p, 'teller') ? 'nobody is picked, so the AI may give anybody a chapter' : ''),
    row('plan', 'Story map', ((p.premise || '').trim() || (p.keyMoments || '').trim()) && 'what your book is about'),
    row('codex', 'Codex', p.codex.length && [people.length && count(people.length, 'character'), rest && count(rest, 'place or other note', 'places and other notes')].filter(Boolean).join(', '),
      [noNotes.length && `nothing written about ${some(noNotes)}`, unused.length && `not in any planned scene: ${some(unused)}`].filter(Boolean).join('; ')),
    (rows.length || isLoveStory(p)) && row('love', 'Relationships', rows.length && some(rows.map(r => r.label), 6), untold.length ? `nothing yet about how it goes for ${some(untold)}` : ''),
    row('layers', 'Layers', layers.length && layers.join(', '), looseArcs(p) ? 'a storyline has nobody picked for it' : ''),
    row('plan', 'Timeline', time.length && count(time.length, 'moment'), loose ? `${count(loose, 'moment has', 'moments have')} no chapter yet, so the AI has to guess where ${loose === 1 ? 'it goes' : 'they go'}` : ''),
    row('style', 'Style', style.length && style.join(', ')),
  ].filter(Boolean);
}

// chapterId: the chapter about to be written ('' = the whole book). What they still need comes first, from the same list as the "Ready to write" bar.
export function planCheckList(p, chapterId = '') {
  const must = grouped(readiness(p, chapterId ? { only: [chapterId] } : { scope: 'book' }).must);
  const what = chapterId ? 'this chapter' : 'the book';
  return `${must.length ? `<p><b>Still missing for ${what}:</b></p><ul class="plan-needs">${must.slice(0, 8).map(x => `<li><a href="#/b/${p.id}/${x.page}">${esc(x.all.length > 1 ? `${x.all.length} chapters: ${x.short}` : x.label)}</a></li>`).join('')}${must.length > 8 ? `<li>and ${must.length - 8} more</li>` : ''}</ul>` : `<p class="good">✓ Everything the AI needs for ${what} is there.</p>`}
  <details class="ap-more"><summary class="small">Everything it will be written from</summary><ul class="plan-check">${planCheck(p).map(r => `<li class="${r.has && !r.missing ? 'ok' : 'gap'}"><span aria-hidden="true">${r.has ? '✓' : '○'}</span><div><a href="#/b/${p.id}/${r.page}">${r.name}</a>: ${r.has || 'nothing yet'}${r.missing ? `<div class="bad small">${r.missing[0].toUpperCase() + r.missing.slice(1)}</div>` : ''}</div></li>`).join('')}</ul></details>`;
}
