// Builds what the AI sees. Three layers, in this order, every time:
//   1. The book's style (house rules, style sheet, chapter formula, story facts): the system prompt.
//      It is identical for every request in a book, which is what stops style drift.
//   2. The voice lock: the POV character's voice, plus how the other narrators sound so they don't leak in.
//   3. The scene: story so far, Codex entries in play, the previous scene's ending, the beats.
import { allScenes, findScene, htmlToText, wordsPerScene, specialOf, chapterNo, chapterTag, chapterTags } from './store.js';
import { mentionsIn } from './codex.js';
import { narrationText, genreText } from './setup.js';
import { styleBlock, blendBlock } from './style.js';
import { relationsBlock, setupsForPlanning, secretsForPlanning, sceneLine } from './relations.js';
import { layersBlock, layersForPlanning, talkText } from './layers.js';
import { wishLines } from './couples.js';
import { arcsBlock, arcsForPlanning, arcsElsewhere, looseArcs } from './arcs.js';
import { earlierBooks } from './series.js';
import { timelineBlock, timelineForPlanning, unplacedMoments } from './timeline.js';
import { calendarBlock, calendarForPlanning } from './calendar.js';
import { layoutBlock, layoutForPlanning } from './layout.js';
import { tensionBlock, laddersForPlanning } from './ladder.js';
import { makeFocus, relevant, involvesCast } from './focus.js';
import { roleWords, roleGuide, rolesForPlanning } from './roles.js';
import { refsLine } from './coach.js';
import { povRule, tellerOf, writingTeller } from './pov.js';
import { chapterWishes, chapterWishBlock } from './chapterwish.js';

const tail = (s, n) => (s.length > n ? '…' + s.slice(-n) : s);

