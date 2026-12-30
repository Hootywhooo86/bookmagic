// Plan view: the whole book as an outline of scene cards, plus book details and goals.
import { state, $, esc, touch, go, toast, fmt } from './app.js';
import { newScene, allScenes, findChapter, findScene, htmlToText, SCENE_STATUSES, projectWords, regulars } from './store.js';
import { completeText, pickModel } from './ai.js';
import { summaryPrompt } from './prompts.js';
import { NARRATION, genrePicker, genreClick } from './setup.js';
import { stepsBar } from './guide.js';
import { bookProgress } from './autopilot.js';
import { howBox, handleHowClick } from './help.js';
import { draftsCard, keepCopy, startNewDraft, switchToDraft, renameDraft, deleteDraft } from './drafts.js';
import { seriesOf, recapPrompt, bookLabel } from './series.js';
import { markLine, markButton, handleSplitClick } from './split.js';
import { timelineView, handleTimelineClick, handleTimelineChange, handleTimelineInput } from './timeline.js';
import { calendarView, handleCalendarClick, handleCalendarChange, handleCalendarInput } from './calendar.js';
import { layoutView, refreshLayout, handleLayoutClick, handleLayoutChange, handleLayoutInput } from './layout.js';
import { featureOn } from './app.js';
import { enablePlanDrag, nameButton, handleRenameClick } from './plandrag.js';
import { storyMap, buildPlan, chapterOptions, chapterTarget, setChapters, threadChips, handleStoryClick, handleStoryInput } from './storymap.js';
import { fold, foldAll } from './fold.js';
import { star } from './must.js';
import { addAct, addChapter, addEnd, dropOldChapterLinks, endButtons, endLine, endsSwitches, handleEndChange } from './ends.js';
import { hasPlan } from './couples.js';
import { chooseTeller, tellerOptions } from './pov.js';
import { tidyView, handleTidyClick, handleTidyInput } from './tidy.js';
import { newsLine, weaveView, handleWeaveClick, handleWeaveInput } from './weave.js';
import { stretchView, handleStretchClick, handleStretchInput } from './stretch.js';
import { tellersCard, handleTellerClick, handleTellerInput } from './povview.js';
import { chapterCue, chapterName, chapterPanel, showChapter, handleChapterClick, handleChapterChange, handleChapterInput, handleChapterKey, handleChapterSubmit } from './chapterplan.js';

// The way from the plan to the book: one button that starts at the first unwritten scene.
function writeCard(p) {
  const b = bookProgress(p);
  const check = featureOn('check') && b.written ? `<button class="btn ${b.todo && featureOn('autopilot') ? 'btn-outline' : 'btn-gold'}" data-plan="check-book">Check for mistakes</button>` : '';
  if (!featureOn('autopilot') || !b.todo) return check && `
    <section class="velvet card write-book">
      <div class="grow"><h2 class="display sm">Read it through</h2>
        <p class="small">A second AI reads your book and lists slips, loose ends and facts that don't match your Codex and plan. Nothing changes until you say so, and you see a rough cost first.</p></div>
      ${check}
    </section>`;
  const all = b.written + b.todo;
  return `
    <section class="velvet card write-book">
      <div class="grow"><h2 class="display sm">${b.written ? 'Carry on with your book' : 'Ready to write your book?'}</h2>
        <p class="small">${b.written ? `${fmt(b.written)} of ${fmt(all)} scenes are written. Write the next chapter, pick another one, or let it write the rest.` : 'The AI reads all your planning and writes one chapter, or the whole book. Then you edit it, or highlight any part to have it written again.'}</p></div>
      <button class="btn btn-gold" data-plan="write-book">${b.written ? 'Keep writing my book' : 'Write my book'}</button>${check}
    </section>`;
}

