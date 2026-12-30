// Codex: characters, places, objects, lore and factions, with where each one appears.
import { state, $, esc, touch, go, toast, fmt } from './app.js';
import { interviewBox, ivClick, ivFiles } from './interview.js';
import { CODEX_TYPES, newCodexEntry, allScenes, htmlToText, countWords } from './store.js';
import { countMentions } from './codex.js';
import { howBox } from './help.js';
import { mountDevelop, askCoach } from './develop.js';
import { rolesFor, ROLES, roleLabel } from './roles.js';
import { extrasBox, extrasClick, refsBox, refClick, refChange } from './coach.js';
import { povStyle } from './pov.js';
import { fold } from './fold.js';
import { star } from './must.js';
import { fitButton, handleFitClick } from './woven.js';


export function renderCodex(main, p, entryId) {
  const q = (state.ui.codexFilter || '').toLowerCase();
  const entry = p.codex.find(e => e.id === entryId) || null;
  const list = p.codex.filter(e => !q || (e.name + ' ' + e.aliases.join(' ')).toLowerCase().includes(q));
  main.innerHTML = `
  <div class="codex">
    <aside class="cx-list">
      <input class="field" id="cx-search" placeholder="Search the Codex" value="${esc(state.ui.codexFilter || '')}">
      <div class="cx-add">${CODEX_TYPES.map(t => `<button class="chip-btn" data-new="${t.id}">+ ${t.label}</button>`).join('')}</div>
      ${CODEX_TYPES.map(t => {
        let items = list.filter(e => e.type === t.id);
        if (!items.length) return '';
        const item = e => `
          <a class="cx-item t-${e.type} ${entry === e ? 'on' : ''}" href="#/b/${p.id}/codex/${e.id}">
            <span>${esc(e.name)}</span>${star(`about:${e.id}`, `voice:${e.id}`)}${e.type === 'character' && e.role && e.role !== 'bg' ? `<span class="chip role-chip">${esc(roleLabel(e.role, povStyle(p)))}</span>` : ''}${e.type === 'character' && e.voiceSample ? '<span class="small muted" title="Has a voice sample">voice</span>' : ''}
          </a>`;
        if (t.id !== 'character') return `<div class="cx-group" ${group(t.id)}><div class="label small muted">${t.plural}</div>${items.map(item).join('')}</div>`;
        const order = id => { const i = ROLES.findIndex(r => r.id === id); return i < 0 ? 4.5 : i; };
        items = [...items].sort((a, b) => order(a.role) - order(b.role));
        const bg = items.filter(e => e.role === 'bg'), rest = items.filter(e => e.role !== 'bg');
        return `${rest.length ? `<div class="cx-group" ${group('character')}><div class="label small muted">${t.plural}</div>${rest.map(item).join('')}</div>` : ''}${bg.length ? `<div class="cx-group" ${group('bg')}><div class="label small muted">Background characters</div>${bg.map(item).join('')}</div>` : ''}`;
      }).join('')}
      ${p.codex.length ? '' : '<p class="muted small">Your Codex is empty. Add the people, places and things in your story, and Bookmagic will spot them as you write.</p>'}
    </aside>
    <section class="cx-main">${entry ? `<div class="cx-split">${entryEditor(p, entry)}<aside class="dev velvet" id="dev"></aside></div>` : overview(p)}</section>
  </div>`;
  if (entry) mountDevelop($('#dev'), p, entry, (fields = []) => {
    for (const f of fields) {
      const d = $(`[data-f="${f}"]`);
      if (d) { d.value = entry[f] || ''; d.classList.add('flash'); setTimeout(() => d.classList.remove('flash'), 900); }
    }
    const c = $('#vs-count'); if (c) c.textContent = `${countWords(entry.voiceSample)} words`;
  });

  main.oninput = e => {
    const t = e.target;
    if (t.closest('#dev')) return;
    if (t.id === 'cx-search') {
      state.ui.codexFilter = t.value;
      const pos = t.selectionStart;
      renderCodex(main, p, entryId);
      const s = $('#cx-search'); s.focus(); s.setSelectionRange(pos, pos);
      return;
    }
    if (!entry || !t.dataset.f) return;
    const f = t.dataset.f;
    if (f === 'aliases') entry.aliases = t.value.split(',').map(x => x.trim()).filter(Boolean);
    else if (f === 'track') entry.track = t.checked;
    else if (f === 'shared') entry.shared = t.checked;
    else entry[f] = t.value;
    touch(p);
    if (f === 'name') { const it = $(`.cx-item.on span`); if (it) it.textContent = t.value; }
    if (f === 'voiceSample') { const c = $('#vs-count'); if (c) c.textContent = `${countWords(t.value)} words`; }
  };
  main.onchange = e => {
    if (e.target.id === 'iv-files' && entry) return ivFiles(e.target, p, entry, () => renderCodex(main, p, entry.id));
    if (entry && e.target.matches('#ref-file, [data-ref-file], [data-trait]')) return refChange(e.target, p, entry);
    if (entry && e.target.dataset.f === 'type') { entry.type = e.target.value; touch(p); renderCodex(main, p, entry.id); }
    if (entry && ['name', 'aliases'].includes(e.target.dataset.f)) renderCodex(main, p, entry.id);
  };
  main.onclick = e => {
    if (handleFitClick(e, p)) return;
    if (e.target.id === 'ref-file') return; // the file picker, opened by its button
    const rf = e.target.closest('[data-ref]');
    if (rf && entry) { e.preventDefault(); return refClick(rf, p, entry, askCoach); }
    const iv = e.target.closest('[data-iv]');
    if (iv && entry) { e.preventDefault(); return ivClick(iv, p, entry, () => renderCodex(main, p, entry.id)); }
    const sr = e.target.closest('[data-set-role]');
    if (sr && entry) {
      const pv = povStyle(p);
      if (sr.dataset.setRole === 'pov' && pv === 'single') p.codex.forEach(x => { if (x !== entry && x.role === 'pov') x.role = 'main'; });
      entry.role = sr.dataset.setRole; delete entry.wasRole;
      if (['bg', 'second'].includes(entry.role) && p.seriesId) entry.shared = true;
      touch(p); return renderCodex(main, p, entry.id);
    }
    const rd = e.target.closest('[data-redeem]');
    if (rd && entry) { entry.redemption = rd.dataset.redeem; touch(p); return renderCodex(main, p, entry.id); }
    const ex = e.target.closest('[data-extras]');
    if (ex) { e.preventDefault(); return extrasClick(ex, p, () => renderCodex(main, p, entryId)); }
    const n = e.target.closest('[data-new]');
    if (n) {
      const t = CODEX_TYPES.find(t => t.id === n.dataset.new);
      const ent = newCodexEntry(t.id, `New ${t.label.toLowerCase()}`);
      if (p.seriesId) ent.shared = true;
      p.codex.push(ent); touch(p);
      go(`#/b/${p.id}/codex/${ent.id}`);
      setTimeout(() => { const i = $('[data-f="name"]'); i?.focus(); i?.select(); }, 30);
      return;
    }
    if (e.target.closest('[data-del-entry]') && entry) {
      if (!confirm(`Delete "${entry.name}" from the Codex?`)) return;
      p.codex = p.codex.filter(x => x !== entry);
      p.acts.forEach(a => a.chapters.forEach(c => c.scenes.forEach(s => { if (s.pov === entry.id) s.pov = ''; })));
      p.corrections = p.corrections.filter(c => c.characterId !== entry.id);
      touch(p, { now: true });
      toast(`Deleted ${entry.name}.`);
      go(`#/b/${p.id}/codex`);
    }
  };
}

