// Style Guide: the book's house rules, chapter formula, writing style, uploaded style sources,
// an AI-built style sheet and remembered story facts. All of it goes into every AI request,
// which is what keeps the writing from drifting between chapters.
import { state, $, esc, touch, toast } from './app.js';
import { uid, countWords } from './store.js';
import { completeText, pickModel } from './ai.js';
import { genreText, narrationText } from './setup.js';
import { howBox, handleHowClick } from './help.js';
import { fileToText, ACCEPT } from './extract.js';
import { relevant } from './focus.js';
import { htmlToText, chapterName } from './store.js';
import { chaptersOf } from './relations.js';
import { parseJsonLoose } from './ai.js';

// How a high-end novel reads: action, thought and feeling in the same breath, never in blocks.
export const BLEND = `BLENDED PROSE (this is how a high-end novel reads; it matters in every paragraph):
- Never write in blocks: not a paragraph of action, then a paragraph of inner thought, then a paragraph of feeling. Weave them together in the same breath.
- A gesture carries the thought behind it. A line of dialogue is followed by the body's reaction and the meaning the POV character reads into it. A sensation pulls up a memory, a want or a fear, in the same sentence or the next.
- Inner thought is short and close, in the narrator's own voice (free indirect thought, not "she thought" or "she wondered"), threaded between beats of action and dialogue.
- Almost every paragraph holds at least two of: what happens, what the POV character feels in the body, what they think or want. Vary the mix so it never becomes a pattern.
- Dialogue is never a bare script: tag it with action, reaction or subtext, not with adverbs.`;

export const MUST_SUGGESTIONS = `The plot moves forward: something has changed by the end of the chapter.
At least one relationship layer moves: connection, tension or conflict.
A small, specific moment of connection between her and a love interest (a look, a tease, a protective act, an almost-touch).
Her inner thoughts and feelings are woven into the action, never in separate blocks.
At least one strong sensory anchor in every scene.
It ends on a hook, a question or heat.`;

export function blendBlock(p) { return ensureStyle(p).blend === false ? '' : BLEND; }
import { wholeBook } from './prompts.js';
import { tasteBlock, marksForSheet, markCard, handleMarkClick, ensureMarks, renderReader, LOVE_MAX } from './taste.js';
import { laddersCard, handleLadderClick, handleLadderChange } from './ladder.js';
import { fold, foldAll } from './fold.js';
import { huntCard, handleHuntClick, handleHuntInput, forgetSource } from './hunt.js';
import { rulesCard, miniBar, markedBox, startMarks, refreshRules, handleRulesClick } from './rulecheck.js';

export function ensureStyle(p) {
  p.style ||= { houseRules: '', formula: '', writing: '', sources: [], sheet: '', sheetDate: 0 };
  p.facts ||= [];
  return p.style;
}

// Every uploaded book is an example unless the author unticks it.
export const isSample = x => !x.sampleOff;
// A piece of a book from about this far in, starting at a paragraph. The very start of a file is usually the title
// page and copyright, which teach nothing about style. A short sample is read from its start.
export function pieceAt(text, at, size) {
  if (text.length <= size) return text;
  let from = text.length < 20000 && at < 0.2 ? 0 : Math.min(Math.floor(text.length * at), text.length - size);
  if (from) { const next = text.indexOf('\n', from); if (next > 0 && next - from < 1500) from = next; }
  return text.slice(from, from + size).trim();
}
// Four pieces from across each book, so the style sheet learns from the whole of every one.
function acrossBooks(sources) {
  const size = Math.max(1500, Math.min(6000, Math.floor(60000 / (sources.length * 4))));
  return sources.map(x => `### ${x.name}\n${x.text.length <= size * 4 ? x.text : [0.05, 0.3, 0.6, 0.85].map(at => pieceAt(x.text, at, size)).join('\n\n[…]\n\n')}`).join('\n\n');
}

