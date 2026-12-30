// AI settings: bring your own key, pick models, see recommendations.
import { state, $, $$, esc, persistSettings, toast, touch } from './app.js';
import { PROVIDERS, TAG_LABELS, BADGES, badgesFor, badgeText, bestFor, providerById, modelsFor, isConnected, suggestedModel, chosenModel, alive, modelName, baseUrlFor, splitUncensored } from './providers.js';
import { listModels, completeText } from './ai.js';
import { signedIn } from './sync.js';
import { AUTO_MODES, autoMode, MOOD_WORD_MODES } from './mood.js';
import { DEFAULT_INSTRUCTIONS, instructionsFor } from './instructions.js';
import { presets, activePreset, savePreset, applyPreset, deletePreset, presetChanged } from './presets.js';
import { fold } from './fold.js';

const TASKS = [
  { id: 'draft', short: 'Banter, plot and everyday scenes.', label: 'Drafting & rewriting', hint: 'Continue a scene, write from beats, rewrite a passage. Pick the best prose model you can afford.' },
  { id: 'chat', short: 'Ideas and plans, adult and dark themes included.', label: 'Chat & brainstorming', hint: 'Talk through plot, characters and ideas, plus the Plan, Layers, Relationships, Codex interviews and word-finding. Every request tells the AI this is adult fiction, so it can talk about sex scenes, positions, abduction and torture as plot without refusing. If it still refuses, a backup 18+ friendly model answers instead and you get a note. Pick a model that is 18+ friendly (DeepSeek V4.1 Flash is the default through OpenRouter).' },
  { id: 'slow', short: 'Tension, longing, the almost-kiss.', label: 'Slow burn', hint: 'Used for scenes marked Slow burn: tension, longing, lingering looks, the almost-kiss. Starts on Kimi K3.1 Pro through OpenRouter. Flip a scene to Slow burn in the editor while you write.' },
  { id: 'romance', short: 'Confessions, jealousy, aftercare.', label: 'Romance & emotion', hint: 'Used for scenes marked Romance: confessions, jealousy, aftercare and book-boyfriend moments. Needs a model that stays in the moment instead of fading to black. Starts on Aion 3.5 through OpenRouter (GLM 5.4 is a good backup).' },
  { id: 'spicy', short: 'Explicit scenes for 2 or 3.', label: 'Steamy scenes', hint: 'Switches in by itself for scenes marked Steamy (also for "More intense" in those scenes). Pick an 18+ friendly model. The ones under 🔓 Uncensored were made not to refuse or tone things down; they are smaller models, so compare the prose on one scene. If your model refuses while writing from beats or with Continue, a backup writes it, and an uncensored one after that. You can flip between Story, Slow burn and Steamy in the editor while you write.' },
  { id: 'group', short: 'Explicit scenes with 4 or more.', label: 'Steamy scenes (4+ characters / group)', hint: 'Takes over from the Steamy model when 4 or more people are in the scene. Asks you who\'s where first (body positions, places in the room) and keeps track of everyone. Automatic uses your Steamy model.' },
  { id: 'action', short: 'Fights, chases and danger.', label: 'Action & fights', hint: 'Used for scenes marked Action: fights, chases, danger, violence. Some models soften or cut violence, so pick one that doesn\'t (Grok, DeepSeek and GLM write it fully). Tracks who\'s where, weapons and injuries. Starts on GLM 5.3 through OpenRouter (DeepSeek V4.1 Flash is a good backup).' },
  { id: 'dark', short: 'Captivity, cruelty, mind games.', label: 'Dark & psychological', hint: 'Used for scenes marked Dark: torture, captivity, cruelty, manipulation, dread. Slow and inside the head, with the cost carried forward. Many models refuse or soften this, so pick one that doesn\'t. Starts on Kimi K3.1 Pro through OpenRouter (GLM is a good backup).' },
  { id: 'polish', short: 'A last line edit on finished scenes.', label: 'Final polish', hint: 'A line edit for finished scenes: word choice, rhythm and repeated words, without changing what happens. Starts on GLM 5.4 through OpenRouter.' },
  { id: 'memory', short: 'Summaries the other AIs remember by.', label: 'Memory & summaries', hint: 'Writes the scene summaries and series recaps the other AIs remember the story by. A cheap, accurate model is best. Starts on DeepSeek V4.1 Flash through OpenRouter.' },
  { id: 'taste', short: 'Reads books you love, names what they do.', label: 'Style coach', hint: 'Used on the Style page: when you mark a passage you love in an uploaded book, it explains what the author is doing and turns it into a how-to; it also maps tension ladders. Pick a model that handles adult books without refusing. Starts on Kimi K3.1 Pro through OpenRouter, otherwise your Chat model.' },
  { id: 'check', short: 'A second pair of eyes that finds slips.', label: 'Read-through', hint: 'Reads a page, a chapter or the whole book and lists slips, loose ends and facts that don\'t match (Check tab on the Write page). It works best as a different AI from the ones that write your scenes. On Automatic it starts on GLM 5.4 through OpenRouter and switches to another model if GLM 5.4 wrote the part being checked. Pick one that is 18+ friendly, or it may refuse steamy chapters.' },
  { id: 'voice', short: 'Notes on where a POV voice drifts.', label: 'Deep voice check', hint: 'Line-by-line notes on POV drift. A careful, strong model gives the best notes.' },
];

