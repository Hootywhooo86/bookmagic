// New-book setup, one small step at a time: name, how it's told, who's in it,
// who each person is, where it happens. Then show where each answer can be edited later.
import { addEnd } from './ends.js';
import { rolesFor, ROLES } from './roles.js';
import { state, $, esc, addProject, go } from './app.js';
import { newProject, newCodexEntry, uid } from './store.js';
import { plannedBook } from './layout.js';
import { seriesById, joinSeries, nextBookNo } from './series.js';
import { idb } from './store.js';
import { chapterOptions, setChapters, WORDS_PER_PAGE } from './storymap.js';
import { isLoveStory } from './guide.js';
import { dynChips, toggleDyn } from './dynamics.js';
import { putKv, getKv, signedIn } from './sync.js';

export const NARRATION = [
  { id: 'first-single', title: 'One narrator, told as "I"', sub: 'One character tells the whole story in their own words.', example: 'I knew the moment I saw him that he was trouble.', pov: 'single' },
  { id: 'first-multi', title: 'Several narrators, each as "I"', sub: 'Chapters take turns between characters, each telling their part in their own words.', example: 'MARA: I hated him on sight. / ELIAS: I counted eleven boats.', pov: 'multi' },
  { id: 'third-single', title: 'Follow one character, as "she" or "he"', sub: 'The story stays close to one character, seeing only what they see.', example: 'She knew the moment she saw him that he was trouble.', pov: 'single' },
  { id: 'third-multi', title: 'Follow several characters, as "she" or "he"', sub: 'Scenes take turns staying close to different characters.', example: 'Mara hated him on sight. Across the harbour, Elias counted boats.', pov: 'multi' },
  { id: 'omniscient', title: 'An all-seeing storyteller', sub: 'The narrator knows everything and can dip into anyone\'s thoughts.', example: 'Neither of them knew, that night, what the tide would take.', pov: 'none' },
];
export const GENRES = ['Romance', 'Romantasy', 'Fantasy', 'Science fiction', 'Mystery', 'Cozy mystery', 'Thriller', 'Crime', 'Horror',
  'Paranormal', 'Dystopian', 'Historical', 'Contemporary', 'Literary', "Women's fiction", 'Comedy', 'Adventure', 'Western',
  'LGBTQ+', 'Christian & inspirational', 'Erotica'];
export const ROMANCE_FLAVOURS = ['Romcom', 'Contemporary romance', 'Small-town romance', 'Sports romance', 'Billionaire romance', 'Mafia romance',
  'Dark romance', 'Romantic suspense', 'Historical romance', 'Paranormal romance', 'Shifter romance', 'Fae romance', 'MM romance', 'FF romance',
  'Why choose', 'Holiday romance', 'Second chance', 'Enemies to lovers', 'Fake dating', 'Forced proximity', 'Grumpy x sunshine', 'Slow burn'];
export const HEAT = [
  { id: 'sweet', title: 'Sweet', sub: 'Kissing at most. Doors stay closed.' },
  { id: 'warm', title: 'Warm', sub: 'Some heat, but the door closes before things get explicit.' },
  { id: 'steamy', title: 'Steamy', sub: 'Open-door scenes, written with some restraint.' },
  { id: 'spicy', title: 'Spicy', sub: 'Explicit, detailed open-door scenes for adult readers.' },
];
export const AUDIENCES = ['Adult', 'New adult', 'Young adult', 'Middle grade'];
const romantic = g => g.some(x => /romance|romantasy|erotica/i.test(x));

export function genreText(p) {
  const g = p.genre;
  if (!g || (!g.genres?.length && !g.flavours?.length)) return '';
  const parts = [];
  if (g.genres?.length) parts.push(`Genre: ${g.genres.join(', ')}`);
  if (g.flavours?.length) parts.push(`romance flavour and tropes: ${g.flavours.join(', ')}`);
  if (g.audience) parts.push(`audience: ${g.audience}`);
  const h = HEAT.find(x => x.id === g.heat);
  if (h) parts.push(`heat level: ${h.title} (${h.sub.toLowerCase().replace(/\.$/, "")})`);
  return parts.join('; ') + '. Write to the expectations of readers of this genre.';
}

