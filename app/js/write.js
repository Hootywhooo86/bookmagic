// The Write view: manuscript tree, the editor, and the side panel (scene, codex, AI, voice).
import { state, $, $$, esc, paras, touch, recordWords, go, toast, fmt } from './app.js';
import { findScene, findChapter, newScene, newChapter, newAct, htmlToText, countWords, SCENE_STATUSES, CODEX_TYPES, allScenes } from './store.js';
import { highlightEditor, clearHighlights, mentionsIn, countMentions } from './codex.js';
import { streamText, completeText, parseJsonLoose, pickModel } from './ai.js';
import { continuePrompt, beatsPrompt, rewritePrompt, summaryPrompt, REWRITE_MODES } from './prompts.js';
import { quickCheck, deepCheckPrompt } from './voice.js';
import { providerById } from './providers.js';
import { howBox, handleHowClick } from './help.js';
import { persistSettings } from './app.js';

let W = null; // the current write session

export function leaveWrite() {
  if (!W) return;
  W.abort?.abort();
  clearHighlights();
  W = null;
}

export function renderWrite(main, p, sceneId) {
  const first = allScenes(p)[0];
  if (!sceneId || !findScene(p, sceneId)) {
    if (!first) { p.acts.push(newAct()); touch(p); return go(`#/b/${p.id}/write`); }
    sceneId = first.scene.id;
    history.replaceState(null, '', `#/b/${p.id}/write/${sceneId}`);
  }
  W = { p, sceneId, ranges: [], abort: null, selRange: null, output: '', outputMode: null, deep: null };
  main.innerHTML = `
    <div class="write">
      <aside class="tree" id="tree"></aside>
      <section class="editor-col">
        <div id="welcome"></div>
        <div class="editor-head" id="editor-head"></div>
        <div class="toolbar" id="toolbar">
          <button data-cmd="bold" title="Bold (Ctrl+B)"><b>B</b></button>
          <button data-cmd="italic" title="Italic (Ctrl+I)"><i>I</i></button>
          <button data-cmd="break" title="Insert a scene break">⁂</button>
          <span class="sep"></span>
          <button data-cmd="highlight" class="${state.ui.noHighlight ? '' : 'on'}" title="Underline Codex names in the text">Codex marks</button>
          <button data-cmd="focus" title="Hide the side panels">Focus</button>
          <span class="grow"></span>
          <button data-cmd="ai-continue" class="gold" title="Have the AI continue from the end of the scene">✦ Continue</button>
          <button data-cmd="ai-rewrite" class="gold" title="Select text, then rewrite it">✦ Rewrite</button>
        </div>
        <div class="paper">
          <div id="editor" class="prose" contenteditable="true" spellcheck="true" data-placeholder="Start writing… or open the AI tab to write from your beats."></div>
        </div>
        <div class="editor-foot muted small" id="editor-foot"></div>
        <div class="popover" id="cx-pop" hidden></div>
      </section>
      <aside class="panel" id="panel">
        <nav class="ptabs">${['scene', 'codex', 'ai', 'voice'].map(t => `<button class="label ${state.ui.rightTab === t ? 'on' : ''}" data-ptab="${t}">${{ scene: 'Scene', codex: 'Codex', ai: 'AI', voice: 'Voice' }[t]}</button>`).join('')}</nav>
        <div id="panel-body"></div>
      </aside>
    </div>`;
  renderTree();
  openScene(sceneId);
  renderWelcome();
  bindWrite(main);
}

const cur = () => findScene(W.p, W.sceneId);

