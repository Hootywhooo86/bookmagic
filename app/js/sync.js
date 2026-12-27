// Account and sync: sign in, and your books follow you to every device.
// Books stay in this browser (IndexedDB) so the app works offline; a copy lives in your private
// cloud account (Supabase). Only you can read it (row-level security). AI keys are kept encrypted in Supabase Vault.
import { state, $, esc, hooks, toast, addProject } from './app.js';
import { idb, projectWords, today } from './store.js';
import { PROVIDERS } from './providers.js';
const PROVIDER_NAMES = Object.fromEntries(PROVIDERS.map(p => [p.id, p.name]));
import { saveSeries } from './series.js';
import { driveCard, driveClick, forgetDriveToken } from './gdrive.js';
import { downloadBackup } from './backup.js';
import { importCard, wireImport } from './ncimport.js';
import { featuresCard, wireFeatures } from './features.js';
import { costsCard, fillCosts } from './costs.js';
import { fold, foldAll } from './fold.js';
import { cleanBook } from './safe.js';

export const SB_URL = 'https://egyyyirkunmbrqmxhcoc.supabase.co';
export const SB_KEY = 'sb_publishable_NZqB3ApvM811yECUUIOcRA_6mOgsV0d';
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
  if (/password should be at least/i.test(m)) return 'Use a longer password: at least 8 characters.';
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

// ---------- whose writing is on this computer ----------
// Signing in sends what is in this browser to the account, so before that happens we make sure it
// belongs to the same person. The account that last synced here is remembered (kv 'sync').
const MIN_PASS = 8;
const LINK_KEY = 'bm-link-for'; // the email this browser last asked a confirmation or reset link for
const expectLink = email => { try { localStorage.setItem(LINK_KEY, email.toLowerCase()); } catch {} };

async function clearDevice() {
  for (const p of state.projects) await idb.deleteProject(p.id);
  state.projects = []; state.series = [];
  for (const k of ['series', 'settings', 'setup-draft', 'gdrive', 'costs', 'vault', 'sync', 'backup']) await idb.set(k, null);
  forgetDriveToken();
}
// Returns 'same', 'cleared' (the other person's things were taken off), or 'cancel'.
async function rightPerson(user) {
  const before = await idb.get('sync');
  if (!before?.userId || !user?.id || before.userId === user.id) return 'same';
  const unsaved = state.projects.filter(p => !before.books?.[p.id] || (p.updated || 0) > (before.books[p.id].localAt || 0)).length;
  if (state.projects.length && !confirm(`The books in this browser belong to a different account. To sign in as ${user.email}, Bookmagic takes them off this computer first, so the two accounts never mix.\n\nEverything already saved to the other account stays there.${unsaved ? ` ${unsaved} book${unsaved === 1 ? ' has' : 's have'} changes that were not saved to it yet, so a backup file is downloaded first.` : ''}\n\nPress OK to switch accounts, or Cancel to stay signed out.`)) return 'cancel';
  if (unsaved) downloadBackup();
  await clearDevice();
  return 'cleared';
}
// Keep the new session, then start fresh if the last person's things were just cleared away.
async function begin(j) {
  if (!j.access_token) return false;
  const who = await rightPerson(j.user);
  if (who === 'cancel') {
    authCall('logout?scope=local', null, { token: j.access_token }).catch(() => {});
    throw new SyncError('Not signed in. Your books here were left as they are.');
  }
  keepSession(j);
  if (who === 'cleared') { location.hash = '#/account'; location.reload(); await new Promise(() => {}); }
  return true;
}

export async function signUp(email, password) {
  const j = await authCall(`signup?redirect_to=${encodeURIComponent(appUrl())}`, { email, password });
  expectLink(email);
  if (!(await begin(j))) return 'confirm';
  return 'in';
}
export async function signIn(email, password) {
  await begin(await authCall('token?grant_type=password', { email, password }));
  signInPassword = password;
  setTimeout(() => { signInPassword = null; }, 120000);
  return 'in';
}
export async function sendReset(email) {
  await authCall(`recover?redirect_to=${encodeURIComponent(appUrl())}`, { email });
  expectLink(email);
}
export async function setPassword(password) {
  await authCall('user', { password }, { method: 'PUT', token: await token() });
}
export async function signOut() {
  // The AI keys and the Drive connection come off this computer once they are safe in the account.
  // They load again by themselves at the next sign-in.
  let keysSafe = false;
  if (running) await running.catch(() => {});
  try { if (session) { await loadMeta(); await syncKeys(); keysSafe = true; } } catch {}
  try { if (session) await authCall('logout', null, { token: session.access_token }); } catch {}
  saveSession(null);
  signInPassword = null; await idb.set('vault', null);
  if (keysSafe) {
    for (const c of Object.values(state.settings.providers || {})) if (c) delete c.apiKey;
    await saveSettingsQuiet();
    meta.keyMapJson = sortJson({}); meta.keyMapAt = null;
    await saveMeta();
  }
  forgetDriveToken();
  setStatus('off');
}