// A search shows every match, also in a list that was closed.
const group = id => (state.ui.codexFilter ? '' : fold(`codex-list-${id}`));

function appearances(p, entry) {
  return allScenes(p).map(x => ({ ...x, n: countMentions(entry, htmlToText(x.scene.html) + ' ' + x.scene.summary), isPov: x.scene.pov === entry.id }))
    .filter(x => x.n || x.isPov);
}

function overview(p) {
  const chars = p.codex.filter(e => e.type === 'character');
  return `
    <h1 class="display">Codex</h1>
    ${howBox('codex', 'What is the Codex?', [
      'The Codex is your story bible: one page for each <b>character</b>, <b>place</b>, <b>object</b>, piece of <b>lore</b> (history, magic, rules of your world) or <b>faction</b> (a group, family or gang).',
      '<b>To add one</b>, press a <b>+</b> button on the left, like <b>+ Character</b>. Type a name and a few notes. It saves as you type.',
      '<b>Bookmagic spots their names in your writing</b> and underlines them. Click an underlined name in the editor to see its notes.',
      '<b>The AI reads these notes</b> whenever that character or place is in a scene, so it gets details right.',
      'Only have rough ideas? Open any place or thing and use <b>Develop with AI</b> on the right to talk it through: the look, the aesthetic, the vibe. Save the answers you like into the notes.',
      'For characters who tell the story, add a <b>voice sample</b>: a few lines that sound like them. The Voice check uses it.',
      'Each character has a <b>part in the story</b>: Main / POV, Secondary main (gets their own book later), Villain (with or without a redemption arc), Side, or Background (teammates, classmates). The AI treats each one differently.',
      'Have a favorite character from a book you love? On your character\'s page, under <b>Based on a favorite character</b>, upload that book. The AI studies them, and you choose what your character gets and what to leave out.',
      'The <b>Character coach</b> on the right of that page is a back-and-forth chat for their voice, mannerisms and reactions. When it feels right, one button puts what you decided on the page.',
    ], { always: true })}
    ${CODEX_TYPES.map(t => castList(p, t)).join('')}
    ${chars.length ? extrasBox(p) : ''}`;
}

