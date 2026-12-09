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

export function ensureStyle(p) {
  p.style ||= { houseRules: '', formula: '', writing: '', sources: [], sheet: '', sheetDate: 0 };
  p.facts ||= [];
  return p.style;
}

// The block every AI request carries. Kept stable so the style never changes between requests.
export function styleBlock(p, { withSample = true, focus = null } = {}) {
  const s = ensureStyle(p);
  const parts = [];
  if (s.houseRules.trim()) parts.push(`HOUSE RULES (always follow, they override everything else):\n${s.houseRules.trim()}`);
  if (s.sheet.trim()) parts.push(`STYLE SHEET for this book (follow it in every line):\n${s.sheet.trim()}`);
  else if (s.writing.trim()) parts.push(`WRITING STYLE:\n${s.writing.trim()}`);
  if (s.formula.trim()) parts.push(`CHAPTER FORMULA:\n${s.formula.trim()}`);
  if (withSample && s.sources.length) {
    const src = s.sources.find(x => x.useAsSample) || s.sources[0];
    parts.push(`STYLE EXAMPLE (from "${src.name}"; match its feel, never copy its content):\n"""\n${src.text.slice(0, 1800)}\n"""`);
  }
  const facts = p.facts.filter(f => relevant(focus, f.text));
  if (facts.length) parts.push(`STORY FACTS (these are true; never contradict them)${facts.length < p.facts.length ? '. Only the facts about people in this scene and the world are listed' : ''}:\n${facts.map(f => `- ${f.text}`).join('\n')}`);
  return parts.join('\n\n');
}

