import { state, boot, $, esc, project, go, goalLine, fmt, ago, addProject, removeProject, toast, download, touch, persistSettings, featureOn } from './app.js';
import { newProject, projectWords, allScenes, uid } from './store.js';
import { sampleProject } from './sample.js';
import { renderSettings } from './settings.js';
import { modelName } from './providers.js';
import { renderWrite, leaveWrite } from './write.js';
import { renderPlan } from './plan.js';
import { renderCodex } from './codexview.js';
import { renderVoice } from './voiceview.js';
import { renderChat } from './chat.js';
import { renderStyle } from './style.js';
import { renderRelations } from './relations.js';
import { renderLayers } from './layers.js';
import { loadSeries, pullSeries, seriesOf, seriesById, booksIn, newSeries, joinSeries, leaveSeries, bookLabel, toastJoined, saveSeries } from './series.js';
import { openSplit } from './split.js';
import { ensureDrafts } from './drafts.js';
import { loadBackup, renderBackup, backupPill, backupReminder, isFullBackup, restoreFull } from './backup.js';
import { renderSetup, setupDraft, discardSetup } from './setup.js';
import { renderAccount, syncPill, handleAuthRedirect, startSync, noteDeleted, signedIn } from './sync.js';
import { hooks } from './app.js';
import { loadDrive } from './gdrive.js';
import { saveButton, saveAll } from './savebtn.js';
import { exportBook } from './export.js';
import { renderMemory } from './memory.js';
import { seedPresets, presetForBook } from './presets.js';
import { suggestedModel } from './providers.js';
import { startFolds } from './fold.js';
import { cleanBook } from './safe.js';
import { readyBar, refreshReady, startReady } from './readybar.js';
import { popupBook, mountPopup, coverOf, LOGO } from './popup.js';
import { PROPS, propsFor } from './props.js';

const TABS = [
  { id: 'write', label: 'Write' },
  { id: 'love', label: 'Relationships' },
  { id: 'layers', label: 'Layers' },
  { id: 'plan', label: 'Plan' },
  { id: 'codex', label: 'Codex' },
  { id: 'style', label: 'Style' },
  { id: 'memory', label: 'Memory' },
  { id: 'voice', label: 'Voice' },
  { id: 'chat', label: 'Chat' },
];

function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'settings') return { name: 'settings', params: {} };
  if (parts[0] === 'new') return { name: 'new', params: {} };
  if (parts[0] === 'backup') return { name: 'backup', params: {} };
  if (parts[0] === 'account') return { name: 'account', params: {} };
  if (parts[0] === 'b' && parts[1]) return { name: parts[2] || 'write', params: { book: parts[1], item: parts[3] } };
  return { name: 'library', params: {} };
}

function topbar() {
  const r = state.route;
  const p = r.params.book ? project() : null;
  const aiReady = !!suggestedModel(state.settings, 'chat');
  let mid = '';
  if (p) {
    const g = goalLine(p);
    mid = `
      <nav class="tabs">${TABS.map(t => `<a href="#/b/${p.id}/${t.id}" class="tab label ${r.name === t.id ? 'on' : ''}">${t.label}<span class="must" data-must-tab="${t.id}" title="Something the AI needs is missing here" hidden>*</span></a>`).join('')}</nav>
      <div class="goal" title="Words today against your daily goal. Book so far: ${fmt(g.total)} words.">
          <span class="label">Today</span> <b>${fmt(g.done)}</b><span class="muted"> / ${fmt(g.goal)}</span>
        </div>
        <span id="save-status" class="save label" data-state="ok">Saved</span>
        <div class="menu-wrap">
          <button class="btn-ghost label" data-act="export-menu">Export</button>
          <div class="menu" id="export-menu" hidden>
            <button data-act="export" data-fmt="docx">Word document (.docx)</button>${featureOn('epub') ? '<button data-act="export" data-fmt="epub" title="For Kindle (Send to Kindle or KDP), Apple Books and Kobo">ePub, Kindle-ready (.epub)</button>' : ''}
            <button data-act="export" data-fmt="md">Markdown (.md)</button>
            <button data-act="export" data-fmt="txt">Plain text (.txt)</button>
            <button data-act="export" data-fmt="json">Full backup (.json)</button>
            <button data-act="split" title="Mark where each new book starts, and export them to books of their own">Split into a series…</button>
          </div>
        </div>`;
  }
  return `
    <header class="topbar">
      <a href="#/" class="brand">${LOGO}<span>Bookmagic</span></a>
      ${p ? `<span class="book-title" title="${esc(p.title)}">${esc(p.title)}</span><span class="draft-tag" title="${seriesOf(p) ? esc(seriesOf(p).name + ', ' + bookLabel(p).toLowerCase()) : ''}">${seriesOf(p) ? `${bookLabel(p)} · ` : ''}${esc(p.draftName || 'Draft 1')}</span>` : ''}
      ${mid}
      <div class="bar-end">
        ${aiReady ? '' : '<a href="#/settings" class="ai-pill label">Connect AI</a>'}
        ${saveButton()}
        <div class="menu-wrap">
          <button class="btn-ghost label more-btn" data-act="more-menu" aria-expanded="false" aria-controls="more-menu">Menu</button>
          <div class="menu" id="more-menu" hidden>
            ${syncPill()}${backupPill()}
            <a href="#/settings">AI settings</a>
            <button class="theme-btn" data-act="theme">${themeLabel(document.documentElement.dataset.theme)}</button>
          </div>
        </div>
      </div>
    </header>`;
}

