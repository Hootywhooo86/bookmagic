// Character coach: the "Develop with AI" chat on a character's Codex page becomes a specialist in
// character development. "Based on a favorite character" on the same page: the author names a character
// they love and uploads the book. Bookmagic keeps only the passages with that character, the AI studies
// them (personality, humor, presence, voice, mannerisms, reactions), and the author ticks what their own
// character takes and says what to leave out. The coach, the planners and the writing AI all use that.
// Never to copy: to understand.
// Also: Find background characters, a free on-device scan for named extras in the manuscript.
import { state, $, esc, touch, toast, plain } from './app.js';
import { uid, allScenes, htmlToText, newCodexEntry } from './store.js';
import { completeJson, pickModel } from './ai.js';
import { fileToText, ACCEPT } from './extract.js';
import { genreText, narrationText } from './setup.js';
import { povRule } from './pov.js';
import { styleBlock } from './style.js';
import { storyForCodex } from './prompts.js';
import { roleWords } from './roles.js';
import { fold } from './fold.js';

const clip = (s, n) => { s = String(s || '').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
const MAX_REFS = 3, KEEP = 40000;

// What a study looks at. Traits, not plot: a character can be mirrored without their crimes or their past.
const PARTS = [
  ['personality', 'Personality'], ['humor', 'Humor'], ['presence', 'Presence'], ['voice', 'How they talk'],
  ['mannerisms', 'Mannerisms and habits'], ['reactions', 'How they react'], ['care', 'How they show they care'], ['flaws', 'Flaws and soft spots'],
];
const partName = id => PARTS.find(x => x[0] === id)?.[1] || 'Personality';
const from = r => `${r.as}${r.book ? ` from "${r.book}"` : ''}`;
const byPart = traits => PARTS.map(([id, label]) => [label, traits.filter(t => t.part === id)]).filter(x => x[1].length);
const traitText = traits => byPart(traits).map(([label, ts]) => `${label}: ${ts.map(t => t.text).join(' ')}`);

// ---------- for prompts ----------
// Once a character is studied, the writing AI gets the ticked traits and not the name they came from: with the
// name it would bring in the parts it knows from that book, the very ones the author left out.
export function refsLine(e, max = 3000) {
  const refs = (e.refs || []).filter(r => r.as);
  const studied = refs.filter(r => r.traits?.length), named = refs.filter(r => !r.traits?.length);
  const kept = studied.flatMap(r => r.traits.filter(t => !t.out)), out = studied.flatMap(r => r.traits.filter(t => t.out));
  const not = [e.leaveOut?.trim(), ...out.map(t => t.text)].filter(Boolean).join(' / ');
  return [
    not ? `${e.name} is NOT like this (the author ruled it out; it wins over everything else about them): ${clip(not, Math.floor(max / 3))}` : '',
    kept.length ? `What ${e.name} is like (show it through what they do and say, never explain it; where the notes differ, the notes are right): ${clip(traitText(kept).join(' '), max)}` : '',
    named.length ? `The author pictures ${e.name} like ${named.map(r => `${from(r)}${r.study ? ` (${clip(r.study.replace(/\s+/g, ' '), 600)})` : ''}`).join('; ')}. Take only the personality and feel, in ${e.name}'s own way: never that book's plot, past, crimes, names or sentences.` : '',
  ].filter(Boolean).join('\n  ');
}

// Keep only the parts of the book that show the reference character: chapters they tell themselves (their name
// is the chapter heading), and every paragraph that names them, with what comes right before and after (their
// lines often have no name in them). Spread across the whole book, so even a full novel fits.
const esc4re = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function pullPassages(text, name) {
  const words = name.trim().split(/\s+/);
  const names = [...new Set([name.trim(), ...words])].filter(n => n.length > 2 && !/^(the|and|von|van|mr|mrs|ms|dr)\.?$/i.test(n) || n === name.trim());
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(${names.map(esc4re).join('|')})(?![\\p{L}\\p{N}])`, 'u');
  const paras = text.split(/\n\s*\n|\n(?=\s*["“'‘A-Z])/).map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);

  // Headings: "Chapter 5", a bare number, or a short line without a full stop that keeps coming back (a narrator's name).
  // A line that comes back on nearly every page is a page header, not a heading.
  const seen = new Map();
  const short = x => x.length < 40 && !/[.!?,"”’…]$/.test(x);
  paras.forEach(x => { if (short(x)) seen.set(x.toLowerCase(), (seen.get(x.toLowerCase()) || 0) + 1); });
  const numbered = x => short(x) && /^(chapter|prologue|epilogue|part)\b|^\d{1,3}$/i.test(x);
  const back = x => { const n = short(x) ? seen.get(x.toLowerCase()) : 0; return n >= 3 && n <= 80; };
  const own = x => short(x) && names.some(n => new RegExp(`^(chapter\\s+[\\w-]+\\s*[:.–—-]?\\s*)?${esc4re(n)}('s pov)?$`, 'i').test(x));
  const told = new Set();
  let inside = false, size = 0;
  paras.forEach((x, i) => {
    if (own(x)) { inside = true; size = 0; return; }
    if (inside && (numbered(x) || back(x)) && size > 200) inside = false;
    if (inside) { told.add(i); size += x.length; }
  });

  const hits = paras.map((x, i) => i).filter(i => !told.has(i) && re.test(paras[i]) && !own(paras[i]));
  if (!hits.length && !told.size) return { text: '', hits: 0 };

  // Even picks from start to end; of the pieces close together, the one with the most talk in it.
  const spread = (chunks, room) => {
    const total = chunks.reduce((n, c) => n + c.length + 3, 0);
    if (total <= room) return chunks;
    const want = Math.max(1, Math.floor(chunks.length * room / total)), per = chunks.length / want;
    const talk = c => (c.match(/["“]/g) || []).length / Math.sqrt(c.length + 1);
    const out = [];
    for (let k = 0; k < want; k++) {
      const near = chunks.slice(Math.floor(k * per), Math.max(Math.floor(k * per) + 1, Math.floor((k + 1) * per)));
      out.push(near.reduce((a, b) => (talk(b) > talk(a) ? b : a)));
    }
    while (out.length > 1 && out.reduce((n, c) => n + c.length + 3, 0) > room) out.splice(Math.floor(Math.random() * out.length), 1);
    return out.length === 1 ? [out[0].slice(0, room)] : out;
  };
  const group = (idx, max) => {
    const out = [];
    let last = -2, piece = '';
    for (const i of idx) {
      if (i !== last + 1 || piece.length > max) { if (piece) out.push(piece); piece = ''; }
      piece += (piece ? '\n' : '') + clip(paras[i], 2000); last = i;
    }
    if (piece) out.push(piece);
    return out;
  };
  const around = [...new Set(hits.flatMap(i => [i - 1, i, i + 1]))].filter(i => i >= 0 && i < paras.length && !told.has(i)).sort((a, b) => a - b);
  const mine = group([...told], 1500), seenBy = group(around, 1500);
  const size1 = mine.reduce((n, c) => n + c.length + 3, 0), size2 = seenBy.reduce((n, c) => n + c.length + 3, 0);
  const room1 = Math.min(size1, Math.max(KEEP / 2, KEEP - size2));
  const a = spread(mine, room1), b = spread(seenBy, KEEP - room1);
  const parts = [a.length && `[Told by ${name.trim()}, in their own voice]\n${a.join('\n…\n')}`, seenBy.length && b.length && `[Seen by others]\n${b.join('\n…\n')}`].filter(Boolean);
  return { text: a.length ? parts.join('\n\n') : b.join('\n…\n'), hits: hits.length, told: told.size };
}

// ---------- the coach's brief ----------
export function coachSystem(p, e) {
  const refs = (e.refs || []).filter(r => r.as);
  const perRef = refs.length ? Math.floor(7000 / refs.length) : 0;
  const role = e.role || '';
  const roleCoach = {
    second: `${e.name} is a SECONDARY MAIN who will lead a later book. Help the author give them a life of their own in this book (a want, a small subplot, a secret or a crush) and plant seeds readers will want answered in their own book, without stealing focus from the main characters.`,
    villain: e.redemption === 'yes'
      ? `${e.name} is a VILLAIN WITH A REDEMPTION ARC. Help the author make them truly dangerous now, with a motive that makes sense to them, then map the arc: the first crack readers see, what they want that they can't admit, the turning point, what they must lose or give up, and how they earn forgiveness (or don't fully).`
      : `${e.name} is a VILLAIN. Help the author give them a motive that makes sense from their side, real intelligence and menace, a specific way they hurt people, and something they love or protect. No cartoons.${e.redemption === 'no' ? '' : ' If the author is unsure about a redemption arc, help them decide.'}`,
    bg: `${e.name} is a BACKGROUND character (a teammate, a classmate, an extra). Keep it light: one memorable detail, how they talk in a line or two, who they hang around with, and whether they could carry a future book.`,
  }[role] || '';
  const loveCoach = e.love ? `${e.name} is a LOVE INTEREST. Help make them a book boyfriend readers fall for: what they notice about the lead that no one else does, how they show care through actions, their edge or danger, their exact way of flirting and teasing, what they would never do, and what makes them different from every other love interest in the cast.${e.dynamics?.length ? ` Their dynamic with the lead: ${e.dynamics.join(', ')}.` : ''}` : '';
  return [
    `You are a character development coach for novelists, working one to one with the author of "${p.title}" on one character: ${e.name}. Your job is to help the author make ${e.name} as strong as they can be.`,
    genreText(p), narrationText(p) ? `How the book is told: ${narrationText(p)}` : '', povRule(p),
    `${e.name}${e.aliases?.length ? ` (also called ${e.aliases.join(', ')})` : ''}${roleWords(e) ? `, ${roleWords(e)}` : ''}.`,
    `The author's notes on ${e.name}:\n"""\n${e.description || '(none yet)'}\n"""`,
    e.voiceSample ? `How ${e.name} sounds:\n"""\n${clip(e.voiceSample, 1500)}\n"""` : '',
    e.voiceNotes ? `Voice notes: ${e.voiceNotes}` : '',
    e.interview?.length ? `Already decided in interviews:\n${e.interview.slice(-15).map(x => `- ${x.q} ${x.a}`).join('\n')}` : '',
    e.docs?.length ? `From the author's documents about ${e.name}:\n${clip(e.docs.map(d => d.text).join('\n\n'), 2500)}` : '',
    e.manner ? `Mannerisms, actions and reactions so far: ${e.manner}` : '',
    e.leaveOut?.trim() ? `THE AUTHOR RULED THIS OUT for ${e.name}. Never suggest it, not even softened: ${e.leaveOut.trim()}` : '',
    refs.length ? `WHO ${e.name.toUpperCase()} IS BASED ON (a favorite character from another book):\n${refs.map(r => {
      const kept = (r.traits || []).filter(t => !t.out), out = (r.traits || []).filter(t => t.out);
      return `## ${from(r)}${kept.length ? `\nThe author wants these for ${e.name}:\n${traitText(kept).join('\n')}` : r.study ? `\nWhat makes them work:\n${clip(r.study, 1800)}` : ''}${out.length ? `\nThe author does NOT want these: ${out.map(t => t.text).join(' / ')}` : ''}${r.text ? `\nPassages where they appear (to hear the voice; never quote them as ${e.name}'s lines):\n"""\n${clip(r.text, perRef)}\n"""` : '\n(No book uploaded: use what you know of this character, and say so if you do not know them.)'}`;
    }).join('\n\n')}\n\nMirror the personality, humor, presence and reactions, inside ${e.name}'s own life and story. Never bring over that character's plot, job, past or crimes unless the author asks, never copy their lines, and never make ${e.name} the same person.` : '',
    storyForCodex(p, e),
    `Keep ${e.name} distinct from everyone else in the cast above.`,
    styleBlock(p, { withSample: false }),
    roleCoach, loveCoach,
    `When the author wants to work on voice, mannerisms, actions or reactions: take one of these at a time. Offer something concrete to react to (two or three habits or gestures, or how ${e.name} would react in one small moment with a line or two of dialogue), then ask what is right and what is off. Adjust to the answer before you move on. The author may only be able to say "more like this, less like that": work out what they mean, put it into plain words, and check it with them.`,
    `How to coach: build on the author's notes and never contradict them unless asked. Push for what makes a character strong: a clear want, a deeper need, a wound and the false belief it left, a flaw that causes real trouble, contradictions, specific habits, a voice nobody else in the cast has, and an arc. When something important is undecided, ask the author one or two sharp questions instead of deciding for them. When they are stuck, offer 3 numbered, clearly different options. Be concrete and specific, never vague. Plain words, no jargon unless you explain it. Keep answers easy to skim, under about 300 words unless asked for more. No markdown headings.`,
  ].filter(Boolean).join('\n\n');
}

const BUILD = 'Build their voice, mannerisms and reactions with me, one step at a time';
export function coachStarters(e) {
  const like = (e.refs || []).find(r => r.as);
  const out = [BUILD, 'Show me how they react: angry, jealous, caught off guard', like ? `What should we borrow from ${like.as}, and what not?` : 'Strength check: what is strong and what is thin?', 'What do they want, need and fear?'];
  if (e.love) out.push('What makes them a book boyfriend?', 'How do they show they care without saying it?');
  if (e.role === 'second') out.push('Give them a subplot in this book', 'Seeds for their own book');
  if (e.role === 'villain') out.push(e.redemption === 'yes' ? 'Map their redemption arc' : 'What is their motive, from their side?', 'Where does the first crack show?');
  if (e.role === 'bg') out.push('Give them one memorable detail', 'Could they carry a future book?');
  out.push('How do they talk? Words and habits', 'How are they different from the rest of the cast?', 'Write a few lines in their voice');
  return out;
}

// ---------- "Based on a favorite character" (on the character's page) ----------
const R = id => ((state.ui.refs ||= {})[id] ||= {});

export function refsBox(p, e) {
  const refs = e.refs || [], s = R(e.id), sources = p.style?.sources || [], name = esc(e.name);
  const adding = refs.length < MAX_REFS && (!refs.length || s.adding);
  return `
    <div class="velvet card refs" id="ref-box" data-entry="${e.id}" ${fold('entry-based-on')}>
      <div class="eyebrow label">Based on a favorite character</div>
      <p class="muted small">Is there a character in a book you love that ${name} should feel like? Upload that book. The AI studies how they act, joke, talk and react, and you choose what ${name} gets. It learns the feel and never copies the book.</p>
      ${refs.map(r => refRow(e, r, s)).join('')}
      ${adding ? `
        <div class="ref-add">
          <label class="lbl" for="ref-as">Who is it? <span class="muted">(their name as it is in the book)</span></label>
          <input class="field" id="ref-as" placeholder="e.g. Xaden Riorson">
          <label class="lbl" for="ref-book">Which book? <span class="muted">(optional)</span></label>
          <input class="field" id="ref-book" placeholder="e.g. Fourth Wing">
        </div>` : ''}
      ${refs.length || adding ? `
        <label class="lbl" for="ref-leave">What should ${name} not have from them?</label>
        <textarea class="field" id="ref-leave" rows="2" data-f="leaveOut" placeholder="e.g. Not a killer. No dead parents. Never cruel to her.">${esc(e.leaveOut || '')}</textarea>` : ''}
      ${adding ? `
        <div class="row-actions ref-go">
          <label class="btn btn-gold sm file-btn" data-ref="pick-file">Upload the book and study them<input type="file" id="ref-file" accept="${ACCEPT}" hidden></label>
          <button class="btn btn-outline sm" data-ref="add">I don't have the book</button>
          ${s.adding ? '<button class="btn-ghost label" data-ref="stop-adding">Cancel</button>' : ''}
        </div>
        ${sources.length ? `<div class="row-actions"><select class="field xs" id="ref-src" aria-label="A book you already uploaded">${sources.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select><button class="btn btn-outline sm" data-ref="add-src">Use this book from my Style page</button></div>` : ''}
        <p class="muted small">Works with .epub, .pdf, .docx and .txt. Only the passages with that character are kept.</p>` : ''}
      ${refs.length && refs.length < MAX_REFS && !s.adding ? '<button class="link-btn" data-ref="adding">+ Mix in another character</button>' : ''}
    </div>`;
}

function refRow(e, r, s) {
  const busy = s.busy === r.id, first = esc(r.as.split(/\s+/)[0]), name = esc(e.name);
  return `
    <div class="ref">
      <div class="row-between"><b>${esc(r.as)}${r.book ? ` <span class="muted small">from ${esc(r.book)}</span>` : ''}</b><button class="btn-ghost label danger" data-ref="rm" data-id="${r.id}">Remove</button></div>
      <p class="small muted">${r.text ? `Found in ${r.hits + (r.told || 0)} passages of the book.` : 'No book uploaded, so the AI goes by what it already knows of them.'}</p>
      ${r.traits?.length ? `
        <p class="small">${name} gets everything that is ticked. Untick what you don't want.</p>
        ${byPart(r.traits).map(([label, ts]) => `<div class="ref-part"><div class="label small">${label}</div>${ts.map(t => `
          <label class="check small ${t.out ? 'out' : ''}"><input type="checkbox" data-trait="${t.id}" data-id="${r.id}" ${t.out ? '' : 'checked'}> <span>${esc(t.text)}</span></label>`).join('')}</div>`).join('')}`
      : r.study ? `<div class="small ref-old">${esc(r.study).replace(/\n/g, '<br>')}</div><p class="small muted">Study them again to choose what ${name} gets.</p>` : ''}
      <div class="row-actions">
        ${r.traits?.length ? `<button class="btn btn-gold sm" data-ref="talk">Work on ${name} with the coach</button>` : ''}
        ${r.text ? '' : `<label class="btn ${r.traits?.length ? 'btn-outline' : 'btn-gold'} sm file-btn">Upload the book<input type="file" data-ref-file="${r.id}" accept="${ACCEPT}" hidden></label>`}
        <button class="btn btn-outline sm" data-ref="study" data-id="${r.id}" ${s.busy ? 'disabled' : ''}>${busy ? `Studying ${first}…` : r.traits?.length || r.study ? 'Study again' : `Study ${first}`}</button>
      </div>
    </div>`;
}

// Redraws only this section, so nothing the author is typing elsewhere on the page is lost.
function redraw(p, e) {
  const box = document.getElementById('ref-box');
  if (!box || box.dataset.entry !== e.id) return;
  const f = document.activeElement, at = box.contains(f) && f.id ? [f.id, f.selectionStart, f.selectionEnd] : null;
  const typed = ['ref-as', 'ref-book'].map(id => [id, document.getElementById(id)?.value]);
  box.outerHTML = refsBox(p, e);
  for (const [id, v] of typed) { const el = document.getElementById(id); if (el && v) el.value = v; }
  const el = at && document.getElementById(at[0]);
  if (el) { el.focus(); try { el.setSelectionRange(at[1], at[2]); } catch { /* not a text field */ } }
}

async function readBook(file, as) {
  toast(`Reading ${file.name}…`);
  return { ...findIn(await fileToText(file), as, file.name), file: file.name };
}
function findIn(text, as, where) {
  const got = pullPassages(text, as);
  if (!got.text) throw new Error(`Couldn't find "${as}" in ${where}. Check that the name is spelled the way it is in the book.`);
  return got;
}
const bookName = got => (got?.file || '').replace(/\.[a-z]+$/i, '');

function addRef(p, e, as, book, got) {
  const r = { id: uid(), as, book: book || bookName(got), text: got?.text || '', hits: got?.hits || 0, told: got?.told || 0, study: '' };
  (e.refs ||= []).push(r);
  R(e.id).adding = false;
  for (const id of ['ref-as', 'ref-book']) { const el = document.getElementById(id); if (el) el.value = ''; }
  touch(p);
  return r;
}

export async function refChange(el, p, e) {
  if (el.dataset.trait) {
    const t = e.refs?.find(r => r.id === el.dataset.id)?.traits?.find(x => x.id === el.dataset.trait);
    if (t) { t.out = !el.checked; el.closest('label').classList.toggle('out', t.out); touch(p); }
    return;
  }
  const file = el.files?.[0];
  if (!file) return;
  try {
    if (el.id === 'ref-file') {
      const as = $('#ref-as')?.value.trim(), book = $('#ref-book')?.value.trim();
      if (!as) return toast('Type the character\'s name first.', 'error');
      const got = await readBook(file, as);
      await studyRef(p, e, addRef(p, e, as, book, got));
    } else {
      const r = e.refs?.find(x => x.id === el.dataset.refFile);
      if (!r) return;
      const got = await readBook(file, r.as);
      Object.assign(r, { text: got.text, hits: got.hits, told: got.told, book: r.book || bookName(got) });
      touch(p);
      await studyRef(p, e, r);
    }
  } catch (err) { toast(err.message, 'error'); } finally { el.value = ''; }
}

export async function refClick(el, p, e, talk) {
  const op = el.dataset.ref, s = R(e.id);
  const r = (e.refs || []).find(x => x.id === el.dataset.id);
  if (['pick-file', 'add', 'add-src'].includes(op)) {
    const as = $('#ref-as')?.value.trim(), book = $('#ref-book')?.value.trim();
    if (!as) { $('#ref-as')?.focus(); return toast('Type the character\'s name first.', 'error'); }
    if (op === 'pick-file') return $('#ref-file')?.click();
    let got = null;
    if (op === 'add-src') {
      const src = p.style.sources.find(x => x.id === $('#ref-src')?.value);
      if (!src) return;
      try { got = { ...findIn(src.text, as, src.name), file: src.name }; } catch (err) { return toast(err.message, 'error'); }
    }
    return studyRef(p, e, addRef(p, e, as, book, got));
  }
  if (op === 'adding' || op === 'stop-adding') { s.adding = op === 'adding'; redraw(p, e); if (s.adding) $('#ref-as')?.focus(); return; }
  if (op === 'rm' && r) {
    if ((r.text || r.traits?.length) && !confirm(`Remove ${r.as}? What the AI learned from them goes too.`)) return;
    e.refs = e.refs.filter(x => x !== r); touch(p); return redraw(p, e);
  }
  if (op === 'study' && r) return studyRef(p, e, r);
  if (op === 'talk') return talk?.(BUILD);
}

async function studyRef(p, e, r) {
  const s = R(e.id);
  if (!pickModel(state.settings, 'chat')) { redraw(p, e); return toast('Saved. Connect an AI in AI settings, then press Study.', 'error'); }
  if (s.busy) { redraw(p, e); return toast('Still studying the other one. Press Study when it is done.'); }
  s.busy = r.id; redraw(p, e);
  toast(`Studying ${r.as}. This can take a minute.`);
  try {
    r.traits = await study(p, e, r); r.study = '';
    touch(p);
    toast(`Done. Untick anything ${e.name} should not have.`);
  } catch (err) { toast(err.message, 'error'); }
  s.busy = null; redraw(p, e);
}

async function study(p, e, r) {
  const no = [e.leaveOut?.trim(), ...(r.traits || []).filter(t => t.out).map(t => t.text)].filter(Boolean).join('\n- ');
  const { value } = await completeJson({
    settings: state.settings, task: 'chat', action: 'coach-study', temperature: 0.5, maxTokens: 5000,
    system: `You are a character development coach. An author is building their own character, ${e.name}, for the book "${p.title}" and wants ${e.name} to mirror the personality of ${from(r)}. You study how ${r.as} comes across on the page, so the author can give ${e.name} the same feel in a different life and story.`,
    messages: [{ role: 'user', content: `${r.text ? `PASSAGES WITH ${r.as.toUpperCase()}, FROM ACROSS THE BOOK:\n"""\n${r.text}\n"""\nGo by these passages, not by what you remember. Other people appear in them too: study only ${r.as}.` : `No book was uploaded. Use what you know of ${from(r)}. If you do not really know this character, reply {"traits":[],"unknown":true}. Never guess.`}

MY CHARACTER ${e.name.toUpperCase()} SO FAR:
${e.description || '(no notes yet)'}
${no ? `\nI DO NOT WANT ${e.name.toUpperCase()} TO HAVE:\n- ${no}\n` : ''}
Break ${r.as} down into separate traits I can say yes or no to. Use these parts, one to four traits each:
personality: what they are like at the core, and their contradictions
humor: what kind, when it comes out, who gets it, how it sounds
presence: what happens in a room when they walk in, how they hold themselves, how others respond
voice: sentence length, rhythm, favourite kinds of words, nicknames, what they never say
mannerisms: gestures, habits, what their hands and eyes do
reactions: what they do when angry, jealous, scared, caught off guard, teased, needed
care: how they show they care or want someone
flaws: what trips them up, what they hide, where they are soft

Rules:
- One trait is one thing, in one or two plain sentences, specific enough to write from. "Goes quiet and still when furious; the calmer he sounds, the worse it is" is good. "Is intense" is useless.
- Write each trait so it works for ${e.name}: no names, places, jobs, powers, events or backstory from that book, and no sentences copied from it.
- Keep a trait apart from its darker cause. If something I like is tied to something I do not want (calm because he kills for a living), give me the calm on its own.
- Set "leave" to true for a trait that goes against what I do not want or against my notes. Leave it false for the rest.
Reply only with JSON: {"traits":[{"part":"humor","text":"...","leave":false}]}` }],
  }, 'traits', `a study of ${r.as}`);
  const traits = (Array.isArray(value.traits) ? value.traits : []).filter(t => t?.text && String(t.text).trim()).slice(0, 40)
    .map(t => ({ id: uid(), part: PARTS.some(x => x[0] === t.part) ? t.part : 'personality', text: plain(t.text), out: t.leave === true }));
  if (!traits.length) throw new Error(r.text ? `The AI found nothing to say about ${r.as}. Try again, or change the Chat model in AI settings.` : `The AI doesn't know ${r.as} well enough. Upload the book and it will study them.`);
  return traits;
}

// ---------- from the chat to the page ----------
export const PLACES = { notes: ['Notes', 'description'], voice: ['Voice notes', 'voiceNotes'], manner: ['Mannerisms, actions and reactions', 'manner'], not: ['Not like this', 'leaveOut'] };

// Reads the chat and lists what the author decided, each with the box it belongs in. Nothing is saved until they say so.
export async function gather(p, e) {
  const talk = e.devChat.slice(-24).map(m => `${m.role === 'user' ? 'AUTHOR' : 'COACH'}: ${clip(m.content, 4000)}`).join('\n\n');
  const { value } = await completeJson({
    settings: state.settings, task: 'chat', action: 'coach-save', temperature: 0.3, maxTokens: 5000,
    system: 'You keep an author\'s character notes. You write down what the author decided, in plain words, and invent nothing.',
    messages: [{ role: 'user', content: `${e.name.toUpperCase()}'S PAGE NOW:\n${Object.entries(PLACES).map(([id, [label, f]]) => `[${id}] ${label}:\n${e[f]?.trim() || '(empty)'}`).join('\n\n')}\n\nTHE TALK:\n${talk}\n\nList what the author decided about ${e.name} in this talk that is not on the page yet. Something counts when the AUTHOR said it, agreed to it, or built on it. Leave out ideas they turned down, passed over or did not answer.
Where each one goes:
voice: how ${e.name} talks and thinks: words, rhythm, humor in speech, what they never say
manner: gestures, habits, how they act and how they react
not: what ${e.name} must never be or do
notes: everything else (personality, look, history, wants)
Each text is one to three plain sentences that make sense on their own. If it changes something already on the page, put the old words in "replaces", copied exactly from the page; otherwise leave "replaces" empty.
Reply only with JSON: {"items":[{"where":"manner","text":"...","replaces":""}]}. If nothing was decided, reply {"items":[]}.` }],
  }, 'items', 'what you decided');
  return (Array.isArray(value.items) ? value.items : []).filter(x => x?.text && String(x.text).trim()).slice(0, 30).map(x => {
    const where = PLACES[x.where] ? x.where : 'notes', old = String(x.replaces || '').trim();
    return { where, text: plain(x.text), replaces: old && (e[PLACES[where][1]] || '').includes(old) ? old : '', on: true };
  });
}

export function saveGathered(p, e, items) {
  for (const x of items) {
    const f = PLACES[x.where][1], now = e[f] || '';
    e[f] = x.replaces && now.includes(x.replaces) ? now.replace(x.replaces, () => x.text) : [now.trim(), x.text].filter(Boolean).join('\n');
  }
  touch(p);
}

// ---------- background characters: a free scan of the manuscript ----------
const TITLES = 'Mr|Mrs|Ms|Miss|Dr|Professor|Prof|Coach|Officer|Detective|Captain|Cap|Sergeant|Sir|Madam|Aunt|Uncle|Nurse|Dean';
const COMMON = new Set(('I Im Ive Ill Id The A An And But Or So Then Now Oh Ah Ugh Yeah Yes No Not Okay OK Hey Hi Well Just Maybe Please Thanks Sorry God Jesus Christ Lord Hell Damn Fuck Shit Mom Mum Dad Mama Papa Mother Father Grandma Grandpa Babe Baby Honey Sweetheart Princess Sir Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December Christmas Halloween Thanksgiving Easter English French Spanish American Canadian Chapter Scene What Why How When Where Who Which This That These Those There Here It Its He She We They You Your My His Her Their Our Me Him Us Them If As At In On Of To For With From By Into Out Up Down Over After Before Because While Until Still Even All Every Some Any One Two Three Four Five Coach Professor Dr Mr Mrs Ms Miss Team Campus University College Hall Room Street Instagram TikTok Snapchat Google Uber Starbucks').split(' '));

export function findExtras(p) {
  const known = new Set();
  for (const e of p.codex) [e.name, ...(e.aliases || [])].forEach(n => String(n).split(/\s+/).forEach(w => known.add(w.toLowerCase().replace(/['’]s$/, ''))));
  (p.notExtras || []).forEach(n => known.add(n.toLowerCase()));
  const found = new Map();
  const all = allScenes(p).map(x => ({ ...x, text: htmlToText(x.scene.html || '') }));
  const lower = all.map(x => x.text).join('\n');
  const re = new RegExp(`(?:\\b(${TITLES})\\.?\\s+)?\\b([A-Z][a-z]+(?:['’][A-Z]?[a-z]+)?(?: [A-Z][a-z]+(?:['’][A-Z]?[a-z]+)?)?)(?:['’]s)?\\b`, 'g');
  for (const x of all) {
    const sentences = x.text.split(/(?<=[.!?…]["”’]?)\s+|\n+/);
    for (const sen of sentences) {
      let m;
      re.lastIndex = 0;
      while ((m = re.exec(sen))) {
        const word = m[2];
        let words = word.split(' ');
        const before = sen.slice(0, m.index).replace(/["“”'‘’(\s—–-]+/g, '');
        const first = words[0];
        // First word of a sentence (could be any word), or a common word: drop it, look again from the next word.
        if ((!m[1] && !before) || (!m[1] && (COMMON.has(first) || known.has(first.toLowerCase())))) {
          re.lastIndex = m.index + m[0].indexOf(first) + first.length;
          continue;
        }
        if (words.length > 1 && (COMMON.has(words[1]) || known.has(words[1].toLowerCase()))) {
          re.lastIndex = m.index + m[0].indexOf(words[0]) + words[0].length;
          words = [words[0]];
        }
        if (words.some(w => known.has(w.toLowerCase())) || COMMON.has(words[0])) continue;
        const name = m[1] ? `${m[1]} ${words.join(' ')}` : words.join(' ');
        if (m[1] && known.has(name.toLowerCase())) continue;
        const f = found.get(name) || { name, count: 0, where: [], lines: [], speaks: false };
        f.count++;
        const where = `${x.chapter.title} · ${x.scene.title}`;
        if (!f.where.includes(where)) f.where.push(where);
        if (f.lines.length < 4 && !f.lines.includes(sen.trim())) f.lines.push(clip(sen, 240));
        if (/["“”]/.test(sen)) f.speaks = true;
        found.set(name, f);
      }
    }
  }
  // A capitalised word that also shows up in lower case is probably just a word ("Bear", "Rose" can be both; we keep those if they speak).
  return [...found.values()].filter(f => {
    const w = f.name.split(' ').pop().toLowerCase();
    const plainUses = (lower.match(new RegExp(`\\b${w}\\b`, 'g')) || []).length;
    return plainUses === 0 || f.speaks;
  }).sort((a, b) => b.count - a.count).slice(0, 40);
}

export function extrasBox(p) {
  const s = (state.ui.extras ||= {});
  const bg = p.codex.filter(e => e.type === 'character' && e.role === 'bg');
  const list = s.book === p.id ? s.list || [] : null;
  return `
    <div class="velvet card extras" ${fold('codex-extras')}>
      <div class="eyebrow label">Background characters</div>
      <p class="muted small">Teammates, classmates, the bartender: anyone you named in passing. Bookmagic can find them in your chapters, so their names, looks and lines stay the same, and they're ready to use in a later book.${p.seriesId ? ' In a series they are shared with every book.' : ''}</p>
      ${bg.length ? `<p class="small">In your Codex: ${bg.map(e => `<a href="#/b/${p.id}/codex/${e.id}">${esc(e.name)}</a>`).join(', ')}</p>` : ''}
      <button class="btn btn-outline sm" data-extras="find">Find named extras in my chapters</button> <span class="muted small">Free, no AI.</span>
      ${list ? (list.length ? `<div class="extras-list">${list.map((f, i) => `
        <div class="extra">
          <div class="row-between"><b>${esc(f.name)}</b><span class="muted small">${f.count}× ${f.speaks ? '· has lines' : ''}</span></div>
          <div class="small muted">${esc(f.where.slice(0, 3).join(' | '))}</div>
          <div class="small">“${esc(f.lines[0] || '')}”</div>
          <div class="row-actions"><button class="btn-ghost label" data-extras="add" data-i="${i}">+ Add as background</button><button class="btn-ghost label" data-extras="no" data-i="${i}">Not a person</button></div>
        </div>`).join('')}</div>` : '<p class="small muted">No new names found. Everyone you named is already in the Codex.</p>') : ''}
    </div>`;
}

export function extrasClick(el, p, rerender) {
  const s = (state.ui.extras ||= {});
  const op = el.dataset.extras;
  if (op === 'find') { s.book = p.id; s.list = findExtras(p); return rerender(); }
  const f = s.list?.[Number(el.dataset.i)];
  if (!f) return;
  if (op === 'no') { (p.notExtras ||= []).push(f.name); touch(p); }
  if (op === 'add') {
    const e = newCodexEntry('character', f.name);
    e.role = 'bg';
    e.description = `Background character. First seen in ${f.where[0]}.${f.lines.length ? `\nIn the book so far:\n${f.lines.map(l => `- ${l}`).join('\n')}` : ''}`;
    if (p.seriesId) e.shared = true;
    p.codex.push(e); touch(p);
    toast(`Added ${f.name} to the Codex as a background character.`);
  }
  s.list = s.list.filter(x => x !== f);
  rerender();
}
