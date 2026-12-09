// Chat: talk to the AI about your book, with the outline, Codex and a scene as context.
import { state, $, esc, paras, touch, go, toast } from './app.js';
import { uid, allScenes } from './store.js';
import { streamText, pickModel } from './ai.js';
import { chatSystem } from './prompts.js';
import { providerById } from './providers.js';

let abort = null;

export function renderChat(main, p, chatId) {
  let chat = p.chats.find(c => c.id === chatId);
  if (!chat && p.chats.length && !chatId) chat = p.chats[p.chats.length - 1];
  const ctx = state.ui.chatCtx ||= { outline: true, codex: true, sceneId: '' };
  const pick = pickModel(state.settings, 'chat');
  main.innerHTML = `
  <div class="chat">
    <aside class="chat-list">
      <button class="btn btn-gold sm wide" data-c="new">New chat</button>
      ${[...p.chats].reverse().map(c => `<a class="chat-item ${c === chat ? 'on' : ''}" href="#/b/${p.id}/chat/${c.id}">${esc(c.title)}</a>`).join('')}
    </aside>
    <section class="chat-main">
      <div class="chat-ctx small">
        <span class="label">The AI can see</span>
        <label><input type="checkbox" data-ctx="outline" ${ctx.outline ? 'checked' : ''}> Outline</label>
        <label><input type="checkbox" data-ctx="codex" ${ctx.codex ? 'checked' : ''}> Codex</label>
        <select class="field xs" data-ctx="sceneId"><option value="">No scene</option>${allScenes(p).map(x => `<option value="${x.scene.id}" ${x.scene.id === ctx.sceneId ? 'selected' : ''}>${esc(x.chapter.title)} · ${esc(x.scene.title)}</option>`).join('')}</select>
        <span class="grow"></span>
        ${pick ? `<span class="muted">${esc(pick.model)} · ${esc(providerById(pick.provider).name)} · <a href="#/settings">change</a></span>` : '<a href="#/settings">Connect an AI</a>'}
      </div>
      <div class="msgs" id="msgs">
        ${chat && chat.messages.length ? chat.messages.map(m => `<div class="msg ${m.role}">${paras(m.content)}</div>`).join('') : `
          <div class="chat-empty">
            <span class="script">talk it through,</span>
            <p class="muted">Talk your book through, like with a writing friend. Ask about plot holes, motives, names, what happens next. Tick what the AI can see at the top. Try:</p>
            ${['What does each POV character want in Act I, and what stops them?', 'Give me five ways the next scene could go wrong for the hero.', 'Which threads in my outline have I left hanging?'].map(s => `<button class="chip-btn" data-c="suggest">${esc(s)}</button>`).join('')}
          </div>`}
      </div>
      <form class="composer" id="composer">
        <textarea class="field" id="chat-in" rows="2" placeholder="Ask anything about your book…"></textarea>
        <button class="btn btn-gold" type="submit" id="chat-send">Send</button>
      </form>
    </section>
  </div>`;
  const msgs = $('#msgs'); msgs.scrollTop = msgs.scrollHeight;

  async function send(text) {
    if (!text.trim()) return;
    if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
    if (!chat) { chat = { id: uid(), title: text.slice(0, 48), messages: [] }; p.chats.push(chat); history.replaceState(null, '', `#/b/${p.id}/chat/${chat.id}`); }
    chat.messages.push({ role: 'user', content: text.trim() });
    const reply = { role: 'assistant', content: '' };
    touch(p);
    renderChat(main, p, chat.id);
    const box = $('#msgs');
    const el = document.createElement('div');
    el.className = 'msg assistant';
    el.innerHTML = '<p class="pulse">thinking…</p>';
    box.append(el);
    box.scrollTop = box.scrollHeight;
    $('#chat-send').textContent = 'Stop';
    abort = new AbortController();
    try {
      for await (const t of streamText({ settings: state.settings, task: 'chat', system: chatSystem(p, { includeOutline: ctx.outline, includeCodex: ctx.codex, sceneId: ctx.sceneId, talk: chat.messages.slice(-8).map(m => m.content).join('\n') }),
        messages: chat.messages.map(m => ({ role: m.role, content: m.content })), signal: abort.signal, maxTokens: 2000 })) {
        reply.content += t;
        el.innerHTML = paras(reply.content);
        box.scrollTop = box.scrollHeight;
      }
    } catch (e) { toast(e.message, 'error'); }
    abort = null;
    if (reply.content) chat.messages.push(reply);
    else chat.messages.pop();
    touch(p);
    if (location.hash.includes('/chat')) renderChat(main, p, chat.id);
  }

  main.onsubmit = e => {
    e.preventDefault();
    if (abort) { abort.abort(); return; }
    send($('#chat-in').value);
  };
  main.onkeydown = e => {
    if (e.target.id === 'chat-in' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); main.onsubmit(e); }
  };
  main.onclick = e => {
    const b = e.target.closest('[data-c]');
    if (!b) return;
    if (b.dataset.c === 'new') { chat = null; history.replaceState(null, '', `#/b/${p.id}/chat/new`); renderChat(main, p, 'new'); }
    if (b.dataset.c === 'suggest') send(b.textContent);
  };
  main.onchange = e => {
    const k = e.target.dataset.ctx;
    if (!k) return;
    ctx[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  };
}
