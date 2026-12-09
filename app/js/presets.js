// Presets: a saved set of "Which AI does what" choices (models, instructions, Setting the mood,
// creativity) under a name, e.g. "Romance novel writer". Kept in settings, so they sync to the account.
// A book can have its own preset; opening that book switches to it.
import { state, persistSettings, toast } from './app.js';
import { uid } from './store.js';

const snapshot = s => structuredClone({ tasks: s.tasks || {}, taskInstructions: s.taskInstructions || {}, autoMood: s.autoMood, creativity: s.creativity });

export const presets = () => (state.settings.presets ||= []);
export const activePreset = () => presets().find(x => x.id === state.settings.activePreset) || null;

export function savePreset(name) {
  const s = state.settings;
  const same = presets().find(x => x.name.toLowerCase() === name.toLowerCase());
  if (same) Object.assign(same, snapshot(s), { at: Date.now() });
  else presets().push({ id: uid(), name, ...snapshot(s), at: Date.now() });
  s.activePreset = (same || presets().at(-1)).id;
  return persistSettings();
}

export function applyPreset(id, { quiet = false } = {}) {
  const pr = presets().find(x => x.id === id);
  if (!pr) return false;
  const s = state.settings;
  s.tasks = { ...s.tasks, ...structuredClone(pr.tasks) };
  s.taskInstructions = structuredClone(pr.taskInstructions || {});
  if (pr.autoMood) s.autoMood = pr.autoMood;
  if (pr.creativity != null) s.creativity = pr.creativity;
  s.activePreset = id;
  persistSettings();
  if (!quiet) toast(`"${pr.name}" is on.`);
  return true;
}

export function deletePreset(id) {
  const s = state.settings;
  s.presets = presets().filter(x => x.id !== id);
  if (s.activePreset === id) s.activePreset = null;
  for (const p of state.projects) if (p.preset === id) p.preset = null;
  return persistSettings();
}

// Has anything changed since the preset was applied or saved?
export const presetChanged = () => { const a = activePreset(); return !!a && JSON.stringify(snapshot(state.settings)) !== JSON.stringify(snapshot(a)); };

// First run after this update: keep the author's current setup as "Romance novel writer".
export function seedPresets() {
  const s = state.settings;
  if (s.presetsSeeded) return;
  s.presetsSeeded = true;
  if (!presets().length) { presets().push({ id: uid(), name: 'Romance novel writer', ...snapshot(s), at: Date.now() }); s.activePreset = presets()[0].id; }
  persistSettings();
}

// Opening a book that has its own preset switches to it.
export function presetForBook(p) {
  if (!p?.preset || p.preset === state.settings.activePreset) return;
  const pr = presets().find(x => x.id === p.preset);
  if (pr) { applyPreset(pr.id, { quiet: true }); toast(`This book uses your "${pr.name}" AI setup.`); }
}
