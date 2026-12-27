// Google Drive: a copy of every book in a "Bookmagic" folder in your own Google Drive.
// Uses Google's sign-in popup (Google Identity Services) with the narrow "drive.file" permission:
// Bookmagic can only see and change the files it made, nothing else in your Drive.
// After 10 seconds without typing, changed books are uploaded: one Word file (.docx) and one .json
// file (restorable) per book, plus one full backup. The same files are overwritten each time.
import { state, hooks, esc, toast, persistSettings } from './app.js';
import { idb } from './store.js';
import { buildExport } from './export.js';
import { buildDocx, DOCX_MIME } from './docx.js';
import { signedIn, authToken, SB_URL, SB_KEY } from './sync.js';
import { fullBackup, updatePill } from './backup.js';
import { fold } from './fold.js';

// The Google Cloud "OAuth client ID" for this site. It is public (not a secret). It can also be
// pasted on the Backups page, which saves it in settings.
const BUILT_IN_CLIENT_ID = '419814835823-ms4sdlbttl6as9sprq2cr8ibjhnb79jv.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const TOKEN_KEY = 'bm-gdrive-token';

export const driveOn = () => !!D().on;
export const driveReady = () => tokenValid() || !!D().server;
export const driveStays = () => !!D().server;
export const driveOk = () => D().status === 'ok';
export const clientId = () => (state.settings?.gdriveClientId || BUILT_IN_CLIENT_ID || '').trim();

const D = () => (state.gdrive ||= { on: false, folderId: '', files: {}, lastAt: 0, status: 'off', error: '' });
let tok = null;
try { tok = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null'); } catch { tok = null; }
const tokenValid = () => tok && tok.exp > Date.now() + 30000;

export async function loadDrive() {
  Object.assign(D(), (await idb.get('gdrive')) || {});
  D().status = D().on ? (tokenValid() || D().server ? 'ok' : 'paused') : 'off';
}
export function forgetDriveToken() { tok = null; try { sessionStorage.removeItem(TOKEN_KEY); } catch {} }
const save = () => idb.set('gdrive', { on: D().on, server: !!D().server, folderId: D().folderId, files: D().files, lastAt: D().lastAt });

// ---------- staying connected ----------
// When you're signed in to your Bookmagic account, Google gives a long-lasting permission that is
// kept (encrypted) on the server, and the helper there hands this browser a fresh token whenever it
// needs one, so Drive stays connected. Without an account, Google asks again after about an hour.
async function helper(action, extra = {}) {
  let res;
  try {
    res = await fetch(`${SB_URL}/functions/v1/gdrive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: `Bearer ${await authToken()}` },
      body: JSON.stringify({ action, ...extra }),
    });
  } catch { const e = new Error('Could not reach your account. Check your connection.'); e.code = 'offline'; throw e; }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(j.message || `Drive helper error ${res.status}`); e.code = j.error || 'error'; throw e; }
  return j;
}
const setTok = j => {
  tok = { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  try { sessionStorage.setItem(TOKEN_KEY, JSON.stringify(tok)); } catch {}
};
// A fresh token without bothering you, when the server holds the permission.
async function ensureToken() {
  if (tokenValid()) return true;
  if (!D().server || !signedIn()) return false;
  try { setTok(await helper('token')); return true; }
  catch (e) {
    if (e.code === 'expired' || e.code === 'not_connected') { D().server = false; await save(); }
    return false;
  }
}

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
  // Signed in to Bookmagic: ask Google for a lasting permission, kept on the server.
  if (signedIn() && !state.settings?.gdriveClientId) {
    if (D().server && await ensureToken()) { D().on = true; D().status = 'ok'; await save(); updatePill(); return; }
    const code = await new Promise((resolve, reject) => {
      const client = window.google.accounts.oauth2.initCodeClient({
        client_id: clientId(), scope: SCOPE, ux_mode: 'popup',
        callback: r => r.error ? reject(new Error(r.error === 'access_denied' ? 'Google access was not allowed.' : 'Google sign-in failed: ' + (r.error_description || r.error))) : resolve(r.code),
        error_callback: e => reject(new Error(e?.type === 'popup_closed' ? 'The Google window was closed before finishing.' : e?.type === 'popup_failed_to_open' ? 'Your browser blocked the Google popup. Allow popups for this site and try again.' : 'Google sign-in failed.')),
      });
      client.requestCode({ prompt: 'consent' });
    });
    try {
      const j = await helper('exchange', { code });
      setTok(j);
      D().server = !!j.connected;
      D().on = true; D().status = 'ok'; D().error = '';
      await save(); updatePill();
      return;
    } catch (e) {
      if (e.code !== 'setup') throw e;
      // The server part isn't set up yet: carry on with the hour-long connection below.
    }
  }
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
  if (D().server && signedIn()) { try { await helper('disconnect'); } catch {} }
  else if (tok && window.google?.accounts?.oauth2?.revoke) { try { window.google.accounts.oauth2.revoke(tok.token, () => {}); } catch {} }
  tok = null; try { sessionStorage.removeItem(TOKEN_KEY); } catch {}
  Object.assign(D(), { on: false, server: false, status: 'off', folderId: '', files: {} });
  await save(); updatePill();
}

// ---------- Drive calls ----------
const FOLDER_MIME = 'application/vnd.google-apps.folder';
async function api(url, opts = {}, retried = false) {
  if (!(await ensureToken())) { D().status = 'paused'; updatePill(); throw new Error('paused'); }
  const res = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${tok.token}`, ...(opts.headers || {}) } });
  if (res.status === 401) {
    tok = null;
    if (!retried && D().server) return api(url, opts, true);
    D().status = 'paused'; updatePill(); throw new Error('paused');
  }
  if (res.status === 404) return null;
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error?.message || `Google Drive error ${res.status}`); }
  return res.status === 204 ? {} : res.json().catch(() => ({}));
}