// ---------- first-visit guide ----------
function renderWelcome() {
  const box = $('#welcome');
  if (!box) return;
  const p = W.p;
  if (p.welcome) {
    box.innerHTML = `
    <div class="how velvet welcome">
      <div class="how-head"><span class="label gold">Your book is ready. Here's where everything lives</span><button class="btn-ghost label" data-welcome-done>Got it</button></div>
      <ol>
        <li><b>Write here</b> in the middle. It saves by itself as you type.</li>
        <li><b>Left side:</b> your chapters and scenes. Press <b>+</b> to add one. Double-click a chapter name to rename it.</li>
        <li><b>Right side, Scene tab:</b> whose point of view this scene is in, and a short summary of what happens.</li>
        <li><b>Codex</b> (top): edit your characters and places, or add new ones. Their names get underlined in your writing.</li>
        <li><b>Plan</b> (top): your whole book at a glance, plus how it's told and your word goals.</li>
        <li><b>Voice</b> (top): checks each scene still sounds like its POV character.</li>
      </ol>
    </div>`;
  } else {
    box.innerHTML = `<div class="welcome-mini">${howBox('write', 'How writing works', [
      'Type your story in the middle. It saves by itself.',
      'Your chapters and scenes are on the left. Click one to open it, press <b>+</b> to add, double-click a name to rename it.',
      'The right side has four tabs: <b>Scene</b> (point of view, status, summary), <b>Codex</b> (who and what is in this scene), <b>AI</b> (help writing) and <b>Voice</b> (does it sound like the POV character?).',
    ])}</div>`;
  }
}

// ---------- manuscript tree ----------
function renderTree() {
  const p = W.p;
  $('#tree').innerHTML = `
    <div class="tree-head label">Manuscript</div>
    ${p.acts.map((a, ai) => `
      <div class="t-act" data-act-id="${a.id}">
        <div class="t-row t-act-row">
          <span class="t-title" data-rename="act" data-id="${a.id}" title="Double-click to rename">${esc(a.title)}</span>
          <span class="t-tools">
            <button data-tree="up-act" data-id="${a.id}" title="Move up" ${ai === 0 ? 'disabled' : ''}>↑</button>
            <button data-tree="add-chapter" data-id="${a.id}" title="Add chapter">+</button>
            <button data-tree="del-act" data-id="${a.id}" title="Delete act">✕</button>
          </span>
        </div>
        ${a.chapters.map((c, ci) => `
          <div class="t-chapter">
            <div class="t-row t-ch-row">
              <span class="t-title" data-rename="chapter" data-id="${c.id}" title="Double-click to rename">${esc(c.title)}</span>
              <span class="t-tools">
                <button data-tree="up-chapter" data-id="${c.id}" title="Move up" ${ci === 0 ? 'disabled' : ''}>↑</button>
                <button data-tree="add-scene" data-id="${c.id}" title="Add scene">+</button>
                <button data-tree="del-chapter" data-id="${c.id}" title="Delete chapter">✕</button>
              </span>
            </div>
            ${c.scenes.map(s => {
              const pov = p.codex.find(e => e.id === s.pov);
              return `<a href="#/b/${p.id}/write/${s.id}" class="t-scene ${s.id === W.sceneId ? 'on' : ''}" data-scene="${s.id}">
                <span class="dot st-${s.status.toLowerCase()}"></span>
                <span class="t-name">${esc(s.title)}</span>
                <span class="t-meta">${pov ? esc(pov.name.split(' ')[0]) + ' · ' : ''}${fmt(s.words)}</span>
              </a>`;
            }).join('')}
          </div>`).join('')}
      </div>`).join('')}
    <button class="btn-ghost label add-act" data-tree="add-act">+ Add act</button>`;
}

// ---------- editor ----------
function openScene(id) {
  W.sceneId = id;
  const { act, chapter, scene } = cur();
  $('#editor-head').innerHTML = `
    <div class="crumbs label">${esc(act.title)} <span class="diamond"></span> ${esc(chapter.title)}</div>
    <input class="scene-title display" id="scene-title" value="${esc(scene.title)}" aria-label="Scene title" title="Click to rename this scene">
    <span class="edit-cue">✎ Click the title to rename this scene</span>`;
  const ed = $('#editor');
  ed.innerHTML = scene.html || '';
  W.lastWords = scene.words || 0;
  updateFoot();
  refreshMarks();
  renderPanel();
  $$('.t-scene').forEach(a => a.classList.toggle('on', a.dataset.scene === id));
}

function updateFoot() {
  const { scene, chapter } = cur();
  const chWords = chapter.scenes.reduce((n, s) => n + (s.words || 0), 0);
  $('#editor-foot').textContent = `${fmt(scene.words)} words in this scene · ${fmt(chWords)} in the chapter`;
}

let markTimer, panelTimer;
function refreshMarks() {
  if (state.ui.noHighlight) { clearHighlights(); W.ranges = []; return; }
  W.ranges = highlightEditor($('#editor'), W.p.codex);
}

