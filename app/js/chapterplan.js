// Click a chapter on the Plan to open it, with its scene cards in view. The author writes what should happen and
// talks it through with the AI, which finds plot holes and offers options to pick from. Then the AI shows how the
// cards would change: this chapter's first, then anything elsewhere that no longer fits. Nothing changes until the
// author says so, and every card can still be edited by hand. What they decide stays on the chapter
// (chapterwish.js), so every other AI follows it. The talk is kept too: chapter.talk = [{ role, content, options }].
import { state, $, esc, paras, touch, toast } from './app.js';
import { uid, chapterName as placeName, chapterTag, chapterTags, findChapter, htmlToText, sayTags, tagReader } from './store.js';
import { completeJson, pickModel } from './ai.js';
import { bookSystem, wholeBook } from './prompts.js';
import { STAGES, chaptersOf, sceneLine } from './relations.js';
import { layerRows } from './couples.js';
import { moveMoment, placeOf, rankedTimeline, syncKnows } from './timeline.js';
import { keepCopy } from './drafts.js';
import { cardsBehind, cardsMatch, hasWish, wishText } from './chapterwish.js';
import { applyChanges, cardsNow, cleanChanges, isWritten } from './cardchanges.js';
import { openFold } from './fold.js';
import { deleteChapter, kindFromName, kindOf, setKind } from './ends.js';
import { chooseTeller, personNamed, tellerOf } from './pov.js';
import { holdTellers } from './povview.js';

// Previews, notes left after a change and half-typed lines are kept per chapter while the app is open.
export const C = () => (state.ui.chp ||= { open: '', busy: null, previews: {}, after: {}, typing: {} });
const QUICK = ['Find the plot holes', 'Give me 3 different ways this chapter could go', 'Suggest plot points', 'What scene is missing?', 'Ask me questions'];
const ROLE = 'You are a story architect and brainstorming partner helping a novelist rework one chapter of their plan. You follow the author\'s idea and never replace it. Reply with JSON only.';
export const list = v => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
export const num = t => Number(String(t || '').replace(/\D/g, '')) - 1;
const threadIds = (p, names) => list(names).map(n => (p.threads || []).find(t => t.name.toLowerCase() === String(n).toLowerCase())?.id).filter(Boolean);
export const PREFIX = /^\s*(?:chapter\s+\d+|prologue|epilogue)\s*[:.\-–]?\s*/i;
const wishOf = ch => (ch.wish ||= { text: '', points: [] });

// ---------- what the AI sees ----------
// Moments the planner added itself are not in the numbered timeline, but a scene reads them, so they can change too.
// Ones whose chapter is gone are left over from an earlier plan.
const autoMoments = p => { const chs = chaptersOf(p); return rankedTimeline(p, { all: true }).filter(e => e.loveAuto && placeOf(p, e, chs)); };
export const momentsNow = p => [...rankedTimeline(p), ...autoMoments(p)].map(e => ({ id: e.id, before: e.text, chapterId: e.chapterId, back: !!e.backstory }));
export const notesHere = (p, ch, { stages = false } = {}) => layerRows(p).filter(r => ch.layer?.[r.key] || (stages && ch.rel?.[r.key])).map(r => ({ key: r.key, chapterId: ch.id, label: r.label, stage: ch.rel?.[r.key] || '', before: ch.layer?.[r.key] || '' }));
export const autoMomentsText = p => {
  const auto = autoMoments(p), from = rankedTimeline(p).length, chs = chaptersOf(p), tags = chapterTags(chs);
  return auto.length ? `MORE TIMELINE MOMENTS (numbered on from the timeline above):\n${auto.map((e, i) => `${from + i + 1}. ${e.text} (${tags[chs.findIndex(c => c.id === e.chapterId)] || 'no chapter yet'})`).join('\n')}\n\n` : '';
};

const threadNames = (p, s) => { const names = (p.threads || []).filter(t => s.threads?.includes(t.id)).map(t => t.name); return names.length ? ` (threads: ${names.join(', ')})` : ''; };
// What the open chapter really says, not only its cards. A long chapter keeps the start and end of every scene.
function writtenText(ch, max = 24000) {
  const done = ch.scenes.filter(isWritten), room = Math.floor(max / Math.max(1, done.length));
  return done.map(s => {
    const text = htmlToText(s.html).trim();
    return `[${s.title}]\n${text.length > room ? `${text.slice(0, room / 2)}\n(…)\n${text.slice(-room / 2)}` : text}`;
  }).join('\n\n');
}