// Everyone and everything of one kind, like the cast list at the front of a play.
function castList(p, t) {
  const all = p.codex.filter(e => e.type === t.id && e.role !== 'bg'); // background characters have their own section
  if (!all.length) return '';
  return `<section class="fold-group" ${fold(`codex-cast-${t.id}`)}><h2 class="display sm">${t.plural}</h2><div class="cast">${all.map(e => {
    const n = appearances(p, e).length;
    const says = (e.description || '').trim().replace(/\s+/g, ' ');
    return `
      <a class="cast-row" href="#/b/${p.id}/codex/${e.id}">
        <span class="cast-name">${esc(e.name)}</span>
        <span class="cast-says">${says ? esc(says) : '<span class="muted">Nothing written yet</span>'}</span>
        <span class="small muted">${n ? `${n} scene${n === 1 ? '' : 's'}` : 'Not in a scene yet'}${t.id === 'character' ? `<br>${e.voiceSample ? `${countWords(e.voiceSample)}-word voice sample` : 'No voice sample yet'}` : ''}</span>
      </a>`;
  }).join('')}</div></section>`;
}

function rolePicker(p, e) {
  const roles = rolesFor(povStyle(p));
  if (e.role && !roles.some(r => r.id === e.role) && ROLES.some(r => r.id === e.role)) roles.splice(1, 0, ROLES.find(r => r.id === e.role));
  const cur = ROLES.find(r => r.id === e.role);
  return `
      <label class="lbl">Their part in the story</label>
      <div class="chips-row roles-row">${roles.map(r => `<button class="chip-btn ${e.role === r.id ? 'on' : ''}" data-set-role="${r.id}" title="${esc(r.help)}">${esc(r.label)}</button>`).join('')}</div>
      <p class="muted small">${cur ? esc(cur.help) : 'Pick one. The AI treats each kind of character differently: secondary mains get more page time, villains a real motive, background characters stay brief.'}</p>
      ${e.role === 'villain' ? `
      <label class="lbl">Redemption arc?</label>
      <div class="seg sm">${[['yes', 'Yes'], ['no', 'No, stays a villain'], ['', 'Not sure yet']].map(([v, l]) => `<button class="${(e.redemption || '') === v ? 'on' : ''}" data-redeem="${v}">${l}</button>`).join('')}</div>` : ''}`;
}

