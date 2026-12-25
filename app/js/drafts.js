// Drafts: Draft 1, Draft 2… for each book. Starting a new draft keeps a copy of the current one,
// so you can revise freely, switch back, or pull back an earlier version of any single scene.
import { touch, toast } from './app.js';
import { allScenes, uid, projectWords, htmlToText, countWords } from './store.js';
import { fold } from './fold.js';

export function ensureDrafts(p) {
  p.drafts ||= [];
  p.draftName ||= 'Draft 1';
  return p;
}

const snapshot = p => ({ id: uid(), name: p.draftName, date: Date.now(), words: projectWords(p), acts: structuredClone(p.acts) });

export function startNewDraft(p) {
  ensureDrafts(p);
  p.drafts.push(snapshot(p));
  const n = Math.max(p.drafts.length + 1, ...p.drafts.map(d => Number(d.name.match(/\d+/)?.[0] || 0) + 1));
  p.draftName = `Draft ${n}`;
  touch(p, { now: true });
  toast(`${p.drafts.at(-1).name} is saved. You're now writing ${p.draftName}, starting from a copy.`);
}

// Quietly keep a copy of the plan as it is now, before the planner replaces it.
export function keepCopy(p, why = 'rebuilding') {
  ensureDrafts(p);
  p.drafts.push({ ...snapshot(p), name: `${p.draftName} (plan before ${why})` });
}

export function switchToDraft(p, id) {
  ensureDrafts(p);
  const i = p.drafts.findIndex(d => d.id === id);
  if (i < 0) return;
  const target = p.drafts[i];
  p.drafts[i] = snapshot(p);
  p.acts = structuredClone(target.acts);
  p.draftName = target.name;
  touch(p, { now: true });
  toast(`Now working on ${p.draftName}. Your other draft is kept.`);
}

export function renameDraft(p, name) { ensureDrafts(p); p.draftName = name.trim() || p.draftName; touch(p); }
export function deleteDraft(p, id) { ensureDrafts(p); p.drafts = p.drafts.filter(d => d.id !== id); touch(p); }

// Earlier versions of one scene, newest first.
export function sceneVersions(p, sceneId) {
  ensureDrafts(p);
  const out = [];
  for (const d of [...p.drafts].reverse()) {
    for (const a of d.acts) for (const c of a.chapters) for (const s of c.scenes) {
      if (s.id === sceneId && htmlToText(s.html).trim()) out.push({ draftId: d.id, draft: d.name, date: d.date, html: s.html, words: countWords(htmlToText(s.html)) });
    }
  }
  return out;
}

export function draftsCard(p) {
  ensureDrafts(p);
  return `
    <div class="velvet drafts-card" ${fold('drafts')}>
      <div class="label small">Drafts</div>
      <div class="draft-now"><span class="chip gold">Writing</span> <input class="field xs draft-name" data-draft="name" value="${p.draftName}" title="Rename this draft"> <span class="muted small">${projectWords(p).toLocaleString()} words</span></div>
      ${p.drafts.slice().reverse().map(d => `
        <div class="draft-old"><span class="grow">${d.name} <span class="muted small">· ${d.words.toLocaleString()} words · ${new Date(d.date).toLocaleDateString()}</span></span>
          <button class="link-btn small" data-draft="switch" data-id="${d.id}">Open</button>
          <button class="x" data-draft="delete" data-id="${d.id}" title="Delete this draft">✕</button></div>`).join('')}
      <button class="btn btn-outline sm" data-draft="new">+ Start a new draft</button>
      <p class="muted small">Keeps a copy of this draft, then you revise a copy. Earlier versions of each scene show in Write, under the Scene tab.</p>
    </div>`;
}
