// Shared app state and small helpers used by every view.
import { idb, loadSettings, saveSettings, today, projectWords } from './store.js';

export const state = {
  projects: [],
  settings: null,
  route: { name: 'library', params: {} },
  ui: { rightTab: 'scene', chatId: null, codexFilter: '' },
};

// Optional features, switched on or off in Account. Everything starts switched on.
export const featureOn = name => state.settings?.features?.[name] !== false;

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inline = x => x.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<i>$2</i>').replace(/^#{1,4}\s*/gm, '');
export const paras = s => esc(s).split(/\n{2,}/).map(x => `<p>${inline(x).replace(/\n/g, '<br>')}</p>`).join('');
// AI answers saved into plain-text notes lose their markdown stars and hashes.
export const plain = s => String(s || '').replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/^#{1,4}\s*/gm, '').trim();

export async function boot() {
  state.projects = await idb.allProjects();
  state.settings = await loadSettings();
}

export const hooks = { onTouch: null, touch: [] };

export const project = id => state.projects.find(p => p.id === (id || state.route.params.book));

// ---- saving: debounced, with a visible status ----
const timers = new Map();
export function setSaveStatus(text) {
  const el = $('#save-status');
  if (el) { el.textContent = text; el.dataset.state = text === 'Saved' ? 'ok' : 'busy'; }
}
export function touch(p, { now = false } = {}) {
  p.updated = Date.now();
  try { hooks.onTouch?.(p); } catch (e) { console.warn(e); }
  for (const f of hooks.touch) { try { f(p); } catch (e) { console.warn(e); } }
  setSaveStatus('Saving…');
  clearTimeout(timers.get(p.id));
  const doSave = async () => {
    try { await idb.putProject(structuredClone(p)); setSaveStatus('Saved'); }
    catch (e) { setSaveStatus('Not saved!'); toast('Could not save to this browser: ' + e.message, 'error'); }
  };
  if (now) return doSave();
  timers.set(p.id, setTimeout(doSave, 500));
}
export async function addProject(p) {
  state.projects.push(p);
  await idb.putProject(structuredClone(p));
}
export async function removeProject(id) {
  state.projects = state.projects.filter(p => p.id !== id);
  await idb.deleteProject(id);
}
export function persistSettings() { try { hooks.onSettings?.(); } catch (e) { console.warn(e); } return saveSettings(state.settings); }

// Track words written today for the daily goal.
export function recordWords(p, delta) {
  if (!delta) return;
  const d = today();
  p.history[d] = Math.max(0, (p.history[d] || 0) + delta);
}
export function goalLine(p) {
  const done = p.history[today()] || 0;
  return { done, goal: p.goals.daily, total: projectWords(p) };
}

// ---- toasts ----
// more: { ms: how long it stays, link: { href, label } }
export function toast(msg, kind = 'info', { ms = kind === 'error' ? 7000 : 3000, link } = {}) {
  let box = $('#toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.append(box); }
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  if (link) { const a = document.createElement('a'); a.href = link.href; a.textContent = link.label; t.append(' ', a); }
  box.append(t);
  setTimeout(() => t.classList.add('out'), ms);
  setTimeout(() => t.remove(), ms + 600);
}

export function go(hash) { if (location.hash !== hash) location.hash = hash; else window.dispatchEvent(new HashChangeEvent('hashchange')); }

export function download(name, content, type = 'text/plain') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

export const fmt = n => (Number(n) || 0).toLocaleString();
export function ago(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(ts).toLocaleDateString();
}
