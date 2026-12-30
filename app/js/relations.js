// Relationships: built for books with many love interests.
// - Board: one lane per love interest, chapters across. Shows where each one appears, where he goes
//   quiet, and the relationship stage he has reached by each chapter.
// - Stages: the AI is told each love interest's stage at the scene it writes, so nobody acts more
//   intimate than they have earned yet. Each love interest also gets his own heat pace.
// - Setups and payoffs: "one-night stand with Jax, ch 2" leads to "Rook gets jealous, ch 4".
//   A setup with no payoff is flagged, and the AI can suggest what should follow.
import { state, $, esc, touch, toast } from './app.js';
import { allScenes, htmlToText, newScene, uid, specialOf, chapterName, chapterNo, chapterTags, tagReader } from './store.js';
import { countMentions } from './codex.js';
import { relevant } from './focus.js';
import { completeText, completeJson, parseJsonLoose, pickModel } from './ai.js';
import { bookSystem, codexForPlanning, wholeBook } from './prompts.js';
import { howBox, handleHowClick } from './help.js';
import { KINDS, layerRows, addCouple, removeCouple, swapPerson, otherCouples, hasPlan } from './couples.js';
import { stepsBar } from './guide.js';
import { dynText, dynInput, dynDatalist, dynList } from './dynamics.js';
import { fold, foldAll, openFold } from './fold.js';
import { star } from './must.js';
import { tellersCard, handleTellerClick } from './povview.js';
import { fitButton, handleFitClick } from './woven.js';

export const STAGES = ['Strangers', 'Noticing', 'Flirting', 'First kiss', 'Hooked up', 'Jealousy or conflict', 'Falling', 'Committed'];
export const PACES = [
  { id: 'slow', label: 'Slow burn' },
  { id: 'medium', label: 'Steady' },
  { id: 'fast', label: 'Fast burn' },
  { id: 'instant', label: 'Instant heat' },
];

const R = () => (state.ui.rel ||= {});
export const chaptersOf = p => p.acts.flatMap(a => a.chapters);
// The lead is never their own love interest, even when both are ticked.
export const lovers = p => p.codex.filter(e => e.type === 'character' && e.love && e.id !== p.lead);
export function leadOf(p) {
  return p.codex.find(e => e.id === p.lead) || p.codex.find(e => e.type === 'character' && e.role === 'pov' && !e.love) || p.codex.find(e => e.type === 'character' && !e.love);
}

export function ensureRel(p) {
  p.setups ||= [];
  p.secrets ||= [];
  return p;
}

// A prologue can show how it ends up later. When the story after it starts at an earlier stage, that is not where they stand in Chapter 1.
function glimpse(chs, i, loveId) {
  if (specialOf(chs[i]) !== 'prologue') return false;
  const next = chs.slice(i + 1).find(c => c.rel?.[loveId])?.rel[loveId];
  return !!next && STAGES.indexOf(next) < STAGES.indexOf(chs[i].rel[loveId]);
}
// Stage of a love interest at a chapter: the last stage set at or before it.
export function stageAt(p, loveId, chapterId) {
  let stage = '';
  const chs = chaptersOf(p);
  for (const [i, c] of chs.entries()) {
    const set = c.rel?.[loveId];
    if (set && (c.id === chapterId || !glimpse(chs, i, loveId))) stage = set;
    if (c.id === chapterId) break;
  }
  return stage;
}

// Scenes in a chapter with everyone in this relationship. The lead is taken as always there.
function presence(p, row, ch) {
  const who = (row.main ? [row.key] : row.who).map(id => p.codex.find(e => e.id === id)).filter(Boolean);
  return ch.scenes.filter(s => { const text = s.summary + '\n' + htmlToText(s.html); return who.length && who.every(e => s.pov === e.id || countMentions(e, text) > 0); }).length;
}

