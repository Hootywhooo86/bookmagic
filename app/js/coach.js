// Character coach: the "Develop with AI" chat on a character's Codex page becomes a specialist in
// character development, with "reference characters": the author names who they picture a character
// as (e.g. a hero from a book they love) and can upload that book. Bookmagic keeps only the passages
// where that character appears, the AI studies them (look, voice, how they love, why readers fall
// for them), and the coach and the writing AI use that study. Never to copy: to understand.
// Also: Find background characters, a free on-device scan for named extras in the manuscript.
import { state, $, esc, touch, toast, plain } from './app.js';
import { uid, allScenes, htmlToText, newCodexEntry } from './store.js';
import { completeText, pickModel } from './ai.js';
import { fileToText, ACCEPT } from './extract.js';
import { genreText, narrationText } from './setup.js';
import { styleBlock } from './style.js';
import { storyForCodex } from './prompts.js';
import { roleWords } from './roles.js';
import { fold } from './fold.js';

const clip = (s, n) => { s = String(s || '').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
const MAX_REFS = 3, KEEP = 20000;

// ---------- for prompts ----------
export function refsLine(e) {
  const refs = (e.refs || []).filter(r => r.as);
  if (!refs.length) return '';
  return `The author pictures ${e.name} like ${refs.map(r => `${r.as}${r.book ? ` from "${r.book}"` : ''}${r.study ? ` (${clip(r.study.replace(/\s+/g, ' '), 600)})` : ''}`).join('; ')}. Capture that feel in ${e.name}'s own way: never copy that book's sentences or turn ${e.name} into the same person.`;
}

// Keep only the paragraphs where the reference character shows up (plus the one after, for the
// reaction), spread across the whole book, so even a full novel fits.
export function pullPassages(text, name) {
  const names = [...new Set([name.trim(), name.trim().split(/\s+/)[0]])].filter(n => n.length > 1);
  const re = new RegExp(`\\b(${names.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`);
  const paras = text.split(/\n\s*\n|\n(?=\s*["“'‘A-Z])/).map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const hits = [];
  paras.forEach((x, i) => { if (re.test(x)) hits.push(i); });
  if (!hits.length) return { text: '', hits: 0 };
  const chunks = [];
  let last = -2;
  for (const i of hits) {
    if (i <= last) continue;
    const piece = [paras[i], paras[i + 1]].filter(Boolean).join('\n');
    chunks.push(piece); last = i + 1;
  }
  let out = chunks;
  const total = chunks.reduce((n, c) => n + c.length + 5, 0);
  if (total > KEEP) {
    const step = total / KEEP;
    out = chunks.filter((_, i) => Math.floor(i / step) !== Math.floor((i - 1) / step) || i === 0);
    while (out.join('\n…\n').length > KEEP) out.splice(Math.floor(out.length / 2), 1);
  }
  return { text: out.join('\n…\n'), hits: hits.length };
}

// ---------- the coach's brief ----------
export function coachSystem(p, e) {
  const others = p.codex.filter(x => x !== e && x.type === 'character' && x.role !== 'bg')
    .map(x => `- ${x.name}${roleWords(x) ? ` [${roleWords(x)}${x.love ? ', love interest' : ''}]` : x.love ? ' [love interest]' : ''}: ${clip(x.description, 500) || 'no notes'}`).join('\n');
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
    genreText(p), narrationText(p) ? `How the book is told: ${narrationText(p)}` : '',
    `${e.name}${e.aliases?.length ? ` (also called ${e.aliases.join(', ')})` : ''}${roleWords(e) ? `, ${roleWords(e)}` : ''}.`,
    `The author's notes on ${e.name}:\n"""\n${e.description || '(none yet)'}\n"""`,
    e.voiceSample ? `How ${e.name} sounds:\n"""\n${clip(e.voiceSample, 1500)}\n"""` : '',
    e.voiceNotes ? `Voice notes: ${e.voiceNotes}` : '',
    e.interview?.length ? `Already decided in interviews:\n${e.interview.slice(-15).map(x => `- ${x.q} ${x.a}`).join('\n')}` : '',
    e.docs?.length ? `From the author's documents about ${e.name}:\n${clip(e.docs.map(d => d.text).join('\n\n'), 2500)}` : '',
    refs.length ? `WHO THE AUTHOR PICTURES ${e.name.toUpperCase()} AS (reference characters from other books):\n${refs.map(r => `## ${r.as}${r.book ? ` from "${r.book}"` : ''}${r.study ? `\nWhat makes them work:\n${clip(r.study, 1800)}` : ''}${r.text ? `\nPassages where they appear:\n"""\n${clip(r.text, perRef)}\n"""` : '\n(No book uploaded: use what you know of this character, and say so if you do not know them.)'}`).join('\n\n')}\n\nUse these to understand what the author loves about that character, then help translate it into ${e.name}'s own version. Never copy their lines or make ${e.name} the same person.` : '',
    storyForCodex(p),
    others ? `The rest of the cast (keep ${e.name} distinct from them):\n${others}` : '',
    styleBlock(p, { withSample: false }),
    roleCoach, loveCoach,
    `How to coach: build on the author's notes and never contradict them unless asked. Push for what makes a character strong: a clear want, a deeper need, a wound and the false belief it left, a flaw that causes real trouble, contradictions, specific habits, a voice nobody else in the cast has, and an arc. When something important is undecided, ask the author one or two sharp questions instead of deciding for them. When they are stuck, offer 3 numbered, clearly different options. Be concrete and specific, never vague. Plain words, no jargon unless you explain it. Keep answers easy to skim, under about 300 words unless asked for more. No markdown headings.`,
  ].filter(Boolean).join('\n\n');
}

export function coachStarters(e) {
  const out = ['Strength check: what is strong and what is thin?', 'What do they want, need and fear?'];
  if (e.love) out.push('What makes them a book boyfriend?', 'How do they show they care without saying it?');
  if (e.role === 'second') out.push('Give them a subplot in this book', 'Seeds for their own book');
  if (e.role === 'villain') out.push(e.redemption === 'yes' ? 'Map their redemption arc' : 'What is their motive, from their side?', 'Where does the first crack show?');
  if (e.role === 'bg') out.push('Give them one memorable detail', 'Could they carry a future book?');
  if ((e.refs || []).some(r => r.as)) out.push(`What should we borrow from ${e.refs.find(r => r.as).as}?`);
  out.push('How do they talk? Words and habits', 'How are they different from the rest of the cast?', 'Write a few lines in their voice');
  return out;
}

// ---------- reference characters (in the coach panel) ----------
const R = id => ((state.ui.refs ||= {})[id] ||= {});

export function refsBox(p, e) {
  const refs = e.refs || [];
  const s = R(e.id);
  const sources = p.style?.sources || [];
  return `
    <details class="refs velvet" ${s.open ?? (refs.length && refs.some(r => !r.study)) ? 'open' : ''}>
      <summary class="label small gold">Who do you picture them as?${refs.length ? ` <span class="muted">(${refs.length})</span>` : ''}</summary>
      <p class="muted small">Name a character from another book (or show) that ${esc(e.name)} feels like. Upload that book and the coach studies every scene they're in: how they look, talk, flirt and love, and why readers fall for them. It learns the feel; it never copies.</p>
      ${refs.map(r => `
        <div class="ref" data-ref-id="${r.id}">
          <div class="row-between"><b>${esc(r.as)}${r.book ? ` <span class="muted small">from ${esc(r.book)}</span>` : ''}</b><button class="btn-ghost label danger" data-ref="rm" data-id="${r.id}" title="Remove">✕</button></div>
          <div class="small muted">${r.text ? `Found in ${r.hits} passage${r.hits === 1 ? '' : 's'} of the book` : 'No book uploaded: the AI uses what it knows'}</div>
          <div class="row-actions">
            ${r.text ? '' : `<label class="btn-ghost label file-btn">+ Upload the book<input type="file" data-ref-file="${r.id}" accept="${ACCEPT}" hidden></label>`}
            <button class="btn btn-outline sm" data-ref="study" data-id="${r.id}" ${s.busy ? 'disabled' : ''}>${s.busy === r.id ? 'Studying…' : r.study ? '✦ Study again' : `✦ Study ${esc(r.as.split(/\s+/)[0])}`}</button>
          </div>
          ${r.study ? `<details class="ref-study"><summary class="small gold">What makes ${esc(r.as)} work</summary><div class="small">${esc(r.study).replace(/\n/g, '<br>')}</div>
            <div class="row-actions"><button class="link-btn" data-ref="to-notes" data-id="${r.id}">+ Add to ${esc(e.name)}'s notes</button><button class="link-btn" data-ref="to-voice" data-id="${r.id}">+ Add the voice part to voice notes</button></div></details>` : ''}
        </div>`).join('')}
      ${refs.length && refs.length < MAX_REFS && !s.adding ? '<button class="link-btn" data-ref="adding">+ Add another character</button>' : ''}
      ${refs.length < MAX_REFS && (!refs.length || s.adding) ? `
        <div class="ref-add">
          <input class="field" id="ref-as" placeholder="Character, e.g. Xaden Riorson">
          <input class="field" id="ref-book" placeholder="Book or series (optional)">
          ${sources.length ? `<select class="field xs" id="ref-src"><option value="">Upload a new book…</option>${sources.map(x => `<option value="${x.id}">Use "${esc(x.name)}" from your Style uploads</option>`).join('')}</select>` : ''}
          <div class="row-actions">
            <label class="btn btn-gold sm file-btn">+ Add with the book<input type="file" id="ref-file" accept="${ACCEPT}" hidden></label>
            <button class="btn btn-outline sm" data-ref="add">Add without a book</button>
          </div>
          <p class="muted small">Books can be .pdf, .docx, .txt or .html. Only the passages with this character are kept.</p>
        </div>` : ''}
    </details>`;
}

async function readBook(file, as) {
  toast(`Reading ${file.name}…`);
  const text = await fileToText(file);
  const got = pullPassages(text, as);
  if (!got.hits) throw new Error(`Couldn't find "${as}" in ${file.name}. Check the spelling of their name as it is in the book.`);
  return { ...got, file: file.name };
}

function addRef(p, e, as, book, got) {
  (e.refs ||= []).push({ id: uid(), as, book: book || (got?.file || '').replace(/\.[a-z]+$/i, ''), text: got?.text || '', hits: got?.hits || 0, study: '' });
  touch(p);
}

export async function refChange(el, p, e, rerender) {
  const file = el.files?.[0];
  if (!file) return;
  el.value = '';
  try {
    if (el.id === 'ref-file') {
      const as = $('#ref-as')?.value.trim();
      if (!as) return toast('Type the character\'s name first, as it appears in the book.', 'error');
      const got = await readBook(file, as);
      addRef(p, e, as, $('#ref-book')?.value.trim(), got);
      Object.assign(R(e.id), { open: true, adding: false });
      toast(`Found ${as} in ${got.hits} passages. Press Study to have the coach learn them.`);
    } else if (el.dataset.refFile) {
      const r = (e.refs || []).find(x => x.id === el.dataset.refFile);
      if (!r) return;
      const got = await readBook(file, r.as);
      Object.assign(r, { text: got.text, hits: got.hits, book: r.book || got.file.replace(/\.[a-z]+$/i, '') });
      touch(p);
      toast(`Found ${r.as} in ${got.hits} passages.`);
    }
  } catch (err) { toast(err.message, 'error'); }
  rerender();
}

export async function refClick(el, p, e, rerender, onSaved) {
  const op = el.dataset.ref;
  const s = R(e.id);
  const r = (e.refs || []).find(x => x.id === el.dataset.id);
  if (op === 'add') {
    const as = $('#ref-as')?.value.trim();
    if (!as) return toast('Type the character\'s name first.', 'error');
    const srcId = $('#ref-src')?.value;
    const src = srcId && p.style.sources.find(x => x.id === srcId);
    let got = null;
    if (src) {
      got = pullPassages(src.text, as);
      if (!got.hits) return toast(`Couldn't find "${as}" in ${src.name}. Check the spelling.`, 'error');
      got.file = src.name;
    }
    addRef(p, e, as, $('#ref-book')?.value.trim(), got);
    s.open = true; s.adding = false;
    return rerender();
  }
  if (op === 'adding') { s.adding = true; s.open = true; return rerender(); }
  if (op === 'rm' && r) { e.refs = e.refs.filter(x => x !== r); touch(p); return rerender(); }
  if (op === 'study' && r) {
    if (!pickModel(state.settings, 'chat')) return toast('Connect an AI first, in AI settings.', 'error');
    s.busy = r.id; rerender();
    try { r.study = await study(p, e, r); touch(p); } catch (err) { toast(err.message, 'error'); }
    s.busy = null; return rerender();
  }
  if (op === 'to-notes' && r?.study) {
    e.description = [e.description?.trim(), `Inspired by ${r.as}${r.book ? ` (${r.book})` : ''}:\n${r.study}`].filter(Boolean).join('\n\n');
    touch(p); onSaved?.(); return toast('Added to the notes. Edit them on the left.');
  }
  if (op === 'to-voice' && r?.study) {
    const m = r.study.match(/How they talk:([\s\S]*?)(?:\n[A-Z][A-Za-z ,'’]+:|$)/);
    const v = (m ? m[1] : r.study).trim();
    e.voiceNotes = [e.voiceNotes?.trim(), `Like ${r.as}: ${v}`].filter(Boolean).join('\n');
    touch(p); onSaved?.(); return toast('Added to the voice notes.');
  }
}

async function study(p, e, r) {
  const out = await completeText({
    settings: state.settings, task: 'chat', action: 'coach-study', temperature: 0.5, maxTokens: 1400,
    system: `You are a character development coach. An author is building their own character, ${e.name}, for their book "${p.title}" and pictures them like ${r.as}${r.book ? ` from "${r.book}"` : ''}. Study what makes ${r.as} work on the page, so the author can capture the feel in their own way. Name techniques; never tell the author to copy.`,
    messages: [{ role: 'user', content: `${r.text ? `PASSAGES WHERE ${r.as.toUpperCase()} APPEARS:\n"""\n${clip(r.text, 18000)}\n"""` : `No passages were uploaded. Use what you know of ${r.as}${r.book ? ` from "${r.book}"` : ''}. If you do not know this character, reply only: I don't know this character well enough. Upload the book and I'll study them.`}\n\nMY CHARACTER ${e.name.toUpperCase()} SO FAR:\n${e.description || '(no notes yet)'}\n\nBreak down ${r.as} in plain words, one "Label: detail" line or short paragraph each:\nLook and presence:\nHow they talk: (rhythm, sentence length, words they use, what they never say; quote a few words if it helps)\nHow they move and act:\nHow they show they care or want someone:\nWhy readers fall for them:\nFlaws and wounds:\nTheir arc:\nFor ${e.name}: what to borrow, and how to make it their own:\n\nPlain text, no markdown, under 450 words.` }],
  });
  return plain(out);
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
      <div class="eyebrow label"><span class="diamond"></span>Background characters</div>
      <p class="muted small">Teammates, classmates, the bartender: anyone you named in passing. Bookmagic can find them in your chapters, so their names, looks and lines stay the same, and they're ready to use in a later book.${p.seriesId ? ' In a series they are shared with every book.' : ''}</p>
      ${bg.length ? `<p class="small">In your Codex: ${bg.map(e => `<a href="#/b/${p.id}/codex/${e.id}">${esc(e.name)}</a>`).join(', ')}</p>` : ''}
      <button class="btn btn-outline sm" data-extras="find">✦ Find named extras in my chapters</button> <span class="muted small">Free, no AI.</span>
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