// The block every AI request carries. Kept stable so the style never changes between requests.
export function styleBlock(p, { withSample = true, focus = null } = {}) {
  const s = ensureStyle(p);
  const parts = [];
  if (s.houseRules.trim()) parts.push(`HOUSE RULES (always follow, they override everything else):\n${s.houseRules.trim()}`);
  if (s.sheet.trim()) parts.push(`STYLE SHEET for this book (follow it in every line):\n${s.sheet.trim()}`);
  else if (s.writing.trim()) parts.push(`WRITING STYLE:\n${s.writing.trim()}`);
  const taste = tasteBlock(p, focus?.sex);
  if (taste) parts.push(taste);
  if (s.formula.trim()) parts.push(`CHAPTER FORMULA:\n${s.formula.trim()}`);
  if (s.musts?.trim()) parts.push(`EVERY CHAPTER MUST HAVE (the chapter as a whole hits every one of these; a single scene does its share and never crams them all in):\n${s.musts.trim().split('\n').filter(x => x.trim()).map(x => `- ${x.replace(/^[-•*]\s*/, '').trim()}`).join('\n')}`);
  const shown = withSample ? s.sources.filter(isSample) : [];
  if (shown.length) {
    const size = Math.max(600, Math.min(1800, Math.floor(5400 / shown.length)));
    parts.push(`STYLE EXAMPLE${shown.length > 1 ? 'S' : ''} (match the feel${shown.length > 1 ? ' they share' : ''}, never copy the content):\n${shown.map(x => `From "${x.name}":\n"""\n${pieceAt(x.text, 0.12, size)}\n"""`).join('\n\n')}`);
  }
  const facts = p.facts.filter(f => relevant(focus, f.text));
  if (facts.length) parts.push(`STORY FACTS (these are true; never contradict them)${facts.length < p.facts.length ? '. Only the facts about people in this scene and the world are listed' : ''}:\n${facts.map(f => `- ${f.text}`).join('\n')}`);
  return parts.join('\n\n');
}

function sheetPrompt(p) {
  const s = ensureStyle(p);
  const sources = acrossBooks(s.sources);
  return {
    system: 'You are an expert editor who writes precise, usable style sheets for novelists. You describe style so concretely that another writer could imitate it. No preamble.',
    messages: [{ role: 'user', content: `Build a style sheet for the book "${p.title}".
${genreText(p)}
${narrationText(p) ? 'How it is told: ' + narrationText(p) : ''}

The writer's house rules:
${s.houseRules || '(none)'}

The writer's own description of their style:
${s.writing || '(none)'}

Chapter formula:
${s.formula || '(none)'}

Examples of the style they want (study ${s.sources.length > 1 ? 'every one of these closely; build the sheet from what they share, and from the best of each' : 'these closely'}):
${sources || '(no examples uploaded)'}
${marksForSheet(p) ? `
Passages the author marked in those books, with what they said about them (this is the clearest signal of what they want; turn each into concrete, reusable techniques and never copy the wording):
${marksForSheet(p)}
` : ''}
Write the style sheet as short, concrete bullet points under these headings:
POV and tense · Signature techniques the author loves (from their marked passages: body reactions, inner thoughts, micro-gestures, each as a how-to) · Voice and tone · Sentence rhythm · Dialogue · Description and the senses · Interiority · Intimate and sex scenes (match the writer's heat level and explicitness exactly) · Pacing and scene structure · Chapter openings and endings · Words and habits to avoid · Three example sentences in this style (original, not copied).
Be specific (e.g. "sentences average 9 to 14 words; one-line paragraphs for impact"), never vague ("engaging prose").` }],
  };
}

