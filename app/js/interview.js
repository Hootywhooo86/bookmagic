// Codex interview: the AI asks you one question at a time about an entry, with answers you can tap,
// and suggests new angles to explore (a bar's bathrooms and back booths, a character's ex).
// Plus photos and documents per entry: documents are read by the AI with the entry's notes,
// photos can be described by the AI into notes.
import { state, $, esc, touch, toast, plain, featureOn } from './app.js';
import { uid, newCodexEntry, CODEX_TYPES } from './store.js';
import { completeText, parseJsonLoose, pickModel } from './ai.js';
import { providerById } from './providers.js';
import { bookSystem, storyForCodex } from './prompts.js';
import { fileToText } from './extract.js';
import { fold as foldAttrs } from './fold.js';

const IV = id => ((state.ui.iv ||= {})[id] ||= {});
const MAX_IMAGES = 8;

// ---------- the section on the entry page ----------
export function interviewBox(p, e) {
  if (!featureOn('interview')) return '';
  const s = IV(e.id);
  const done = (e.interview || []);
  const fresh = done.filter(x => !x.folded);
  const imgs = e.images || [], docs = e.docs || [];
  return `
    <div class="velvet card iv-box" id="iv-box" ${foldAttrs('entry-interview')}>
      <div class="eyebrow label"><span class="diamond"></span>Interview me</div>
      <p class="muted small">The AI asks you about ${esc(e.name)}, one question at a time, to find what you haven't decided yet. Tap an answer or type your own.</p>
      ${s.q ? `
        <p class="iv-q"><b>${esc(s.q.question)}</b>${s.q.angle ? ` <span class="chip">${esc(s.q.angle)}</span>` : ''}</p>
        <div class="chips-row">${(s.q.options || []).map((o, i) => `<button class="chip-btn" data-iv="pick" data-i="${i}">${esc(o)}</button>`).join('')}</div>
        <div class="ai-row"><input class="field" id="iv-answer" placeholder="Or type your answer"><button class="btn btn-outline sm" data-iv="answer">Answer</button></div>
        <button class="btn-ghost label" data-iv="skip">Skip this one</button>`
      : `<button class="btn btn-gold sm" data-iv="ask" ${s.busy ? 'disabled' : ''}>${s.busy === 'ask' ? 'Thinking of a question…' : done.length ? '✦ Ask me another' : '✦ Ask me a question'}</button>`}
      ${done.length ? `<details class="iv-log"><summary class="label small">${done.length} answer${done.length === 1 ? '' : 's'} so far${fresh.length ? `, ${fresh.length} not in the notes yet` : ''}</summary>
        <ul>${done.slice(-12).map(x => `<li><span class="muted small">${esc(x.q)}</span><br>${esc(x.a)}</li>`).join('')}</ul></details>` : ''}
      <div class="row-actions">
        ${fresh.length ? `<button class="btn btn-outline sm" data-iv="fold" ${s.busy ? 'disabled' : ''}>${s.busy === 'fold' ? 'Writing…' : '✦ Add my answers to the notes'}</button>` : ''}
        <button class="btn btn-outline sm" data-iv="angles" ${s.busy ? 'disabled' : ''}>${s.busy === 'angles' ? 'Looking…' : '✦ Explore new angles'}</button>
      </div>
      ${s.preview ? `<div class="iv-preview velvet"><div class="label small gold">${esc(s.preview.title)}</div><div class="small">${esc(s.preview.text).replace(/\n/g, '<br>')}</div>
        <div class="row-actions"><button class="btn btn-gold sm" data-iv="accept">${s.preview.kind === 'fold' ? 'Use as the new notes' : 'Add to the notes'}</button><button class="btn-ghost label" data-iv="discard">Discard</button></div></div>` : ''}
      ${s.angles ? `<div class="iv-angles">${s.angles.map((a, i) => `
        <div class="iv-angle"><b>${esc(a.name)}</b> <span class="chip">${esc((CODEX_TYPES.find(t => t.id === a.type) || CODEX_TYPES[3]).label)}</span>
          <div class="small muted">${esc(a.why || '')}</div>
          <div class="row-actions"><button class="btn-ghost label" data-iv="angle-ask" data-i="${i}">Ask me about this</button><button class="btn-ghost label" data-iv="angle-add" data-i="${i}">Add as a new entry</button></div></div>`).join('')}
        <button class="btn-ghost label" data-iv="angles-close">Close ideas</button></div>` : ''}
    </div>
    <div class="velvet card iv-files" ${foldAttrs('entry-files')}>
      <div class="eyebrow label"><span class="diamond"></span>Photos and documents</div>
      <p class="muted small">Add pictures (a face, an outfit, a room) and documents (backstory, research). The AI reads the documents whenever ${esc(e.name)} is in a scene, and can turn a photo into notes.</p>
      ${imgs.length ? `<div class="iv-imgs">${imgs.map(im => `<figure><img src="${esc(im.data)}" alt="${esc(im.name)}"><figcaption><button class="btn-ghost label" data-iv="describe" data-id="${im.id}" ${s.busy ? 'disabled' : ''}>${s.busy === 'photo:' + im.id ? 'Looking…' : '✦ Describe'}</button><button class="btn-ghost label danger" data-iv="rm-img" data-id="${im.id}" title="Remove">✕</button></figcaption></figure>`).join('')}</div>` : ''}
      ${docs.length ? `<ul class="iv-docs">${docs.map(d => `<li><span>📄 ${esc(d.name)} <span class="muted small">${d.text.split(/\s+/).length.toLocaleString()} words</span></span><button class="btn-ghost label danger" data-iv="rm-doc" data-id="${d.id}" title="Remove">✕</button></li>`).join('')}</ul>` : ''}
      <label class="btn btn-outline sm file-btn">+ Add photos or documents<input type="file" id="iv-files" multiple accept="image/*,.txt,.md,.markdown,.docx,.pdf,.html" hidden></label>
    </div>`;
}

