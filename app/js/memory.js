// Memory: what the AI remembers about the book. Every scene gets a short "what happened" note
// (written by the Memory & summaries model from the scene itself), plus the story facts.
// Notes go stale when a scene changes a lot; stale ones are refreshed when you leave the scene
// (if automatic refresh is on) and are flagged on the Memory page.
import { state, $, $$, esc, touch, toast, persistSettings } from './app.js';
import { allScenes, htmlToText, countWords, uid } from './store.js';
import { completeText, pickModel } from './ai.js';
import { howBox, handleHowClick } from './help.js';
import { fold, foldAll } from './fold.js';

const MIN_WORDS = 120;

export function memoState(scene) {
  const words = countWords(htmlToText(scene.html || ''));
  if (words < MIN_WORDS) return scene.memo?.text ? 'fresh' : 'short';
  const m = scene.memo;
  if (!m?.text) return 'none';
  if (m.edited && Math.abs(words - (m.words || 0)) < 300) return 'fresh'; // the author wrote it: keep it unless the scene grew a lot
  const diff = Math.abs(words - (m.words || 0));
  return diff >= 120 || diff / Math.max(words, 1) > 0.15 ? 'stale' : 'fresh';
}

export const memoText = scene => scene.memo?.text || '';
export const autoMemoOn = () => state.settings.autoMemory !== false;

function memoPrompt(p, scene) {
  const text = htmlToText(scene.html || '');
  const pov = p.codex.find(e => e.id === scene.pov);
  return {
    system: 'You keep the memory of a novel for the AIs that write it. From one scene, write what actually happened, so later scenes stay consistent. Plain, short, past tense, use names. Include who is there, what happens, and anything that changes: relationships, secrets revealed or kept, injuries, promises, what people now know. Also keep any new fact later scenes must not contradict: looks, ages, jobs, family, objects, how a place is laid out, what day or season it is. No preamble.',
    messages: [{ role: 'user', content: `Scene: "${scene.title}"${pov ? ` (point of view: ${pov.name})` : ''}\n\n"""\n${text.slice(0, 24000)}\n"""\n\nWrite what happened in this scene: a short paragraph, or a few short bullet points if a lot happens.` }],
  };
}

export async function refreshMemo(p, scene) {
  const out = (await completeText({ settings: state.settings, task: 'memory', maxTokens: 700, ...memoPrompt(p, scene) })).trim();
  if (!out) return false;
  scene.memo = { text: out, words: countWords(htmlToText(scene.html || '')), at: Date.now() };
  touch(p);
  return true;
}

// Called when you leave a scene: refresh its note in the background if it is out of date.
const running = new Set();
export function autoMemo(p, scene) {
  if (!p || !scene || !autoMemoOn() || !pickModel(state.settings, 'memory')) return;
  const st = memoState(scene);
  if (st !== 'stale' && st !== 'none') return;
  if (running.has(scene.id)) return;
  running.add(scene.id);
  refreshMemo(p, scene).catch(() => {}).finally(() => running.delete(scene.id));
}

const STATUS = {
  fresh: '<span class="chip good">✓ Up to date</span>',
  stale: '<span class="chip warn">! Out of date</span>',
  none: '<span class="chip warn">No note yet</span>',
  short: '<span class="chip">Too short to note</span>',
};

