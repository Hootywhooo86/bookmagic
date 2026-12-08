// Builds the context an AI sees: the book, the scene, the POV character's voice,
// and the Codex entries that matter here. Kept in one place so it is easy to tune.
import { allScenes, findScene, htmlToText } from './store.js';
import { mentionsIn } from './codex.js';
import { narrationText, genreText } from './setup.js';

const tail = (s, n) => (s.length > n ? '…' + s.slice(-n) : s);

function codexBlock(entries) {
  if (!entries.length) return '';
  return 'Codex (people, places and lore that appear here):\n' + entries.map(e =>
    `- ${e.name}${e.aliases.length ? ` (also: ${e.aliases.join(', ')})` : ''} [${e.type}]: ${e.description || 'no notes yet'}`).join('\n');
}

function correctionsBlock(p, povId) {
  const list = p.corrections.filter(c => !c.characterId || c.characterId === povId);
  return list.length ? 'The writer\'s pinned rules (always follow these):\n' + list.map(c => `- ${c.text}`).join('\n') : '';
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
    `Book: "${p.title}"${p.author ? ` by ${p.author}` : ''}.`,
    genreText(p),
    narrationText(p) ? `How the book is told: ${narrationText(p)}` : '',
    `Where we are: ${loc.act.title} / ${loc.chapter.title} / ${scene.title}.`,
    pov ? `Point of view: ${pov.name}. Stay inside ${pov.name}'s head and voice.` : '',
    pov && pov.voiceSample ? `How ${pov.name} sounds (voice sample):\n"""\n${pov.voiceSample}\n"""` : '',
    pov && pov.voiceNotes ? `Voice notes for ${pov.name}: ${pov.voiceNotes}` : '',
    codexBlock(mentioned),
    correctionsBlock(p, scene.pov),
    prev && prev.summary ? `Previous scene summary: ${prev.summary}` : '',
    prevText ? `End of the previous scene:\n"""\n${tail(prevText, 1500)}\n"""` : '',
    scene.summary ? `Beats for this scene: ${scene.summary}` : '',
  ].filter(Boolean);
  return { context: parts.join('\n\n'), text, pov, scene };
}

const WRITER_SYSTEM = `You are a skilled fiction co-writer working inside the writer's own manuscript. Match their style, tense and point of view. Write vivid, specific prose. Never add headings, notes, quotation marks around the whole passage or commentary. Output only the prose.`;

export function continuePrompt(p, sceneId, { words = 250, instruction = '' } = {}) {
  const { context, text } = sceneContext(p, sceneId);
  return {
    system: WRITER_SYSTEM,
    messages: [{
      role: 'user',
      content: `${context}\n\nThe scene so far:\n"""\n${tail(text, 6000) || '(the scene is empty: start it)'}\n"""\n\nContinue the scene from exactly where it stops, for about ${words} words.${instruction ? ` Direction from the writer: ${instruction}` : ''}`,
    }],
  };
}

export function beatsPrompt(p, sceneId, { words = 600 } = {}) {
  const { context } = sceneContext(p, sceneId);
  return {
    system: WRITER_SYSTEM,
    messages: [{ role: 'user', content: `${context}\n\nWrite this scene from its beats, about ${words} words.` }],
  };
}

export const REWRITE_MODES = {
  rephrase: 'Rephrase it, keeping the meaning and length.',
  tighten: 'Tighten it: cut filler and make every word earn its place.',
  expand: 'Expand it with more sensory detail and interiority, about twice as long.',
  voice: 'Rewrite it so it sounds unmistakably like the point-of-view character.',
  show: 'Turn any telling into showing.',
};

export function rewritePrompt(p, sceneId, selection, mode, custom) {
  const { context } = sceneContext(p, sceneId);
  return {
    system: WRITER_SYSTEM,
    messages: [{ role: 'user', content: `${context}\n\nPassage to rewrite:\n"""\n${selection}\n"""\n\n${custom || REWRITE_MODES[mode]} Output only the new passage.` }],
  };
}

export function summaryPrompt(p, sceneId) {
  const { context, text } = sceneContext(p, sceneId);
  return {
    system: 'You summarise novel scenes for the writer\'s outline. Plain, short, present tense. No preamble.',
    messages: [{ role: 'user', content: `${context}\n\nScene text:\n"""\n${text}\n"""\n\nSummarise what happens in this scene in 2 to 4 sentences.` }],
  };
}

export function chatSystem(p, { includeCodex, includeOutline, sceneId }) {
  const parts = [`You are a creative partner for a novelist working on "${p.title}". Be specific and honest. Brainstorm, question, and help them think. Keep answers focused.`];
  if (genreText(p)) parts.push(genreText(p));
  if (narrationText(p)) parts.push(`How the book is told: ${narrationText(p)}`);
  if (includeOutline) {
    const outline = p.acts.map(a => `${a.title}\n` + a.chapters.map(c => `  ${c.title}\n` + c.scenes.map(s =>
      `    - ${s.title}${s.pov ? ` (POV ${p.codex.find(e => e.id === s.pov)?.name || '?'})` : ''}: ${s.summary || 'no summary'}`).join('\n')).join('\n')).join('\n');
    parts.push('Outline of the book:\n' + outline);
  }
  if (includeCodex && p.codex.length) parts.push(codexBlock(p.codex));
  if (sceneId && findScene(p, sceneId)) {
    const { context, text } = sceneContext(p, sceneId);
    parts.push('The writer has this scene open:\n' + context + `\n\nScene text:\n"""\n${tail(text, 8000)}\n"""`);
  }
  return parts.join('\n\n');
}