/** The whole book, and every card with its tag. Loose talk stays out: it holds ideas that were dropped. work: the chapter, or chapters, to mark as the ones to work on. */
export function pictureFor(p, work) {
  const chs = chaptersOf(p), tags = chapterTags(chs), on = [work].flat();
  let k = 0;
  const cards = chs.map((c, i) => `[${tags[i]}]${on.includes(c) ? ` (${on.length > 1 ? 'ONE OF THE CHAPTERS' : 'THE CHAPTER'} TO WORK ON)` : ''} ${c.title}${cardsBehind(c) ? ' (the author decided newer things for this chapter, see above; its cards may still show the older version)' : ''}\n${c.scenes.map(s => `    [S${++k}]${isWritten(s) ? ' (ALREADY WRITTEN)' : ''} ${s.title}${tellerOf(p, s) ? ` (POV ${tellerOf(p, s).name})` : ''}${threadNames(p, s)}: ${sceneLine(s) || '(no summary)'}`).join('\n')}`).join('\n');
  return { n: on[0] ? chapterTag(chs, on[0]) : '', text: `${wholeBook(p, { plan: false, talk: false })}\n\nTHE PLAN, CARD BY CARD (this is the only plan there is; there are no other versions of it):\n${cards}` };
}

// What was said about this chapter, options and all, so "I like number 2" makes sense.
const said = m => [m.content, ...(m.options || []).map((o, i) => `${i + 1}. ${[o.title, o.text].filter(Boolean).join(': ')}${o.used ? ' (the author picked this)' : ''}`)].join('\n');

// A new search for plot holes starts fresh. Older answers would only repeat holes that are fixed by now.
const talkNow = ch => ch.talk.slice(Math.max(0, ch.talk.length - 20, ch.talk.findLastIndex(m => m.role === 'user' && m.content === QUICK[0])));

function talkPrompt(p, ch) {
  const { n, text } = pictureFor(p, ch), written = writtenText(ch);
  return {
    system: `${bookSystem(p, ROLE)}\n\n${text}\n\n${autoMomentsText(p)}${written ? `WHAT IS WRITTEN IN ${n} SO FAR (where it differs from the card, this is what really happens):\n"""\n${written}\n"""\n\n` : ''}THE AUTHOR HAS OPENED ${n}, ${ch.title}.\n${hasWish(ch) ? `What they decided for it so far (this wins over the cards, the timeline and older notes):\n"""\n${wishText(ch.wish)}\n"""` : 'They have not decided anything new for it yet.'}

Talk this one chapter through with them.
- Answer what they ask, in plain, friendly words, under 120 words. Use the characters' names. No headings.
- Whenever ideas help, give 3 to 5 "options" they can pick from. Options are really different from each other, unless they ask for plot points or scenes in a row. Each has a short "title" and a "text" of one to three plain sentences: who does what, and what it changes. It must make sense on its own, because the author adds it to the chapter as it stands. Do not repeat the options in the reply.
- The plan above is the plan as it is now. Earlier messages in this talk may be about an older version: never bring back something from them that the plan and the author's decisions no longer say.
- Asked for plot holes, check this chapter against the cards before and after it, the timeline, the relationships and their layers, the storylines, the setups and payoffs, the Codex and who knows what. Say which chapter a hole comes from, and never report one that the notes above already answer. Look for: something with no cause, something set up and never used, somebody who knows or is somewhere they cannot, a big moment with no fallout, a step skipped between two people. Name each real hole in the reply, the worst first, and make the options ways to fix them, saying in the title which hole each one fixes. If there are none, say so.
- A plot hole is a problem a reader of the finished book would notice. These are never plot holes, so do not report or mention them: a card that is older than what the author decided, a relationship note or moment that sits in another chapter than its scene, two notes that word the same thing differently, chapter numbers, tags or names, and anything about drafts or older plans. The order of what counts: what the author decided for the chapter, then the cards, then the timeline and the notes. Read the story from what counts most, and look for holes in that.
- Write "Chapter 3" or "the prologue", never a tag like C3 or S12, in the reply and in the options.
- Never suggest what the author said they do not want. If they are vague, work out what they mean, and ask at most two questions.
- If they want a chapter told by somebody who does not tell the story, say they can click that person under "Who tells the story?" at the top of the Plan.
- You cannot change the cards yourself. When they have decided, tell them to press "Change the cards to match".

Return JSON exactly like: {"reply":"...","options":[{"title":"...","text":"..."}]}. "options" may be empty.`,
    messages: talkNow(ch).map(m => ({ role: m.role, content: m.role === 'user' ? m.content : JSON.stringify({ reply: m.content, options: (m.options || []).map((o, i) => ({ number: i + 1, title: o.title, text: o.text, ...(o.used ? { picked: true } : {}) })) }) })),
  };
}