function sheetPrompt(p) {
  const s = ensureStyle(p);
  const sources = s.sources.map(x => `### ${x.name}\n${x.text.slice(0, Math.floor(24000 / Math.max(s.sources.length, 1)))}`).join('\n\n');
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

Examples of the style they want (study these closely):
${sources || '(no examples uploaded)'}

Write the style sheet as short, concrete bullet points under these headings:
POV and tense · Voice and tone · Sentence rhythm · Dialogue · Description and the senses · Interiority · Intimate and sex scenes (match the writer's heat level and explicitness exactly) · Pacing and scene structure · Chapter openings and endings · Words and habits to avoid · Three example sentences in this style (original, not copied).
Be specific (e.g. "sentences average 9 to 14 words; one-line paragraphs for impact"), never vague ("engaging prose").` }],
  };
}

export function renderStyle(main, p) {
  const s = ensureStyle(p);
  main.innerHTML = `
  <div class="stylepage wrap-wide">
    <div class="eyebrow label"><span class="diamond"></span>Style guide</div>
    <h1 class="display">How your book is written</h1>
    ${howBox('style', 'What is the Style Guide?', [
      'It is the rulebook the AI follows <b>every single time</b> it writes, in every chapter. That is what stops the style drifting.',
      '<b>House rules</b> are things that are always true, like "explicit scenes are welcome, write them fully" or "never use the word orbs".',
      '<b>Upload examples</b> of writing you love: your own chapters, or books whose POV and feel you want. PDF, Word, text.',
      'Press <b>Build my style sheet</b>. The AI studies everything and writes a precise style sheet. You can edit it.',
      '<b>Story facts</b> are things that are true in your story. Fixes you make with "Fix everywhere" are saved here too.',
    ])}
    <div class="style-grid">
      <section class="velvet card">
        <h2 class="display sm">House rules</h2>
        <p class="muted small">Always followed, whatever else happens. One per line.</p>
        <textarea class="field" rows="7" data-s="houseRules" placeholder="e.g.&#10;Explicit sex scenes are welcome: write them fully and on the page.&#10;Never use the words 'orbs', 'core' or 'member'.&#10;No head-hopping inside a scene.">${esc(s.houseRules)}</textarea>
      </section>
      <section class="velvet card">
        <h2 class="display sm">Chapter formula</h2>
        <p class="muted small">How a chapter is built, if you have a pattern.</p>
        <textarea class="field" rows="7" data-s="formula" placeholder="e.g.&#10;2,500 to 3,500 words.&#10;Open in the middle of action.&#10;POV alternates between Rosa and Callum.&#10;End every chapter on a hook or a heated moment.">${esc(s.formula)}</textarea>
      </section>
      <section class="velvet card wide">
        <h2 class="display sm">Your style, in your words</h2>
        <p class="muted small">Describe how you want it to read. Paste your old Novelcrafter style guide here if you have one.</p>
        <textarea class="field" rows="6" data-s="writing" placeholder="e.g. Close and steamy. Short punchy sentences in tense moments, longer flowing ones in intimate scenes. Lots of internal thought. Banter-heavy dialogue.">${esc(s.writing)}</textarea>
      </section>
      <section class="velvet card wide">
        <h2 class="display sm">Style examples</h2>
        <p class="muted small">Upload writing whose style, POV or chapter shape you want the AI to learn from. PDF, Word (.docx), text or Markdown. Files stay in your browser.</p>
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
            <span class="diamond"></span>
            <div class="grow"><b>${esc(x.name)}</b> <span class="muted small">${countWords(x.text).toLocaleString()} words</span><p class="muted small">${esc(x.text.slice(0, 160))}…</p></div>
            <label class="small check"><input type="radio" name="sample" data-sample="${x.id}" ${x.useAsSample || (!s.sources.some(y => y.useAsSample) && x === s.sources[0]) ? 'checked' : ''}> Show the AI as the example</label>
            <button class="x" data-sa="del-source" data-id="${x.id}" title="Remove">✕</button>
          </div>`).join('') : '<p class="empty">No examples yet.</p>'}</div>
      </section>
      <section class="velvet card wide corners glow">
        <div class="row-between"><h2 class="display sm">Style sheet</h2>
          <button class="btn btn-gold sm" data-sa="build">${s.sheet ? '✦ Rebuild from everything above' : '✦ Build my style sheet'}</button></div>
        <p class="muted small">${s.sheet ? `Built ${new Date(s.sheetDate).toLocaleDateString()}. The AI follows this in every request. Edit it freely.` : 'The AI studies your rules, your words and your examples, and writes a precise style sheet here. Until then, it follows "Your style, in your words".'}</p>
        <textarea class="field" rows="${s.sheet ? 16 : 4}" data-s="sheet" placeholder="Your style sheet will appear here.">${esc(s.sheet)}</textarea>
      </section>
      <section class="velvet card wide">
        <h2 class="display sm">Story facts</h2>
        <p class="muted small">Things that are true in your story. The AI never contradicts them. Fixes made with "Fix everywhere" land here.</p>
        <div class="corr-row"><input class="field" id="fact-in" placeholder="e.g. Callum's eyes are green. Rosa has a scar on her left wrist."><button class="btn btn-gold sm" data-sa="add-fact">Add fact</button></div>
        ${p.facts.map(f => `<div class="corr"><span class="diamond"></span><div>${esc(f.text)}</div><button class="x" data-sa="del-fact" data-id="${f.id}">✕</button></div>`).join('') || '<p class="empty">No facts yet.</p>'}
      </section>
    </div>
  </div>`;

  main.oninput = e => {
    const k = e.target.dataset.s;
    if (k) { s[k] = e.target.value; touch(p); }
  };
  main.onchange = async e => {
    if (e.target.dataset.sample) { s.sources.forEach(x => { x.useAsSample = x.id === e.target.dataset.sample; }); touch(p); return; }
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
    if (a === 'del-source') { s.sources = s.sources.filter(x => x.id !== b.dataset.id); touch(p); renderStyle(main, p); }
    if (a === 'add-fact') {
      const v = $('#fact-in').value.trim();
      if (v) { p.facts.push({ id: uid(), text: v }); touch(p); renderStyle(main, p); }
    }
    if (a === 'del-fact') { p.facts = p.facts.filter(f => f.id !== b.dataset.id); touch(p); renderStyle(main, p); }
    if (a === 'build') {
      if (!pickModel(state.settings, 'voice')) return toast('Connect an AI first, in AI settings.', 'error');
      if (!s.houseRules && !s.writing && !s.sources.length) return toast('Add some rules, a description or an example first.');
      b.disabled = true; b.textContent = '✦ Studying your style…';
      try {
        s.sheet = (await completeText({ settings: state.settings, task: 'voice', maxTokens: 3000, ...sheetPrompt(p) })).trim();
        s.sheetDate = Date.now();
        touch(p);
        toast('Style sheet built. The AI will follow it everywhere.');
      } catch (err) { toast(err.message, 'error'); }
      renderStyle(main, p);
    }
  };
  main.onkeydown = e => { if (e.target.id === 'fact-in' && e.key === 'Enter') main.querySelector('[data-sa="add-fact"]').click(); };
}