let refreshing = null;
export const authToken = () => token();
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
  if (!/access_token=/.test(h)) {
    // Switching accounts reloads the page: carry on with choosing the new password.
    try { if (session?.user?.id && sessionStorage.getItem('bm-recovery') === session.user.id) state.ui.recovery = true; } catch {}
    return;
  }
  const q = new URLSearchParams(h.replace(/^#\/?/, ''));
  const j = { access_token: q.get('access_token'), refresh_token: q.get('refresh_token'), expires_at: Number(q.get('expires_at')) || 0, expires_in: Number(q.get('expires_in')) || 3600 };
  try {
    const u = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: SB_KEY, Authorization: `Bearer ${j.access_token}` } }).then(r => r.json());
    if (!u?.id) throw new Error('bad link');
    j.user = u;
    // Anyone can send a link that signs you in to THEIR account, which would then receive your books
    // and keys. So unless this browser asked for a link for this very email, check first.
    let asked = ''; try { asked = localStorage.getItem(LINK_KEY) || ''; localStorage.removeItem(LINK_KEY); } catch {}
    const known = asked && asked === String(u.email || '').toLowerCase();
    if (session?.user?.id !== u.id && !known && !confirm(`This link signs you in to Bookmagic as ${u.email}.\n\nIs that your own email address, and did you just ask for this link? If not, press Cancel: your books here would be saved to that person's account.`)) {
      history.replaceState(null, '', appUrl() + '#/account');
      return;
    }
    // Clean the address first: a reload in begin() must not see the link again.
    history.replaceState(null, '', appUrl() + '#/account');
    if (q.get('type') === 'recovery') { state.ui.recovery = true; try { sessionStorage.setItem('bm-recovery', u.id); } catch {} }
    await begin(j);
    if (state.ui.recovery) return;
    setTimeout(() => toast('You\'re signed in. Your books will now sync.'), 300);
  } catch (e) {
    state.ui.recovery = false; try { sessionStorage.removeItem('bm-recovery'); } catch {}
    setTimeout(() => toast(e instanceof SyncError ? e.message : 'That link did not work. Ask for a new one from the Account page.', 'error'), 300);
  }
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

