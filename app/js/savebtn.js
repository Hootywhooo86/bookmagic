// The big gold Save button: at the end of a writing day, put everything everywhere.
// The account already saves by itself 10 seconds after typing stops; this adds a full backup on this
// computer (the backup folder, or a downloaded file) and in Google Drive when it is connected.
import { saveSetupNow } from './setup.js';
import { state, esc, touch, project } from './app.js';
import { signedIn, syncNow, syncHealthy } from './sync.js';
import { canUseFolder, backupNow, resumeFolder, downloadBackup } from './backup.js';
import { driveOn, driveReady, driveOk, connectDrive, pushToDrive } from './gdrive.js';

export function saveButton() {
  return `<button class="save-btn" data-act="save-all" title="Save everything: your account, a backup on this computer, and Google Drive if it's connected"><span>Save</span></button>`;
}

let busy = false;
export async function saveAll(btn) {
  if (busy) return;
  busy = true;
  btn?.classList.add('saving'); if (btn) btn.querySelector('span').textContent = 'Saving…';
  const results = [];
  try {
    // Things that need this click (permission prompts, Google's popup) go first.
    const b = state.backup || {};
    let folderOk = false;
    if (canUseFolder() && b.handle && b.permission !== 'granted') folderOk = await resumeFolder().catch(() => false);
    let driveReadyNow = driveOn() && driveReady();
    if (driveOn() && !driveReadyNow) { try { await connectDrive(); driveReadyNow = true; } catch { driveReadyNow = false; } }

    // 1. Save the open book in this browser right now.
    const open = project();
    if (open && document.getElementById('save-status')?.dataset.state === 'busy') await touch(open, { now: true });

    // An unfinished new-book setup counts too.
    const setupSaved = await saveSetupNow().catch(() => false);
    if (setupSaved) results.push({ ok: true, what: 'Unfinished new book', note: signedIn() ? 'saved in this browser and your account' : 'saved in this browser and in the backup file' });

    // 2. Your account.
    if (signedIn()) { await syncNow(); results.push({ ok: syncHealthy(), what: 'Your account', note: syncHealthy() ? 'every book, draft and setting' : 'could not reach it; it will retry by itself' }); }
    else results.push({ ok: null, what: 'Your account', note: 'sign in to save here too', link: '#/account' });

    // 3. This computer.
    if (b.handle && (b.permission === 'granted' || folderOk)) {
      const ok = await backupNow({ quiet: true });
      results.push({ ok, what: 'This computer', note: ok ? `backup file in your ${esc(b.folderName || 'backup')} folder` : 'could not write to the backup folder' });
    } else {
      downloadBackup();
      results.push({ ok: true, what: 'This computer', note: 'backup file downloaded (check your Downloads folder)' });
    }

    // 4. Google Drive.
    if (driveOn()) {
      if (driveReadyNow) { await pushToDrive({ all: true }); results.push({ ok: driveOk(), what: 'Google Drive', note: driveOk() ? 'every book in your Bookmagic folder' : 'Google said no; open Backups to reconnect' }); }
      else results.push({ ok: false, what: 'Google Drive', note: 'needs reconnecting on the Backups page', link: '#/backup' });
    } else results.push({ ok: null, what: 'Google Drive', note: 'not connected yet', link: '#/account' });
  } finally {
    busy = false;
    btn?.classList.remove('saving'); if (btn) btn.querySelector('span').textContent = 'Save';
  }
  showDone(results);
}

function showDone(results) {
  document.getElementById('save-done')?.remove();
  const allOk = results.filter(r => r.ok !== null).every(r => r.ok);
  const box = document.createElement('div');
  box.id = 'save-done';
  box.className = 'save-done velvet' + (allOk ? ' ok' : '');
  box.setAttribute('role', 'status');
  box.innerHTML = `
    <div class="save-done-head"><b>${allOk ? '✦ All saved' : 'Saved, with a note'}</b><button class="btn-ghost label" data-close>Close</button></div>
    <ul>${results.map(r => `<li class="${r.ok === true ? 'good' : r.ok === false ? 'bad' : 'muted'}"><span>${r.ok === true ? '✓' : r.ok === false ? '!' : '–'}</span><div><b>${r.what}</b> <span class="small">${r.note}${r.link ? ` · <a href="${r.link}">set up</a>` : ''}</span></div></li>`).join('')}</ul>
    <p class="muted small">${new Date().toLocaleString()}</p>`;
  box.addEventListener('click', e => { if (e.target.closest('[data-close]') || e.target.closest('a')) box.remove(); });
  document.body.append(box);
  setTimeout(() => box.classList.add('out'), 9000);
  setTimeout(() => box.remove(), 9600);
}
