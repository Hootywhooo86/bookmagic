// Account and sync: sign in, and your books follow you to every device.
// Books stay in this browser (IndexedDB) so the app works offline; a copy lives in your private
// cloud account (Supabase). Only you can read it (row-level security). AI keys never leave the device.
import { state, $, esc, hooks, toast, addProject } from './app.js';
import { idb } from './store.js';
import { saveSeries } from './series.js';

export const SB_URL = 'https://egyyyirkunmbrqmxhcoc.supabase.co';
const SB_KEY = 'sb_publishable_NZqB3ApvM811yECUUIOcRA_6mOgsV0d';
const SESSION_KEY = 'bm-session';
const appUrl = () => location.origin + location.pathname;

// ---------- session ----------
let session = null;
try { session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch { session = null; }
const saveSession = s => { session = s; try { s ? localStorage.setItem(SESSION_KEY, JSON.stringify(s)) : localStorage.removeItem(SESSION_KEY); } catch {} };
export const signedIn = () => !!session?.access_token;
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
  return keepSession(j) ? 'in' : 'confirm';
}
export async function signIn(email, password) {
  keepSession(await authCall('token?grant_type=password', { email, password }));
}
export async function sendReset(email) {
  await authCall(`recover?redirect_to=${encodeURIComponent(appUrl())}`, { email });
}
export async function setPassword(password) {
  await authCall('user', { password }, { method: 'PUT', token: await token() });
}
export async function signOut() {
  try { if (session) await authCall('logout', null, { token: session.access_token }); } catch {}
  saveSession(null);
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
  meta.books ||= {}; meta.deletes ||= [];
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
  if (el) { const v = pillView(); el.className = `sync-pill ${v.cls}`; el.textContent = v.text; el.title = v.title; }
  const st = document.getElementById('sync-state');
  if (st) st.innerHTML = stateLine();
}
function pillView() {
  if (!signedIn()) return { cls: 'warn', text: 'Sign in to sync', title: 'Sign in so your books follow you to every device' };
  if (status === 'busy') return { cls: '', text: '↻ Syncing…', title: 'Saving to your account' };
  if (status === 'offline') return { cls: 'warn', text: 'Offline', title: 'Your writing is saved on this device and will sync when you are back online' };
  if (status === 'error') return { cls: 'warn', text: '! Sync problem', title: 'Open Account for details' };
  return { cls: 'ok', text: '☁ Synced', title: lastSync ? `Last synced ${new Date(lastSync).toLocaleTimeString()}` : 'Synced with your account' };
}
export function syncPill() {
  const v = pillView();
  return `<a href="#/account" class="sync-pill ${v.cls}" id="sync-pill" title="${esc(v.title)}">${esc(v.text)}</a>`;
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
    }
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
  hooks.touch.push(() => { if (!signedIn()) return; clearTimeout(pushTimer); pushTimer = setTimeout(() => syncNow(), 15000); });
  setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 120000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); else if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; syncNow(); } });
  window.addEventListener('online', () => syncNow());
  if (signedIn()) syncNow();
}

// ---------- the Account page ----------
function stateLine() {
  if (!signedIn()) return '';
  const v = pillView();
  return `<span class="${v.cls === 'ok' ? 'good' : v.cls === 'warn' ? 'bad' : ''}">${esc(v.text)}</span>${lastSync ? ` <span class="muted small">· last synced ${new Date(lastSync).toLocaleTimeString()}</span>` : ''}${lastError ? `<br><span class="bad small">${esc(lastError)}</span>` : ''}`;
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
        <h2 class="display sm">Sync</h2>
        <p id="sync-state">${stateLine()}</p>
        <p class="muted small">Bookmagic syncs by itself: 15 seconds after you stop typing, when you come back to the tab, and every couple of minutes. Without internet you keep writing as normal, and it catches up when you're back online.</p>
        <div class="row-actions"><button class="btn btn-gold sm" data-acc="sync">Sync now</button></div>
      </section>
      <section class="velvet card">
        <h2 class="display sm">Good to know</h2>
        <ul class="plain-list">
          <li>Only you can see your books. Each account can only ever read its own.</li>
          <li>Your AI keys are <b>not</b> synced. They stay on each computer, so add them once per device in AI settings.</li>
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
      ${state.projects.length ? `<p class="muted small">The ${state.projects.length} book${state.projects.length === 1 ? '' : 's'} already in this browser will be added to your account when you sign in.</p>` : ''}
    </div>`;
  }

  main.onclick = async e => {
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
        await signIn(email, pass);
        state.ui.accMsg = '';
        toast('Signed in. Syncing your books…');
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

function refreshPill() {
  const el = document.getElementById('sync-pill');
  if (el) el.outerHTML = syncPill();
}
