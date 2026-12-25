// Import from Novelcrafter: the manuscript (Markdown or Word export) and the Codex (zip export).
// Novelcrafter's exports aren't documented in detail, so this reads them tolerantly:
// headings become acts / chapters / scene titles, "* * *" lines split scenes, and Codex files are
// sorted into Characters, Locations, Objects, Factions and Lore by their folder names.
import { state, esc, toast, addProject, touch, go } from './app.js';
import { uid, newScene, newCodexEntry, newProject, htmlToText, countWords } from './store.js';
import { loadZip } from './extract.js';
import { fold } from './fold.js';

// ---------- reading the files ----------
const TEXT_EXT = /\.(md|markdown|txt|json)$/i;
const naturalSort = (a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' });

async function readFiles(fileList) {
  const out = [];
  for (const f of fileList) {
    if (/\.zip$/i.test(f.name)) {
      const JSZip = await loadZip();
      const zip = await JSZip.loadAsync(await f.arrayBuffer());
      for (const e of Object.values(zip.files)) {
        if (e.dir || /(^|\/)(__MACOSX\/|\._|\.DS_Store)/.test(e.name)) continue;
        if (TEXT_EXT.test(e.name)) out.push({ path: e.name, text: await e.async('string') });
        else if (/\.docx$/i.test(e.name)) out.push({ path: e.name, docx: await e.async('arraybuffer') });
      }
    } else if (/\.docx$/i.test(f.name)) out.push({ path: f.name, docx: await f.arrayBuffer() });
    else if (TEXT_EXT.test(f.name)) out.push({ path: f.name, text: await f.text() });
    else throw new Error(`"${f.name}" isn't a Novelcrafter export. Choose the .zip, .md or .docx files Novelcrafter gave you.`);
  }
  return out.sort(naturalSort);
}

// ---------- small helpers ----------
const escHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const SEP = /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,}|#|⁂|~{3,}|•\s*•\s*•)\s*$/;
const ACTISH = /^\s*(act|part|book|volume)\b/i;

function mdInline(s) {
  return escHtml(s)
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, (m, a, b) => `<b>${a ?? b}</b>`)
    .replace(/(^|[^\w*])\*(?!\s)(.+?)\*(?!\w)/g, '$1<i>$2</i>')
    .replace(/(^|[^\w])_(?!\s)(.+?)_(?!\w)/g, '$1<i>$2</i>')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
}
const mdPlain = s => s.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/^#{1,6}\s+/gm, '').replace(/\*\*(.+?)\*\*|__(.+?)__/g, (m, a, b) => a ?? b).replace(/(^|\W)[*_](\S.*?)[*_](?!\w)/g, '$1$2').trim();