function changePrompt(p, ch) {
  const { n, text } = pictureFor(p, ch);
  const notes = notesHere(p, ch);
  return {
    system: bookSystem(p, ROLE),
    messages: [{ role: 'user', content: `${text}\n\n${autoMomentsText(p)}${notes.length ? `RELATIONSHIP NOTES ON ${n}:\n${notes.map((x, i) => `[R${i + 1}] ${x.label}${x.stage ? ` (${x.stage})` : ''}: ${x.before}`).join('\n')}\n\n` : ''}THE AUTHOR IS CHANGING ${n}, ${ch.title}. What they want in it:\n"""\n${wishText(ch.wish) || '(only what they said in the talk below)'}\n"""\n${ch.talk?.length ? `They talked it through with an AI (what AUTHOR says or agrees to counts; what AI says and the author did not pick is only a suggestion):\n${ch.talk.slice(-16).map(m => `${m.role === 'user' ? 'AUTHOR' : 'AI'}: ${said(m)}`).join('\n').slice(-12000)}\n` : ''}Their wish may be loose; work out what they mean. It wins over the cards, the timeline and every older note. What they do not want in it must be gone from it completely.

1. "chapterTitle": a new name for the chapter if the old one no longer fits, without the word Chapter or its number. Otherwise "".
2. "changes": the changes that make the cards tell this version.
- First ${n}: its cards together must show everything the author wants, in order, and nothing that contradicts it. Usually 1 to 3 cards. Keep what still holds.
- Then every other chapter, before and after: change a card only if it no longer makes sense (it sets up, continues or mentions something that does not happen any more, or somebody is in the wrong place or knows the wrong thing). Make the smallest change that repairs it. Leave every other card alone.
Each change is one of:
- "edit": an existing scene tag, with its complete new title, summary (2 to 3 sentences), POV name and thread names.
- "add": a new scene after the given scene tag, or after a chapter tag like "${n}" to put it first in that chapter. Same details.
- "remove": only when a card has no purpose left.
Give each a short "why". For scenes marked ALREADY WRITTEN, say what should change with "edit"; the author will do it.
3. "moments": timeline moments, by number, that are no longer true or now happen in another chapter. "text" is the moment as it should read, or "" if it does not happen at all. "chapter" is the tag of the chapter it happens in now, or "" if that stays the same.
4. "notes": relationship notes from the R list that are no longer true, with the corrected note, or "" if nothing is left of it. If what a note says happens in another chapter now, keep its text and give that chapter's tag as "chapter"; otherwise "chapter" is "".
Never write a tag like C3 in a text: say "Chapter 3" or "the prologue".
5. "leftovers": at most 5 places where the author's own words elsewhere still say the old thing: "where" is one of "Story map", "Layers", "Relationships", "Codex", "Calendar", and "what" is one plain sentence. The author changes those. Leave it empty if there are none.
6. "decided": what the AUTHOR decided in the talk that is not yet in what they want, in one to three plain sentences in their own words. "" if there was no talk or nothing is missing.

Return JSON exactly like: {"chapterTitle":"","changes":[{"type":"edit","scene":"S3","title":"...","summary":"...","pov":"name","threads":["thread name"],"why":"..."},{"type":"add","scene":"S7","title":"...","summary":"...","pov":"name","threads":[],"why":"..."},{"type":"remove","scene":"S9","why":"..."}],"moments":[{"n":12,"text":"...","chapter":""}],"notes":[{"note":"R1","text":"...","chapter":""}],"leftovers":[{"where":"Layers","what":"..."}],"decided":""}` }],
  };
}

// ---------- asking ----------
// Only the panel is redrawn while the AI thinks, so typing in a card is never interrupted.
export function redraw(p) {
  const el = $('#chapter-panel');
  if (!el || el.dataset.book !== p.id) return;
  const ch = findChapter(p, el.dataset.id)?.chapter;
  if (!ch) return;
  const at = el.contains(document.activeElement) ? document.activeElement : null;
  const id = at?.id, pos = at?.selectionStart;
  el.outerHTML = panel(p, ch);
  const again = id && document.getElementById(id);
  if (again) { again.focus({ preventScroll: true }); try { again.setSelectionRange(pos, pos); } catch { /* not a text box */ } }
}

async function ask(p, ch, what, run) {
  const s = C();
  if (s.busy) return;
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  s.busy = { id: ch.id, what }; redraw(p);
  try { await run(s); } catch (e) { toast(e.message, 'error'); }
  s.busy = null; redraw(p);
}

const talk = (p, ch, text) => {
  text = text.trim();
  if (!text) return;
  return ask(p, ch, 'talk', async s => {
    ch.talk ||= [];
    const mine = { role: 'user', content: text };
    ch.talk.push(mine);
    delete s.typing[ch.id];
    touch(p); redraw(p); showLast();
    const chs = chaptersOf(p), say = t => sayTags(chs, t || '').trim();
    try {
      const { value } = await completeJson({ settings: state.settings, task: 'chat', action: 'chapter-talk', maxTokens: 4000, ...talkPrompt(p, ch) }, 'reply', 'an answer');
      const options = list(value.options).map(x => (typeof x === 'string' ? { text: x } : x)).filter(x => x?.text).map(x => ({ title: say(x.title), text: say(x.text) }));
      ch.talk.push({ role: 'assistant', content: say(value.reply), options });
      touch(p);
    } catch (e) {
      ch.talk = ch.talk.filter(m => m !== mine);
      s.typing[ch.id] ||= text; // back in the box, to send again
      touch(p); throw e;
    }
  }).then(showLast);
};
// Show the newest message from its first line.
function showLast() {
  const box = $('#chp-msgs'), last = box?.lastElementChild;
  if (last) box.scrollTop += last.getBoundingClientRect().top - box.getBoundingClientRect().top - 4;
}

