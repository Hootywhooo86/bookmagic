// "Develop with AI": a back-and-forth chat inside each Codex page, for building out a place's
// look, aesthetic and vibe, or a character's style and history, from the writer's rough notes.
// Any answer can be saved into the entry's notes with one click.
import { state, $, esc, paras, plain, touch, toast } from './app.js';
import { streamText, pickModel } from './ai.js';
import { genreText, narrationText } from './setup.js';
import { CODEX_TYPES } from './store.js';
import { providerById } from './providers.js';
import { styleBlock } from './style.js';
import { storyForCodex } from './prompts.js';
import { coachSystem, coachStarters, refsBox, refClick, refChange } from './coach.js';

const STARTERS = {
  location: [
    'Describe how it looks, from the doorway in',
    'Give me 3 different vibes it could have',
    'Sounds, smells and textures',
    'Who hangs out here, and when?',
    'Details only a regular would notice',
    'How it changes from day to night',
  ],
  character: [
    'What do they look like, and how do they dress?',
    'Give me 3 different takes on this character',
    'How do they talk? Words and habits',
    'Backstory ideas',
    'Flaws, secrets and what they want',
    'Write a few lines in their voice',
  ],
  object: ['Describe how it looks and feels', 'Its history: who has owned it?', 'Give me 3 ideas for why it matters'],
  lore: ['Expand this into rules that make sense', 'What do ordinary people believe about it?', 'Give me 3 ways it could cause trouble'],
  faction: ['Their look: colours, symbols, uniform', 'How they recruit and who joins', 'Who leads them, and who wants to?', 'Give me 3 different takes on this group'],
};

function system(p, e) {
  const type = CODEX_TYPES.find(t => t.id === e.type).label.toLowerCase();
  const others = p.codex.filter(x => x !== e).map(x => `- ${x.name} [${x.type}]: ${(x.description || 'no notes').slice(0, 500)}`).join('\n');
  return [
    `You are a creative development partner helping a novelist build out one ${type} in their story bible for the book "${p.title}".`,
    genreText(p), narrationText(p) ? `How the book is told: ${narrationText(p)}` : '',
    `The ${type} is "${e.name}".${e.aliases.length ? ` Also called: ${e.aliases.join(', ')}.` : ''}`,
    `The writer's current notes on it:\n"""\n${e.description || '(none yet)'}\n"""`,
    e.type === 'character' && e.voiceSample ? `How ${e.name} sounds:\n"""\n${e.voiceSample}\n"""` : '',
    storyForCodex(p),
    others ? `Other entries in the story bible, for consistency:\n${others}` : '',
    styleBlock(p),
    'Build on what the writer already has; never contradict their notes unless they ask. Be concrete and sensory: specific colours, materials, sounds, smells, brands of detail, not vague adjectives. Match the genre\'s mood. When you offer options, number them and keep each distinct. Keep answers easy to skim and under about 300 words unless asked for more. Do not write story scenes; this is world and character development.',
  ].filter(Boolean).join('\n\n');
}

let abort = null;

