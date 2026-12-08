// Builds what the AI sees. Three layers, in this order, every time:
//   1. The book's style (house rules, style sheet, chapter formula, story facts): the system prompt.
//      It is identical for every request in a book, which is what stops style drift.
//   2. The voice lock: the POV character's voice, plus how the other narrators sound so they don't leak in.
//   3. The scene: story so far, Codex entries in play, the previous scene's ending, the beats.
import { allScenes, findScene, htmlToText } from './store.js';
import { mentionsIn } from './codex.js';
import { narrationText, genreText } from './setup.js';
import { styleBlock } from './style.js';

const tail = (s, n) => (s.length > n ? '…' + s.slice(-n) : s);

function codexBlock(entries) {
  if (!entries.length) return '';
  return 'CODEX (people, places and lore in play):\n' + entries.map(e =>
    `- ${e.name}${e.aliases.length ? ` (also: ${e.aliases.join(', ')})` : ''} [${e.type}]: ${e.description || 'no notes yet'}`).join('\n');
}

function correctionsBlock(p, povId) {
  const list = p.corrections.filter(c => !c.characterId || c.characterId === povId);
  return list.length ? 'PINNED VOICE RULES (always follow):\n' + list.map(c => `- ${c.text}`).join('\n') : '';
}

// The voice lock: who we are inside, and who we must not sound like.
function voiceLock(p, pov) {
  if (!pov) return '';
  const others = p.codex.filter(e => e.type === 'character' && e !== pov && (e.voiceSample || e.voiceNotes) &&
    allScenes(p).some(x => x.scene.pov === e.id));
  const lines = [`POINT OF VIEW: ${pov.name}. Every line of narration is filtered through ${pov.name}: their words, their rhythm, what they notice, what they would never say.`];
  if (pov.voiceNotes) lines.push(`${pov.name}'s voice notes: ${pov.voiceNotes}`);
  if (pov.voiceSample) lines.push(`How ${pov.name} sounds (match this closely):\n"""\n${pov.voiceSample.slice(0, 2500)}\n"""`);
  if (others.length) {
    lines.push(`OTHER NARRATORS IN THIS BOOK. Their voices must NOT leak into ${pov.name}'s scenes:\n` + others.map(o =>
      `- ${o.name}: ${o.voiceNotes || o.voiceSample.slice(0, 220).replace(/\s+/g, ' ') + '…'}`).join('\n'));
  }
  return lines.join('\n\n');
}

function storySoFar(p, idx) {
  const before = allScenes(p).slice(0, idx).filter(x => x.scene.summary);
  if (!before.length) return '';
  const lines = before.slice(-40).map(x => `- ${x.chapter.title} / ${x.scene.title}${x.scene.pov ? ` (${p.codex.find(e => e.id === x.scene.pov)?.name || ''})` : ''}: ${x.scene.summary}`);
  return 'STORY SO FAR (scene summaries, in order):\n' + lines.join('\n');
}

export function bookSystem(p, role) {
  return [role, `Book: "${p.title}"${p.author ? ` by ${p.author}` : ''}.`, genreText(p),
    narrationText(p) ? `How the book is told: ${narrationText(p)}` : '', styleBlock(p)].filter(Boolean).join('\n\n');
}

export function sceneContext(p, sceneId, { upToText } = {}) {
  const loc = findScene(p, sceneId);
  const scene = loc.scene;
  const text = upToText ?? htmlToText(scene.html);
  const pov = p.codex.find(e => e.id === scene.pov);
  const scenes = allScenes(p);
  const idx = scenes.findIndex(x => x.scene.id === sceneId);
  const prev = idx > 0 ? scenes[idx - 1].scene : null;
  const prevText = prev ? htmlToText(prev.html) : '';
  const mentioned = mentionsIn(p.codex, text + '\n' + scene.summary + '\n' + prevText.slice(-1500));
  if (pov && !mentioned.includes(pov)) mentioned.unshift(pov);

  const parts = [
    storySoFar(p, idx),
    `WHERE WE ARE: ${loc.act.title} / ${loc.chapter.title} / ${scene.title}.`,
    voiceLock(p, pov),
    codexBlock(mentioned),
    correctionsBlock(p, scene.pov),
    prevText ? `END OF THE PREVIOUS SCENE:\n"""\n${tail(prevText, 1500)}\n"""` : '',
    scene.summary ? `BEATS FOR THIS SCENE: ${scene.summary}` : '',
  ].filter(Boolean);
  return { context: parts.join('\n\n'), text, pov, scene };
}