/** The AI's corrected or moved timeline moments, read back against the list it was shown (momentsNow). No "text" leaves the words alone. */
export function readMoments(p, raw, moments, chapterOf) {
  const used = new Set(), chs = chaptersOf(p);
  return list(raw).map(x => {
    const m = moments[num(x?.n)];
    if (!m || used.has(m.id)) return null;
    const text = x.text == null ? m.before : sayTags(chs, x.text).trim(), place = text && !m.back && x.chapter ? chapterOf(x.chapter) : '';
    const to = place && place !== m.chapterId ? place : '';
    return (text !== m.before || to) && used.add(m.id) ? { ...m, text, to, on: true } : null;
  }).filter(Boolean);
}
/** The same for relationship notes (notesHere). stages: the AI was asked for the stage too. */
export function readNotes(p, raw, notes, chapterOf, { stages = false } = {}) {
  const used = new Set(), chs = chaptersOf(p);
  return list(raw).map(x => {
    const r = notes[num(x?.note)], k = r && `${r.chapterId} ${r.key}`;
    if (!r || used.has(k)) return null;
    const text = x.text == null ? r.before : sayTags(chs, x.text).trim();
    const stage = stages && STAGES.find(y => y.toLowerCase() === String(x.stage || '').trim().toLowerCase());
    const newStage = stage && stage !== r.stage ? stage : stages && x.stage === '' && r.stage ? '' : undefined;
    const place = (text || (!r.before && newStage !== '')) && x.chapter ? chapterOf(x.chapter) : '', to = place && place !== r.chapterId ? place : '';
    return (text !== r.before || newStage !== undefined || to) && used.add(k) ? { ...r, text, newStage, to, on: true } : null;
  }).filter(Boolean);
}

const workOut = (p, ch) => ask(p, ch, 'change', async s => {
  delete s.previews[ch.id]; delete s.after[ch.id]; redraw(p);
  // The book as the AI sees it: anything may be edited while it thinks.
  const scenes = cardsNow(p), chapterOf = tagReader(chaptersOf(p));
  const moments = momentsNow(p);
  const notes = notesHere(p, ch), title = ch.title;
  const wish = wishText(ch.wish);
  const { value, cut } = await completeJson({ settings: state.settings, task: 'chat', action: 'chapter-change', maxTokens: 8000, ...changePrompt(p, ch) }, 'changes', 'the changes to this chapter');
  if (cut) throw new Error('The AI stopped before it had gone through the whole plan, so nothing was changed. Press the button again.');
  const items = cleanChanges(p, value.changes, scenes, chapterOf);
  await holdTellers(p, items);
  const name = String(value.chapterTitle || '').replace(PREFIX, '').trim();
  const pv = { items, wish, leftovers: list(value.leftovers).filter(x => x?.what).slice(0, 5).map(x => ({ where: String(x.where || ''), what: String(x.what) })) };
  const newTitle = (title.match(PREFIX)?.[0].replace(/\s*[:.\-–]?\s*$/, ': ') || '') + name;
  pv.decided = sayTags(chaptersOf(p), value.decided || '').trim();
  if (name && newTitle !== title) pv.title = { before: title, after: newTitle, on: true };
  pv.moments = readMoments(p, value.moments, moments, chapterOf);
  pv.notes = readNotes(p, value.notes, notes, chapterOf);
  if (!items.length && !pv.title && !pv.moments.length && !pv.notes.length && !pv.decided) toast('The AI says the cards already tell it this way. To change more, say a little more about what you want.');
  else s.previews[ch.id] = pv;
});

// Threads and point of view of a card the author said yes to.
export const dressCard = p => (scene, c) => {
  if (c.kind === 'edit' && c.pov) { const id = personNamed(p, c.pov)?.id; if (id && id !== scene.pov) chooseTeller(p, scene, id); }
  const ids = threadIds(p, c.raw.threads);
  if (ids.length || c.kind === 'add') scene.threads = ids;
};
/** Timeline moments that were corrected, moved to another chapter (to) or taken out. Returns how many were left alone. */
export function applyMoments(p, moments) {
  let left = 0;
  for (const m of moments.filter(x => x.on)) {
    const ev = (p.timeline || []).find(e => e.id === m.id);
    if (!ev || ev.text !== m.before) { left++; continue; }
    if (m.to && ev.chapterId === m.chapterId && findChapter(p, m.to)) moveMoment(p, ev.id, m.to);
    if (m.text) { if (m.text !== m.before) { ev.text = m.text; delete ev.loveAuto; } continue; }
    p.timeline = p.timeline.filter(e => e !== ev);
    p.timeline.forEach(e => { e.after = (e.after || []).filter(id => id !== ev.id); });
    // Nobody finds this out here any more.
    const sec = (p.secrets || []).find(x => x.id === ev.secretId);
    if (sec?.knows && sec.knows[ev.learnerId] === ev.chapterId) delete sec.knows[ev.learnerId];
  }
  syncKnows(p);
  return left;
}
/** Relationship notes that were corrected, taken out or moved to another chapter (to). newStage: the right stage, '' for none,
 *  undefined to leave it. Run this before applyMoments: a moved step takes its own timeline moment along. */