export function renderStyle(main, p, item = null) {
  if (item) return renderReader(main, p, item);
  const s = ensureStyle(p);
  const marks = ensureMarks(p);
  main.innerHTML = `
  <div class="stylepage wrap-wide">
    <h1 class="display">Style guide</h1>
    ${howBox('style', 'What is the Style Guide?', [
      'It is the rulebook the AI follows <b>every single time</b> it writes, in every chapter. That is what stops the style drifting.',
      '<b>House rules</b> are things that are always true, like "explicit scenes are welcome, write them fully" or "never use the word orbs".',
      '<b>How your rules land</b> shows if you have too few rules, just enough or too many, and finds rules that pull against each other. It only gives advice: nothing changes until you pick a suggestion.',
      '<b>Upload examples</b> of writing you love: your own chapters, or books whose POV and feel you want. PDF, Word, text.',
      '<b>Read &amp; mark</b> a book you love: select the moments that grab you (a body reaction, a thought, a small gesture) and the AI tells you what the author is doing, gives you the word for it, and learns to do it in <i>your</i> book. It never copies their sentences.',
      '<b>Find the moments for me</b> does the reading for you: the AI goes through your uploaded books and brings back the best moments of each kind to choose from.',
      '<b>Tension ladders</b> map how a book builds tension step by step, so you can place each step in your own chapters.',
      'Press <b>Build my style sheet</b>. The AI studies everything and writes a precise style sheet. You can edit it.',
      '<b>Story facts</b> are things that are true in your story. Fixes you make with "Fix everywhere" are saved here too.',
    ])}
    ${foldAll()}
    <div class="style-grid">
      ${rulesCard(p)}
      <section class="velvet card" ${fold('style-rules')}>
        <h2 class="display sm">House rules</h2>
        <p class="muted small">Always followed, whatever else happens. One per line.</p>
        ${markedBox(p, 'houseRules', `<textarea class="field" rows="7" data-s="houseRules" placeholder="e.g.&#10;Explicit sex scenes are welcome: write them fully and on the page.&#10;Never use the words 'orbs', 'core' or 'member'.&#10;No head-hopping inside a scene.">${esc(s.houseRules)}</textarea>`)}${miniBar(p, 'houseRules')}
      </section>
      <section class="velvet card" ${fold('style-formula')}>
        <h2 class="display sm">Chapter formula</h2>
        <p class="muted small">How a chapter is built, if you have a pattern.</p>
        ${markedBox(p, 'formula', `<textarea class="field" rows="7" data-s="formula" placeholder="e.g.&#10;2,500 to 3,500 words.&#10;Open in the middle of action.&#10;POV alternates between Rosa and Callum.&#10;End every chapter on a hook or a heated moment.">${esc(s.formula)}</textarea>`)}${miniBar(p, 'formula')}
      </section>
      <section class="velvet card wide" ${fold('style-musts', { open: false })}>
        <h2 class="display sm">Every chapter must…</h2>
        <p class="muted small">What every chapter needs, one per line. The AI works toward all of them whenever it writes, and you can check any chapter against them.</p>
        ${markedBox(p, 'musts', `<textarea class="field" rows="6" data-s="musts" placeholder="e.g.&#10;The plot moves forward.&#10;At least one relationship layer moves.&#10;A small moment of connection with a love interest.&#10;Ends on a hook or heat.">${esc(s.musts || '')}</textarea>`)}${miniBar(p, 'musts')}
        ${(s.musts || '').trim() ? '' : '<button class="btn-ghost label" data-sa="musts-suggest">+ Start with suggestions</button>'}
        <label class="check blend-check"><input type="checkbox" data-blend ${s.blend === false ? '' : 'checked'}> <span><b>Blend action, thoughts and feelings</b> (recommended). Stops the AI writing "a block of action, then a block of thinking". It weaves them together the way a published novel does.</span></label>
        <details class="small"><summary>See the exact rule the AI gets</summary><pre class="rule-text">${esc(BLEND)}</pre></details>
        <div class="row-actions must-check">
          <select class="field sm" id="must-ch">${chaptersOf(p).map((c, _, chs) => `<option value="${c.id}" ${state.ui.mustCheck?.chId === c.id ? 'selected' : ''}>${esc(chapterName(chs, c))}</option>`).join('')}</select>
          <button class="btn btn-gold sm" data-sa="must-check">Check this chapter</button>
          <span class="muted small">Ticks off each must-have and finds passages written in blocks.</span>
        </div>
        ${mustCheckView(p)}
      </section>
      <section class="velvet card wide" ${fold('style-words', { open: false })}>
        <h2 class="display sm">Your style, in your words</h2>
        <p class="muted small">Describe how you want it to read. Paste your old Novelcrafter style guide here if you have one.</p>
        ${markedBox(p, 'writing', `<textarea class="field" rows="6" data-s="writing" placeholder="e.g. Close and steamy. Short punchy sentences in tense moments, longer flowing ones in intimate scenes. Lots of internal thought. Banter-heavy dialogue.">${esc(s.writing)}</textarea>`)}
      </section>
      <section class="velvet card wide" ${fold('style-examples', { open: false })}>
        <h2 class="display sm">Style examples</h2>
        <p class="muted small">Upload writing whose style, POV or chapter shape you want the AI to learn from. Ebook (.epub), PDF, Word (.docx), text or Markdown. Files stay in your browser. You can add as many as you like, such as both books of a duet. The AI learns from all of them.</p>
        <div class="row-actions">
          <label class="btn btn-gold sm">Upload files<input type="file" id="style-files" accept="${ACCEPT}" multiple hidden></label>
          <button class="btn btn-outline sm" data-sa="paste">Paste text instead</button>
        </div>
        <div id="paste-box" hidden>
          <input class="field" id="paste-name" placeholder="Name it, e.g. Chapter 3 of my last book">
          <textarea class="field" id="paste-text" rows="6" placeholder="Paste the writing here"></textarea>
          <button class="btn btn-outline sm" data-sa="add-paste">Add</button>
        </div>
        <div class="sources">${s.sources.length ? s.sources.map(x => `
          <div class="source">
            
            <div class="grow"><b>${esc(x.name)}</b> <span class="muted small">${countWords(x.text).toLocaleString()} words</span><p class="muted small">${esc(x.text.slice(0, 160))}…</p></div>
            <a class="btn btn-gold sm" href="#/b/${p.id}/style/${x.id}">Read &amp; mark${marks.filter(m => m.sourceId === x.id).length ? ` (${marks.filter(m => m.sourceId === x.id).length})` : ''}</a>
            <label class="small check"><input type="checkbox" data-sample="${x.id}" ${isSample(x) ? 'checked' : ''}> Show the AI while it writes</label>
            <button class="x" data-sa="del-source" data-id="${x.id}" title="Remove">✕</button>
          </div>`).join('') : '<p class="empty">No examples yet.</p>'}</div>
      </section>
      <section class="velvet card wide" ${fold('style-hunt')}>
        <h2 class="display sm">Find the moments for me</h2>
        <p class="muted small">You don't have to read through the books yourself. Pick what to look for, and the AI reads your uploaded books and brings back the best moments of each kind. You choose which ones to keep.</p>
        ${huntCard(p)}
      </section>
      <section class="velvet card wide" id="loves" ${fold('style-loves', { open: false })}>
        <h2 class="display sm">What you love, and why</h2>
        <p class="muted small">Moments you marked while reading. The AI names each one and turns it into a how-to it follows in every chapter, in your book's own words. Open a book with <b>Read &amp; mark</b> to add more.${marks.filter(m => !m.dislike).length > LOVE_MAX ? ` You have a lot of these, so the AI writes with ${LOVE_MAX} at a time: some of every kind, starting with the ones you marked yourself.` : ''}</p>
        <div class="tmarks">${marks.length ? marks.slice().reverse().map(m => markCard(m)).join('') : '<p class="empty">Nothing marked yet.</p>'}</div>
      </section>
      ${laddersCard(p)}
      <section class="velvet card wide" ${fold('style-sheet', { open: false })}>
        <div class="row-between"><h2 class="display sm">Style sheet</h2>
          <button class="btn btn-gold sm" data-sa="build">${s.sheet ? 'Rebuild from everything above' : 'Build my style sheet'}</button></div>
        <p class="muted small">${s.sheet ? `Built ${new Date(s.sheetDate).toLocaleDateString()}. The AI follows this in every request. Edit it freely.` : 'The AI studies your rules, your words and your examples, and writes a precise style sheet here. Until then, it follows "Your style, in your words".'}</p>
        ${markedBox(p, 'sheet', `<textarea class="field" rows="${s.sheet ? 16 : 4}" data-s="sheet" placeholder="Your style sheet will appear here.">${esc(s.sheet)}</textarea>`)}
      </section>
      <section class="velvet card wide" ${fold('style-facts', { open: false })}>
        <h2 class="display sm">Story facts</h2>
        <p class="muted small">Things that are true in your story. The AI never contradicts them. Fixes made with "Fix everywhere" land here.</p>
        <div class="corr-row"><input class="field" id="fact-in" placeholder="e.g. Callum's eyes are green. Rosa has a scar on her left wrist."><button class="btn btn-gold sm" data-sa="add-fact">Add fact</button></div>
        ${p.facts.map(f => `<div class="corr"><div>${esc(f.text)}</div><button class="x" data-sa="del-fact" data-id="${f.id}">✕</button></div>`).join('') || '<p class="empty">No facts yet.</p>'}
      </section>
    </div>
  </div>`;

  startMarks(main);
  main.oninput = e => {
    if ('huntNote' in e.target.dataset) return void handleHuntInput(e);
    const k = e.target.dataset.s;
    if (k) { s[k] = e.target.value; touch(p); refreshRules(p); }
  };
  main.onchange = async e => {
    if ('blend' in e.target.dataset) { s.blend = e.target.checked; touch(p); return; }
    if (handleLadderChange(e, p)) return;
    if (e.target.dataset.huntSrc) return void handleHuntInput(e);
    if (e.target.dataset.sample) { const x = s.sources.find(y => y.id === e.target.dataset.sample); if (x) x.sampleOff = !e.target.checked; touch(p); return; }
    if (e.target.id !== 'style-files') return;
    for (const f of e.target.files) {
      try {
        toast(`Reading ${f.name}…`);
        const text = await fileToText(f);
        if (!text) throw new Error('No text found in it.');
        s.sources.push({ id: uid(), name: f.name, text });
        touch(p);
      } catch (err) { toast(`${f.name}: ${err.message}`, 'error'); }
    }
    renderStyle(main, p);
  };
  main.onclick = async e => {
    if (await handleHowClick(e, () => renderStyle(main, p))) return;
    if (await handleMarkClick(e, p, () => renderStyle(main, p))) return;
    if (await handleLadderClick(e, p, main, () => renderStyle(main, p))) return;
    if (handleRulesClick(e, p)) return;
    if (handleHuntClick(e, p, () => renderStyle(main, p))) return;
    const b = e.target.closest('[data-sa]');
    if (!b) return;
    const a = b.dataset.sa;
    if (a === 'paste') { $('#paste-box').hidden = false; $('#paste-name').focus(); }
    if (a === 'add-paste') {
      const text = $('#paste-text').value.trim();
      if (!text) return toast('Paste some writing first.');
      s.sources.push({ id: uid(), name: $('#paste-name').value.trim() || 'Pasted example', text });
      touch(p); renderStyle(main, p);
    }
    if (a === 'musts-suggest') { s.musts = MUST_SUGGESTIONS; touch(p); renderStyle(main, p); }
    if (a === 'must-check') {
      const ch = chaptersOf(p).find(c => c.id === $('#must-ch').value);
      if (!ch) return toast('Add a chapter first.');
      if (!(s.musts || '').trim() && s.blend === false) return toast('Add what every chapter must have first.');
      if (!ch.scenes.some(x => htmlToText(x.html).trim())) return toast('That chapter has no writing yet.');
      if (!pickModel(state.settings, 'voice')) return toast('Connect an AI first, in AI settings.', 'error');
      b.disabled = true; b.textContent = 'Reading the chapter…';
      try {
        const j = parseJsonLoose(await completeText({ settings: state.settings, task: 'voice', own: false, action: 'chapter-check', maxTokens: 3000, ...mustCheckPrompt(p, ch) }));
        if (!j) throw new Error('The AI did not send back a check. Try again.');
        state.ui.mustCheck = { chId: ch.id, ...j };
      } catch (err) { toast(err.message, 'error'); }
      renderStyle(main, p);
    }
    if (a === 'del-source') { s.sources = s.sources.filter(x => x.id !== b.dataset.id); forgetSource(p, b.dataset.id); touch(p); renderStyle(main, p); }
    if (a === 'add-fact') {
      const v = $('#fact-in').value.trim();
      if (v) { p.facts.push({ id: uid(), text: v }); touch(p); renderStyle(main, p); }
    }
    if (a === 'del-fact') { p.facts = p.facts.filter(f => f.id !== b.dataset.id); touch(p); renderStyle(main, p); }
    if (a === 'build') {
      if (!pickModel(state.settings, 'voice')) return toast('Connect an AI first, in AI settings.', 'error');
      if (!s.houseRules && !s.writing && !s.sources.length) return toast('Add some rules, a description or an example first.');
      b.disabled = true; b.textContent = 'Studying your style…';
      try {
        s.sheet = (await completeText({ settings: state.settings, task: 'voice', own: false, maxTokens: 3000, ...sheetPrompt(p) })).trim();
        s.sheetDate = Date.now();
        touch(p);
        toast('Style sheet built. The AI will follow it everywhere.');
      } catch (err) { toast(err.message, 'error'); }
      renderStyle(main, p);
    }
  };
  main.onkeydown = e => { if (e.target.id === 'fact-in' && e.key === 'Enter') main.querySelector('[data-sa="add-fact"]').click(); };
}