// Each cover carries one paper piece from its own story, the same ones that spring out of the pop-up book.
function coverArt(b) {
  const plan = [b.title, ...allScenes(b).map(x => x.scene.summary)].join('\n');
  return `<svg class="cover-art" viewBox="0 0 100 100" aria-hidden="true">${PROPS[propsFor(b, plan, '', 1)[0]][2]}</svg>`;
}

function bookCard(b) {
  const ser = seriesOf(b);
  const home = projectWords(b) ? 'write' : 'plan'; // nothing written yet: open on the planning
  return `
        <article class="book">
          <a href="#/b/${b.id}/${home}" class="book-link" style="--cover:${coverOf(b)}; --tall:${222 + b.title.length * 7 % 34}px">
            <span class="book-face"><h2 class="display">${esc(b.title)}</h2>${coverArt(b)}
            <span class="small book-by">${esc(b.author || '')}</span></span>
          </a>
          <div class="book-about small">
            <span>${ser ? `${bookLabel(b)}, ` : ''}${fmt(projectWords(b))} words, ${allScenes(b).length} scenes</span>
            <span class="muted">${esc(b.draftName || 'Draft 1')}${b.drafts?.length ? `, ${b.drafts.length} earlier` : ''}. Edited ${ago(b.updated)}</span>
            <div class="book-tools">
              <a class="link-btn" href="#/b/${b.id}/${home}">Open</a>
              <button class="link-btn" data-act="pop-open" data-id="${b.id}">Pop it up</button>
              <details><summary class="link-btn">More</summary>
                <label>Series <select class="field xs" data-act="book-series" data-id="${b.id}">
                  <option value="">${ser ? 'Take out of series' : 'None'}</option>
                  ${(state.series || []).map(s => `<option value="${s.id}" ${s.id === b.seriesId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
                </select></label>
                ${ser && !b.fullManuscript ? `<label>Book number <input class="field xs book-no" type="number" min="1" data-act="book-no" data-id="${b.id}" value="${b.bookNo || 1}"></label>` : ''}
                <button class="link-btn danger" data-act="delete-book" data-id="${b.id}">Delete this book</button>
              </details>
            </div>
          </div>
        </article>`;
}

function renderLibrary(main) {
  setupDraft().then(d => {
    const box = $('#setup-resume');
    if (!box || !d) return;
    box.innerHTML = `<div class="velvet card setup-resume"><div><span class="label">Unfinished new book</span><p>${esc(d.title || 'Untitled')}: you got to step ${(d.step || 0) + 1} of 8. Everything you typed is saved.</p></div>
      <button class="btn btn-gold" data-act="resume-setup">Continue setting up</button><button class="btn-ghost label" data-act="discard-setup">Discard</button></div>`;
  }).catch(() => {});
  const books = [...state.projects].sort((a, b) => b.updated - a.updated);
  const loose = books.filter(b => !seriesOf(b));
  const popped = books.find(b => b.id === state.ui.popBook) || books[0] || null;
  main.innerHTML = `
    <div class="pb-band"><div class="wrap-wide">
      <div class="lib-head">
        <h1 class="display">Your books</h1>
        ${books.length ? '' : '<p>Tell Bookmagic who is in your story and what happens, and it helps you turn the plan into chapters.</p>'}
      </div>
      ${popupBook(popped)}
    </div></div>
    <div class="library wrap-wide">
      ${backupReminder()}
      <div id="setup-resume"></div>
      ${(state.series || []).map(s => {
        const bs = booksIn(s), count = bs.filter(b => !b.fullManuscript).length;
        return `
        <section class="series-block">
          <div class="series-head">
            <input class="display series-name" data-series-name="${s.id}" value="${esc(s.name)}" title="Rename the series">
            <span class="muted small">${count} book${count === 1 ? '' : 's'} · ${s.codex.length} shared Codex entries · ${s.facts.length} story facts${s.style ? ' · shared style guide' : ''}</span>
            <span class="grow"></span>
            <button class="btn btn-gold sm" data-act="series-book" data-id="${s.id}">+ New book in this series</button>
            ${bs.length ? '' : `<button class="btn-ghost label" data-act="series-delete" data-id="${s.id}">Delete series</button>`}
          </div>
          ${bs.length ? `<div class="books">${bs.map(bookCard).join('')}</div>` : '<p class="empty">No books yet. Start one here, or press More under a book to move it in.</p>'}
        </section>`;
      }).join('')}
      ${loose.length ? `${state.series?.length ? '<h2 class="display sm lib-sub">Other books</h2>' : ''}<div class="books">${loose.map(bookCard).join('')}</div>`
      : ''}
      <section class="lib-add">
        <h2 class="display sm">${books.length ? 'Start another book' : 'Start your first book'}</h2>
        <div class="lib-actions">
          <input id="new-title" class="field" placeholder="Title of your new book" aria-label="Title of your new book" maxlength="120">
          <button class="btn btn-gold" data-act="new-book">Start a new book</button>
        </div>
        <p class="small lib-or">Or <button class="link-btn" data-act="sample-book">open the sample book</button> to see how it all works, or <label class="link-btn" tabindex="0">import a backup<input type="file" id="import-file" accept=".json,application/json" hidden></label>.</p>
        <details class="series-new small"><summary class="link-btn">Writing a series?</summary>
          <p class="muted">Books in a series share one universe: characters, places, style guide and story facts.</p>
          <div class="lib-actions"><input id="series-name" class="field" placeholder="Series name, e.g. The Last Call Boys" aria-label="Series name" maxlength="80">
          <button class="btn btn-outline" data-act="new-series">Create series</button></div>
        </details>
      </section>
      ${!suggestedModel(state.settings, 'chat') ? `<div class="hint velvet"><div><b>Connect an AI to draft, chat and run deep voice checks.</b> Bring your own key for Groq, OpenRouter, Claude, OpenAI, Gemini and more. <a href="#/settings">Open AI settings</a></div></div>` : ''}
    </div>`;
  mountPopup(main, popped, { openNow: !!state.ui.popNow });
  state.ui.popNow = false;
}

async function route() {
  const prev = state.route;
  if (prev.name === 'write') leaveWrite();
  state.route = parseRoute();
  const r = state.route;
  if (r.params.book && !project()) { go('#/'); return; }
  document.body.dataset.view = r.name;
  $('#app').innerHTML = topbar() + (r.params.book ? readyBar() : '') + '<main id="main"></main>';
  const main = $('#main');
  const p = project();
  if (p) { pullSeries(p); ensureDrafts(p); presetForBook(p); }
  try { seedPresets(); } catch (e) { console.warn(e); }
  if (p) document.title = `${p.title} · Bookmagic`;
  else document.title = 'Bookmagic';
  if (r.name === 'library') renderLibrary(main);
  else if (r.name === 'settings') renderSettings(main);
  else if (r.name === 'backup') renderBackup(main);
  else if (r.name === 'account') renderAccount(main);
  else if (r.name === 'new') renderSetup(main, state.ui.newTitle || '');
  else if (r.name === 'write') renderWrite(main, p, r.params.item);
  else if (r.name === 'plan') renderPlan(main, p);
  else if (r.name === 'codex') renderCodex(main, p, r.params.item);
  else if (r.name === 'style') renderStyle(main, p, r.params.item);
  else if (r.name === 'love') renderRelations(main, p);
  else if (r.name === 'layers') renderLayers(main, p);
  else if (r.name === 'memory') renderMemory(main, p);
  else if (r.name === 'voice') renderVoice(main, p);
  else if (r.name === 'chat') renderChat(main, p, r.params.item);
  else go('#/');
  refreshReady(p);
}

// ---- global events (library + top bar) ----
// ⓘ pop-ups anywhere in the app: tap or click to open beside the icon; tap elsewhere or Esc closes.
function closeInfo(except) { document.querySelectorAll('.info-pop:not([hidden])').forEach(p => { if (p !== except) { p.hidden = true; p.previousElementSibling?.setAttribute('aria-expanded', 'false'); } }); }
document.addEventListener('click', e => {
  const b = e.target.closest('[data-info]');
  if (b) { e.preventDefault(); e.stopPropagation(); const pop = b.nextElementSibling; closeInfo(pop); pop.hidden = !pop.hidden; b.setAttribute('aria-expanded', String(!pop.hidden));
    if (!pop.hidden) { pop.classList.remove('left'); const r = pop.getBoundingClientRect(); if (r.right > innerWidth - 8) pop.classList.add('left'); }
    return; }
  if (!e.target.closest('.info-pop')) closeInfo();
}, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeInfo(); });
document.addEventListener('click', async e => {
  const sv = e.target.closest('[data-act="save-all"]');
  if (sv) { saveAll(sv); return; }
  if (e.target.closest('[data-act="theme"]')) {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    state.settings.theme = next; persistSettings();
    return;
  }
  const el = e.target.closest('[data-act]');
  const menu = $('#export-menu'), more = $('#more-menu');
  if (menu && !el?.matches('[data-act="export-menu"]')) menu.hidden = true;
  if (more) {
    more.hidden = !(el?.dataset.act === 'more-menu' && more.hidden);
    $('[data-act="more-menu"]').setAttribute('aria-expanded', String(!more.hidden));
  }
  if (!el) return;
  const act = el.dataset.act;
  if (act === 'resume-setup') { state.ui.newTitle = ''; go('#/new'); }
  else if (act === 'discard-setup') {
    if (!confirm('Throw away this unfinished setup? Your books are not affected.')) return;
    await discardSetup(); route();
  } else if (act === 'new-book') {
    if ($('#setup-resume .setup-resume') && !confirm('You have an unfinished new book. Start a different one instead? (The unfinished one will be thrown away. Press Cancel, then "Continue setting up" to keep it.)')) return;
    if ($('#setup-resume .setup-resume')) await discardSetup();
    state.ui.newTitle = $('#new-title').value.trim();
    go('#/new');
  } else if (act === 'sample-book') {
    const p = sampleProject();
    await addProject(p);
    go(`#/b/${p.id}/write`);
  } else if (act === 'pop-open') {
    state.ui.popBook = el.dataset.id; state.ui.popNow = true;
    renderLibrary($('#main')); scrollTo({ top: 0, behavior: 'smooth' });
  } else if (act === 'delete-book') {
    const p = project(el.dataset.id);
    if (p && confirm(`Delete "${p.title}"${signedIn() ? " from this browser and your account (every device)" : " from this browser"}? This cannot be undone. Export a backup first if you might want it.`)) {
      await removeProject(p.id);
      noteDeleted(p.id);
      route();
    }
  } else if (act === 'new-series') {
    const name = $('#series-name').value.trim();
    if (!name) { toast('Give the series a name first.'); return; }
    newSeries(name); toast(`Series "${name}" created. To put a book in it, press More under the book.`); route();
  } else if (act === 'series-book') {
    state.ui.newSeries = el.dataset.id; state.ui.newTitle = ''; go('#/new');
  } else if (act === 'series-delete') {
    state.series = state.series.filter(s => s.id !== el.dataset.id); saveSeries(); route();
  } else if (act === 'export-menu') {
    menu.hidden = !menu.hidden;
  } else if (act === 'split') {
    menu.hidden = true;
    if (project()) openSplit(project());
  } else if (act === 'export') {
    menu.hidden = true;
    const p = project();
    if (p) { await touch(p, { now: true }); exportBook(p, el.dataset.fmt); }
  }
});