export function applyNotes(p, notes) {
  let left = 0;
  const moving = [];
  for (const x of notes.filter(x => x.on)) {
    const ch = findChapter(p, x.chapterId)?.chapter;
    const note = ch?.layer?.[x.key] || '', stage = ch?.rel?.[x.key] || '';
    if (!note && !stage && !x.text && !x.newStage) continue; // it is already gone
    if (!ch || note !== x.before || stage !== x.stage) { left++; continue; }
    if (x.to) { if (findChapter(p, x.to)) moving.push({ ...x, ch }); else left++; continue; }
    if (x.text) (ch.layer ||= {})[x.key] = x.text; else delete ch.layer?.[x.key];
    if (x.newStage) (ch.rel ||= {})[x.key] = x.newStage; else if (x.newStage === '') delete ch.rel?.[x.key];
    const auto = ch.relAuto?.[x.key];
    if (auto) { auto.note = ''; if (x.newStage !== undefined) auto.stage = ''; } // the author agreed to this one, so a new plan keeps it
  }
  // All of them leave before any arrives, so a row of steps can each move one chapter up.
  for (const { ch, key } of moving) for (const part of ['layer', 'rel', 'relAuto']) delete ch[part]?.[key];
  for (const x of moving) for (const e of (p.timeline || []).filter(e => e.love?.key === x.key && e.love.stage === x.stage && e.chapterId === x.chapterId)) moveMoment(p, e.id, x.to);
  for (const x of moving) {
    const to = findChapter(p, x.to).chapter, was = to.layer?.[x.key] || '', stage = x.newStage ?? x.stage;
    if (x.text && !was.includes(x.text)) (to.layer ||= {})[x.key] = [was, x.text].filter(Boolean).join(' Then: ');
    if (stage && STAGES.indexOf(stage) > STAGES.indexOf(to.rel?.[x.key] || '')) (to.rel ||= {})[x.key] = stage;
    (to.relAuto ||= {})[x.key] = {}; // the author chose this chapter
  }
  return left;
}

function apply(p, ch, rerender) {
  const s = C(), pv = s.previews[ch.id];
  if (!pv) return;
  keepCopy(p, `changing ${ch.title}`);
  const { done, skipped } = applyChanges(p, pv.items, dressCard(p));
  let left = skipped;
  if (pv.title?.on) { if (ch.title === pv.title.before) ch.title = pv.title.after; else left++; }
  left += applyNotes(p, pv.notes) + applyMoments(p, pv.moments);
  const match = pv.wish === wishText(ch.wish) && pv.items.every(x => x.on || x.chapterId !== ch.id); // nothing new since, and nothing left out
  if (pv.decided) { const w = wishOf(ch); w.text = [w.text.trim(), pv.decided].filter(Boolean).join('\n'); }
  if (match) cardsMatch(ch);
  delete s.previews[ch.id];
  s.after[ch.id] = { leftovers: pv.leftovers };
  touch(p); rerender();
  toast(`${ch.title}: ${done} card${done === 1 ? '' : 's'} changed.${left ? ` ${left} thing${left === 1 ? '' : 's'} left alone because you changed ${left === 1 ? 'it' : 'them'} meanwhile.` : ''}`);
}

// ---------- view ----------
// The chapter's name opens it. (It still drags: see plandrag.js.)
export function chapterName(ch) {
  const open = C().open === ch.id;
  return `<button class="name ch-name" data-chp="toggle" data-id="${ch.id}" aria-expanded="${open}" title="${open ? 'Click to close this chapter' : 'Click to open this chapter and change it'}">${esc(ch.title)}</button>`;
}
export function chapterCue(ch) {
  const open = C().open === ch.id;
  return `<button class="link-btn small work-btn" data-chp="toggle" data-id="${ch.id}" aria-expanded="${open}">${open ? 'Close' : 'Open and change'}</button><button class="x ch-del" data-chp="remove" data-id="${ch.id}" title="Delete this chapter" aria-label="Delete ${esc(ch.title)}">✕</button>`;
}
/** Open a chapter from elsewhere on the page. Draw the page again afterwards. */
export function showChapter(p, id) { C().open = id; openFold(`ch:${id}`); openFold(`act:${findChapter(p, id).act.id}`); }
export const chapterPanel = (p, ch) => (C().open === ch.id ? panel(p, ch) : '');

// A prologue or epilogue has no number, so the others keep theirs.
function kindButtons(p, ch) {
  const kind = kindOf(p, ch), busy = C().busy ? 'disabled' : '';
  const b = (k, text) => `<button class="btn btn-outline sm" data-chp="kind" data-kind="${k}" ${busy}>${text}</button>`;
  return kind ? b('', 'Make it a chapter with a number') : b('prologue', 'Make it the prologue') + b('epilogue', 'Make it the epilogue');
}