// When part of a sync goes wrong, a short note of what failed (no book text) is kept in the
// account, so problems on another computer can be looked into.
const notes = [];
function note(part, e) { console.warn(`Sync: ${part} did not sync this time`, e); notes.push([part, e]); }
let device = null, helloSent = false;
function report(list) {
  try {
    device ||= localStorage.getItem('bm-device') || (() => { const d = Math.random().toString(36).slice(2, 8); localStorage.setItem('bm-device', d); return d; })();
    const data = { at: new Date().toISOString(), app: 'v' + (window.BM_VERSION || ''), ua: navigator.userAgent.slice(0, 160), books: state.projects.length, waiting: meta ? state.projects.filter(dirty).length : null, errors: list.map(([part, e]) => ({ part, msg: String(e?.message || e).slice(0, 300), stack: String(e?.stack || '').slice(0, 600) })) };
    rest('user_kv?on_conflict=user_id,key', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { key: 'diag:' + device, data } }).catch(() => {});
  } catch {}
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
        await addProject(cleanBook(r.data));
        meta.books[r.id] = { remoteAt: r.updated_at, localAt: r.data.updated || 0 };
        pulled++;
      } else if (!dirty(local)) {
        replaceInPlace(local, cleanBook(r.data));
        await idb.putProject(structuredClone(local));
        meta.books[r.id] = { remoteAt: r.updated_at, localAt: local.updated || 0 };
        if (state.route.params.book === r.id) changedOpen = true;
        pulled++;
      } else {
        // Both devices changed the book. Keep this device's version, and keep the other one as a
        // saved draft version so nothing is lost.
        local.drafts ||= [];
        local.drafts.push({ id: 'sync' + Date.now().toString(36), name: `From another device (${new Date(r.updated_at).toLocaleString()})`, date: Date.now(), words: 0, acts: cleanBook(r.data).acts });
        local.updated = Date.now();
        await idb.putProject(structuredClone(local));
        meta.books[r.id] = { remoteAt: r.updated_at, localAt: 0 };
        conflicts++;
      }
    }
    // 2. Push the books that changed here first: nothing else may hold them up.
    for (const id of [...meta.deletes]) {
      await rest(`books?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: { deleted: true, data: null } });
      meta.deletes = meta.deletes.filter(x => x !== id);
    }
    let pushed = 0;
    let failed = null;
    for (const p of state.projects.filter(dirty)) {
      const at = p.updated || 0;
      try {
        const out = await rest('books?on_conflict=user_id,id&select=updated_at', { method: 'POST', prefer: 'resolution=merge-duplicates,return=representation', body: { id: p.id, title: p.title, data: p, deleted: false } });
        const row = Array.isArray(out) ? out[0] : out;
        meta.books[p.id] = { remoteAt: row?.updated_at, localAt: at };
        pushed++;
        await saveMeta();
      } catch (e) {
        if (e.message === 'offline' || !signedIn()) throw e;
        note('book ' + p.id, e); failed = e; continue; // the next book still goes
      }
      await cloudSnapshot(p).catch(e => note('snapshot', e));
    }
    // 3. Then the extras. Each one on its own, so a problem with one never stops the others.
    await syncSeries().catch(e => note('series', e));
    await syncPrefs().catch(e => note('settings', e));
    await syncKeys().catch(e => note('keys', e));
    await pruneSnapshots().catch(e => note('prune', e));
    await saveMeta();
    lastSync = Date.now(); lastError = '';
    setStatus('idle');
    if (conflicts) toast(`${conflicts} book${conflicts === 1 ? ' was' : 's were'} changed on two devices. This device's version is kept, and the other one is saved under Plan > Drafts.`);
    else if (!quiet) toast(pulled || pushed ? `Synced: ${pulled} updated from your other devices, ${pushed} saved to your account.` : 'Everything is already up to date.');
    if (changedOpen || pulled) hooks.afterPull?.(changedOpen);
    if ((notes.length || !helloSent) && !failed) { helloSent = true; report(notes.splice(0)); }
    if (failed) throw failed;
  } catch (e) {
    await saveMeta().catch(() => {});
    if (e.message === 'offline') { setStatus('offline'); return; }
    report([['sync', e], ...notes.splice(0)]);
    lastError = e.message;
    setStatus(signedIn() ? 'error' : 'off');
    if (!quiet) toast(e.message, 'error');
  }
}

// Small named items kept in your account (for example an unfinished new-book setup).
export async function putKv(key, data) {
  if (!signedIn()) return;
  if (data == null) return rest(`user_kv?key=eq.${encodeURIComponent(key)}`, { method: 'DELETE' });
  return rest('user_kv?on_conflict=user_id,key', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { key, data } });
}
export async function getKv(key) {
  if (!signedIn()) return null;
  const rows = await rest(`user_kv?key=eq.${encodeURIComponent(key)}&select=data`);
  return rows?.[0]?.data ?? null;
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
  const p = cleanBook(r.data);
  p.id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  p.title = `${r.title} (copy from ${r.day})`;
  p.updated = Date.now();
  p.drafts = [];
  await addProject(p);
  syncNow();
  return p;
}

// ---------- reading keys saved by the older version (locked in the browser) ----------
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function deriveKey(pass, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function open(key, box) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct));
  return JSON.parse(dec.decode(pt));
}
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
async function saveSettingsQuiet() { await idb.set('settings', state.settings); }

// ---------- AI keys: saved in your account, no extra steps ----------
// The keys are stored encrypted on the server (Supabase Vault). Only your signed-in account can
// read them back, so they load by themselves on any device where you sign in.
const keyMap = () => {
  const out = {};
  for (const [id, c] of Object.entries(state.settings.providers || {})) if (c?.apiKey) out[id] = c.apiKey;
  return out;
};
const sortJson = o => JSON.stringify(Object.keys(o).sort().reduce((a, k) => (a[k] = o[k], a), {}));
function applyKeyMap(remote, { merge }) {
  const s = state.settings;
  s.providers ||= {};
  const mine = keyMap();
  const ids = new Set([...Object.keys(remote), ...Object.keys(mine)]);
  for (const id of ids) {
    const key = merge ? (mine[id] || remote[id]) : remote[id];
    if (key) s.providers[id] = { ...(s.providers[id] || {}), apiKey: key, enabled: s.providers[id]?.enabled ?? true };
    else if (s.providers[id]) delete s.providers[id].apiKey;
  }
  saveSettingsQuiet();
}
const rpc = (fn, body = {}) => rest(`rpc/${fn}`, { method: 'POST', body });

