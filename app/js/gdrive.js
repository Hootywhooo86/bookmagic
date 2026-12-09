// Google Drive: a copy of every book in a "Bookmagic" folder in your own Google Drive.
// Uses Google's sign-in popup (Google Identity Services) with the narrow "drive.file" permission:
// Bookmagic can only see and change the files it made, nothing else in your Drive.
// After 10 seconds without typing, changed books are uploaded: one .json file per book (restorable),
// one .doc per book (readable in Google Docs), and one full backup per day, keeping the last 14.
import { state, hooks, esc, toast, persistSettings } from './app.js';
import { idb } from './store.js';
import { buildExport } from './export.js';
import { fullBackup, updatePill } from './backup.js';

// The Google Cloud "OAuth client ID" for this site. It is public (not a secret). It can also be
// pasted on the Backups page, which saves it in settings.
const BUILT_IN_CLIENT_ID = '419814835823-ms4sdlbttl6as9sprq2cr8ibjhnb79jv.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const KEEP_DAYS = 14;
const TOKEN_KEY = 'bm-gdrive-token';

export const driveOn = () => !!D().on;
export const driveReady = () => tokenValid();
export const driveOk = () => D().status === 'ok';
export const clientId = () => (state.settings?.gdriveClientId || BUILT_IN_CLIENT_ID || '').trim();

const D = () => (state.gdrive ||= { on: false, folderId: '', files: {}, daily: [], lastAt: 0, status: 'off', error: '' });
let tok = null;
try { tok = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null'); } catch { tok = null; }
const tokenValid = () => tok && tok.exp > Date.now() + 30000;

export async function loadDrive() {
  Object.assign(D(), (await idb.get('gdrive')) || {});
  D().status = D().on ? (tokenValid() ? 'ok' : 'paused') : 'off';
}
const save = () => idb.set('gdrive', { on: D().on, folderId: D().folderId, files: D().files, daily: D().daily, lastAt: D().lastAt });

// ---------- sign-in ----------
let gisReady = null;
function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  gisReady ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => res();
    s.onerror = () => { gisReady = null; rej(new Error('Could not load Google sign-in. Check your internet connection.')); };
    document.head.append(s);
  });
  return gisReady;
}

// Must be called from a click: Google shows its sign-in popup.
export async function connectDrive({ first = false } = {}) {
  if (!clientId()) throw new Error('Add your Google client ID first (step 1 on this page).');
  await loadGis();
  await new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId(),
      scope: SCOPE,
      callback: r => {
        if (r.error) return reject(new Error(r.error === 'access_denied' ? 'Google access was not allowed.' : 'Google sign-in failed: ' + (r.error_description || r.error)));
        tok = { token: r.access_token, exp: Date.now() + (Number(r.expires_in) || 3600) * 1000 };
        try { sessionStorage.setItem(TOKEN_KEY, JSON.stringify(tok)); } catch {}
        resolve();
      },
      error_callback: e => reject(new Error(e?.type === 'popup_closed' ? 'The Google window was closed before finishing.' : e?.type === 'popup_failed_to_open' ? 'Your browser blocked the Google popup. Allow popups for this site and try again.' : 'Google sign-in failed.')),
    });
    client.requestAccessToken({ prompt: first ? 'consent' : '' });
  });
  D().on = true; D().status = 'ok'; D().error = '';
  await save();
  updatePill();
}

export async function disconnectDrive() {
  if (tok && window.google?.accounts?.oauth2?.revoke) { try { window.google.accounts.oauth2.revoke(tok.token, () => {}); } catch {} }
  tok = null; try { sessionStorage.removeItem(TOKEN_KEY); } catch {}
  Object.assign(D(), { on: false, status: 'off', folderId: '', files: {}, daily: [] });
  await save(); updatePill();
}

