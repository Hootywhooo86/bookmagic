// The Write view: manuscript tree, the editor, and the side panel (scene, codex, AI, voice).
import { cleanHtml } from './safe.js';
import { readMood, autoMode, MOOD_NAMES } from './mood.js';
import { state, $, $$, esc, paras, touch, recordWords, go, toast, fmt, featureOn } from './app.js';
import { balanceButton, openBalance } from './balance.js';
import { startReading, stopReading, canSpeak } from './readaloud.js';
import { openAutopilot, leaveAutopilot, writeNowBox } from './autopilot.js';
import { watchSelection, closeRedo, tighten, rangeText } from './redo.js';
import { checkPanel, handleCheckClick } from './check.js';
import { findScene, findChapter, newScene, newAct, htmlToText, countWords, SCENE_STATUSES, CODEX_TYPES, allScenes, specialOf } from './store.js';
import { highlightEditor, clearHighlights, mentionsIn, countMentions } from './codex.js';
import { streamText, writeOrBackup, completeText, parseJsonLoose, pickModel } from './ai.js';
import { sceneCast, isGroupScene, GROUP_SIZE, continuePrompt, beatsPrompt, rewritePrompt, summaryPrompt, REWRITE_MODES, BRACKET_RE, bracketPrompt, polishScenePrompt, fixBatchPrompt, sayAskPrompt, sayWritePrompt, wordPrompt, handoffBlock } from './prompts.js';
import { uid } from './store.js';
import { quickCheck, deepCheckPrompt, compare } from './voice.js';
import { providerById, PROVIDERS, modelsFor, isConnected, TAG_LABELS, badgesFor, badgeText, bestFor, splitUncensored } from './providers.js';
import { howBox, handleHowClick } from './help.js';
import { persistSettings } from './app.js';
import { sceneVersions } from './drafts.js';
import { autoMemo } from './memory.js';
import { chapterDateLabel } from './calendar.js';
import { bookParts, markLine, markButton, handleSplitClick, passMark, keepMark } from './split.js';
import { fold, openFold } from './fold.js';
import { addAct, addChapter, addEnd, deleteChapter, endOf, KINDS, keepNumbers, kindFromName, pinEnds } from './ends.js';
import { chooseTeller, settleTeller, tellerOptions } from './pov.js';

let W = null; // the current write session

export function leaveWrite() {
  if (!W) return;
  try { autoMemo(W.p, cur()?.scene); } catch (e) { /* memory refresh is best effort */ }
  W.abort?.abort();
  clearHighlights();
  stopReading();
  closeRedo();
  leaveAutopilot();
  W = null;
}

// Show a scene in the editor (used by Autopilot as it moves from scene to scene).
export const writeHost = {
  current: () => W?.sceneId,
  picked: id => !!W?.manualMood?.[id], // the author chose this scene's mode by hand
  show(id) {
    if (!W || !findScene(W.p, id)) return;
    history.replaceState(null, '', `#/b/${W.p.id}/write/${id}`);
    renderTree();
    openScene(id);
  },
};

// What the "Write this again" box on a highlighted part needs from this page.
const redoHost = {
  book: () => W.p,
  current: () => W?.sceneId,
  task: () => sceneTask(),
  replace: (range, text) => { replaceRange(range, text); refreshMarks(); },
  check(range) { closeRedo(); checkHost.select(range); openCheck('page'); handleCheckClick({ dataset: { check: 'start' } }, W.p, checkHost); },
  moreRewrites(range) { W.selRange = range; openFold('ai-rewrite'); state.ui.rightTab = 'ai'; renderPanel(); $('[data-ai="rewrite"]')?.scrollIntoView({ block: 'center' }); toast('Pick how to rewrite it on the right.'); },
};

// What the read-through (Check tab) needs from this page.
const checkHost = {
  current: () => W?.sceneId,
  // The highlighted part, or the paragraphs on the screen.
  page() {
    const ed = $('#editor'), sel = getSelection();
    let range = sel.rangeCount && !sel.isCollapsed && ed.contains(sel.anchorNode) && ed.contains(sel.focusNode) ? tighten(sel.getRangeAt(0), ed) : null;
    const marked = !!range && countWords(rangeText(range)) >= 3;
    if (!marked) {
      const col = $('.editor-col').getBoundingClientRect(), top = Math.max(col.top, 0), bottom = Math.min(col.bottom, innerHeight);
      const seen = [...ed.children].filter(el => { const r = el.getBoundingClientRect(); return r.height && r.bottom > top + 10 && r.top < bottom - 10; });
      range = document.createRange();
      if (seen.length) { range.setStartBefore(seen[0]); range.setEndAfter(seen.at(-1)); } else range.selectNodeContents(ed);
    }
    const before = document.createRange(); before.selectNodeContents(ed); before.setEnd(range.startContainer, range.startOffset);
    return { text: rangeText(range), before: rangeText(before), marked };
  },
  go(id) { if (W.sceneId !== id) writeHost.show(id); return $('#editor'); },
  select(range) {
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
    range.startContainer.parentElement.scrollIntoView({ block: 'center', behavior: 'smooth' });
    W.selRange = range.cloneRange();
  },
  replace(range, text) { range.startContainer.parentElement.scrollIntoView({ block: 'center' }); replaceRange(range, text); refreshMarks(); },
};
function openCheck(scope) {
  if (scope) state.ui.checkScope = scope;
  state.ui.rightTab = 'check';
  document.body.classList.remove('focus-mode');
  renderPanel();
}
document.addEventListener('bm-check', () => { if (W && state.ui.rightTab === 'check' && $('#panel-body')) renderPanel(); });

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
          <button data-cmd="heat" class="heat-btn" id="heat-btn" title="Click to switch Banter, Slow burn, Romance, Steamy, Action, Dark (Ctrl+Shift+B slow burn, Ctrl+Shift+L romance, Ctrl+Shift+H steamy, Ctrl+Shift+F action, Ctrl+Shift+K dark). Only the AI model changes; the beats, voice and story so far stay the same.">Banter</button>
          <button data-cmd="ai-continue" class="gold" title="Have the AI continue from the end of the scene">Continue</button>
          <button data-cmd="ai-rewrite" class="gold" title="Select text, then rewrite it">Rewrite</button>
          <button data-cmd="ai-word" class="gold" title="Select a word or a vague bit like 'the thing', and get real word options">Find the word</button>
          <span class="menu-wrap">
            <button data-tools aria-expanded="false" aria-controls="tools-menu">More tools</button>
            <span class="menu tools-menu" id="tools-menu" hidden>
              ${tool('ai-brackets', 'Do [notes]', 'Carries out every [note in square brackets] in this scene')}
              ${tool('ai-fix', 'Fix everywhere', 'Correct something once, across the chapter or book')}
              ${featureOn('check') ? tool('check', 'Check', 'A second AI lists mistakes in a page, a chapter or the book') : ''}
              ${featureOn('readAloud') && canSpeak() ? tool('read-aloud', 'Read aloud', 'Reads this scene out, with a voice for each character') : ''}
              ${tool('highlight', 'Codex marks', 'Underlines Codex names in the text', state.ui.noHighlight ? '' : 'on')}
              ${tool('focus', 'Focus', 'Hides the side panels')}
            </span>
          </span>
          <span class="grow"></span>
          ${featureOn('autopilot') ? '<button data-cmd="autopilot" class="gold" title="The AI writes a chapter, or the whole book, from your plan">Write my book</button>' : ''}
        </div>
        <div class="mood-tip" id="mood-tip" hidden></div>
        <div class="write-now" id="write-now" hidden></div>
        <div class="paper">
          <div id="editor" class="prose" contenteditable="true" spellcheck="true" data-placeholder="Start writing…"></div>
        </div>
        <div class="editor-foot muted small" id="editor-foot"></div>
        <div class="popover" id="cx-pop" hidden></div>
      </section>
      <aside class="panel" id="panel">
        <nav class="ptabs">${['scene', 'codex', 'ai', 'voice', ...(featureOn('check') ? ['check'] : [])].map(t => `<button class="label ${state.ui.rightTab === t ? 'on' : ''}" data-ptab="${t}">${{ scene: 'Scene', codex: 'Codex', ai: 'AI', voice: 'Voice', check: 'Check' }[t]}</button>`).join('')}</nav>
        <div id="panel-body"></div>
      </aside>
    </div>`;
  if (state.ui.rightTab === 'check' && !featureOn('check')) state.ui.rightTab = 'scene';
  renderTree();
  openScene(sceneId);
  renderWelcome();
  bindWrite(main);
  watchSelection(redoHost);
  if (state.ui.checkBook === p.id) { state.ui.checkBook = null; openCheck('book'); }
  if (state.ui.writeBook === p.id) { state.ui.writeBook = null; openAutopilot(p, sceneId, writeHost); }
}

const cur = () => findScene(W.p, W.sceneId);
const tool = (cmd, name, does, cls = '') => `<button data-cmd="${cmd}" class="${cls}"><b>${name}</b><span>${does}</span></button>`;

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
        <li><b>Write here</b> in the middle, or press <b>Write this chapter</b> and the AI writes it from your plan. It saves by itself.</li>
        <li><b>Left side:</b> your chapters and scenes. Press <b>+</b> to add one. Double-click a chapter name to rename it.</li>
        <li><b>Right side, Scene tab:</b> whose point of view this scene is in, and a short summary of what happens.</li>
        <li><b>Codex</b> (top): edit your characters and places, or add new ones. Their names get underlined in your writing.</li>
        <li><b>Plan</b> (top): your whole book at a glance, plus how it's told and your word goals.</li>
        <li><b>Voice</b> (top): checks each scene still sounds like its POV character.</li>
      </ol>
    </div>`;
  } else {
    box.innerHTML = `<div class="welcome-mini">${howBox('write', 'How writing works', [
      'Type your story in the middle, or press <b>Write my book</b> and the AI writes a chapter, or all of it, from your plan. It saves by itself.',
      'Your chapters and scenes are on the left. Click one to open it, press <b>+</b> to add, double-click a name to rename it.',
      'The tabs on the right: <b>Scene</b> (point of view, status, summary), <b>Codex</b> (who and what is in this scene), <b>AI</b> (help writing) <b>Voice</b> (does it sound like the POV character?) and <b>Check</b> (a second AI looks for mistakes).',
    ])}</div>`;
  }
}

