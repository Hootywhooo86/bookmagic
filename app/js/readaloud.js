// Read aloud: the browser's own voices read the scene, with a different voice for each character's
// dialogue and one for the narration. Free, works offline, sounds a little robotic.
// Who is speaking: the character named in the narration around the quote ("…," Ryan said),
// otherwise the character from the line before last, as conversations usually go back and forth.
import { state, esc, toast, persistSettings } from './app.js';
import { regexFor } from './codex.js';

const synth = window.speechSynthesis;
let run = null; // { stop: bool, paras, idx }

export const canSpeak = () => !!synth;
const RA = () => (state.settings.readAloud ||= { narrator: '', rate: 1, voices: {} });

export function voicesList() {
  if (!synth) return [];
  const all = synth.getVoices();
  const lang = (navigator.language || 'en').slice(0, 2);
  const mine = all.filter(v => v.lang?.toLowerCase().startsWith(lang));
  return (mine.length ? mine : all).slice().sort((a, b) => a.name.localeCompare(b.name));
}
const voiceBy = uri => voicesList().find(v => v.voiceURI === uri) || null;

// Split one paragraph into spoken parts: narration and quoted speech.
const QUOTE = /“[^”]*”|"[^"]*"/g;
export function partsOf(text, chars, state2) {
  const parts = [];
  let last = 0, m;
  const narration = text.replace(QUOTE, ' ');
  // The character named nearest a quote in the narration around it is the speaker.
  const named = chars.map(c => { const re = regexFor(c); const hit = re ? re.exec(narration) : null; return hit ? { c, at: hit.index } : null; }).filter(Boolean).sort((a, b) => a.at - b.at);
  let speaker = named[0]?.c || null;
  const quotes = text.match(QUOTE);
  if (quotes && !speaker && state2.recent.length >= 2) speaker = state2.recent[state2.recent.length - 2];
  QUOTE.lastIndex = 0;
  while ((m = QUOTE.exec(text))) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index), who: null });
    parts.push({ text: m[0].slice(1, -1), who: speaker });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), who: null });
  if (quotes && speaker) { state2.recent = state2.recent.filter(c => c !== speaker); state2.recent.push(speaker); }
  return parts.filter(x => x.text.trim());
}

function speak(text, voice, rate) {
  return new Promise(res => {
    const u = new SpeechSynthesisUtterance(text);
    if (voice) { u.voice = voice; u.lang = voice.lang; }
    u.rate = rate || 1;
    u.onend = u.onerror = () => res();
    synth.speak(u);
  });
}

export function stopReading() {
  if (run) run.stop = true;
  run = null;
  synth?.cancel();
  document.querySelectorAll('.reading').forEach(el => el.classList.remove('reading'));
  document.getElementById('ra-bar')?.remove();
}

// Read the editor's paragraphs from the one the cursor is in (or the top).
export async function startReading(p, scene, editor) {
  if (!synth) return toast('This browser cannot read aloud. Try Chrome, Edge or Safari.', 'error');
  stopReading();
  const paras = [...editor.querySelectorAll('p, h1, h2, h3, blockquote, li')].filter(el => el.textContent.trim());
  if (!paras.length) return toast('Nothing to read yet in this scene.');
  const sel = getSelection();
  let idx = 0;
  if (sel.rangeCount && editor.contains(sel.anchorNode)) { const i = paras.findIndex(el => el.contains(sel.anchorNode)); if (i > 0) idx = i; }
  const chars = p.codex.filter(e => e.type === 'character');
  const pov = chars.find(c => c.id === scene.pov);
  run = { stop: false, paused: false };
  const me = run;
  drawBar(p, scene, editor);
  const st = { recent: [] };
  for (let i = idx; i < paras.length && !me.stop; i++) {
    const el = paras[i];
    el.classList.add('reading');
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    for (const part of partsOf(el.textContent, chars, st)) {
      if (me.stop) break;
      const ra = RA();
      const narr = ra.narrator === 'pov' && pov ? voiceBy(ra.voices[pov.id]) : voiceBy(ra.narrator);
      const v = part.who ? voiceBy(ra.voices[part.who.id]) || narr : narr;
      await speak(part.text, v, ra.rate);
      while (me.paused && !me.stop) await new Promise(r => setTimeout(r, 200));
    }
    el.classList.remove('reading');
  }
  if (run === me) stopReading();
}

function drawBar(p, scene, editor) {
  document.getElementById('ra-bar')?.remove();
  const bar = document.createElement('div');
  bar.id = 'ra-bar';
  bar.className = 'ra-bar velvet';
  const ra = RA();
  const chars = p.codex.filter(e => e.type === 'character');
  const vs = voicesList();
  const opts = (sel, extra = '') => `${extra}<option value="">Default voice</option>${vs.map(v => `<option value="${esc(v.voiceURI)}" ${v.voiceURI === sel ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}`;
  bar.innerHTML = `
    <div class="ra-main">
      <span class="label gold">🔊 Reading</span>
      <button class="btn btn-outline sm" data-ra="pause">Pause</button>
      <button class="btn btn-outline sm" data-ra="stop">Stop</button>
      <label class="small muted">Speed <input type="range" min="0.6" max="1.6" step="0.1" value="${ra.rate || 1}" data-ra="rate"></label>
      <button class="btn-ghost label" data-ra="voices">Voices</button>
    </div>
    <div class="ra-voices" hidden>
      <p class="muted small">Pick a voice for the narration and for each character. These are the voices built into this device; other devices may have different ones.${vs.length ? '' : ' None were found yet: wait a moment and open this again.'}</p>
      <label class="ra-row"><span>Narrator</span><select class="field xs" data-ra-voice="narrator">${opts(ra.narrator, `<option value="pov" ${ra.narrator === 'pov' ? 'selected' : ''}>Same as the POV character</option>`)}</select></label>
      ${chars.map(c => `<label class="ra-row"><span>${esc(c.name)}</span><select class="field xs" data-ra-voice="${c.id}">${opts(ra.voices[c.id])}</select></label>`).join('')}
    </div>`;
  bar.addEventListener('click', e => {
    const b = e.target.closest('[data-ra]');
    if (!b) return;
    if (b.dataset.ra === 'stop') stopReading();
    else if (b.dataset.ra === 'pause' && run) { run.paused = !run.paused; run.paused ? synth.pause() : synth.resume(); b.textContent = run.paused ? 'Resume' : 'Pause'; }
    else if (b.dataset.ra === 'voices') bar.querySelector('.ra-voices').hidden = !bar.querySelector('.ra-voices').hidden;
  });
  bar.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.ra === 'rate') RA().rate = Number(t.value);
    else if (t.dataset.raVoice === 'narrator') RA().narrator = t.value;
    else if (t.dataset.raVoice) RA().voices[t.dataset.raVoice] = t.value;
    else return;
    persistSettings();
  });
  document.body.append(bar);
}

if (synth) synth.onvoiceschanged = () => {};