// ---------- Drive calls ----------
async function api(url, opts = {}) {
  if (!tokenValid()) { D().status = 'paused'; updatePill(); throw new Error('paused'); }
  const res = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${tok.token}`, ...(opts.headers || {}) } });
  if (res.status === 401) { tok = null; D().status = 'paused'; updatePill(); throw new Error('paused'); }
  if (res.status === 404) return null;
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error?.message || `Google Drive error ${res.status}`); }
  return res.status === 204 ? {} : res.json().catch(() => ({}));
}

async function ensureFolder() {
  if (D().folderId) {
    const f = await api(`${API}/files/${D().folderId}?fields=id,trashed`);
    if (f && !f.trashed) return D().folderId;
  }
  const f = await api(`${API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Bookmagic', mimeType: 'application/vnd.google-apps.folder' }) });
  D().folderId = f.id; D().files = {}; D().daily = [];
  return f.id;
}

// Update the file if we made it before, otherwise create it in the Bookmagic folder.
async function put(name, content, mime, existingId) {
  if (existingId) {
    const r = await api(`${UPLOAD}/files/${existingId}?uploadType=media&fields=id`, { method: 'PATCH', headers: { 'Content-Type': mime }, body: content });
    if (r) {
      await api(`${API}/files/${existingId}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
      return existingId;
    }
  }
  const boundary = 'bm' + Math.random().toString(36).slice(2);
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [D().folderId] })}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n${content}\r\n--${boundary}--`;
  const r = await api(`${UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
  return r.id;
}

// ---------- pushing ----------
let busy = null;
export function pushToDrive({ all = false, quiet = true } = {}) {
  if (!D().on) return Promise.resolve();
  if (busy) return busy;
  busy = doPush(all, quiet).finally(() => { busy = null; });
  return busy;
}

async function doPush(all, quiet) {
  try {
    D().status = 'busy'; updatePill();
    await ensureFolder();
    let n = 0;
    for (const p of state.projects) {
      const f = D().files[p.id] || {};
      if (!all && f.at && f.at >= (p.updated || 0)) continue;
      const at = p.updated || Date.now();
      const base = (p.title || 'Untitled').replace(/[\\/:*?"<>|]+/g, '-');
      const json = buildExport(p, 'json'), doc = buildExport(p, 'docx');
      const jsonId = await put(`${base} (Bookmagic book).json`, json.content, json.mime, f.json);
      const docId = await put(`${base}.doc`, doc.content, doc.mime, f.doc);
      D().files[p.id] = { json: jsonId, doc: docId, at };
      n++;
    }
    // One full backup per day (everything, API keys left out), keeping the last 14 days.
    const day = new Date().toISOString().slice(0, 10);
    const today = D().daily.find(d => d.day === day);
    if (n || all || !today) {
      const id = await put(`bookmagic-backup-${day}.json`, JSON.stringify(fullBackup()), 'application/json', today?.id);
      if (!today) D().daily.push({ day, id }); else today.id = id;
    }
    const cut = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
    for (const d of D().daily.filter(d => d.day < cut)) await api(`${API}/files/${d.id}`, { method: 'DELETE' }).catch(() => null);
    D().daily = D().daily.filter(d => d.day >= cut);
    // Forget files of books that were deleted here (their Drive copies stay, as a safety net).
    for (const id of Object.keys(D().files)) if (!state.projects.some(p => p.id === id)) delete D().files[id];
    D().lastAt = Date.now(); D().status = 'ok'; D().error = '';
    await save(); updatePill();
    if (!quiet) toast(n ? `Saved ${n} book${n === 1 ? '' : 's'} to Google Drive, in the Bookmagic folder.` : 'Google Drive is already up to date.');
  } catch (e) {
    if (e.message === 'paused') { D().status = 'paused'; updatePill(); if (!quiet) toast('Google Drive needs you to reconnect (Google signs you out after an hour). Press Reconnect on the Backups page.', 'error'); return; }
    D().status = 'error'; D().error = e.message; updatePill();
    if (!quiet) toast(e.message, 'error');
  }
}

// After 10 seconds without typing, upload what changed.
let timer = null;
hooks.touch.push(() => {
  if (!D().on) return;
  clearTimeout(timer);
  timer = setTimeout(() => pushToDrive(), 10000);
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && timer) { clearTimeout(timer); timer = null; pushToDrive(); }
});

// ---------- status for the top bar ----------
export function driveStatus() {
  const d = D();
  if (!d.on) return null;
  if (d.status === 'paused' || !tokenValid()) return { ok: false, label: 'Reconnect Drive', resume: true };
  if (d.status === 'error') return { ok: false, label: 'Drive problem' };
  if (d.status === 'busy') return { ok: true, label: 'Saving to Drive…' };
  return { ok: true, label: d.lastAt ? 'Saved to Drive' : 'Drive on' };
}

// ---------- the Backups page section ----------
export function driveCard() {
  const d = D();
  const id = clientId();
  if (!id) return `
    <section class="velvet card corners glow" id="drive-card">
      <h2 class="display sm">Google Drive</h2>
      <p>Save every book straight into your Google Drive, automatically, 10 seconds after you stop typing.</p>
      <p class="muted small"><b>One-time setup:</b> Google needs a "client ID" for this website before it lets it save to Drive. Make one with the steps you were sent (it takes about 5 minutes), then paste it here.</p>
      <label class="lbl" for="gd-client">Google client ID</label>
      <input class="field" id="gd-client" placeholder="1234567890-abc123.apps.googleusercontent.com">
      <div class="row-actions"><button class="btn btn-gold sm" data-gd="save-id">Save client ID</button></div>
    </section>`;
  if (!d.on) return `
    <section class="velvet card corners glow" id="drive-card">
      <h2 class="display sm">Google Drive</h2>
      <p>Connect once and Bookmagic saves to a <b>Bookmagic</b> folder in your Google Drive 10 seconds after you stop typing: each book as a Word file you can open in Google Docs, plus a backup file that can be restored here.</p>
      <p class="muted small">Bookmagic only gets access to the files it creates. It can't see anything else in your Drive.</p>
      <div class="row-actions"><button class="btn btn-gold sm" data-gd="connect">Connect Google Drive</button>${state.settings?.gdriveClientId ? '<button class="btn-ghost label" data-gd="change-id">Use the built-in client ID</button>' : ''}</div>
    </section>`;
  const st = driveStatus();
  return `
    <section class="velvet card ${st.ok ? '' : 'corners glow'}" id="drive-card">
      <h2 class="display sm">Google Drive</h2>
      <p>${st.ok ? '<span class="good">✓ On.</span> Saving to the <b>Bookmagic</b> folder in your Google Drive 10 seconds after you stop typing.' : st.resume ? '<span class="bad">Paused.</span> Google signs you out of this connection after about an hour. Press Reconnect and it carries on (any changes since are uploaded straight away).' : `<span class="bad">Problem:</span> ${esc(d.error)}`}</p>
      <p class="muted small">${d.lastAt ? `Last saved ${new Date(d.lastAt).toLocaleString()}.` : 'Nothing saved yet.'} Each book is there as a .doc (open it in Google Docs) and a .json backup, plus one full backup per day for the last ${KEEP_DAYS} days.</p>
      <div class="row-actions">
        ${st.resume ? '<button class="btn btn-gold sm" data-gd="reconnect">Reconnect</button>' : '<button class="btn btn-gold sm" data-gd="push">Push everything to Drive now</button>'}
        <a class="btn btn-outline sm" href="https://drive.google.com/drive/folders/${esc(d.folderId)}" target="_blank" rel="noopener" ${d.folderId ? '' : 'hidden'}>Open the folder</a>
        <button class="btn-ghost label" data-gd="off">Disconnect</button>
      </div>
    </section>`;
}

export async function driveClick(op, rerender) {
  try { await driveAction(op, rerender); } catch (e) { toast(e.message, 'error'); }
  rerender();
}
async function driveAction(op, rerender) {
  {
    if (op === 'save-id') {
      const v = document.getElementById('gd-client')?.value.trim() || '';
      if (!/\.apps\.googleusercontent\.com$/.test(v)) { toast('That doesn\'t look like a Google client ID. It ends in .apps.googleusercontent.com.', 'error'); return; }
      state.settings.gdriveClientId = v; await persistSettings();
      toast('Saved. Now press Connect Google Drive.');
    } else if (op === 'change-id') {
      state.settings.gdriveClientId = ''; await persistSettings();
    } else if (op === 'connect') {
      await connectDrive({ first: true });
      toast('Connected. Saving everything to Google Drive…');
      rerender();
      await pushToDrive({ all: true, quiet: false });
    } else if (op === 'reconnect') {
      await connectDrive();
      rerender();
      await pushToDrive({ quiet: false });
    } else if (op === 'push') {
      const p = pushToDrive({ all: true, quiet: false });
      rerender(); await p;
    } else if (op === 'off') {
      if (!confirm('Disconnect Google Drive? Files already in Drive stay there.')) return;
      await disconnectDrive();
    }
  }
}