const clip = (s, n) => { s = String(s || '').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
function codexLine(e, { short = false } = {}) {
  const tags = [e.type, roleWords(e), e.love ? 'love interest' : ''].filter(Boolean).join(', ');
  const lines = [`- ${e.name}${e.aliases?.length ? ` (also called: ${e.aliases.join(', ')})` : ''} [${tags}]: ${clip(e.description, short ? 600 : 5000) || 'no notes yet'}`];
  if (!short && e.type === 'character' && e.voiceNotes) lines.push(`  How they talk: ${clip(e.voiceNotes, 1000)}`);
  if (!short && e.type === 'character' && e.manner) lines.push(`  Mannerisms, and how they act and react: ${clip(e.manner, 2000)}`);
  if (!short && e.docs?.length) lines.push(`  From the author's documents: ${clip(e.docs.map(d => d.text).join(' / ').replace(/\s+/g, ' '), 4000)}`);
  const told = short ? [] : (e.interview || []).filter(x => !x.folded && x.a); // answers not yet added to the notes
  if (told.length) lines.push(`  What the author answered about them: ${clip(told.map(x => `${x.q} ${x.a}`).join(' / '), 2500)}`);
  if (!short && roleGuide(e)) lines.push(`  ${roleGuide(e)}`);
  if (!short && refsLine(e)) lines.push(`  ${refsLine(e)}`);
  return lines.join('\n');
}
// The whole Codex for the planning AIs: every person, place, object and bit of lore, so nothing they plan contradicts it.
// People who carry the book get the most room. A very big Codex is shortened evenly to stay under max characters.
export function codexForPlanning(p, { max = 40000 } = {}) {
  const lead = p.lead;
  const room = e => (e.type !== 'character' ? 1500 : e.role === 'bg' ? 250 : e.role === 'side' || !(e.role || e.love || e.id === lead) ? 1200 : 5000);
  const about = e => [e.description, e.voiceNotes && `How they talk: ${clip(e.voiceNotes, 400)}`, e.manner && `Mannerisms and reactions: ${clip(e.manner, 700)}`, (e.interview || []).filter(x => !x.folded && x.a).map(x => `${x.q} ${x.a}`).join(' / '), (e.docs || []).map(d => d.text.replace(/\s+/g, ' ')).join(' / ')].map(x => (x || '').trim()).filter(Boolean).join('\n  ');
  const all = p.codex.map(e => ({ e, text: [clip(about(e), room(e)), e.type === 'character' ? refsLine(e, e.role === 'bg' ? 300 : 900) : ''].filter(Boolean).join('\n  ') }));
  const size = all.reduce((n, x) => n + x.text.length, 0);
  const line = ({ e, text }) => {
    const tags = [roleWords(e), e.id === lead ? 'the lead' : e.love ? 'love interest' : '', e.type === 'character' ? '' : e.type].filter(Boolean).join(', ');
    return `- ${e.name}${e.aliases?.length ? ` (also called: ${e.aliases.join(', ')})` : ''}${tags ? ` [${tags}]` : ''}: ${(size > max ? clip(text, Math.max(120, Math.floor(text.length * max / size))) : text) || 'no notes yet'}`;
  };
  const cast = all.filter(x => x.e.type === 'character'), rest = all.filter(x => x.e.type !== 'character');
  return [cast.length && `CAST (from the Codex; these notes are canon, so nothing you suggest may contradict them):\n${cast.map(line).join('\n')}`,
    rolesForPlanning(p), rest.length && `PLACES, OBJECTS AND LORE (from the Codex, also canon; use them by name where they fit):\n${rest.map(line).join('\n')}`].filter(Boolean).join('\n\n');
}

// What the author talked through on the Chat page and with the Codex coach. AI replies are cut short: they are suggestions.
//   ai: false   only the author's own lines (for building a plan: an AI reply may just repeat the old plan)
//   who         only the coach talks about these entries;  skip: the chat or entry this very request belongs to
export function authorTalk(p, { ai = true, who = null, skip = '', max = 12000 } = {}) {
  const lines = (list, n) => tail((list || []).filter(m => (ai || m.role === 'user') && m.content?.trim()).slice(-12).map(m => `  ${m.role === 'user' ? 'AUTHOR' : 'AI'}: ${clip(m.content, m.role === 'user' ? 1500 : 500)}`).join('\n'), n);
  const chats = (p.chats || []).filter(c => c.id !== skip).slice(-4).map(c => [`Chat "${c.title}"`, lines(c.messages, Math.floor(max / 4))]);
  const coach = p.codex.filter(e => e.devChat?.length && e.id !== skip && (!who || who.includes(e))).map(e => [`About ${e.name}`, e]);
  // What was said about single chapters on the Plan is left out: it holds ideas that were dropped. What was decided is in chapter.wish.
  const all = [...chats, ...coach.map(([t, e]) => [t, lines(e.devChat, Math.min(3000, Math.floor(max / 2 / coach.length)))])].filter(x => x[1]);
  return all.length ? `WHAT THE AUTHOR TALKED THROUGH WITH AN AI (what AUTHOR says or agrees to counts${ai ? '; what AI says is only a suggestion' : ''}. Where it differs from the Codex, the plan or the author's notes, the talk is older and they are right):\n${all.map(([t, x]) => `${t}:\n${x}`).join('\n')}` : '';
}

/** The threads that count now. A planned thread (it has an arc) that no scene uses is left over from an earlier plan. */
export function liveThreads(p) {
  const used = new Set(allScenes(p).flatMap(x => x.scene.threads || []));
  return (p.threads || []).filter(t => !t.arc || !p.planBuilt || used.has(t.id));
}

// The one full picture of the book. Every AI that plans, helps with the Codex, chats or checks reads this, so they all
// work from the same information. A job that lists part of it in its own way leaves that part out here.
export function wholeBook(p, { plan = true, codex = true, talk = true, layerTalk = talk, skip = '', max = 40000 } = {}) {
  const quote = (title, text) => (text?.trim() ? `${title}:\n"""\n${clip(text, 24000)}\n"""` : '');
  const chs = p.acts.flatMap(a => a.chapters), tags = chapterTags(chs);
  const outline = (n = Infinity) => chs.map((c, i) => `${tags[i]} ${c.title}: ${c.scenes.map(s => clip(sceneLine(s) || s.title, n)).filter(Boolean).join(' / ')}`).join('\n');
  let lines = plan ? outline() : '';
  if (lines.length > max) lines = outline(Math.max(80, Math.floor(max / Math.max(1, chs.reduce((n, c) => n + c.scenes.length, 0))))); // a very long book: every scene, shorter
  return [
    quote('WHAT THE BOOK IS ABOUT (the author\'s words)', p.premise),
    quote('MOMENTS THE AUTHOR ALREADY KNOWS HAPPEN', p.keyMoments),
    quote('HOW THE RELATIONSHIPS FIT TOGETHER (the author\'s words, may be loose)', p.layers?.concept),
    codex && codexForPlanning(p, { max }),
    layersForPlanning(p), arcsForPlanning(p),
    liveThreads(p).length && `THREADS:\n${liveThreads(p).map(t => `- ${t.name}${t.arc ? `: ${t.arc}` : ''}`).join('\n')}`,
    wishLines(p) && `HOW EACH LOVE STORY SHOULD GO (the author decided this):\n${wishLines(p)}`,
    setupsForPlanning(p), secretsForPlanning(p), timelineForPlanning(p, { where: true }), laddersForPlanning(p),
    layoutForPlanning(p), calendarForPlanning(p),
    chapterWishes(p),
    lines && `THE PLAN SO FAR, CHAPTER BY CHAPTER:\n${lines}`,
    layerTalk && p.layers?.chat?.length && `THE AUTHOR TALKED THE RELATIONSHIPS THROUGH WITH AN AI (what AUTHOR says or agrees to counts; what YOU says is only a suggestion):\n${talkText(p)}`,
    talk && authorTalk(p, { skip }),
  ].filter(Boolean).join('\n\n');
}

// For the AIs that help fill in one Codex entry.
export const storyForCodex = (p, e) => [earlierBooks(p), chapterRule(p), `THE WHOLE BOOK (stay true to all of it, and never contradict another entry):\n${wholeBook(p, { skip: e.id })}`].filter(Boolean).join('\n\n');

// Everyone and everything named in the text, plus whoever their notes mention (their connections).
export function codexFor(p, text) {
  const found = mentionsIn(p.codex, text);
  const linked = mentionsIn(p.codex.filter(e => !found.includes(e)), found.map(e => e.description || '').join('\n'));
  return { found, linked };
}
// Who is in a scene: the POV, everyone named in the beats or the scene so far, and anyone given a
// place in "Who's where". Four or more in a steamy scene = a group scene with its own model.
export function sceneCast(p, scene) {
  const text = (scene.summary || '') + '\n' + htmlToText(scene.html || '').slice(-4000);
  const chars = mentionsIn(p.codex.filter(e => e.type === 'character'), text);
  const pov = writingTeller(p, scene);
  if (pov && !chars.includes(pov)) chars.unshift(pov);
  const names = chars.map(e => e.name);
  for (const s of scene.staging || []) if (s.name && s.where && !names.some(n => n.toLowerCase() === s.name.toLowerCase())) names.push(s.name);
  return names;
}
export const GROUP_SIZE = 4;
export const isGroupScene = (p, scene) => !!scene.spicy && sceneCast(p, scene).length >= GROUP_SIZE;
function stagingBlock(p, scene) {
  if (scene.dark && !scene.spicy) {
    const st = (scene.staging || []).filter(s => s.where);
    return `DARK SCENE (torture, captivity, cruelty or psychological drama, written as the author intends for adult readers): do not soften it, rush it or cut away. Build dread slowly. Live inside the POV character's mind: fear, defiance, dissociation, bargaining, the small details they fix on. Make the power between the characters clear and let it shift. Show the physical and mental cost, and carry it forward: pain, marks and trauma don't vanish in the next scene. Keep every character true to their Codex notes.${st.length ? `\nWHO'S WHERE (the author's staging; follow it):\n${st.map(s => `- ${s.name}: ${s.where}`).join('\n')}` : ''}`;
  }
  if (scene.romance && !scene.spicy) {
    return `ROMANCE SCENE (an emotional moment: a confession, jealousy, a fight and making up, comfort, aftercare or a book-boyfriend moment): stay in the moment and write it all the way through; do not fade to black, summarise or skip ahead. Slow down: let the reader feel it in the POV character's body and thoughts. He notices what no one else does, says the thing she needs (or fails to, and we feel it), and acts on it: a protective or tender gesture, unguarded honesty. Keep the banter and heat underneath. Earn it from what has happened between them; no greeting-card lines.`;
  }
  if (scene.action && !scene.spicy) {
    const st = (scene.staging || []).filter(s => s.where);
    return `ACTION SCENE: write it blow by blow, fast and physical. Keep a running track of where everyone is, what each person is holding, every injury and how tired they are; injuries and lost weapons stay lost. Every move has a cause and a cost. Keep it physically possible and easy to follow: short sentences in the hits, a breath between exchanges.${st.length ? `\nWHO'S WHERE IN THE FIGHT (the author's staging; follow it):\n${st.map(s => `- ${s.name}: ${s.where}`).join('\n')}` : ''}`;
  }
  if (!isGroupScene(p, scene)) return '';
  const cast = sceneCast(p, scene);
  const where = new Map((scene.staging || []).filter(s => s.where).map(s => [s.name.toLowerCase(), s.where]));
  const lines = cast.map(n => `- ${n}: ${where.get(n.toLowerCase()) || '(not given: place them clearly the first time they act)'}`);
  return `GROUP SCENE: ${cast.length} people (${cast.join(', ')}). Keep track of every one of them in every beat: where each body is, what each person's hands and mouth are doing, who is watching whom. Nobody vanishes or teleports. When someone moves, show the move on the page. Keep anatomy and positions physically possible and consistent.\nWHO'S WHERE (the author's staging; follow it):\n${lines.join('\n')}`;
}