// ---------- what the AI sees when it writes a scene ----------
export function relationsBlock(p, chapterId, focus = null) {
  ensureRel(p);
  // With a scene focus, only the love interests in this scene (the others are not on the page).
  const ls = lovers(p).filter(e => !focus || focus.cast.includes(e));
  const lines = [];
  if (ls.length) {
    const lead = leadOf(p);
    lines.push(`RELATIONSHIPS AT THIS POINT IN THE BOOK${lead ? ` (with ${lead.name})` : ''}. Nobody acts more intimate than their stage allows; a stage only moves forward on the page. Each relationship keeps its own dynamic, so no two love interests flirt, fight or touch the same way:`);
    for (const e of ls) {
      const st = stageAt(p, e.id, chapterId) || 'Strangers';
      const pace = PACES.find(x => x.id === e.pace);
      lines.push(`- ${e.name}: ${st}${dynList(e.dynamics).length ? `; their dynamic: ${dynText(e.dynamics)}` : ''}${pace ? `; his pace is ${pace.label.toLowerCase()}` : ''}${e.loveNote ? `; ${e.loveNote}` : ''}`);
    }
  }
  const chs = chaptersOf(p);
  const idx = chs.findIndex(c => c.id === chapterId);
  const open = p.setups.filter(s => {
    const ci = chs.findIndex(c => c.id === s.chapterId);
    return ci >= 0 && ci < idx && !s.effects.some(f => f.chapterId && chs.findIndex(c => c.id === f.chapterId) <= idx) &&
      relevant(focus, s.cause + ' ' + s.effects.map(f => f.text).join(' '));
  });
  if (open.length) lines.push('THINGS THAT HAVE HAPPENED AND STILL MATTER (let them colour how people act):\n' + open.map(s => `- ${s.cause}${s.effects.length ? ` (it will lead to: ${s.effects.map(f => f.text).join('; ')})` : ''}`).join('\n'));
  // What the plan puts in this very chapter: the big moment itself, or what an earlier one leads to.
  const due = p.setups.filter(s => relevant(focus, s.cause + ' ' + s.effects.map(f => f.text).join(' '))).flatMap(s => [
    s.chapterId === chapterId && `- ${s.cause}${s.effects.length ? ` (it will lead to: ${s.effects.map(f => f.text).join('; ')})` : ''}`,
    ...s.effects.filter(f => f.chapterId === chapterId).map(f => `- ${f.text} (because of: ${s.cause})`)]).filter(Boolean);
  if (due.length) lines.push('PLANNED FOR THIS CHAPTER (each one happens once, in the scene whose beats call for it; if it already happened, it still matters):\n' + due.join('\n'));
  const secrets = (p.secrets || []).filter(x => { const ci = chs.findIndex(c => c.id === x.chapterId); return (ci < 0 || ci <= idx) && relevant(focus, x.text); });
  if (secrets.length) {
    const chars = focus ? focus.cast : p.codex.filter(e => e.type === 'character');
    lines.push('SECRETS (who knows what at this point). A character who does not know must not act on it or hint they know:\n' + secrets.map(x => {
      const knows = chars.filter(c => { const k = x.knows?.[c.id]; if (!k) return false; const ki = chs.findIndex(ch => ch.id === k); return k === 'always' || (ki >= 0 && ki <= idx); });
      const not = chars.filter(c => !knows.includes(c));
      return `- ${x.text}. Knows: ${knows.map(c => c.name).join(', ') || 'nobody yet'}. Does NOT know: ${not.map(c => c.name).join(', ') || 'nobody'}.`;
    }).join('\n'));
  }
  return lines.join('\n');
}

export function secretsForPlanning(p) {
  const list = p.secrets || [];
  const name = id => p.codex.find(e => e.id === id)?.name;
  const when = k => (k === 'always' ? 'from the start' : chaptersOf(p).find(c => c.id === k)?.title);
  return list.length ? 'SECRETS (who knows what, and since when):\n' + list.map(x => {
    const knows = Object.entries(x.knows || {}).filter(([id, k]) => name(id) && when(k)).map(([id, k]) => `${name(id)} (${when(k)})`);
    return `- ${x.text}. Knows: ${knows.join(', ') || 'nobody yet'}`;
  }).join('\n') : '';
}

// What a scene is about, for planning: the plan, and what really happened once it is written.
export const sceneLine = s => [s.summary?.trim(), s.memo?.text ? `(as written: ${s.memo.text.trim()})` : writtenBit(s)].filter(Boolean).join(' ');
// Written, but not summarised yet: how it opens and ends, so no AI takes it for an empty scene.
function writtenBit(s) {
  const text = s.html ? htmlToText(s.html).replace(/\s+/g, ' ') : '';
  return !text ? '' : text.length < 450 ? `(as written: ${text})` : `(as written, it opens: "${text.slice(0, 150)}…" and ends: "…${text.slice(-250)}")`;
}

export function setupsForPlanning(p) {
  ensureRel(p);
  const chs = chaptersOf(p);
  const t = id => chs.find(c => c.id === id)?.title || 'no chapter yet';
  if (!p.setups.length) return '';
  return 'SETUPS AND PAYOFFS:\n' + p.setups.map(s => `- ${s.cause} (${t(s.chapterId)}) -> ${s.effects.length ? s.effects.map(f => `${f.text} (${t(f.chapterId)})`).join('; ') : 'NO PAYOFF YET'}`).join('\n');
}

// ---------- prompts ----------
const ROLE = 'You are a story architect for romance with several love interests. You track how each relationship moves and make sure every big moment has consequences. Reply with JSON only.';

function outline(p) {
  const chs = chaptersOf(p), tags = chapterTags(chs);
  return chs.map((c, i) => `[${tags[i]}] ${c.title}\n` + c.scenes.map(s => `    - ${s.title}: ${sceneLine(s) || '(no summary)'}`).join('\n')).join('\n');
}