function onEditorInput() {
  const { scene } = cur();
  const ed = $('#editor');
  scene.html = ed.innerHTML === '<br>' ? '' : ed.innerHTML;
  const words = countWords(ed.innerText);
  recordWords(W.p, words - W.lastWords);
  W.lastWords = words;
  scene.words = words;
  if (scene.status === 'Idea' && words > 20) scene.status = 'Draft';
  touch(W.p);
  updateFoot();
  clearTimeout(markTimer); markTimer = setTimeout(refreshMarks, 250);
  clearTimeout(panelTimer); panelTimer = setTimeout(() => {
    if (['codex', 'voice'].includes(state.ui.rightTab) && !W.busy) renderPanel();
    const meta = $(`.t-scene[data-scene="${scene.id}"] .t-meta`);
    if (meta) { const pov = W.p.codex.find(e => e.id === scene.pov); meta.textContent = `${pov ? pov.name.split(' ')[0] + ' · ' : ''}${fmt(words)}`; }
    const g = $('.goal b'); if (g) g.textContent = fmt(W.p.history[new Date().toISOString().slice(0, 10)] || 0);
  }, 700);
}

function insertAtEnd(text) {
  const ed = $('#editor');
  const html = text.trim().split(/\n\s*\n|\n/).filter(Boolean).map(t => `<p>${esc(t.trim())}</p>`).join('');
  ed.insertAdjacentHTML('beforeend', html);
  onEditorInput();
  refreshMarks();
}

function replaceRange(range, text) {
  const ed = $('#editor');
  if (!range || !ed.contains(range.commonAncestorContainer)) return insertAtEnd(text);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document.execCommand('insertText', false, text.trim());
  onEditorInput();
}

function findInEditor(quote) {
  const ed = $('#editor');
  const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
  const needle = quote.trim().slice(0, 60);
  let node;
  while ((node = walker.nextNode())) {
    const i = node.nodeValue.indexOf(needle);
    if (i >= 0) {
      const r = new Range();
      r.setStart(node, i);
      r.setEnd(node, Math.min(node.nodeValue.length, i + quote.trim().length));
      return r;
    }
  }
  return null;
}

// ---------- side panel ----------
function renderPanel() {
  const tab = state.ui.rightTab;
  $$('.ptabs button').forEach(b => b.classList.toggle('on', b.dataset.ptab === tab));
  const body = $('#panel-body');
  if (tab === 'scene') body.innerHTML = scenePanel();
  else if (tab === 'codex') body.innerHTML = codexPanel();
  else if (tab === 'ai') body.innerHTML = aiPanel();
  else if (tab === 'voice') body.innerHTML = voicePanel();
}