// ---------- manuscript tree ----------
function renderTree() {
  const p = W.p;
  $('#tree').innerHTML = `
    <div class="tree-head label">Manuscript</div>
    ${p.acts.map((a, ai) => `
      <div class="t-act" data-act-id="${a.id}" ${fold(`tree:${a.id}`)}>
        <div class="t-row t-act-row">
          <span class="t-title" data-rename="act" data-id="${a.id}" title="Double-click to rename">${esc(a.title)}</span>
          <span class="t-tools">
            <button data-tree="up-act" data-id="${a.id}" title="Move up" ${ai === 0 ? 'disabled' : ''}>↑</button>
            <button data-tree="add-chapter" data-id="${a.id}" title="Add chapter">+</button>
            <button data-tree="del-act" data-id="${a.id}" title="Delete act">✕</button>
          </span>
        </div>
        ${a.chapters.map((c, ci) => `${markLine(p, c.id)}
          <div class="t-chapter" ${fold(`tree:${c.id}`)}>
            <div class="t-row t-ch-row">
              <span class="t-title" data-rename="chapter" data-id="${c.id}" title="Double-click to rename">${esc(c.title)}</span>
              <span class="t-tools">
                <button data-tree="up-chapter" data-id="${c.id}" title="Move up" ${ci === 0 || specialOf(c) || specialOf(a.chapters[ci - 1]) === 'prologue' ? 'disabled' : ''}>↑</button>
                ${markButton(p, c)}
                <button data-tree="add-scene" data-id="${c.id}" title="Add scene">+</button>
                <button data-tree="del-chapter" data-id="${c.id}" title="Delete chapter">✕</button>
              </span>
            </div>
            ${c.scenes.map(s => {
              const pov = p.codex.find(e => e.id === s.pov);
              return `<a href="#/b/${p.id}/write/${s.id}" class="t-scene ${s.id === W.sceneId ? 'on' : ''}" data-scene="${s.id}">
                <span class="dot st-${esc(String(s.status).toLowerCase())}"></span>
                <span class="t-name">${esc(s.title)}</span>
                <span class="t-meta">${pov ? esc(pov.name.split(' ')[0]) + ' · ' : ''}${fmt(s.words)}</span>
              </a>`;
            }).join('')}
          </div>`).join('')}
      </div>`).join('')}
    <button class="btn-ghost label add-act" data-tree="add-act">+ Add act</button>
    ${bookParts(p).length === 1 ? KINDS.filter(k => !endOf(bookParts(p)[0], k)).map(k => `<button class="btn-ghost label add-act" data-tree="add-end" data-id="${k}">+ Add ${k}</button>`).join('') : ''}
    <button class="btn-ghost label add-act" data-split-open title="Mark where each new book starts, and export them to books of their own">⚑ Split into a series</button>`;
}

// ---------- editor ----------
// An empty scene offers to write the chapter. It goes as soon as there are words.
function writeNow() {
  const box = $('#write-now');
  if (!box) return;
  const html = featureOn('autopilot') ? writeNowBox(W.p, W.sceneId) : '';
  if (box.innerHTML !== html) box.innerHTML = html;
  box.hidden = !html;
}

function openScene(id) {
  if (W.sceneId !== id) closeRedo();
  if (W.sceneId && W.sceneId !== id) { try { autoMemo(W.p, cur()?.scene); } catch (e) { /* best effort */ } }
  W.sceneId = id;
  const { act, chapter, scene } = cur();
  $('#editor-head').innerHTML = `
    <div class="crumbs label">${esc(act.title)} / ${esc(chapter.title)}${chapterDateLabel(W.p, chapter.id) ? `  📅 ${esc(chapterDateLabel(W.p, chapter.id))}` : ''}</div>
    <input class="scene-title display" id="scene-title" value="${esc(scene.title)}" aria-label="Scene title" title="Click to rename this scene">
    <span class="edit-cue">✎ Click the title to rename this scene</span>`;
  const ed = $('#editor');
  ed.innerHTML = cleanHtml(scene.html);
  W.lastWords = scene.words || 0;
  updateFoot();
  writeNow();
  heatButton();
  refreshMarks();
  renderPanel();
  $$('.t-scene').forEach(a => a.classList.toggle('on', a.dataset.scene === id));
}

// Banter / Slow burn / Steamy, from the toolbar, the AI tab or the shortcuts
// (Ctrl+Shift+B slow burn, Ctrl+Shift+H steamy). Only the model changes: the scene's beats,
// POV voice, Codex and story so far all go to the AI exactly as before.
const MOODS = { draft: 'Banter', slow: 'Slow burn', romance: '💕 Romance', spicy: '🔥 Steamy', action: '⚔ Action', dark: '🖤 Dark' };
const moodOf = scene => scene?.spicy ? 'spicy' : scene?.slow ? 'slow' : scene?.romance ? 'romance' : scene?.action ? 'action' : scene?.dark ? 'dark' : 'draft';
function heatButton() {
  const b = $('#heat-btn');
  if (!b || !W) return;
  const m = moodOf(cur().scene);
  b.classList.toggle('on', m === 'spicy');
  b.classList.toggle('slow', m === 'slow');
  b.classList.toggle('action', m === 'action');
  b.classList.toggle('dark', m === 'dark');
  b.classList.toggle('romance', m === 'romance');
  b.innerHTML = m === 'spicy' && isGroupScene(W.p, cur().scene) ? '🔥 Steamy · group' : MOODS[m];
}
function setMood(mood, { quiet = false, manual = true } = {}) {
  const { scene } = cur();
  if (manual) (W.manualMood ||= {})[scene.id] = true; // your own pick sticks for this scene
  scene.spicy = mood === 'spicy';
  scene.slow = mood === 'slow';
  scene.action = mood === 'action';
  scene.dark = mood === 'dark';
  scene.romance = mood === 'romance';
  touch(W.p);
  heatButton();
  hideMoodTip();
  renderPanel();
  if (quiet) return;
  const task = sceneTask();
  const pick = pickModel(state.settings, task);
  toast(`${task === 'group' ? '🔥 Steamy (group of 4+)' : MOODS[mood]} on${pick ? ` (${pick.model})` : ''}. Your beats and the story so far carry on as they were.`);
}
const nextMood = () => ({ draft: 'slow', slow: 'romance', romance: 'spicy', spicy: 'action', action: 'dark', dark: 'draft' })[moodOf(cur().scene)];

// Setting the mood (AI settings > Which AI does what): reads the beats, your direction and the last
// paragraphs, and switches the AI (Full auto), offers a one-tap switch, or stays quiet (Off).
function moodCheck({ direction = '' } = {}) {
  const mode = autoMode();
  if (mode === 'off' || !W) return;
  const { scene } = cur();
  const r = readMood({ beats: scene.summary || '', direction, recent: $('#editor')?.innerText || '' });
  const now = moodOf(scene);
  if (!r || r.mood === now) { hideMoodTip(); return; }
  W.moodNo ||= {};
  if (W.moodNo[scene.id + ':' + r.mood]) return;
  if (W.manualMood?.[scene.id]) return; // you picked the mode for this scene yourself
  if (mode === 'auto') {
    setMood(r.mood, { quiet: true, manual: false });
    const pick = pickModel(state.settings, r.mood);
    toast(`The mood changed, so ${MOOD_NAMES[r.mood]} is on${pick ? ` (${pick.model})` : ''}. Your beats and the story so far carry on.`);
    return;
  }
  const tip = $('#mood-tip');
  if (!tip) return;
  tip.dataset.mood = r.mood;
  tip.innerHTML = `<span>${r.mood === 'spicy' ? 'This is heating up.' : r.mood === 'slow' ? 'This reads like slow burn.' : r.mood === 'action' ? 'A fight is starting.' : r.mood === 'dark' ? 'This is turning dark.' : r.mood === 'romance' ? 'This is an emotional moment.' : 'This part reads like banter.'} Switch the AI to <b>${MOOD_NAMES[r.mood]}</b>?</span>
    <button class="btn btn-gold sm" data-mood-tip="yes">Switch to ${MOOD_NAMES[r.mood]}</button><button class="btn-ghost label" data-mood-tip="no">Not now</button>`;
  tip.hidden = false;
}
function hideMoodTip() { const t = $('#mood-tip'); if (t) t.hidden = true; }

