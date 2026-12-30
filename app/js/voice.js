// The POV voice check: does this scene sound like the character whose point of view it is?
// Two engines:
//   quick  - runs on this device, no AI. Compares the style fingerprint of the scene with
//            the character's voice sample and applies pinned corrections.
//   deep   - asks the writer's chosen AI model for line-by-line drift notes.

const FUNCTION_WORDS = ('the a an and but or so yet for nor of to in on at by with from up down out over under ' +
  'i me my mine we us our you your he him his she her they them their it its this that these those ' +
  'is was were be been am are have has had do did not no just very really quite rather maybe perhaps ' +
  'like as if then than when while because though although still even only also too again ever never ' +
  'what who which where why how all some any each every much many more most such own same other').split(' ');

const splitSentences = t => (t.replace(/\s+/g, ' ').match(/[^.!?…]+[.!?…]+["'”’)]*|[^.!?…]+$/g) || []).map(s => s.trim()).filter(s => /\p{L}/u.test(s));
const tokens = t => (t.toLowerCase().match(/[\p{L}'’]+/gu) || []);

export function fingerprint(text) {
  const words = tokens(text);
  // Rhythm is measured on narration: dialogue lines are short in every voice.
  const narration = text.replace(/["“][^"”]*["”]/g, ' ');
  const sentences = splitSentences(tokens(narration).length >= 30 ? narration : text);
  const n = Math.max(words.length, 1);
  const lens = sentences.map(s => tokens(s).length).filter(Boolean);
  const avg = lens.reduce((a, b) => a + b, 0) / Math.max(lens.length, 1);
  const sd = Math.sqrt(lens.reduce((a, b) => a + (b - avg) ** 2, 0) / Math.max(lens.length, 1));
  const quoted = (text.match(/["“][^"”]*["”]/g) || []).join(' ');
  const fw = {};
  FUNCTION_WORDS.forEach(w => { fw[w] = 0; });
  words.forEach(w => { if (w in fw) fw[w]++; });
  Object.keys(fw).forEach(w => { fw[w] /= n; });
  return {
    words: words.length,
    sentenceAvg: avg,
    sentenceSpread: sd,
    wordLen: words.reduce((a, w) => a + w.length, 0) / n,
    contractions: words.filter(w => /['’](s|t|re|ve|ll|d|m)$/.test(w)).length / n,
    adverbs: words.filter(w => w.length > 4 && w.endsWith('ly')).length / n,
    dialogue: quoted.length / Math.max(text.length, 1),
    questions: (text.match(/\?/g) || []).length / Math.max(sentences.length, 1),
    exclaims: (text.match(/!/g) || []).length / Math.max(sentences.length, 1),
    firstPerson: words.filter(w => ['i', 'me', 'my', 'mine', "i'm", 'i’m', "i'd", "i'll", "i've"].includes(w)).length / n,
    vocabRichness: new Set(words).size / Math.sqrt(n),
    fw,
  };
}

function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (const k of Object.keys(a)) { dot += a[k] * b[k]; na += a[k] ** 2; nb += b[k] ** 2; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

const pct = x => `${Math.round(x * 100)}%`;
const r1 = x => Math.round(x * 10) / 10;

// Compare a passage with a reference sample. Returns { score, notes:[...] }
export function compare(sample, text, who) {
  const a = fingerprint(sample), b = fingerprint(text);
  const notes = [];
  let penalty = 0;
  const rel = (x, y) => Math.abs(x - y) / Math.max(x, y, 1e-9);

  const sl = Math.abs(Math.log(Math.max(b.sentenceAvg, 1) / Math.max(a.sentenceAvg, 1)));
  penalty += Math.min(sl * 28, 30);
  if (sl > 0.4) notes.push({ kind: 'rhythm', text: `Sentences run ${b.sentenceAvg > a.sentenceAvg ? 'longer' : 'shorter'} here: about ${r1(b.sentenceAvg)} words each, against ${r1(a.sentenceAvg)} in ${who}'s sample.` });

  const cd = Math.abs(a.contractions - b.contractions);
  penalty += Math.min(cd * 400, 15);
  if (cd > 0.015) notes.push({ kind: 'diction', text: `${b.contractions > a.contractions ? 'More' : 'Fewer'} contractions than usual (${pct(b.contractions)} of words, against ${pct(a.contractions)}). ${b.contractions < a.contractions ? 'It may read stiffer than ' + who + '.' : 'It may read looser than ' + who + '.'}` });

  const ad = Math.abs(a.adverbs - b.adverbs);
  penalty += Math.min(ad * 500, 10);
  if (ad > 0.012) notes.push({ kind: 'diction', text: `${b.adverbs > a.adverbs ? 'Heavier' : 'Lighter'} on -ly adverbs than ${who}'s sample.` });

  const fp = Math.abs(a.firstPerson - b.firstPerson);
  penalty += Math.min(fp * 300, 15);
  if (fp > 0.025) notes.push({ kind: 'pov', text: `${b.firstPerson > a.firstPerson ? 'More' : 'Less'} first person (I, me, my) than ${who}'s sample. Check the POV has not slipped.` });

  const wl = rel(a.wordLen, b.wordLen);
  penalty += wl * 40;
  if (wl > 0.1) notes.push({ kind: 'diction', text: `Word choice is ${b.wordLen > a.wordLen ? 'fancier (longer words)' : 'plainer (shorter words)'} than ${who} usually is.` });

  const fw = cosine(a.fw, b.fw);
  penalty += (1 - fw) * 45;
  if (fw < 0.8) notes.push({ kind: 'habit', text: `The small everyday words (the "and, just, really, though" habits) do not match ${who}'s sample well.` });

  const score = Math.max(5, Math.min(99, Math.round(100 - penalty * 0.7)));
  return { score, penalty, notes, sample: a, text: b };
}

// Pinned corrections can carry quoted words: `Mara never says "actually"`.
// Quoted words in a "never / don't / no / avoid" correction are flagged when they appear.
export function correctionHits(corrections, text, characterId) {
  const hits = [];
  corrections.filter(c => !c.characterId || c.characterId === characterId).forEach(c => {
    const banned = /\b(never|don'?t|doesn'?t|no|avoid|not|stop)\b/i.test(c.text);
    const phrases = [...c.text.matchAll(/["“']([^"”']{2,40})["”']/g)].map(m => m[1]);
    if (!banned || !phrases.length) return;
    phrases.forEach(ph => {
      const re = new RegExp(`(?<![\\p{L}])${ph.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'giu');
      const n = (text.match(re) || []).length;
      if (n) hits.push({ correction: c.text, phrase: ph, count: n });
    });
  });
  return hits;
}

// Score every paragraph and return the ones that drift most.
export function driftParagraphs(sample, text, limit = 3) {
  const paras = text.split(/\n\s*\n|\n/).map(p => p.trim()).filter(p => p.split(/\s+/).length >= 45);
  return paras.map((p, i) => ({ i, text: p, score: compare(sample, p, '').score }))
    .sort((a, b) => a.score - b.score).slice(0, limit).filter(p => p.score < 60);
}

// others: the book's other characters. If the scene sounds closer to one of them, say so.
export function quickCheck({ character, text, corrections, others = [] }) {
  const who = character ? character.name : 'this character';
  if (!character || !character.voiceSample || character.voiceSample.split(/\s+/).length < 40) {
    return { score: null, verdict: `Add a voice sample of at least 40 words to ${who}'s Codex entry, and the check can compare against it.`, notes: [], hits: correctionHits(corrections, text, character?.id), drift: [] };
  }
  const res = compare(character.voiceSample, text, who);
  const hits = correctionHits(corrections, text, character.id);
  let score = Math.max(5, res.score - hits.length * 6);
  const rivals = others.filter(o => o.id !== character.id && o.voiceSample && o.voiceSample.split(/\s+/).length >= 40)
    .map(o => ({ o, p: compare(o.voiceSample, text, o.name).penalty })).sort((x, y) => x.p - y.p);
  if (rivals.length && rivals[0].p < res.penalty) {
    score = Math.max(5, score - 12);
    res.notes.unshift({ kind: 'pov', text: `This reads more like ${rivals[0].o.name} than ${who}. Check whose head we are in.` });
  }
  const verdict = score >= 80 ? `Reads true to ${who}. The voice holds.`
    : score >= 65 ? `Mostly ${who}, with a little drift at the edges.`
      : `Drift. This does not sound much like ${who} yet.`;
  return { score, verdict, notes: res.notes, hits, drift: driftParagraphs(character.voiceSample, text) };
}

export function deepCheckPrompt({ character, text, corrections, bookTitle }) {
  const pinned = corrections.filter(c => !c.characterId || c.characterId === character.id).map(c => `- ${c.text}`).join('\n') || '- (none)';
  const system = `You are a sharp, kind line editor. You check whether a novel scene stays in the voice of its point-of-view character. You judge voice only: diction, rhythm, attitude, what the character notices, how they think. You do not judge plot. Reply with JSON only.`;
  const user = `Book: ${bookTitle}
POV character: ${character.name}
${character.description ? `About ${character.name}: ${character.description}\n` : ''}${character.voiceNotes ? `Voice notes: ${character.voiceNotes}\n` : ''}${character.manner ? `Mannerisms and reactions: ${character.manner}\n` : ''}${character.leaveOut ? `Never like this: ${character.leaveOut}\n` : ''}
Voice sample (this is how ${character.name} sounds):
"""
${character.voiceSample}
"""

Pinned corrections the writer wants honoured:
${pinned}

Scene to check:
"""
${text}
"""

Return JSON in exactly this shape:
{"score": 0-100, "summary": "one or two sentences on how well the voice holds", "flags": [{"quote": "exact short quote from the scene", "issue": "why it drifts from ${character.name}'s voice", "suggestion": "a rewrite of that quote in ${character.name}'s voice"}]}
Give at most 8 flags, worst first. Quotes must be copied exactly from the scene.`;
  return { system, messages: [{ role: 'user', content: user }] };
}
