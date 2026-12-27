// Who tells the story. The author marks people as "Main / POV" (in setup, in the Codex, or in "Who tells the story?"
// on the Plan), and only they get scenes from their point of view. The AI is told so in every request, and whatever
// it answers is checked here as well, because it does not always listen.
//   scene.povOk   the author gave this one scene to somebody else on purpose
import { allScenes, htmlToText } from './store.js';
import { regexFor } from './codex.js';
import { narrationById } from './setup.js';

export const povStyle = p => narrationById(p.narration?.style)?.pov || 'multi';

/** The people who may tell a scene. Empty: nobody is picked yet (or an all-seeing storyteller), so there is no rule. */
export const povCast = p => (povStyle(p) === 'none' ? [] : p.codex.filter(e => e.type === 'character' && e.role === 'pov'));

export function setTeller(p, e, on) {
  if (!on) { e.role = e.wasRole || ''; delete e.wasRole; return; }
  if (e.role === 'pov') return;
  if (povStyle(p) === 'single') p.codex.forEach(x => { if (x.role === 'pov') x.role = 'main'; });
  if (e.role) e.wasRole = e.role;
  e.role = 'pov';
}

const isWritten = s => !!htmlToText(s.html).trim();
const byId = (p, id) => p.codex.find(e => e.id === id) || null;
const allowed = (p, id) => { const cast = povCast(p); return !cast.length || cast.some(e => e.id === id); };

/** A character by the name an AI gave: the full name or a nickname first, then the first name. */
export function personNamed(p, name) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return null;
  const chars = p.codex.filter(e => e.type === 'character'), first = s => s.toLowerCase().split(/\s+/)[0];
  return chars.find(e => e.name.toLowerCase() === n) || chars.find(e => (e.aliases || []).some(a => a.toLowerCase() === n)) || chars.find(e => first(e.name) === first(n)) || null;
}

/** Is this scene told by somebody who shouldn't tell it? */
export const wrongTeller = (p, s) => !!s.pov && !s.povOk && !!byId(p, s.pov) && !allowed(p, s.pov);
export const wrongScenes = p => allScenes(p).filter(x => wrongTeller(p, x.scene)).map(x => ({ ...x, who: byId(p, x.scene.pov), written: isWritten(x.scene) }));

/** Whose scene it is, for the AI to read. A planned scene with the wrong person has nobody yet, so it sets no example. */
export const tellerOf = (p, s) => (wrongTeller(p, s) && !isWritten(s) ? null : byId(p, s.pov));

/** The best teller when nobody can be asked: the first one the text names, or else whoever told the scene before. */
export function pickTeller(p, text, nearId = '') {
  const cast = povCast(p);
  const at = e => { const m = regexFor(e)?.exec(text || ''); return m ? m.index : Infinity; };
  const named = cast.map(e => ({ e, at: at(e) })).filter(x => x.at < Infinity).sort((a, b) => a.at - b.at)[0]?.e;
  return named || cast.find(e => e.id === nearId) || cast.find(e => e.id === p.lead) || cast[0] || null;
}
function nearTeller(p, scene) {
  const all = allScenes(p).map(x => x.scene), i = all.indexOf(scene);
  return all.slice(0, Math.max(0, i)).reverse().find(s => s.pov && allowed(p, s.pov))?.pov || '';
}
/** The id to save on a scene the AI made. Never somebody who shouldn't tell it. */
export function povIdFor(p, name, text, nearId = '') {
  const e = personNamed(p, name);
  if (!povCast(p).length) return e?.id || '';
  return e && allowed(p, e.id) ? e.id : pickTeller(p, text, nearId)?.id || '';
}
/** Who tells this scene when it gets written. */
export const writingTeller = (p, s) => (wrongTeller(p, s) && !isWritten(s) ? pickTeller(p, `${s.title}\n${s.summary}`, nearTeller(p, s)) : byId(p, s.pov));
/** Just before a planned scene is written: put the right person on it. Returns [who it was, who it is now], or null. */
export function settleTeller(p, s) {
  const was = byId(p, s.pov), now = writingTeller(p, s);
  if (!was || !now || was === now) return null;
  s.pov = now.id;
  return [was, now];
}
/** The author picks who tells a scene. Anybody goes: it is their book. */
export function chooseTeller(p, s, id) {
  s.pov = id;
  if (id && !allowed(p, id)) s.povOk = true; else delete s.povOk;
}

/** For every AI request. */
export function povRule(p) {
  const cast = povCast(p);
  if (!cast.length) return '';
  const names = cast.map(e => e.name).join(', ');
  const kept = allScenes(p).filter(x => x.scene.povOk && !allowed(p, x.scene.pov) && byId(p, x.scene.pov)).map(x => `"${x.scene.title}" (${byId(p, x.scene.pov).name})`);
  return `WHO TELLS THE STORY (the author's decision; it is final): ${cast.length === 1 ? `only ${names}. Every scene is` : `only these characters have a point of view: ${names}. Every scene is`} told from ${cast.length === 1 ? 'their' : 'one of their'} point of view. Nobody else ever is the POV character, however important they are to the scene or the book: not secondary mains, not villains, not friends, not other love interests. What happens to anybody else is shown through ${cast.length === 1 ? names : 'one of these characters'}: what they see, hear, are told or find out.${kept.length ? ` The only exceptions, chosen by the author: ${kept.join('; ')}.` : ''}`;
}

/** The menu of people for one scene, the story's tellers first. */
export function tellerOptions(p, selected, esc) {
  const chars = p.codex.filter(e => e.type === 'character'), cast = povCast(p);
  const opt = c => `<option value="${esc(c.id)}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}</option>`;
  const rest = chars.filter(c => !cast.includes(c));
  return '<option value="">No POV</option>' + (cast.length && rest.length
    ? `<optgroup label="They tell the story">${cast.map(opt).join('')}</optgroup><optgroup label="Not a POV character">${rest.map(opt).join('')}</optgroup>`
    : chars.map(opt).join(''));
}