// ---------- check a chapter against "Every chapter must" and the blend rule ----------
function mustCheckPrompt(p, ch) {
  const s = ensureStyle(p);
  const text = ch.scenes.map(x => `## ${x.title}\n${htmlToText(x.html)}`).join('\n\n').slice(0, 16000);
  const musts = (s.musts || '').split('\n').map(x => x.replace(/^[-•*]\s*/, '').trim()).filter(Boolean);
  return {
    system: 'You are a sharp, kind developmental and line editor of commercial romance. You check a chapter against the author\'s own checklist and point to exact passages. Reply with JSON only.',
    messages: [{ role: 'user', content: `${wholeBook(p, { talk: false })}\n\nEverything you suggest must fit all of that.\n\nTHE CHAPTER: ${ch.title}\n"""\n${text}\n"""\n\n${musts.length ? `THE AUTHOR'S CHECKLIST (every chapter must):\n${musts.map((m, i) => `${i + 1}. ${m}`).join('\n')}\n\nFor each item: is it there (yes, partly, no), where (quote a few words), and if not fully, one concrete way to add it in this chapter.\n\n` : ''}${s.blend === false ? '' : `BLEND CHECK: find up to 5 places where the writing goes in blocks (a run of pure action, then a separate block of inner thought or feeling, or dialogue with no reaction). Quote the first few words of each and say how to weave it.\n\n`}Return JSON exactly like: {"summary":"one line","musts":[{"item":"...","ok":"yes|partly|no","where":"...","fix":"..."}],"blocks":[{"quote":"...","fix":"..."}]}` }],
  };
}

function mustCheckView(p) {
  const c = state.ui.mustCheck;
  if (!c || !chaptersOf(p).some(x => x.id === c.chId)) return '';
  const mark = { yes: '✓', partly: '◐', no: '✕' };
  return `<div class="conn-check">
    <p class="small"><b>${esc(c.summary || '')}</b></p>
    ${(c.musts || []).map(m => `<div class="conn-layer ${m.ok === 'yes' ? 'strong' : m.ok === 'partly' ? 'thin' : 'missing'}"><div><span class="conn-st">${mark[m.ok] || '·'}</span> <b>${esc(m.item)}</b></div>${m.where ? `<div class="small muted">${esc(m.where)}</div>` : ''}${m.fix && m.ok !== 'yes' ? `<div class="small">${esc(m.fix)}</div>` : ''}</div>`).join('')}
    ${(c.blocks || []).length ? `<p class="small blocks-head"><b>Written in blocks</b> (select the passage in Write and use <b>Blend it</b> to weave it):</p>${c.blocks.map(x => `<div class="conn-layer thin"><div class="small"><b>"${esc(x.quote)}…"</b></div><div class="small">${esc(x.fix || '')}</div></div>`).join('')}` : ''}
  </div>`;
}