function codexBlock(entries, linked = []) {
  if (!entries.length && !linked.length) return '';
  return 'CODEX (people, places and lore in play; their notes are canon):\n' + entries.map(e => codexLine(e)).join('\n') +
    (linked.length ? '\n\nCONNECTED (named in the notes above, for background):\n' + linked.map(e => codexLine(e, { short: true })).join('\n') : '');
}

function correctionsBlock(p, povId) {
  const list = p.corrections.filter(c => !c.characterId || c.characterId === povId);
  return list.length ? 'PINNED VOICE RULES (always follow):\n' + list.map(c => `- ${c.text}`).join('\n') : '';
}

// The voice lock: who we are inside, and who we must not sound like.
function voiceLock(p, pov) {
  if (!pov) return '';
  const others = p.codex.filter(e => e.type === 'character' && e !== pov && (e.voiceSample || e.voiceNotes) &&
    allScenes(p).some(x => tellerOf(p, x.scene) === e));
  const lines = [`POINT OF VIEW: ${pov.name}. Every line of narration is filtered through ${pov.name}: their words, their rhythm, what they notice, what they would never say.`];
  if (pov.voiceNotes) lines.push(`${pov.name}'s voice notes: ${pov.voiceNotes}`);
  if (pov.voiceSample) lines.push(`How ${pov.name} sounds (match this closely):\n"""\n${pov.voiceSample.slice(0, 2500)}\n"""`);
  if (others.length) {
    lines.push(`OTHER NARRATORS IN THIS BOOK. Their voices must NOT leak into ${pov.name}'s scenes:\n` + others.map(o =>
      `- ${o.name}: ${o.voiceNotes || o.voiceSample.slice(0, 220).replace(/\s+/g, ' ') + '…'}`).join('\n'));
  }
  return lines.join('\n\n');
}

// The last few scenes always (they lead straight into this one); earlier scenes only when they
// involve someone in this scene. The rest of the book is left out to keep the AI on topic.
const RECENT = 6, EARLIER_MAX = 40;
function storySoFar(p, idx, focus) {
  // What happened (the Memory note) when there is one, otherwise the beats.
  const said = x => x.scene.memo?.text || x.scene.summary;
  const all = allScenes(p).slice(0, idx).filter(x => said(x));
  if (!all.length) return '';
  const recent = all.slice(-RECENT);
  const involved = all.slice(0, -RECENT).filter(x => involvesCast(focus, said(x)));
  const earlier = involved.slice(-EARLIER_MAX);
  const notHere = all.length - recent.length - involved.length, older = involved.length - earlier.length;
  const skipped = [notHere ? `${notHere} without anyone in this scene` : '', older ? `${older} older ones` : ''].filter(Boolean).join(' and ');
  const before = [...earlier, ...recent];
  const lines = before.map(x => `- ${x.chapter.title} / ${x.scene.title}${tellerOf(p, x.scene) ? ` (${tellerOf(p, x.scene).name})` : ''}: ${said(x)}`);
  return 'STORY SO FAR (scene summaries, in order; if a summary disagrees with the STORY FACTS, the facts are right' + (skipped ? `; earlier scenes left out: ${skipped}` : '') + '):\n' + lines.join('\n');
}

function threadsBlock(p, scene) {
  const ts = (scene.threads || []).map(id => (p.threads || []).find(t => t.id === id)).filter(Boolean);
  return ts.length ? 'THREADS THIS SCENE MOVES FORWARD:\n' + ts.map(t => `- ${t.name}${t.arc ? `: ${t.arc}` : ''}`).join('\n') : '';
}

// Until Dec 29 2026 the tags counted the prologue too (it was C1), so talk saved before then can be a number off.
// Looked at once per book, the first time an AI reads it, because later talk is right.
function hasOldTags(p, special) {
  if (p.oldTags === undefined) {
    const chs = p.acts.flatMap(a => a.chapters);
    const said = [...(p.chats || []).flatMap(c => c.messages), ...(p.layers?.chat || []), ...p.codex.flatMap(e => e.devChat || []), ...chs.flatMap(c => c.talk || [])];
    p.oldTags = special && said.some(m => m.role === 'assistant' && /\bC\d+\b|\bchapter \d/i.test(m.content || ''));
  }
  return special && p.oldTags;
}
// Which chapter is which. Without this the AI counts the prologue as chapter 1.
function chapterRule(p, { tags = true } = {}) {
  const chs = p.acts.flatMap(a => a.chapters), kinds = [...new Set(chs.map(specialOf).filter(Boolean))];
  const old = hasOldTags(p, kinds.includes('prologue'));
  const planned = tags && (p.planBuilt || allScenes(p).some(x => x.scene.summary?.trim()));
  // A name the author typed can carry another number than its place.
  const odd = chs.find(c => { const n = !specialOf(c) && c.title.match(/^\s*chapter\s+(\d+)/i)?.[1]; return n && Number(n) !== chapterNo(chs, c); });
  return [
    kinds.length ? `This book has ${kinds.map(k => (k === 'prologue' ? 'a prologue' : 'an epilogue')).join(' and ')}. ${kinds.length > 1 ? 'They have' : 'It has'} no chapter number.${kinds.includes('prologue') ? ' Chapter 1 is the chapter after the prologue. Never call the prologue Chapter 1.' : ''}` : '',
    planned ? `CHAPTER TAGS: in the notes C1 is Chapter 1, C2 is Chapter 2 and so on.${kinds.length ? ` The ${kinds.join(' and the ')} ${kinds.length > 1 ? 'have their' : 'has its'} own tag, ${kinds.map(k => k.toUpperCase()).join(' and ')}.` : ''} Give a tag only where you are asked for one; in sentences the author reads, say "Chapter 2"${kinds.length ? ` or "the ${kinds[0]}"` : ''}.` : '',
    planned && odd ? `Some chapter names carry another number than their tag: ${chapterTag(chs, odd)} is called "${odd.title}". When the author says a chapter number, they mean the number in the name, so use that one in sentences too.` : '',
    planned && old ? 'Earlier messages, talks and notes may have counted the prologue as chapter 1, so a chapter number or tag in them can be one too high. Go by what happens in the chapter and by the plan as it is listed now, not by the old number.' : '',
  ].filter(Boolean).join(' ');
}
const END_JOB = {
  prologue: 'THIS IS THE PROLOGUE. It comes before Chapter 1 and may be set at another time or place. Hook the reader and raise a question the book will answer. Do not explain the story or give away what comes.',
  epilogue: 'THIS IS THE EPILOGUE. The main story is over. Show where it left them and give the reader the feeling they came for. Do not start a new main conflict; a small seed for a next book is fine if the beats ask for it.',
};