const WRITER = `You are the co-writer of this novel, writing inside the author's own manuscript. Follow the house rules, style sheet and story facts below in every line: they are the author's voice and they never change between chapters. Stay in the scene's point of view. Write vivid, specific prose. Output only prose: no headings, notes, brackets or commentary.`;

export const writerSystem = p => bookSystem(p, WRITER);

export function continuePrompt(p, sceneId, { words = 250, instruction = '' } = {}) {
  const { context, text } = sceneContext(p, sceneId);
  return {
    system: writerSystem(p),
    messages: [{
      role: 'user',
      content: `${context}\n\nTHE SCENE SO FAR:\n"""\n${tail(text, 7000) || '(the scene is empty: start it)'}\n"""\n\nContinue the scene from exactly where it stops, for about ${words} words. Do not repeat what is already written.${instruction ? ` Direction from the author: ${instruction}` : ''}`,
    }],
  };
}

export function beatsPrompt(p, sceneId, { words = 900 } = {}) {
  const { context } = sceneContext(p, sceneId);
  return {
    system: writerSystem(p),
    messages: [{ role: 'user', content: `${context}\n\nWrite this whole scene from its beats, about ${words} words. Hit every beat, in order.` }],
  };
}

// Each action says exactly what must change, so the result is never a copy of the input.
export const REWRITE_MODES = {
  show: { label: 'Show, don\'t tell', ask: 'Find every place the passage TELLS an emotion, trait or reaction (e.g. "she was nervous", "he felt angry", "it was beautiful") and replace it with what we would SEE, HEAR or FEEL in the body or the room: action, gesture, dialogue, physical sensation, a telling detail. Remove the telling words entirely. Keep the events and order the same.' },
  rephrase: { label: 'Reword', ask: 'Rewrite the passage with fresh wording. Change at least half of the sentences\' structure and most word choices, while keeping the same meaning, events, length and voice. Do not reuse distinctive phrases from the original.' },
  tighten: { label: 'Tighten', ask: 'Cut 25 to 40 percent of the words. Remove filler, hedges, repeated beats, filter words (saw, felt, noticed, seemed) and weak adverbs. Keep every event and the voice.' },
  expand: { label: 'Expand', ask: 'Make the passage about twice as long by adding sensory detail (at least three senses), the POV character\'s inner thoughts, and small physical beats. Do not add new plot events.' },
  intensify: { label: 'More intense', ask: 'Raise the emotional and physical intensity: sharper verbs, closer focus on the body and sensation, higher stakes in the interiority, more tension in the rhythm. Match the book\'s heat level and house rules.' },
  voice: { label: 'In POV voice', ask: 'Rewrite the passage so every line sounds unmistakably like the point-of-view character, using their voice sample and voice notes: their vocabulary, rhythm, attitude and what they would notice. Remove anything that sounds like another narrator.' },
  senses: { label: 'Add senses', ask: 'Weave in concrete sensory detail (smell, sound, touch, taste, temperature) tied to the setting and the POV character\'s state. Keep length within 30 percent of the original.' },
};