const PAGES = { 'story map': 'plan', layers: 'layers', relationships: 'love', codex: 'codex', calendar: 'plan' };
export function leftoversView(p, items) {
  return items.length ? `<div class="tl-warn"><p class="small"><b>Your own notes still say something else.</b> Change these yourself, so everything matches:</p>${items.map(x => { const page = PAGES[x.where.toLowerCase()]; return `<p class="small">${page && page !== 'plan' ? `<a href="#/b/${p.id}/${page}">${esc(x.where)}</a>` : `<b>${esc(x.where || 'Your notes')}</b>`}: ${esc(x.what)}</p>`; }).join('')}</div>` : '';
}

function panel(p, ch) {
  const s = C(), w = ch.wish || { text: '', points: [] };
  const busy = s.busy ? 'disabled' : '';
  const mine = s.busy?.id === ch.id ? s.busy.what : '';
  const chat = ch.talk || [], pv = s.previews[ch.id], after = s.after[ch.id];
  return `
    <div class="arc chapter-panel" id="chapter-panel" data-book="${p.id}" data-id="${ch.id}">
      <label class="lbl" for="chp-name">Chapter name</label>
      <input class="field" id="chp-name" data-chp-in="name" value="${esc(ch.title)}">
      <div class="row-actions ch-kind">${kindButtons(p, ch)}<button class="btn btn-outline sm" data-str="from-here" data-id="${ch.id}" title="Give several chapters in a row a new direction">Change several chapters at once</button><button class="btn-ghost label danger" data-chp="remove" data-id="${ch.id}" ${busy}>Delete this chapter</button></div>
      <div class="arc-grid">
        <div>
          <label class="lbl" for="chp-text">What do you want in this chapter?</label>
          <textarea class="field" id="chp-text" rows="6" data-chp-in="text" placeholder="Say it however it comes out, also what you don't want. e.g. No abduction here. The guys are at the house and get a call from Lexi.">${esc(w.text)}</textarea>
          <p class="muted small">Saved as you type. The AI follows it when it plans and writes this chapter.</p>
          <span class="lbl">Plot points for this chapter</span>
          <ol class="arc-points">${w.points.map((x, i) => `<li><textarea class="field" rows="2" id="chp-${x.id}" data-chp-in="point" data-pt="${x.id}" aria-label="Plot point ${i + 1}">${esc(x.text)}</textarea>
            <span class="arc-move"><button data-chp="up" data-pt="${x.id}" ${i ? '' : 'disabled'} title="Earlier" aria-label="Move earlier">↑</button><button data-chp="down" data-pt="${x.id}" ${i < w.points.length - 1 ? '' : 'disabled'} title="Later" aria-label="Move later">↓</button><button class="x" data-chp="del" data-pt="${x.id}" title="Remove" aria-label="Remove this plot point">✕</button></span></li>`).join('')}</ol>
          <form class="setup-add" data-chp-form="point"><input class="field sm" id="chp-new" name="v" autocomplete="off" data-chp-in="new" value="${esc(s.typing['new' + ch.id] || '')}" placeholder="Add a plot point, e.g. Lexi calls the house" aria-label="Add a plot point"><button class="btn btn-outline sm">Add</button></form>
        </div>
        <div class="chapter-talk">
          <div class="row-between"><span class="lbl">Talk it through with the AI</span>${chat.length ? `<button class="btn-ghost label" data-chp="clear" ${busy}>Start over</button>` : ''}</div>
          <div class="dev-msgs" id="chp-msgs">
            ${chat.length ? chat.map(message).join('') : '<p class="small muted">Stuck, or not sure it works? It reads your whole plan, finds plot holes and gives you options to pick from.</p>'}
            ${mine === 'talk' ? '<div class="msg assistant"><p class="pulse">thinking…</p></div>' : ''}
          </div>
          <div class="dev-quick">${QUICK.map(q => `<button class="chip-btn" data-chp="quick" ${busy}>${q}</button>`).join('')}</div>
          <form class="dev-composer" data-chp-form="talk"><textarea class="field" id="chp-say" name="v" rows="2" data-chp-in="say" aria-label="Say something to the AI" placeholder="e.g. I like number 2, but Caleb should pick up the phone">${esc(s.typing[ch.id] || '')}</textarea><button class="btn btn-outline sm" ${busy}>Send</button></form>
        </div>
      </div>
      <div class="row-actions"><button class="btn ${pv ? 'btn-outline' : 'btn-gold'} sm" data-chp="change" ${busy}>${mine === 'change' ? 'Working out what changes…' : pv ? 'Work it out again' : 'Change the cards to match'}</button>
        <span class="muted small">${pv ? 'Not right? Change what you wrote above, then press this again.' : 'You see every change first. You can also edit the cards below yourself.'}</span></div>
      ${pv ? previewView(p, ch, pv) : ''}
      ${after ? `<p class="small">✓ The cards below are changed. Edit them as you like. The cards from before are kept under Drafts, at the top of this page.</p>${leftoversView(p, after.leftovers)}` : ''}
    </div>`;
}