function updateFoot() {
  const { scene, chapter } = cur();
  const chWords = chapter.scenes.reduce((n, s) => n + (s.words || 0), 0);
  $('#editor-foot').innerHTML = `<span>${fmt(scene.words)} words in this scene · ${fmt(chWords)} in the chapter</span>${balanceButton()}`;
}

let markTimer, panelTimer;
function refreshMarks() {
  if (!W || !$("#editor")) return;
  markBrackets();
  if (state.ui.noHighlight) { clearHighlights(); W.ranges = []; return; }
  W.ranges = highlightEditor($('#editor'), W.p.codex);
}

const VAGUE_RE = /\b(the thing|a thing|things?|stuff|something|whatever|kinda|sorta|kind of|sort of)\b/gi;

function markBrackets() {
  if (!('highlights' in CSS)) return;
  const ranges = [];
  const walker = document.createTreeWalker($('#editor'), NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    for (const m of node.nodeValue.matchAll(BRACKET_RE)) {
      const r = new Range(); r.setStart(node, m.index); r.setEnd(node, m.index + m[0].length); ranges.push(r);
    }
  }
  if (ranges.length) CSS.highlights.set('bracket-note', new Highlight(...ranges)); else CSS.highlights.delete('bracket-note');
  const vague = [];
  const w2 = document.createTreeWalker($('#editor'), NodeFilter.SHOW_TEXT);
  while ((node = w2.nextNode())) {
    for (const m of node.nodeValue.matchAll(VAGUE_RE)) {
      const r = new Range(); r.setStart(node, m.index); r.setEnd(node, m.index + m[0].length); vague.push(r);
    }
  }
  if (vague.length) CSS.highlights.set('vague-word', new Highlight(...vague)); else CSS.highlights.delete('vague-word');
  W.vague = vague.length;
  const b = $('[data-cmd="ai-brackets"] b');
  if (b) b.textContent = ranges.length ? `Do [notes] (${ranges.length})` : 'Do [notes]';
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
  writeNow();
  clearTimeout(markTimer); markTimer = setTimeout(refreshMarks, 250);
  clearTimeout(panelTimer); panelTimer = setTimeout(() => {
    if (!W) return;
    if (['codex', 'voice'].includes(state.ui.rightTab) && !W.busy) renderPanel();
    const meta = $(`.t-scene[data-scene="${scene.id}"] .t-meta`);
    if (meta) { const pov = W.p.codex.find(e => e.id === scene.pov); meta.textContent = `${pov ? pov.name.split(' ')[0] + ' · ' : ''}${fmt(words)}`; }
    const g = $('.goal b'); if (g) g.textContent = fmt(W.p.history[new Date().toISOString().slice(0, 10)] || 0);
  }, 700);
  clearTimeout(W.moodTimer); W.moodTimer = setTimeout(() => { if (W && !W.busy && autoMode() === 'suggest') moodCheck(); }, 4000);
}

const toHtml = text => text.trim().split(/\n\s*\n|\n/).filter(Boolean).map(t => `<p>${esc(t.trim())}</p>`).join('');

function insertAtEnd(text) {
  const ed = $('#editor');
  const html = toHtml(text);
  ed.insertAdjacentHTML('beforeend', html);
  onEditorInput();
  refreshMarks();
}

function replaceRange(range, text) {
  const ed = $('#editor');
  if (!range || !ed.contains(range.commonAncestorContainer)) return insertAtEnd(text);
  // Without the paragraph edge a triple-click also takes, or the next paragraph would be pulled into this one.
  range = tighten(range, ed) || range;
  ed.focus();
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  const lines = text.trim().split(/\n+/).map(x => x.trim()).filter(Boolean);
  // One step for Ctrl+Z, whatever the number of paragraphs.
  if (lines.length > 1) document.execCommand('insertHTML', false, lines.map(x => `<p>${esc(x)}</p>`).join(''));
  else document.execCommand('insertText', false, lines[0] || '');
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
  else if (tab === 'check') body.innerHTML = checkPanel(W.p, W.sceneId);
  heatButton();
}

function scenePanel() {
  const { scene, chapter } = cur();
  const idx = chapter.scenes.indexOf(scene);
  return `
    <div class="pblock">
      <label class="lbl">Point of view</label>
      <p class="muted small help">Whose eyes is this scene seen through? Bookmagic checks the scene sounds like them.</p>
      <select class="field" data-scene-field="pov">${tellerOptions(W.p, scene.pov, esc)}</select>
      ${W.p.codex.some(e => e.type === 'character') ? '' : `<p class="muted small">Add characters in the <a href="#/b/${W.p.id}/codex">Codex</a> to set a POV.</p>`}
      <label class="lbl">Status</label>
      <p class="muted small help">How finished is it? Just for you to keep track.</p>
      <div class="seg">${SCENE_STATUSES.map(s => `<button class="${scene.status === s ? 'on' : ''}" data-status="${s}">${s}</button>`).join('')}</div>
      <label class="lbl">Summary and beats <button class="link-btn" data-ai="summary" title="Write the summary from the scene text">Summarise</button></label>
      <p class="muted small help">A few lines on what happens. It shows on your Plan, and the AI follows it when it helps you write.</p>
      <textarea class="field" rows="6" data-scene-field="summary" placeholder="e.g. Mara meets the clerk at the dock and decides she doesn't like him.">${esc(scene.summary)}</textarea>
      <label class="check small"><input type="checkbox" data-scene-spicy ${scene.spicy ? 'checked' : ''}> Steamy scene <span class="muted">(writes with your Steamy model, and the Spice check compares these for repeated moves)</span></label>
    </div>
    <div class="pblock row-actions">
      <button class="btn btn-outline sm" data-scene-move="-1" ${idx === 0 ? 'disabled' : ''}>Move up</button>
      <button class="btn btn-outline sm" data-scene-move="1" ${idx === chapter.scenes.length - 1 ? 'disabled' : ''}>Move down</button>
      <button class="btn btn-outline sm" data-scene-new>New scene after</button>
      <button class="btn-ghost label danger" data-scene-del>Delete scene</button>
    </div>
    ${versionsBlock(scene)}`;
}

function versionsBlock(scene) {
  const vs = sceneVersions(W.p, scene.id);
  if (!vs.length && !scene.prevHtml) return '';
  return `
    <div class="pblock versions">
      <label class="lbl">This scene in earlier drafts</label>
      ${scene.prevHtml != null ? '<button class="btn btn-outline sm" data-unrestore>Put back what I had</button>' : ''}
      ${vs.map((v, i) => `
        <details class="before">
          <summary class="small">${esc(v.draft)} <span class="muted">· ${fmt(v.words)} words · ${new Date(v.date).toLocaleDateString()}</span></summary>
          <div class="small version-text">${cleanHtml(v.html)}</div>
          <button class="btn btn-outline sm" data-restore="${i}">Use this version</button>
        </details>`).join('')}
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
  if (!pick) return `<div class="hint velvet small"><div>No AI connected yet. <a href="#/settings">Connect Groq, OpenRouter or another provider</a> with your own key.</div></div>`;
  return `<p class="muted small model-line">Using <b>${esc(pick.model)}</b> on ${esc(providerById(pick.provider).name)} · <a href="#/settings">change</a></p>`;
}

// Story vs Steamy: each scene writes with the Story model, or the Steamy model when marked steamy.
function sceneTask() {
  const m = moodOf(cur()?.scene);
  return m === 'spicy' && W && isGroupScene(W.p, cur().scene) ? 'group' : m;
}

function modelChoices(task) {
  const s = state.settings;
  const chosen = s.tasks[task] || {};
  const label = pk => pk ? `${esc(pk.model)}` : 'none';
  const auto = task !== 'draft' && !(chosen.provider && chosen.model) ? pickModel(s, task) : null;
  const first = `<option value="">Automatic${auto ? ` (${label(auto)})` : ''}</option>`;
  let html = '', uncensored = '';
  PROVIDERS.filter(p => isConnected(p, s)).forEach(p => {
    const models = modelsFor(p, s);
    if (!models.length) return;
    const rows = models.map(m => ({ m, goods: badgesFor(p, m) })).map(r => ({ ...r, top: bestFor(r.goods, task) }));
    rows.sort((a, b) => b.top - a.top);
    const option = ({ m, goods, top }) => {
      const v = `${p.id}::${m.id}`;
      const badges = badgeText(goods) || (m.tags?.includes('spicy') ? '🔞' : '');
      return `<option value="${esc(v)}" ${chosen.provider === p.id && chosen.model === m.id ? 'selected' : ''}>${top ? '★ ' : ''}${badges ? badges + ' ' : ''}${esc(m.label)}</option>`;
    };
    const [free, rest] = splitUncensored(rows, task);
    if (free.length) uncensored += `<optgroup label="🔓 Uncensored, on ${esc(p.name)}">${free.map(option).join('')}</optgroup>`;
    if (rest.length) html += `<optgroup label="${esc(p.name)}">${rest.map(option).join('')}</optgroup>`;
  });
  return first + uncensored + html;
}

// Who's where: for group scenes, where each person is and how their bodies are placed.
function stagingBox() {
  const { scene } = cur();
  const cast = sceneCast(W.p, scene);
  const st = scene.staging || [];
  const val = n => esc(st.find(x => x.name.toLowerCase() === n.toLowerCase())?.where || '');
  const group = cast.length >= GROUP_SIZE;
  if (sceneTask() === 'dark') return `<div class="staging" id="staging">
      <label class="lbl">Who's where <span class="muted">(optional: where they are, who holds the power, their state of mind)</span></label>
      ${cast.map(n => `<div class="stage-row"><span>${esc(n)}</span><input class="field sm" data-stage="${esc(n)}" value="${val(n)}" placeholder="e.g. tied to the chair, refusing to talk, terrified but hiding it"></div>`).join('')}
      <div class="stage-row"><input class="field sm" data-stage-new placeholder="Someone else? Type a name, press Enter"></div>
    </div>`;
  if (sceneTask() === 'action') return `<div class="staging" id="staging">
      <label class="lbl">Who's where in the fight <span class="muted">(optional: position, weapon, injuries, how tired)</span></label>
      ${cast.map(n => `<div class="stage-row"><span>${esc(n)}</span><input class="field sm" data-stage="${esc(n)}" value="${val(n)}" placeholder="e.g. on the stairs, knife in left hand, cut over the eye"></div>`).join('')}
      <div class="stage-row"><input class="field sm" data-stage-new placeholder="Someone else (an attacker, a guard)? Type a name, press Enter"></div>
    </div>`;
  return `<div class="staging ${W.stagingAsk === scene.id ? 'ask' : ''}" id="staging">
      <label class="lbl">Who's where ${group ? `<span class="muted">(${cast.length} people: group scene)</span>` : `<span class="muted">(${cast.length} in this scene; ${GROUP_SIZE}+ switches to the Group model)</span>`}</label>
      ${W.stagingAsk === scene.id ? '<p class="small"><b>Before writing:</b> tell the AI where everyone is and how they\'re positioned, so nobody gets lost. Leave any blank and press Write again to go anyway.</p>' : ''}
      ${cast.map(n => `<div class="stage-row"><span>${esc(n)}</span><input class="field sm" data-stage="${esc(n)}" value="${val(n)}" placeholder="e.g. on the bed behind her, hands on her hips"></div>`).join('')}
      <div class="stage-row"><input class="field sm" data-stage-new placeholder="Someone else? Type a name, press Enter"></div>
    </div>`;
}
function setStage(name, where) {
  const { scene } = cur();
  scene.staging ||= [];
  const row = scene.staging.find(x => x.name.toLowerCase() === name.toLowerCase());
  if (row) row.where = where; else scene.staging.push({ name, where });
  touch(W.p);
}
// Group scene with people not placed yet: ask once before writing.
function needsStaging() {
  const { scene } = cur();
  if (sceneTask() !== 'group' || W.stagingAsk === scene.id) return false;
  const st = scene.staging || [];
  const missing = sceneCast(W.p, scene).filter(n => !st.find(x => x.name.toLowerCase() === n.toLowerCase() && x.where));
  if (!missing.length) return false;
  W.stagingAsk = scene.id;
  state.ui.rightTab = 'ai'; renderPanel();
  $('#staging')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  toast(`Group scene: where are ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ' and the others' : ''}? Fill in Who's where, then press Write again.`);
  return true;
}

