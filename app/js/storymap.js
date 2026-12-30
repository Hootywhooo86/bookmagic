// Story map: from "what my book is about" to a full plan.
// 1. Build my plan: the AI turns the premise into acts, chapters and the major moments, plus one
//    thread per relationship or plot line (harems get a thread for every love interest).
// 2. Threads grid: which threads appear in which scenes, so layering and forgotten threads are visible.
// 3. Fill the gaps: the AI proposes the scenes between the big moments (fallout, jealousy, consequences),
//    and the author ticks the ones to keep.
import { state, $, esc, touch, toast } from './app.js';
import { WORDS_PER_CHAPTER, chapterTarget, allScenes, newAct, newChapter, newScene, newCodexEntry, uid, htmlToText, regulars } from './store.js';
export { WORDS_PER_CHAPTER, chapterTarget };
import { completeJson, pickModel } from './ai.js';
import { bookSystem, codexForPlanning, authorTalk, liveThreads } from './prompts.js';
import { calendarForPlanning } from './calendar.js';
import { layoutForPlanning } from './layout.js';
import { extractTimeline, timelineForPlanning, rankedTimeline, syncKnows } from './timeline.js';
import { laddersForPlanning, laddersForBuild } from './ladder.js';
import { STAGES, setupsForPlanning, secretsForPlanning, sceneLine, lovers, stageAt, chaptersOf } from './relations.js';
import { layersForPlanning, relationshipsForPlanning, talkText } from './layers.js';
import { arcsForPlanning, hasArcs } from './arcs.js';
import { builtFrom } from './guide.js';
import { keepCopy } from './drafts.js';
import { cardsMatch, chapterWishes } from './chapterwish.js';
import { addCouple, dropAutoSteps, endWishes, fixedSteps, hasPlan } from './couples.js';
import { KINDS as ENDS, dropOldChapterLinks, endOf } from './ends.js';
import { bookParts } from './split.js';
import { LOVE_RULES, applyLove, cleanStep, connectLove, handleLoveClick, handleLoveInput, loveView, wishesForPlanning, missingLoveAsk, rowOf } from './love.js';
import { star } from './must.js';
import { fold, openFold } from './fold.js';
import { planMade, printsOf } from './woven.js';
import { povIdFor, tellerOf } from './pov.js';
import { holdTellers } from './povview.js';

const COLORS = ['#d7b58c', '#e3a99b', '#a9c3a0', '#9fb4d6', '#c9a3d4', '#e0c872', '#8fd0c4', '#d99a6c', '#b8b0a6', '#f0a0b8', '#a8c8e8', '#c8d890'];
const S = () => (state.ui.story ||= {});

export function ensureStory(p) {
  p.premise ??= '';
  p.keyMoments ??= '';
  p.threads ||= [];
  return p;
}

const isWritten = s => !!htmlToText(s.html).trim();
const isEmptyScene = s => !htmlToText(s.html).trim() && !s.summary.trim();

function findChar(p, name, create) {
  if (!name) return null;
  const n = name.trim().toLowerCase();
  let e = p.codex.find(x => x.type === 'character' && (x.name.toLowerCase() === n || x.aliases.some(a => a.toLowerCase() === n) || x.name.toLowerCase().split(/\s+/)[0] === n.split(/\s+/)[0]));
  if (!e && create) { e = newCodexEntry('character', name.trim()); e.role = 'side'; e.description = ''; p.codex.push(e); }
  return e;
}

function threadIds(p, names = []) {
  return names.map(n => p.threads.find(t => t.name.toLowerCase() === String(n).toLowerCase())?.id).filter(Boolean);
}

// ---------- prompts ----------
const PLAN_ROLE = 'You are a story architect for romance and fiction authors. You plan books that hit genre expectations, with layered relationship arcs where every big moment has consequences. Reply with JSON only.';

// ---------- how long the book is ----------
export const WORDS_PER_PAGE = 275;      // a typical paperback page
const SECTION = 8;                      // chapters planned per AI request, so a long plan never has to fit in one reply
export const pagesOf = p => Math.round((p.goals?.total || 0) / WORDS_PER_PAGE);

// The author picks a number of chapters. The page count follows it, unless they typed their own pages.
export function setChapters(p, n) {
  p.chapterGoal = Math.max(0, Math.min(200, Math.round(Number(n) || 0)));
  if (p.chapterGoal && (p.pagesAuto || p.goals.total === 80000)) { p.goals.total = p.chapterGoal * WORDS_PER_CHAPTER; p.pagesAuto = true; }
}
// Choices for a "how many chapters" menu. The current number is always one of them.
export function chapterOptions(current) {
  const ns = new Set([5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 120, 150, 200]);
  if (current) ns.add(current);
  return [...ns].sort((a, b) => a - b).map(n => `<option value="${n}" ${n === current ? 'selected' : ''}>${n} chapters</option>`).join('');
}