document.addEventListener('change', async e => {
  const t = e.target;
  if (t.dataset.act === 'book-series') {
    const p = project(t.dataset.id);
    if (!t.value) { leaveSeries(p); toast(`"${p.title}" is no longer in a series. It keeps its own copy of everything.`); }
    else { const s = seriesById(t.value); const merged = joinSeries(p, s); toastJoined(p, s, merged); }
    route(); return;
  }
  if (t.dataset.act === 'book-no') { const p = project(t.dataset.id); p.bookNo = Math.max(1, Number(t.value) || 1); touch(p); return; }
  if (e.target.id !== 'import-file' && e.target.id !== 'restore-file') return;
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = cleanBook(JSON.parse(await file.text()));
    if (isFullBackup(data)) {
      const same = data.projects.filter(p => state.projects.some(x => x.id === p.id)).length;
      if (same && !confirm(`This backup has ${data.projects.length} book${data.projects.length === 1 ? '' : 's'}. ${same} of them are already here and will be replaced by the backup's version. Continue?`)) return;
      const r = await restoreFull(data, { addProject });
      toast(`Restored from ${data.date.slice(0, 10)}: ${r.added} book${r.added === 1 ? '' : 's'} added, ${r.replaced} replaced.`);
      go('#/'); route(); return;
    }
    if (!data.acts || !data.title) throw new Error('This file is not a Bookmagic backup.');
    if (state.projects.some(p => p.id === data.id)) data.id = uid();
    data.updated = Date.now();
    await addProject(data);
    toast(`Imported "${data.title}".`);
    route();
  } catch (err) { toast('Could not import: ' + err.message, 'error'); }
});

