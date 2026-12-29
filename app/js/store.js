// Storage: everything lives in this browser (IndexedDB). Nothing is sent anywhere
// except the AI requests the writer makes with their own keys.

const DB_NAME = 'bookmagic-app';
let dbPromise;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('projects', { keyPath: 'id' });
        db.createObjectStore('kv');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function run(storeName, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const req = fn(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
  });
}

export const idb = {
  allProjects: () => run('projects', 'readonly', s => s.getAll()),
  putProject: p => run('projects', 'readwrite', s => s.put(p)),
  deleteProject: id => run('projects', 'readwrite', s => s.delete(id)),
  get: key => run('kv', 'readonly', s => s.get(key)),
  set: (key, value) => run('kv', 'readwrite', s => s.put(value, key)),
};

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export const CODEX_TYPES = [
  { id: 'character', label: 'Character', plural: 'Characters' },
  { id: 'location', label: 'Location', plural: 'Locations' },
  { id: 'object', label: 'Object', plural: 'Objects' },
  { id: 'lore', label: 'Lore', plural: 'Lore' },
  { id: 'faction', label: 'Faction', plural: 'Factions' },
];

export const SCENE_STATUSES = ['Idea', 'Draft', 'Revised', 'Final'];

export function newScene(title = 'New scene') {
  return { id: uid(), title, summary: '', pov: '', status: 'Idea', html: '', words: 0 };
}
export function newChapter(title = 'New chapter') {
  return { id: uid(), title, scenes: [newScene('Scene 1')] };
}
export function newAct(title = 'Act I') {
  return { id: uid(), title, chapters: [newChapter('Chapter 1')] };
}
export function newCodexEntry(type = 'character', name = 'New entry') {
  return { id: uid(), type, name, aliases: [], description: '', voiceSample: '', voiceNotes: '', track: true };
}

export function newProject(title = 'Untitled book', author = '') {
  const now = Date.now();
  return {
    id: uid(), title, author, created: now, updated: now,
    acts: [newAct('Act I')],
    codex: [],
    corrections: [],     // {id, text, characterId or ''}
    chats: [],           // {id, title, messages:[{role, content}]}
    goals: { daily: 1000, total: 80000 },
    history: {},         // 'YYYY-MM-DD' -> words written that day
  };
}

// ---------- how many chapters the book is planned to have ----------
export const WORDS_PER_CHAPTER = 3000;
export const chapterTarget = p => Math.max(3, Math.min(200, Number(p.chapterGoal) || Math.round((p.goals?.total || 80000) / WORDS_PER_CHAPTER)));

// How long each scene should be for the finished book to reach the length it is planned at. A long scene is
// still one AI reply, so it stays under 4,000 words. Until most of the book is planned, a scene is 900 words.
export function wordsPerScene(p) {
  const n = allScenes(p).length;
  if (n < chapterTarget(p) * 0.6) return 900;
  return Math.max(500, Math.min(4000, Math.round((p.goals?.total || 80000) / n / 100) * 100));
}

// ---------- prologue and epilogue: chapters without a number ----------
// One that was typed or imported as "Prologue" counts too.
export const specialOf = c => c.kind || c.title.match(/^\s*(prologue|epilogue)\b/i)?.[1].toLowerCase() || '';
export const regulars = chs => chs.filter(c => !specialOf(c));
/** The chapter's number in the book, or '' for a prologue or epilogue. */
export const chapterNo = (chs, c) => (specialOf(c) ? '' : regulars(chs).indexOf(c) + 1);
/** "3. Low tide" for menus; a prologue or epilogue goes by its name. */
export const chapterName = (chs, c) => (specialOf(c) ? c.title : `${chapterNo(chs, c)}. ${c.title.replace(/^Chapter\s*\d+\s*[:.-]?\s*/i, '') || c.title}`);
/** "Chapter 3", or "the prologue", for a sentence the author reads. */
export const chapterSaid = (chs, c) => (specialOf(c) ? `the ${specialOf(c)}` : `Chapter ${chapterNo(chs, c)}`);

// What the AI calls each chapter. C3 is always Chapter 3; a prologue or epilogue is PROLOGUE or EPILOGUE, never a number.
/** The tag of every chapter, in order. A manuscript that holds several books can have a second one: "PROLOGUE 2". */
export function chapterTags(chs) {
  const seen = {};
  let n = 0;
  return chs.map(c => {
    const kind = specialOf(c).toUpperCase();
    if (!kind) return `C${++n}`;
    seen[kind] = (seen[kind] || 0) + 1;
    return seen[kind] > 1 ? `${kind} ${seen[kind]}` : kind;
  });
}
export const chapterTag = (chs, c) => chapterTags(chs)[chs.indexOf(c)] || '';
/** Reads the AI's tags back: a function from tag to chapter id ('' when there is none). It remembers the chapters
 *  as they are now, so they may be moved or renamed while the AI thinks. */