function modeSwitch() {
  const task = sceneTask();
  const pick = pickModel(state.settings, task);
  if (!pick) return modelLine('draft');
  const label = { draft: 'Story model', slow: 'Slow burn model', romance: 'Romance & emotion model', spicy: 'Steamy model', group: 'Group steamy model (4+ people)', action: 'Action model', dark: 'Dark & psychological model' }[task];
  const note = { draft: 'Flip to Slow burn for the longing and tension, or Steamy when it heats up.', slow: 'Slow burn is on for this scene: lingering looks, tension, almost-touches.', romance: 'Romance is on for this scene: confessions, jealousy, aftercare and the moments that make a reader fall for him, written all the way through.', spicy: `Steamy is on for this scene. With ${GROUP_SIZE} or more people in it, the Group model takes over.`, group: 'Steamy is on, and with 4 or more people the Group model writes it, keeping track of who is where.', action: 'Action is on for this scene: blow by blow, with every position, weapon and injury tracked.', dark: 'Dark is on for this scene: dread, power and what it does to the mind, with the aftermath carried forward.' }[task];
  return `<div class="mode-switch">
      <div class="seg sm" role="group" aria-label="Writing mode">
        <button class="${task === 'draft' ? 'on' : ''}" data-mode-set="draft" title="Use your Story model for banter, plot and everyday scenes">Story &amp; banter</button>
        <button class="${task === 'slow' ? 'on' : ''}" data-mode-set="slow" title="Use your Slow burn model for tension and longing (Ctrl+Shift+B)">Slow burn</button>
        <button class="${task === 'romance' ? 'on' : ''}" data-mode-set="romance" title="Use your Romance model for confessions, jealousy, aftercare and book-boyfriend moments (Ctrl+Shift+L)">💕 Romance</button>
        <button class="${task === 'action' ? 'on' : ''}" data-mode-set="action" title="Use your Action model for fights, chases and danger (Ctrl+Shift+F)">⚔ Action</button>
        <button class="${task === 'dark' ? 'on' : ''}" data-mode-set="dark" title="Use your Dark model for torture, captivity and psychological drama (Ctrl+Shift+K)">🖤 Dark</button>
        <button class="${task === 'spicy' || task === 'group' ? 'on' : ''}" data-mode-set="spicy" title="Use your Steamy model for this scene (Ctrl+Shift+H)">🔥 Steamy</button>
      </div>
      ${autoMode() !== 'off' && W.manualMood?.[cur().scene.id] ? `<p class="small muted">You picked this mode yourself, so Setting the mood leaves this scene alone. <button class="link-btn" data-mood-free>↺ Let it pick again</button></p>` : ''}
      <label class="lbl">${label}</label>
      <select class="field sm" data-mode-model="${task}">${modelChoices(task)}</select>
      ${task === 'spicy' || task === 'group' || task === 'action' || task === 'dark' ? stagingBox() : ''}
      <p class="muted small model-line">Writing with <b>${esc(pick.model)}</b> on ${esc(providerById(pick.provider).name)}. ${note} Switch any time, even halfway through a scene: the toolbar button, Ctrl+Shift+B for Slow burn, Ctrl+Shift+L for Romance, Ctrl+Shift+H for Steamy, Ctrl+Shift+F for Action or Ctrl+Shift+K for Dark. Only the model changes, your beats and the story so far carry on.</p>
    </div>`;
}

function aiPanel() {
  const { scene } = cur();
  const empty = !htmlToText(scene.html);
  return `
    ${sayPanel()}
    ${wordPanel()}
    <div class="pblock">
      ${modeSwitch()}
      <label class="lbl">Continue the scene</label>
      <div class="ai-row">
        <select class="field sm" id="ai-words"><option value="120">~120 words</option><option value="250" selected>~250 words</option><option value="500">~500 words</option></select>
        <button class="btn btn-gold sm" data-ai="continue">Continue</button>
      </div>
      <input class="field" id="ai-direction" placeholder="Optional direction, e.g. 'she lies about the lantern'">
      ${empty ? `<button class="btn btn-outline sm wide" data-ai="beats" ${scene.summary ? '' : 'disabled title="Add a summary in the Scene tab first"'}>Write this scene from its beats</button>` : ''}
      <div ${fold('ai-rewrite')}><label class="lbl">Rewrite a passage</label>
      <p class="muted small">Select text in the editor, then pick how to rewrite it. If the AI barely changes it, Bookmagic makes it try again.</p>
      <div class="chips-row">${Object.entries(REWRITE_MODES).map(([m, v]) => `<button class="chip-btn" data-ai="rewrite" data-mode="${m}">${v.label}</button>`).join('')}</div>
      <div class="ai-row"><input class="field" id="ai-custom" placeholder="Or say what to do, e.g. make her flirt back"><button class="btn btn-outline sm" data-ai="rewrite" data-mode="custom">Go</button></div>
      </div><div ${fold('ai-brackets')}><label class="lbl">[Bracket] notes</label>
      <p class="muted small">Type notes like <code>[make him angrier]</code> right after any line in the scene. Then press one button and every note is carried out at once, keeping the whole scene consistent.</p>
      <button class="btn btn-outline sm" data-ai="brackets">Do all [notes] in this scene</button>
      </div><div ${fold('ai-polish')}><label class="lbl">✏ Final polish</label>
      <p class="muted small">When a scene is finished: a light line edit for word choice, rhythm and repeated words, using your Final polish model. What happens and how it sounds stay the same. To polish one passage, select it and press ✏ Final polish above.</p>
      <button class="btn btn-outline sm" data-ai="polish-scene">✏ Polish this scene</button></div>
    </div>
    ${fixPanel()}
    <div class="pblock ai-out ${W.output || W.busy ? '' : 'hidden'}" id="ai-out">
      <div class="label small gold">${W.outputMode === 'whole' && W.lastPrompt?.task === 'polish' ? 'Polished scene' : { rewrite: 'Rewrite', whole: 'Whole scene with your notes done', continue: 'Draft', say: 'Your moment, written' }[W.outputMode] || 'Draft'} ${W.busy ? '<span class="pulse">writing…</span>' : ''}</div>
      ${W.outputMode === 'rewrite' && W.original ? `<details class="before"><summary class="small muted">Show the original</summary><p class="small muted">${esc(W.original)}</p></details>` : ''}
      ${W.retried ? '<p class="small gold">The first try barely changed anything, so Bookmagic asked again.</p>' : ''}
      ${W.outputMode === 'whole' && W.lastPrompt?.task === 'polish' && W.original && W.output && !W.busy ? `<p class="small gold">✏ Polish changed about ${Math.max(1, Math.round((1 - sameness(W.original, W.output)) * 100))}% of the wording. The events and voice stay the same.</p>` : ''}
      <div class="ai-text" id="ai-text">${paras(W.output)}</div>
      ${!W.busy ? driftGuard() + flowGuard() : ''}
      <div class="row-actions">
        ${W.busy ? '<button class="btn btn-outline sm" data-ai="stop">Stop</button>' : `
          <button class="btn btn-gold sm" data-ai="accept">${W.outputMode === 'rewrite' ? 'Replace selection' : W.outputMode === 'whole' ? 'Replace the scene' : 'Insert at end'}</button>
          <button class="btn btn-outline sm" data-ai="retry">Try again</button>
          <button class="btn-ghost label" data-ai="discard">Discard</button>`}
      </div>
    </div>`;
}