// Files Bookmagic made that match a search (drive.file only ever shows Bookmagic's own files).
async function list(q) {
  const out = [];
  let pageToken = '';
  do {
    const qs = new URLSearchParams({ q, fields: 'nextPageToken,files(id,name,mimeType,appProperties,createdTime)', pageSize: '1000', orderBy: 'createdTime' });
    if (pageToken) qs.set('pageToken', pageToken);
    const r = await api(`${API}/files?${qs}`);
    out.push(...(r?.files || []));
    pageToken = r?.nextPageToken || '';
  } while (pageToken);
  return out;
}
// Old copies go to Drive's bin (Google empties it after 30 days), never straight to deletion.
const binFile = id => api(`${API}/files/${id}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }).catch(() => null);

// One "Bookmagic" folder, shared by every device: found by name, so a phone and a laptop use the same one.
let extraFolders = [];
async function ensureFolder() {
  if (D().folderId) {
    const f = await api(`${API}/files/${D().folderId}?fields=id,trashed`);
    if (f && !f.trashed) return D().folderId;
  }
  const found = await list(`name='Bookmagic' and mimeType='${FOLDER_MIME}' and trashed=false`);
  if (found.length) {
    D().folderId = found[0].id;
    extraFolders = found.slice(1).map(f => f.id);
  } else {
    const f = await api(`${API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Bookmagic', mimeType: FOLDER_MIME }) });
    D().folderId = f.id;
  }
  D().files = {};
  return D().folderId;
}