export function bookSystem(p, role, focus = null) {
  return [role, `Book: "${p.title}"${p.author ? ` by ${p.author}` : ''}.`, genreText(p),
    narrationText(p) ? `How the book is told: ${narrationText(p)}` : '', povRule(p), chapterRule(p, { tags: role !== WRITER }), // whoever writes the prose never sees a tag
    p.premise ? `What the book is about (the author's words):\n${p.premise.slice(0, 1500)}` : '', earlierBooks(p), styleBlock(p, { focus })].filter(Boolean).join('\n\n');
}

// Everyone and everything that is not in this scene, in a line each. Enough to never contradict them, too little to pull them in.
function elsewhereBlock(p, focus, inPlay, max = 6000) {
  const facts = (p.facts || []).filter(f => !relevant(focus, f.text)).map(f => `- ${f.text}`);
  const rest = p.codex.filter(e => !inPlay.includes(e));
  const n = Math.max(60, Math.min(220, Math.floor(max / Math.max(1, rest.length))));
  const lines = [...rest.map(e => `- ${e.name} (${[roleWords(e), e.love ? 'love interest' : '', e.type === 'character' ? '' : e.type].filter(Boolean).join(', ') || 'character'}): ${clip((e.description || '').replace(/\s+/g, ' '), n) || 'no notes yet'}`), ...arcsElsewhere(p, focus), ...facts];
  return lines.length ? `ELSEWHERE IN THE BOOK (not in this scene. Only here so that nothing you write contradicts it: do not bring any of it in, mention it or explain it unless the beats do):\n${lines.join('\n')}` : '';
}

export function sceneContext(p, sceneId, { upToText, extra = '' } = {}) {
  const loc = findScene(p, sceneId);
  const scene = loc.scene;
  const text = upToText ?? htmlToText(scene.html);
  const pov = writingTeller(p, scene);
  const scenes = allScenes(p);
  const idx = scenes.findIndex(x => x.scene.id === sceneId);
  const prev = idx > 0 ? scenes[idx - 1].scene : null;
  const prevText = prev ? htmlToText(prev.html) : '';
  const fromEnd = prev && scenes[idx - 1].chapter !== loc.chapter && specialOf(scenes[idx - 1].chapter) === 'prologue';
  const { found: mentioned, linked } = codexFor(p, text + '\n' + scene.summary + '\n' + prevText.slice(-1500) + '\n' + extra);
  // Who this scene is about: the scene's cast, plus anyone named in the author's direction.
  const castNames = [...sceneCast(p, scene), ...mentionsIn(p.codex.filter(e => e.type === 'character'), extra).map(e => e.name)];
  const focus = makeFocus(p, castNames);
  focus.sex = !scene.spicy ? 'none' : sceneCast(p, scene).length > 2 ? 'group' : 'one'; // which marked moments suit it (kinds.js)
  if (pov && !mentioned.includes(pov)) mentioned.unshift(pov);
  const linkedOnly = linked.filter(e => !mentioned.includes(e));

  const parts = [
    storySoFar(p, idx, focus),
    `WHERE WE ARE: ${loc.act.title} / ${loc.chapter.title} / ${scene.title}.`,
    END_JOB[specialOf(loc.chapter)] || '',
    voiceLock(p, pov),
    codexBlock(mentioned, linkedOnly),
    threadsBlock(p, scene),
    relationsBlock(p, loc.chapter.id, focus),
    layersBlock(p, loc.chapter.id, focus),
    arcsBlock(p, focus),
    timelineBlock(p, loc.chapter.id, focus),
    layoutBlock(p, loc.chapter.id),
    calendarBlock(p, loc.chapter.id),
    tensionBlock(p, loc.chapter.id, focus),
    correctionsBlock(p, pov?.id || ''),
    elsewhereBlock(p, focus, [...mentioned, ...linkedOnly]),
    prevText ? `END OF THE PREVIOUS SCENE${fromEnd ? ` (this was the prologue. Now the main story begins, and it may be another time or place: open it as a new start, do not simply carry on from here)` : ''}:\n"""\n${tail(prevText, 1500)}\n"""` : '',
    chapterWishBlock(p, loc.chapter.id),
    scene.summary ? `BEATS FOR THIS SCENE: ${scene.summary}` : '',
    stagingBlock(p, scene),
  ].filter(Boolean);
  return { context: parts.join('\n\n'), text, pov, scene, focus };
}

const WRITER = `You are the co-writer of this novel, writing inside the author's own manuscript. Follow the house rules, style sheet and story facts below in every line: they are the author's voice and they never change between chapters. Stay in the scene's point of view. Write vivid, specific prose. Output only prose: no headings, notes, brackets or commentary.`;

export const writerSystem = (p, focus = null) => [bookSystem(p, WRITER, focus), blendBlock(p)].filter(Boolean).join('\n\n');

// Every continuation must read as one writer: no seams where one AI hands over to another.
const FLOW = `Pick up mid-flow, as if the same writer never stopped: same tense, same point of view, same narrator voice, sentence rhythm, paragraph length and vocabulary as the last paragraphs above. No recap, no summary of what just happened, no new scene-setting, no "meanwhile". If the mood is shifting, let it shift through what happens next, not through a change of voice.`;

