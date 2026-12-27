// Keeping the writing safe.
// 1. Books live in IndexedDB, and we ask the browser to make that storage persistent, so it is not
//    cleared to free up space.
// 2. Automatic backups: the writer picks a folder once (Chrome and Edge), and Bookmagic writes a full
//    backup file there a couple of minutes after every change, one file per day, keeping the last 14.
//    Browsers without folder access get a reminder to download a backup instead.
// 3. Restore: a backup file brings back every book, the series and the settings (API keys are never
//    put in backups).
import { currentSetup } from './setup.js';
import { state, hooks, esc, toast, download } from './app.js';
import { idb } from './store.js';
import { driveStatus, driveCard, driveClick } from './gdrive.js';
import { fold } from './fold.js';
import { cleanBook } from './safe.js';

export const canUseFolder = () => typeof window.showDirectoryPicker === 'function';
const B = () => (state.backup ||= { lastAt: 0, handle: null, folderName: '', permission: '', persisted: null, usage: null });

export async function loadBackup() {
  const saved = (await idb.get('backup')) || {};
  Object.assign(B(), { lastAt: saved.lastAt || 0, handle: saved.handle || null, folderName: saved.folderName || '', lastFile: saved.lastFile || '' });
  if (B().handle?.queryPermission) {
    try { B().permission = await B().handle.queryPermission({ mode: 'readwrite' }); } catch { B().permission = 'denied'; }
  }
  try {
    if (navigator.storage?.persisted) {
      B().persisted = await navigator.storage.persisted();
      // Ask once there is writing worth protecting. Chrome decides quietly; Firefox may ask.
      if (!B().persisted && state.projects.length && navigator.storage.persist) B().persisted = await navigator.storage.persist();
    }
    if (navigator.storage?.estimate) B().usage = await navigator.storage.estimate();
  } catch { /* storage manager not available */ }
}

async function saveMeta() {
  const meta = { lastAt: B().lastAt, handle: B().handle, folderName: B().folderName, lastFile: B().lastFile };
  try { await idb.set('backup', meta); } catch { await idb.set('backup', { ...meta, handle: null }); }
}

export function fullBackup() {
  const settings = structuredClone(state.settings || {});
  // Never write API keys into a file.
  for (const k of Object.keys(settings.providers || {})) delete settings.providers[k].apiKey;
  return { app: 'bookmagic', kind: 'full-backup', version: 1, date: new Date().toISOString(), projects: state.projects, series: state.series || [], settings, setup: currentSetup() };
}

const stamp = () => new Date().toISOString().slice(0, 10);

export async function chooseFolder() {
  if (!canUseFolder()) { toast('This browser cannot save to a folder. Use Download a backup instead.'); return false; }
  try {
    const handle = await window.showDirectoryPicker({ id: 'bookmagic-backups', mode: 'readwrite', startIn: 'documents' });
    B().handle = handle; B().folderName = handle.name; B().permission = 'granted';
    await saveMeta();
    await backupNow({ quiet: true });
    toast(`Backups will be saved to "${handle.name}" automatically.`);
    return true;
  } catch (e) {
    if (e.name !== 'AbortError') toast('Could not use that folder: ' + e.message, 'error');
    return false;
  }
}

// Browsers ask again after a restart; this needs a click.
export async function resumeFolder() {
  const h = B().handle;
  if (!h) return chooseFolder();
  try { B().permission = await h.requestPermission({ mode: 'readwrite' }); } catch { B().permission = 'denied'; }
  if (B().permission === 'granted') { await backupNow({ quiet: true }); toast('Backups are back on.'); return true; }
  toast('Bookmagic needs permission to save backups to that folder.', 'error');
  return false;
}

let writing = false;
export async function backupNow({ quiet = false } = {}) {
  const h = B().handle;
  if (!h || B().permission !== 'granted') { if (!quiet) downloadBackup(); return false; }
  if (writing) return false;
  writing = true;
  try {
    const name = `bookmagic-backup-${stamp()}.json`;
    const file = await h.getFileHandle(name, { create: true });
    const w = await file.createWritable();
    await w.write(JSON.stringify(fullBackup()));
    await w.close();
    B().lastAt = Date.now(); B().lastFile = name;
    await saveMeta();
    await prune(h);
    updatePill();
    if (!quiet) toast(`Backed up to ${B().folderName}/${name}.`);
    return true;
  } catch (e) {
    if (e.name === 'NotAllowedError') { B().permission = 'prompt'; updatePill(); }
    else toast('Backup failed: ' + e.message, 'error');
    return false;
  } finally { writing = false; }
}