// Everything the planner needs to know about the book, the same for every section.
function planFacts(p, fixed) {
  const tl = timelineForPlanning(p);
  const rel = [relationshipsForPlanning(p), arcsForPlanning(p)].filter(Boolean).join('\n\n');
  return `WHAT THE BOOK IS ABOUT (the author's words; they may be loose):\n"""\n${p.premise.trim() || '(see how the relationships fit together, below)'}\n"""\n${p.keyMoments.trim() ? `\nMOMENTS THE AUTHOR ALREADY KNOWS HAPPEN:\n"""\n${p.keyMoments}\n"""\n` : ''}\n${codexForPlanning(p) || 'CAST: (none yet: invent the cast the premise needs)'}\n\n${tl ? tl + '\n\nFollow this timeline\'s order. Backstory stays off the page (it can be revealed or remembered).\n\n' : ''}${layoutForPlanning(p) ? layoutForPlanning(p) + '\n\n' : ''}${calendarForPlanning(p) ? calendarForPlanning(p) + '\n\n' : ''}${rel ? rel + '\n\n' : ''}${laddersForBuild(p) ? laddersForBuild(p) + '\n\n' : ''}${endFacts(p)}${fixed.length ? `THE AUTHOR ALREADY DECIDED WHAT HAPPENS IN THESE CHAPTERS (keep each one in its chapter; plan everything else around them):\n${fixed.map(fixedLine).join('\n')}\n\n` : ''}${authorTalk(p, { ai: false }) ? authorTalk(p, { ai: false }) + '\n\n' : ''}${wishesForPlanning(p)}`;
}
const fixedLine = x => x.aim ? `- Chapters ${x.n} to ${x.to}, the direction they take together (spread it over them; what is set for one chapter wins): ${x.note}` : x.wish ? `- Chapter ${x.n}, the whole chapter: ${x.note}` : `- Chapter ${x.n}, ${x.who.join(' & ')}${x.stage ? `: ${x.stage}` : ''}${x.note ? `. ${x.note}` : ''}`;

// The prologue at the start and the epilogue at the end of the manuscript: { prologue: chapter, epilogue: chapter }.
function endsNow(p) {
  const parts = bookParts(p);
  return { prologue: endOf(parts[0], 'prologue'), epilogue: endOf(parts.at(-1), 'epilogue') };
}
const toPlan = p => { const e = endsNow(p); return ENDS.filter(k => e[k] && !e[k].scenes.some(isWritten)); };
// So the chapters lead away from the prologue and up to the epilogue, without telling them.
function endFacts(p) {
  const e = endsNow(p);
  const lines = ENDS.filter(k => e[k]).map(k => {
    const text = e[k].scenes.some(isWritten) ? e[k].scenes.map(sceneLine).filter(Boolean).join(' ') : endWishes(p, e[k]).join(' ');
    return `- The ${k}${text ? `: ${text}` : ' (nothing decided yet)'}`;
  });
  return lines.length ? `OUTSIDE THE NUMBERED CHAPTERS (planned on their own; never count them as chapters or repeat them in one):\n${lines.join('\n')}\n\n` : '';
}

// Step 4: the prologue and epilogue, once every chapter is known.
function endsPrompt(p, plan, kinds, fixed) {
  const shape = { title: 'a short name, or empty', scenes: [{ title: '...', summary: '...', pov: 'name', threads: ['thread name'] }] };
  return {
    system: bookSystem(p, PLAN_ROLE),
    messages: [{ role: 'user', content: `${planFacts(p, fixed)}THREADS:\n${plan.threads.map(t => `- ${t.name}: ${t.arc || ''}`).join('\n') || '(none)'}\n\nEVERY CHAPTER, AS PLANNED:\n${plan.done.map(c => `${c.title}: ${c.scenes.map(x => x.summary).join(' ')}`).join('\n')}\n\nNow plan the ${kinds.join(' and the ')}. 1 scene each, 2 at most, with a short title, a 2 to 3 sentence summary, the POV character's name and the threads it touches. What the author decided for ${kinds.length > 1 ? 'them' : 'it'} above comes first.${kinds.includes('prologue') ? '\n- Prologue: one gripping moment outside the main run of the story, such as something from the past (backstory may be shown here), a glimpse of what is coming, or the event that sets it all off. It raises a question. It does not repeat Chapter 1.' : ''}${kinds.includes('epilogue') ? '\n- Epilogue: some time after the last chapter. Show where the main relationships ended up and give the reader the feeling they came for. It does not repeat the last chapter.' : ''}\n\nReturn JSON exactly like: {"ends":${JSON.stringify(Object.fromEntries(kinds.map(k => [k, shape])))}}` }],
  };
}

// Step 1: the threads, and the book cut into sections of a few chapters each.
function skeletonPrompt(p, chapters, sections, fixed) {
  const n = rankedTimeline(p).length;
  return {
    system: bookSystem(p, PLAN_ROLE),
    messages: [{ role: 'user', content: `${planFacts(p, fixed)}The finished book will be about ${pagesOf(p)} pages in ${chapters} chapters. Lay out its big shape; the chapters themselves are planned afterwards, one section at a time.\n\n1. Threads: start from the relationships the author chose. One thread for each relationship arc (if there are several love interests, each gets their own thread, e.g. "Rosa & Jax"; love interests who are also with each other get one for that too), plus threads for group dynamics (jealousy, rivalry, alliances between the love interests) and the main outside plot.${hasArcs(p) ? ' Every villain arc and other storyline the author wrote gets its own thread of kind "plot", under its own name.' : ''} Give each a one-line arc from start to end.\n2. Sections: cut the whole story, beginning to end, into exactly ${sections} sections in order, each about ${Math.round(chapters / sections)} chapters long. For each: the act it belongs to (3 to 5 acts in all; reuse the same act title for its sections), and 2 to 4 sentences on what happens, how each relationship moves and how the section ends. ${hasArcs(p) ? 'Say which step of each villain arc or storyline happens in the section, and place every plot point the author listed. ' : ''}Spread the big moments across the whole book so the middle and the end are as full as the start.${n ? `\n3. "upTo": the number of the last timeline item the section covers. The last section ends at ${n}.` : ''}\n\nReturn JSON exactly like: {"threads":[{"name":"...","who":["name","name"],"kind":"romance|group|plot","arc":"..."}],"sections":[{"act":"Act I: ...","what":"..."${n ? ',"upTo":12' : ''}}]}` }],
  };
}