function setupsPrompt(p) {
  return {
    system: bookSystem(p, ROLE),
    messages: [{ role: 'user', content: `LOVE INTERESTS: ${lovers(p).map(e => e.name).join(', ')}\nLEAD: ${leadOf(p)?.name || 'the narrator'}\n${otherCouples(p)}\n\n${codexForPlanning(p, { max: 15000 })}\n\nTHE PLAN, BY CHAPTER:\n${outline(p)}\n\nList the setups: big moments that should have consequences later (a hookup, a lie, a betrayal, a secret, a promise). For each, give the chapter, and what it leads to if the plan already shows it (with that chapter), or an empty list if nothing pays it off yet.\n\nReturn JSON exactly like: {"setups":[{"cause":"...","chapter":"C2","effects":[{"text":"...","chapter":"C4"}]}]}` }],
  };
}

function followPrompt(p, s) {
  const chs = chaptersOf(p);
  return {
    system: bookSystem(p, ROLE),
    messages: [{ role: 'user', content: `LOVE INTERESTS: ${lovers(p).map(e => `${e.name} (${stageAt(p, e.id, s.chapterId) || 'Strangers'})`).join(', ')}\n${otherCouples(p)}\n\n${wholeBook(p, { plan: false })}\n\nTHE PLAN, BY CHAPTER:\n${outline(p)}\n\nTHIS HAPPENS in ${chs.find(c => c.id === s.chapterId)?.title || 'the book'}:\n${s.cause}\n${s.effects.length ? `Already planned to follow: ${s.effects.map(f => f.text).join('; ')}\n` : ''}\nSuggest 4 different consequences that should follow, each rippling through the other love interests (jealousy, rivalry, protectiveness, a confrontation, a secret kept, a make-up). Each gets a 1 to 2 sentence description and the chapter tag it fits best (after the setup).\n\nReturn JSON exactly like: {"options":[{"text":"...","chapter":"C4"}]}` }],
  };
}

const chapterFromTag = (p, tag) => tagReader(chaptersOf(p))(tag);

async function fillFromPlan(p, rerender) {
  if (!layerRows(p).length) { toast('Add a relationship first.'); return; }
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  R().busy = 'fill'; rerender();
  // Loaded here, not at the top: love.js needs this file first.
  const { connectLove } = await import('./love.js');
  const moved = await connectLove(p, rerender);
  // connectLove has already said what went wrong.
  if (moved === null) { R().busy = null; rerender(); return; }
  try {
    const { value: j } = await completeJson({ settings: state.settings, task: 'chat', maxTokens: 5000, ...setupsPrompt(p) }, 'setups', 'your setups and payoffs');
    let su = 0;
    for (const x of Array.isArray(j.setups) ? j.setups : []) {
      if (!x?.cause || p.setups.some(s => s.cause.toLowerCase() === x.cause.toLowerCase())) continue;
      p.setups.push({ id: uid(), auto: true, cause: x.cause, chapterId: chapterFromTag(p, x.chapter), effects: [].concat(x.effects || []).filter(f => f?.text).map(f => ({ id: uid(), text: f.text, chapterId: chapterFromTag(p, f.chapter) })) });
      su++;
    }
    touch(p);
    if (su) toast(`Added ${su} setups from your plan.`);
  } catch (e) { toast(e.message, 'error'); }
  R().busy = null; rerender();
}