const message = (m, i) => `<div class="msg ${m.role}">${paras(m.content)}${(m.options || []).map((o, k) => `
              <div class="conn-beat"><div class="grow"><b>${k + 1}. ${esc(o.title)}</b><div>${esc(o.text)}</div></div>${o.used ? '<span class="small muted">✓ Added</span>' : `<button class="link-btn small" data-chp="use" data-m="${i}" data-i="${k}">+ Use this</button>`}</div>`).join('')}</div>`;

const tick = (list, i, on) => `<input type="checkbox" data-chp-in="on" data-list="${list}" data-i="${i}" ${on ? 'checked' : ''}> `;
function countText(p, ch, pv) {
  const on = pv.items.filter(c => c.on && c.kind !== 'written');
  const here = on.filter(c => c.chapterId === ch.id).length, away = on.length - here;
  const cards = n => `${n} card${n === 1 ? '' : 's'}`;
  if (on.length) return here ? `Change ${cards(here)} here${away ? ` and ${away} in other chapters` : ''}` : `Change ${cards(away)} in other chapters`;
  return 'Make these changes';
}
function previewView(p, ch, pv) {
  const label = { edit: 'Change', add: 'New card', remove: 'Take out', written: 'Already written, so left alone' };
  const card = (c, i) => {
    const pov = c.kind !== 'remove' && personNamed(p, c.pov)?.name;
    return `
        <div class="gap-item ${c.on || c.kind === 'written' ? '' : 'off'}">
          <label class="check small">${c.kind === 'written' ? '' : tick('items', i, c.on)}<b>${label[c.kind]}: ${esc(c.title)}</b> <span class="muted">· ${esc(c.where)}${pov ? ` · POV ${esc(pov)}` : ''}</span></label>
          ${(c.kind === 'edit' || c.kind === 'remove') && c.before ? `<p class="small muted"><s>${esc(c.before)}</s></p>` : ''}
          ${c.kind !== 'remove' && c.summary ? `<p class="small">${c.kind === 'written' ? 'You may want to change it to: ' : ''}${esc(c.summary)}</p>` : ''}
          ${c.why ? `<p class="small muted">Why: ${esc(c.why)}</p>` : ''}
        </div>`;
  };
  const swap = (key, x, i, what) => { const to = x.to && findChapter(p, x.to)?.chapter; return `
        <div class="gap-item ${x.on ? '' : 'off'}"><label class="check small">${tick(key, i, x.on)}<b>${what}</b></label>
          ${x.text === x.before ? '' : `<p class="small muted"><s>${esc(x.before)}</s></p>`}<p class="small">${x.text ? esc(x.text) : 'Taken out'}${to ? ` <span class="muted">Moves to ${esc(placeName(chaptersOf(p), to))}</span>` : ''}</p></div>`; };
  const at = pv.items.map((c, i) => ({ c, i }));
  const here = at.filter(x => x.c.chapterId === ch.id), away = at.filter(x => x.c.chapterId !== ch.id);
  return `
      <div class="chapter-preview">
        <span class="lbl">This chapter</span>
        ${pv.title ? `<div class="gap-item ${pv.title.on ? '' : 'off'}"><label class="check small">${tick('title', 0, pv.title.on)}<b>New name: ${esc(pv.title.after)}</b></label></div>` : ''}
        ${here.map(x => card(x.c, x.i)).join('') || '<p class="muted small">Its cards can stay as they are.</p>'}
        ${away.length ? `<span class="lbl">Other chapters that no longer fit</span>${away.map(x => card(x.c, x.i)).join('')}` : ''}
        ${pv.moments.length || pv.notes.length ? `<span class="lbl">Timeline and relationship notes</span>${pv.moments.map((m, i) => swap('moments', m, i, 'Timeline')).join('')}${pv.notes.map((x, i) => swap('notes', x, i, esc(x.label))).join('')}` : ''}
        ${pv.decided ? `<p class="small"><b>Also kept from your talk:</b> ${esc(pv.decided)}</p>` : ''}
        ${leftoversView(p, pv.leftovers)}
        <div class="row-actions"><button class="btn btn-gold sm" data-chp="apply">${countText(p, ch, pv)}</button><button class="btn-ghost label" data-chp="drop">Don't change anything</button></div>
        <p class="muted small">Untick anything you don't want.</p>
      </div>`;
}