// Free check on every draft: does the new text still sound like the POV character? Runs on this device, no credits.
function driftGuard() {
  if (!W.output || W.outputMode === 'rewrite') return '';
  const pov = W.p.codex.find(e => e.id === cur().scene.pov);
  if (!pov || countWords(W.output) < 60) return '';
  const q = quickCheck({ character: pov, text: W.output, corrections: W.p.corrections, others: W.p.codex.filter(e => e.type === 'character') });
  if (q.score == null) return '';
  const ok = q.score >= 65;
  return `<p class="small drift ${ok ? 'good' : 'bad'}">${ok ? '✓' : '!'} Sounds like ${esc(pov.name)}: ${q.score}%. ${ok ? 'The voice holds.' : 'This has drifted. Press Try again, or use "In POV voice" after inserting.'}</p>`;
}

// Free check after an AI handoff: does the new text read like the scene it continues? Same device-side stylometry, no credits.
function flowGuard() {
  if (!W.handoff || !W.output || countWords(W.output) < 60) return '';
  const before = htmlToText(cur().scene.html).slice(-2500);
  if (countWords(before) < 80) return '';
  const q = compare(before, W.output, 'the scene so far');
  const ok = q.score >= 65;
  const name = m => ({ ...MOOD_NAMES, group: '🔥 Steamy group', chat: 'Banter' })[m] || m || 'the last AI';
  return `<p class="small drift ${ok ? 'good' : 'bad'}">${ok ? '✓' : '!'} Hand-off from ${esc(name(W.handoff.from))} to ${esc(name(W.handoff.to))}: flows on from the scene ${q.score}%. ${ok ? 'No seam.' : esc(q.notes[0]?.text || 'The rhythm changed.') + ' Press Try again for a smoother join.'}</p>`;
}

// ---------- say it for me ----------
function sayPanel() {
  const s = W.say || {};
  const qs = s.questions || [];
  return `
    <div class="pblock say" ${fold('ai-say')}>
      <label class="lbl">Say it for me</label>
      <p class="muted small">Describe the moment however it comes out. "He does the thing with her hair and she gets all flustered" is fine. The AI asks a couple of quick questions with answers to tap, then writes it in your style.</p>
      <textarea class="field" id="say-in" rows="3" placeholder="What do you see happening?">${esc(s.idea || '')}</textarea>
      <div class="ai-row">
        <button class="btn btn-gold sm" data-ai="say-ask" ${s.busy ? 'disabled' : ''}>${s.busy === 'ask' ? 'Thinking…' : 'Help me write it'}</button>
        <button class="btn-ghost label" data-ai="say-write" title="Skip the questions">Just write it</button>
      </div>
      ${s.meaning ? `<p class="small say-meaning"><span class="muted">I think you mean:</span> ${esc(s.meaning)}</p>` : ''}
      ${qs.map((q, i) => `
        <div class="say-q">
          <p class="small"><b>${esc(q.q)}</b></p>
          <div class="chips-row">${(q.options || []).map((o, j) => `<button class="chip-btn ${q.pick === j ? 'on' : ''}" data-ai="say-pick" data-q="${i}" data-o="${j}">${esc(o)}</button>`).join('')}</div>
          <input class="field sm say-other" data-q="${i}" placeholder="Or in your own words" value="${esc(q.other || '')}">
        </div>`).join('')}
      ${qs.length ? `<button class="btn btn-gold sm" data-ai="say-write">Write it</button>` : ''}
    </div>`;
}

function saveSayInputs() {
  W.say ||= {};
  const i = $('#say-in'); if (i) W.say.idea = i.value.trim();
  document.querySelectorAll('.say-other').forEach(el => { const q = W.say.questions?.[Number(el.dataset.q)]; if (q) q.other = el.value.trim(); });
}

async function sayAsk() {
  saveSayInputs();
  const s = W.say;
  if (!s.idea) { toast('Describe the moment first, however it comes out.'); return; }
  s.busy = 'ask'; renderPanel();
  try {
    const out = await completeText({ settings: state.settings, task: 'chat', maxTokens: 900, ...sayAskPrompt(W.p, W.sceneId, s.idea) });
    const j = parseJsonLoose(out) || {};
    s.meaning = j.meaning || '';
    s.questions = (j.questions || []).slice(0, 3).map(q => ({ q: q.q, options: (q.options || []).slice(0, 4), pick: null, other: '' }));
  } catch (e) { toast(e.message, 'error'); }
  s.busy = null; renderPanel();
}

function sayWrite() {
  saveSayInputs();
  const s = W.say;
  if (!s.idea) { toast('Describe the moment first, however it comes out.'); return; }
  const answers = (s.questions || []).map(q => ({ q: q.q, a: q.other || (q.pick != null ? q.options[q.pick] : '') }));
  return runStream('say', sayWritePrompt(W.p, W.sceneId, s.idea, answers, Number($('#ai-words')?.value || 300)));
}

// ---------- find the word ----------
function wordPanel() {
  const w = W.word;
  if (!w) return '';
  return `
    <div class="pblock word" id="word">
      <div class="row-between"><label class="lbl">Find the word</label><button class="btn-ghost label" data-ai="word-close">Close</button></div>
      <p class="small">Instead of <b>"${esc(w.phrase)}"</b>:</p>
      ${w.busy ? '<p class="small pulse">Finding words…</p>' : `<div class="word-opts">${(w.options || []).map((o, i) => `<button class="word-opt" data-ai="word-use" data-i="${i}"><span>${esc(o.text)}</span><small class="muted">${esc(o.feel || '')}</small></button>`).join('')}</div>`}
      <button class="btn-ghost label" data-ai="word-more">More options</button>
    </div>`;
}

async function findWord() {
  const sel = getSelection();
  const ed = $('#editor');
  const range = sel.rangeCount && ed.contains(sel.getRangeAt(0).commonAncestorContainer) && sel.toString().trim() ? sel.getRangeAt(0).cloneRange() : (W.selRange && W.selRange.toString().trim() ? W.selRange.cloneRange() : W.word?.range);
  if (!range || !range.toString().trim()) { toast('Select a word or a few words in the text first. Dotted words like "thing" and "stuff" are good ones to try.'); return; }
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  const phrase = range.toString().trim();
  const block = range.startContainer.parentElement?.closest('p, div') || ed;
  W.word = { phrase, range, busy: true, options: [] };
  state.ui.rightTab = 'ai'; renderPanel();
  $('#word')?.scrollIntoView({ block: 'start' });
  try {
    const out = await completeText({ settings: state.settings, task: 'chat', maxTokens: 600, ...wordPrompt(W.p, W.sceneId, phrase, block.textContent.slice(0, 1200)) });
    W.word.options = (parseJsonLoose(out)?.options || []).filter(o => o.text).slice(0, 8);
  } catch (e) { toast(e.message, 'error'); }
  if (W.word) { W.word.busy = false; renderPanel(); }
}

