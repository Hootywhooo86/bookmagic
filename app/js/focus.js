// Scene focus: send the AI only what matters for the scene being written.
// An item (story fact, earlier scene, setup, secret, backstory) is kept when it names someone in the
// scene, or names no character at all (general world facts). Items only about other characters stay out.
import { mentionsIn } from './codex.js';

export function makeFocus(p, castNames) {
  const chars = p.codex.filter(e => e.type === 'character');
  const low = castNames.map(n => n.toLowerCase());
  return { chars, cast: chars.filter(e => low.includes(e.name.toLowerCase())) };
}

export function relevant(focus, text) {
  if (!focus) return true;
  const who = mentionsIn(focus.chars, text || '');
  return !who.length || who.some(e => focus.cast.includes(e));
}

export const involvesCast = (focus, text) => !focus || mentionsIn(focus.cast, text || '').length > 0;