// Scene cards deleted since the app was opened, the newest last. The chapter that lost one shows how to get it back.
const deleted = p => ((state.ui.goneScenes ||= {})[p.id] ||= []);
function undoTile(p, c) {
  const x = deleted(p).at(-1);
  return x?.chapterId === c.id ? `<div class="scene-gone small"><span>"${esc(x.scene.title)}" is deleted.</span><button class="link-btn" data-plan="undo-scene">Put it back</button></div>` : '';
}
function deleteScene(p, id) {
  const { chapter, scene } = findScene(p, id);
  if (allScenes(p).length < 2) { toast('That is the only scene there is. Add another one first.'); return false; }
  if (htmlToText(scene.html).trim()) {
    if (!confirm(`Delete "${scene.title}"? It has writing in it.\n\nA copy of the book as it is now is kept under Drafts.`)) return false;
    keepCopy(p, `deleting ${scene.title}`);
  }
  const at = chapter.scenes.indexOf(scene);
  chapter.scenes.splice(at, 1);
  deleted(p).push({ chapterId: chapter.id, at, scene });
  return true;
}
function putSceneBack(p) {
  const x = deleted(p).pop(), ch = x && findChapter(p, x.chapterId)?.chapter;
  if (ch && !findScene(p, x.scene.id)) ch.scenes.splice(x.at, 0, x.scene);
}