const MOOD_WORDS = { draft: 'banter and story', chat: 'banter and story', slow: 'slow-burn tension', spicy: 'steamy', group: 'steamy (group)', action: 'action', dark: 'dark and psychological', romance: 'romance and emotion', polish: 'final polish' };

// Added when a different AI (or a different mode) takes over this scene from the one that wrote the last part.
export function handoffBlock(from, to) {
  const f = MOOD_WORDS[from] || 'the previous', t = MOOD_WORDS[to] || 'this';
  return `HANDOFF (important): the text above was written in the ${f} mode${from === to ? ' by a different AI' : ''}, and you are taking over now in the ${t} mode. The reader must not notice any change of writer. Before you write, look at the last three paragraphs: copy their tense, person, narrator voice, how long the sentences run, how much dialogue there is, the characters' names and nicknames as used, and the exact physical situation (who is where, what they are wearing or holding, what was just said). Continue the very next moment. Move into the new mood gradually across the first paragraph or two; do not jump.`;
}

export function continuePrompt(p, sceneId, { words = 250, instruction = '' } = {}) {
  const { context, text, focus } = sceneContext(p, sceneId, { extra: instruction });
  return {
    system: writerSystem(p, focus),
    messages: [{
      role: 'user',
      content: `${[planningNotes(p, focus, { max: SHORT_NOTES }), context].filter(Boolean).join('\n\n')}\n\nTHE SCENE SO FAR:\n"""\n${tail(text, 7000) || '(the scene is empty: start it)'}\n"""\n\nContinue the scene from exactly where it stops, for about ${words} words. Do not repeat what is already written. ${FLOW}${instruction ? ` Direction from the author: ${instruction}` : ''}`,
    }],
  };
}

// The author's own planning notes, whole, for drafting: what they wrote in the Story map and in Layers. The plan was
// made from these, but details that never reached a scene card (a look, a line, a reason) live only here.
const NOTES_MAX = 24000, SHORT_NOTES = 10000; // the shorter one for a few paragraphs at a time
function planningNotes(p, focus, { max = NOTES_MAX } = {}) {
  const l = p.layers || {};
  const parts = [
    (p.premise || '').length > 1500 && `What the book is about, in full:\n${p.premise.trim()}`, // shorter ones are already in the system prompt
    p.keyMoments?.trim() && `Everything else in the author's head:\n${p.keyMoments.trim()}`,
    l.concept?.trim() && `How the relationships fit together:\n${l.concept.trim()}`,
    wishLines(p) && `How each love story should go:\n${wishLines(p)}`,
    looseArcs(p) && `Storylines:\n${looseArcs(p)}`,
    unplacedMoments(p) && `Moments with no chapter yet, in story order (use one only if this scene's beats are clearly that moment):\n${unplacedMoments(p)}`,
  ].filter(Boolean).join('\n\n');
  const talk = l.chat?.length ? tail(talkText(p), max / 2) : '';
  return [parts && `THE AUTHOR'S PLANNING NOTES FOR THE WHOLE BOOK (background. Use whatever belongs to this scene: details, reasons, how people are with each other. Most of it happens in other scenes: do not bring it forward, hint at it or explain it. Where the notes and this scene's beats differ, the beats are right):\n"""\n${clip(parts, max)}\n"""`,
    talk && `THE AUTHOR TALKED THE RELATIONSHIPS THROUGH WITH AN AI (background, used the same way. What AUTHOR says or agrees to counts; what YOU says is only a suggestion; anything the plan or the beats say differently was changed later):\n"""\n${talk}\n"""`,
    authorTalk(p, { who: focus.cast, max: max / 3 })].filter(Boolean).join('\n\n');
}
// The next few scenes, so this one leads into them and does not use them up.
function comingNext(p, sceneId) {
  const list = allScenes(p);
  const next = list.slice(list.findIndex(x => x.scene.id === sceneId) + 1).filter(x => x.scene.summary?.trim()).slice(0, 3);
  return next.length ? `WHAT COMES AFTER THIS SCENE (do not write any of it; end this scene so it can follow):\n${next.map(x => `- ${x.chapter.title} / ${x.scene.title}: ${x.scene.summary.trim()}`).join('\n')}` : '';
}

export function beatsPrompt(p, sceneId, { words = wordsPerScene(p) } = {}) {
  const { context, focus } = sceneContext(p, sceneId);
  return {
    maxTokens: Math.max(4000, words * 2 + 1000), // enough for the whole scene, also when the key can't take a bigger limit
    system: writerSystem(p, focus),
    messages: [{ role: 'user', content: `${[planningNotes(p, focus), context, comingNext(p, sceneId)].filter(Boolean).join('\n\n')}\n\nWrite this whole scene from its beats, about ${words} words. Hit every beat, in order. Keep the narrator voice, tense, rhythm and vocabulary of the end of the previous scene, even if this scene's mood is different: one writer, start to finish.` }],
  };
}

// Rewrite jobs carry the mode's instructions, which are written for new drafting. This keeps them to the job.
const REWRITE_ONLY = 'This is a rewrite of existing text, not new drafting: any instruction above about continuing the scene, following the beats or writing the next part does not apply. Change only what this task asks for, add no new events, and stop where the text stops.';