const ADULT_LABELS = { yes: '18+ allowed', depends: '18+ depends on model', no: 'Blocks 18+' };

function tagChips(m, p) {
  const goods = p ? badgesFor(p, m) : (m.good || []);
  const chips = goods.map(g => `<span class="chip badge" title="Best at: ${esc(BADGES[g].label)}">${BADGES[g].emoji}</span>`)
    .concat((m.tags || []).map(t => `<span class="chip ${t === 'best' ? 'gold' : ''}">${TAG_LABELS[t]}</span>`));
  if (m.checked === false) chips.push('<span class="chip warn" title="We could not confirm this model name yet. Press Load models to check it against your account.">Check name</span>');
  if (m.missing) chips.push('<span class="chip warn" title="Your key\'s live model list does not include this one.">Not in your list</span>');
  return chips.join('');
}

// A small ⓘ that opens the full explanation in a pop-up beside it (click or tap; Esc or a tap elsewhere closes it).
export function infoTip(text) {
  return `<span class="info"><button type="button" class="info-btn" data-info aria-label="What is this?" aria-expanded="false">ⓘ</button><span class="info-pop" role="tooltip" hidden>${text}</span></span>`;
}

// "✎ Instructions": the author's own guidance for this job, sent with every request for it.
// Presets bar: switch between saved setups, save the current one, and pick one per book.
function presetBar() {
  const a = activePreset();
  const books = state.projects.filter(p => !p.deleted);
  return `<div class="preset-bar">
    <span class="label">Preset</span> ${infoTip('A preset saves every choice on this card under a name: the model for each job, your instructions, Setting the mood and creativity. Switch between them here. Give a book its own preset and opening that book switches to it. Presets are saved to your account.')}
    <select class="field sm" data-preset-pick><option value="">${presets().length ? 'Pick a preset…' : 'No presets yet'}</option>${presets().map(x => `<option value="${x.id}" ${a?.id === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
    ${a ? `<span class="muted small">${presetChanged() ? 'Changed since saved.' : 'In use.'}</span>${presetChanged() ? ` <button class="btn btn-outline sm" data-preset="update">Update "${esc(a.name)}"</button>` : ''}` : ''}
    <input class="field sm" id="preset-name" placeholder="Name, e.g. Romance novel writer" value="">
    <button class="btn btn-gold sm" data-preset="save">Save current as preset</button>
    ${a ? `<button class="btn-ghost label" data-preset="delete">Delete "${esc(a.name)}"</button>` : ''}
    ${a && books.length ? `<label class="small">Use "${esc(a.name)}" for book <select class="field sm" data-preset-book><option value="">choose a book…</option>${books.map(b => `<option value="${b.id}" ${b.preset === a.id ? 'selected' : ''}>${esc(b.title)}${b.preset === a.id ? ' ✓' : ''}</option>`).join('')}</select></label>` : ''}
  </div>`;
}

let instrTimer;
function instrBox(task) {
  const own = state.settings.taskInstructions?.[task];
  const text = instructionsFor(state.settings, task);
  const tag = own != null ? (own.trim() ? 'yours' : 'off') : DEFAULT_INSTRUCTIONS[task] ? 'suggested' : '';
  return `<details class="instr"><summary class="link-btn">✎ Instructions${tag ? ` <span class="muted">(${tag})</span>` : ''}</summary>
    <textarea class="field" rows="8" data-instr="${task}" placeholder="Tell this AI how to write, in your own words. Sent with every request for this job.">${esc(text)}</textarea>
    <p class="muted small">Saved as you type, and synced to your account. ${DEFAULT_INSTRUCTIONS[task] && own != null ? `<button class="link-btn" data-instr-reset="${task}">Back to the suggested text</button>` : ''}</p>
  </details>`;
}

function taskEmoji(task) {
  const b = Object.values(BADGES).find(x => x.task === task);
  return b ? b.emoji + ' ' : '';
}

// Said under a job whose model was switched off: who does it now, and how to make that the choice.
function goneNote(task) {
  const s = state.settings, was = chosenModel(s, task), now = was && alive(s, task, was);
  if (!was || now.model === was.model) return '';
  return `<p class="small" data-gone="${task}"><b>${esc(modelName(s, was))} has been switched off by its provider.</b> ${esc(modelName(s, now))} does this job now. Pick another in the list, or <button type="button" class="link-btn" data-keep="${task}">keep ${esc(modelName(s, now))}</button>.</p>`;
}

function modelOptions(task) {
  const s = state.settings;
  const chosen = alive(s, task, s.tasks[task]) || {};
  const auto = suggestedModel(s, task);
  let html = `<option value="">Automatic${auto ? ` (now: ${esc(providerById(auto.provider).name)} · ${esc(auto.model)})` : ''}</option>`;
  const first = html; html = '';
  let uncensored = '';
  PROVIDERS.filter(p => isConnected(p, s)).forEach(p => {
    const models = modelsFor(p, s);
    if (!models.length) return;
    // Models that are best at this job come first, marked ★ and with their badges.
    const rows = models.map(m => ({ m, goods: badgesFor(p, m) })).map(r => ({ ...r, top: bestFor(r.goods, task) }));
    rows.sort((a, b) => (b.top - a.top));
    const option = ({ m, goods, top }) => {
      const v = `${p.id}::${m.id}`;
      const badges = badgeText(goods);
      const tagText = (m.tags || []).filter(t => t !== 'spicy' || !goods.includes('spicy')).map(t => TAG_LABELS[t]).join(', ');
      return `<option value="${esc(v)}" ${chosen.provider === p.id && chosen.model === m.id ? 'selected' : ''}>${top ? '★ ' : ''}${badges ? badges + ' ' : ''}${esc(m.label)}${tagText ? ' — ' + tagText : ''}</option>`;
    };
    const [free, rest] = splitUncensored(rows, task);
    if (free.length) uncensored += `<optgroup label="🔓 Uncensored, on ${esc(p.name)}">${free.map(option).join('')}</optgroup>`;
    if (rest.length) html += `<optgroup label="${esc(p.name)}">${rest.map(option).join('')}</optgroup>`;
  });
  return first + uncensored + html;
}

function providerCard(p) {
  const s = state.settings;
  const conf = s.providers[p.id] || {};
  const on = isConnected(p, s);
  const models = modelsFor(p, s);
  return `
  <article class="provider velvet ${on ? 'on' : ''}" data-provider="${p.id}">
    <header>
      <div>
        <h3 class="label">${esc(p.name)}</h3>
        ${p.starter ? '<span class="chip gold">Recommended start</span>' : ''}
        ${p.adult ? `<span class="chip adult-${p.adult}" title="${esc(p.adultNote)}">${ADULT_LABELS[p.adult]}</span>` : ''}
      </div>
      <span class="status label ${on ? 'ok' : ''}">${on ? 'Connected' : 'Not connected'}</span>
    </header>
    <p class="muted small">${esc(p.blurb)}</p>
    ${p.adult ? `<p class="small adult-note">${esc(p.adultNote)}</p>` : ''}
    ${p.noKey ? '' : `
    <label class="lbl">API key ${p.keyUrl ? `<a href="${p.keyUrl}" target="_blank" rel="noopener">Get a key</a>` : ''}</label>
    <div class="key-row">
      <input class="field" type="password" autocomplete="off" spellcheck="false" data-field="apiKey" placeholder="Paste your ${esc(p.name)} key" value="${esc(conf.apiKey || '')}">
      <button class="btn-ghost label" data-act="toggle-key" title="Show or hide">Show</button>
    </div>`}
    ${p.editableUrl ? `
    <label class="lbl">Web address</label>
    <input class="field" data-field="baseUrl" placeholder="https://…/v1" value="${esc(conf.baseUrl || p.baseUrl)}">` : ''}
    <div class="prov-actions">
      <button class="btn btn-gold sm" data-act="save-provider">${on ? 'Update' : p.noKey ? 'Turn on' : 'Save key'}</button>
      <button class="btn btn-outline sm" data-act="test-provider" ${on ? '' : 'disabled'}>Test</button>
      <button class="btn btn-outline sm" data-act="load-models" ${on ? '' : 'disabled'}>Load models</button>
      ${on ? '<button class="btn-ghost label danger" data-act="disconnect-provider">Disconnect</button>' : ''}
    </div>
    <div class="prov-msg small" aria-live="polite"></div>
    ${models.length ? `
    <details ${on ? 'open' : ''}>
      <summary class="label">${models.filter(m => m.curated).length} recommended${conf.liveModels?.length ? ` · ${conf.liveModels.length} available to your key` : ''}</summary>
      <ul class="model-list">
        ${models.filter(m => m.curated).map(m => `<li><span class="mname">${esc(m.label)}</span><code>${esc(m.id)}</code><span class="chips">${tagChips(m, p)}</span></li>`).join('')}
        ${models.filter(m => m.live).length ? `<li class="more muted small">Plus ${models.filter(m => m.live).length} more from your live list. Pick any of them in "Which AI does what" above.</li>` : ''}
      </ul>
    </details>` : `<p class="muted small">${p.noKey ? 'Press Load models once it is running to see the models you have installed.' : 'Press Load models after saving your key to see every model it can use.'}</p>`}
  </article>`;
}

export function renderSettings(main) {
  const s = state.settings;
  const connected = PROVIDERS.filter(p => isConnected(p, s));
  main.innerHTML = `
  <div class="settings wrap-wide">
    <div class="page-head">
      <h1 class="display">AI settings</h1>
      <p class="lede">Connect any provider with your own key. Bookmagic sends your words straight from this browser to the provider you choose.</p>
      ${!signedIn() ? '<div class="hint velvet small"><div><b>Save these settings to your account:</b> <a href="#/account">sign in</a> and every provider, model choice and setting here follows you to your other computers.</div></div>'
        : '<p class="muted small"><span class="good">☁ Saved to your account</span>, keys included (stored encrypted). They load by themselves on any device where you sign in.</p>'}
    </div>

    <section class="velvet card" ${fold('ai-tasks')}>
      <h2 class="display sm">Which AI does what</h2>
      ${connected.length ? '' : '<p class="muted" style="margin-top:8px">Connect a provider below first. New here? Groq has a free tier, and OpenRouter gives you every major model with one key.</p>'}
      <p class="muted small badge-legend" style="margin-top:8px">What each model is best at: ${Object.values(BADGES).map(b => `<span class="nowrap">${b.emoji} ${esc(b.label)}</span>`).join(' · ')}. In each list, ★ marks the models that are best for that job; they come first.</p>
      ${presetBar()}
      <div class="tasks">
        ${TASKS.map(t => `
          <div class="task">
            <div><span class="label">${taskEmoji(t.id)}${t.label}</span> ${infoTip(t.hint)}<p class="muted small">${t.short}</p>${goneNote(t.id)}${instrBox(t.id)}</div>
            <select class="field" data-task="${t.id}" ${connected.length ? '' : 'disabled'}>${modelOptions(t.id)}</select>
          </div>`).join('')}
        <div class="task">
          <div><span class="label">Setting the mood</span> ${infoTip('Reads the beats, your direction and the last few paragraphs (on this device, free), and moves between Banter, Slow burn, Romance, Steamy, Action and Dark. Full auto switches the AI by itself and tells you. One-tap suggestion shows a suggestion you can tap. Off: only you switch, with the toolbar button.')}<p class="muted small">${esc(AUTO_MODES.find(m => m.id === autoMode()).hint)}</p>
            <details class="instr"><summary class="link-btn">✎ Your trigger words</summary>
              <p class="muted small">Words or phrases that should push a scene into a mode, on top of the built-in ones. Separate them with commas. Names, pet names, places or phrases only your books use work well, e.g. "the den, Alpha, knot" for Steamy.</p>
              ${MOOD_WORD_MODES.map(([m, label]) => `<label class="small">${label}<textarea class="field" rows="2" data-mood-words="${m}" placeholder="e.g. ${{ slow: 'almost, his hoodie, nearly', romance: 'our girl, choose us, home', spicy: 'the den, knot, breeding', action: 'the pack, rogue, shift', dark: 'the cellar, the Order, leash', draft: 'school run, coffee shop, gossip' }[m]}">${esc(s.moodWords?.[m] || '')}</textarea></label>`).join('')}
            </details></div>
          <div class="seg sm auto-mood" role="group" aria-label="Setting the mood">${AUTO_MODES.map(m => `<button class="${autoMode() === m.id ? 'on' : ''}" data-auto-mood="${m.id}">${m.label}</button>`).join('')}</div>
        </div>
        <div class="task">
          <div><span class="label">Creativity for drafting</span><p class="muted small">Lower keeps close to your beats. Higher takes more risks. Claude models set this themselves.</p></div>
          <div class="slider"><input type="range" min="0" max="1.2" step="0.05" value="${s.creativity}" data-act="creativity"><span id="creativity-val">${Number(s.creativity).toFixed(2)}</span></div>
        </div>
      </div>
      <p class="legend muted small">★ best for prose · ☆ recommended for something specific · "Check name" means press Load models to confirm the name with your account</p>
    </section>

    <section ${fold('ai-providers')}><h2 class="display sm section-title">Providers</h2>
    <div class="providers">${PROVIDERS.map(providerCard).join('')}</div></section>

    <p class="muted small fine">Running Ollama or LM Studio? Browsers only let a website talk to them when they allow it: start Ollama with <code>OLLAMA_ORIGINS=${esc(location.origin)}</code>, or turn on CORS in LM Studio's server settings.</p>
  </div>`;

  const pill = $('.ai-pill');
  if (pill) { const ready = !!suggestedModel(s, 'chat'); pill.classList.toggle('ok', ready); pill.textContent = ready ? 'AI on' : 'Connect AI'; }
  main.onclick = async e => {
    const pb = e.target.closest('[data-preset]');
    if (pb) {
      const a = activePreset();
      if (pb.dataset.preset === 'save') {
        const name = $('#preset-name').value.trim();
        if (!name) { toast('Type a name for the preset first.'); $('#preset-name').focus(); return; }
        await savePreset(name); toast(`Saved as "${name}".`);
      } else if (pb.dataset.preset === 'update' && a) { await savePreset(a.name); toast(`"${a.name}" updated.`); }
      else if (pb.dataset.preset === 'delete' && a) { await deletePreset(a.id); toast(`"${a.name}" deleted.`); }
      renderSettings(main); return;
    }
    const ir = e.target.closest('[data-instr-reset]');
    if (ir) { if (s.taskInstructions) delete s.taskInstructions[ir.dataset.instrReset]; await persistSettings(); renderSettings(main); return; }
    const keep = e.target.closest('[data-keep]');
    if (keep) { const id = keep.dataset.keep, k = alive(s, id, chosenModel(s, id)); s.tasks[id] = { provider: k.provider, model: k.model }; await persistSettings(); renderSettings(main); return; }
    const am = e.target.closest('[data-auto-mood]');
    if (am) { s.autoMood = am.dataset.autoMood; await persistSettings(); renderSettings(main); return; }
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const card = el.closest('[data-provider]');
    const pid = card?.dataset.provider;
    const p = pid && providerById(pid);
    const msg = card && $('.prov-msg', card);
    const say = (t, kind = '') => { if (msg) { msg.textContent = t; msg.className = 'prov-msg small ' + kind; } };
    const act = el.dataset.act;
    if (act === 'toggle-key') {
      const inp = $('[data-field="apiKey"]', card);
      inp.type = inp.type === 'password' ? 'text' : 'password';
      el.textContent = inp.type === 'password' ? 'Show' : 'Hide';
    } else if (act === 'save-provider') {
      const conf = s.providers[pid] ||= {};
      $$('[data-field]', card).forEach(i => { conf[i.dataset.field] = i.value.trim(); });
      if (!p.noKey && !conf.apiKey) { say('Paste a key first.', 'bad'); return; }
      if (p.editableUrl && !conf.baseUrl) { say('Add the web address first.', 'bad'); return; }
      conf.enabled = true;
      await persistSettings();
      renderSettings(main);
      toast(`${p.name} connected. Press Test to make sure it works.`);
    } else if (act === 'disconnect-provider') {
      delete s.providers[pid];
      Object.values(s.tasks).forEach(t => { if (t.provider === pid) { t.provider = ''; t.model = ''; } });
      await persistSettings();
      renderSettings(main);
    } else if (act === 'load-models') {
      say('Asking for the model list…');
      try {
        const list = await listModels(pid, s);
        s.providers[pid].liveModels = list;
        await persistSettings();
        renderSettings(main);
        toast(`${p.name}: ${list.length} models available to your key.`);
      } catch (err) { say(err.message, 'bad'); }
    } else if (act === 'test-provider') {
      const model = modelsFor(p, s).find(m => !m.missing && m.tags?.length) || modelsFor(p, s)[0];
      if (!model) { say('Press Load models first, so there is a model to test with.', 'bad'); return; }
      say(`Testing with ${model.label}…`);
      try {
        const out = await completeText({ settings: s, task: 'chat', exact: true, pick: { provider: pid, model: model.id }, maxTokens: 30,
          messages: [{ role: 'user', content: 'Reply with exactly: The ink is dry.' }] });
        say(`Works. ${model.label} says: "${out.trim().slice(0, 80)}"`, 'good');
      } catch (err) { say(err.message, 'bad'); }
    }
  };
  main.onchange = async e => {
    if (e.target.dataset.instr || e.target.dataset.moodWords) { clearTimeout(instrTimer); await persistSettings(); return; }
    if (e.target.matches('[data-preset-pick]')) { if (e.target.value) applyPreset(e.target.value); renderSettings(main); return; }
    if (e.target.matches('[data-preset-book]')) {
      const b = state.projects.find(p => p.id === e.target.value), a = activePreset();
      if (b && a) { b.preset = a.id; touch(b); toast(`"${b.title}" will use "${a.name}".`); }
      renderSettings(main); return;
    }
    const sel = e.target.closest('[data-task]');
    if (sel) {
      const [provider, ...rest] = sel.value.split('::');
      s.tasks[sel.dataset.task] = { provider: provider || '', model: rest.join('::') || '' };
      await persistSettings();
      if ($('[data-gone]', main)) renderSettings(main);
    }
  };
  main.oninput = async e => {
    if (e.target.dataset.moodWords) {
      (s.moodWords ||= {})[e.target.dataset.moodWords] = e.target.value;
      clearTimeout(instrTimer); instrTimer = setTimeout(() => persistSettings(), 600);
      return;
    }
    if (e.target.dataset.instr) {
      (s.taskInstructions ||= {})[e.target.dataset.instr] = e.target.value;
      clearTimeout(instrTimer); instrTimer = setTimeout(() => persistSettings(), 600);
      return;
    }
    if (e.target.dataset.act === 'creativity') {
      s.creativity = Math.round(Number(e.target.value) * 100) / 100;
      $('#creativity-val').textContent = s.creativity.toFixed(2);
      await persistSettings();
    }
  };
}

export { baseUrlFor };
