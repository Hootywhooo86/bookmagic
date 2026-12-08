// Plan view: the whole book as an outline of scene cards, plus book details and goals.
import { state, $, esc, touch, go, toast, fmt } from './app.js';
import { newScene, newChapter, newAct, findScene, htmlToText, SCENE_STATUSES, projectWords } from './store.js';
import { completeText, pickModel } from './ai.js';
import { summaryPrompt } from './prompts.js';

export function renderPlan(main, p) {
  const povFilter = state.ui.povFilter || '';
  const chars = p.codex.filter(e => e.type === 'character');
  const total = projectWords(p);
  const pct = Math.min(100, Math.round(total / Math.max(p.goals.total, 1) * 100));
  main.innerHTML = `
  <div class="plan wrap-wide">
    <div class="plan-head">
      <div>
        <div class="eyebrow label"><span class="diamond"></span>Plan</div>
        <input class="display title-input" data-book="title" value="${esc(p.title)}" aria-label="Book title">
        <input class="field author-input" data-book="author" value="${esc(p.author)}" placeholder="Author name">
      </div>
      <div class="velvet goals-card">
        <div class="label small">Goals</div>
        <label class="small">Words a day <input class="field sm" type="number" min="0" step="50" data-goal="daily" value="${p.goals.daily}"></label>
        <label class="small">Book length <input class="field sm" type="number" min="0" step="1000" data-goal="total" value="${p.goals.total}"></label>
        <div class="small muted">${fmt(total)} of ${fmt(p.goals.total)} words (${pct}%)</div>
        <span class="goal-track wide"><span style="width:${pct}%"></span></span>
      </div>
    </div>
    <div class="plan-tools">
      <label class="small">Show POV
        <select class="field sm" data-plan="pov"><option value="">Everyone</option>${chars.map(c => `<option value="${c.id}" ${c.id === povFilter ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      </label>
      <button class="btn btn-outline sm" data-plan="summarise-all">✦ Summarise scenes that have no summary</button>
    </div>
    ${p.acts.map(a => `
      <section class="plan-act">
        <h2 class="display sm">${esc(a.title)}</h2>
        ${a.chapters.map(c => `
          <div class="plan-ch">
            <div class="plan-ch-title label">${esc(c.title)} <span class="muted">· ${fmt(c.scenes.reduce((n, s) => n + s.words, 0))} words</span></div>
            <div class="cards">
              ${c.scenes.map(s => {
                const pov = p.codex.find(e => e.id === s.pov);
                const dim = povFilter && s.pov !== povFilter;
                return `
                <article class="scard velvet ${dim ? 'dim' : ''}" data-scene="${s.id}">
                  <header>
                    <a class="label" href="#/b/${p.id}/write/${s.id}">${esc(s.title)}</a>
                    <span class="chip st-${s.status.toLowerCase()}">${s.status}</span>
                  </header>
                  <div class="small muted">${pov ? 'POV ' + esc(pov.name) : 'No POV'} · ${fmt(s.words)} words</div>
                  <textarea class="field plain" rows="4" data-summary="${s.id}" placeholder="What happens here?">${esc(s.summary)}</textarea>
                  <div class="row-actions">
                    <select class="field xs" data-status-for="${s.id}">${SCENE_STATUSES.map(x => `<option ${x === s.status ? 'selected' : ''}>${x}</option>`).join('')}</select>
                    <a class="link-btn" href="#/b/${p.id}/write/${s.id}">Write</a>
                  </div>
                </article>`;
              }).join('')}
              <button class="scard add" data-plan="add-scene" data-id="${c.id}">+ Scene</button>
            </div>
          </div>`).join('')}
        <button class="btn-ghost label" data-plan="add-chapter" data-id="${a.id}">+ Chapter</button>
      </section>`).join('')}
    <button class="btn btn-outline" data-plan="add-act">+ Act</button>
  </div>`;

  main.oninput = e => {
    const t = e.target;
    if (t.dataset.summary) { findScene(p, t.dataset.summary).scene.summary = t.value; touch(p); }
    if (t.dataset.book) { p[t.dataset.book] = t.value; touch(p); const bt = $('.book-title'); if (bt && t.dataset.book === 'title') bt.textContent = t.value; }
    if (t.dataset.goal) { p.goals[t.dataset.goal] = Math.max(0, Number(t.value) || 0); touch(p); }
  };
  main.onchange = e => {
    const t = e.target;
    if (t.dataset.statusFor) { findScene(p, t.dataset.statusFor).scene.status = t.value; touch(p); renderPlan(main, p); }
    if (t.dataset.plan === 'pov') { state.ui.povFilter = t.value; renderPlan(main, p); }
    if (t.dataset.goal) renderPlan(main, p);
  };
  main.onclick = async e => {
    const b = e.target.closest('[data-plan]');
    if (!b) return;
    const op = b.dataset.plan;
    if (op === 'add-scene') {
      const ch = p.acts.flatMap(a => a.chapters).find(c => c.id === b.dataset.id);
      ch.scenes.push(newScene(`Scene ${ch.scenes.length + 1}`)); touch(p); renderPlan(main, p);
    } else if (op === 'add-chapter') {
      const a = p.acts.find(a => a.id === b.dataset.id);
      a.chapters.push(newChapter(`Chapter ${p.acts.reduce((k, a) => k + a.chapters.length, 0) + 1}`)); touch(p); renderPlan(main, p);
    } else if (op === 'add-act') {
      p.acts.push(newAct(`Act ${p.acts.length + 1}`)); touch(p); renderPlan(main, p);
    } else if (op === 'summarise-all') {
      if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
      const todo = p.acts.flatMap(a => a.chapters.flatMap(c => c.scenes)).filter(s => !s.summary.trim() && htmlToText(s.html).length > 80);
      if (!todo.length) { toast('Every written scene already has a summary.'); return; }
      b.disabled = true;
      for (const [i, s] of todo.entries()) {
        b.textContent = `✦ Summarising ${i + 1} of ${todo.length}…`;
        try { s.summary = (await completeText({ settings: state.settings, task: 'chat', ...summaryPrompt(p, s.id) })).trim(); touch(p); }
        catch (err) { toast(err.message, 'error'); break; }
      }
      renderPlan(main, p);
    }
  };
}