// Each action says exactly what must change, so the result is never a copy of the input.
export const REWRITE_MODES = {
  show: { label: 'Show, don\'t tell', ask: 'Find every place the passage TELLS an emotion, trait or reaction (e.g. "she was nervous", "he felt angry", "it was beautiful") and replace it with what we would SEE, HEAR or FEEL in the body or the room: action, gesture, dialogue, physical sensation, a telling detail. Remove the telling words entirely. Keep the events and order the same.' },
  rephrase: { label: 'Reword', ask: 'Rewrite the passage with fresh wording. Change at least half of the sentences\' structure and most word choices, while keeping the same meaning, events, length and voice. Do not reuse distinctive phrases from the original.' },
  tighten: { label: 'Tighten', ask: 'Cut 25 to 40 percent of the words. Remove filler, hedges, repeated beats, filter words (saw, felt, noticed, seemed) and weak adverbs. Keep every event and the voice.' },
  expand: { label: 'Expand', ask: 'Make the passage about twice as long by adding sensory detail (at least three senses), the POV character\'s inner thoughts, and small physical beats. Do not add new plot events.' },
  intensify: { label: 'More intense', ask: 'Raise the emotional and physical intensity: sharper verbs, closer focus on the body and sensation, higher stakes in the interiority, more tension in the rhythm. Match the book\'s heat level and house rules.' },
  voice: { label: 'In POV voice', ask: 'Rewrite the passage so every line sounds unmistakably like the point-of-view character, using their voice sample and voice notes: their vocabulary, rhythm, attitude and what they would notice. Remove anything that sounds like another narrator.' },
  connect: { label: 'Deepen the connection', ask: 'Deepen the emotional connection between the characters in this passage. Add the small things that make a reader fall for the love interest: what he notices about her that no one else does, a tender or protective gesture, a moment of unguarded vulnerability, banter with heat under it, and the POV character\'s inner reaction in her body and thoughts. Keep the events, keep the voice, and do not make it cheesy.' },
  polish: { label: '✏ Final polish', ask: 'A final line edit, like a good copy editor: sharpen word choice, smooth the rhythm, cut repeated words and phrases, filler and filter words (saw, felt, noticed, seemed), and fix clumsy or unclear sentences. Do NOT change what happens, the order, the dialogue\'s meaning, the POV voice, the heat level or the length by more than 10 percent. Leave good sentences alone.' },
  blend: { label: 'Blend it', ask: 'This passage is written in blocks: action in one place, inner thoughts in another, feelings in another. Rewrite it so they are woven together the way a high-end novel reads: each gesture carries the thought behind it, each line of dialogue gets the body\'s reaction and the meaning the POV character reads into it, and inner thought is short, close and threaded between the beats (free indirect, not "she thought"). Keep every event, every line of dialogue\'s meaning, the order, the POV voice and the heat level. Length within 20 percent of the original.' },
  senses: { label: 'Add senses', ask: 'Weave in concrete sensory detail (smell, sound, touch, taste, temperature) tied to the setting and the POV character\'s state. Keep length within 30 percent of the original.' },
};

export function rewritePrompt(p, sceneId, selection, mode, custom, { retry = false } = {}) {
  const { context, focus } = sceneContext(p, sceneId, { extra: custom || '' });
  const ask = custom || REWRITE_MODES[mode].ask;
  return {
    system: writerSystem(p, focus),
    messages: [{ role: 'user', content: `${context}\n\nPASSAGE TO REWRITE:\n"""\n${selection}\n"""\n\nTASK: ${ask}${retry ? '\n\nYour previous attempt was almost identical to the original. That is not acceptable: make the changes the task asks for, clearly and throughout.' : ''}\n\n${REWRITE_ONLY}\n\nOutput only the new passage.` }],
  };
}

// The author highlighted a part they don't like: write only that part again, so it still fits what is around it.
export function redoPartPrompt(p, sceneId, { before, text, after, note = '', tried = '' }) {
  const { context, focus } = sceneContext(p, sceneId, { upToText: `${before.slice(-3000)}\n${text}`, extra: note });
  const words = text.split(/\s+/).filter(Boolean).length;
  return {
    system: writerSystem(p, focus),
    maxTokens: Math.max(4000, words * 3 + 1000),
    messages: [{ role: 'user', content: `${context}\n\nTHE SCENE JUST BEFORE THE PART:\n"""\n${tail(before, 3000) || '(the part opens the scene)'}\n"""\n\nTHE PART TO WRITE AGAIN:\n"""\n${text}\n"""\n\nTHE SCENE JUST AFTER IT:\n"""\n${after.length > 1500 ? after.slice(0, 1500) + '…' : after || '(the part ends the scene)'}\n"""\n${tried ? `\nA NEW VERSION THE AUTHOR DID NOT TAKE (do something different):\n"""\n${tried}\n"""\n` : ''}\nTASK: The author does not like how this part reads. Write it again from scratch: fresh sentences, a different way in, no reused phrases. ${note ? `What the author wants changed (this comes first): ${note}\nKeep everything else that happens in it` : 'Keep what happens in it'}, the point of view, the tense and the heat level, and stay close to its length (about ${words} words)${note ? ' unless the author asks for more or less' : ''}. It must follow on from the text before it and lead into the text after it without a seam. This replaces only this part: do not repeat or rewrite the text around it, and do not go past where the part ends.\n\nOutput only the new version of the part.` }],
  };
}

// Final polish of a whole scene: a light line edit, same events and voice.
export function polishScenePrompt(p, sceneId, text) {
  const { context, focus } = sceneContext(p, sceneId, { upToText: text });
  return {
    system: writerSystem(p, focus),
    messages: [{ role: 'user', content: `${context}\n\nTHE SCENE TO POLISH:\n"""\n${text}\n"""\n\nTASK: ${REWRITE_MODES.polish.ask}\n\n${REWRITE_ONLY}\n\nReturn the whole scene, start to finish, as prose only.` }],
  };
}