export function genrePicker(g) {
  const isRom = romantic(g.genres || []);
  return `
    <div class="chips-pick">${GENRES.map(x => `<button class="pick ${g.genres?.includes(x) ? 'on' : ''}" data-genre="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    ${isRom ? `
    <label class="lbl">Romance flavour and tropes <span class="muted">(pick any)</span></label>
    <div class="chips-pick">${ROMANCE_FLAVOURS.map(x => `<button class="pick ${g.flavours?.includes(x) ? 'on' : ''}" data-flavour="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    <label class="lbl">Heat level</label>
    <div class="heat">${HEAT.map(h => `<button class="choice velvet ${g.heat === h.id ? 'on' : ''}" data-heat="${h.id}"><span class="label">${h.title}</span><span class="small muted">${h.sub}</span></button>`).join('')}</div>` : ''}
    <label class="lbl">Who is it for?</label>
    <div class="seg wide-seg">${AUDIENCES.map(a => `<button class="${g.audience === a ? 'on' : ''}" data-audience="${a}">${a}</button>`).join('')}</div>`;
}

// Shared click handling for the genre picker (setup and Plan). Returns true if it handled the click.
export function genreClick(t, g) {
  const tog = (arr, v) => (arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v]);
  if (t.dataset.genre) { g.genres = tog(g.genres || [], t.dataset.genre); if (!romantic(g.genres)) { g.flavours = []; g.heat = ''; } return true; }
  if (t.dataset.flavour) { g.flavours = tog(g.flavours || [], t.dataset.flavour); return true; }
  if (t.dataset.heat) { g.heat = g.heat === t.dataset.heat ? '' : t.dataset.heat; return true; }
  if (t.dataset.audience) { g.audience = g.audience === t.dataset.audience ? '' : t.dataset.audience; return true; }
  return false;
}

export const narrationById = id => NARRATION.find(n => n.id === id);

export function narrationText(p) {
  const n = narrationById(p.narration?.style);
  if (!n) return '';
  const tense = p.narration.tense === 'present' ? 'present tense' : 'past tense';
  const how = {
    'first-single': 'First person ("I"), one narrator',
    'first-multi': 'First person ("I"), several narrators taking turns; each scene is narrated by its POV character',
    'third-single': 'Close third person ("she/he"), staying with one character',
    'third-multi': 'Close third person ("she/he"), each scene staying with its POV character',
    'omniscient': 'Omniscient third person: an all-knowing narrator',
  }[n.id];
  return `${how}, ${tense}.`;
}

const STEPS = ['Name', 'Genre', 'How it\'s told', 'Characters', 'About them', 'Places', 'Story', 'Ready'];
let W;

// What the series' Book layout says about the book being made, if it was planned there.
const planned = () => { const s = state.ui.newSeries && seriesById(state.ui.newSeries); return s ? plannedBook(s, nextBookNo(s)) : null; };

function reset(title = '') {
  const plan = planned();
  W = { step: 0, title: title || plan?.title || '', author: '', genre: { genres: [], flavours: [], heat: '', audience: 'Adult' }, style: '', tense: 'past', chars: [], places: [], about: 0, premise: '', moments: '', chapters: plan?.chapters || 30 };
}

// Setup answers are kept as you go (in this browser, and in your account when signed in), so a
// refresh, a closed tab or another computer picks up where you left off.
const DRAFT = 'setup-draft';
let keepTimer, typingTimer;
function keep() {
  if (!W) return;
  W.savedAt = Date.now();
  const copy = structuredClone(W);
  idb.set(DRAFT, copy).catch(() => {});
  clearTimeout(keepTimer);
  keepTimer = setTimeout(() => { if (signedIn()) putKv('setup', copy).catch(() => {}); }, 3000);
}
async function dropDraft() {
  clearTimeout(keepTimer);
  await idb.set(DRAFT, null).catch(() => {});
  if (signedIn()) putKv('setup', null).catch(() => {});
}
// The unfinished setup, if any: the newest of this browser's copy and the account's copy.
export async function setupDraft() {
  let d = await idb.get(DRAFT).catch(() => null);
  if (signedIn()) {
    const r = await getKv('setup').catch(() => null);
    if (r && (!d || (r.savedAt || 0) > (d.savedAt || 0))) d = r;
  }
  return d && (d.title || d.chars?.length || d.step > 0) ? d : null;
}

export async function renderSetup(main, title) {
  if (!W) {
    const d = state.ui.freshSetup ? null : await setupDraft();
    state.ui.freshSetup = false;
    if (d && !title) W = d; else reset(title || '');
  } else if ((title || planned()) && W.step === 0 && !W.title) reset(title);
  draw(main);
}
// For the Save button and backup files: the setup in progress, if any.
export const currentSetup = () => (W && (W.title || W.chars?.length || W.step > 0) ? structuredClone(W) : null);
export async function saveSetupNow() {
  const d = currentSetup();
  if (!d) return false;
  if ($('#w-title') || $('#w-about') || $('#w-premise')) { save(); }
  W.savedAt = Date.now();
  await idb.set(DRAFT, structuredClone(W));
  if (signedIn()) await putKv('setup', structuredClone(W));
  return true;
}
export async function discardSetup() { W = null; await dropDraft(); }

function stepper() {
  return `<ol class="stepper">${STEPS.map((s, i) => `<li class="${i === W.step ? 'on' : i < W.step ? 'done' : ''}"><span>${i < W.step ? '✓' : i + 1}</span>${s}</li>`).join('')}</ol>`;
}

const pov = () => narrationById(W.style)?.pov || 'multi';
const povChars = () => W.chars.filter(c => c.role === 'pov');

function body() {
  if (W.step === 0) return `
    ${state.ui.newSeries && seriesById(state.ui.newSeries) ? `<p class="series-banner"> New book in <b>${esc(seriesById(state.ui.newSeries).name)}</b>. Characters, places, your style guide and story facts from the series come with it. Add the same names again and they'll link up.</p>` : ''}
    <h1 class="display">What's your book called?</h1>
    <p class="lede">A working title is fine. You can change it any time.</p>
    <label class="lbl">Book title</label>
    <input class="field big" id="w-title" value="${esc(W.title)}" placeholder="e.g. The Salt Lantern" maxlength="120">
    <label class="lbl">Your name, or pen name <span class="muted">(optional)</span></label>
    <input class="field" id="w-author" value="${esc(W.author)}" placeholder="e.g. D. Hooty">`;

  if (W.step === 1) return `
    <h1 class="display">What kind of book is it?</h1>
    <p class="lede">Click every genre that fits. Bookmagic remembers this and the AI writes to match it, every time.</p>
    ${genrePicker(W.genre)}`;

  if (W.step === 2) return `
    <h1 class="display">How is your book told?</h1>
    <p class="lede"><b>Point of view (POV)</b> means whose eyes we see the story through. Pick the one closest to your book. Not sure? Pick your best guess: you can change it later.</p>
    <div class="choices">${NARRATION.map(n => `
      <button class="choice velvet ${W.style === n.id ? 'on' : ''}" data-style="${n.id}">
        <span class="label">${n.title}</span>
        <span class="small muted">${n.sub}</span>
        <q>${esc(n.example)}</q>
      </button>`).join('')}</div>
    <label class="lbl">Tense</label>
    <div class="seg wide-seg">
      <button class="${W.tense === 'past' ? 'on' : ''}" data-tense="past">Past: "she walked"</button>
      <button class="${W.tense === 'present' ? 'on' : ''}" data-tense="present">Present: "she walks"</button>
    </div>`;

  if (W.step === 3) {
    const p = pov();
    const roleHelp = p === 'single' ? 'Mark the one character whose eyes we see through as the <b>narrator</b>.'
      : p === 'multi' ? 'Mark your main characters who tell part of the story as <b>Main / POV</b>. Bookmagic will keep each of their voices distinct.'
        : 'Add your main people. With an all-seeing narrator nobody needs to be marked as POV.';
    return `
    <h1 class="display">Who's in your story?</h1>
    <p class="lede">Add the main people, one at a time. Just names for now: you'll describe them next. ${roleHelp}</p>
    <div class="role-key small">${rolesFor(p).map(r => `<span><b>${esc(r.label)}</b>: ${esc(r.help)}</span>`).join('')}</div>
    <p class="muted small">Not sure? Pick your best guess. You can change it any time on the character's Codex page.</p>
    <div class="add-row">
      <input class="field big" id="w-char" placeholder="A character's name, e.g. Mara Quill" maxlength="80">
      <button class="btn btn-gold" data-w="add-char">Add</button>
    </div>
    <div class="people">${W.chars.length ? W.chars.map((c, i) => `
      <div class="person velvet">
        <span class="label">${esc(c.name)}</span>
        <span class="roles">
          ${rolesFor(p).map(r => `<button class="chip-btn ${c.role === r.id ? 'on' : ''}" data-role="${r.id}" data-i="${i}" title="${esc(r.help)}">${esc(r.label)}</button>`).join('')}
        </span>
        <button class="x" data-w="del-char" data-i="${i}" title="Remove">✕</button>
      </div>`).join('') : '<p class="empty">No one yet. Type a name and press Add.</p>'}</div>`;
  }

  if (W.step === 4) {
    const c = W.chars[W.about];
    if (!c) return `<h1 class="display">About your characters</h1><p class="lede">You didn't add any characters, so there's nothing to describe. Press Next.</p>`;
    const isPov = c.role === 'pov';
    return `
    <div class="label small gold">Character ${W.about + 1} of ${W.chars.length}</div>
    <h1 class="display">Who is ${esc(c.name)}?</h1>
    <p class="lede">A few sentences is plenty. Think about: how old they are, what they want, what they're afraid of, and one thing that makes them different.</p>
    <textarea class="field" id="w-about" rows="5" placeholder="e.g. A harbour pilot in her thirties. Blunt and superstitious. Wants to save her town without owing anyone.">${esc(c.description)}</textarea>
    ${isPov && pov() === 'single' ? '' : `
    <label class="lbl">Is ${esc(c.name)} a love interest?</label>
    <div class="seg"><button class="${c.love ? 'on' : ''}" data-love-w="1">Yes</button><button class="${c.love ? '' : 'on'}" data-love-w="0">No</button></div>
    ${c.love ? `
    <label class="lbl">What's the dynamic between them? <span class="muted">(tap any that fit; you can change it later)</span></label>
    ${dynChips('data-dyn', c.dynamics)}
    <div class="add-row"><input class="field" id="w-dyn" placeholder="Your own, e.g. Coach and athlete" maxlength="60"><button class="btn btn-outline sm" data-w="add-dyn">Add</button></div>` : ''}`}
    ${c.role === 'villain' ? `
    <label class="lbl">Does ${esc(c.name)} get a redemption arc?</label>
    <div class="seg">${[['yes', 'Yes'], ['no', 'No, stays a villain'], ['', 'Not sure yet']].map(([v, l]) => `<button class="${(c.redemption || '') === v ? 'on' : ''}" data-redeem-w="${v}">${l}</button>`).join('')}</div>` : ''}
    ${c.role !== 'bg' ? `
    <label class="lbl">Who do you picture ${esc(c.name)} as? <span class="muted">(optional: a character from a book or show you love)</span></label>
    <input class="field" id="w-inspo" value="${esc(c.inspo || '')}" placeholder="e.g. Xaden from Fourth Wing">
    <p class="muted small">Later, on ${esc(c.name)}'s Codex page, you can upload that book. The AI studies them, and you choose what ${esc(c.name)} gets and what to leave out.</p>` : ''}
    ${isPov ? `
    <label class="lbl">How does ${esc(c.name)} sound? <span class="muted">(optional, you can add it later)</span></label>
    <p class="muted small">Write or paste a few lines in ${esc(c.name)}'s voice. Bookmagic uses this to check that their scenes keep sounding like them.</p>
    <textarea class="field" id="w-voice" rows="5" placeholder="e.g. You don't argue with weather. You make your knots and you wait.">${esc(c.voiceSample)}</textarea>` : ''}`;
  }

  if (W.step === 5) return `
    <h1 class="display">Where does it happen?</h1>
    <p class="lede">Add a few important places, with a line about each. This is optional: press Next to skip.</p>
    <div class="add-row">
      <input class="field" id="w-place" placeholder="Place name, e.g. Greywater Harbour" maxlength="80">
      <input class="field" id="w-place-note" placeholder="One line about it (optional)">
      <button class="btn btn-gold" data-w="add-place">Add</button>
    </div>
    <div class="people">${W.places.map((pl, i) => `
      <div class="person velvet"><span class="label">${esc(pl.name)}</span><span class="small muted grow">${esc(pl.description)}</span><button class="x" data-w="del-place" data-i="${i}">✕</button></div>`).join('')}</div>`;

  if (W.step === 6) return `
    <h1 class="display">What's your book about?</h1>
    <p class="lede">Tell it however it comes out: who she is, who the guys are, what goes wrong, how it ends. Bookmagic builds your Plan from this${romantic(W.genre.genres) || W.chars.some(c => c.love) ? ' and from your relationships, which come next' : ', with the big moments laid out'}. Optional: press Next to skip.</p>
    <label class="lbl">The story</label>
    <textarea class="field" id="w-premise" rows="7" placeholder="e.g. Rosa moves back to her hometown to run her late gran's bar and ends up tangled with five men who all want her, and all hate each other...">${esc(W.premise)}</textarea>
    <label class="lbl">Everything else in your head <span class="muted">(optional: order of events, secrets, who finds out what and when)</span></label>
    <textarea class="field" id="w-moments" rows="5" placeholder="Brain dump, any order. e.g.&#10;Knox and Tate grew up together and it's taboo.&#10;Tate is Ryan's ex. Knox finds out later.&#10;Caleb learns Knox slept with Tate before the cabin trip.">${esc(W.moments)}</textarea>
    <label class="lbl" for="w-chapters">How many chapters would you like?</label>
    <select class="field sm" id="w-chapters">${chapterOptions(W.chapters || 30)}</select>
    <label class="check"><input type="checkbox" id="w-prologue" ${W.prologue ? 'checked' : ''}> Add a prologue</label>
    <label class="check"><input type="checkbox" id="w-epilogue" ${W.epilogue ? 'checked' : ''}> Add an epilogue</label>
    <p class="muted small">Your Plan is made to fit. You can change it later in Plan.</p>`;

  const n = narrationById(W.style);
  return `
    <h1 class="display">${esc(W.title || 'Untitled book')}</h1>
    <p class="lede">Here's what you set up. <b>Everything here can be changed later</b>, and each card shows where.</p>
    <div class="summary">
      <div class="velvet sum"><span class="label small gold">Genre</span><p>${esc([...W.genre.genres, ...W.genre.flavours].join(', ') || 'Not chosen')}${W.genre.heat ? ` · ${esc(HEAT.find(h => h.id === W.genre.heat).title)}` : ''}${W.genre.audience ? ` · ${esc(W.genre.audience)}` : ''}</p><p class="edit-where">✎ Edit in <b>Plan</b>, under "Genre"</p></div>
      <div class="velvet sum"><span class="label small gold">How it's told</span><p>${n ? esc(n.title) : 'Not chosen yet'}, ${W.tense} tense</p><p class="edit-where">✎ Edit in <b>Plan</b>, under "How it's told"</p></div>
      <div class="velvet sum"><span class="label small gold">Characters</span><p>${W.chars.length ? W.chars.map(c => esc(c.name) + (c.role && ROLES.some(r => r.id === c.role) ? ` (${esc(rolesFor(pov()).find(r => r.id === c.role)?.label || ROLES.find(r => r.id === c.role).label)})` : '')).join(', ') : 'None yet'}</p><p class="edit-where">✎ Edit, add or describe them in the <b>Codex</b></p></div>
      <div class="velvet sum"><span class="label small gold">Places</span><p>${W.places.length ? W.places.map(x => esc(x.name)).join(', ') : 'None yet'}</p><p class="edit-where">✎ Add more in the <b>Codex</b></p></div>
      <div class="velvet sum"><span class="label small gold">Voices</span><p>${povChars().length ? `${povChars().filter(c => c.voiceSample.trim()).length} of ${povChars().length} POV characters have a voice sample` : 'No POV characters'}</p><p class="edit-where">✎ Add voice samples in each character's <b>Codex</b> page</p></div>
      <div class="velvet sum"><span class="label small gold">Story</span><p>${W.premise ? esc(W.premise.slice(0, 140)) + (W.premise.length > 140 ? '…' : '') : 'Not written yet'}</p><p class="edit-where">✎ Edit in <b>Plan</b>, under "Story map"</p></div>
      <div class="velvet sum"><span class="label small gold">Length</span><p>${W.chapters || 30} chapters${W.prologue ? ', a prologue' : ''}${W.epilogue ? ', an epilogue' : ''}</p><p class="edit-where">✎ Edit in <b>Plan</b>, under "Goals"</p></div>
    </div>
    <p class="muted">${W.premise ? (romantic(W.genre.genres) || W.chars.some(c => c.love) ? 'Next: who is with whom and how it all fits together. Then Bookmagic builds your Plan from that.' : 'Press Start writing and Bookmagic builds your Plan from your story first.') : 'Your first chapter and scene are ready. Press Start writing.'}</p>`;
}

function draw(main) {
  keep();
  const last = W.step === STEPS.length - 1;
  main.innerHTML = `
  <div class="setup">
    ${stepper()}
    <div class="setup-card velvet">
      ${body()}
      <p class="w-err bad small" id="w-err"></p>
      <div class="setup-nav">
        ${W.step > 0 ? '<button class="btn btn-outline" data-w="back">Back</button>' : '<a class="btn btn-outline" href="#/">Cancel</a>'}
        <span class="grow"></span>
        ${[4, 5, 6].includes(W.step) ? '<button class="btn-ghost label" data-w="skip">Skip for now</button>' : ''}
        <button class="btn btn-gold" data-w="${last ? 'finish' : 'next'}">${last ? (W.premise && (romantic(W.genre.genres) || W.chars.some(c => c.love)) ? 'On to relationships' : 'Start writing') : 'Next'}</button>
      </div>
    </div>
  </div>`;
  const focus = $('#w-title') || $('#w-char') || $('#w-about') || $('#w-place');
  focus?.focus();

  main.onclick = e => {
    const t = e.target.closest('[data-w],[data-style],[data-tense],[data-role],[data-genre],[data-flavour],[data-heat],[data-audience],[data-love-w],[data-dyn],[data-redeem-w]');
    if (!t) return;
    save();
    if (genreClick(t, W.genre)) return draw(main);
    if (t.dataset.style) { W.style = t.dataset.style; return draw(main); }
    if (t.dataset.tense) { W.tense = t.dataset.tense; return draw(main); }
    if (t.dataset.role) {
      const c = W.chars[Number(t.dataset.i)];
      if (t.dataset.role === 'pov' && pov() === 'single') W.chars.forEach(x => { if (x.role === 'pov') x.role = 'main'; });
      c.role = t.dataset.role;
      return draw(main);
    }
    if (t.dataset.redeemW !== undefined) { W.chars[W.about].redemption = t.dataset.redeemW; keep(); return draw(main); }
    if (t.dataset.loveW) { W.chars[W.about].love = t.dataset.loveW === '1'; keep(); return draw(main); }
    if (t.dataset.dyn) { const c = W.chars[W.about]; c.dynamics = toggleDyn(c.dynamics, t.dataset.dyn); keep(); return draw(main); }
    const w = t.dataset.w;
    if (w === 'add-dyn') { const v = $('#w-dyn').value.trim(); if (v) { const c = W.chars[W.about]; c.dynamics = toggleDyn(c.dynamics, v); keep(); } return draw(main); }
    if (w === 'add-char') return addChar(main);
    if (w === 'del-char') { W.chars.splice(Number(t.dataset.i), 1); return draw(main); }
    if (w === 'add-place') return addPlace(main);
    if (w === 'del-place') { W.places.splice(Number(t.dataset.i), 1); return draw(main); }
    if (w === 'back') {
      if (W.step === 4 && W.about > 0) W.about--;
      else { W.step--; if (W.step === 4) W.about = Math.max(0, W.chars.length - 1); }
      return draw(main);
    }
    if (w === 'next' || w === 'skip') return next(main, w === 'skip');
    if (w === 'finish') return finish();
  };
  main.oninput = () => { save(); clearTimeout(typingTimer); typingTimer = setTimeout(keep, 800); };
  main.onkeydown = e => {
    if (e.key !== 'Enter' || e.target.tagName === 'TEXTAREA') return;
    e.preventDefault();
    if (e.target.id === 'w-char') addChar(main);
    else if (e.target.id === 'w-dyn') main.querySelector('[data-w="add-dyn"]').click();
    else if (e.target.id === 'w-place' || e.target.id === 'w-place-note') addPlace(main);
    else { save(); next(main); }
  };
}

function save() {
  if ($('#w-title')) { W.title = $('#w-title').value.trim(); W.author = $('#w-author').value.trim(); }
  if ($('#w-premise')) { W.premise = $('#w-premise').value.trim(); W.moments = $('#w-moments').value.trim(); W.chapters = Number($('#w-chapters').value) || 30; W.prologue = $('#w-prologue').checked; W.epilogue = $('#w-epilogue').checked; }
  if ($('#w-about') && W.chars[W.about]) {
    W.chars[W.about].description = $('#w-about').value.trim();
    if ($('#w-voice')) W.chars[W.about].voiceSample = $('#w-voice').value.trim();
    if ($('#w-inspo')) W.chars[W.about].inspo = $('#w-inspo').value.trim();
  }
}

function err(msg) { const e = $('#w-err'); if (e) e.textContent = msg; }

function addChar(main) {
  const inp = $('#w-char');
  const name = inp.value.trim();
  if (!name) return err('Type a name first.');
  const p = pov();
  const role = p === 'single' ? (povChars().length ? 'main' : 'pov') : p === 'multi' ? 'pov' : 'main';
  W.chars.push({ name, role, description: '', voiceSample: '' });
  draw(main);
}

function addPlace(main) {
  const name = $('#w-place').value.trim();
  if (!name) return err('Type a place name first.');
  W.places.push({ name, description: $('#w-place-note').value.trim() });
  draw(main);
}

function next(main, skip = false) {
  if (W.step === 0 && !W.title) return err('Give your book a title, even a working one.');
  if (W.step === 1 && !W.genre.genres.length) return err('Click at least one genre. You can change it later.');
  if (W.step === 2 && !W.style) return err('Pick the option closest to your book. You can change it later.');
  if (W.step === 3 && !W.chars.length) return err('Add at least one character. You can add more later.');
  if (W.step === 3 && pov() === 'single' && !povChars().length) return err('Mark one character as the narrator.');
  if (W.step === 4 && !skip && W.about < W.chars.length - 1) { W.about++; return draw(main); }
  W.step++;
  if (W.step === 4) W.about = 0;
  draw(main);
}

async function finish() {
  const p = newProject(W.title || 'Untitled book', W.author);
  p.narration = { style: W.style, tense: W.tense };
  p.genre = structuredClone(W.genre);
  W.chars.forEach(c => {
    const e = newCodexEntry('character', c.name);
    e.description = c.description;
    e.voiceSample = c.voiceSample;
    e.role = c.role;
    if (c.role === 'villain') e.redemption = c.redemption || '';
    if (c.inspo) {
      const [as, book] = c.inspo.split(/\s+(?:from|in)\s+/i);
      e.refs = [{ id: uid(), as: as.trim(), book: (book || '').trim(), text: '', hits: 0, study: '' }];
    }
    if (['bg', 'second'].includes(c.role) && state.ui.newSeries) e.shared = true;
    if (c.love) { e.love = true; e.dynamics = c.dynamics || []; }
    const parts = c.name.split(/\s+/);
    if (parts.length > 1) e.aliases = [parts[0]];
    p.codex.push(e);
  });
  W.places.forEach(pl => { const e = newCodexEntry('location', pl.name); e.description = pl.description; p.codex.push(e); });
  const firstPov = p.codex.find(e => e.role === 'pov');
  if (firstPov) p.acts[0].chapters[0].scenes[0].pov = firstPov.id;
  p.welcome = true;
  p.premise = W.premise; p.keyMoments = W.moments;
  const plan = planned();
  setChapters(p, W.chapters || 30);
  ['prologue', 'epilogue'].forEach(k => { if (W[k]) addEnd(p, k); });
  if (plan && plan.chapters === W.chapters) { p.goals.total = plan.pages * WORDS_PER_PAGE; p.pagesAuto = false; }
  const ser = state.ui.newSeries && seriesById(state.ui.newSeries);
  state.ui.newSeries = null;
  await addProject(p);
  if (ser) { p.bookNo = nextBookNo(ser); joinSeries(p, ser); }
  const toPlan = !!W.premise;
  reset();
  W = null; await dropDraft();
  // A love story is planned from its relationships, so those come first (guide.js leads on to the plan).
  if (toPlan && isLoveStory(p)) go(`#/b/${p.id}/love`);
  else if (toPlan) { state.ui.autoPlan = p.id; go(`#/b/${p.id}/plan`); }
  else go(`#/b/${p.id}/write`);
}
