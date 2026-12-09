// Account and sync: sign in, and your books follow you to every device.
// Books stay in this browser (IndexedDB) so the app works offline; a copy lives in your private
// cloud account (Supabase). Only you can read it (row-level security). AI keys never leave the device.
import { state, $, esc, hooks, toast, addProject } from './app.js';
import { idb, projectWords, today } from './store.js';
import { saveSeries } from './series.js';
import { driveCard, driveClick } from './gdrive.js';
import { importCard, wireImport } from './ncimport.js';
import { featuresCard, wireFeatures } from './features.js';
import { costsCard, fillCosts } from './costs.js';

export const SB_URL = 'https://egyyyirkunmbrqmxhcoc.supabase.co';
const SB_KEY = 'sb_publishable_NZqB3ApvM811yECUUIOcRA_6mOgsV0d';
const SESSION_KEY = 'bm-session';
const appUrl = () => location.origin + location.pathname;

// ---------- session ----------
let session = null;
try { session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch { session = null; }
const saveSession = s => { session = s; try { s ? localStorage.setItem(SESSION_KEY, JSON.stringify(s)) : localStorage.removeItem(SESSION_KEY); } catch {} };
export const signedIn = () => !!session?.access_token;
export const syncHealthy = () => status === 'idle';
export const userEmail = () => session?.user?.email || '';

class SyncError extends Error {}
const friendly = (j, status) => {
  const m = j?.msg || j?.error_description || j?.message || j?.error || `Error ${status}`;
  if (/invalid login credentials/i.test(m)) return 'That email and password don\'t match. Check them, or use "Forgot password".';
  if (/email not confirmed/i.test(m)) return 'Confirm your email first: open the link we sent you, then sign in.';
  if (/already registered|already been registered/i.test(m)) return 'That email already has an account. Sign in instead.';
  if (/password should be at least/i.test(m)) return 'Use a password of at least 6 characters.';
  if (/rate limit|too many/i.test(m)) return 'Too many emails sent in a short time. Wait a few minutes and try again.';
  return m;
};

async function authCall(path, body, { method = 'POST', token } = {}) {
  let res;
  try {
    res = await fetch(`${SB_URL}/auth/v1/${path}`, {
      method,
      headers: { apikey: SB_KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch { throw new SyncError('Could not reach the sync server. Check your internet connection.'); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new SyncError(friendly(j, res.status));
  return j;
}

const keepSession = j => {
  if (!j.access_token) return false;
  saveSession({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: j.expires_at || Math.floor(Date.now() / 1000) + (j.expires_in || 3600), user: { id: j.user?.id, email: j.user?.email } });
  return true;
};

export async function signUp(email, password) {
  const j = await authCall(`signup?redirect_to=${encodeURIComponent(appUrl())}`, { email, password });
  if (!keepSession(j)) return 'confirm';
  await autoKeys(password).catch(() => {});
  return 'in';
}
export async function signIn(email, password) {
  keepSession(await authCall('token?grant_type=password', { email, password }));
  return autoKeys(password).catch(() => 'skip');
}
export async function sendReset(email) {
  await authCall(`recover?redirect_to=${encodeURIComponent(appUrl())}`, { email });
}
export async function setPassword(password) {
  await authCall('user', { password }, { method: 'PUT', token: await token() });
  await relockWith(password).catch(() => {});
}
export async function signOut() {
  try { if (session) await authCall('logout', null, { token: session.access_token }); } catch {}
  saveSession(null);
  vault = null; pendingPass = null; await idb.set('vault', null);
  setStatus('off');
}

let refreshing = null;
async function token() {
  if (!session) throw new SyncError('Not signed in.');
  if (session.expires_at - 60 > Date.now() / 1000) return session.access_token;
  refreshing ||= authCall('token?grant_type=refresh_token', { refresh_token: session.refresh_token })
    .then(j => { keepSession(j); })
    .catch(e => { if (!/reach/.test(e.message)) { saveSession(null); setStatus('off'); } throw e; })
    .finally(() => { refreshing = null; });
  await refreshing;
  return session.access_token;
}

// After clicking the link in a confirmation or reset email, the tokens arrive in the address.
export async function handleAuthRedirect() {
  const h = location.hash;
  if (/error_description=/.test(h)) {
    const q = new URLSearchParams(h.replace(/^#\/?/, ''));
    history.replaceState(null, '', appUrl() + '#/account');
    setTimeout(() => toast(q.get('error_description').replace(/\+/g, ' ') + '. Ask for a new email from the Account page.', 'error'), 300);
    return;
  }
  if (!/access_token=/.test(h)) return;
  const q = new URLSearchParams(h.replace(/^#\/?/, ''));
  const j = { access_token: q.get('access_token'), refresh_token: q.get('refresh_token'), expires_at: Number(q.get('expires_at')) || 0, expires_in: Number(q.get('expires_in')) || 3600 };
  try {
    const u = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: SB_KEY, Authorization: `Bearer ${j.access_token}` } }).then(r => r.json());
    j.user = u;
    keepSession(j);
    if (q.get('type') === 'recovery') state.ui.recovery = true;
    else setTimeout(() => toast('You\'re signed in. Your books will now sync.'), 300);
  } catch {}
  history.replaceState(null, '', appUrl() + '#/account');
}

// ---------- database calls ----------
async function rest(path, { method = 'GET', body, prefer } = {}) {
  let res;
  try {
    res = await fetch(`${SB_URL}/rest/v1/${path}`, {
      method,
      headers: { apikey: SB_KEY, Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) { if (e instanceof SyncError) throw e; throw new SyncError('offline'); }
  if (res.status === 401) { saveSession(null); setStatus('off'); throw new SyncError('Your sign-in expired. Sign in again to keep syncing.'); }
  const j = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new SyncError(j?.message || `Sync failed (${res.status}).`);
  return j;
}

// ---------- what has been synced ----------
// meta.books[id] = { remoteAt: server time of the copy we have, localAt: p.updated when it last matched }
let meta = null;
async function loadMeta() {
  meta = (await idb.get('sync')) || {};
  if (meta.userId !== session?.user?.id) meta = { userId: session?.user?.id, lastPull: null, books: {}, deletes: [], seriesJson: null, seriesRemoteAt: null };
  meta.books ||= {}; meta.deletes ||= []; meta.snapAt ||= {};
  return meta;
}
const saveMeta = () => idb.set('sync', meta);
const dirty = p => !meta.books[p.id] || (p.updated || 0) > (meta.books[p.id].localAt || 0);

// ---------- status pill ----------
let status = signedIn() ? 'idle' : 'off';
let lastSync = null;
function setStatus(s) {
  status = s;
  const el = document.getElementById('sync-pill');
  if (el) { const v = pillView(); el.className = `sync-pill ${v.cls}`; el.innerHTML = pillInner(v); el.title = v.title; }
  const st = document.getElementById('sync-state');
  if (st) st.innerHTML = stateLine();
}
function pillView() {
  if (!signedIn()) return { cls: 'warn', icon: '☁', label: 'Sign in', title: 'Sign in to your account so your books follow you to every device' };
  if (status === 'busy') return { cls: '', icon: '↻', label: 'Saving…', title: 'Saving to your account' };
  if (status === 'offline') return { cls: 'warn', icon: '⚠', label: 'Offline', title: 'Your writing is saved on this device and will sync when you are back online' };
  if (status === 'error') return { cls: 'warn', icon: '!', label: 'Account problem', title: 'Open Account for details' };
  return { cls: 'ok', icon: '☁', label: 'Account', title: lastSync ? `Saved to your account at ${new Date(lastSync).toLocaleTimeString()}` : 'Saved to your account' };
}
const pillInner = v => `<b>${v.icon}</b><span class="pill-text"> ${esc(v.label)}</span>`;
export function syncPill() {
  const v = pillView();
  return `<a href="#/account" class="sync-pill ${v.cls}" id="sync-pill" title="${esc(v.title)}">${pillInner(v)}</a>`;
}

// ---------- the sync itself ----------
let running = null, again = false, lastError = '';
export function syncNow(opts) {
  if (!signedIn()) return Promise.resolve();
  if (running) { again = true; return running; }
  running = doSync(opts).finally(() => { running = null; if (again) { again = false; syncNow(); } });
  return running;
}

function replaceInPlace(local, data) {
  for (const k of Object.keys(local)) delete local[k];
  Object.assign(local, data);
}

async function doSync({ quiet = true } = {}) {
  setStatus('busy');
  let changedOpen = false;
  try {
    await loadMeta();
    // 1. Pull what other devices saved since last time.
    const since = meta.lastPull ? `&updated_at=gt.${encodeURIComponent(meta.lastPull)}` : '';
    const rows = await rest(`books?select=id,updated_at,deleted,data${since}&order=updated_at.asc`);
    let conflicts = 0, pulled = 0;
    for (const r of rows || []) {
      meta.lastPull = r.updated_at;
      const entry = meta.books[r.id];
      if (entry && entry.remoteAt === r.updated_at) continue; // our own save coming back
      if (meta.deletes.includes(r.id)) continue;               // deleted here, not sent yet
      const local = state.projects.find(p => p.id === r.id);
      if (r.deleted) {
        if (local && !dirty(local)) {
          state.projects = state.projects.filter(p => p.id !== r.id);
          await idb.deleteProject(r.id);
          if (state.route.params.book === r.id) changedOpen = true;
        }
        delete meta.books[r.id];
        continue;
      }
      if (!r.data) continue;
      if (!local) {
        await addProject(r.data);
        meta.books[r.id] = { remoteAt: r.updated_at, localAt: r.data.updated || 0 };
        pulled++;
      } else if (!dirty(local)) {
        replaceInPlace(local, r.data);
        await idb.putProject(structuredClone(local));
        meta.books[r.id] = { remoteAt: r.updated_at, localAt: local.updated || 0 };
        if (state.route.params.book === r.id) changedOpen = true;
        pulled++;
      } else {
        // Both devices changed the book. Keep this device's version, and keep the other one as a
        // saved draft version so nothing is lost.
        local.drafts ||= [];
        local.drafts.push({ id: 'sync' + Date.now().toString(36), name: `From another device (${new Date(r.updated_at).toLocaleString()})`, date: Date.now(), words: 0, acts: r.data.acts });
        local.updated = Date.now();
        await idb.putProject(structuredClone(local));
        meta.books[r.id] = { remoteAt: r.updated_at, localAt: 0 };
        conflicts++;
      }
    }
    // 2. Series (shared universes) travel as one bundle.
    await syncSeries();
    await syncPrefs();
    await syncKeys();
    // 3. Push what changed here.
    for (const id of [...meta.deletes]) {
      await rest(`books?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: { deleted: true, data: null } });
      meta.deletes = meta.deletes.filter(x => x !== id);
    }
    let pushed = 0;
    for (const p of state.projects.filter(dirty)) {
      const at = p.updated || 0;
      const out = await rest('books?on_conflict=user_id,id', { method: 'POST', prefer: 'resolution=merge-duplicates,return=representation', body: { id: p.id, title: p.title, data: p, deleted: false } });
      const row = Array.isArray(out) ? out[0] : out;
      meta.books[p.id] = { remoteAt: row?.updated_at, localAt: at };
      pushed++;
      await cloudSnapshot(p);
    }
    await pruneSnapshots();
    await saveMeta();
    lastSync = Date.now(); lastError = '';
    setStatus('idle');
    if (conflicts) toast(`${conflicts} book${conflicts === 1 ? ' was' : 's were'} changed on two devices. This device's version is kept, and the other one is saved under Plan > Drafts.`);
    else if (!quiet) toast(pulled || pushed ? `Synced: ${pulled} updated from your other devices, ${pushed} saved to your account.` : 'Everything is already up to date.');
    if (changedOpen || pulled) hooks.afterPull?.(changedOpen);
  } catch (e) {
    await saveMeta().catch(() => {});
    if (e.message === 'offline') { setStatus('offline'); return; }
    lastError = e.message;
    setStatus(signedIn() ? 'error' : 'off');
    if (!quiet) toast(e.message, 'error');
  }
}

async function syncSeries() {
  const local = JSON.stringify(state.series || []);
  const rows = await rest('user_kv?key=eq.series&select=data,updated_at');
  const remote = rows?.[0];
  const localDirty = local !== meta.seriesJson;
  if (remote && remote.updated_at !== meta.seriesRemoteAt) {
    if (!localDirty) state.series = remote.data || [];
    else {
      // Merge by series id; this device wins where both have the same series.
      const byId = new Map((remote.data || []).map(s => [s.id, s]));
      for (const s of state.series || []) byId.set(s.id, s);
      state.series = [...byId.values()];
    }
    saveSeries();
    meta.seriesRemoteAt = remote.updated_at;
    meta.seriesJson = JSON.stringify(state.series);
  }
  if (JSON.stringify(state.series || []) !== meta.seriesJson || !remote) {
    const out = await rest('user_kv?on_conflict=user_id,key', { method: 'POST', prefer: 'resolution=merge-duplicates,return=representation', body: { key: 'series', data: state.series || [] } });
    meta.seriesRemoteAt = (Array.isArray(out) ? out[0] : out)?.updated_at;
    meta.seriesJson = JSON.stringify(state.series || []);
  }
}

// A deleted book is deleted on every device.
export function noteDeleted(id) {
  if (!signedIn()) return;
  loadMeta().then(() => { if (meta.books[id]) { meta.deletes.push(id); delete meta.books[id]; } return saveMeta(); }).then(() => syncNow());
}

// ---------- when to sync ----------
let pushTimer = null;
export function startSync() {
  hooks.onSeries = () => { if (!signedIn()) return; clearTimeout(pushTimer); pushTimer = setTimeout(() => syncNow(), 3000); };
  hooks.onSettings = () => { if (!signedIn()) return; clearTimeout(pushTimer); pushTimer = setTimeout(() => syncNow(), 3000); };
  loadVault();
  hooks.touch.push(() => { if (!signedIn()) return; clearTimeout(pushTimer); pushTimer = setTimeout(() => syncNow(), 10000); });
  setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 120000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); else if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; syncNow(); } });
  window.addEventListener('online', () => syncNow());
  if (signedIn()) syncNow();
}

// ---------- daily cloud copies ----------
// Once an hour at most, the book's current state is saved as "today's copy" in your account.
// One copy per book per day, kept for 14 days. Draft versions are left out to save space.
const KEEP_DAYS = 14;
async function cloudSnapshot(p) {
  if ((meta.snapAt[p.id] || 0) > Date.now() - 3600e3) return;
  const data = { ...p }; delete data.drafts;
  await rest('book_backups?on_conflict=user_id,book_id,day', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { book_id: p.id, day: today(), title: p.title, words: projectWords(p), data } });
  meta.snapAt[p.id] = Date.now();
}
async function pruneSnapshots() {
  if (meta.prunedDay === today()) return;
  const cut = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  await rest(`book_backups?day=lt.${cut}`, { method: 'DELETE' });
  meta.prunedDay = today();
}
export async function listCloudBackups() {
  return (await rest('book_backups?select=book_id,day,title,words,updated_at&order=day.desc,title.asc')) || [];
}
export async function restoreCloudBackup(bookId, day) {
  const rows = await rest(`book_backups?select=data,title,day&book_id=eq.${encodeURIComponent(bookId)}&day=eq.${day}`);
  const r = rows?.[0];
  if (!r) throw new SyncError('That copy could not be found.');
  const p = r.data;
  p.id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  p.title = `${r.title} (copy from ${r.day})`;
  p.updated = Date.now();
  p.drafts = [];
  await addProject(p);
  syncNow();
  return p;
}

// ---------- AI keys, locked with your passphrase ----------
// The keys are encrypted in this browser (AES-GCM, key from your passphrase via PBKDF2) before they
// are sent, so the server only ever holds scrambled text. Each new device asks for the passphrase once.
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function deriveKey(pass, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(key, salt, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
  return { v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}
async function open(key, box) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct));
  return JSON.parse(dec.decode(pt));
}
const keyPayload = () => structuredClone(state.settings);
// Everything in AI settings except the keys themselves: synced for every signed-in user.
const prefsPayload = () => {
  const s = structuredClone(state.settings);
  for (const c of Object.values(s.providers || {})) if (c) delete c.apiKey;
  return s;
};
function applyPrefs(remote, { merge }) {
  const s = state.settings;
  const prov = {};
  const ids = new Set([...Object.keys(remote.providers || {}), ...Object.keys(s.providers || {})]);
  for (const id of ids) {
    const mine = s.providers?.[id], theirs = remote.providers?.[id];
    if (merge && mine) prov[id] = mine;                       // this device changed too: keep its entry
    else prov[id] = { ...(theirs || {}), ...(mine?.apiKey ? { apiKey: mine.apiKey } : {}) };
  }
  for (const [k, v] of Object.entries(remote)) if (k !== 'providers' && !(merge && k in s)) s[k] = v;
  if (!merge && remote.tasks) s.tasks = { ...s.tasks, ...remote.tasks };
  s.providers = prov;
  saveSettingsQuiet();
}
async function syncPrefs() {
  const rows = await rest('user_kv?key=eq.prefs&select=data,updated_at');
  const remote = rows?.[0];
  const localDirty = JSON.stringify(prefsPayload()) !== meta.prefsJson;
  if (remote?.data && remote.updated_at !== meta.prefsRemoteAt) {
    applyPrefs(remote.data, { merge: localDirty && !!meta.prefsJson });
    meta.prefsRemoteAt = remote.updated_at;
    meta.prefsJson = JSON.stringify(prefsPayload());
    hooks.afterKeys?.();
  }
  if (JSON.stringify(prefsPayload()) !== meta.prefsJson || !remote) {
    const out = await rest('user_kv?on_conflict=user_id,key', { method: 'POST', prefer: 'resolution=merge-duplicates,return=representation', body: { key: 'prefs', data: prefsPayload() } });
    meta.prefsRemoteAt = (Array.isArray(out) ? out[0] : out)?.updated_at;
    meta.prefsJson = JSON.stringify(prefsPayload());
  }
}
function applyKeys(remote, { merge }) {
  const s = state.settings;
  if (merge) {
    // Both sides changed: take the synced entry where it has a key, otherwise keep this device's.
    const prov = { ...(s.providers || {}) };
    for (const [id, c] of Object.entries(remote.providers || {})) if (c?.apiKey || !prov[id]) prov[id] = c;
    s.providers = prov;
  } else {
    for (const [k, v] of Object.entries(remote)) s[k] = v;
    s.tasks = { ...s.tasks, ...(remote.tasks || {}) };
  }
  saveSettingsQuiet();
}
async function saveSettingsQuiet() { await idb.set('settings', state.settings); }

let vault = null; // { userId, key: CryptoKey, salt: Uint8Array }
async function loadVault() {
  if (vault && vault.userId === session?.user?.id) return vault;
  const v = await idb.get('vault');
  vault = v && v.userId === session?.user?.id ? v : null;
  return vault;
}
export const keysOn = () => !!vault;

async function syncKeys() {
  if (!(await loadVault())) return;
  const rows = await rest('user_kv?key=eq.keys&select=data,updated_at');
  const remote = rows?.[0];
  const localJson = JSON.stringify(keyPayload());
  const localDirty = localJson !== meta.keysJson;
  if (remote?.data?.ct && remote.updated_at !== meta.keysRemoteAt) {
    let data;
    try { data = await open(vault.key, remote.data); }
    catch { await idb.set('vault', null); vault = null; throw new SyncError('Your saved AI keys were locked again on another computer. Type your Bookmagic password on the Account page to unlock them here.'); }
    applyKeys(data, { merge: localDirty });
    meta.keysRemoteAt = remote.updated_at;
    meta.keysJson = JSON.stringify(keyPayload());
    hooks.afterKeys?.();
  }
  if (JSON.stringify(keyPayload()) !== meta.keysJson || !remote) {
    const out = await rest('user_kv?on_conflict=user_id,key', { method: 'POST', prefer: 'resolution=merge-duplicates,return=representation', body: { key: 'keys', data: await seal(vault.key, vault.salt, keyPayload()) } });
    meta.keysRemoteAt = (Array.isArray(out) ? out[0] : out)?.updated_at;
    meta.keysJson = JSON.stringify(keyPayload());
  }
}

// Keys are locked with your account password, so they unlock by themselves when you sign in on
// another computer. (Keys locked earlier with a separate passphrase are moved over the first time.)
let pendingPass = null; // the password from this sign-in, kept in memory only until the keys are set up
export const keysNeedOld = () => !!pendingPass && !vault;

async function sealAndPush(key, salt) {
  await rest('user_kv?on_conflict=user_id,key', { method: 'POST', prefer: 'resolution=merge-duplicates,return=representation', body: { key: 'keys', data: await seal(key, salt, keyPayload()) } })
    .then(out => { meta.keysRemoteAt = (Array.isArray(out) ? out[0] : out)?.updated_at; });
  meta.keysJson = JSON.stringify(keyPayload());
}
async function setVault(key, salt) {
  vault = { userId: session.user.id, key, salt };
  await idb.set('vault', vault);
}
function takeRemote(data, remote) {
  const hadLocal = Object.values(state.settings.providers || {}).some(c => c?.apiKey);
  applyKeys(data, { merge: hadLocal });
  meta.keysRemoteAt = remote.updated_at;
  meta.keysJson = hadLocal ? null : JSON.stringify(keyPayload());
  hooks.afterKeys?.();
}

// Runs right after signing in or creating an account with a password.
async function autoKeys(password) {
  if (!crypto.subtle || !password) return 'skip';
  await loadMeta();
  const remote = (await rest('user_kv?key=eq.keys&select=data,updated_at'))?.[0];
  if (remote?.data?.ct) {
    const salt = unb64(remote.data.salt);
    const key = await deriveKey(password, salt);
    try {
      const data = await open(key, remote.data);
      takeRemote(data, remote);
      await setVault(key, salt);
      pendingPass = null;
      await saveMeta();
      return 'unlocked';
    } catch {
      pendingPass = password; // locked with an older passphrase or password: ask for it once
      await idb.set('vault', null); vault = null;
      return 'need-old';
    }
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(password, salt);
  await setVault(key, salt);
  await sealAndPush(key, salt);
  pendingPass = null;
  await saveMeta();
  return 'locked';
}

// The box on the Account page: the old passphrase (or old password), or this account's password
// when this browser signed in without typing one (an email link).
export async function unlockKeys(input, { startOver = false } = {}) {
  if (!input) throw new SyncError('Type it in first.');
  if (!crypto.subtle) throw new SyncError('Saving keys needs a secure (https) connection.');
  await loadMeta();
  const remote = (await rest('user_kv?key=eq.keys&select=data,updated_at'))?.[0];
  if (remote?.data?.ct && !startOver) {
    const key = await deriveKey(input, unb64(remote.data.salt));
    let data;
    try { data = await open(key, remote.data); }
    catch { throw new SyncError(pendingPass ? 'That doesn\'t unlock your saved keys. Try your old key passphrase, or choose "Start over".' : 'That doesn\'t unlock your saved keys. Type your Bookmagic password (or your old key passphrase).'); }
    takeRemote(data, remote);
    // From now on, lock them with the account password so they open by themselves on sign-in.
    const pass = pendingPass || input;
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const k2 = await deriveKey(pass, salt);
    await setVault(k2, salt);
    await sealAndPush(k2, salt);
  } else {
    // Start over (or nothing saved yet): lock this computer's keys with the account password.
    const pass = pendingPass || input;
    if (!pendingPass) await authCall('token?grant_type=password', { email: userEmail(), password: pass }).then(keepSession)
      .catch(() => { throw new SyncError('That isn\'t your Bookmagic password.'); });
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await deriveKey(pass, salt);
    await setVault(key, salt);
    await sealAndPush(key, salt);
  }
  pendingPass = null;
  await saveMeta();
  await syncNow();
  return remote?.data?.ct && !startOver ? 'unlocked' : 'locked';
}

// After a password change, re-lock the keys with the new password.
async function relockWith(password) {
  if (!(await loadVault()) || !crypto.subtle) return;
  await loadMeta();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(password, salt);
  await setVault(key, salt);
  await sealAndPush(key, salt);
  await saveMeta();
}
export async function keysInCloud() {
  if (!signedIn()) return false;
  try { const rows = await rest('user_kv?key=eq.keys&select=updated_at'); return !!rows?.length; } catch { return false; }
}
export async function stopKeySync({ deleteCloud }) {
  await idb.set('vault', null); vault = null;
  if (deleteCloud) await rest('user_kv?key=eq.keys', { method: 'DELETE' });
}

// ---------- the Account page ----------
function stateLine() {
  if (!signedIn()) return '';
  const v = pillView();
  return `<span class="${v.cls === 'ok' ? 'good' : v.cls === 'warn' ? 'bad' : ''}">${v.icon} ${esc(v.cls === 'ok' ? 'Everything is saved to your account' : v.label)}</span>${lastSync ? ` <span class="muted small">· last saved ${new Date(lastSync).toLocaleTimeString()}</span>` : ''}${lastError ? `<br><span class="bad small">${esc(lastError)}</span>` : ''}`;
}

export function renderAccount(main) {
  const mode = state.ui.accountMode || 'in';
  if (state.ui.recovery && signedIn()) {
    main.innerHTML = `<div class="account-page wrap-narrow">
      <div class="eyebrow label"><span class="diamond"></span>Account</div>
      <h1 class="display">Choose a new password</h1>
      <section class="velvet card corners glow">
        <label class="lbl" for="acc-pass">New password</label>
        <input class="field" id="acc-pass" type="password" autocomplete="new-password" minlength="6">
        <button class="btn btn-gold" data-acc="set-pass">Save new password</button>
      </section></div>`;
  } else if (signedIn()) {
    main.innerHTML = `<div class="account-page wrap-narrow">
      <div class="eyebrow label"><span class="diamond"></span>Account</div>
      <h1 class="display">Your books, on every device</h1>
      <p class="lede">You're signed in as <b>${esc(userEmail())}</b>. Every book, series and draft is saved to your private account and appears on any computer where you sign in.</p>
      <section class="velvet card corners glow">
        <h2 class="display sm">Saving to your account</h2>
        <p id="sync-state">${stateLine()}</p>
        <p class="muted small">Bookmagic saves to your account by itself: 10 seconds after you stop typing, when you come back to the tab, and every couple of minutes. Without internet you keep writing as normal, and it catches up when you're back online.</p>
        <div class="row-actions"><button class="btn btn-gold sm" data-acc="sync">Save to account now</button></div>
      </section>
      ${costsCard()}
      ${featuresCard()}
      ${importCard()}
      <section class="velvet card" id="keys-card"><h2 class="display sm">AI keys on every device</h2><p class="muted small">Checking…</p></section>
      ${driveCard()}
      <section class="velvet card" id="cloud-card">
        <h2 class="display sm">Cloud backups</h2>
        <p>Besides the live copy, your account keeps <b>one copy of each book per day for the last ${KEEP_DAYS} days</b>. If something goes wrong, restore any of them as a separate copy, so your current book is never overwritten.</p>
        <div id="cloud-list"><button class="btn btn-outline sm" data-acc="cloud-list">Show my cloud backups</button></div>
      </section>
      <section class="velvet card">
        <h2 class="display sm">Good to know</h2>
        <ul class="plain-list">
          <li><b>What's saved to your account:</b> every book with all its drafts, chapters and scenes, the Codex, your style guide and uploaded examples, the plan, timeline, relationships and secrets, AI chats, your series, your AI settings (providers, model choices, creativity, light or dark mode) and, with key sync on, your AI keys.</li>
          <li><b>Google Drive is only a backup copy.</b> Your account is the main home for your writing.</li>
          <li>Only you can see your books. Each account can only ever read its own.</li>
          <li>Your AI keys are locked with your password before they're saved, and unlock by themselves when you sign in.</li>
          <li>If the same book is changed on two devices before they sync, this device's version is kept and the other is saved as a draft version under Plan &gt; Drafts, so nothing is lost.</li>
          <li>Your automatic backup files still run as a second safety net.</li>
        </ul>
        <div class="row-actions"><button class="btn btn-outline sm" data-acc="out">Sign out</button></div>
        <p class="muted small">Signing out stops syncing. The books stay on this device.</p>
      </section></div>`;
  } else {
    main.innerHTML = `<div class="account-page wrap-narrow">
      <div class="eyebrow label"><span class="diamond"></span>Account</div>
      <h1 class="display">${mode === 'up' ? 'Create your account' : mode === 'reset' ? 'Reset your password' : 'Sign in'}</h1>
      <p class="lede">Sign in and your books follow you: write on one computer, carry on from another. Without an account, Bookmagic still works, but books stay in this browser only.</p>
      <section class="velvet card corners glow">
        <label class="lbl" for="acc-email">Email</label>
        <input class="field" id="acc-email" type="email" autocomplete="email" value="${esc(state.ui.accEmail || '')}">
        ${mode === 'reset' ? '' : `<label class="lbl" for="acc-pass">Password${mode === 'up' ? ' <span class="muted small">(at least 6 characters)</span>' : ''}</label>
        <input class="field" id="acc-pass" type="password" autocomplete="${mode === 'up' ? 'new-password' : 'current-password'}">`}
        <div class="row-actions">
          <button class="btn btn-gold" data-acc="${mode}">${mode === 'up' ? 'Create account' : mode === 'reset' ? 'Email me a reset link' : 'Sign in'}</button>
        </div>
        <p class="small">${mode === 'in' ? '<a href="#" data-acc-mode="up">New here? Create an account</a> · <a href="#" data-acc-mode="reset">Forgot password?</a>' : '<a href="#" data-acc-mode="in">I already have an account</a>'}</p>
        ${state.ui.accMsg ? `<p class="hint velvet small"><span class="diamond"></span>${esc(state.ui.accMsg)}</p>` : ''}
      </section>
      ${mode === 'reset' ? '' : costsCard() + featuresCard() + importCard()}
      ${state.projects.length ? `<p class="muted small">The ${state.projects.length} book${state.projects.length === 1 ? '' : 's'} already in this browser will be added to your account when you sign in.</p>` : ''}
    </div>`;
  }

  if (signedIn() && !state.ui.recovery) fillKeysCard();
  wireImport();
  wireFeatures();
  fillCosts();

  main.onclick = async e => {
    const g = e.target.closest('[data-gd]');
    if (g) { g.disabled = true; return driveClick(g.dataset.gd, () => renderAccount(main)); }
    const m = e.target.closest('[data-acc-mode]');
    if (m) { e.preventDefault(); state.ui.accountMode = m.dataset.accMode; state.ui.accMsg = ''; state.ui.accEmail = $('#acc-email')?.value || state.ui.accEmail; renderAccount(main); return; }
    const b = e.target.closest('[data-acc]');
    if (!b) return;
    const act = b.dataset.acc;
    const email = $('#acc-email')?.value.trim(), pass = $('#acc-pass')?.value || '';
    state.ui.accEmail = email;
    b.disabled = true;
    try {
      if (act === 'in') {
        if (!email || !pass) throw new SyncError('Type your email and password.');
        const k = await signIn(email, pass);
        state.ui.accMsg = '';
        toast(k === 'unlocked' ? 'Signed in. Your books and AI keys are on their way.' : k === 'need-old' ? 'Signed in. One more step for your AI keys: see the box below.' : 'Signed in. Syncing your books…');
        renderAccount(main); refreshPill();
        await syncNow({ quiet: false });
      } else if (act === 'up') {
        if (!email || pass.length < 6) throw new SyncError('Type your email and a password of at least 6 characters.');
        const r = await signUp(email, pass);
        if (r === 'in') { toast('Account created. Syncing your books…'); renderAccount(main); refreshPill(); await syncNow({ quiet: false }); }
        else { state.ui.accountMode = 'in'; state.ui.accMsg = `Almost done: we sent a link to ${email}. Open it to confirm your email, then sign in here.`; renderAccount(main); }
      } else if (act === 'reset') {
        if (!email) throw new SyncError('Type your email first.');
        await sendReset(email);
        state.ui.accMsg = `If ${email} has an account, a reset link is on its way. Open it on this computer.`;
        renderAccount(main);
      } else if (act === 'set-pass') {
        if (pass.length < 6) throw new SyncError('Use at least 6 characters.');
        await setPassword(pass);
        state.ui.recovery = false;
        toast('New password saved.');
        renderAccount(main); syncNow();
      } else if (act === 'keys-on' || act === 'keys-restart') {
        const pp = $('#keys-pass')?.value || '';
        if (act === 'keys-restart' && !confirm('Start over? The keys saved in your account are replaced with the keys on this computer, locked with your Bookmagic password.')) { b.disabled = false; return; }
        const r = await unlockKeys(pp, { startOver: act === 'keys-restart' });
        toast(r === 'unlocked' ? 'Unlocked. Your AI keys are on this computer now, and will open by themselves when you sign in.' : 'Done. Your AI keys are saved to your account.');
        renderAccount(main); refreshAiPill();
      } else if (act === 'keys-off') {
        const del = confirm('Also delete the locked keys from your account? Press OK to delete them, or Cancel to only stop syncing on this computer.');
        await stopKeySync({ deleteCloud: del });
        toast(del ? 'Key sync is off and the locked copy is deleted.' : 'Key sync is off on this computer.');
        renderAccount(main);
      } else if (act === 'cloud-list') {
        const rows = await listCloudBackups();
        const box = $('#cloud-list');
        if (!rows.length) { box.innerHTML = '<p class="muted small">No cloud backups yet. The first one is saved the next time a book syncs.</p>'; }
        else {
          const byBook = new Map();
          rows.forEach(r => { if (!byBook.has(r.book_id)) byBook.set(r.book_id, []); byBook.get(r.book_id).push(r); });
          box.innerHTML = [...byBook.values()].map(list => `<div class="cloud-book"><b>${esc(list[0].title || 'Untitled')}</b>
            <ul class="cloud-days">${list.map(r => `<li><span>${esc(new Date(r.day + 'T12:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }))}</span><span class="muted small">${(r.words || 0).toLocaleString()} words</span><button class="btn-ghost label" data-acc="cloud-restore" data-book="${esc(r.book_id)}" data-day="${esc(r.day)}">Restore as a copy</button></li>`).join('')}</ul></div>`).join('');
        }
      } else if (act === 'cloud-restore') {
        const p = await restoreCloudBackup(b.dataset.book, b.dataset.day);
        toast(`Restored as "${p.title}". It's in your library next to the original.`);
      } else if (act === 'sync') {
        await syncNow({ quiet: false });
      } else if (act === 'out') {
        await signOut();
        state.ui.accountMode = 'in';
        toast('Signed out. Your books stay on this device.');
        renderAccount(main); refreshPill();
      }
    } catch (err) { toast(err.message, 'error'); }
    b.disabled = false;
  };
  main.onkeydown = e => { if (e.key === 'Enter' && (e.target.id === 'acc-pass' || e.target.id === 'acc-email')) main.querySelector('.btn-gold[data-acc]')?.click(); };
}

async function fillKeysCard() {
  const card = document.getElementById('keys-card');
  if (!card) return;
  await loadVault();
  const inCloud = vault ? true : await keysInCloud();
  if (!document.body.contains(card)) return;
  const head = '<h2 class="display sm">AI keys on every device</h2>';
  if (vault) {
    card.innerHTML = `${head}
      <p><span class="good">✓ Saved to your account.</span> Every AI key you add in AI settings is saved to your account, and appears on any computer as soon as you sign in.</p>
      <p class="muted small">They're locked with your Bookmagic password before they leave this browser, so the database only holds scrambled text.</p>
      <div class="row-actions"><button class="btn-ghost label" data-acc="keys-off">Stop saving keys</button></div>`;
  } else if (inCloud && keysNeedOld()) {
    card.innerHTML = `${head}
      <p><b>One more step.</b> Your saved keys were locked with the key passphrase you chose earlier. Type it once, and from now on they unlock by themselves whenever you sign in.</p>
      <label class="lbl" for="keys-pass">Your old key passphrase</label>
      <input class="field" id="keys-pass" type="password" autocomplete="off">
      <div class="row-actions"><button class="btn btn-gold sm" data-acc="keys-on">Unlock my keys</button><button class="btn-ghost label" data-acc="keys-restart">Forgot it? Start over</button></div>`;
  } else if (inCloud) {
    card.innerHTML = `${head}
      <p>Your AI keys are saved in your account. Type your Bookmagic password to bring them to this computer.</p>
      <label class="lbl" for="keys-pass">Bookmagic password</label>
      <input class="field" id="keys-pass" type="password" autocomplete="current-password">
      <div class="row-actions"><button class="btn btn-gold sm" data-acc="keys-on">Unlock my keys</button><button class="btn-ghost label" data-acc="keys-restart">Start over with this computer's keys</button></div>`;
  } else {
    card.innerHTML = `${head}
      <p>Save the AI keys from this computer to your account, so they appear wherever you sign in. Type your Bookmagic password to lock them.</p>
      <label class="lbl" for="keys-pass">Bookmagic password</label>
      <input class="field" id="keys-pass" type="password" autocomplete="current-password">
      <div class="row-actions"><button class="btn btn-gold sm" data-acc="keys-on">Save my AI keys</button></div>`;
  }
}
function refreshAiPill() { hooks.afterKeys?.(); }

function refreshPill() {
  const el = document.getElementById('sync-pill');
  if (el) el.outerHTML = syncPill();
}
