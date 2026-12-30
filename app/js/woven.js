// Which of the author's notes the plan already knows about. A plan is built from the storylines, couples, Codex and
// concept as they were that day; whatever is added or changed later is not in it until it is fitted in (weave.js).
//   p.woven = { key: fingerprint of the note when the plan last took it in }
// Keys: arc:<id>, love:<couple key>, codex:<entry id>, concept, story.
// Imports nothing that builds AI requests, so any page can use it.
import { esc, go, touch } from './app.js';
import { allScenes } from './store.js';
import { mentionsIn } from './codex.js';
import { hasPlan, layerRows } from './couples.js';
import { roleWords } from './roles.js';
import { openFold } from './fold.js';

const join = list => list.map(x => String(x ?? '').trim()).filter(Boolean).join('\n');
const print = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return `${s.length}.${h.toString(36)}`; };
const names = (p, ids) => ids.map(id => p.codex.find(e => e.id === id)?.name).filter(Boolean);

/** Everything the author can fit into a plan: [{ key, group, label, text }]. text is what they wrote, in full. */
export function sourcesOf(p) {
  const arcs = (p.layers?.arcs || []).filter(a => a.text.trim() || a.points.some(x => x.text.trim())).map(a => ({
    key: `arc:${a.id}`, group: 'Storylines', label: a.title.trim() || a.kind, who: a.who,
    text: join([`${a.title.trim() || a.kind} (${a.kind.toLowerCase()}${a.who.length ? `; who: ${names(p, a.who).join(', ')}` : ''})`, a.text, ...a.points.map(x => x.text.trim() && `- ${x.text.trim()}`)]),
  }));
  const couples = layerRows(p).filter(r => r.who.length > 1).map(r => ({
    key: `love:${r.key}`, group: 'Relationships', label: r.label, who: r.who,
    text: join([`${names(p, r.who).join(' & ')} (${r.kind.toLowerCase()})`, r.dyn.length && `Dynamic: ${r.dyn.join(', ')}`, r.arc]),
  }));
  const entries = p.codex.filter(e => (e.description || '').trim() || e.interview?.some(x => x.a)).map(e => ({
    key: `codex:${e.id}`, group: e.type === 'character' ? 'Characters' : e.type === 'location' ? 'Places' : 'Other Codex notes', label: e.name, who: [e.id],
    text: join([`${e.name} (${[e.type, roleWords(e)].filter(Boolean).join(', ')})`, e.description, ...(e.interview || []).filter(x => !x.folded && x.a).map(x => `${x.q} ${x.a}`)]),
  }));
  const loose = [
    { key: 'concept', group: 'Your big notes', label: 'My concept in Layers', who: [], text: join([p.layers?.concept]) },
    { key: 'story', group: 'Your big notes', label: 'My Story map', who: [], text: join([p.premise, p.keyMoments]) },
  ].filter(x => x.text);
  return [...arcs, ...couples, ...entries, ...loose];
}
export const printOf = (p, key) => { const x = sourcesOf(p).find(y => y.key === key); return x ? print(x.text) : ''; };

export const printsOf = p => Object.fromEntries(sourcesOf(p).map(x => [x.key, print(x.text)]));

/** The plan has taken these in, as they are now. No keys: all of them. */
export function markWoven(p, keys = null) {
  const all = sourcesOf(p);
  if (!keys) p.woven = {};
  for (const x of all) if (!keys || keys.includes(x.key)) (p.woven ||= {})[x.key] = print(x.text);
}

/** A whole new plan was made from the notes as they were then (printsOf). What the author changed while the AI was
 *  planning is still news. Couples are not: the plan itself writes how their story goes. */
export function planMade(p, then) {
  markWoven(p);
  for (const k of Object.keys(p.woven)) if (!k.startsWith('love:') && then[k] !== p.woven[k]) { if (then[k]) p.woven[k] = then[k]; else delete p.woven[k]; }
}

// A plan from before this existed: take the notes as they are now for known, except people, places and
// storylines that no scene card names.
function ensureWoven(p) {
  if (p.woven || !hasPlan(p)) return;
  markWoven(p);
  const cards = allScenes(p).map(x => `${x.scene.title} ${x.scene.summary}`).join('\n');
  const seen = new Set([...mentionsIn(p.codex.filter(e => e.track !== false), cards).map(e => e.id), ...allScenes(p).map(x => x.scene.pov), ...p.codex.filter(e => e.track === false).map(e => e.id)]);
  for (const x of sourcesOf(p)) {
    const e = x.key.startsWith('codex:') && p.codex.find(y => y.id === x.who[0]);
    if (e ? ['character', 'location'].includes(e.type) && e.role !== 'bg' && !seen.has(e.id) : x.key.startsWith('arc:') && x.who.length && !x.who.some(id => seen.has(id))) delete p.woven[x.key];
  }
}

/** Every note with what the plan knows of it: news is 'new', 'changed' or ''. */
export function sourcesNow(p) {
  ensureWoven(p);
  const extras = new Set(p.codex.filter(e => e.role === 'bg').map(e => `codex:${e.id}`)); // background characters need no place in the plan
  return sourcesOf(p).map(x => ({ ...x, news: !p.woven || extras.has(x.key) || p.woven[x.key] === print(x.text) ? '' : p.woven[x.key] ? 'changed' : 'new' }));
}

/** The button beside a storyline, a couple or a Codex entry that leads to "Add something new to your plan". */
export function fitButton(p, key, cls = 'btn btn-outline sm') {
  if (!hasPlan(p)) return '';
  ensureWoven(p);
  return `<button class="${cls}" data-fit="${esc(key)}" title="See which chapters this belongs in. Nothing changes until you say yes.">Fit this into my plan</button>`;
}
export function handleFitClick(e, p) {
  const key = e.target.closest('[data-fit]')?.dataset.fit;
  if (!key) return false;
  const d = (p.weaveDraft ||= { text: '', keys: [] });
  d.keys = [key];
  touch(p); openFold('weave');
  go(`#/b/${p.id}/plan`);
  setTimeout(() => document.querySelector('#weave')?.scrollIntoView({ block: 'start' }), 150);
  return true;
}