function useWord(i) {
  const w = W.word; const o = w?.options[i];
  if (!o) return;
  const ed = $('#editor');
  if (!ed.contains(w.range.commonAncestorContainer)) { toast('That text changed. Select it again.'); return; }
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(w.range);
  ed.focus();
  document.execCommand('insertText', false, o.text);
  W.word = null; onEditorInput(); refreshMarks(); renderPanel();
  toast(`Swapped in "${o.text}".`);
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
      ${q.hits.map(h => `<div class="flag bad"><div><b>Pinned rule broken:</b> "${esc(h.phrase)}" appears ${h.count}×. <span class="muted">(${esc(h.correction)})</span> <button class="link-btn" data-find="${esc(h.phrase)}">Find</button></div></div>`).join('')}
      ${q.notes.map(n => `<div class="flag"><div>${esc(n.text)}</div></div>`).join('')}
      ${q.drift.map(d => `<div class="flag"><div><b>Drifting paragraph (${d.score}%):</b> "${esc(d.text.slice(0, 90))}…" <button class="link-btn" data-find="${esc(d.text.slice(0, 60))}">Find</button></div></div>`).join('')}
    </div>
    <div class="pblock">
      <div class="label small">Deep check · AI line edit</div>
      ${modelLine('voice')}
      <button class="btn btn-gold sm" data-ai="deep" ${W.busy ? 'disabled' : ''} ${pov.voiceSample ? '' : 'disabled title="Add a voice sample first"'}>Run deep voice check</button>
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
const sameness = (a, b) => {
  const A = new Set(a.toLowerCase().match(/[\p{L}']+/gu) || []), B = new Set(b.toLowerCase().match(/[\p{L}']+/gu) || []);
  let n = 0; A.forEach(w => { if (B.has(w)) n++; });
  return n / Math.max(1, Math.max(A.size, B.size));
};

async function runStream(mode, prompt, task = sceneTask(), opts = {}) {
  W.abort?.abort();
  W.retried = !!opts.retried;
  W.abort = new AbortController();
  W.output = '';
  W.outputMode = mode;
  W.busy = mode;
  // Seamless handoff: if another AI or mode wrote the last part of this scene, tell the new one to carry it on invisibly.
  W.handoff = null; W.writer = null;
  const basePrompt = prompt;
  if (mode === 'continue' || mode === 'say') {
    const { scene } = cur();
    const pick = pickModel(state.settings, task);
    W.writer = { task, model: pick?.model || '' };
    const last = scene.lastWriter;
    if (last && htmlToText(scene.html).trim() && (last.task !== task || last.model !== W.writer.model) ) {
      W.handoff = { from: last.task, to: task };
      const m = prompt.messages.at(-1);
      prompt = { ...prompt, messages: [...prompt.messages.slice(0, -1), { ...m, content: m.content + '\n\n' + handoffBlock(last.task, task) }] };
    }
  }
  W.lastPrompt = { mode, prompt: basePrompt, task };
  state.ui.rightTab = 'ai';
  renderPanel();
  $('#ai-out')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  try {
    const request = { settings: state.settings, task, action: mode, ...prompt, signal: W.abort.signal };
    const show = () => { const box = $('#ai-text'); if (box) { box.innerHTML = paras(W.output); box.scrollTop = box.scrollHeight; } };
    if ((task === 'spicy' || task === 'group') && (mode === 'continue' || mode === 'beats')) {
      // Steamy writing: if the AI refuses, a backup writes it, then an uncensored one.
      const mine = W.abort;
      const live = () => W?.abort === mine;
      const r = await writeOrBackup(request, {
        words: 250,
        onText: t => { if (live()) { W.output = t; show(); } },
        onSwitch: (from, to) => { if (live()) toast(`${from.model} would not write this, so ${to.model} is writing it.`); },
      });
      if (live() && W.writer && r.pick) W.writer.model = r.pick.model;
      if (r.refused && live()) toast('No connected AI would write this. Pick one under 🔓 Uncensored for Steamy scenes in AI settings.', 'error');
    } else {
      for await (const t of streamText({ ...request, onPick: k => { if (W?.writer && k) W.writer.model = k.model; } })) { W.output += t; show(); }
    }
  } catch (e) {
    toast(e.message, 'error');
  }
  W.busy = null;
  if (W && mode === 'rewrite' && !opts.retried && W.output && W.original && sameness(W.original, W.output) > (task === 'polish' ? 0.98 : 0.85) && W.retryPrompt) {
    return runStream(mode, W.retryPrompt, task, { retried: true });
  }
  if (W && state.ui.rightTab === 'ai') renderPanel();
}

async function aiAction(el) {
  const kind = el.dataset.ai;
  const p = W.p;
  if (['continue', 'beats', 'rewrite', 'brackets', 'summary', 'deep'].includes(kind) && !pickModel(state.settings, kind === 'deep' ? 'voice' : 'draft')) {
    toast('Connect an AI first, in AI settings.', 'error');
    return;
  }
  // A planned scene that still belongs to somebody who doesn't tell the story goes to somebody who does, before it is written.
  if (['continue', 'beats'].includes(kind)) {
    const moved = settleTeller(p, cur().scene);
    if (moved) { touch(p); renderTree(); renderPanel(); toast(`${moved[0].name} isn't one of your POV characters, so ${moved[1].name} tells this scene. You can change that in the Scene tab.`); }
  }
  if (kind === 'continue') {
    const words = Number($('#ai-words')?.value || 250);
    const instruction = $('#ai-direction')?.value.trim() || '';
    moodCheck({ direction: instruction });
    if (needsStaging()) return;
    return runStream('continue', continuePrompt(p, W.sceneId, { words, instruction }));
  }
  if (kind === 'beats') { moodCheck(); if (needsStaging()) return; return runStream('continue', beatsPrompt(p, W.sceneId)); }
  if (kind === 'rewrite') {
    const sel = getSelection();
    const ed = $('#editor');
    let range = sel.rangeCount && ed.contains(sel.getRangeAt(0).commonAncestorContainer) ? sel.getRangeAt(0) : W.selRange;
    const text = range ? range.toString().trim() : '';
    if (!text) { toast('Select a passage in the editor first.'); return; }
    W.selRange = range.cloneRange();
    W.original = text;
    const custom = el.dataset.mode === 'custom' ? ($('#ai-custom')?.value.trim() || '') : '';
    if (el.dataset.mode === 'custom' && !custom) { toast('Type what you want done first.'); return; }
    const mode = custom ? 'rephrase' : el.dataset.mode;
    W.retryPrompt = rewritePrompt(p, W.sceneId, text, mode, custom, { retry: true });
    return runStream('rewrite', rewritePrompt(p, W.sceneId, text, mode, custom), mode === 'polish' ? 'polish' : sceneTask());
  }
  if (kind === 'polish-scene') {
    const text = $('#editor').innerText.trim();
    if (countWords(text) < 30) { toast('Write some of the scene first.'); return; }
    W.original = text;
    return runStream('whole', polishScenePrompt(p, W.sceneId, text), 'polish');
  }
  if (kind === 'brackets') {
    const text = $('#editor').innerText;
    const n = [...text.matchAll(BRACKET_RE)].length;
    if (!n) { toast('No [notes] found. Type a note in square brackets after a line, like [make this sadder].'); return; }
    W.original = '';
    return runStream('whole', bracketPrompt(p, W.sceneId, text));
  }
  if (kind === 'say-ask') { if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; } return sayAsk(); }
  if (kind === 'say-write') { if (!pickModel(state.settings, 'draft')) { toast('Connect an AI first, in AI settings.', 'error'); return; } return sayWrite(); }
  if (kind === 'say-pick') { saveSayInputs(); const q = W.say.questions[Number(el.dataset.q)]; const o = Number(el.dataset.o); q.pick = q.pick === o ? null : o; renderPanel(); return; }
  if (kind === 'word-use') return useWord(Number(el.dataset.i));
  if (kind === 'word-more') return findWord();
  if (kind === 'word-close') { W.word = null; renderPanel(); return; }
  if (kind === 'fix-find') return findFixes();
  if (kind === 'fix-apply') return applyFixes();
  if (kind === 'fix-toggle') { const it = W.fix.items[Number(el.dataset.i)]; it.on = !it.on; renderPanel(); return; }
  if (kind === 'fix-close') { W.fix = null; renderPanel(); return; }
  if (kind === 'stop') { W.abort?.abort(); W.busy = null; renderPanel(); return; }
  if (kind === 'retry' && W.lastPrompt) return runStream(W.lastPrompt.mode, W.lastPrompt.prompt, W.lastPrompt.task);
  if (kind === 'discard') { W.output = ''; renderPanel(); return; }
  if (kind === 'accept') {
    if (W.outputMode === 'rewrite') replaceRange(W.selRange, W.output);
    else if (W.outputMode === 'whole') { $('#editor').innerHTML = toHtml(W.output); onEditorInput(); refreshMarks(); }
    else { insertAtEnd(W.output); if (W.writer) { cur().scene.lastWriter = W.writer; touch(W.p); } }
    W.output = ''; W.selRange = null;
    renderPanel();
    toast('Added to your scene.');
    return;
  }
  if (kind === 'summary') {
    const { scene } = cur();
    if (!htmlToText(scene.html)) { toast('Write some of the scene first.'); return; }
    el.textContent = 'Summarising…';
    try {
      scene.summary = (await completeText({ settings: state.settings, task: 'memory', ...summaryPrompt(p, W.sceneId) })).trim();
      touch(p);
      renderPanel();
    } catch (e) { toast(e.message, 'error'); el.textContent = 'Summarise'; }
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

// ---------- fix everywhere ----------
const fixStats = f => f.stats ? `<p class="small muted">Looked through ${f.stats.scenes} scene${f.stats.scenes === 1 ? '' : 's'}. Only the ${f.stats.sent} that mention it went to the AI, in ${f.stats.requests} request${f.stats.requests === 1 ? '' : 's'}, to save your credits.</p>` : '';
function fixPanel() {
  const f = W.fix;
  if (!f) return `<div class="pblock" ${fold('ai-fix')}><label class="lbl">Fix everywhere</label><p class="muted small">Spotted a mistake the AI made, or changed your mind about a detail? Correct it once and Bookmagic finds every place it shows up.</p><button class="btn btn-outline sm" data-cmd="ai-fix">Fix everywhere</button></div>`;
  const on = f.items.filter(i => i.on).length;
  return `
    <div class="pblock fix" id="fix" ${fold('ai-fix')}>
      <div class="row-between"><label class="lbl">Fix everywhere</label><button class="btn-ghost label" data-ai="fix-close">Close</button></div>
      <textarea class="field" id="fix-in" rows="3" placeholder="What's true now? e.g. Callum's eyes are green, not blue. Or: Rosa has never been to the bar before chapter 5.">${esc(f.correction || '')}</textarea>
      <div class="ai-row">
        <select class="field sm" id="fix-scope"><option value="chapter" ${f.scope === 'chapter' ? 'selected' : ''}>This chapter</option><option value="book" ${f.scope === 'book' ? 'selected' : ''}>Whole book</option></select>
        <button class="btn btn-gold sm" data-ai="fix-find" ${f.busy ? 'disabled' : ''}>${f.busy ? esc(f.busy) : 'Find every place'}</button>
      </div>
      <label class="check small"><input type="checkbox" id="fix-remember" ${f.remember ? 'checked' : ''}> Remember this as a story fact, so the AI never repeats the mistake</label>
      ${f.done ? (f.items.length ? `
        ${fixStats(f)}<p class="small">${f.items.length} place${f.items.length === 1 ? '' : 's'} to fix. Untick any you want to keep.</p>
        ${f.items.map((it, i) => `
          <div class="fix-item ${it.on ? '' : 'off'}">
            <label class="check small"><input type="checkbox" data-ai="fix-toggle" data-i="${i}" ${it.on ? 'checked' : ''}> <b>${esc(it.where)}</b></label>
            <p class="small del">${esc(it.find)}</p>
            <p class="small ins">${esc(it.replace)}</p>
            ${it.why ? `<p class="small muted">${esc(it.why)}</p>` : ''}
          </div>`).join('')}
        <button class="btn btn-gold sm" data-ai="fix-apply" ${on ? '' : 'disabled'}>Apply ${on} fix${on === 1 ? '' : 'es'}</button>`
        : fixStats(f) + '<p class="small good">Nothing in that part of the book contradicts it.</p>') : ''}
    </div>`;
}

// Saves credits: only scenes and paragraphs that mention the subject are sent, several scenes per request.
const STOP = new Set('that this with from have has had were was been being they them their there then than what when where which while would could should into onto about after before again just only also very much more most some such your yours ours mine his hers its not nor but and the for are now never ever always still ago once does doing done said says like make made will shall can cant dont didnt isnt wasnt anymore longer'.split(' '));
function fixKeys(p, correction) {
  const keys = new Set();
  for (const w of correction.toLowerCase().match(/[a-z']{4,}/g) || []) if (!STOP.has(w.replace(/'/g, ''))) keys.add(w.replace(/'s$/, '').slice(0, 6));
  for (const e of p.codex) for (const n of [e.name, ...e.aliases]) if (n && correction.toLowerCase().includes(n.toLowerCase())) n.toLowerCase().split(/\s+/).filter(x => x.length > 2).forEach(x => keys.add(x.slice(0, 6)));
  return [...keys];
}
function excerptFor(html, keys) {
  const paras = htmlToText(html).split(/\n+/).map(x => x.trim()).filter(Boolean);
  if (!keys.length) return paras.join('\n\n');
  const keep = new Set();
  paras.forEach((t, i) => { const l = t.toLowerCase(); if (keys.some(k => l.includes(k))) { keep.add(i); if (i + 1 < paras.length) keep.add(i + 1); } });
  return [...keep].sort((a, b) => a - b).map(i => paras[i]).join('\n\n');
}

async function findFixes() {
  const f = W.fix;
  f.correction = $('#fix-in').value.trim();
  f.scope = $('#fix-scope').value;
  f.remember = $('#fix-remember').checked;
  if (!f.correction) { toast('Type the correction first.'); return; }
  if (!pickModel(state.settings, 'voice')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  const { chapter } = cur();
  const keys = fixKeys(W.p, f.correction);
  const all = allScenes(W.p).filter(x => (f.scope === 'book' || x.chapter === chapter) && htmlToText(x.scene.html).length > 20);
  const relevant = all.map((loc, i) => ({ loc, tag: 'S' + (i + 1), where: `${loc.chapter.title} · ${loc.scene.title}`, excerpt: excerptFor(loc.scene.html, keys) })).filter(x => x.excerpt);
  const batches = [];
  let curB = [], size = 0;
  for (const it of relevant) {
    if (curB.length && size + it.excerpt.length > 9000) { batches.push(curB); curB = []; size = 0; }
    curB.push(it); size += it.excerpt.length;
  }
  if (curB.length) batches.push(curB);
  f.items = []; f.done = false;
  f.stats = { scenes: all.length, sent: relevant.length, requests: batches.length };
  for (const [i, batch] of batches.entries()) {
    f.busy = `Checking part ${i + 1} of ${batches.length}…`;
    renderPanel();
    try {
      const out = await completeText({ settings: state.settings, task: 'voice', own: false, maxTokens: 3000, ...fixBatchPrompt(W.p, batch, f.correction) });
      const j = parseJsonLoose(out);
      (j?.edits || []).filter(e => e.find && e.replace && e.find !== e.replace).forEach(e => {
        const it = batch.find(b => b.tag === e.scene && htmlToText(b.loc.scene.html).includes(e.find)) || batch.find(b => htmlToText(b.loc.scene.html).includes(e.find)) || batch.find(b => b.tag === e.scene);
        if (it) f.items.push({ id: uid(), sceneId: it.loc.scene.id, where: it.where, find: e.find, replace: e.replace, why: e.why || '', on: true });
      });
    } catch (e) { toast(e.message, 'error'); break; }
  }
  f.busy = null; f.done = true;
  renderPanel();
}

function replaceInHtml(html, find, replace) {
  const enc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  if (html.includes(enc(find))) return html.replace(enc(find), enc(replace));
  if (html.includes(find)) return html.replace(find, enc(replace));
  // Fall back to the text inside one paragraph.
  const d = document.createElement('template');
  d.innerHTML = html;
  for (const el of d.content.querySelectorAll('p, div')) {
    if (el.textContent.includes(find)) { el.textContent = el.textContent.replace(find, replace); return d.innerHTML; }
  }
  return null;
}

function applyFixes() {
  const f = W.fix;
  let ok = 0, missed = 0;
  f.items.filter(i => i.on).forEach(it => {
    const loc = findScene(W.p, it.sceneId);
    if (!loc) { missed++; return; }
    const next = replaceInHtml(loc.scene.html, it.find, it.replace);
    if (next == null) { missed++; return; }
    loc.scene.html = next;
    loc.scene.words = countWords(htmlToText(next));
    ok++;
  });
  if ($('#fix-remember')?.checked ?? f.remember) {
    W.p.facts ||= [];
    W.p.facts.push({ id: uid(), text: f.correction });
  }
  touch(W.p);
  W.fix = null;
  $('#editor').innerHTML = cleanHtml(cur().scene.html);
  W.lastWords = cur().scene.words;
  updateFoot(); refreshMarks(); renderTree(); renderPanel();
  toast(`${ok} fix${ok === 1 ? '' : 'es'} applied${missed ? `, ${missed} couldn't be found because the text changed` : ''}.${f.remember ? ' Saved as a story fact.' : ''}`);
}

// ---------- events ----------
function bindWrite(main) {
  const ed = $('#editor');
  $('#write-now').addEventListener('click', e => {
    const b = e.target.closest('[data-write-now]');
    if (b) openAutopilot(W.p, W.sceneId, writeHost, { whole: b.dataset.writeNow === 'book' });
  });
  ed.addEventListener('input', onEditorInput);
  ed.addEventListener('paste', e => {
    e.preventDefault();
    const t = e.clipboardData.getData('text/plain');
    const html = t.split(/\n\s*\n/).map(x => `<p>${esc(x).replace(/\n/g, '<br>')}</p>`).join('');
    document.execCommand(t.includes('\n') ? 'insertHTML' : 'insertText', false, t.includes('\n') ? html : t);
  });
  main.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('[data-stage-new]')) {
      const name = e.target.value.trim();
      if (name) { setStage(name, cur().scene.staging?.find(x => x.name === name)?.where || 'in the scene'); renderPanel(); heatButton(); setTimeout(() => $(`[data-stage="${CSS.escape(name)}"]`)?.focus(), 50); }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'h') { e.preventDefault(); setMood(cur().scene.spicy ? 'draft' : 'spicy'); }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'b') { e.preventDefault(); setMood(cur().scene.slow ? 'draft' : 'slow'); }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); setMood(cur().scene.action ? 'draft' : 'action'); }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); setMood(cur().scene.dark ? 'draft' : 'dark'); }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') { e.preventDefault(); setMood(cur().scene.romance ? 'draft' : 'romance'); }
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
    if (!hit || !getSelection().isCollapsed) { pop.hidden = true; return; }
    const rect = hit.range.getBoundingClientRect();
    const col = $('.editor-col').getBoundingClientRect();
    const e2 = hit.entry;
    pop.innerHTML = `<span class="label">${esc(e2.name)}</span><span class="chip">${CODEX_TYPES.find(t => t.id === e2.type).label}</span><p class="small">${esc((e2.description || 'No notes yet.').slice(0, 220))}</p><a class="link-btn" href="#/b/${W.p.id}/codex/${e2.id}">Open in Codex</a>`;
    pop.style.left = Math.max(8, rect.left - col.left) + 'px';
    pop.style.top = (rect.bottom - col.top + $('.editor-col').scrollTop + 8) + 'px';
    pop.hidden = false;
  });

  // Pressing one of these must not lose the highlighted part: it may be what the author wants checked.
  main.addEventListener('mousedown', e => { if (e.target.closest('button[data-check], [data-tools], .tools-menu, [data-ptab]')) e.preventDefault(); });

  main.addEventListener('click', async e => {
    const t = e.target;
    const p = W.p;
    if (t.closest('[data-balance]')) return openBalance(p, cur().chapter.id);
    const tools = $('#tools-menu'), toolsBtn = t.closest('[data-tools]');
    if (tools) { tools.hidden = !(toolsBtn && tools.hidden); $('[data-tools]').setAttribute('aria-expanded', String(!tools.hidden)); }
    if (toolsBtn) return;
    const cmd = t.closest('[data-cmd]')?.dataset.cmd;
    if (cmd) {
      e.preventDefault();
      if (cmd === 'bold' || cmd === 'italic') { ed.focus(); document.execCommand(cmd); onEditorInput(); }
      else if (cmd === 'break') { ed.focus(); document.execCommand('insertHTML', false, '<p class="scene-break">⁂</p><p><br></p>'); onEditorInput(); }
      else if (cmd === 'highlight') { state.ui.noHighlight = !state.ui.noHighlight; t.closest('[data-cmd]').classList.toggle('on', !state.ui.noHighlight); refreshMarks(); }
      else if (cmd === 'focus') { document.body.classList.toggle('focus-mode'); }
      else if (cmd === 'heat') { setMood(nextMood()); }
      else if (cmd === 'read-aloud') { startReading(p, cur().scene, ed); }
      else if (cmd === 'check') { openCheck(); }
      else if (cmd === 'autopilot') { openAutopilot(p, W.sceneId, writeHost); }
      else if (cmd === 'ai-continue') { state.ui.rightTab = 'ai'; renderPanel(); aiAction({ dataset: { ai: 'continue' } }); }
      else if (cmd === 'ai-rewrite') { openFold('ai-rewrite'); state.ui.rightTab = 'ai'; renderPanel(); toast('Pick how to rewrite it on the right.'); }
      else if (cmd === 'ai-word') { findWord(); }
      else if (cmd === 'ai-brackets') { state.ui.rightTab = 'ai'; renderPanel(); aiAction({ dataset: { ai: 'brackets' } }); }
      else if (cmd === 'ai-fix') { openFold('ai-fix'); state.ui.rightTab = 'ai'; W.fix ||= { items: [], remember: true, scope: 'chapter' }; renderPanel(); setTimeout(() => { $('#fix-in')?.focus(); $('#fix-in')?.scrollIntoView({ block: 'center' }); }, 50); }
      return;
    }
    if (t.closest('[data-welcome-done]')) { p.welcome = false; touch(p); renderWelcome(); return; }
    if (await handleHowClick(e, renderWelcome)) return;
    const ptab = t.closest('[data-ptab]');
    if (ptab) { state.ui.rightTab = ptab.dataset.ptab; renderPanel(); return; }
    const chk = t.closest('[data-check]');
    if (chk) return handleCheckClick(chk, p, checkHost);
    const ai = t.closest('[data-ai]');
    if (ai) { if (ai.type !== 'checkbox') e.preventDefault(); return aiAction(ai); }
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
    const mt = t.closest('[data-mood-tip]');
    if (mt) {
      const m = $('#mood-tip').dataset.mood;
      if (mt.dataset.moodTip === 'yes') setMood(m, { manual: false });
      else { (W.moodNo ||= {})[W.sceneId + ':' + m] = true; }
      hideMoodTip(); return;
    }
    if (t.closest('[data-mood-free]')) { delete W.manualMood?.[cur().scene.id]; moodCheck(); renderPanel(); toast('Setting the mood will pick for this scene again.'); return; }
    const ms = t.closest('[data-mode-set]');
    if (ms) { setMood(ms.dataset.modeSet, { quiet: true }); return; }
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
      s.pov = scene.pov; if (scene.povOk) s.povOk = true;
      chapter.scenes.splice(chapter.scenes.indexOf(scene) + 1, 0, s);
      touch(p); go(`#/b/${p.id}/write/${s.id}`); return;
    }
    if (t.closest('[data-unrestore]')) {
      const sc = cur().scene; const back = sc.prevHtml; delete sc.prevHtml;
      ed.innerHTML = cleanHtml(back); onEditorInput(); refreshMarks(); renderPanel(); toast('Put back the text you had.'); return;
    }
    const rs = t.closest('[data-restore]');
    if (rs) {
      const v = sceneVersions(p, cur().scene.id)[Number(rs.dataset.restore)];
      if (!v) return;
      cur().scene.prevHtml = cur().scene.html;
      ed.innerHTML = cleanHtml(v.html); onEditorInput(); refreshMarks(); renderPanel();
      toast(`Brought back the ${v.draft} version of this scene. Changed your mind? Press "Put back what I had" under the Scene tab.`);
      return;
    }
    if (t.closest('[data-scene-del]')) {
      const { chapter, scene } = cur();
      if (!confirm(`Delete the scene "${scene.title}"? This cannot be undone.`)) return;
      chapter.scenes.splice(chapter.scenes.indexOf(scene), 1);
      touch(p, { now: true }); go(`#/b/${p.id}/write`); return;
    }
    if (handleSplitClick(e, p, renderTree)) return;
    const tree = t.closest('[data-tree]');
    if (tree) {
      e.preventDefault();
      const id = tree.dataset.id;
      const op = tree.dataset.tree;
      if (op === 'add-act') { const a = addAct(p); touch(p); return go(`#/b/${p.id}/write/${a.chapters[0].scenes[0].id}`); }
      if (op === 'add-end') { const c = addEnd(p, id); if (!c) return; touch(p); return go(`#/b/${p.id}/write/${c.scenes[0].id}`); }
      if (op === 'add-chapter') { openFold(`tree:${id}`); const a = p.acts.find(a => a.id === id); const c = addChapter(p, a); touch(p); return go(`#/b/${p.id}/write/${c.scenes[0].id}`); }
      if (op === 'add-scene') { openFold(`tree:${id}`); const { chapter } = findChapter(p, id); const s = newScene(`Scene ${chapter.scenes.length + 1}`); chapter.scenes.push(s); touch(p); return go(`#/b/${p.id}/write/${s.id}`); }
      if (op === 'up-act') { const i = p.acts.findIndex(a => a.id === id); keepNumbers(p, () => { [p.acts[i - 1], p.acts[i]] = [p.acts[i], p.acts[i - 1]]; pinEnds(p); }); touch(p); return renderTree(); }
      if (op === 'up-chapter') { const { act, chapter } = findChapter(p, id); const i = act.chapters.indexOf(chapter); keepNumbers(p, () => { keepMark(p, chapter); [act.chapters[i - 1], act.chapters[i]] = [act.chapters[i], act.chapters[i - 1]]; pinEnds(p); }); touch(p); return renderTree(); }
      if (op === 'del-act') {
        if (p.acts.length === 1) { toast('A book needs at least one act.'); return; }
        const a = p.acts.find(a => a.id === id);
        if (!confirm(`Delete "${a.title}" and everything in it? This cannot be undone.`)) return;
        keepNumbers(p, () => { passMark(p, a.chapters); p.acts.splice(p.acts.indexOf(a), 1); }); touch(p, { now: true }); return go(`#/b/${p.id}/write`);
      }
      if (op === 'del-chapter') {
        if (!deleteChapter(p, findChapter(p, id).chapter)) return;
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
    const done = () => { obj.title = inp.value.trim() || obj.title; if (el.dataset.rename === 'chapter') kindFromName(p, obj); touch(p); renderTree(); openSceneHeadOnly(); };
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
    if (e.target.dataset.stage) { setStage(e.target.dataset.stage, e.target.value.trim()); heatButton(); }
    const f = e.target.dataset.sceneField;
    if (f) {
      if (f === 'pov') chooseTeller(p, cur().scene, e.target.value); else cur().scene[f] = e.target.value;
      touch(p);
      if (f === 'pov') { renderTree(); W.deep = null; }
      if (f === 'summary') writeNow();
    }
  });
  main.addEventListener('change', e => {
    if (e.target.dataset.sceneField === 'pov') renderPanel();
    if (e.target.matches('[data-scene-spicy]')) { cur().scene.spicy = e.target.checked; if (e.target.checked) { cur().scene.slow = false; cur().scene.action = false; cur().scene.dark = false; cur().scene.romance = false; } touch(W.p); heatButton(); }
    if (e.target.matches('[data-mode-model]')) {
      const [provider, ...rest] = e.target.value.split('::');
      state.settings.tasks[e.target.dataset.modeModel] = { provider: provider || '', model: rest.join('::') || '' };
      persistSettings();
      renderPanel();
    }
  });
}

function openSceneHeadOnly() {
  const { act, chapter } = cur();
  const c = $('.crumbs');
  if (c) c.innerHTML = `${esc(act.title)}  ${esc(chapter.title)}${chapterDateLabel(W.p, chapter.id) ? `  📅 ${esc(chapterDateLabel(W.p, chapter.id))}` : ''}`;
}