export function rewritePrompt(p, sceneId, selection, mode, custom, { retry = false } = {}) {
  const { context } = sceneContext(p, sceneId);
  const ask = custom || REWRITE_MODES[mode].ask;
  return {
    system: writerSystem(p),
    messages: [{ role: 'user', content: `${context}\n\nPASSAGE TO REWRITE:\n"""\n${selection}\n"""\n\nTASK: ${ask}${retry ? '\n\nYour previous attempt was almost identical to the original. That is not acceptable: make the changes the task asks for, clearly and throughout.' : ''}\n\nOutput only the new passage.` }],
  };
}

// [bracket notes]: the author leaves instructions inside the text; carry them all out at once.
export const BRACKET_RE = /\[([^\]\n]{2,300})\]/g;
export function bracketPrompt(p, sceneId, text) {
  const { context } = sceneContext(p, sceneId, { upToText: text });
  return {
    system: writerSystem(p),
    messages: [{ role: 'user', content: `${context}\n\nTHE SCENE, WITH THE AUTHOR'S NOTES IN [SQUARE BRACKETS]:\n"""\n${text}\n"""\n\nEach [bracketed note] is an instruction from the author about the text around it (usually the sentence or paragraph just before it). Carry out every note. Change only what the notes ask for, and whatever must change for the rest of the scene to stay consistent with those changes. Remove every bracket and note. Keep everything else exactly as it is.\n\nReturn the whole scene, start to finish, as prose only.` }],
  };
}

// Fix everywhere: one correction, applied wherever the text breaks it.
export function fixPrompt(p, sceneLoc, correction) {
  const text = htmlToText(sceneLoc.scene.html);
  return {
    system: bookSystem(p, 'You are a meticulous continuity editor for this novel. You find every place a scene contradicts a correction from the author and propose the smallest edit that fixes it, in the same voice. Reply with JSON only.'),
    messages: [{ role: 'user', content: `THE AUTHOR'S CORRECTION (this is now true):\n${correction}\n\nSCENE "${sceneLoc.scene.title}" (${sceneLoc.chapter.title}):\n"""\n${text}\n"""\n\nFind every sentence in this scene that contradicts the correction, or that only makes sense because of the old, wrong version (including later lines that build on the mistake). For each, give the exact original text and its fixed version.\n\nReturn JSON exactly like: {"edits":[{"find":"exact text copied from the scene, one sentence or a short run of sentences","replace":"the corrected text","why":"short reason"}]}\nReturn {"edits":[]} if nothing in this scene needs to change.` }],
  };
}

export function summaryPrompt(p, sceneId) {
  const { text } = sceneContext(p, sceneId);
  return {
    system: 'You summarise novel scenes for the author\'s outline and the AI\'s memory. Plain, short, present tense. Include who is there, what happens, and anything that changes (relationships, secrets revealed, injuries, promises). No preamble.',
    messages: [{ role: 'user', content: `Scene text:\n"""\n${text}\n"""\n\nSummarise what happens in this scene in 2 to 4 sentences.` }],
  };
}

export function chatSystem(p, { includeCodex, includeOutline, sceneId }) {
  const parts = [bookSystem(p, `You are a creative partner for a novelist. Be specific and honest. Brainstorm, question, and help them think. Keep answers focused. Respect the house rules and story facts.`)];
  if (includeOutline) {
    const outline = p.acts.map(a => `${a.title}\n` + a.chapters.map(c => `  ${c.title}\n` + c.scenes.map(s =>
      `    - ${s.title}${s.pov ? ` (POV ${p.codex.find(e => e.id === s.pov)?.name || '?'})` : ''}: ${s.summary || 'no summary'}`).join('\n')).join('\n')).join('\n');
    parts.push('OUTLINE OF THE BOOK:\n' + outline);
  }
  if (includeCodex && p.codex.length) parts.push(codexBlock(p.codex));
  if (sceneId && findScene(p, sceneId)) {
    const { context, text } = sceneContext(p, sceneId);
    parts.push('THE AUTHOR HAS THIS SCENE OPEN:\n' + context + `\n\nScene text:\n"""\n${tail(text, 8000)}\n"""`);
  }
  return parts.join('\n\n');
}
