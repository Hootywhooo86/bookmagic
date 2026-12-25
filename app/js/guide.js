// The order a love story is planned in: who is with whom (Relationships), how it all fits together
// (Layers), then the Plan, which is built from both. Until the plan exists, a strip at the top of
// each of those pages says where the author is and what comes next. Every step can be skipped.
import { esc } from './app.js';
import { hasPlan, layerRows, fixedSteps } from './couples.js';
import { hasArcs } from './arcs.js';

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