async function syncKeys() {
  await migrateOldKeys().catch(() => {});
  const remote = await rpc('bm_get_keys');
  const localJson = sortJson(keyMap());
  const localDirty = localJson !== meta.keyMapJson;
  if (remote?.keys && remote.updated_at !== meta.keyMapAt) {
    applyKeyMap(remote.keys, { merge: localDirty });
    meta.keyMapAt = remote.updated_at;
    meta.keyMapJson = sortJson(remote.keys);
    hooks.afterKeys?.();
  }
  const now = sortJson(keyMap());
  if (now !== meta.keyMapJson || !remote) {
    meta.keyMapAt = await rpc('bm_save_keys', { p: keyMap() });
    meta.keyMapJson = now;
  }
}

// Keys saved by the older version (locked with a password in this browser) move over by
// themselves, then the old locked copy is removed.
let signInPassword = null; // kept in memory only, just long enough to move old keys over
async function migrateOldKeys() {
  const rows = await rest('user_kv?key=eq.keys&select=data');
  const box = rows?.[0]?.data;
  if (!box?.ct) return;
  const tries = [];
  const v = await idb.get('vault');
  if (v?.key && v.userId === session?.user?.id) tries.push(v.key);
  if (signInPassword && crypto.subtle) tries.push(await deriveKey(signInPassword, unb64(box.salt)));
  for (const k of tries) {
    try {
      const old = await open(k, box);
      const map = {};
      for (const [id, c] of Object.entries(old.providers || {})) if (c?.apiKey) map[id] = c.apiKey;
      applyKeyMap(map, { merge: true });
      await rpc('bm_save_keys', { p: keyMap() });
      await rest('user_kv?key=eq.keys', { method: 'DELETE' });
      await idb.set('vault', null);
      hooks.afterKeys?.();
      return;
    } catch {}
  }
}
export const keysOn = () => signedIn();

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
        <input class="field" id="acc-pass" type="password" autocomplete="new-password" minlength="8">
        <button class="btn btn-gold" data-acc="set-pass">Save new password</button>
      </section></div>`;
  } else if (signedIn()) {
    main.innerHTML = `<div class="account-page wrap-narrow">
      <div class="eyebrow label"><span class="diamond"></span>Account</div>
      <h1 class="display">Your books, on every device</h1>
      <p class="lede">You're signed in as <b>${esc(userEmail())}</b>. Every book, series and draft is saved to your private account and appears on any computer where you sign in.</p>
      ${foldAll()}
      <section class="velvet card corners glow" ${fold('acc-saving')}>
        <h2 class="display sm">Saving to your account</h2>
        <p id="sync-state">${stateLine()}</p>
        <p class="muted small">Bookmagic saves to your account by itself: 10 seconds after you stop typing, when you come back to the tab, and every couple of minutes. Without internet you keep writing as normal, and it catches up when you're back online.</p>
        <div class="row-actions"><button class="btn btn-gold sm" data-acc="sync">Save to account now</button></div>
      </section>
      ${costsCard()}
      ${featuresCard()}
      ${importCard()}
      <section class="velvet card" id="keys-card" ${fold('acc-keys')}><h2 class="display sm">AI keys on every device</h2><p class="muted small">Checking…</p></section>
      ${driveCard()}
      <section class="velvet card" id="cloud-card" ${fold('acc-cloud')}>
        <h2 class="display sm">Cloud backups</h2>
        <p>Besides the live copy, your account keeps <b>one copy of each book per day for the last ${KEEP_DAYS} days</b>. If something goes wrong, restore any of them as a separate copy, so your current book is never overwritten.</p>
        <div id="cloud-list"><button class="btn btn-outline sm" data-acc="cloud-list">Show my cloud backups</button></div>
      </section>
      <section class="velvet card" ${fold('acc-know')}>
        <h2 class="display sm">Good to know</h2>
        <ul class="plain-list">
          <li><b>What's saved to your account:</b> every book with all its drafts, chapters and scenes, the Codex, your style guide and uploaded examples, the plan, timeline, relationships and secrets, AI chats, your series, your AI settings (providers, model choices, creativity, light or dark mode) and your AI keys.</li>
          <li><b>Google Drive is only a backup copy.</b> Your account is the main home for your writing.</li>
          <li>Only you can see your books. Each account can only ever read its own.</li>
          <li>Your AI keys are stored encrypted in your account and load by themselves when you sign in.</li>
          <li>If the same book is changed on two devices before they sync, this device's version is kept and the other is saved as a draft version under Plan &gt; Drafts, so nothing is lost.</li>
          <li>Your automatic backup files still run as a second safety net.</li>
        </ul>
        <div class="row-actions"><button class="btn btn-outline sm" data-acc="out">Sign out</button><button class="btn btn-outline sm" data-acc="out-clear">Sign out and clear this computer</button></div>
        <p class="muted small">Signing out stops syncing and takes your AI keys off this computer (they come back when you sign in). The books stay in this browser, so on a shared or public computer choose <b>Sign out and clear this computer</b>.</p>
      </section></div>`;
  } else {
    main.innerHTML = `<div class="account-page wrap-narrow">
      <div class="eyebrow label"><span class="diamond"></span>Account</div>
      <h1 class="display">${mode === 'up' ? 'Create your account' : mode === 'reset' ? 'Reset your password' : 'Sign in'}</h1>
      <p class="lede">Sign in and your books follow you: write on one computer, carry on from another. Without an account, Bookmagic still works, but books stay in this browser only.</p>
      <section class="velvet card corners glow">
        <label class="lbl" for="acc-email">Email</label>
        <input class="field" id="acc-email" type="email" autocomplete="email" value="${esc(state.ui.accEmail || '')}">
        ${mode === 'reset' ? '' : `<label class="lbl" for="acc-pass">Password${mode === 'up' ? ' <span class="muted small">(at least 8 characters)</span>' : ''}</label>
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
        toast('Signed in. Your books and AI keys are on their way.');
        renderAccount(main); refreshPill();
        await syncNow({ quiet: false });
      } else if (act === 'up') {
        if (!email || pass.length < MIN_PASS) throw new SyncError(`Type your email and a password of at least ${MIN_PASS} characters.`);
        const r = await signUp(email, pass);
        if (r === 'in') { toast('Account created. Syncing your books…'); renderAccount(main); refreshPill(); await syncNow({ quiet: false }); }
        else { state.ui.accountMode = 'in'; state.ui.accMsg = `Almost done: we sent a link to ${email}. Open it to confirm your email, then sign in here.`; renderAccount(main); }
      } else if (act === 'reset') {
        if (!email) throw new SyncError('Type your email first.');
        await sendReset(email);
        state.ui.accMsg = `If ${email} has an account, a reset link is on its way. Open it on this computer.`;
        renderAccount(main);
      } else if (act === 'set-pass') {
        if (pass.length < MIN_PASS) throw new SyncError(`Use at least ${MIN_PASS} characters.`);
        await setPassword(pass);
        state.ui.recovery = false; try { sessionStorage.removeItem('bm-recovery'); } catch {}
        toast('New password saved.');
        renderAccount(main); syncNow();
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
      } else if (act === 'out-clear') {
        if (!confirm('Sign out and take every book, setting and AI key off this computer? They stay safe in your account and come back when you sign in.')) { b.disabled = false; return; }
        await syncNow();
        if (status !== 'idle' || state.projects.some(dirty)) throw new SyncError('Some of your writing is not saved to your account yet, so nothing was cleared. Press "Save to account now" and try again.');
        await signOut();
        await clearDevice();
        location.reload();
      } else if (act === 'out') {
        await signOut();
        state.ui.accountMode = 'in';
        toast('Signed out. Your books stay in this browser. Your AI keys come back when you sign in.');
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
  const names = Object.keys(keyMap()).map(id => PROVIDER_NAMES[id] || id);
  card.innerHTML = `<h2 class="display sm">AI keys</h2>
    <p><span class="good">✓ Saved in your account.</span> Any key you add in AI settings is saved here automatically and loads by itself on every device where you sign in. Nothing else to do.</p>
    <p class="muted small">${names.length ? `Saved: ${esc(names.join(', '))}.` : 'No keys added yet. Add one in AI settings.'} Keys are stored encrypted, and only your account can read them.</p>`;
}
function refreshAiPill() { hooks.afterKeys?.(); }

function refreshPill() {
  const el = document.getElementById('sync-pill');
  if (el) el.outerHTML = syncPill();
}