export function mountDevelop(box, p, e, onSaved) {
  e.devChat ||= [];
  const pick = pickModel(state.settings, 'chat');
  const isChar = e.type === 'character';
  const starters = isChar ? coachStarters(e) : STARTERS[e.type] || STARTERS.location;
  box.innerHTML = `
    <div class="dev-head">
      <span class="label gold">${isChar ? 'Character coach' : 'Develop with AI'}</span>
      ${e.devChat.length ? '<button class="btn-ghost label" data-dev="clear">Start over</button>' : ''}
    </div>
    <p class="muted small">${isChar ? `Your one-to-one partner for making ${esc(e.name)} as strong as they can be: what they want, what they hide, how they talk, how they love, and what sets them apart. It asks you questions too. Save any answer into the notes with one click.` : 'Talk it through. Start from your rough notes and build the look, feel and vibe together. Save any answer you like into the notes with one click.'}</p>
    ${isChar ? refsBox(p, e) : ''}
    ${pick ? `<p class="muted small model-line">Using <b>${esc(pick.model)}</b> · <a href="#/settings">change</a></p>` : `<div class="hint velvet small"><span class="diamond"></span><div><a href="#/settings">Connect an AI</a> to develop ideas here.</div></div>`}
    <div class="dev-msgs" id="dev-msgs">
      ${e.devChat.length ? e.devChat.map((m, i) => `
        <div class="msg ${m.role}">${paras(m.content)}
          ${m.role === 'assistant' ? `<div class="save-row">
            <button class="link-btn" data-dev="append" data-i="${i}">+ Add to notes</button>
            <button class="link-btn" data-dev="replace" data-i="${i}">Replace notes with this</button>
            ${e.type === 'character' ? `<button class="link-btn" data-dev="voice" data-i="${i}">+ Add to voice sample</button>` : ''}
          </div>` : ''}
        </div>`).join('') : `<div class="dev-empty"><p class="small muted">Try one of these, or ask your own question:</p>${starters.map(s => `<button class="chip-btn" data-dev="starter">${esc(s)}</button>`).join('')}</div>`}
    </div>
    ${e.devChat.length ? `<div class="dev-quick">${starters.slice(0, 3).map(s => `<button class="chip-btn" data-dev="starter">${esc(s)}</button>`).join('')}</div>` : ''}
    <form class="dev-composer" id="dev-form">
      <textarea class="field" id="dev-in" rows="2" placeholder="${isChar ? `e.g. I want ${esc(e.name.split(/\s+/)[0])} to feel dangerous but soft with her. How?` : "e.g. It's a dive bar but I want it a bit witchy. What would that look like?"}"></textarea>
      <button class="btn btn-gold sm" type="submit" id="dev-send">Send</button>
    </form>`;
  const msgs = $('#dev-msgs', box);
  msgs.scrollTop = msgs.scrollHeight;

  const rerender = () => mountDevelop(box, p, e, onSaved);

  async function send(text) {
    text = text.trim();
    if (!text) return;
    if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
    e.devChat.push({ role: 'user', content: text });
    touch(p);
    rerender();
    const m = $('#dev-msgs', box);
    const el = document.createElement('div');
    el.className = 'msg assistant';
    el.innerHTML = '<p class="pulse">thinking…</p>';
    m.append(el); m.scrollTop = m.scrollHeight;
    $('#dev-send', box).textContent = 'Stop';
    abort = new AbortController();
    let reply = '';
    try {
      for await (const t of streamText({ settings: state.settings, task: 'chat', system: e.type === 'character' ? coachSystem(p, e) : system(p, e),
        messages: e.devChat.map(x => ({ role: x.role, content: x.content })), signal: abort.signal, maxTokens: 1500 })) {
        reply += t;
        el.innerHTML = paras(reply);
        m.scrollTop = m.scrollHeight;
      }
    } catch (err) { toast(err.message, 'error'); }
    abort = null;
    if (reply) e.devChat.push({ role: 'assistant', content: reply });
    else e.devChat.pop();
    touch(p);
    if (box.isConnected) rerender();
  }

  box.onsubmit = ev => {
    ev.preventDefault();
    if (abort) { abort.abort(); return; }
    send($('#dev-in', box).value);
  };
  box.onkeydown = ev => {
    if (ev.target.id === 'dev-in' && ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); box.onsubmit(ev); }
  };
  box.querySelector('details.refs')?.addEventListener('toggle', ev => { ((state.ui.refs ||= {})[e.id] ||= {}).open = ev.target.open; });
  box.onchange = ev => {
    if (ev.target.id === 'ref-file' || ev.target.dataset.refFile) refChange(ev.target, p, e, rerender);
  };
  box.onclick = ev => {
    const rb = ev.target.closest('[data-ref]');
    if (rb) { ev.preventDefault(); return refClick(rb, p, e, rerender, onSaved); }
    const b = ev.target.closest('[data-dev]');
    if (!b) return;
    ev.preventDefault();
    const act = b.dataset.dev;
    const msg = e.devChat[Number(b.dataset.i)];
    if (act === 'starter') return send(b.textContent);
    if (act === 'clear') { e.devChat = []; touch(p); return rerender(); }
    if (act === 'append') {
      e.description = (e.description ? e.description.trim() + '\n\n' : '') + plain(msg.content);
      touch(p); onSaved(); toast('Added to the notes. You can edit them on the left.');
    }
    if (act === 'replace') {
      e.description = plain(msg.content);
      touch(p); onSaved(); toast('Notes replaced. You can edit them on the left.');
    }
    if (act === 'voice') {
      e.voiceSample = (e.voiceSample ? e.voiceSample.trim() + '\n\n' : '') + plain(msg.content);
      touch(p); onSaved(); toast('Added to the voice sample.');
    }
  };
}