export function frontmatter(text) {
  const m = text.replace(/^﻿/, '').match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/);
  if (!m) return { data: {}, body: text.replace(/^﻿/, '') };
  const data = {};
  let last = null;
  for (const line of m[1].split(/\r?\n/)) {
    const item = line.match(/^\s*-\s+(.*)$/);
    if (item && last) { if (!Array.isArray(data[last])) data[last] = data[last] ? [data[last]] : []; data[last].push(unq(item[1])); continue; }
    const kv = line.match(/^([^:#][^:]*):\s*(.*)$/);
    if (!kv) continue;
    last = kv[1].trim();
    const v = kv[2].trim();
    data[last] = /^\[.*\]$/.test(v) ? v.slice(1, -1).split(',').map(unq).filter(Boolean) : unq(v);
  }
  return { data, body: text.replace(/^﻿/, '').slice(m[0].length) };
}
const unq = s => String(s).trim().replace(/^(['"])(.*)\1$/, '$2');

// ---------- manuscript: files to a list of blocks ----------
function mdBlocks(text) {
  const blocks = [];
  for (const raw of frontmatter(text).body.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) { blocks.push({ h: h[1].length, text: mdPlain(h[2]) }); continue; }
    if (SEP.test(line)) { blocks.push({ sep: true }); continue; }
    if (/^\s*>/.test(line)) { blocks.push({ p: mdInline(line.replace(/^\s*>\s?/, '')) }); continue; }
    blocks.push({ p: mdInline(line.trim()) });
  }
  return blocks;
}

async function docxBlocks(buf) {
  const JSZip = await loadZip();
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) throw new Error('This Word file has no text inside.');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const blocks = [];
  for (const p of doc.getElementsByTagName('w:p')) {
    const style = p.getElementsByTagName('w:pStyle')[0]?.getAttribute('w:val') || '';
    const outline = p.getElementsByTagName('w:outlineLvl')[0]?.getAttribute('w:val');
    let html = '', text = '';
    for (const r of p.getElementsByTagName('w:r')) {
      const pr = r.getElementsByTagName('w:rPr')[0];
      const on = tag => { const el = pr?.getElementsByTagName(tag)[0]; return !!el && !/^(0|false|none)$/.test(el.getAttribute('w:val') || ''); };
      let t = '';
      for (const c of r.childNodes) {
        if (c.nodeName === 'w:t') t += c.textContent;
        else if (c.nodeName === 'w:tab') t += ' ';
        else if (c.nodeName === 'w:br' && c.getAttribute('w:type') !== 'page') t += '\n';
      }
      if (!t) continue;
      text += t;
      let h = escHtml(t).replace(/\n/g, '<br>');
      if (on('w:b')) h = `<b>${h}</b>`;
      if (on('w:i')) h = `<i>${h}</i>`;
      if (on('w:u')) h = `<u>${h}</u>`;
      html += h;
    }
    if (!text.trim()) continue;
    const lvl = /^title$/i.test(style) ? 0 : (style.match(/heading\s*(\d)|berschrift\s*(\d)|^(\d)$/i) || []).slice(1).find(Boolean) ?? (outline != null && Number(outline) < 6 ? Number(outline) + 1 : null);
    if (lvl != null && lvl !== '' && text.trim().length < 200) blocks.push({ h: Number(lvl), text: text.trim() });
    else if (SEP.test(text)) blocks.push({ sep: true });
    else blocks.push({ p: html.replace(/<\/b><b>|<\/i><i>|<\/u><u>/g, '') });
  }
  return blocks;
}

// ---------- manuscript: blocks to acts / chapters / scenes ----------
export function buildTree(blocks) {
  let title = '';
  blocks = blocks.slice();
  // A "Title" style paragraph, or a single top heading above everything, is the book's title.
  const t0 = blocks.findIndex(b => b.h === 0);
  if (t0 >= 0) { title = blocks[t0].text; blocks.splice(t0, 1); }
  blocks = blocks.filter(b => b.h !== 0);
  let levels = [...new Set(blocks.filter(b => b.h).map(b => b.h))].sort((a, b) => a - b);
  const firstH = blocks.findIndex(b => b.h);
  if (levels.length > 1 && blocks.filter(b => b.h === levels[0]).length === 1 && blocks[firstH]?.h === levels[0]) {
    title ||= blocks[firstH].text; blocks.splice(firstH, 1); levels.shift();
  }
  let actL = null, chL = null, scL = null;
  const tops = l => blocks.filter(b => b.h === l);
  if (levels.length >= 3) [actL, chL, scL] = levels;
  else if (levels.length === 2) { if (tops(levels[0]).every(b => ACTISH.test(b.text))) [actL, chL] = levels; else [chL, scL] = levels; }
  else if (levels.length === 1) chL = levels[0];

  const acts = [];
  let act = null, ch = null, sc = null;
  const ensureAct = () => act || (acts.push(act = { id: uid(), title: acts.length ? `Act ${acts.length + 1}` : 'Act I', chapters: [] }), act);
  const ensureCh = () => ch || (ensureAct().chapters.push(ch = { id: uid(), title: `Chapter ${act.chapters.length + 1}`, scenes: [] }), ch);
  const ensureSc = () => sc || (ensureCh().scenes.push(sc = newScene(`Scene ${ch.scenes.length + 1}`)), sc);
  for (const b of blocks) {
    if (b.h && b.h === actL) { acts.push(act = { id: uid(), title: b.text, chapters: [] }); ch = null; sc = null; }
    else if (b.h && b.h === chL) { ensureAct().chapters.push(ch = { id: uid(), title: b.text, scenes: [] }); sc = null; }
    else if (b.h && b.h === scL) { ensureCh().scenes.push(sc = newScene(b.text)); }
    else if (b.h) ensureSc().html += `<p><b>${escHtml(b.text)}</b></p>`;
    else if (b.sep) { if (sc && sc.html) sc = null; }
    else ensureSc().html += `<p>${b.p}</p>`;
  }
  let scenes = 0, words = 0;
  for (const a of acts) {
    for (const c of a.chapters) {
      c.scenes = c.scenes.filter((s, i) => s.html || i === 0 && c.scenes.every(x => !x.html));
      if (!c.scenes.length) c.scenes.push(newScene('Scene 1'));
      for (const s of c.scenes) { s.words = countWords(htmlToText(s.html)); if (s.words) s.status = 'Draft'; words += s.words; scenes++; }
    }
  }
  const kept = acts.filter(a => a.chapters.length);
  return { title, acts: kept, chapters: kept.reduce((n, a) => n + a.chapters.length, 0), scenes, words };
}

// ---------- Codex ----------
const TYPE_WORDS = [
  ['character', /^(characters?|people|persons?|cast|figuren)$/],
  ['location', /^(locations?|places?|settings?|orte)$/],
  ['object', /^(objects?|items?|artifacts?|artefacts?)$/],
  ['faction', /^(factions?|organi[sz]ations?|groups?)$/],
  ['lore', /^(lore|subplots?|other|world|worldbuilding|concepts?|events?|themes?|misc)$/],
];
const typeOf = s => { const v = String(s || '').toLowerCase().trim(); return TYPE_WORDS.find(([, re]) => re.test(v))?.[0] || null; };
const SKIP_DIRS = /^(snippets?|chats?|prompts?|images?|thumbnails?|media)$/i;
const ENTRY_FILE = /^(entry|notes|metadata|description|index)\.(md|markdown|txt|json)$/i;
const NAME_KEYS = new Set(['name', 'title', 'type', 'aliases', 'alias', 'id', 'color', 'colour', 'thumbnail', 'image', 'always', 'never', 'global', 'alwaysincludeincontext', 'dontshowinprogressions', 'nameonly']);

function codexParts(files) {
  const entries = new Map(), manuscript = [];
  for (const f of files) {
    const segs = f.path.split('/').filter(Boolean);
    const file = segs[segs.length - 1];
    const dirs = segs.slice(0, -1);
    if (dirs.some(d => SKIP_DIRS.test(d))) continue;
    const ti = dirs.findIndex(d => typeOf(d));
    const inCodex = ti >= 0 || dirs.some(d => /^codex$/i.test(d)) || ENTRY_FILE.test(file);
    if (!inCodex) { if (f.docx || /\.(md|markdown|txt)$/i.test(file)) manuscript.push(f); continue; }
    const key = ENTRY_FILE.test(file) ? dirs.join('/') : segs.join('/').replace(/\.[^.]+$/, '');
    const e = entries.get(key) || { key, type: ti >= 0 ? typeOf(dirs[ti]) : null, folderName: key.split('/').pop() };
    entries.set(key, e);
    if (!f.text) continue;
    if (/^notes\./i.test(file)) e.notes = mdPlain(frontmatter(f.text).body);
    else if (/\.json$/i.test(file)) { try { e.meta = JSON.parse(f.text); } catch {} }
    else { const fm = frontmatter(f.text); e.data = { ...(e.data || {}), ...fm.data }; e.body = mdPlain(fm.body); }
  }
  const out = [];
  for (const e of entries.values()) {
    const d = e.data || {}, m = e.meta && typeof e.meta === 'object' ? e.meta : {};
    let name = String(d.name || d.title || m.name || m.title || e.folderName || '').trim();
    if (!name || (!e.body && !e.notes && !m.description && !Object.keys(d).length)) continue;
    let body = e.body || '';
    const h1 = body.match(/^(.+)\n/);
    if (h1 && h1[1].trim().toLowerCase() === name.toLowerCase()) body = body.slice(h1[0].length).trim();
    const type = typeOf(d.type) || typeOf(m.type) || e.type || 'lore';
    const aliasList = [d.aliases, d.alias, m.aliases].flat().filter(Boolean).flatMap(a => String(a).split(',')).map(a => a.trim()).filter(a => a && a.toLowerCase() !== name.toLowerCase());
    const fields = Object.entries(d).filter(([k, v]) => !NAME_KEYS.has(k.toLowerCase()) && v !== '' && v != null)
      .map(([k, v]) => `${k[0].toUpperCase() + k.slice(1)}: ${Array.isArray(v) ? v.join(', ') : v}`);
    const desc = [fields.join('\n'), body || (typeof m.description === 'string' ? m.description : ''), e.notes ? `Notes:\n${e.notes}` : ''].filter(Boolean).join('\n\n');
    const entry = newCodexEntry(type, name);
    entry.aliases = [...new Set(aliasList)];
    entry.description = desc;
    out.push(entry);
  }
  return { entries: out.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)), manuscript };
}

export async function parseNovelcrafter(fileList) {
  const files = await readFiles(fileList);
  const { entries, manuscript } = codexParts(files);
  const blocks = [];
  for (const f of manuscript) blocks.push(...(f.docx ? await docxBlocks(f.docx) : mdBlocks(f.text)));
  const tree = blocks.length ? buildTree(blocks) : { title: '', acts: [], chapters: 0, scenes: 0, words: 0 };
  const guess = (manuscript[0] || files[0])?.path.split('/').pop().replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
  return { ...tree, title: tree.title || guess || 'Imported book', codex: entries };
}

// ---------- the Account page card ----------
let parsed = null;

export function importCard() {
  return `
    <section class="velvet card" id="nc-card" ${fold('nc-import')}>
      <h2 class="display sm">Import from Novelcrafter</h2>
      <p>Bring a book over from Novelcrafter: its acts, chapters and scenes, and your whole Codex (characters, places, objects and lore).</p>
      <details class="nc-how"><summary class="label">How to export from Novelcrafter</summary>
        <ol class="plain-list numbered">
          <li><b>The book:</b> in Novelcrafter, open your novel and click <b>Export</b> at the bottom of the left sidebar. Tick everything, choose <b>prose</b> (not summaries), keep <b>act titles</b> and <b>scene titles</b> switched on, then save it as <b>Markdown</b> or <b>Word (.docx)</b>. If it offers to include the Codex, tick that too.</li>
          <li><b>The Codex:</b> open the Codex, click the <b>cog icon</b> in the side panel and export the <b>entire codex</b>. You get a .zip file. Don't unzip it.</li>
          <li>Come back here and choose both files at once (hold Ctrl, or Cmd on a Mac, to pick more than one).</li>
        </ol>
      </details>
      <label class="lbl" for="nc-files">Your Novelcrafter files</label>
      <input class="field" id="nc-files" type="file" multiple accept=".zip,.md,.markdown,.txt,.docx">
      <div id="nc-preview">${parsed ? previewHtml() : ''}</div>
    </section>`;
}

function previewHtml() {
  const p = parsed;
  const byType = {};
  for (const e of p.codex) byType[e.type] = (byType[e.type] || 0) + 1;
  const LABEL = { character: ['character', 'characters'], location: ['location', 'locations'], object: ['object', 'objects'], faction: ['faction', 'factions'], lore: ['lore entry', 'lore entries'] };
  const cx = Object.entries(byType).map(([t, n]) => `${n} ${(LABEL[t] || [t, t])[n === 1 ? 0 : 1]}`).join(', ');
  const nothing = !p.scenes && !p.codex.length;
  if (nothing) return `<p class="bad small">Nothing to import was found in those files. Check they're the files Novelcrafter exported.</p>`;
  return `
    <div class="nc-found velvet">
      <p><b>Found:</b> ${p.acts.length ? `${p.acts.length} act${p.acts.length === 1 ? '' : 's'}, ${p.chapters} chapter${p.chapters === 1 ? '' : 's'}, ${p.scenes} scene${p.scenes === 1 ? '' : 's'} (${p.words.toLocaleString()} words)` : 'no manuscript'}${p.codex.length ? `, and ${p.codex.length} Codex entr${p.codex.length === 1 ? 'y' : 'ies'} (${cx})` : ', no Codex'}.</p>
      ${p.acts.length ? `<p class="muted small">Chapters: ${esc(p.acts.flatMap(a => a.chapters.map(c => c.title)).slice(0, 6).join(' · '))}${p.chapters > 6 ? ' …' : ''}</p>` : ''}
      <label class="lbl" for="nc-target">Put it in</label>
      <select class="field" id="nc-target">
        <option value="">A new book</option>
        ${state.projects.map(b => `<option value="${esc(b.id)}">${esc(b.title)} (add to it)</option>`).join('')}
      </select>
      <label class="lbl" for="nc-title">Title for the new book</label>
      <input class="field" id="nc-title" value="${esc(p.title)}">
      <div class="row-actions"><button class="btn btn-gold sm" data-nc="go">Import</button><button class="btn-ghost label" data-nc="cancel">Cancel</button></div>
    </div>`;
}

async function doImport() {
  const p = parsed;
  const target = document.getElementById('nc-target')?.value || '';
  let book;
  if (target) {
    book = state.projects.find(b => b.id === target);
    if (!book) throw new Error('That book is gone. Choose another.');
    const have = new Set(book.codex.map(e => e.name.toLowerCase()));
    const fresh = p.codex.filter(e => !have.has(e.name.toLowerCase()));
    book.codex.push(...fresh);
    book.acts.push(...p.acts);
    await touch(book, { now: true });
    toast(`Added ${p.chapters} chapter${p.chapters === 1 ? '' : 's'} and ${fresh.length} Codex entr${fresh.length === 1 ? 'y' : 'ies'} to "${book.title}"${fresh.length < p.codex.length ? ` (${p.codex.length - fresh.length} already there were skipped)` : ''}.`);
  } else {
    book = newProject(document.getElementById('nc-title')?.value.trim() || p.title);
    if (p.acts.length) book.acts = p.acts;
    book.codex = p.codex;
    await addProject(book);
    await touch(book, { now: true });
    toast(`Imported "${book.title}" from Novelcrafter.`);
  }
  parsed = null;
  go(`#/b/${book.id}/write`);
}

// Called after the Account page is drawn.
export function wireImport() {
  const card = document.getElementById('nc-card');
  const input = document.getElementById('nc-files');
  if (!card || !input) return;
  const prev = () => { const el = document.getElementById('nc-preview'); if (el) el.innerHTML = parsed ? previewHtml() : ''; };
  input.onchange = async () => {
    if (!input.files.length) return;
    const el = document.getElementById('nc-preview');
    el.innerHTML = '<p class="muted small">Reading your files…</p>';
    try { parsed = await parseNovelcrafter([...input.files]); prev(); }
    catch (e) { parsed = null; el.innerHTML = `<p class="bad small">${esc(e.message)}</p>`; }
  };
  card.addEventListener('click', async e => {
    const b = e.target.closest('[data-nc]');
    if (!b) return;
    e.stopPropagation();
    if (b.dataset.nc === 'cancel') { parsed = null; input.value = ''; prev(); return; }
    b.disabled = true;
    try { await doImport(); } catch (err) { toast(err.message, 'error'); b.disabled = false; }
  });
  card.addEventListener('change', e => {
    if (e.target.id === 'nc-target') { const t = document.getElementById('nc-title'); if (t) t.closest('.nc-found').querySelector('label[for="nc-title"]').hidden = t.hidden = !!e.target.value; }
  });
}