// ---------- AI calls ----------
const entryText = (e, n = 4000) => [
  `${e.name} (${e.type})${e.aliases?.length ? `, also called ${e.aliases.join(', ')}` : ''}`,
  `Notes so far: ${e.description || '(none yet)'}`,
  e.docs?.length ? `Documents about it:\n${e.docs.map(d => `[${d.name}]\n${d.text}`).join('\n\n').slice(0, n)}` : '',
  e.interview?.length ? `Already asked and answered:\n${e.interview.map(x => `Q: ${x.q}\nA: ${x.a}`).join('\n')}` : '',
].filter(Boolean).join('\n\n');
const otherNames = (p, e) => p.codex.filter(x => x !== e).map(x => `${x.name} (${x.type})`).slice(0, 60).join(', ');

const storyPart = p => { const x = storyForCodex(p); return x ? `\n\n${x}` : ''; };

async function ask(p, e, focus = '') {
  const out = await completeText({
    settings: state.settings, task: 'chat', action: 'interview', temperature: 0.9,
    system: bookSystem(p, 'You help an author build their story world by interviewing them about one Codex entry. You ask sharp, specific, fun questions that uncover what the author has not decided yet and that will matter in scenes.') + storyPart(p),
    messages: [{ role: 'user', content: `${entryText(e)}\n\nOther entries in the Codex: ${otherNames(p, e) || 'none'}\n\n${focus ? `Focus the question on: ${focus}\n\n` : ''}Ask ONE new question about ${e.name} that has not been answered yet. Explore a fresh angle: sensory details, history, secrets, habits, how it connects to other entries${e.type === 'location' ? ', or a part of the place that scenes could use (rooms, corners, the back, the bathrooms, the view)' : e.type === 'character' ? ', what they want, what they hide, how they flirt, what they notice about the main character' : ''}. Offer 3 or 4 short, vivid possible answers that fit the book, for the author to tap.\nReply only with JSON: {"question":"...","options":["...","..."],"angle":"two or three words"}` }],
  });
  const j = parseJsonLoose(out);
  if (!j?.question) throw new Error('The AI did not come back with a question. Try again.');
  return { question: String(j.question), options: (j.options || []).map(String).slice(0, 4), angle: j.angle ? String(j.angle) : '' };
}