function povOptions(selected) {
  const chars = W.p.codex.filter(e => e.type === 'character');
  return `<option value="">No POV set</option>` + chars.map(c => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
}

function scenePanel() {
  const { scene, chapter } = cur();
  const idx = chapter.scenes.indexOf(scene);
  return `
    <div class="pblock">
      <label class="lbl">Point of view</label>
      <p class="muted small help">Whose eyes is this scene seen through? Bookmagic checks the scene sounds like them.</p>
      <select class="field" data-scene-field="pov">${povOptions(scene.pov)}</select>
      ${W.p.codex.some(e => e.type === 'character') ? '' : `<p class="muted small">Add characters in the <a href="#/b/${W.p.id}/codex">Codex</a> to set a POV.</p>`}
      <label class="lbl">Status</label>
      <p class="muted small help">How finished is it? Just for you to keep track.</p>
      <div class="seg">${SCENE_STATUSES.map(s => `<button class="${scene.status === s ? 'on' : ''}" data-status="${s}">${s}</button>`).join('')}</div>
      <label class="lbl">Summary and beats <button class="link-btn" data-ai="summary" title="Write the summary from the scene text">✦ Summarise</button></label>
      <p class="muted small help">A few lines on what happens. It shows on your Plan, and the AI follows it when it helps you write.</p>
      <textarea class="field" rows="6" data-scene-field="summary" placeholder="e.g. Mara meets the clerk at the dock and decides she doesn't like him.">${esc(scene.summary)}</textarea>
    </div>
    <div class="pblock row-actions">
      <button class="btn btn-outline sm" data-scene-move="-1" ${idx === 0 ? 'disabled' : ''}>Move up</button>
      <button class="btn btn-outline sm" data-scene-move="1" ${idx === chapter.scenes.length - 1 ? 'disabled' : ''}>Move down</button>
      <button class="btn btn-outline sm" data-scene-new>New scene after</button>
      <button class="btn-ghost label danger" data-scene-del>Delete scene</button>
    </div>`;
}

function codexPanel() {
  const text = $('#editor').innerText;
  const found = mentionsIn(W.p.codex, text);
  const pov = W.p.codex.find(e => e.id === cur().scene.pov);
  return `
    <div class="pblock">
      <p class="muted small">Codex entries named in this scene. The AI is given these notes when it writes here.</p>
      ${found.length ? found.map(e => `
        <a class="cx-card t-${e.type}" href="#/b/${W.p.id}/codex/${e.id}">
          <span class="label">${esc(e.name)}</span>
          <span class="chip">${CODEX_TYPES.find(t => t.id === e.type).label}${e === pov ? ' · POV' : ''}</span>
          <span class="muted small">${countMentions(e, text)}× · ${esc((e.description || 'No notes yet.').slice(0, 110))}</span>
        </a>`).join('') : '<p class="empty">No Codex names in this scene yet.</p>'}
      <a class="btn btn-outline sm" href="#/b/${W.p.id}/codex">Open the Codex</a>
    </div>`;
}

function modelLine(task) {
  const pick = pickModel(state.settings, task);
  if (!pick) return `<div class="hint velvet small"><span class="diamond"></span><div>No AI connected yet. <a href="#/settings">Connect Groq, OpenRouter or another provider</a> with your own key.</div></div>`;
  return `<p class="muted small model-line">Using <b>${esc(pick.model)}</b> on ${esc(providerById(pick.provider).name)} · <a href="#/settings">change</a></p>`;
}

function aiPanel() {
  const { scene } = cur();
  const empty = !htmlToText(scene.html);
  return `
    <div class="pblock">
      ${modelLine('draft')}
      <label class="lbl">Continue the scene</label>
      <div class="ai-row">
        <select class="field sm" id="ai-words"><option value="120">~120 words</option><option value="250" selected>~250 words</option><option value="500">~500 words</option></select>
        <button class="btn btn-gold sm" data-ai="continue">✦ Continue</button>
      </div>
      <input class="field" id="ai-direction" placeholder="Optional direction, e.g. 'she lies about the lantern'">
      ${empty ? `<button class="btn btn-outline sm wide" data-ai="beats" ${scene.summary ? '' : 'disabled title="Add a summary in the Scene tab first"'}>✦ Write this scene from its beats</button>` : ''}
      <label class="lbl">Rewrite a passage</label>
      <p class="muted small">Select text in the editor, then pick how to rewrite it.</p>
      <div class="chips-row">${Object.keys(REWRITE_MODES).map(m => `<button class="chip-btn" data-ai="rewrite" data-mode="${m}">${{ rephrase: 'Rephrase', tighten: 'Tighten', expand: 'Expand', voice: 'In POV voice', show: 'Show, don\'t tell' }[m]}</button>`).join('')}</div>
    </div>
    <div class="pblock ai-out ${W.output || W.busy ? '' : 'hidden'}" id="ai-out">
      <div class="label small gold">${W.outputMode === 'rewrite' ? 'Rewrite' : 'Draft'} ${W.busy ? '<span class="pulse">writing…</span>' : ''}</div>
      <div class="ai-text" id="ai-text">${paras(W.output)}</div>
      <div class="row-actions">
        ${W.busy ? '<button class="btn btn-outline sm" data-ai="stop">Stop</button>' : `
          <button class="btn btn-gold sm" data-ai="accept">${W.outputMode === 'rewrite' ? 'Replace selection' : 'Insert at end'}</button>
          <button class="btn btn-outline sm" data-ai="retry">Try again</button>
          <button class="btn-ghost label" data-ai="discard">Discard</button>`}
      </div>
    </div>`;
}

function voicePanel() {
  const { scene } = cur();
  const text = $('#editor').innerText;
  const pov = W.p.codex.find(e => e.id === scene.pov);
  if (!pov) return `<div class="pblock"><p class="muted">Set this scene's point of view in the Scene tab, and Bookmagic will check that every line sounds like that character.</p></div>`;
  if (countWords(text) < 30) return `<div class="pblock"><p class="muted">Write a little more of the scene, and the voice check will compare it with ${esc(pov.name)}'s voice sample.</p></div>`;
  const q = quickCheck({ character: pov, text, corrections: W.p.corrections, others: W.p.codex.filter(e => e.type === "character") });
  const d = W.deep && W.deep.sceneId === scene.id ? W.deep : null;
  return `
    <div class="pblock">
      <div class="label small">Quick check · on this device</div>
      ${q.score != null ? `<div class="score gold-text">${q.score}%</div>` : ''}
      <p class="verdict">${esc(q.verdict)}</p>
      ${q.score == null ? `<a class="btn btn-outline sm" href="#/b/${W.p.id}/codex/${pov.id}">Add ${esc(pov.name)}'s voice sample</a>` : ''}
      ${q.hits.map(h => `<div class="flag bad"><span class="diamond"></span><div><b>Pinned rule broken:</b> "${esc(h.phrase)}" appears ${h.count}×. <span class="muted">(${esc(h.correction)})</span> <button class="link-btn" data-find="${esc(h.phrase)}">Find</button></div></div>`).join('')}
      ${q.notes.map(n => `<div class="flag"><span class="diamond"></span><div>${esc(n.text)}</div></div>`).join('')}
      ${q.drift.map(d => `<div class="flag"><span class="diamond"></span><div><b>Drifting paragraph (${d.score}%):</b> "${esc(d.text.slice(0, 90))}…" <button class="link-btn" data-find="${esc(d.text.slice(0, 60))}">Find</button></div></div>`).join('')}
    </div>
    <div class="pblock">
      <div class="label small">Deep check · AI line edit</div>
      ${modelLine('voice')}
      <button class="btn btn-gold sm" data-ai="deep" ${W.busy ? 'disabled' : ''} ${pov.voiceSample ? '' : 'disabled title="Add a voice sample first"'}>✦ Run deep voice check</button>
      ${W.busy === 'deep' ? '<p class="pulse small">Reading the scene in ' + esc(pov.name) + '\'s voice…</p>' : ''}
      ${d ? `
        ${d.error ? `<p class="bad small">${esc(d.error)}</p>` : `
        <div class="score gold-text sm">${esc(d.score ?? '?')}%</div>
        <p class="verdict">${esc(d.summary || '')}</p>
        ${(d.flags || []).map((f, i) => `
          <div class="deep-flag">
            <q>${esc(f.quote)}</q>
            <p class="small">${esc(f.issue)}</p>
            ${f.suggestion ? `<p class="small sugg"><span class="label">Try</span> ${esc(f.suggestion)}</p>` : ''}
            <div class="row-actions"><button class="link-btn" data-find="${esc(f.quote)}">Find</button>${f.suggestion ? `<button class="link-btn" data-apply="${i}">Use suggestion</button>` : ''}</div>
          </div>`).join('')}`}` : ''}
    </div>`;
}

// ---------- AI actions ----------
async function runStream(mode, prompt, task = 'draft') {
  W.abort?.abort();
  W.abort = new AbortController();
  W.output = '';
  W.outputMode = mode;
  W.busy = mode;
  W.lastPrompt = { mode, prompt, task };
  state.ui.rightTab = 'ai';
  renderPanel();
  try {
    for await (const t of streamText({ settings: state.settings, task, ...prompt, signal: W.abort.signal })) {
      W.output += t;
      const box = $('#ai-text');
      if (box) { box.innerHTML = paras(W.output); box.scrollTop = box.scrollHeight; }
    }
  } catch (e) {
    toast(e.message, 'error');
  }
  W.busy = null;
  if (W && state.ui.rightTab === 'ai') renderPanel();
}

async function aiAction(el) {
  const kind = el.dataset.ai;
  const p = W.p;
  if (['continue', 'beats', 'rewrite', 'summary', 'deep'].includes(kind) && !pickModel(state.settings, kind === 'deep' ? 'voice' : 'draft')) {
    toast('Connect an AI first, in AI settings.', 'error');
    return;
  }
  if (kind === 'continue') {
    const words = Number($('#ai-words')?.value || 250);
    const instruction = $('#ai-direction')?.value.trim() || '';
    return runStream('continue', continuePrompt(p, W.sceneId, { words, instruction }));
  }
  if (kind === 'beats') return runStream('continue', beatsPrompt(p, W.sceneId));
  if (kind === 'rewrite') {
    const sel = getSelection();
    const ed = $('#editor');
    let range = sel.rangeCount && ed.contains(sel.getRangeAt(0).commonAncestorContainer) ? sel.getRangeAt(0) : W.selRange;
    const text = range ? range.toString().trim() : '';
    if (!text) { toast('Select a passage in the editor first.'); return; }
    W.selRange = range.cloneRange();
    return runStream('rewrite', rewritePrompt(p, W.sceneId, text, el.dataset.mode));
  }
  if (kind === 'stop') { W.abort?.abort(); W.busy = null; renderPanel(); return; }
  if (kind === 'retry' && W.lastPrompt) return runStream(W.lastPrompt.mode, W.lastPrompt.prompt, W.lastPrompt.task);
  if (kind === 'discard') { W.output = ''; renderPanel(); return; }
  if (kind === 'accept') {
    if (W.outputMode === 'rewrite') replaceRange(W.selRange, W.output);
    else insertAtEnd(W.output);
    W.output = ''; W.selRange = null;
    renderPanel();
    toast('Added to your scene.');
    return;
  }
  if (kind === 'summary') {
    const { scene } = cur();
    if (!htmlToText(scene.html)) { toast('Write some of the scene first.'); return; }
    el.textContent = '✦ Summarising…';
    try {
      scene.summary = (await completeText({ settings: state.settings, task: 'chat', ...summaryPrompt(p, W.sceneId) })).trim();
      touch(p);
      renderPanel();
    } catch (e) { toast(e.message, 'error'); el.textContent = '✦ Summarise'; }
    return;
  }
  if (kind === 'deep') {
    const { scene } = cur();
    const pov = p.codex.find(e => e.id === scene.pov);
    W.busy = 'deep';
    renderPanel();
    try {
      const out = await completeText({ settings: state.settings, task: 'voice', maxTokens: 3000,
        ...deepCheckPrompt({ character: pov, text: $('#editor').innerText, corrections: p.corrections, bookTitle: p.title }) });
      const j = parseJsonLoose(out);
      W.deep = j ? { ...j, sceneId: scene.id } : { sceneId: scene.id, error: 'The AI did not return notes in the expected shape. Try again, or pick a stronger model for the deep check.' };
    } catch (e) { W.deep = { sceneId: scene.id, error: e.message }; }
    W.busy = null;
    if (W) renderPanel();
  }
}

// ---------- events ----------
function bindWrite(main) {
  const ed = $('#editor');
  ed.addEventListener('input', onEditorInput);
  ed.addEventListener('paste', e => {
    e.preventDefault();
    const t = e.clipboardData.getData('text/plain');
    const html = t.split(/\n\s*\n/).map(x => `<p>${esc(x).replace(/\n/g, '<br>')}</p>`).join('');
    document.execCommand(t.includes('\n') ? 'insertHTML' : 'insertText', false, t.includes('\n') ? html : t);
  });
  ed.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && ed.innerHTML && !ed.innerHTML.includes('<p') && !ed.innerHTML.includes('<div')) {
      document.execCommand('formatBlock', false, 'p');
    }
  });
  document.execCommand('defaultParagraphSeparator', false, 'p');
  ed.addEventListener('mouseup', () => {
    const sel = getSelection();
    if (sel.rangeCount && sel.toString().trim()) W.selRange = sel.getRangeAt(0).cloneRange();
  });
  ed.addEventListener('click', e => {
    const pop = $('#cx-pop');
    const pos = document.caretPositionFromPoint ? document.caretPositionFromPoint(e.clientX, e.clientY) : null;
    const caret = pos ? { node: pos.offsetNode, offset: pos.offset } : (() => { const r = document.caretRangeFromPoint?.(e.clientX, e.clientY); return r ? { node: r.startContainer, offset: r.startOffset } : null; })();
    const hit = caret && W.ranges.find(x => x.range.startContainer === caret.node && caret.offset >= x.range.startOffset && caret.offset <= x.range.endOffset);
    if (!hit) { pop.hidden = true; return; }
    const rect = hit.range.getBoundingClientRect();
    const col = $('.editor-col').getBoundingClientRect();
    const e2 = hit.entry;
    pop.innerHTML = `<span class="label">${esc(e2.name)}</span><span class="chip">${CODEX_TYPES.find(t => t.id === e2.type).label}</span><p class="small">${esc((e2.description || 'No notes yet.').slice(0, 220))}</p><a class="link-btn" href="#/b/${W.p.id}/codex/${e2.id}">Open in Codex</a>`;
    pop.style.left = Math.max(8, rect.left - col.left) + 'px';
    pop.style.top = (rect.bottom - col.top + $('.editor-col').scrollTop + 8) + 'px';
    pop.hidden = false;
  });

  main.addEventListener('click', async e => {
    const t = e.target;
    const p = W.p;
    const cmd = t.closest('[data-cmd]')?.dataset.cmd;
    if (cmd) {
      e.preventDefault();
      if (cmd === 'bold' || cmd === 'italic') { ed.focus(); document.execCommand(cmd); onEditorInput(); }
      else if (cmd === 'break') { ed.focus(); document.execCommand('insertHTML', false, '<p class="scene-break">⁂</p><p><br></p>'); onEditorInput(); }
      else if (cmd === 'highlight') { state.ui.noHighlight = !state.ui.noHighlight; t.classList.toggle('on', !state.ui.noHighlight); refreshMarks(); }
      else if (cmd === 'focus') { document.body.classList.toggle('focus-mode'); }
      else if (cmd === 'ai-continue') { state.ui.rightTab = 'ai'; renderPanel(); aiAction({ dataset: { ai: 'continue' } }); }
      else if (cmd === 'ai-rewrite') { state.ui.rightTab = 'ai'; renderPanel(); aiAction({ dataset: { ai: 'rewrite', mode: 'rephrase' } }); }
      return;
    }
    if (t.closest('[data-welcome-done]')) { p.welcome = false; touch(p); renderWelcome(); return; }
    if (await handleHowClick(e, renderWelcome)) return;
    const ptab = t.closest('[data-ptab]');
    if (ptab) { state.ui.rightTab = ptab.dataset.ptab; renderPanel(); return; }
    const ai = t.closest('[data-ai]');
    if (ai) { e.preventDefault(); return aiAction(ai); }
    const find = t.closest('[data-find]');
    if (find) {
      const r = findInEditor(find.dataset.find);
      if (!r) { toast('Could not find that line. It may have changed.'); return; }
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
      r.startContainer.parentElement.scrollIntoView({ block: 'center', behavior: 'smooth' });
      W.selRange = r.cloneRange();
      return;
    }
    const apply = t.closest('[data-apply]');
    if (apply && W.deep) {
      const f = W.deep.flags[Number(apply.dataset.apply)];
      const r = findInEditor(f.quote);
      if (!r) { toast('Could not find that line. It may have changed.'); return; }
      replaceRange(r, f.suggestion);
      f.applied = true;
      toast('Suggestion applied.');
      return;
    }
    const status = t.closest('[data-status]');
    if (status) { cur().scene.status = status.dataset.status; touch(p); renderPanel(); renderTree(); return; }
    if (t.closest('[data-scene-move]')) {
      const dir = Number(t.closest('[data-scene-move]').dataset.sceneMove);
      const { chapter, scene } = cur();
      const i = chapter.scenes.indexOf(scene);
      chapter.scenes.splice(i, 1); chapter.scenes.splice(i + dir, 0, scene);
      touch(p); renderTree(); renderPanel(); return;
    }
    if (t.closest('[data-scene-new]')) {
      const { chapter, scene } = cur();
      const s = newScene(`Scene ${chapter.scenes.length + 1}`);
      s.pov = scene.pov;
      chapter.scenes.splice(chapter.scenes.indexOf(scene) + 1, 0, s);
      touch(p); go(`#/b/${p.id}/write/${s.id}`); return;
    }
    if (t.closest('[data-scene-del]')) {
      const { chapter, scene } = cur();
      if (!confirm(`Delete the scene "${scene.title}"? This cannot be undone.`)) return;
      chapter.scenes.splice(chapter.scenes.indexOf(scene), 1);
      touch(p, { now: true }); go(`#/b/${p.id}/write`); return;
    }
    const tree = t.closest('[data-tree]');
    if (tree) {
      e.preventDefault();
      const id = tree.dataset.id;
      const op = tree.dataset.tree;
      if (op === 'add-act') { const a = newAct(`Act ${p.acts.length + 1}`); p.acts.push(a); touch(p); return go(`#/b/${p.id}/write/${a.chapters[0].scenes[0].id}`); }
      if (op === 'add-chapter') { const a = p.acts.find(a => a.id === id); const n = p.acts.reduce((k, a) => k + a.chapters.length, 0) + 1; const c = newChapter(`Chapter ${n}`); a.chapters.push(c); touch(p); return go(`#/b/${p.id}/write/${c.scenes[0].id}`); }
      if (op === 'add-scene') { const { chapter } = findChapter(p, id); const s = newScene(`Scene ${chapter.scenes.length + 1}`); chapter.scenes.push(s); touch(p); return go(`#/b/${p.id}/write/${s.id}`); }
      if (op === 'up-act') { const i = p.acts.findIndex(a => a.id === id); [p.acts[i - 1], p.acts[i]] = [p.acts[i], p.acts[i - 1]]; touch(p); return renderTree(); }
      if (op === 'up-chapter') { const { act, chapter } = findChapter(p, id); const i = act.chapters.indexOf(chapter); [act.chapters[i - 1], act.chapters[i]] = [act.chapters[i], act.chapters[i - 1]]; touch(p); return renderTree(); }
      if (op === 'del-act') {
        if (p.acts.length === 1) { toast('A book needs at least one act.'); return; }
        const a = p.acts.find(a => a.id === id);
        if (!confirm(`Delete "${a.title}" and everything in it? This cannot be undone.`)) return;
        p.acts.splice(p.acts.indexOf(a), 1); touch(p, { now: true }); return go(`#/b/${p.id}/write`);
      }
      if (op === 'del-chapter') {
        const { act, chapter } = findChapter(p, id);
        if (!confirm(`Delete "${chapter.title}" and its scenes? This cannot be undone.`)) return;
        act.chapters.splice(act.chapters.indexOf(chapter), 1);
        if (!act.chapters.length) act.chapters.push(newChapter('Chapter 1'));
        touch(p, { now: true }); return go(`#/b/${p.id}/write`);
      }
    }
  });

  main.addEventListener('dblclick', e => {
    const el = e.target.closest('[data-rename]');
    if (!el) return;
    e.preventDefault();
    const p = W.p;
    const obj = el.dataset.rename === 'act' ? p.acts.find(a => a.id === el.dataset.id) : findChapter(p, el.dataset.id).chapter;
    const inp = document.createElement('input');
    inp.className = 'field rename';
    inp.value = obj.title;
    el.replaceWith(inp);
    inp.focus(); inp.select();
    const done = () => { obj.title = inp.value.trim() || obj.title; touch(p); renderTree(); openSceneHeadOnly(); };
    inp.addEventListener('blur', done);
    inp.addEventListener('keydown', k => { if (k.key === 'Enter') inp.blur(); if (k.key === 'Escape') { inp.value = obj.title; inp.blur(); } });
  });

  main.addEventListener('input', e => {
    const p = W.p;
    if (e.target.id === 'scene-title') {
      cur().scene.title = e.target.value;
      const n = $(`.t-scene[data-scene="${W.sceneId}"] .t-name`); if (n) n.textContent = e.target.value;
      touch(p);
    }
    const f = e.target.dataset.sceneField;
    if (f) {
      cur().scene[f] = e.target.value;
      touch(p);
      if (f === 'pov') { renderTree(); W.deep = null; }
    }
  });
  main.addEventListener('change', e => { if (e.target.dataset.sceneField === 'pov') renderPanel(); });
}

function openSceneHeadOnly() {
  const { act, chapter } = cur();
  const c = $('.crumbs');
  if (c) c.innerHTML = `${esc(act.title)} <span class="diamond"></span> ${esc(chapter.title)}`;
}