async function suggestFollow(p, s, rerender) {
  if (!pickModel(state.settings, 'chat')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  R().busy = s.id; rerender();
  try {
    const j = parseJsonLoose(await completeText({ settings: state.settings, task: 'chat', maxTokens: 1500, ...followPrompt(p, s) })) || {};
    R().options = { setupId: s.id, list: (j.options || []).filter(o => o.text).map(o => ({ text: o.text, chapterId: chapterFromTag(p, o.chapter) })) };
  } catch (e) { toast(e.message, 'error'); }
  R().busy = null; rerender();
}

// ---------- view ----------
export function renderRelations(main, p) {
  ensureRel(p);
  const r = R();
  const chs = chaptersOf(p);
  const rows = layerRows(p);
  const chars = p.codex.filter(e => e.type === 'character');
  const lead = leadOf(p);
  const chOpts = sel => `<option value="">No chapter yet</option>${chs.map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(chapterName(chs, c))}</option>`).join('')}`;
  const totals = rows.map(row => ({ key: row.key, scenes: chs.reduce((n, c) => n + presence(p, row, c), 0) }));
  const people = sel => chars.map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const maxScenes = Math.max(1, ...totals.map(t => t.scenes));
  const open = p.setups.filter(s => !s.effects.some(f => f.chapterId));
  const planned = hasPlan(p);

  main.innerHTML = `
  <div class="relpage wrap-wide">
    <h1 class="display">Relationships</h1>
    ${stepsBar(p, 'love')}
    ${howBox('rel', 'What is this page?', [
      'Each relationship gets a <b>lane</b>. Chapters run left to right. A filled square means they are in that chapter.',
      'Any two people can be together, not only the lead. Pick a name on each side under <b>Add a relationship</b>, or use the two menus in a lane to change who it is between.',
      'Set the <b>stage</b> each relationship reaches (Flirting, First kiss, Hooked up…). The AI follows it, so nobody acts closer than they have earned yet.',
      'Give each relationship its own <b>pace</b>, so one slow burn never turns into another one\'s fast burn.',
      '<b>Setups and payoffs</b>: log a big moment (a hookup, a lie) and what it leads to. Anything with no payoff yet is flagged, and the AI can suggest what follows.',
      'The <b>Plan</b> is built from this page: who is with whom, their dynamic, their pace and how their story goes. Fill those in first. You can set stages before the plan too, if you already know when something happens.',
      'Already have a plan and it is not how you want it? Press <b>Change their story</b> under their names, say what you want, and the plan changes to match.',
      'Wrote or changed the plan by hand? Press <b>Fill from my plan</b> and the AI reads it and fills in the stages and setups that are still empty. It never changes what you set yourself.',
    ])}
    ${foldAll()}

    <section class="velvet card" ${fold('rel-who', { open: !planned || !rows.length })}>
      <h2 class="display sm">Who is with whom? ${star('couples')}</h2>
      <p class="muted small">Click everyone who is with ${lead ? `<b>${esc(lead.name)}</b>, the lead` : 'the lead'}. Change the lead: <select class="field xs" data-rel="lead">${chars.map(c => `<option value="${c.id}" ${lead?.id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></p>
      <div class="chips-pick">${chars.filter(c => c.id !== lead?.id).map(c => `<button class="pick ${c.love ? 'on' : ''}" data-rel="love" data-id="${c.id}">${esc(c.name)}</button>`).join('') || '<p class="empty">Add characters in the Codex first.</p>'}</div>
      ${chars.length > 1 ? `<p class="muted small">Add a relationship between any two people, like two of the guys.</p>
      <div class="couple-add">
        <select class="field sm" id="couple-a" aria-label="First person"><option value="">First person…</option>${people('')}</select>
        <span class="muted">&amp;</span>
        <select class="field sm" id="couple-b" aria-label="Second person"><option value="">Second person…</option>${people('')}</select>
        <button class="btn btn-outline sm" data-rel="add-couple">Add</button>
      </div>` : ''}
    </section>

    ${tellersCard(p, { short: true })}

    ${rows.length ? `
    <section class="velvet card" ${fold('rel-board')}>
      <div class="row-between"><h2 class="display sm">The board</h2>
        ${planned ? `<button class="btn btn-gold sm" data-rel="fill" ${r.busy ? 'disabled' : ''}>${r.busy === 'fill' ? 'Reading your plan…' : 'Fill from my plan'}</button>` : ''}</div>
      ${rows.some(row => chs.some(c => c.rel?.[row.key])) ? '' : `<div class="tl-warn"><p class="small">${planned ? 'Everyone shows as Strangers because no steps have been set yet. Press <b>Fill from my plan</b> and the AI finds where each relationship moves.' : 'Everyone shows as Strangers for now. That is fine: building your plan works out when each relationship moves. If you already know a step, set it here and the plan keeps it.'}</p></div>`}
      <div class="board-wrap"><table class="board">
        <thead><tr><th class="lane-h"></th>${chs.map((c, i) => `<th title="${esc(c.title)}"><span class="ch-n">${chapterNo(chs, c) ? `C${chapterNo(chs, c)}` : esc(chapterName(chs, c).match(/^\w+/)?.[0] || '·')}</span><span class="ch-t">${esc(c.title.replace(/^Chapter\s*\d+\s*[:.-]?\s*/i, ''))}</span></th>`).join('')}</tr></thead>
        <tbody>${rows.map(row => {
          let quiet = 0, maxQuiet = 0, seen = false;
          const cells = chs.map(c => {
            const n = presence(p, row, c);
            if (n) { if (seen) maxQuiet = Math.max(maxQuiet, quiet); quiet = 0; seen = true; } else quiet++;
            const set = c.rel?.[row.key] || '';
            const cur = stageAt(p, row.key, c.id);
            return `<td class="${n ? 'in' : ''} ${set ? 'moved' : ''}">
              <div class="cell-n">${n ? `${n} scene${n > 1 ? 's' : ''}` : '–'}</div>
              <select class="stage-sel" data-rel="stage" data-love="${row.key}" data-ch="${c.id}" title="Stage reached in this chapter">
                <option value="">${set ? '(clear)' : cur ? '· ' + esc(cur) : '· Strangers'}</option>
                ${STAGES.map(s => `<option ${s === set ? 'selected' : ''}>${s}</option>`).join('')}
              </select></td>`;
          }).join('');
          const t = totals.find(x => x.key === row.key);
          return `<tr>
            <th class="lane-h">
              <div class="row-between"><span class="lane-name">${esc(row.label)}</span><button class="x" data-rel="del-couple" data-id="${row.key}" title="Take this relationship off the board">✕</button></div>
              ${row.who.length === 2 ? `<div class="couple-sel">${row.who.map((id, i) => `<select class="field xs" data-rel="who" data-id="${row.key}" data-side="${i}" aria-label="${i ? 'Second' : 'First'} person">${people(id)}</select>`).join('<span class="muted">&amp;</span>')}</div>` : ''}
              ${row.main ? '' : `<select class="field xs" data-rel="kind" data-id="${row.key}" aria-label="Kind of relationship">${KINDS.filter(k => k === row.kind || !k.startsWith('Group')).map(k => `<option ${k === row.kind ? 'selected' : ''}>${k}</option>`).join('')}</select>`}
              ${planned ? `<button class="link-btn small" data-rel="change-love" data-id="${row.key}" title="Change how this love story goes, and the plan with it">✎ Change their story</button> ${fitButton(p, `love:${row.key}`, 'link-btn small')}` : ''}
              ${dynInput(`data-rel="dyn" data-id="${row.key}"`, row.owner.dynamics)}
              <select class="field xs" data-rel="pace" data-id="${row.key}"><option value="">Pace…</option>${PACES.map(x => `<option value="${x.id}" ${row.owner.pace === x.id ? 'selected' : ''}>${x.label}</option>`).join('')}</select>
              <label class="small muted lane-ask">How their story goes ${star(`love:${row.key}`)}</label>
              <textarea class="field xs lane-arc" rows="3" data-rel="arc" data-id="${row.key}" aria-label="How their story goes" placeholder="How does their story go? e.g. she can't stand him until he drives all night to find her">${esc(row.arc)}</textarea>
              <span class="bal" title="Scenes they appear in"><span style="width:${Math.round(t.scenes / maxScenes * 100)}%"></span></span>
              ${maxQuiet >= 3 ? `<span class="tgap" title="Missing for ${maxQuiet} chapters in a row">quiet ${maxQuiet} ch</span>` : ''}
            </th>${cells}</tr>`;
        }).join('')}</tbody>
      </table></div>${dynDatalist()}
      <p class="muted small">Filled squares: they are in that chapter together. Gold edge: the relationship moves to a new stage there. The bar by each name shows how much of the book they get.</p>
    </section>

    <section class="velvet card" ${fold('rel-setups', { open: false })}>
      <div class="row-between"><h2 class="display sm">Setups and payoffs</h2>${open.length ? `<span class="chip warn">${open.length} with no payoff yet</span>` : ''}</div>
      <p class="muted small">A big moment, and what it leads to. Example: "Rosa sleeps with Jax at the party" leads to "Rook sees the hickey and goes cold".</p>
      <div class="setup-add">
        <input class="field" id="setup-cause" placeholder="What happens? e.g. Rosa sleeps with Jax at the Halloween party">
        <select class="field sm" id="setup-ch">${chOpts('')}</select>
        <button class="btn btn-outline sm" data-rel="add-setup">Add</button>
      </div>
      ${p.setups.map(s => {
        const pending = !s.effects.some(f => f.chapterId);
        const opts = r.options?.setupId === s.id ? r.options.list : null;
        return `
        <div class="setup-item ${pending ? 'pending' : ''}">
          <div class="row-between">
            <div><b>${esc(s.cause)}</b> <span class="muted small">· ${esc(chs.find(c => c.id === s.chapterId)?.title || 'no chapter yet')}</span> ${pending ? '<span class="chip warn">no payoff yet</span>' : ''}</div>
            <button class="x" data-rel="del-setup" data-id="${s.id}" title="Remove">✕</button>
          </div>
          ${s.effects.map(f => `
            <div class="effect"><span class="arrow">→</span><span class="grow">${esc(f.text)}</span>
              <select class="field xs" data-rel="effect-ch" data-s="${s.id}" data-f="${f.id}">${chOpts(f.chapterId)}</select>
              <button class="link-btn small" data-rel="effect-scene" data-s="${s.id}" data-f="${f.id}" ${f.chapterId ? '' : 'disabled title="Pick a chapter first"'}>+ Add as scene</button>
              <button class="x" data-rel="del-effect" data-s="${s.id}" data-f="${f.id}">✕</button></div>`).join('')}
          <div class="effect-add">
            <input class="field sm" data-effect-in="${s.id}" placeholder="Leads to… e.g. Rook finds out and gets jealous">
            <button class="btn-ghost label" data-rel="add-effect" data-s="${s.id}">+ Add</button>
            <button class="btn btn-outline sm" data-rel="follow" data-s="${s.id}" ${r.busy ? 'disabled' : ''}>${r.busy === s.id ? 'Thinking…' : 'What should follow?'}</button>
          </div>
          ${opts ? `<div class="follow-opts">${opts.map((o, i) => `<button class="follow-opt" data-rel="use-follow" data-s="${s.id}" data-i="${i}"><span>${esc(o.text)}</span><small class="muted">${esc(chs.find(c => c.id === o.chapterId)?.title || '')}</small></button>`).join('')}</div>` : ''}
        </div>`;
      }).join('') || `<p class="empty">No setups yet. Add one above${planned ? ', or press Fill from my plan' : ', and the plan will use it'}.</p>`}
    </section>

    ${secretsView(p, chs, chars)}
    ${spiceView(p)}` : '<p class="empty">Mark who is with the lead, or add a relationship above, to see the board.</p>'}
  </div>`;

  const rerender = () => { const y = scrollY; renderRelations(main, p); scrollTo(0, y); };
  const rowBy = key => layerRows(p).find(x => x.key === key);
  const editStory = async (key, text) => {
    (await import('./love.js')).openLoveEdit(p, key, text);
    openFold('love-story');
    location.hash = `#/b/${p.id}/plan`;
    setTimeout(() => document.querySelector('.love-edit')?.scrollIntoView({ block: 'center' }), 150);
  };
  main.onclick = async e => {
    if (handleTellerClick(e, p, rerender) || handleFitClick(e, p)) return;
    if (await handleHowClick(e, rerender)) return;
    const b = e.target.closest('[data-rel]');
    if (!b || b.tagName === 'SELECT') return;
    const op = b.dataset.rel;
    const S = id => p.setups.find(x => x.id === id);
    if (op === 'love') { const c = p.codex.find(x => x.id === b.dataset.id); c.love = !c.love; openFold('rel-who'); touch(p); rerender(); }
    else if (op === 'fill') fillFromPlan(p, rerender);
    else if (op === 'change-love') editStory(b.dataset.id);
    else if (op === 'add-couple') {
      const x = $('#couple-a').value, y = $('#couple-b').value;
      if (!x || !y) { toast('Pick a person on each side first.'); return; }
      if (x === y) { toast('Pick two different people.'); return; }
      if (rows.some(r => r.who.length === 2 && r.who.includes(x) && r.who.includes(y))) { toast('They already have a lane on the board.'); return; }
      const row = addCouple(p, x, y); openFold('rel-who'); touch(p); rerender();
      toast(planned ? `${row.label} added. Press "Change their story" to put it in your plan.` : `${row.label} added. The plan will be built with them.`);
    } else if (op === 'del-couple') {
      const row = rowBy(b.dataset.id);
      if (!row || !confirm(row.main ? `Take ${row.label} off the board? You can add them again and their stages come back.` : `Take ${row.label} off the board, with their stages and chapter notes?`)) return;
      removeCouple(p, row); touch(p); rerender();
    }
    else if (op === 'add-setup') {
      const v = $('#setup-cause').value.trim();
      if (!v) { toast('Type what happens first.'); return; }
      p.setups.push({ id: uid(), cause: v, chapterId: $('#setup-ch').value, effects: [] }); touch(p); rerender();
    } else if (op === 'del-setup') { p.setups = p.setups.filter(x => x.id !== b.dataset.id); touch(p); rerender(); }
    else if (op === 'add-effect') {
      const inp = main.querySelector(`[data-effect-in="${b.dataset.s}"]`); const v = inp.value.trim();
      if (!v) { toast('Type what it leads to.'); return; }
      delete S(b.dataset.s).auto; // the author built on it, so it is theirs now
      S(b.dataset.s).effects.push({ id: uid(), text: v, chapterId: '' }); touch(p); rerender();
    } else if (op === 'del-effect') { const s = S(b.dataset.s); s.effects = s.effects.filter(f => f.id !== b.dataset.f); touch(p); rerender(); }
    else if (op === 'follow') suggestFollow(p, S(b.dataset.s), rerender);
    else if (op === 'add-secret') {
      const v = $('#secret-text').value.trim();
      if (!v) { toast('Type the secret first.'); return; }
      p.secrets.push({ id: uid(), text: v, chapterId: $('#secret-ch').value, knows: {} }); touch(p); rerender();
    } else if (op === 'del-secret') { p.secrets = p.secrets.filter(x => x.id !== b.dataset.id); touch(p); rerender(); }
    else if (op === 'spice-scan') { r.spice = phraseRepeats(p); r.spiceAi = null; rerender(); }
    else if (op === 'spice-ai') spiceAi(p, rerender);
    else if (op === 'use-follow') {
      const o = r.options.list[Number(b.dataset.i)];
      delete S(b.dataset.s).auto;
      S(b.dataset.s).effects.push({ id: uid(), text: o.text, chapterId: o.chapterId }); r.options = null; touch(p); rerender();
      toast('Added. Press "+ Add as scene" to put it in your plan.');
    } else if (op === 'effect-scene') {
      const s = S(b.dataset.s); const f = s.effects.find(x => x.id === b.dataset.f);
      const ch = chs.find(c => c.id === f.chapterId); if (!ch) return;
      const sc = newScene(f.text.split(/[.!?]/)[0].slice(0, 50));
      sc.summary = f.text; sc.gap = true; ch.scenes.push(sc); touch(p);
      toast(`Added to ${ch.title} in your Plan.`);
    }
  };
  main.onchange = e => {
    const t = e.target; const op = t.dataset.rel;
    if (op === 'lead') { p.lead = t.value; p.codex.find(c => c.id === t.value).love = false; touch(p); rerender(); }
    else if (op === 'who') {
      const row = rowBy(t.dataset.id), side = Number(t.dataset.side), old = row.label;
      if (t.value === row.who[1 - side]) { toast('Pick two different people.'); rerender(); return; }
      if (rows.some(r => r !== row && r.key !== row.key && r.who.length === 2 && r.who.includes(t.value) && r.who.includes(row.who[1 - side]))) { toast('They already have a lane on the board.'); rerender(); return; }
      const steps = chs.some(c => c.rel?.[row.key]);
      if (steps && planned && !confirm(`Change ${old} to someone else?\n\nTheir stages move to the new couple. Next you can have the AI change the scenes in your plan to match, and you see every change before it happens.`)) { rerender(); return; }
      const now = swapPerson(p, row, side, t.value);
      touch(p); rerender();
      if (now && steps && planned) editStory(now.key, `This love story is now between ${now.label}, not ${old}. Change the scenes to match.`);
      else if (now) toast(planned ? `Now ${now.label}. Press "Change their story" to put it in your plan.` : `Now ${now.label}.`);
    }
    else if (op === 'kind') { rowBy(t.dataset.id).pair.kind = t.value; touch(p); }
    else if (op === 'dyn') { rowBy(t.dataset.id).owner.dynamics = dynList(t.value); touch(p); }
    else if (op === 'arc') { const row = rowBy(t.dataset.id); row.owner[row.main ? 'loveNote' : 'arc'] = t.value.trim(); touch(p); }
    else if (op === 'pace') { rowBy(t.dataset.id).owner.pace = t.value; touch(p); }
    else if (op === 'stage') { const ch = chs.find(c => c.id === t.dataset.ch); ch.rel ||= {}; if (t.value) ch.rel[t.dataset.love] = t.value; else delete ch.rel[t.dataset.love]; touch(p); rerender(); }
    else if (op === 'knows') { const x = p.secrets.find(z => z.id === t.dataset.s); x.knows ||= {}; if (t.value) x.knows[t.dataset.c] = t.value; else delete x.knows[t.dataset.c]; touch(p); }
    else if (op === 'secret-ch') { p.secrets.find(z => z.id === t.dataset.s).chapterId = t.value; touch(p); }
    else if (op === 'effect-ch') { const s = p.setups.find(x => x.id === t.dataset.s); s.effects.find(f => f.id === t.dataset.f).chapterId = t.value; touch(p); rerender(); }
  };
  main.oninput = null;
}


// ---------- who knows what ----------
function secretsView(p, chs, chars) {
  const opts = (sel, withAlways) => `<option value="">${withAlways ? "Doesn't know" : 'From the start'}</option>${withAlways ? `<option value="always" ${sel === 'always' ? 'selected' : ''}>Always knew</option>` : ''}${chs.map((c, i) => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${withAlways ? 'Finds out in ' : ''}${esc(chapterName(chs, c))}</option>`).join('')}`;
  return `
    <section class="velvet card" ${fold('rel-secrets', { open: false })}>
      <h2 class="display sm">Who knows what</h2>
      <p class="muted small">Secrets, and when each person finds out. The AI never lets someone act on a secret before they know it.</p>
      <div class="setup-add">
        <input class="field" id="secret-text" placeholder="The secret, e.g. Rosa slept with Jax">
        <select class="field sm" id="secret-ch">${opts('', false).replace('From the start', 'True from the start')}</select>
        <button class="btn btn-outline sm" data-rel="add-secret">Add</button>
      </div>
      ${(p.secrets || []).length ? `<div class="board-wrap"><table class="board secrets">
        <thead><tr><th class="lane-h">Secret</th>${chars.map(c => `<th>${esc(c.name.split(/\s+/)[0])}</th>`).join('')}</tr></thead>
        <tbody>${p.secrets.map(x => `<tr>
          <th class="lane-h"><b>${esc(x.text)}</b><button class="x" data-rel="del-secret" data-id="${x.id}" title="Remove">✕</button>
            <select class="field xs" data-rel="secret-ch" data-s="${x.id}" title="When it becomes true">${opts(x.chapterId, false).replace('From the start', 'True from the start')}</select></th>
          ${chars.map(c => `<td class="${x.knows?.[c.id] ? 'in' : ''}"><select class="stage-sel" data-rel="knows" data-s="${x.id}" data-c="${c.id}">${opts(x.knows?.[c.id] || '', true)}</select></td>`).join('')}
        </tr>`).join('')}</tbody></table></div>` : '<p class="empty">No secrets yet.</p>'}
    </section>`;
}

// ---------- spice check: repeated moves across steamy scenes ----------
const COMMON = new Set('the a an and or but of to in on at for with his her he she i me my you your it its was were is be as that this then than so we they them their him from into up down out over just like not no'.split(' '));
export function phraseRepeats(p, n = 4) {
  const scenes = allScenes(p).filter(x => htmlToText(x.scene.html).trim());
  const spicy = scenes.filter(x => x.scene.spicy);
  const pool = spicy.length >= 2 ? spicy : scenes;
  const seen = new Map(), wordsOf = new Map();
  for (const x of pool) {
    const words = htmlToText(x.scene.html).toLowerCase().replace(/[^a-z'\s]/g, ' ').split(/\s+/).filter(Boolean);
    wordsOf.set(x.scene.title, words);
    const here = new Set();
    for (let i = 0; i + n <= words.length; i++) {
      const g = words.slice(i, i + n);
      if (g.filter(w => !COMMON.has(w)).length < 2) continue;
      here.add(g.join(' '));
    }
    for (const g of here) { if (!seen.has(g)) seen.set(g, []); seen.get(g).push(x.scene.title); }
  }
  // Overlapping 4-word runs from one long repeated passage are merged back into one phrase.
  const groups = new Map();
  for (const [g, where] of seen) if (where.length >= 2) { const k = where.join('|'); if (!groups.has(k)) groups.set(k, new Set()); groups.get(k).add(g); }
  const list = [];
  for (const [k, grams] of groups) {
    const where = k.split('|');
    const words = wordsOf.get(where[0]) || [];
    let run = null;
    for (let i = 0; i + n <= words.length; i++) {
      if (grams.has(words.slice(i, i + n).join(' '))) { run = run ? { ...run, end: i + n } : { start: i, end: i + n }; }
      else if (run && i >= run.end) { list.push({ phrase: words.slice(run.start, run.end).join(' '), where }); run = null; }
    }
    if (run) list.push({ phrase: words.slice(run.start, run.end).join(' '), where });
  }
  list.sort((a, b) => b.where.length - a.where.length || b.phrase.length - a.phrase.length).splice(25);
  return { onlySpicy: spicy.length >= 2, checked: pool.length, list };
}

async function spiceAi(p, rerender) {
  const spicy = allScenes(p).filter(x => x.scene.spicy && htmlToText(x.scene.html).trim());
  if (spicy.length < 2) { toast('Tick "Steamy scene" on at least two scenes first (Write, Scene tab).'); return; }
  if (!pickModel(state.settings, 'voice')) { toast('Connect an AI first, in AI settings.', 'error'); return; }
  R().busy = 'spice'; rerender();
  const body = spicy.map((x, i) => `[${i + 1}] ${x.chapter.title} / ${x.scene.title} (with ${lovers(p).filter(e => countMentions(e, htmlToText(x.scene.html)) > 0).map(e => e.name).join(', ') || 'unknown'}):\n${x.scene.summary || ''}\n"""\n${htmlToText(x.scene.html).slice(0, 2500)}\n"""`).join('\n\n');
  try {
    const out = await completeText({ settings: state.settings, task: 'voice', maxTokens: 2000, system: bookSystem(p, 'You are a frank, skilled editor of explicit romance. You spot repetition across sex scenes so each one feels distinct to its partner and moment. Reply with JSON only.'),
      messages: [{ role: 'user', content: `THE STEAMY SCENES (excerpts):\n\n${body}\n\nFind what repeats across these scenes: the same acts in the same order, the same body beats or reactions, the same phrases or metaphors, the same setting or position, and any love interest whose scenes feel interchangeable with another's. For each, say which scenes and give one concrete way to make it distinct for that partner.\n\nReturn JSON exactly like: {"repeats":[{"what":"...","scenes":[1,3],"fix":"..."}],"summary":"one line"}` }] });
    R().spiceAi = parseJsonLoose(out) || { summary: 'The AI did not send back a result. Try again.', repeats: [] };
    R().spiceScenes = spicy.map(x => x.scene.title);
  } catch (e) { toast(e.message, 'error'); }
  R().busy = null; rerender();
}