async function fold(p, e) {
  const out = await completeText({
    settings: state.settings, task: 'chat', action: 'fold', temperature: 0.4,
    system: bookSystem(p, 'You keep an author\'s story bible tidy.'),
    messages: [{ role: 'user', content: `${entryText(e)}\n\nRewrite the notes for ${e.name} so they include everything the author decided in the answers above. Keep every existing fact, keep the author's wording where you can, group related details, and do not invent anything new. Plain text, short paragraphs or "Label: detail" lines, no markdown symbols. Output only the new notes.` }],
  });
  return plain(out);
}

async function angles(p, e) {
  const out = await completeText({
    settings: state.settings, task: 'chat', action: 'angles', temperature: 0.9,
    system: bookSystem(p, 'You help an author find new, useful corners of their story world.') + storyPart(p),
    messages: [{ role: 'user', content: `${entryText(e)}\n\nOther entries already in the Codex: ${otherNames(p, e) || 'none'}\n\nSuggest 5 new angles worth exploring around ${e.name} that scenes could use and that are not already covered: ${e.type === 'location' ? 'parts of the place (e.g. "' + e.name + ': back booths", "' + e.name + ': staff bathroom"), regulars, rituals, what happens there after hours' : e.type === 'character' ? 'people from their past, a place that matters to them, an object they keep, a secret, a habit' : 'related people, places, objects or history'}.\nReply only with JSON: {"angles":[{"name":"short entry name","type":"character|location|object|lore|faction","why":"one sentence on what it adds","seed":"two or three sentences of starting notes"}]}` }],
  });
  const j = parseJsonLoose(out);
  const list = (j?.angles || []).filter(a => a?.name).slice(0, 6);
  if (!list.length) throw new Error('The AI did not come back with ideas. Try again.');
  return list.map(a => ({ name: String(a.name), type: CODEX_TYPES.some(t => t.id === a.type) ? a.type : 'lore', why: String(a.why || ''), seed: String(a.seed || '') }));
}

async function describePhoto(p, e, im) {
  const pick = pickModel(state.settings, 'chat');
  const prov = pick && providerById(pick.provider);
  const ask = `This photo is for ${e.name} (${e.type}) in my book "${p.title}". Describe what a writer could use from it: ${e.type === 'character' ? 'face, hair, build, clothes, the way they carry themselves, the vibe' : 'layout, light, textures, colours, smells it suggests, the mood'}. 80 to 150 words of plain prose, no lists.`;
  const [meta, b64] = im.data.split(',');
  const mediaType = (meta.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
  const content = prov?.kind === 'anthropic'
    ? [{ type: 'image', source: { type: 'base64', media_type: mediaType, data: b64 } }, { type: 'text', text: ask }]
    : [{ type: 'text', text: ask }, { type: 'image_url', image_url: { url: im.data } }];
  try {
    return plain(await completeText({ settings: state.settings, task: 'chat', action: 'photo', temperature: 0.5, messages: [{ role: 'user', content }] }));
  } catch (err) {
    throw new Error(`${err.message} (Describing photos needs a model that can see images. In AI settings, pick one for Chat such as a GPT, Claude, Gemini or Grok model.)`);
  }
}

// Shrink a photo so books stay small enough to sync: longest side 900px, JPEG.
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(`Could not open ${file.name}.`)); i.src = url; });
    const k = Math.min(1, 900 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.78);
  } finally { URL.revokeObjectURL(url); }
}