export function renderPlan(main, p) {
  const povFilter = state.ui.povFilter || '';
  const chars = p.codex.filter(e => e.type === 'character');
  const usedPov = new Set(p.acts.flatMap(a => a.chapters).flatMap(c => c.scenes).map(s => s.pov));
  const total = projectWords(p);
  const goalCh = chapterTarget(p);
  const writtenCh = regulars(p.acts.flatMap(a => a.chapters)).filter(c => c.scenes.some(s => s.words > 0)).length;
  const pct = Math.min(100, Math.round(writtenCh / goalCh * 100));
  // One pen colour per point of view, so a harem's worth of narrators can be told apart at a glance.
  const pen = id => { const i = chars.filter(c => usedPov.has(c.id)).findIndex(c => c.id === id); return i < 0 ? '' : `style="--pen:var(--pen-${i % 8 + 1})"`; };
  main.innerHTML = `
  <div class="plan wrap-wide">
    <div class="plan-head">
      <div>
        <input class="display title-input" data-book="title" value="${esc(p.title)}" aria-label="Book title" title="Click to rename your book">
        <span class="edit-cue">✎ Click the title or your name to change them</span>
        <input class="field author-input" data-book="author" value="${esc(p.author)}" placeholder="Author name">
        <div class="told">
          <label class="lbl"><span>How it's told ${star('told')}</span></label>
          <div class="told-row">
            <select class="field sm" data-told="style"><option value="">Not chosen</option>${NARRATION.map(n => `<option value="${n.id}" ${p.narration?.style === n.id ? 'selected' : ''}>${esc(n.title)}</option>`).join('')}</select>
            <select class="field sm" data-told="tense"><option value="past" ${p.narration?.tense !== 'present' ? 'selected' : ''}>Past tense</option><option value="present" ${p.narration?.tense === 'present' ? 'selected' : ''}>Present tense</option></select>
          </div>
          <p class="muted small">The AI writes in this point of view and tense.</p>
        </div>
        <details class="genre-edit" ${state.ui.genreOpen ? 'open' : ''}>
          <summary class="lbl">Genre: <span class="gold">${esc([...(p.genre?.genres || []), ...(p.genre?.flavours || [])].join(', ') || 'not chosen yet')}</span> ${star('genre', 'heat')} <span class="link-btn">change</span></summary>
          ${genrePicker(p.genre ||= { genres: [], flavours: [], heat: '', audience: '' })}
        </details>
      </div>
      <div class="plan-side">
      <div class="velvet goals-card" ${fold('goals')}>
        <div class="label small">Goals</div>
        <label class="small">Words a day <input class="field sm" type="number" min="0" step="50" data-goal="daily" value="${esc(p.goals.daily)}"></label>
        <label class="small">How many chapters? <select class="field sm" data-plan="chapters">${chapterOptions(goalCh)}</select></label>
        ${endsSwitches(p)}
        <div class="small muted">${writtenCh} of <span id="goal-ch">${goalCh}</span> chapters started · ${fmt(total)} words</div>
        <span class="goal-track wide"><span style="width:${pct}%"></span></span>
      </div>
      ${draftsCard(p)}
      </div>
    </div>
    ${stepsBar(p, 'plan')}
    ${newsLine(p)}
    ${writeCard(p)}
    ${howBox('plan', 'What is the Plan?', [
      'Your whole book on one page: every scene as a card, in order, grouped by chapter.',
      'A red <b>*</b> marks what the AI needs for your next chapters. The line at the top of every page shows what is left, and can draft it for you.',
      '<b>Book layout</b> shows the whole set: singles, duets and trilogies, how long each book is, and which months it covers.',
      'Too much at once? Press the <b>arrow</b> beside any heading, act or chapter to close it, and again to open it. Bookmagic remembers what you left open.',
      '<b>Who tells the story?</b> Click your POV characters. Nobody else gets chapters from their point of view. To change one scene, use the name on its card.',
      'Want a <b>prologue</b> or an <b>epilogue</b>? Press <b>+ Add a prologue</b> above your first act or <b>+ Add an epilogue</b> below your last one, or tick them under <b>Goals</b>. Already made it as a chapter? Open that chapter and press <b>Make it the prologue</b>. They have no number, so your chapters keep theirs.',
      'To delete a chapter, press <b>✕</b> beside its name, or open it and press <b>Delete this chapter</b>. It asks first, and keeps a copy under Drafts.',
      'Type in a card to write a short summary of what happens. It saves as you type.',
      '<b>Click a chapter</b> to open it and change it. Say what you want in it, have the AI look for plot holes, or pick from its options. Then it changes the cards to match, and you see every change first.',
      'Thought of something new, or finished another villain, couple, character or place? Use <b>Add something new to your plan</b>, above your acts. It shows which chapters need it and where a hint could go, and asks before it changes anything.',
      'Several chapters not going the way you want? Use <b>Change the direction of several chapters</b>, just above your acts. Pick the first and last one and say what you want in your own words. The AI works out what happens in each chapter.',
      'Change a scene\'s status (Idea, Draft, Revised, Final) to see what\'s left to do.',
      'Click an act or scene name to change it. A chapter\'s name is changed inside the opened chapter.',
      'Drag a card to move that scene, inside its chapter or into another one. Drag a chapter by its title to move the whole chapter. A line shows where it will land.',
      'Writing a whole series in one go? Press <b>⚑</b> beside a chapter to mark where a new book starts, then <b>Split into a series</b> to export each one to its own book.',
      'Press <b>Write</b> on a card to open that scene. Press <b>+ Scene</b> to add one, or <b>✕</b> on a card to delete it.',
      'Fill in <b>Relationships</b> and <b>Layers</b> first: the plan is built from them and from the <b>Story map</b>. Then press <b>Build my plan</b>. Then <b>Fill the gaps</b> adds the scenes in between.',
      'Happy with the plan? Press <b>Write my book</b> at the top. It can write one chapter at a time, or the whole book.',
    ])}
    ${foldAll()}
    ${tellersCard(p)}
    ${layoutView(p)}
    ${storyMap(p)}
    ${timelineView(p)}
    ${featureOn('calendar') ? calendarView(p) : ''}
    ${seriesOf(p) && !p.fullManuscript ? `
    <section class="velvet card recap" ${fold('recap', { open: false })}>
      <div class="row-between"><h2 class="display sm">Recap for the next book</h2><span class="muted small">Book ${p.bookNo} of ${esc(seriesOf(p).name)}</span></div>
      <p class="muted small">What later books in the series need to remember: where every relationship stands, who knows what, open threads. The AI reads it whenever it writes the books that come after this one.</p>
      <textarea class="field" rows="6" data-book="recap" placeholder="Write it yourself, or press the button and the AI writes it from your scene summaries.">${esc(p.recap || '')}</textarea>
      <button class="btn btn-outline sm" data-plan="recap">Write the recap from my plan</button>
    </section>` : ''}
    <div class="plan-tools">
      <label class="small">Show POV
        <select class="field sm" data-plan="pov"><option value="">Everyone</option>${chars.map(c => `<option value="${c.id}" ${c.id === povFilter ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      </label>
      <button class="btn btn-outline sm" data-plan="summarise-all">Summarise scenes that have no summary</button>
      <button class="btn btn-outline sm" data-split-open title="Mark where each new book starts, and export them to books of their own">⚑ Split into a series</button>
    </div>
    ${weaveView(p)}
    ${tidyView(p)}
    ${stretchView(p)}
    ${p.acts.map(a => `${endLine(p, a, 'prologue')}
      <section class="plan-act" data-act="${a.id}" ${fold(`act:${a.id}`)}>
        <h2 class="display sm">${nameButton('act', a)}</h2>
        ${a.chapters.map(c => `
          <div class="plan-ch" data-chapter="${c.id}" ${fold(`ch:${c.id}`)}>${markLine(p, c.id)}
            <div class="plan-ch-title label"><button class="grip" title="Drag to move this chapter" aria-label="Move ${esc(c.title)}. Drag it, or press the arrow keys.">⠿</button> ${chapterName(c)} ${star(`cards:${c.id}`, `pov:${c.id}`)} <span class="muted">· ${fmt(c.scenes.reduce((n, s) => n + (Number(s.words) || 0), 0))} words</span> <span class="mark-btn">${markButton(p, c)}</span> ${chapterCue(c)}</div>
            ${chapterPanel(p, c)}
            <div class="cards">
              ${c.scenes.map(s => {
                const dim = povFilter && s.pov !== povFilter;
                return `
                <article class="scard velvet ${dim ? 'dim' : ''}" data-scene="${s.id}" ${pen(s.pov)}>
                  <header>
                    <button class="grip" title="Drag to move this scene" aria-label="Move ${esc(s.title)}. Drag it, or press the arrow keys.">⠿</button>
                    ${nameButton('scene', s)}
                    <button class="x scene-del" data-plan="del-scene" data-id="${s.id}" title="Delete this scene" aria-label="Delete ${esc(s.title)}">✕</button>
                  </header>
                  <div class="small muted">${s.major ? '<span class="gold" title="Major moment">★</span> ' : ''}<select class="pov pov-sel" data-pov-for="${s.id}" aria-label="Who tells ${esc(s.title)}" title="Click to change who tells this scene">${tellerOptions(p, s.pov, esc)}</select> · ${fmt(s.words)} words</div>
                  ${threadChips(p, s)}
                  <textarea class="field plain" rows="4" data-summary="${s.id}" placeholder="What happens here?">${esc(s.summary)}</textarea>
                  <div class="row-actions">
                    <select class="field xs" data-status-for="${s.id}">${SCENE_STATUSES.map(x => `<option ${x === s.status ? 'selected' : ''}>${x}</option>`).join('')}</select>
                    <a class="link-btn" href="#/b/${p.id}/write/${s.id}">Write</a>
                  </div>
                </article>`;
              }).join('')}
              ${undoTile(p, c)}
              <button class="scard add" data-plan="add-scene" data-id="${c.id}">+ Scene</button>
            </div>
          </div>`).join('')}
        <button class="btn-ghost label" data-plan="add-chapter" data-id="${a.id}">+ Chapter</button>${endButtons(p, a)}
      </section>${endLine(p, a, 'epilogue')}`).join('')}
    <button class="btn btn-outline" data-plan="add-act">+ Act</button>
  </div>`;

  if (state.ui.autoPlan === p.id) {
    state.ui.autoPlan = null;
    if (pickModel(state.settings, 'chat')) buildPlan(p, () => { const y = scrollY; renderPlan(main, p); scrollTo(0, y); });
    else toast('Connect an AI in AI settings, then press Build my plan here.');
  }

  enablePlanDrag(main, p, () => { const y = scrollY; renderPlan(main, p); scrollTo(0, y); });

  const keys = main.onkeydown;
  main.onkeydown = e => { if (!handleChapterKey(e)) keys(e); };

  // Show a prologue or epilogue that was just added, opened.
  const openEnd = ch => {
    showChapter(p, ch.id);
    const y = scrollY; renderPlan(main, p); scrollTo(0, y);
    document.querySelector(`.plan-ch[data-chapter="${ch.id}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    toast(`${ch.title} added. Say what you want in it, or ask the AI for ideas.`);
  };

  main.oninput = e => {
    const t = e.target;
    if (handleTellerInput(e)) return;
    if (handleWeaveInput(e, p) || handleTidyInput(e, p) || handleStretchInput(e, p) || handleChapterInput(e, p)) return;
    if (handleLayoutInput(e, p)) return;
    if (handleStoryInput(e, p)) { if (t.dataset.storyLen) refreshLayout(p); return; }
    if (handleTimelineInput(e, p)) return;
    if (handleCalendarInput(e, p)) return;
    if (t.dataset.summary) { findScene(p, t.dataset.summary).scene.summary = t.value; touch(p); }
    if (t.dataset.book) { p[t.dataset.book] = t.value; touch(p); const bt = $('.book-title'); if (bt && t.dataset.book === 'title') bt.textContent = t.value; if (t.dataset.book === 'title') refreshLayout(p); }
    if (t.dataset.goal) { p.goals[t.dataset.goal] = Math.max(0, Number(t.value) || 0); touch(p); }
  };
  main.onchange = e => {
    const t = e.target;
    if (handleChapterChange(e, p, () => { const y = scrollY; renderPlan(main, p); scrollTo(0, y); })) return;
    if (t.dataset.draft === 'name') { renameDraft(p, t.value); renderPlan(main, p); return; }
    if (handleLayoutChange(e, p, () => { const y = scrollY; renderPlan(main, p); scrollTo(0, y); })) return;
    if (handleTimelineChange(e, p, () => { const y = scrollY; renderPlan(main, p); scrollTo(0, y); })) return;
    if (handleCalendarChange(e, p, () => { const y = scrollY; renderPlan(main, p); scrollTo(0, y); })) return;
    const end = handleEndChange(e, p);
    if (end) {
      if (end.removed) dropOldChapterLinks(p);
      if (end.chapter && hasPlan(p)) { openEnd(end.chapter); return; }
      const y = scrollY; renderPlan(main, p); scrollTo(0, y);
      if (end.chapter) toast(`${end.chapter.title} added. Build my plan will plan it too.`);
      return;
    }
    if (t.dataset.povFor) {
      const s = findScene(p, t.dataset.povFor).scene;
      chooseTeller(p, s, t.value); touch(p);
      if (s.povOk) toast(`Only this scene. To give ${p.codex.find(x => x.id === s.pov).name} more, click them under Who tells the story.`);
      const y = scrollY; renderPlan(main, p); scrollTo(0, y); return;
    }
    if (t.dataset.told) { p.narration = { ...(p.narration || { tense: 'past' }), [t.dataset.told]: t.value }; touch(p); const y = scrollY; renderPlan(main, p); scrollTo(0, y); return; }
    if (t.dataset.statusFor) { findScene(p, t.dataset.statusFor).scene.status = t.value; touch(p); renderPlan(main, p); }
    if (t.dataset.plan === 'chapters') { setChapters(p, t.value); touch(p); const y = scrollY; renderPlan(main, p); scrollTo(0, y); toast('The number of chapters is set. Build the plan again to plan that many.'); return; }
    if (t.dataset.plan === 'pov') { state.ui.povFilter = t.value; renderPlan(main, p); }
    if (t.dataset.goal) renderPlan(main, p);
  };
  main.onsubmit = e => { handleChapterSubmit(e, p); };
  main.onclick = async e => {
    if (handleTellerClick(e, p, () => { const y = scrollY; renderPlan(main, p); scrollTo(0, y); })) return;
    if (handleWeaveClick(e, p, () => { const y = scrollY; renderPlan(main, p); scrollTo(0, y); })) return;
    if (handleTidyClick(e, p, () => { const y = scrollY; renderPlan(main, p); scrollTo(0, y); })) return;
    if (handleStretchClick(e, p, () => { const y = scrollY; renderPlan(main, p); scrollTo(0, y); })) return;
    if (handleChapterClick(e, p, () => { const y = scrollY; renderPlan(main, p); scrollTo(0, y); })) return;
    if (handleSplitClick(e, p, () => { const y = scrollY; renderPlan(main, p); scrollTo(0, y); })) return;
    if (handleLayoutClick(e, p, () => { const y = scrollY; renderPlan(main, p); scrollTo(0, y); })) return;
    if (handleRenameClick(e, p)) return;
    if (await handleHowClick(e, () => renderPlan(main, p))) return;
    if (handleTimelineClick(e, p, () => { const y = scrollY; renderPlan(main, p); scrollTo(0, y); })) return;
    if (handleCalendarClick(e, p, () => { const y = scrollY; renderPlan(main, p); scrollTo(0, y); })) return;
    if (handleStoryClick(e, p, () => { const y = scrollY; renderPlan(main, p); scrollTo(0, y); })) return;
    const gt = e.target.closest('[data-genre],[data-flavour],[data-heat],[data-audience]');
    if (gt && genreClick(gt, p.genre)) { touch(p); state.ui.genreOpen = true; renderPlan(main, p); return; }
    const d = e.target.closest('button[data-draft]');
    if (d) {
      if (d.dataset.draft === 'new') startNewDraft(p);
      else if (d.dataset.draft === 'switch') switchToDraft(p, d.dataset.id);
      else if (d.dataset.draft === 'delete') { if (!confirm('Delete this draft for good?')) return; deleteDraft(p, d.dataset.id); }
      const y = scrollY; renderPlan(main, p); scrollTo(0, y);
      const tag = $('.draft-tag'); if (tag) tag.textContent = (seriesOf(p) ? `${bookLabel(p)} · ` : '') + p.draftName;
      return;
    }
    const b = e.target.closest('[data-plan]');
    if (!b) return;
    const op = b.dataset.plan;
    if (op === 'write-book') {
      const { next } = bookProgress(p);
      if (!next) return;
      state.ui.writeBook = p.id;
      go(`#/b/${p.id}/write/${next}`);
    } else if (op === 'check-book') {
      state.ui.checkBook = p.id;
      go(`#/b/${p.id}/write`);
    } else if (op === 'add-scene') {
      const ch = p.acts.flatMap(a => a.chapters).find(c => c.id === b.dataset.id);
      ch.scenes.push(newScene(`Scene ${ch.scenes.length + 1}`)); touch(p); renderPlan(main, p);
    } else if (op === 'del-scene' || op === 'undo-scene') {
      if (op === 'undo-scene') putSceneBack(p); else if (!deleteScene(p, b.dataset.id)) return;
      touch(p, { now: true });
      const y = scrollY; renderPlan(main, p); scrollTo(0, y);
    } else if (op === 'add-chapter') {
      const a = p.acts.find(a => a.id === b.dataset.id);
      addChapter(p, a); touch(p); renderPlan(main, p);
    } else if (op === 'add-end') {
      const ch = addEnd(p, b.dataset.kind, b.dataset.part);
      if (ch) { touch(p); openEnd(ch); }
    } else if (op === 'add-act') {
      addAct(p); touch(p); renderPlan(main, p);
    } else if (op === 'recap') {
      if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
      const lines = p.acts.flatMap(a => a.chapters.flatMap(c => c.scenes.filter(s => s.summary.trim()).map(s => `- ${c.title} / ${s.title}: ${s.summary}`))).join('\n');
      if (!lines) { toast('Add scene summaries first (or press Summarise scenes).'); return; }
      b.disabled = true; b.textContent = 'Writing the recap…';
      try { p.recap = (await completeText({ settings: state.settings, task: 'memory', maxTokens: 1200, ...recapPrompt(p, lines) })).trim(); touch(p); }
      catch (err) { toast(err.message, 'error'); }
      const y = scrollY; renderPlan(main, p); scrollTo(0, y);
    } else if (op === 'summarise-all') {
      if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
      const todo = p.acts.flatMap(a => a.chapters.flatMap(c => c.scenes)).filter(s => !s.summary.trim() && htmlToText(s.html).length > 80);
      if (!todo.length) { toast('Every written scene already has a summary.'); return; }
      b.disabled = true;
      for (const [i, s] of todo.entries()) {
        b.textContent = `Summarising ${i + 1} of ${todo.length}…`;
        try { s.summary = (await completeText({ settings: state.settings, task: 'memory', ...summaryPrompt(p, s.id) })).trim(); touch(p); }
        catch (err) { toast(err.message, 'error'); break; }
      }
      renderPlan(main, p);
    }
  };
}