// ---------- clicks and typing ----------
// After a chapter became something else it may stand somewhere else: go there with it.
function follow(p, ch, rerender) {
  touch(p); showChapter(p, ch.id); rerender();
  document.querySelector(`.plan-ch[data-chapter="${ch.id}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  const kind = kindOf(p, ch);
  toast(kind ? `This is now the ${kind}, at the ${kind === 'prologue' ? 'start' : 'end'} of your book. Everything in it is kept, and it has no number.` : `This is now ${ch.title}, at the end of your book. Drag it by its title to move it.`);
}

const openChapter = p => findChapter(p, C().open)?.chapter;

export function handleChapterClick(e, p, rerender) {
  const b = e.target.closest('[data-chp]');
  if (!b) return false;
  const s = C(), op = b.dataset.chp;
  if (op === 'toggle') {
    const id = b.dataset.id, row = () => document.querySelector(`.plan-ch[data-chapter="${id}"]`);
    const top = row().getBoundingClientRect().top;
    const opening = s.open !== id || 'folded' in row().dataset;
    s.open = opening ? id : '';
    if (opening) openFold(`ch:${id}`);
    rerender();
    // Another chapter may have closed higher up: keep this one where it was.
    scrollBy(0, row().getBoundingClientRect().top - top);
    row().querySelector('.ch-name').focus({ preventScroll: true });
    showLast();
    return true;
  }
  if (op === 'remove') {
    const gone = findChapter(p, b.dataset.id)?.chapter;
    if (s.busy) { toast('The AI is still working on a chapter. Try again when it is done.'); return true; }
    if (gone && deleteChapter(p, gone)) {
      if (s.open === gone.id) s.open = '';
      touch(p, { now: true }); rerender();
      toast(`${gone.title} is deleted.`);
    }
    return true;
  }
  const ch = openChapter(p);
  if (!ch) return true;
  if (op === 'kind') { if (setKind(p, ch, b.dataset.kind)) follow(p, ch, rerender); return true; }
  const w = wishOf(ch), i = w.points.findIndex(x => x.id === b.dataset.pt);
  if (op === 'quick') { talk(p, ch, b.textContent); return true; }
  if (op === 'change') {
    if (!hasWish(ch) && !ch.talk?.length) { toast('Say what you want in this chapter first: write it down, add a plot point, or talk it through.'); $('#chp-text')?.focus(); return true; }
    workOut(p, ch); return true;
  }
  if (op === 'apply') { apply(p, ch, rerender); return true; }
  if (op === 'drop') delete s.previews[ch.id];
  else {
    if (op === 'use') { const o = ch.talk[Number(b.dataset.m)].options[Number(b.dataset.i)]; o.used = true; w.points.push({ id: uid(), text: o.text }); }
    else if (op === 'clear') ch.talk = [];
    else if (op === 'del') w.points.splice(i, 1);
    else if (op === 'up') w.points.splice(i - 1, 0, w.points.splice(i, 1)[0]);
    else if (op === 'down') w.points.splice(i + 1, 0, w.points.splice(i, 1)[0]);
    touch(p);
  }
  const at = $('#chp-msgs')?.scrollTop;
  redraw(p);
  if ($('#chp-msgs')) $('#chp-msgs').scrollTop = at;
  return true;
}

export function handleChapterInput(e, p) {
  const t = e.target, k = t.dataset.chpIn;
  if (!k) return false;
  const ch = openChapter(p);
  if (!ch) return true;
  if (k === 'on') {
    const pv = C().previews[ch.id];
    (t.dataset.list === 'title' ? pv.title : pv[t.dataset.list][Number(t.dataset.i)]).on = t.checked;
    t.closest('.gap-item').classList.toggle('off', !t.checked);
    $('[data-chp="apply"]').textContent = countText(p, ch, pv);
    return true;
  }
  if (k === 'say') { C().typing[ch.id] = t.value; return true; }
  if (k === 'new') { C().typing['new' + ch.id] = t.value; return true; }
  if (k === 'name') {
    const title = t.value.replace(/\s+/g, ' ').trim();
    if (!title) return true; // an empty box keeps the old name
    ch.title = title; touch(p);
    const name = document.querySelector(`.plan-ch[data-chapter="${ch.id}"] .ch-name`);
    if (name) name.textContent = title;
    return true;
  }
  const w = wishOf(ch);
  if (k === 'text') w.text = t.value; else { const x = w.points.find(x => x.id === t.dataset.pt); if (x) x.text = t.value; }
  touch(p);
  return true;
}

/** The name box was left. A chapter that is now called "Prologue" becomes the prologue. */
export function handleChapterChange(e, p, rerender) {
  if (!e.target.dataset.chpIn) return false;
  const ch = e.target.dataset.chpIn === 'name' && !C().busy && openChapter(p);
  if (ch && kindFromName(p, ch)) follow(p, ch, rerender);
  return true;
}

export function handleChapterSubmit(e, p) {
  const form = e.target.closest('[data-chp-form]');
  if (!form) return false;
  e.preventDefault();
  const ch = openChapter(p), v = form.elements.v.value.trim();
  if (!ch || !v) return true;
  if (form.dataset.chpForm === 'talk') { talk(p, ch, v); return true; }
  delete C().typing['new' + ch.id];
  wishOf(ch).points.push({ id: uid(), text: v });
  touch(p); redraw(p);
  $('#chp-new')?.focus({ preventScroll: true });
  return true;
}

/** Enter sends what was typed to the AI; Shift and Enter starts a new line. */
export function handleChapterKey(e) {
  if (e.target.id !== 'chp-say' || e.key !== 'Enter' || e.shiftKey || e.isComposing) return false;
  e.preventDefault();
  e.target.form.requestSubmit();
  return true;
}