document.addEventListener('input', e => {
  const id = e.target.dataset?.seriesName;
  if (id) { const s = seriesById(id); s.name = e.target.value; saveSeries(); }
});

document.addEventListener('keydown', e => {
  if (e.target.id === 'new-title' && e.key === 'Enter') $('[data-act="new-book"]').click();
});

window.addEventListener('hashchange', route);
// A planning AI refused, so a backup answered instead (ai.js). Say so once, plainly.
window.addEventListener('bm-ai-switched', e => {
  const name = pk => modelName(state.settings, pk);
  if (e.detail.reason === 'gone') { toast(`${name(e.detail.from)} has been switched off by its provider, so ${name(e.detail.to)} is doing this job now.`, 'info', { ms: 12000, link: { href: '#/settings', label: 'Pick a different one' } }); return; }
  if (e.detail.reason === 'toolong') { toast(`This scene and its story notes are too long for ${name(e.detail.from)}, so ${name(e.detail.to)} is writing it. Nothing was left out.`, 'info', { ms: 12000, link: { href: '#/settings', label: 'Change models' } }); return; }
  if (e.detail.reason === 'unreadable') { toast(`${name(e.detail.from)} didn't send back a usable answer, so ${name(e.detail.to)} is trying now.`); return; }
  toast(`${name(e.detail.from)} wouldn't answer that, so ${name(e.detail.to)} answered instead. To skip this, pick an 18+ friendly model for Chat & brainstorming in AI settings.`);
});
window.addEventListener('beforeunload', () => { state.projects.forEach(p => { if ($('#save-status')?.dataset.state === 'busy') touch(p, { now: true }); }); });