function spiceView(p) {
  const r = R();
  const sp = r.spice, ai = r.spiceAi;
  return `
    <section class="velvet card" ${fold('rel-spice', { open: false })}>
      <h2 class="display sm">Spice check</h2>
      <p class="muted small">With many partners, sex scenes start to repeat: the same moves, phrases and body beats. Mark scenes as "Steamy scene" in Write (Scene tab), then check them here.</p>
      <div class="row-actions">
        <button class="btn btn-outline sm" data-rel="spice-scan">Find repeated phrases · free</button>
        <button class="btn btn-gold sm" data-rel="spice-ai" ${r.busy ? 'disabled' : ''}>${r.busy === 'spice' ? 'Reading your scenes…' : 'Check for repeated moves'}</button>
      </div>
      ${sp ? `<p class="small muted">Checked ${sp.checked} ${sp.onlySpicy ? 'steamy ' : ''}scene${sp.checked === 1 ? '' : 's'}${sp.onlySpicy ? '' : ' (mark steamy scenes to check only those)'}.</p>
        ${sp.list.length ? `<div class="repeats">${sp.list.map(x => `<div class="rep"><b>"${esc(x.phrase)}"</b> <span class="muted small">in ${x.where.length} scenes: ${esc(x.where.join(', '))}</span></div>`).join('')}</div>` : '<p class="small good">No phrases repeat across scenes.</p>'}` : ''}
      ${ai ? `<div class="spice-ai"><p class="small"><b>${esc(ai.summary || '')}</b></p>${(ai.repeats || []).map(x => `<div class="setup-item"><b>${esc(x.what)}</b> <span class="muted small">· ${esc((x.scenes || []).map(i => r.spiceScenes?.[i - 1] || i).join(', '))}</span><p class="small">${esc(x.fix || '')}</p></div>`).join('')}</div>` : ''}
    </section>`;
}
