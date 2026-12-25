// Voice page: the standout feature. Every POV scene scored against its character's voice,
// plus the pinned corrections that every check honours.
import { $, esc, touch, go } from './app.js';
import { allScenes, htmlToText, countWords, uid } from './store.js';
import { quickCheck } from './voice.js';
import { howBox, handleHowClick } from './help.js';
import { fold, foldAll } from './fold.js';

export function renderVoice(main, p) {
  const chars = p.codex.filter(e => e.type === 'character');
  const rows = allScenes(p).filter(x => x.scene.pov).map(x => {
    const text = htmlToText(x.scene.html);
    const ch = p.codex.find(e => e.id === x.scene.pov);
    const q = ch && countWords(text) >= 30 ? quickCheck({ character: ch, text, corrections: p.corrections, others: chars }) : null;
    return { ...x, ch, q, words: countWords(text) };
  });
  const scored = rows.filter(r => r.q && r.q.score != null);
  const avg = scored.length ? Math.round(scored.reduce((n, r) => n + r.q.score, 0) / scored.length) : null;

  main.innerHTML = `
  <div class="voicepage wrap-wide">
    <div class="eyebrow label"><span class="diamond"></span>Voice</div>
    <h1 class="display">Every voice stays its own</h1>
    ${howBox('voice', 'How the voice check works', [
      'Give each POV character a <b>voice sample</b> in the Codex: a few lines that sound exactly like them.',
      'Set each scene\'s <b>point of view</b> (Write, then the Scene tab on the right).',
      'This page then scores every scene: <b>does it still sound like that character?</b> A low score means the voice is drifting.',
      'Add <b>corrections</b> at the bottom, like <i>Mara never says "actually"</i>. Every check flags them from then on.',
      'For line-by-line notes and fixes, open a scene and use the <b>Voice</b> tab on the right.',
    ])}

    ${foldAll()}
    <section class="fold-group" ${fold('voice-scores')}><h2 class="display sm">Scores</h2>
    <div class="voice-top">
      <div class="velvet card corners glow book-score">
        <span class="label small">Whole book</span>
        <span class="score gold-text">${avg != null ? avg + '%' : '—'}</span>
        <span class="small muted">${scored.length} of ${rows.length} POV scenes checked</span>
      </div>
      <div class="voice-grid">
        ${chars.map(c => {
          const mine = scored.filter(r => r.ch === c);
          const a = mine.length ? Math.round(mine.reduce((n, r) => n + r.q.score, 0) / mine.length) : null;
          return `<a class="velvet voice-card" href="#/b/${p.id}/codex/${c.id}">
            <span class="label">${esc(c.name)}</span>
            <span class="display gold-text sm">${a != null ? a + '%' : '—'}</span>
            <span class="small ${c.voiceSample ? 'muted' : 'bad'}">${c.voiceSample ? `${mine.length} scene${mine.length === 1 ? '' : 's'} · sample ${countWords(c.voiceSample)} words` : 'Needs a voice sample'}</span>
          </a>`;
        }).join('') || `<p class="muted">Add characters in the <a href="#/b/${p.id}/codex">Codex</a> and give them voice samples.</p>`}
      </div>
    </div>

    </section>
    <section class="fold-group" ${fold('voice-scenes')}><h2 class="display sm">Scene by scene</h2>
    ${rows.length ? `<div class="vtable">${rows.map(r => `
      <a class="vrow" href="#/b/${p.id}/write/${r.scene.id}">
        <span class="vname"><span class="muted small">${esc(r.chapter.title)}</span><br>${esc(r.scene.title)}</span>
        <span class="small">${esc(r.ch?.name || '?')}</span>
        <span class="vbar">${r.q && r.q.score != null ? `<span class="bar"><span style="width:${r.q.score}%" class="${r.q.score < 70 ? 'low' : r.q.score < 85 ? 'mid' : ''}"></span></span><b>${r.q.score}%</b>` : `<span class="muted small">${r.words < 30 ? 'Not enough text yet' : 'No voice sample'}</span>`}</span>
        <span class="small muted vnote">${r.q ? esc(r.q.hits.length ? `Pinned rule broken: "${r.q.hits[0].phrase}"` : (r.q.notes[0]?.text || r.q.verdict)) : ''}</span>
      </a>`).join('')}</div>` : `<p class="muted">Set a point of view on your scenes (Write → Scene tab) to check them here.</p>`}

    </section>
    <section class="fold-group" ${fold('voice-corrections')}><h2 class="display sm">Corrections that stick</h2>
    <p class="lede">Tell it once and it remembers. Put a word in quotes after "never" and the check flags it every time, e.g. <i>Mara never says "actually"</i>. The AI also follows these when it drafts.</p>
    <div class="velvet card">
      <div class="corr-row">
        <select class="field sm" id="corr-who"><option value="">Everyone</option>${chars.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
        <input id="corr-text" class="field" placeholder='e.g. Elias never says "okay"'>
        <button class="btn btn-gold sm" data-v="pin">Pin it</button>
      </div>
      ${p.corrections.length ? p.corrections.map(c => `
        <div class="corr"><span class="diamond"></span><div>${esc(c.text)} <span class="muted small">${c.characterId ? '· ' + esc(p.codex.find(e => e.id === c.characterId)?.name || '') : '· everyone'}</span></div><button class="x" data-v="unpin" data-id="${c.id}" title="Remove">✕</button></div>`).join('')
        : '<p class="empty">No corrections pinned yet.</p>'}
    </div></section>
  </div>`;

  const pin = () => {
    const text = $('#corr-text').value.trim();
    if (!text) return;
    p.corrections.push({ id: uid(), text, characterId: $('#corr-who').value });
    touch(p); renderVoice(main, p);
  };
  main.onclick = async e => {
    if (await handleHowClick(e, () => renderVoice(main, p))) return;
    const b = e.target.closest('[data-v]');
    if (!b) return;
    e.preventDefault();
    if (b.dataset.v === 'pin') pin();
    if (b.dataset.v === 'unpin') { p.corrections = p.corrections.filter(c => c.id !== b.dataset.id); touch(p); renderVoice(main, p); }
  };
  main.onkeydown = e => { if (e.target.id === 'corr-text' && e.key === 'Enter') pin(); };
}