// Step 2: how each couple falls in love, step by step across the sections.
function lovePrompt(p, plan, fixed) {
  return {
    system: bookSystem(p, PLAN_ROLE),
    messages: [{ role: 'user', content: `${planFacts(p, fixed)}THREADS:\n${plan.threads.map(t => `- ${t.name} [${t.kind || 'romance'}]: ${t.arc || ''}`).join('\n') || '(none)'}\n\nTHE SHAPE OF THE WHOLE BOOK:\n${plan.sections.map((x, i) => `${i + 1}. [${x.act}] ${x.what}`).join('\n')}\n\n${LOVE_RULES}\n\nPlan how each relationship falls in love across this book. For every romance, list its steps in story order: the section number, the new stage, the moment (one sentence: what happens in the plot and why it moves them), and "item" (the number of the timeline item it is, or 0). Tie the steps to the plot and to each other, so one couple's step can make another jealous or brave. Spread them out: not every couple moves in the same section. If the author says how or when a couple gets together, keep it exactly.${fixed.length ? ` The stages the author already put in a chapter are settled: leave them out of your list, and plan the steps that lead up to them and follow from them (each of the ${plan.sections.length} sections covers about ${Math.round(plan.chapters / plan.sections.length)} chapters).` : ''} If this is not a love story, return an empty list.\n\nReturn JSON exactly like: {"loves":[{"who":["name","name"],"steps":[{"section":1,"stage":"Noticing","moment":"...","item":0}]}]}` }],
  };
}