// When synced AI keys arrive, refresh pages that show them.
function themeLabel(t) { return t === 'dark' ? 'Light page' : 'Dark mode'; }
function applyTheme(t) {
  if (t !== 'dark' && t !== 'light') return;
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('bm-theme', t); } catch {}
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#150c10' : '#ffffff');
  const b = document.querySelector('[data-act="theme"]'); if (b) b.innerHTML = themeLabel(t);
}
hooks.afterKeys = () => {
  if (state.settings.theme && state.settings.theme !== document.documentElement.dataset.theme) applyTheme(state.settings.theme);
  if (['settings', 'library'].includes(state.route.name)) route();
};

// After a sync brings in changes from another device, refresh what is on screen.
hooks.afterPull = changedOpen => {
  const r = state.route.name;
  if (r === 'library' || r === 'account' || (changedOpen && r !== 'settings' && r !== 'new')) route();
};

startFolds($('#app'));
startReady($('#app'));
boot().then(loadSeries).then(loadBackup).then(loadDrive).then(handleAuthRedirect).then(route).then(startSync).catch(err => {
  $('#app').innerHTML = `<div class="wrap-wide"><p>Bookmagic could not open its storage in this browser: ${esc(err.message)}. Private browsing windows can block it.</p></div>`;
});

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

export { route, download };
