// The on/off switches for optional features, on the Account page. All start switched on.
import { state, esc, persistSettings, toast } from './app.js';
import { fold } from './fold.js';

export const FEATURES = [
  { id: 'balance', label: 'Balance check', what: 'A ⚖ Balance button under the page that shows how much of the book each love interest gets, one column per POV character.' },
  { id: 'readAloud', label: 'Read aloud', what: 'A 🔊 Read aloud button that reads your scene out, with a different voice for each character and the narrator.' },
  { id: 'autopilot', label: 'Autopilot drafting', what: 'Writes scene after scene from your beats, with your whole plan, Codex and story so far in mind, pausing after each one so you can steer.' },
  { id: 'check', label: 'Read-through', what: 'A Check tab beside your writing, where a second AI reads a page, a chapter or the whole book and lists slips, loose ends and facts that don\'t match.' },
  { id: 'interview', label: 'Codex interview', what: 'The AI asks you questions about a Codex entry, finds new angles to explore, and lets you add photos and documents to it.' },
  { id: 'calendar', label: 'Story calendar', what: 'Puts a book on a real calendar (semesters, holidays, sport seasons) and warns when something happens at the wrong time of year. Each book still switches it on for itself, in its Plan.' },
  { id: 'epub', label: 'ePub export', what: 'Export your book as an ePub, ready for Kindle (Send to Kindle or Amazon KDP), Apple Books and Kobo.' },
];

export function featuresCard() {
  const f = state.settings?.features || {};
  return `
    <section class="velvet card" id="features-card" ${fold('features')}>
      <h2 class="display sm">Features</h2>
      <p class="muted small">Switch extras on or off. Switching one off just hides it; nothing is deleted.</p>
      <ul class="feature-list">${FEATURES.map(x => `
        <li><label class="switch-row"><input type="checkbox" data-feature="${x.id}" ${f[x.id] === false ? '' : 'checked'}><span class="switch" aria-hidden="true"></span>
          <span><b>${esc(x.label)}</b><br><span class="muted small">${esc(x.what)}</span></span></label></li>`).join('')}
      </ul>
    </section>`;
}

export function wireFeatures() {
  const card = document.getElementById('features-card');
  if (!card) return;
  card.onchange = async e => {
    const id = e.target.dataset.feature;
    if (!id) return;
    state.settings.features = { ...(state.settings.features || {}), [id]: e.target.checked };
    await persistSettings();
    toast(`${FEATURES.find(x => x.id === id).label} switched ${e.target.checked ? 'on' : 'off'}.`);
  };
}