async function prune(h, keep = 14) {
  if (!h.entries) return;
  const names = [];
  for await (const [n, e] of h.entries()) if (e.kind === 'file' && /^bookmagic-backup-\d{4}-\d{2}-\d{2}\.json$/.test(n)) names.push(n);
  names.sort().reverse().slice(keep).forEach(n => h.removeEntry(n).catch(() => {}));
}

export function downloadBackup() {
  download(`bookmagic-backup-${stamp()}.json`, JSON.stringify(fullBackup()), 'application/json');
  B().lastAt = Date.now(); B().lastFile = 'downloaded';
  saveMeta(); updatePill();
}

// Automatic: a quiet backup two minutes after the last change, and when the tab is hidden.
let timer = null;
hooks.touch.push(() => {
  if (!B().handle || B().permission !== 'granted') { updatePill(); return; }
  clearTimeout(timer);
  timer = setTimeout(() => backupNow({ quiet: true }), 120000);
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && timer) { clearTimeout(timer); timer = null; backupNow({ quiet: true }); }
});

// Restoring a full backup or a single-book file.
export function isFullBackup(data) { return data && data.app === 'bookmagic' && Array.isArray(data.projects); }

export async function restoreFull(data, { addProject }) {
  cleanBook(data);
  let added = 0, replaced = 0;
  for (const p of data.projects) {
    const i = state.projects.findIndex(x => x.id === p.id);
    p.updated = Date.now(); // so the restored version is what syncs to your account
    if (i >= 0) { state.projects[i] = p; replaced++; await idb.putProject(structuredClone(p)); }
    else { await addProject(p); added++; }
  }
  for (const s of data.series || []) {
    const list = (state.series ||= []);
    const i = list.findIndex(x => x.id === s.id);
    if (i >= 0) list[i] = s; else list.push(s);
  }
  await idb.set('series', structuredClone(state.series || []));
  try { hooks.onSeries?.(); } catch {}
  if (data.setup && !(await idb.get('setup-draft'))) await idb.set('setup-draft', data.setup); // an unfinished new book
  return { added, replaced };
}

// ---------- status ----------
export function backupStatus() {
  const b = B();
  const hasWriting = state.projects.some(p => p.updated);
  const ds = driveStatus();
  if (ds && (ds.ok || !(b.handle && b.permission === 'granted'))) return ds;
  if (b.handle && b.permission === 'granted') return { ok: true, label: b.lastAt ? `Backed up ${ago(b.lastAt)}` : 'Backups on' };
  if (b.handle) return { ok: false, label: 'Backups paused', resume: true };
  if (!hasWriting) return { ok: true, label: '' };
  const days = b.lastAt ? (Date.now() - b.lastAt) / 864e5 : Infinity;
  return { ok: days < 3, label: b.lastAt ? `Last backup ${ago(b.lastAt)}` : 'Not backed up' };
}
function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

const bpInner = st => st.label ? `<b>${st.ok ? '✓' : '!'}</b><span class="pill-text"> ${esc(st.label)}</span>` : '<b>⛁</b><span class="pill-text"> Backups</span>';
export function backupPill() {
  const st = backupStatus();
  return `<a href="#/backup" class="backup-pill ${st.ok ? 'ok' : 'warn'}" id="backup-pill" title="${esc(st.label || 'Backups and Google Drive')}">${bpInner(st)}</a>`;
}
export function updatePill() {
  const el = document.getElementById('backup-pill');
  if (!el) return;
  const st = backupStatus();
  el.className = `backup-pill ${st.ok ? 'ok' : 'warn'}`;
  el.innerHTML = bpInner(st); el.title = st.label || 'Backups and Google Drive';
}