// Step 3: the chapters of one section.
function sectionPrompt(p, plan, k, first, count, done, fixed) {
  const here = fixed.filter(x => (x.to || x.n) >= first && x.n < first + count);
  const settled = here.length ? `THE AUTHOR DECIDED THIS FOR THE CHAPTERS YOU ARE PLANNING NOW (show each one on the page, in exactly that chapter; a direction for several chapters is shared out over all of them):\n${here.map(fixedLine).join('\n')}\n\n` : '';
  const due = plan.loves.filter(x => x.section === k + 1);
  const did = done.flatMap(c => c.scenes.flatMap(x => x.love || []));
  const love = due.length ? `LOVE STORY STEPS THAT HAPPEN IN THIS SECTION (show each one on the page, in a scene that causes it):\n${due.map(x => `- ${x.who.join(' & ')}: ${x.stage}. ${x.how}`).join('\n')}\n${did.length ? `Steps already shown in earlier chapters (do not repeat them): ${did.slice(-20).map(x => `${x.who.join(' & ')}: ${x.stage}`).join('; ')}\n` : ''}\n` : '';
  const sec = plan.sections[k];
  const total = plan.chapters;
  const recent = done.slice(-6).map(c => `${c.title}: ${c.scenes.map(x => x.summary).join(' ')}`).join('\n');
  return {
    system: bookSystem(p, PLAN_ROLE),
    messages: [{ role: 'user', content: `${planFacts(p, fixed)}THREADS:\n${plan.threads.map(t => `- ${t.name}: ${t.arc || ''}`).join('\n') || '(none)'}\n\nTHE SHAPE OF THE WHOLE BOOK (${total} chapters):\n${plan.sections.map((x, i) => `${i + 1}. [${x.act}] ${x.what}`).join('\n')}\n\n${done.length ? `CHAPTERS PLANNED JUST BEFORE THIS:\n${recent}\n\n` : ''}${love}${settled}Plan chapters ${first} to ${first + count - 1} of ${total}: exactly ${count} chapters, part of section ${k + 1} ("${sec.act}").${sec.from <= sec.to ? ` This section covers timeline items ${sec.from} to ${sec.to}: give each one that isn't backstory a place, in order${done.length ? ', except those already covered above' : ''}.` : ''} Give the turning points their own chapters, and use the chapters between them for what builds up to them and what they cause: fallout, jealousy, banter, closeness, the outside plot. Something changes in every chapter, no two chapters do the same job, and nothing from a later section happens early.\n\n1 or 2 scenes per chapter. Every scene: a short title, a 2 to 3 sentence summary of what happens and what changes, the POV character's name, the names of the threads it moves${sec.from <= sec.to ? ', and the numbers of the timeline items it covers' : ''}. Mark "major": true on scenes that are turning points. ${due.length ? `On the scene where a relationship reaches a new stage, add "love": who, the stage (one of: ${STAGES.join(', ')}), "how" (one sentence: what happens and why it moves them) and "item" (its timeline number, or 0). ` : ''}Use the cast's names; add a new character only if the story needs one.\n\nReturn JSON exactly like: {"chapters":[{"title":"Chapter ${first}: ...","scenes":[{"title":"...","summary":"...","pov":"name","threads":["thread name"],"covers":[1,2],"major":true${due.length ? ',"love":[{"who":["name","name"],"stage":"First kiss","how":"...","item":0}]' : ''}}]}]}` }],
  };
}

// A step the author already put in a chapter, which the AI listed again.
const isFixed = (p, x, fixed) => { const key = rowOf(p, x.who)?.key; return !!key && fixed.some(f => f.key === key && f.stage === x.stage); };

// Plan the whole book, section by section. onStep(done, total) reports progress. Nothing in the book changes here.
// A build that fails part way is kept in memory, so the next press carries on from there.
async function planBook(p, chapters, fixed, onStep) {
  const s = S();
  const tlCount = rankedTimeline(p).length;
  const key = JSON.stringify([p.id, chapters, p.premise, p.keyMoments, p.timeline?.map(e => e.id), layoutForPlanning(p), relationshipsForPlanning(p), arcsForPlanning(p), wishesForPlanning(p), codexForPlanning(p), fixed, endFacts(p), toPlan(p)]);
  const ask = (prompt, maxTokens, k, what) => completeJson({ settings: state.settings, task: 'chat', action: 'plan', maxTokens, ...prompt }, k, what);
  let plan = s.partial?.key === key ? s.partial : null;
  if (!plan) {
    const want = Math.max(1, Math.ceil(chapters / SECTION));
    const { value, cut } = await ask(skeletonPrompt(p, chapters, want, fixed), 6000, 'sections', 'the shape of your book');
    const sections = (Array.isArray(value.sections) ? value.sections : []).filter(x => x?.what).map(x => ({ act: String(x.act || 'Act I'), what: String(x.what), upTo: Number(x.upTo) || 0 }));
    if (cut || !sections.length) throw new Error('The AI stopped before the shape of the book was finished, so nothing was changed. Press the button again.');
    // Every timeline item belongs to exactly one section, whatever numbers the AI gave.
    let from = 1;
    sections.forEach((x, i) => {
      x.from = from;
      x.to = i === sections.length - 1 ? tlCount : Math.min(tlCount, Math.max(from - 1, x.upTo));
      from = x.to + 1;
    });
    plan = s.partial = { key, chapters, threads: (Array.isArray(value.threads) ? value.threads : []).filter(t => t?.name).map(t => ({ ...t, name: String(t.name) })), sections, done: [] };
  }
  if (!plan.loves) {
    onStep(-1, chapters);
    // The plan still gets built without it; the author can press Connect the love story afterwards.
    const value = await ask(lovePrompt(p, plan, fixed), 6000, 'loves', 'the love story').then(r => r.value, () => ({}));
    plan.loves = (Array.isArray(value.loves) ? value.loves : []).flatMap(l => (Array.isArray(l?.steps) ? l.steps : []).map(x => { const c = cleanStep({ ...x, who: l.who }); return c && { ...c, section: Number(x.section) || 1 }; })).filter(x => x && !isFixed(p, x, fixed));
  }
  const { sections, done } = plan;
  for (let k = 0; k < sections.length; k++) {
    const end = Math.round(chapters * (k + 1) / sections.length);
    let empty = 0;
    while (done.length < end) {
      onStep(done.length, chapters);
      // Small batches also when the AI returned fewer sections than asked for.
      const count = Math.min(SECTION, end - done.length);
      const { value, cut } = await ask(sectionPrompt(p, plan, k, done.length + 1, count, done, fixed), 6000, 'chapters', `chapters ${done.length + 1} to ${done.length + count}`);
      let got = (Array.isArray(value.chapters) ? value.chapters : []).filter(c => c && Array.isArray(c.scenes) && c.scenes.length);
      if (cut && got.length > 1) got = got.slice(0, -1); // the last one may be missing scenes
      got = got.slice(0, count).map((c, i) => ({ title: `Chapter ${done.length + i + 1}: ${String(c.title || '').replace(/^\s*chapter\s*\d*\s*[:.\-–]?\s*/i, '') || 'Untitled'}`, act: sections[k].act, scenes: c.scenes.filter(x => x?.title || x?.summary).map(x => ({ ...x, love: [].concat(x.love || []).map(cleanStep).filter(Boolean) })) }));
      if (!got.length && ++empty > 1) throw new Error(`The AI got stuck after chapter ${done.length}. Your book is unchanged. Press the button again to carry on from there.`);
      // Scenes the AI gave to somebody who doesn't tell the story are told again by somebody who does.
      await holdTellers(p, got.flatMap(c => c.scenes), { context: `${planFacts(p, fixed)}THE CHAPTERS AROUND THEM:\n${[...done.slice(-4), ...got].map(c => `${c.title}: ${c.scenes.map(x => x.summary).join(' ')}`).join('\n')}` });
      done.push(...got);
    }
  }
  const kinds = toPlan(p);
  if (kinds.length && !plan.ends) {
    onStep(-1, chapters, `the ${kinds.join(' and the ')}`);
    // The plan is still good without them: their cards then stay as they are.
    const got = await ask(endsPrompt(p, plan, kinds, fixed), 3000, 'ends', `the ${kinds.join(' and ')}`).then(r => r.value.ends || {}, () => null);
    const ends = {};
    for (const k of kinds) {
      const scenes = [].concat(got?.[k]?.scenes || []).filter(x => x?.summary).slice(0, 2);
      if (scenes.length) ends[k] = { title: String(got[k].title || '').replace(/^\s*(prologue|epilogue)\s*[:.\-–]?\s*/i, '').trim(), scenes };
    }
    await holdTellers(p, Object.values(ends).flatMap(x => x.scenes), { context: planFacts(p, fixed) });
    if (got) plan.ends = ends;
    else plan.endsFailed = kinds;
  }
  return plan;
}

function gapPrompt(p, direction) {
  const scenes = allScenes(p);
  const outline = scenes.map((x, i) => `[S${i + 1}] ${x.chapter.title} / ${x.scene.title}${x.scene.major ? ' (MAJOR)' : ''} · POV ${tellerOf(p, x.scene)?.name || 'none'} · threads: ${(x.scene.threads || []).map(id => p.threads.find(t => t.id === id)?.name).filter(Boolean).join(', ') || 'none'}\n    ${sceneLine(x.scene) || '(no summary)'}`).join('\n');
  const threads = liveThreads(p).map(t => `- ${t.name} [${t.kind}]: ${t.arc || ''}`).join('\n');
  return {
    system: bookSystem(p, PLAN_ROLE),
    messages: [{ role: 'user', content: `WHAT THE BOOK IS ABOUT:\n"""\n${p.premise || '(not written yet)'}\n"""\n${(p.keyMoments || '').trim() ? `\nMOMENTS THE AUTHOR ALREADY KNOWS HAPPEN:\n"""\n${p.keyMoments.trim()}\n"""\n` : ''}${p.layers?.concept?.trim() ? `\nHOW THE RELATIONSHIPS FIT TOGETHER (the author's words):\n"""\n${p.layers.concept.trim()}\n"""\n` : ''}\n${codexForPlanning(p)}\n\nTHREADS:\n${threads || '(none)'}\n\n${timelineForPlanning(p) ? timelineForPlanning(p, { where: true }) + '\n\n' : ''}${setupsForPlanning(p) ? setupsForPlanning(p) + '\n\n' : ''}${secretsForPlanning(p) ? secretsForPlanning(p) + '\n\n' : ''}${laddersForPlanning(p) ? laddersForPlanning(p) + '\n\n' : ''}${layersForPlanning(p) ? layersForPlanning(p) + '\n\nKeep every relationship layer alive, including the ones between the love interests. Where a chapter has plot but no connection or tension in any layer, that is a gap too: fill it with a scene that braids both.\n\n' : ''}${hasArcs(p) ? arcsForPlanning(p) + '\n\nA plot point above that no scene shows yet is a gap: propose a scene for it, in its order.\n\n' : ''}${lovers(p).length ? 'WHERE EACH RELATIONSHIP ENDS UP: ' + lovers(p).map(e => `${e.name}: ${stageAt(p, e.id, chaptersOf(p).at(-1)?.id) || 'not set'}`).join('; ') + '\n\n' : ''}${layoutForPlanning(p) ? layoutForPlanning(p) + '\n\n' : ''}${calendarForPlanning(p) ? calendarForPlanning(p) + '\n\n' : ''}${p.layers?.chat?.length ? `THE AUTHOR TALKED THE RELATIONSHIPS THROUGH WITH AN AI (what AUTHOR says or agrees to counts):\n${talkText(p)}\n\n` : ''}${authorTalk(p) ? authorTalk(p) + '\n\n' : ''}${chapterWishes(p) ? chapterWishes(p) + '\n\n' : ''}THE PLAN SO FAR, IN ORDER:\n${outline}\n\n${direction ? `THE AUTHOR WANTS THIS TO HAPPEN (work it in and follow its consequences):\n${direction}\n\n` : ''}${wishesForPlanning(p)}Find the gaps: setups marked NO PAYOFF YET first, then places where the story jumps, where a big moment has no fallout yet (e.g. a one-night stand that should make someone jealous a few days later), where a thread disappears for too long, or where a relationship moves too fast. Propose 4 to 10 new scenes to fill them. Keep every thread alive and let them collide: what one love interest does should ripple to the others.\n\nEach proposal says which scene it goes after (a tag like "S3"), a short title, a 2 to 3 sentence summary, the POV character's name, the thread names it moves, and one line on why it is needed.\n\nReturn JSON exactly like: {"proposals":[{"after":"S3","title":"...","summary":"...","pov":"name","threads":["thread name"],"why":"..."}]}` }],
  };
}

// ---------- actions ----------
export async function buildPlan(p, rerender) {
  ensureStory(p);
  if (!p.premise.trim() && !p.layers?.concept?.trim() && !hasArcs(p)) { toast('Write a few lines about what your book is about first.'); return; }
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  const s = S();
  if (s.busy) return;
  const chapters = chapterTarget(p);
  const planned = allScenes(p).filter(x => !isWritten(x.scene) && !isEmptyScene(x.scene)).length;
  const kept = fixedSteps(p, chapters).length;
  if (planned && !confirm(`Plan the book again, with about ${chapters} chapters?\n\nThe ${planned} planned scenes with no writing in them are replaced. Scenes you have written stay. A copy of the plan you have now is kept under Drafts.${kept ? `\n\nThe new plan keeps the ${kept} step${kept === 1 ? '' : 's'} you set in Relationships, Layers and single chapters.` : ''}${chaptersOf(p).some(c => c.bookStart) ? '\n\nYour "new book starts here" markers on replaced chapters go too, so add them again afterwards.' : ''}`)) return;
  s.busy = 'build'; s.step = ''; rerender();
  try {
    // Read the brain dump into a timeline first, so the plan follows the author's order.
    if (!(p.timeline || []).length) { s.busy = 'timeline'; rerender(); await extractTimeline(p, null, { quiet: true }); s.busy = 'build'; rerender(); }
    const tl = rankedTimeline(p);
    const notesThen = printsOf(p);
    const plan = await planBook(p, chapters, fixedSteps(p, chapters), (n, total, what) => { s.step = what || (n < 0 ? 'how they fall in love' : `chapter ${n + 1} of ${total}`); rerender(); });
    if (planned) keepCopy(p);
    // Threads: keep the author's, add new ones.
    for (const t of plan.threads) {
      if (p.threads.some(x => x.name.toLowerCase() === t.name.toLowerCase())) continue;
      const who = [].concat(t.who || []).map(n => findChar(p, String(n), true)).filter(Boolean);
      p.threads.push({ id: uid(), name: t.name, kind: t.kind || 'romance', arc: t.arc || '', who: who.map(e => e.id), color: COLORS[p.threads.length % COLORS.length] });
      // A romance thread is a couple: give it a lane in the Relationships tab, with or without the lead.
      if ((t.kind || 'romance') === 'romance' && who.length === 2) {
        const lead = p.codex.find(e => e.id === p.lead) || p.codex.find(e => e.role === 'pov') || who[0];
        p.lead ||= lead.id;
        if (who[0] !== who[1]) addCouple(p, who[0].id, who[1].id, { arc: t.arc });
      }
    }
    const fixed = fixedSteps(p, chapters); // read again: the author may have changed one while the AI was planning
    // The prologue and epilogue keep their chapter, with what the author decided for it. Only its cards are new.
    const ends = endsNow(p);
    for (const k of ENDS) if (ends[k]) { ends[k].kind = k; if (!ends[k].scenes.some(isWritten)) dropAutoSteps(p, ends[k]); }
    p.acts.forEach(a => { a.chapters = a.chapters.filter(c => !Object.values(ends).includes(c)); });
    // Keep every scene with writing in it; planned and empty ones make way for the new plan.
    p.acts.forEach(a => a.chapters.forEach(c => { c.scenes = c.scenes.filter(isWritten); }));
    p.acts.forEach(a => { a.chapters = a.chapters.filter(c => c.scenes.length); });
    p.acts = p.acts.filter(a => a.chapters.length);
    p.timeline = (p.timeline || []).filter(e => !e.loveAuto);
    p.timeline.forEach(e => { delete e.love; });
    let act = null;
    let made = 0;
    const steps = [];
    for (const c of plan.done) {
      if (!act || act.title !== c.act) { act = newAct(c.act); act.chapters = []; p.acts.push(act); }
      const ch = newChapter(c.title); ch.scenes = [];
      for (const sc of c.scenes) {
        const scene = newScene(String(sc.title || 'Scene'));
        scene.summary = String(sc.summary || '');
        scene.pov = povIdFor(p, sc.pov, `${scene.title}\n${scene.summary}`) || findChar(p, String(sc.pov || ''), true)?.id || '';
        scene.threads = threadIds(p, [].concat(sc.threads || []));
        scene.major = sc.major !== false;
        [].concat(sc.covers || []).forEach(n => { const ev = tl[Number(n) - 1]; if (ev && !ev.backstory) ev.chapterId = ch.id; });
        sc.love.forEach(x => steps.push({ ...x, chapterId: ch.id }));
        ch.scenes.push(scene); made++;
      }
      act.chapters.push(ch);
    }
    for (const k of ENDS) {
      const ch = ends[k], x = plan.ends?.[k];
      if (!ch) continue;
      if (x && !ch.scenes.some(isWritten)) {
        if (x.title && /^\s*(prologue|epilogue)\s*$/i.test(ch.title)) ch.title = `${ch.title.trim()}: ${x.title}`;
        ch.scenes = x.scenes.map(sc => {
          const scene = newScene(String(sc.title || 'Scene'));
          scene.summary = String(sc.summary); scene.threads = threadIds(p, [].concat(sc.threads || [])); scene.major = true;
          scene.pov = povIdFor(p, sc.pov, `${scene.title}\n${scene.summary}`);
          made++;
          return scene;
        });
      }
      if (k === 'prologue') p.acts[0].chapters.unshift(ch); else p.acts.at(-1).chapters.push(ch);
    }
    dropOldChapterLinks(p);
    // The author's own steps go in first, so the AI's only fill what is left.
    const fresh = regulars(chaptersOf(p)).slice(-plan.done.length);
    p.planStart = fresh[0]?.id || '';
    for (const f of fixed) {
      if (f.aim) { fresh.slice(f.n - 1, f.to).forEach(c => { c.aim = { ...f.aim }; }); continue; }
      const ch = fresh[f.n - 1];
      if (!ch) continue;
      if (f.wish) { ch.wish = ch.wish ? { text: [ch.wish.text, f.wish.text].filter(x => x.trim()).join('\n'), points: [...ch.wish.points, ...f.wish.points] } : structuredClone(f.wish); continue; }
      if (f.stage) (ch.rel ||= {})[f.key] = f.stage;
      // Two chapters can become one when the book gets shorter.
      if (f.note) (ch.layer ||= {})[f.key] = [ch.layer?.[f.key], f.note].filter(Boolean).join(' Then: ');
      (ch.relAuto ||= {})[f.key] = {};
      if (f.stage) steps.push({ who: f.who, stage: f.stage, how: f.note, item: 0, chapterId: ch.id, fixed: true });
    }
    const loved = applyLove(p, steps.filter(x => x.fixed || !isFixed(p, x, fixed)), tl);
    syncKnows(p);
    chaptersOf(p).forEach(cardsMatch); // the new cards were made from what the author decided
    p.planBuilt = true;
    planMade(p, notesThen);
    s.partial = null;
    touch(p);
    toast(`Your plan is ready: ${plan.done.length} chapters, ${made} scenes, ${p.threads.length} threads${loved ? ` and ${loved} falling-in-love moments` : ''}. Read it over, then press Write my book. Fill the gaps can add scenes in between first.${plan.endsFailed ? ` The AI could not plan the ${plan.endsFailed.join(' and ')} this time: click ${plan.endsFailed.length > 1 ? 'them' : 'it'} to talk it through.` : ''}`);
  } catch (e) { toast(e.message, 'error'); }
  s.busy = null; s.step = ''; rerender();
}

export async function fillGaps(p, rerender) {
  ensureStory(p);
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  const s = S();
  s.direction = $('#gap-dir')?.value.trim() || '';
  s.busy = 'gaps'; s.proposals = null; rerender();
  try {
    const { value } = await completeJson({ settings: state.settings, task: 'chat', action: 'gaps', maxTokens: 5000, ...gapPrompt(p, s.direction) }, 'proposals', 'ideas for the gaps');
    const scenes = allScenes(p);
    s.proposals = (Array.isArray(value.proposals) ? value.proposals : []).filter(x => x.title && x.summary).map(x => {
      const idx = Number(String(x.after || '').replace(/\D/g, '')) - 1;
      const at = scenes[Math.max(0, Math.min(scenes.length - 1, isNaN(idx) ? scenes.length - 1 : idx))];
      return { ...x, afterId: at?.scene.id, afterTitle: at ? `${at.chapter.title} / ${at.scene.title}` : '', on: true };
    });
    await holdTellers(p, s.proposals);
    if (!s.proposals.length) toast('The AI found no gaps this time. Try adding a direction.');
  } catch (e) { toast(e.message, 'error'); }
  s.busy = null; rerender();
}

export function applyGaps(p, rerender) {
  const s = S();
  let n = 0;
  // Insert from last to first so earlier positions stay valid.
  for (const g of [...(s.proposals || [])].filter(x => x.on).reverse()) {
    const loc = allScenes(p).find(x => x.scene.id === g.afterId);
    const scene = newScene(g.title);
    scene.summary = g.summary;
    scene.pov = povIdFor(p, g.pov, `${g.title}\n${g.summary}`, loc?.scene.pov);
    scene.threads = threadIds(p, g.threads);
    scene.gap = true;
    if (loc) loc.chapter.scenes.splice(loc.chapter.scenes.indexOf(loc.scene) + 1, 0, scene);
    else (regulars(chaptersOf(p)).at(-1) || chaptersOf(p).at(-1)).scenes.push(scene);
    n++;
  }
  s.proposals = null;
  touch(p);
  toast(`${n} scene${n === 1 ? '' : 's'} added to your plan.`);
  rerender();
}

// ---------- views ----------
export function storyMap(p) {
  ensureStory(p);
  const s = S();
  const built = hasPlan(p);
  return `
    <section class="velvet card storymap" ${fold('story-map')}>
      <div class="row-between"><h2 class="display sm">Story map</h2>${p.planBuilt ? '<span class="muted small">✎ Edit anything below; it saves as you type</span>' : ''}</div>
      <div class="sm-grid">
        <div>
          <label class="lbl"><span>What's your book about? ${star('story')}</span></label>
          <textarea class="field" rows="6" data-book="premise" placeholder="Write it however it comes out. Who she is, who the guys are, what goes wrong, how it ends.">${esc(p.premise)}</textarea>
        </div>
        <div>
          <label class="lbl">Everything else in your head <span class="muted">(order, secrets, who finds out what)</span></label>
          <textarea class="field" rows="6" data-book="keyMoments" placeholder="Brain dump, any order. e.g.&#10;Knox and Tate grew up together (taboo).&#10;Tate is Ryan's ex, Knox doesn't know.&#10;Caleb finds out Knox slept with Tate before the cabin trip.">${esc(p.keyMoments)}</textarea>
        </div>
      </div>
      <div class="row-actions">
        <label class="small">Pages <input class="field xs" type="number" min="20" step="10" data-story-len="pages" value="${pagesOf(p)}"></label>
        <label class="small">Chapters <input class="field xs" type="number" min="3" max="200" data-story-len="chapters" value="${chapterTarget(p)}"></label>
        <span class="muted small">Set how long the book will be, and the plan is made to fit. Chapters are worked out from the pages; change them if you like yours longer or shorter.</span>
      </div>
      <div class="row-actions">
        <button class="btn btn-gold sm" data-story="build" ${s.busy ? 'disabled' : ''}>${s.busy === 'timeline' ? 'Reading your brain dump…' : s.busy === 'build' ? `Planning your book…${s.step ? ` ${s.step}` : ''}` : built ? 'Build the plan again' : 'Build my plan'}</button>
        <span class="muted small">${built ? 'Building again keeps every scene with writing in it and the steps you set yourself, plans the rest anew, and saves a copy of this plan under Drafts.' : 'The AI lays out the whole book in acts and chapters, and makes a thread for every relationship.'}</span>
      </div>
      ${builtFrom(p, chapterTarget(p))}
    </section>
    ${loveView(p)}
    ${threadsView(p)}
    ${gapsView(p)}`;
}

function threadsView(p) {
  if (!p.threads.length) return '';
  const scenes = allScenes(p);
  const last = {};
  scenes.forEach((x, i) => (x.scene.threads || []).forEach(id => { last[id] = i; }));
  return `
    <section class="velvet card threads" ${fold('threads', { open: false })}>
      <div class="row-between"><h2 class="display sm">Threads</h2><span class="muted small">Each row is a relationship or plot line. Each column is a scene, in order.</span></div>
      <div class="tgrid-wrap"><table class="tgrid">
        <thead><tr><th></th>${scenes.map((x, i) => `<th title="${esc(x.chapter.title + ' / ' + x.scene.title)}">${i + 1}</th>`).join('')}</tr></thead>
        <tbody>${p.threads.map(t => {
          const gaps = []; let run = 0, prevSeen = false;
          scenes.forEach(x => { if ((x.scene.threads || []).includes(t.id)) { if (prevSeen && run >= 5) gaps.push(run); run = 0; prevSeen = true; } else run++; });
          return `<tr>
            <th><span class="tdot" style="background:${t.color}"></span><input class="tname" data-thread-name="${t.id}" value="${esc(t.name)}" title="${esc(t.arc || '')}"><button class="x" data-story="del-thread" data-id="${t.id}" title="Remove thread">✕</button>${gaps.length ? `<span class="tgap" title="This thread disappears for ${Math.max(...gaps)} scenes in a row">gap</span>` : ''}</th>
            ${scenes.map(x => `<td data-story="cell" data-t="${t.id}" data-s="${x.scene.id}" class="${(x.scene.threads || []).includes(t.id) ? 'on' : ''}" style="--c:${t.color}"></td>`).join('')}
          </tr>`;
        }).join('')}</tbody>
      </table></div>
      <div class="row-actions"><input class="field sm" id="thread-new" placeholder="New thread, e.g. Rosa & Kai"><button class="btn btn-outline sm" data-story="add-thread">+ Thread</button><span class="muted small">Click a square to add or remove a thread from a scene.</span></div>
    </section>`;
}

function gapsView(p) {
  const s = S();
  if (!allScenes(p).some(x => x.scene.summary.trim())) return '';
  const props = s.proposals;
  return `
    <section class="velvet card gaps" ${fold('gaps', { open: false })}>
      <h2 class="display sm">Fill the gaps</h2>
      <p class="muted small">The AI reads your whole plan and suggests the scenes in between: fallout, jealousy, make-ups, the slow build. You pick which ones to keep.</p>
      <div class="ai-row"><input class="field" id="gap-dir" value="${esc(s.direction || '')}" placeholder="Optional: something that should happen, e.g. the one-night stand with Jax makes Rook jealous a few days later"><button class="btn btn-gold sm" data-story="gaps" ${s.busy ? 'disabled' : ''}>${s.busy === 'gaps' ? 'Reading your plan…' : 'Fill the gaps'}</button></div>
      ${props?.length ? `
        <div class="gap-list">${props.map((g, i) => `
          <div class="gap-item ${g.on ? '' : 'off'}">
            <label class="check small"><input type="checkbox" data-story="gap-toggle" data-i="${i}" ${g.on ? 'checked' : ''}> <b>${esc(g.title)}</b> <span class="muted">· after ${esc(g.afterTitle)}${g.pov ? ' · POV ' + esc(g.pov) : ''}</span></label>
            <p class="small">${esc(g.summary)}</p>
            ${g.why ? `<p class="small muted">Why: ${esc(g.why)}</p>` : ''}
          </div>`).join('')}</div>
        <button class="btn btn-gold sm" data-story="gaps-apply">Add ${props.filter(x => x.on).length} scenes to my plan</button>` : ''}
    </section>`;
}

export function threadChips(p, s) {
  ensureStory(p);
  if (!p.threads.length) return '';
  return `<div class="tchips">${(s.threads || []).map(id => p.threads.find(t => t.id === id)).filter(Boolean).map(t => `<span class="tchip" style="--c:${t.color}">${esc(t.name)}</span>`).join('')}${s.gap ? '<span class="tchip new">gap filler</span>' : ''}</div>`;
}

// Returns true when it handled the click.
export function handleStoryClick(e, p, rerender) {
  if (handleLoveClick(e, p, rerender)) return true;
  const lb = e.target.closest('[data-love]');
  if (lb?.dataset.love === 'connect') { connectLove(p, rerender); return true; }
  if (lb?.dataset.love === 'fill') { openFold('gaps'); const d = $('#gap-dir'); if (d) d.value = missingLoveAsk(p); fillGaps(p, rerender).then(() => document.querySelector('.gaps')?.scrollIntoView({ behavior: 'smooth' })); return true; }
  const b = e.target.closest('[data-story]');
  if (!b) return false;
  const op = b.dataset.story;
  const s = S();
  if (op === 'build') buildPlan(p, rerender);
  else if (op === 'gaps') fillGaps(p, rerender);
  else if (op === 'gaps-apply') applyGaps(p, rerender);
  else if (op === 'gap-toggle') { s.direction = $('#gap-dir')?.value || s.direction; const g = s.proposals[Number(b.dataset.i)]; g.on = !g.on; rerender(); }
  else if (op === 'cell') {
    const sc = allScenes(p).find(x => x.scene.id === b.dataset.s).scene;
    sc.threads ||= [];
    sc.threads = sc.threads.includes(b.dataset.t) ? sc.threads.filter(x => x !== b.dataset.t) : [...sc.threads, b.dataset.t];
    touch(p); rerender();
  } else if (op === 'add-thread') {
    const v = $('#thread-new').value.trim();
    if (!v) { toast('Type a name for the thread.'); return true; }
    p.threads.push({ id: uid(), name: v, kind: 'romance', arc: '', who: [], color: COLORS[p.threads.length % COLORS.length] });
    touch(p); rerender();
  } else if (op === 'del-thread') {
    p.threads = p.threads.filter(t => t.id !== b.dataset.id);
    allScenes(p).forEach(x => { x.scene.threads = (x.scene.threads || []).filter(id => id !== b.dataset.id); });
    touch(p); rerender();
  }
  return true;
}

function syncChapterMenu(p) { const m = $('[data-plan="chapters"]'); if (m) m.innerHTML = chapterOptions(chapterTarget(p)); const g = $('#goal-ch'); if (g) g.textContent = chapterTarget(p); }

// The length was changed somewhere else on the page (Book layout): show it here too.
export function syncLengthFields(p) {
  const a = $('[data-story-len="pages"]'), b = $('[data-story-len="chapters"]');
  if (a) a.value = pagesOf(p);
  if (b) b.value = chapterTarget(p);
  syncChapterMenu(p);
}

export function handleStoryInput(e, p) {
  const t = e.target;
  if (handleLoveInput(e)) return true;
  if (t.dataset.storyLen === 'pages') {
    p.goals.total = Math.max(0, Number(t.value) || 0) * WORDS_PER_PAGE;
    p.chapterGoal = 0; p.pagesAuto = false; // follow the pages again
    const c = $('[data-story-len="chapters"]'); if (c) c.value = chapterTarget(p);
    syncChapterMenu(p);
    touch(p); return true;
  }
  if (t.dataset.storyLen === 'chapters') { setChapters(p, t.value); const g = $('[data-story-len="pages"]'); if (g) g.value = pagesOf(p); syncChapterMenu(p); touch(p); return true; }
  if (t.dataset.threadName) { const th = p.threads.find(x => x.id === t.dataset.threadName); if (th) { th.name = t.value; touch(p); } return true; }
  return false;
}