// ---------- events (called from the Codex page) ----------
export async function ivFiles(input, p, e, rerender) {
  const files = [...input.files];
  input.value = '';
  for (const f of files) {
    try {
      if (f.type.startsWith('image/')) {
        e.images ||= [];
        if (e.images.length >= MAX_IMAGES) { toast(`Up to ${MAX_IMAGES} photos per entry.`, 'error'); continue; }
        e.images.push({ id: uid(), name: f.name, data: await shrink(f) });
      } else {
        const text = (await fileToText(f)).slice(0, 30000);
        if (!text.trim()) throw new Error(`${f.name} has no text in it.`);
        (e.docs ||= []).push({ id: uid(), name: f.name, text });
      }
    } catch (err) { toast(err.message, 'error'); }
  }
  touch(p);
  rerender();
}

export async function ivClick(el, p, e, rerender) {
  const s = IV(e.id);
  const op = el.dataset.iv;
  const needsAi = ['ask', 'fold', 'angles', 'describe', 'angle-ask'];
  if (needsAi.includes(op) && !pickModel(state.settings, 'chat')) return toast('Connect an AI first, in AI settings.', 'error');
  const run = async (busy, fn) => {
    s.busy = busy; rerender();
    try { await fn(); } catch (err) { toast(err.message, 'error'); }
    s.busy = null; rerender();
  };
  if (op === 'ask' || op === 'skip') return run('ask', async () => { s.q = await ask(p, e); });
  if (op === 'angle-ask') { const a = s.angles?.[Number(el.dataset.i)]; return run('ask', async () => { s.q = await ask(p, e, a ? `${a.name}: ${a.why}` : ''); }); }
  if (op === 'pick' || op === 'answer') {
    const a = op === 'pick' ? s.q?.options[Number(el.dataset.i)] : $('#iv-answer')?.value.trim();
    if (!a || !s.q) return;
    (e.interview ||= []).push({ q: s.q.question, a });
    s.q = null; touch(p);
    return run('ask', async () => { s.q = await ask(p, e); });
  }
  if (op === 'fold') return run('fold', async () => { s.preview = { kind: 'fold', title: 'New notes with your answers', text: await fold(p, e) }; });
  if (op === 'angles') return run('angles', async () => { s.angles = await angles(p, e); });
  if (op === 'angles-close') { s.angles = null; return rerender(); }
  if (op === 'angle-add') {
    const a = s.angles?.[Number(el.dataset.i)];
    if (!a) return;
    if (p.codex.some(x => x.name.toLowerCase() === a.name.toLowerCase())) return toast(`${a.name} is already in the Codex.`);
    const n = newCodexEntry(a.type, a.name);
    n.description = a.seed;
    if (p.seriesId && e.shared) n.shared = true;
    p.codex.push(n);
    s.angles = s.angles.filter(x => x !== a);
    touch(p);
    toast(`Added ${a.name} to the Codex.`);
    return rerender();
  }
  if (op === 'describe') { const im = (e.images || []).find(x => x.id === el.dataset.id); if (im) return run('photo:' + im.id, async () => { s.preview = { kind: 'photo', title: 'From the photo', text: await describePhoto(p, e, im) }; }); }
  if (op === 'accept' && s.preview) {
    if (s.preview.kind === 'fold') { e.description = s.preview.text; (e.interview || []).forEach(x => { x.folded = true; }); }
    else e.description = [e.description, s.preview.text].filter(Boolean).join('\n\n');
    s.preview = null; touch(p); toast('Notes updated.');
    return rerender();
  }
  if (op === 'discard') { s.preview = null; return rerender(); }
  if (op === 'rm-img') { e.images = (e.images || []).filter(x => x.id !== el.dataset.id); touch(p); return rerender(); }
  if (op === 'rm-doc') { e.docs = (e.docs || []).filter(x => x.id !== el.dataset.id); touch(p); return rerender(); }
}