// ---------- page ----------
export function renderBackup(main) {
  const b = B();
  const mb = n => (n / 1048576).toFixed(1);
  const words = state.projects.reduce((n, p) => n + p.acts.flatMap(a => a.chapters.flatMap(c => c.scenes)).reduce((k, s) => k + (s.words || 0), 0), 0);
  main.innerHTML = `
  <div class="backup-page wrap-wide">
    <div class="eyebrow label"><span class="diamond"></span>Keep your writing safe</div>
    <h1 class="display">Backups</h1>
    <p class="lede">Your books are saved inside this browser as you type. That is fast and private, but if the browser's data is cleared, or you change computers, they would be gone. Backups keep a copy as a file you own.</p>

    ${driveCard()}

    <section class="velvet card ${b.handle && b.permission === 'granted' ? '' : 'corners glow'}" ${fold('bk-auto')}>
      <h2 class="display sm">Automatic backups to a folder</h2>
      ${canUseFolder() ? (b.handle ? `
        <p>${b.permission === 'granted' ? '<span class="good">✓ On.</span>' : '<span class="bad">Paused.</span> Your browser asks again after a restart.'} Saving to the folder <b>${esc(b.folderName)}</b>, one file per day, keeping the last 14 days.</p>
        <p class="muted small">${b.lastAt ? `Last backup ${new Date(b.lastAt).toLocaleString()}${b.lastFile && b.lastFile !== 'downloaded' ? ` (${esc(b.lastFile)})` : ''}.` : 'No backup yet.'} A new backup is saved two minutes after you stop typing.</p>
        <div class="row-actions">
          ${b.permission === 'granted' ? '<button class="btn btn-gold sm" data-bk="now">Back up now</button>' : '<button class="btn btn-gold sm" data-bk="resume">Turn backups back on</button>'}
          <button class="btn btn-outline sm" data-bk="folder">Use a different folder</button>
        </div>
        <p class="muted small">Tip: pick a folder that syncs, like Dropbox, OneDrive, iCloud Drive or Google Drive, and your backups are also safe off this computer.</p>` : `
        <p>Pick a folder once, and Bookmagic saves a backup there automatically as you write.</p>
        <button class="btn btn-gold" data-bk="folder">Choose a backup folder</button>
        <p class="muted small">Tip: a folder inside Dropbox, OneDrive, iCloud Drive or Google Drive keeps your backups safe off this computer too.</p>`) : `
        <p>This browser can't save to a folder by itself (Chrome and Edge can). Download a backup now and then. Bookmagic reminds you if it has been more than 3 days.</p>
        <p class="muted small">${b.lastAt ? `Last backup ${new Date(b.lastAt).toLocaleString()}.` : 'No backup yet.'}</p>`}
    </section>

    <section class="velvet card" ${fold('bk-hand')}>
      <h2 class="display sm">By hand</h2>
      <div class="row-actions">
        <button class="btn btn-outline sm" data-bk="download">Download a backup</button>
        <label class="btn btn-outline sm">Restore from a backup<input type="file" id="restore-file" accept=".json,application/json" hidden></label>
      </div>
      <p class="muted small">A backup holds every book, every draft, your series, Codex, style guides and settings. Your AI keys are never put in a backup, so you'll paste them in again after restoring on a new computer.</p>
    </section>

    <section class="velvet card" ${fold('bk-browser')}>
      <h2 class="display sm">This browser</h2>
      <p>${b.persisted ? '<span class="good">✓ Protected.</span> The browser has agreed not to clear Bookmagic\'s storage to free up space.' : b.persisted === false ? '<span class="bad">Not protected yet.</span> The browser may clear storage when space runs low. Keep automatic backups on. Installing Bookmagic as an app usually turns protection on.' : 'This browser does not say whether storage is protected. Keep backups on.'}</p>
      <p class="muted small">${state.projects.length} book${state.projects.length === 1 ? '' : 's'}, ${words.toLocaleString()} words${b.usage ? `, using ${mb(b.usage.usage || 0)} MB of ${Math.round((b.usage.quota || 0) / 1073741824)} GB available` : ''}.</p>
      ${b.persisted === false ? '<button class="btn btn-outline sm" data-bk="persist">Ask the browser to protect it</button>' : ''}
    </section>
  </div>`;

  main.onclick = async e => {
    const g = e.target.closest('[data-gd]');
    if (g) { g.disabled = true; return driveClick(g.dataset.gd, () => renderBackup(main)); }
    const t = e.target.closest('[data-bk]');
    if (!t) return;
    const op = t.dataset.bk;
    if (op === 'folder') await chooseFolder();
    else if (op === 'resume') await resumeFolder();
    else if (op === 'now') await backupNow();
    else if (op === 'download') { downloadBackup(); toast('Backup downloaded. Keep it somewhere safe.'); }
    else if (op === 'persist') { B().persisted = await navigator.storage.persist(); toast(B().persisted ? 'Protected.' : 'The browser said no for now. Installing Bookmagic as an app usually helps.'); }
    renderBackup(main);
  };
}

export function backupReminder() {
  const st = backupStatus();
  if (st.ok || !st.label) return '';
  return `<div class="hint velvet backup-hint"><span class="diamond"></span><div><b>${st.resume ? 'Automatic backups are paused.' : 'Your writing is only saved in this browser.'}</b> ${st.resume ? 'Click to turn them back on.' : 'Set up automatic backups so you never lose a word.'} <a href="#/backup">${st.resume ? 'Turn backups on' : 'Keep my writing safe'}</a></div></div>`;
}