// Overwrite the file in place when it exists, otherwise create it in the Bookmagic folder.
// Each file carries a tag (appProperties.bm) so every device finds and updates the same one.
async function put(name, content, mime, existingId, tag) {
  const send = (meta, url, method) => {
    const boundary = 'bm' + Math.random().toString(36).slice(2);
    const body = new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`, content, `\r\n--${boundary}--`]);
    return api(url, { method, headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
  };
  if (existingId) {
    const r = await send({ name, appProperties: { bm: tag } }, `${UPLOAD}/files/${existingId}?uploadType=multipart&fields=id`, 'PATCH');
    if (r) return existingId;
  }
  const r = await send({ name, parents: [D().folderId], appProperties: { bm: tag } }, `${UPLOAD}/files?uploadType=multipart&fields=id`, 'POST');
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
    // What is in the folder now, by tag. Untagged files are copies made by older versions of Bookmagic.
    const tagged = new Map(), old = [], extra = [];
    for (const f of await list(`'${D().folderId}' in parents and trashed=false`)) {
      const tag = f.appProperties?.bm;
      if (!tag) { if (f.mimeType !== FOLDER_MIME) old.push(f.id); continue; }
      if (tagged.has(tag)) extra.push(f.id); else tagged.set(tag, f.id);
    }
    const tidy = old.length > 0 || extraFolders.length > 0;
    let n = 0;
    for (const p of state.projects) {
      const f = D().files[p.id] || {};
      const jsonId = tagged.get(`book:${p.id}:json`), docId = tagged.get(`book:${p.id}:docx`);
      if (!all && !tidy && jsonId && docId && f.at && f.at >= (p.updated || 0)) continue;
      const at = p.updated || Date.now();
      const base = (p.title || 'Untitled').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Untitled';
      const json = buildExport(p, 'json');
      D().files[p.id] = {
        json: await put(`${base} (Bookmagic book).json`, json.content, json.mime, jsonId, `book:${p.id}:json`),
        doc: await put(`${base}.docx`, await buildDocx(p), DOCX_MIME, docId, `book:${p.id}:docx`),
        at,
      };
      n++;
    }
    // One full backup of everything (API keys left out), always the same file, overwritten.
    // The day-by-day history lives in your account (Account > Cloud backups).
    const fullId = tagged.get('full');
    if (n || all || !fullId) await put('Bookmagic full backup.json', JSON.stringify(fullBackup()), 'application/json', fullId, 'full');
    // Bin duplicates and the piles of copies older versions made, now that fresh ones are in place.
    for (const id of [...extra, ...old, ...extraFolders]) await binFile(id);
    extraFolders = [];
    // Forget files of books that were deleted here (their Drive copies stay, as a safety net).
    for (const id of Object.keys(D().files)) if (!state.projects.some(p => p.id === id)) delete D().files[id];
    D().lastAt = Date.now(); D().status = 'ok'; D().error = '';
    await save(); updatePill();
    const tidied = extra.length + old.length;
    if (!quiet) toast((n ? `Saved ${n} book${n === 1 ? '' : 's'} to Google Drive, in the Bookmagic folder.` : 'Google Drive is already up to date.') + (tidied ? ` Moved ${tidied} old cop${tidied === 1 ? 'y' : 'ies'} to the Drive bin.` : ''));
  } catch (e) {
    if (e.message === 'paused') { D().status = 'paused'; updatePill(); if (!quiet) toast('Google Drive needs you to reconnect. Press Reconnect on the Backups page; when you\'re signed in to your account it then stays connected.', 'error'); return; }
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
  if (d.status === 'paused' || (!tokenValid() && !d.server)) return { ok: false, label: 'Reconnect Drive', resume: true };
  if (d.status === 'error') return { ok: false, label: 'Drive problem' };
  if (d.status === 'busy') return { ok: true, label: 'Saving to Drive…' };
  return { ok: true, label: d.lastAt ? 'Saved to Drive' : 'Drive on' };
}

// ---------- the Backups page section ----------
export function driveCard() {
  const d = D();
  const id = clientId();
  if (!id) return `
    <section class="velvet card corners glow" id="drive-card" ${fold('drive')}>
      <h2 class="display sm">Google Drive</h2>
      <p>Save every book straight into your Google Drive, automatically, 10 seconds after you stop typing.</p>
      <p class="muted small"><b>One-time setup:</b> Google needs a "client ID" for this website before it lets it save to Drive. Make one with the steps you were sent (it takes about 5 minutes), then paste it here.</p>
      <label class="lbl" for="gd-client">Google client ID</label>
      <input class="field" id="gd-client" placeholder="1234567890-abc123.apps.googleusercontent.com">
      <div class="row-actions"><button class="btn btn-gold sm" data-gd="save-id">Save client ID</button></div>
    </section>`;
  if (!d.on) return `
    <section class="velvet card corners glow" id="drive-card" ${fold('drive')}>
      <h2 class="display sm">Google Drive</h2>
      <p>Connect once and Bookmagic saves to a <b>Bookmagic</b> folder in your Google Drive 10 seconds after you stop typing: each book as a Word file you can open in Google Docs, plus a backup file that can be restored here. The same files are updated each time, so they don't pile up.</p>
      <p class="muted small">Bookmagic only gets access to the files it creates. It can't see anything else in your Drive.</p>
      <div class="row-actions"><button class="btn btn-gold sm" data-gd="connect">Connect Google Drive</button>${state.settings?.gdriveClientId ? '<button class="btn-ghost label" data-gd="change-id">Use the built-in client ID</button>' : ''}</div>
    </section>`;
  const st = driveStatus();
  return `
    <section class="velvet card ${st.ok ? '' : 'corners glow'}" id="drive-card" ${fold('drive')}>
      <h2 class="display sm">Google Drive</h2>
      <p>${st.ok ? `<span class="good">✓ On${d.server ? ', and it stays connected' : ''}.</span> Saving to the <b>Bookmagic</b> folder in your Google Drive 10 seconds after you stop typing.${!d.server && signedIn() ? ' <b>Press Connect again once</b> and it stays connected for good, without asking every hour.' : !d.server ? ' Sign in to your Bookmagic account to keep it connected for good.' : ''}` : st.resume ? (signedIn() ? '<span class="bad">Paused.</span> Press Reconnect once and it stays connected from then on (any changes since are uploaded straight away).' : '<span class="bad">Paused.</span> Google signs you out after about an hour. Press Reconnect to carry on, or sign in to your Bookmagic account so it stays connected.') : `<span class="bad">Problem:</span> ${esc(d.error)}`}</p>
      <p class="muted small">${d.lastAt ? `Last saved ${new Date(d.lastAt).toLocaleString()}.` : 'Nothing saved yet.'} Each book is there as a Word file (.docx) and a .json backup, plus one full backup. The same files are updated each time, so they don't pile up. The day-by-day history is in your account.</p>
      <div class="row-actions">
        ${st.resume ? '<button class="btn btn-gold sm" data-gd="reconnect">Reconnect</button>' : '<button class="btn btn-gold sm" data-gd="push">Push everything to Drive now</button>'}
        ${!st.resume && !d.server && signedIn() ? '<button class="btn btn-outline sm" data-gd="reconnect">Connect again to stay connected</button>' : ''}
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
