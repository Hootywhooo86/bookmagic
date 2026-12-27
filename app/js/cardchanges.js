// Changes to scene cards that the AI suggests and the author approves first: rewrite a card, add one, take one out.
// Used by "Change" on a couple (love.js) and "Work on this chapter" (chapterplan.js).
// Scenes with writing in them are never changed, and neither is a card the author edited since the AI read it.
import { allScenes, findChapter, newScene, htmlToText } from './store.js';

export const isWritten = s => !!htmlToText(s.html).trim();
const list = v => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
const num = t => Number(String(t || '').replace(/\D/g, '')) - 1;

/** The book as the AI is about to see it. Scenes may be edited while it thinks. */
export const cardsNow = p => allScenes(p).map(x => ({ id: x.scene.id, title: x.scene.title, before: x.scene.summary, where: x.chapter.title, chapterId: x.chapter.id }));

export function charNamed(p, name) {
  const n = String(name || '').trim().toLowerCase();
  return (n && p.codex.find(e => e.type === 'character' && (e.name.toLowerCase() === n || e.name.toLowerCase().split(/\s+/)[0] === n.split(/\s+/)[0]))) || null;
}

/** Tidy the AI's list. raw: [{ type: edit|add|remove, scene: "S3", title, summary, pov, why }]. "C5" as the scene of an "add" means the start of chapter 5. */
export function cleanChanges(p, raw, scenes, chapterIds = []) {
  const seen = new Set();
  return list(raw).map(x => {
    const kind = String(x?.type || '').toLowerCase();
    if (!['edit', 'add', 'remove'].includes(kind)) return null;
    if (kind !== 'remove' && !String(x.summary || '').trim()) return null;
    const why = String(x.why || ''), pov = String(x.pov || ''), summary = String(x.summary || '').trim();
    if (kind === 'add' && /^\s*c/i.test(x.scene || '')) {
      const ch = findChapter(p, chapterIds[num(x.scene)])?.chapter;
      return ch ? { kind, sceneId: '', chapterId: ch.id, before: '', title: String(x.title || 'New scene'), summary, pov, where: `at the start of ${ch.title}`, why, on: true, raw: x } : null;
    }
    const at = scenes[num(x?.scene)];
    if (!at) return null;
    if (kind !== 'add') { if (seen.has(at.id)) return null; seen.add(at.id); }
    const live = allScenes(p).find(y => y.scene.id === at.id);
    const written = kind !== 'add' && live && isWritten(live.scene);
    return { kind: written ? 'written' : kind, sceneId: at.id, chapterId: at.chapterId, before: at.before, title: String(kind === 'remove' ? at.title : x.title || at.title), summary, pov, where: `${kind === 'add' ? 'after ' : ''}${at.where} / ${at.title}`, why, on: !written, raw: x };
  }).filter(Boolean);
}

/** Put the ticked changes in the book. dress(scene, change) finishes a card that was added or rewritten. */
export function applyChanges(p, changes, dress = () => {}) {
  let done = 0, skipped = 0;
  const lastAdded = new Map(); // several new scenes at the same place keep their order
  const find = id => allScenes(p).find(x => x.scene.id === id);
  for (const c of changes.filter(x => x.on && x.kind !== 'written')) {
    c.drop = false;
    const at = find(c.sceneId);
    if (c.kind === 'add') {
      const s = newScene(c.title); s.summary = c.summary; s.gap = true;
      s.pov = charNamed(p, c.pov)?.id || '';
      const place = c.sceneId || c.chapterId;
      const after = find(lastAdded.get(place)) || at;
      const chapter = after?.chapter || (!c.sceneId && findChapter(p, c.chapterId)?.chapter);
      if (!chapter) { skipped++; continue; }
      dress(s, c);
      chapter.scenes.splice(after ? chapter.scenes.indexOf(after.scene) + 1 : 0, 0, s);
      lastAdded.set(place, s.id); done++;
      continue;
    }
    // Written or edited by hand since the preview: leave it.
    if (!at || isWritten(at.scene) || at.scene.summary !== c.before) { skipped++; continue; }
    if (c.kind === 'edit') { at.scene.title = c.title; at.scene.summary = c.summary; dress(at.scene, c); done++; } else c.drop = true;
  }
  // Scenes are taken out last, so new ones placed after them still land.
  for (const c of changes.filter(x => x.drop)) {
    const at = find(c.sceneId);
    if (at.chapter.scenes.length < 2) { at.scene.summary = ''; at.scene.title = 'New scene'; } // never leave a chapter with nothing in it
    else at.chapter.scenes.splice(at.chapter.scenes.indexOf(at.scene), 1);
    done++;
  }
  return { done, skipped };
}