// [bracket notes]: the author leaves instructions inside the text; carry them all out at once.
export const BRACKET_RE = /\[([^\]\n]{2,300})\]/g;
export function bracketPrompt(p, sceneId, text) {
  const { context, focus } = sceneContext(p, sceneId, { upToText: text });
  return {
    system: writerSystem(p, focus),
    messages: [{ role: 'user', content: `${context}\n\nTHE SCENE, WITH THE AUTHOR'S NOTES IN [SQUARE BRACKETS]:\n"""\n${text}\n"""\n\nEach [bracketed note] is an instruction from the author about the text around it (usually the sentence or paragraph just before it). Carry out every note. Change only what the notes ask for, and whatever must change for the rest of the scene to stay consistent with those changes. Remove every bracket and note. Keep everything else exactly as it is.\n\n${REWRITE_ONLY}\n\nReturn the whole scene, start to finish, as prose only.` }],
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

export function chatSystem(p, { includeCodex, includeOutline, sceneId, talk = '', chatId = '' }) {
  const parts = [bookSystem(p, `You are a creative partner for a novelist. Be specific and honest. Brainstorm, question, and help them think. Keep answers focused. Respect the house rules and story facts.`)];
  if (includeOutline) parts.push(wholeBook(p, { codex: false, skip: chatId }));
  if (includeCodex && p.codex.length) parts.push(codexBlock(p.codex));
  else if (talk) {
    // Codex switched off: still bring in whoever the conversation is about, and their connections.
    const { found, linked } = codexFor(p, talk);
    const block = codexBlock(found, linked);
    if (block) parts.push(block);
  }
  if (sceneId && findScene(p, sceneId)) {
    const { context, text } = sceneContext(p, sceneId);
    parts.push('THE AUTHOR HAS THIS SCENE OPEN:\n' + context + `\n\nScene text:\n"""\n${tail(text, 8000)}\n"""`);
  }
  return parts.join('\n\n');
}


// ---------- Say it for me: from the picture in the author's head to prose ----------
const isRomance = p => /romance|romantic|erotic|smut/i.test([...(p.genre?.genres || []), ...(p.genre?.flavours || [])].join(' '));

export function connectionGuide(p) {
  if (!isRomance(p)) return 'Make the emotion land: show what the POV character feels in their body and thoughts, not just what happens.';
  return 'This is romance: the emotional connection is the point. Give the love interest that "book boyfriend" pull: he notices small specific things about her, he is attentive and protective without being told to be, he lets something vulnerable slip, his banter has heat under it, and his touch is deliberate. Show her inner reaction in her body and thoughts. Build tension through what is almost said and almost done.';
}

const LOOSE = 'The author describes scenes loosely and sometimes loses words, so their note may use placeholders like "the thing", "stuff", "you know, the look" or "she does the thing with his hair". Work out what they mean from the scene, the Codex and the story so far. Never mock or comment on the wording.';

export function sayAskPrompt(p, sceneId, idea) {
  const { context, text } = sceneContext(p, sceneId, { extra: idea });
  return {
    system: bookSystem(p, `You help a novelist turn the picture in their head into a scene. ${LOOSE} You ask a few short, friendly questions with ready-made answers to tap, so they never have to hunt for words. Reply with JSON only.`),
    messages: [{ role: 'user', content: `${context}\n\nTHE SCENE SO FAR (end):\n"""\n${tail(text, 2500) || '(empty)'}\n"""\n\nWHAT THE AUTHOR SEES IN THEIR HEAD:\n"""\n${idea}\n"""\n\nFirst, say in one plain sentence what you think they mean. Then ask at most 3 short questions about what would most change how the moment is written (e.g. exactly what happens, how it feels, what he does or says, what detail matters). Each question gets 3 or 4 short, concrete, different answers to tap. Skip anything already clear.\n\nReturn JSON exactly like: {"meaning":"...","questions":[{"q":"...","options":["...","...","..."]}]}` }],
  };
}

export function sayWritePrompt(p, sceneId, idea, answers, words = 300) {
  const qa = answers.filter(a => a.a).map(a => `- ${a.q} ${a.a}`).join('\n');
  const { context, text, focus } = sceneContext(p, sceneId, { extra: idea + '\n' + qa });
  return {
    system: writerSystem(p, focus),
    messages: [{ role: 'user', content: `${[planningNotes(p, focus, { max: SHORT_NOTES }), context].filter(Boolean).join('\n\n')}\n\nTHE SCENE SO FAR:\n"""\n${tail(text, 5000) || '(the scene is empty: start it)'}\n"""\n\nWHAT THE AUTHOR SEES IN THEIR HEAD:\n"""\n${idea}\n"""\n${qa ? `\nTHEIR ANSWERS:\n${qa}\n` : ''}\n${LOOSE}\n\n${connectionGuide(p)}\n\nWrite this moment as the next part of the scene, about ${words} words, continuing from exactly where the scene stops. ${FLOW} Match the style sheet and the POV voice. Output only prose.` }],
  };
}

// Find the word: the author selects a vague or missing word and gets real options.
export function wordPrompt(p, sceneId, phrase, sentence) {
  const { pov } = sceneContext(p, sceneId);
  return {
    system: bookSystem(p, `You help a novelist find the right word. ${LOOSE} Reply with JSON only.`),
    messages: [{ role: 'user', content: `${pov ? `POV character: ${pov.name}.${pov.voiceNotes ? ' Voice: ' + pov.voiceNotes : ''}\n` : ''}The sentence:\n"""\n${sentence}\n"""\nThe words the author wants replaced: "${phrase}"\n\nGive 6 replacements that fit this sentence, this character's voice and the book's style. Mix plain and vivid options. Each replacement must slot straight into the sentence in place of the selected words. Add a 2 to 4 word note on the feel of each.\n\nReturn JSON exactly like: {"options":[{"text":"...","feel":"..."}]}` }],
  };
}

// Fix everywhere, credit-light: several scenes per request, and only the paragraphs that could be affected.
export function fixBatchPrompt(p, items, correction) {
  const body = items.map(it => `[${it.tag}] ${it.where}\n"""\n${it.excerpt}\n"""`).join('\n\n');
  return {
    system: bookSystem(p, 'You are a meticulous continuity editor for this novel. You find every place the text contradicts a correction from the author and propose the smallest edit that fixes it, in the same voice. Reply with JSON only.'),
    messages: [{ role: 'user', content: `THE AUTHOR'S CORRECTION (this is now true):\n${correction}\n\nEXCERPTS FROM THE BOOK (each tagged with its scene):\n\n${body}\n\nFind every sentence that contradicts the correction, or that only makes sense because of the old, wrong version (including later lines that build on the mistake). For each, give the scene tag, the exact original text and its fixed version.\n\nReturn JSON exactly like: {"edits":[{"scene":"S1","find":"exact text copied from the excerpt, one sentence or a short run of sentences","replace":"the corrected text","why":"short reason"}]}\nReturn {"edits":[]} if nothing needs to change.` }],
  };
}

// ---------- the read-through: a second AI looks for mistakes ----------
const READER = `You are the proofreader and continuity editor of this novel: a careful second reader who did not write it. You look for real mistakes, the kind a reader would stop at. You never rewrite for taste.
This is adult fiction and every character is an adult. Explicit sex, violence and dark themes are the author's choice: read those scenes as closely as any other (who is where, who is wearing what, who is even in the room) and never flag, soften or comment on the content itself. Do not refuse.
Reply with JSON only.`;
export const SLIP_KINDS = {
  fact: 'Doesn\'t match', knows: 'Knows too early', time: 'Time or order', place: 'Where or how', people: 'Out of step', loose: 'Loose end', pov: 'Point of view', typo: 'Typo or wording',
};

const readerSystem = (p, focus) => {
  const rules = p.style?.houseRules?.trim();
  const facts = (p.facts || []).filter(f => f.text?.trim() && relevant(focus, f.text));
  return [READER, `Book: "${p.title}".`, genreText(p), narrationText(p) ? `How the book is told: ${narrationText(p)}` : '', povRule(p), earlierBooks(p),
    rules && `HOUSE RULES (the author's; breaking one is a mistake):\n${rules}`,
    facts.length && `STORY FACTS (true; text that contradicts one is a mistake):\n${facts.map(f => `- ${f.text}`).join('\n')}`].filter(Boolean).join('\n\n');
};

/**
 * Check one piece of the book. items: [{ tag, scene, text }] from one chapter, in order.
 * details: lines noted from earlier scenes; fine: things the author already said are not mistakes; before: the text just before the piece.
 */
export function checkPrompt(p, chapter, items, { details = [], fine = [], before = '', part = false } = {}) {
  const text = items.map(x => x.text).join('\n');
  const chars = p.codex.filter(e => e.type === 'character');
  const povs = items.map(x => p.codex.find(e => e.id === x.scene.pov)).filter(Boolean);
  const focus = makeFocus(p, [...mentionsIn(chars, text), ...povs].map(e => e.name));
  const { found, linked } = codexFor(p, text);
  povs.forEach(e => { if (!found.includes(e)) found.unshift(e); });
  const idx = allScenes(p).findIndex(x => x.scene.id === items[0].scene.id);
  const known = details.filter(d => relevant(focus, d));
  const context = [
    codexBlock(found, linked.filter(e => !found.includes(e))),
    relationsBlock(p, chapter.id, focus), layersBlock(p, chapter.id, focus), arcsBlock(p, focus),
    timelineBlock(p, chapter.id, focus), layoutBlock(p, chapter.id), calendarBlock(p, chapter.id), chapterWishBlock(p, chapter.id),
    elsewhereBlock(p, focus, [...found, ...linked]),
    ...[...new Set(items.map(x => x.scene.pov))].map(id => correctionsBlock(p, id)),
    storySoFar(p, idx, focus),
    known.length && `DETAILS ALREADY ON THE PAGE IN EARLIER SCENES:\n${known.map(d => `- ${d}`).join('\n')}`,
    before && `THE TEXT JUST BEFORE (already checked, for reference only):\n"""\n${before}\n"""`,
    fine.length && `THE AUTHOR HAS SAID THESE ARE NOT MISTAKES (do not report them again):\n${fine.map(x => `- ${x}`).join('\n')}`,
  ].filter(Boolean).join('\n\n');
  const body = items.map(({ tag, scene, text }) => {
    const pov = p.codex.find(e => e.id === scene.pov);
    return `[${tag}] "${scene.title}"${pov ? ` (point of view: ${pov.name})` : ''}${scene.summary?.trim() ? `\nPlanned: ${scene.summary.trim()}` : ''}\n"""\n${text}\n"""`;
  }).join('\n\n');
  return {
    system: readerSystem(p, focus),
    messages: [{ role: 'user', content: `${context}\n\nNOW READ THIS PART OF ${chapter.title}, line by line:\n\n${body}\n
List the mistakes in it. Kinds:
- "fact": a detail that contradicts the Codex, the story facts, an earlier scene or this same text (eye color, age, job, name, injury, object)
- "knows": someone knows, mentions or acts on something they have not found out yet
- "time": wrong day, season, order of events, or something treated as past that has not happened
- "place": someone is in two places, appears or vanishes, is dressed again without dressing, a body position that cannot work
- "people": someone acts against their notes or how far a relationship has got, with no reason on the page
- "loose": a planned event of this scene that never happens, or something started here and dropped inside this text
- "pov": the point of view or tense slips, or a pinned voice rule or house rule is broken
- "typo": a spelling mistake, a missing or doubled word, a wrong word, broken punctuation

Be strict with yourself:
- Report only what you can prove from the text or the notes above. No matters of taste, style, pacing or word choice. Dialect, slang, fragments and swearing are not mistakes.
- Characters may lie, guess, be wrong, tease or exaggerate. Something new that contradicts nothing is not a mistake. A change that is explained is not a mistake.
- The chapter text and the Codex are more reliable than the scene summaries, which may be out of date.
- One entry per mistake. A clean page is a good result: then "slips" is empty.${part ? '\n- This is only part of a scene: do not report that planned events are missing.' : ''}

For each mistake: "quote" is the exact words copied from the text, one sentence or less, on one line. "problem" says in one plain sentence what is wrong. "against" says what it does not match and where that is (for example "Codex: Callum has green eyes" or "Chapter 2, The bar: she left her coat there"), or "" for a typo. "fix" is the quote with the smallest change that corrects it, in the same voice, or "" if the author has to decide.

Then "notes": for each scene, up to 12 short lines a later scene could contradict or must pay off: looks, injuries, objects and who has them, dates, places, who learned what, promises, questions left open. Only what this text really says.

Return JSON exactly like: {"slips":[{"scene":"S1","quote":"...","kind":"fact","problem":"...","against":"...","fix":"..."}],"notes":[{"scene":"S1","text":"..."}]}` }],
  };
}

// After the last chapter: what was started and never finished, which no single chapter can show.
export function looseEndsPrompt(p, scenes, { fine = [], unwritten = 0 } = {}) {
  const plan = wholeBook(p, { plan: false, talk: false });
  const body = scenes.map(x => `[${x.tag}] ${x.chapter.title} / ${x.scene.title}: ${x.said || '(no summary)'}${x.details.length ? `\n${x.details.map(d => `    · ${d}`).join('\n')}` : ''}`).join('\n');
  return {
    system: readerSystem(p, null),
    messages: [{ role: 'user', content: `${plan ? `THE AUTHOR'S PLAN:\n${plan}\n\n` : ''}THE WHOLE BOOK AS WRITTEN, scene by scene, with the details noted while reading:\n${body}\n
${fine.length ? `THE AUTHOR HAS SAID THESE ARE NOT MISTAKES (do not report them again):\n${fine.map(x => `- ${x}`).join('\n')}\n\n` : ''}${unwritten ? `The book is not finished: ${unwritten} planned scene${unwritten === 1 ? ' is' : 's are'} not written yet. Do not report anything that a later scene can still settle.\n\n` : ''}Find what only shows when you look at the whole book:
- "loose": a question, promise, threat, object or person that is set up and then never comes back, or a planned big moment or its consequence that never happens
- "fact", "knows" or "time": two scenes that contradict each other

These are notes, not the full text, so report only what is clear from them, the ones that matter most first, 15 at most. For each, "scene" is the tag of the scene where it starts or should be fixed, "problem" is one plain sentence, "against" names the other scene or the plan, and "fix" is a short suggestion of what to do and where.

Return JSON exactly like: {"slips":[{"scene":"S1","kind":"loose","problem":"...","against":"...","fix":"..."}]}
Return {"slips":[]} if nothing is left hanging.` }],
  };
}