export function tagReader(chs) {
  const ids = new Map(chapterTags(chs).map((t, i) => [t, chs[i].id]));
  return tag => {
    const s = String(tag ?? '').toUpperCase(), end = s.match(/^\W*(?:THE\s+)?(PROLOGUE|EPILOGUE)(?:\s+(\d+))?/);
    if (end) return ids.get(`${end[1]}${end[2] > 1 ? ` ${end[2]}` : ''}`) || ids.get(end[1]) || '';
    return ids.get(`C${Number(s.match(/\d+/)?.[0])}`) || '';
  };
}
/** Text the AI wrote, for the author to read and keep: "C3" becomes "Chapter 3", so no tag is saved in the book. */
export const sayTags = (chs, text) => {
  const ids = new Set(chapterTags(chs));
  return String(text ?? '').replace(/\b(?:(?:chapter|the)\s+)?(C\d+|PROLOGUE|EPILOGUE)\b/gi, (all, t) => (!ids.has(t) ? all : /^C\d/.test(t) ? `Chapter ${t.slice(1)}` : `the ${t.toLowerCase()}`));
};
/** For exports: a prologue stands before the heading of its act, an epilogue after the act. [{ title: '' when there is no heading, chapters }] */
export function bookSections(p) {
  return p.acts.flatMap(a => {
    let i = 0, j = a.chapters.length;
    while (i < j && specialOf(a.chapters[i]) === 'prologue') i++;
    while (j > i && specialOf(a.chapters[j - 1]) === 'epilogue') j--;
    return [{ title: '', chapters: a.chapters.slice(0, i) }, { title: a.title, chapters: a.chapters.slice(i, j) }, { title: '', chapters: a.chapters.slice(j) }]
      .filter(x => x.chapters.length || (x.title && !i && j === a.chapters.length));
  });
}

// ---------- helpers over the manuscript tree ----------
export function allScenes(p) {
  const out = [];
  p.acts.forEach((a, ai) => a.chapters.forEach((c, ci) => c.scenes.forEach((s, si) =>
    out.push({ act: a, chapter: c, scene: s, ai, ci, si }))));
  return out;
}
export function findScene(p, id) { return allScenes(p).find(x => x.scene.id === id); }
export function findChapter(p, id) {
  for (const a of p.acts) for (const c of a.chapters) if (c.id === id) return { act: a, chapter: c };
  return null;
}

export function htmlToText(html) {
  const d = document.createElement('template'); // a template never loads or runs what is inside it
  d.innerHTML = (html || '').replace(/<\/(p|div|h\d|li|blockquote)>/gi, '$&\n').replace(/<br\s*\/?>/gi, '\n');
  return (d.content.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
}
export function countWords(text) {
  const m = (text || '').match(/[\p{L}\p{N}'’-]+/gu);
  return m ? m.length : 0;
}
export function projectWords(p) { return allScenes(p).reduce((n, x) => n + (x.scene.words || 0), 0); }
export const today = () => new Date().toISOString().slice(0, 10);

// ---------- settings (AI keys etc.) ----------
const DEFAULT_SETTINGS = {
  providers: {},                // providerId -> { apiKey, baseUrl, liveModels: [] }
  tasks: {                      // which model does what
    draft: { provider: '', model: '' },
    chat: { provider: '', model: '' },
    voice: { provider: '', model: '' },
    spicy: { provider: '', model: '' },   // steamy scenes; empty = same as drafting
    slow: { provider: '', model: '' },
    group: { provider: '', model: '' },
    action: { provider: '', model: '' },
    romance: { provider: '', model: '' }, // confessions, jealousy, aftercare; empty = Hermes 4 405B on OpenRouter
    polish: { provider: '', model: '' },  // final line edit; empty = GLM 5.4 on OpenRouter
    memory: { provider: '', model: '' },  // scene summaries and recaps; empty = DeepSeek V4.1 Flash on OpenRouter
    taste: { provider: '', model: '' },   // style coach: reads books you love; empty = Kimi K3.1 Pro on OpenRouter, else chat
    check: { provider: '', model: '' },   // read-through; empty = a model that did not write the text (check.js)
    dark: { provider: '', model: '' },    // torture, captivity, psychological drama; empty = the Action model  // fights and danger; empty = the drafting model   // steamy scenes with 4+ people; empty = the Steamy model    // slow burn scenes; empty = Kimi on OpenRouter, else drafting
  },
  creativity: 0.8,
  autoMood: 'suggest',   // auto | suggest | off: switch Banter / Slow burn / Steamy when the mood changes
};
export async function loadSettings() {
  const s = (await idb.get('settings')) || {};
  return {
    ...structuredClone(DEFAULT_SETTINGS), ...s,
    tasks: { ...structuredClone(DEFAULT_SETTINGS.tasks), ...(s.tasks || {}) },
    providers: s.providers || {},
  };
}
export const saveSettings = s => idb.set('settings', s);