export function renderMemory(main, p) {
  p.facts ||= [];
  const scenes = allScenes(p);
  const need = scenes.filter(x => ['stale', 'none'].includes(memoState(x.scene)));
  let lastCh = null;
  main.innerHTML = `
  <div class="memorypage wrap-wide">
    <div class="eyebrow label"><span class="diamond"></span>Memory</div>
    <h1 class="display">What the AI remembers</h1>
    ${howBox('memory', 'What is Memory?', [
      'Every time the AI writes, it reads <b>short notes on what happened</b> in the scenes before (only the ones that matter for the scene it is writing), plus your <b>story facts</b>.',
      'The notes are written by your <b>📋 Memory & summaries</b> model from the scene itself. You can read and correct every one here.',
      'When a scene changes a lot, its note is marked <b>Out of date</b>. With automatic refresh on, it is rewritten when you leave the scene (a fraction of a cent each).',
      'If you edit a note yourself, your words are kept.',
    ])}
    ${foldAll()}
    <div class="row-actions" style="margin:14px 0">
      <button class="btn btn-gold sm" data-mem="all" ${need.length ? '' : 'disabled'}>Refresh ${need.length} out-of-date note${need.length === 1 ? '' : 's'}</button>
      <label class="small"><input type="checkbox" data-mem-auto ${autoMemoOn() ? 'checked' : ''}> Refresh automatically when I leave a scene</label>
    </div>
    <section class="velvet card" ${fold('memory-scenes')}>
      <h2 class="display sm">Scene by scene</h2>
      ${scenes.map(({ chapter, scene }) => {
        const head = chapter !== lastCh ? `${lastCh ? '</div>' : ''}<div ${fold(`mem:${chapter.id}`)}><h3 class="label gold" style="margin-top:18px">${esc(chapter.title)}</h3>` : '';
        lastCh = chapter;
        const st = memoState(scene);
        return `${head}<div class="mem-row" data-scene="${scene.id}">
          <div class="mem-head"><a href="#/b/${p.id}/write/${scene.id}">${esc(scene.title)}</a> ${STATUS[st]}
            ${st !== 'short' ? `<button class="link-btn" data-mem="one" data-id="${scene.id}">↻ Refresh</button>` : ''}</div>
          <textarea class="field" rows="3" data-mem-text="${scene.id}" placeholder="${st === 'short' ? 'Write more of the scene first.' : 'No note yet.'}">${esc(memoText(scene))}</textarea>
        </div>`;
      }).join('')}${scenes.length ? '</div>' : ''}
    </section>
    <section class="velvet card" style="margin-top:18px" ${fold('memory-facts')}>
      <h2 class="display sm">Story facts</h2>
      <p class="muted small">Things that are always true. The AI gets the ones about the people in each scene, plus the general ones. Fixes made with "Fix everywhere" are saved here too.</p>
      ${p.facts.map(f => `<div class="mem-fact"><input class="field" data-fact="${f.id}" value="${esc(f.text)}"><button class="btn-ghost label" data-fact-del="${f.id}">Remove</button></div>`).join('')}
      <div class="mem-fact"><input class="field" id="fact-new" placeholder="Add a fact, e.g. Jonah has a scar through his left eyebrow"><button class="btn btn-outline sm" data-fact-add>Add</button></div>
    </section>
  </div>`;

  main.onclick = async e => {
    if (await handleHowClick(e, () => renderMemory(main, p))) return;
    const b = e.target.closest('[data-mem]');
    if (b) {
      if (!pickModel(state.settings, 'memory')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
      const list = b.dataset.mem === 'all' ? need.map(x => x.scene) : [scenes.find(x => x.scene.id === b.dataset.id).scene];
      b.disabled = true; b.textContent = 'Writing…';
      let done = 0;
      for (const sc of list) { try { if (await refreshMemo(p, sc)) done++; } catch (err) { toast(err.message, 'error'); break; } }
      toast(`${done} note${done === 1 ? '' : 's'} refreshed.`);
      return renderMemory(main, p);
    }
    if (e.target.matches('[data-fact-del]')) { p.facts = p.facts.filter(f => f.id !== e.target.dataset.factDel); touch(p); return renderMemory(main, p); }
    if (e.target.matches('[data-fact-add]')) {
      const v = $('#fact-new').value.trim(); if (!v) return;
      p.facts.push({ id: uid(), text: v }); touch(p); return renderMemory(main, p);
    }
  };
  main.onchange = e => {
    if (e.target.matches('[data-mem-auto]')) { state.settings.autoMemory = e.target.checked; persistSettings(); return; }
    if (e.target.matches('[data-mem-text]')) {
      const sc = scenes.find(x => x.scene.id === e.target.dataset.memText).scene;
      const v = e.target.value.trim();
      sc.memo = v ? { text: v, words: countWords(htmlToText(sc.html || '')), at: Date.now(), edited: true } : null;
      touch(p);
      e.target.closest('.mem-row').querySelector('.chip').outerHTML = STATUS[memoState(sc)];
    }
    if (e.target.matches('[data-fact]')) { const f = p.facts.find(x => x.id === e.target.dataset.fact); if (f) { f.text = e.target.value.trim(); touch(p); } }
  };
}