function entryEditor(p, e) {
  const apps = appearances(p, e);
  const isChar = e.type === 'character';
  return `
    <div class="cx-editor">
      <div class="row-between">
        <select class="field xs" data-f="type">${CODEX_TYPES.map(t => `<option value="${t.id}" ${t.id === e.type ? 'selected' : ''}>${t.label}</option>`).join('')}</select>
        <button class="btn-ghost label danger" data-del-entry>Delete</button>
      </div>
      <input class="display title-input" data-f="name" value="${esc(e.name)}" aria-label="Name" title="Click to rename">
      <span class="edit-cue">✎ Everything on this page can be edited. Changes save as you type.</span>
      <label class="lbl">Other names <span class="muted">(comma separated: nicknames, surnames, titles)</span></label>
      <input class="field" data-f="aliases" value="${esc(e.aliases.join(', '))}" placeholder="e.g. Mara, the pilot">
      ${isChar ? rolePicker(p, e) : ''}
      <label class="check small"><input type="checkbox" data-f="track" ${e.track !== false ? 'checked' : ''}> Spot this name in my manuscript</label>
      ${p.seriesId ? `<label class="check small"><input type="checkbox" data-f="shared" ${e.shared ? 'checked' : ''}> Share with every book in the series <span class="muted">(changes here show up in the other books)</span></label>` : ''}
      <label class="lbl"><span>Notes ${star(`about:${e.id}`)}</span></label>
      <textarea class="field" rows="6" data-f="description" placeholder="Who or what is this? Appearance, history, secrets. The AI reads this when ${esc(e.name)} is in a scene.">${esc(e.description)}</textarea>
      ${fitButton(p, `codex:${e.id}`)}
      ${isChar ? `
      ${refsBox(p, e)}
      <div class="velvet card voice-box" ${fold('entry-voice')}>
        <div class="eyebrow label">Voice and mannerisms</div>
        <label class="lbl"><span>Voice sample ${star(`voice:${e.id}`)}</span> <span class="muted" id="vs-count">${countWords(e.voiceSample)} words</span></label>
        <textarea class="field" rows="8" data-f="voiceSample" placeholder="Paste a paragraph or two that sounds exactly like ${esc(e.name)}. 100 to 400 words works best.">${esc(e.voiceSample)}</textarea>
        <label class="lbl"><span>Voice notes ${star(`voice:${e.id}`)} <span class="muted">(this or a voice sample is enough)</span></span></label>
        <textarea class="field" rows="3" data-f="voiceNotes" placeholder="e.g. Short sentences. Never swears. Thinks in sailing terms.">${esc(e.voiceNotes)}</textarea>
        <label class="lbl">Mannerisms, actions and reactions</label>
        <textarea class="field" rows="3" data-f="manner" placeholder="e.g. Rolls a coin over their knuckles when bored. Goes very quiet when angry. Fixes things instead of saying sorry.">${esc(e.manner || '')}</textarea>
        <a class="link-btn" href="#/b/${p.id}/voice">Check ${esc(e.name)}'s scenes on the Voice page</a>
      </div>` : ''}
      ${interviewBox(p, e)}
      <section class="fold-group" ${fold('entry-appears')}><h2 class="display sm">Appears in</h2>
      ${apps.length ? `<div class="apps">${apps.map(x => `
        <a class="app-row" href="#/b/${p.id}/write/${x.scene.id}">
          <span>${esc(x.chapter.title)} · ${esc(x.scene.title)}</span>
          <span class="muted small">${x.isPov ? '<span class="chip gold">POV</span> ' : ''}${x.n}×</span>
        </a>`).join('')}</div>` : '<p class="muted">Not named in any scene yet.</p>'}</section>
    </div>`;
}
