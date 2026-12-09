// A small sample book so a new writer can see everything working before they start their own.
import { newProject, uid, countWords, htmlToText } from './store.js';

const p = t => t.trim().split(/\n\s*\n/).map(x => `<p>${x.trim()}</p>`).join('');

export function sampleProject() {
  const book = newProject('The Salt Lantern', 'Sample book');
  const mara = { id: uid(), type: 'character', name: 'Mara Quill', aliases: ['Mara'], track: true,
    description: 'Harbour pilot, thirty-four. Blunt, superstitious about tides, quietly funny. Keeps her father\'s brass lantern.',
    voiceNotes: 'Short sentences. Sea words. Never sentimental out loud. Swears at boats, not people.',
    voiceSample: `The rain came sideways off the harbour and I let it, because the boat was mine and the storm wasn't. You don't argue with weather. You make your knots and you wait. Dad used to say the sea keeps a ledger, and every debt gets paid at low tide. I never liked that. Still don't. But I check the lantern twice before every run, and I don't whistle on deck, and I'm not about to start now just because some clerk from the city thinks luck is a word for people who can't do sums.` };
  const elias = { id: uid(), type: 'character', name: 'Elias Thorne', aliases: ['Elias', 'Thorne'], track: true,
    description: 'Insurance clerk from the capital, sent to audit the harbour. Precise, anxious, secretly romantic.',
    voiceNotes: 'Long, careful sentences full of qualifications. Counts things. Formal; avoids contractions.',
    voiceSample: `It was, I must admit, not the reception I had anticipated, although I confess I had not anticipated very much beyond a desk, a ledger, and perhaps a modest cup of tea. Instead there was a woman in an oilskin coat who regarded me as one might regard a gull that had wandered indoors, and a lantern on the table between us that she touched, twice, as though it were owed some private courtesy. I counted eleven boats in the harbour and three of them, by my estimation, were sinking very slowly.` };
  const harbour = { id: uid(), type: 'location', name: 'Greywater Harbour', aliases: ['Greywater', 'the harbour'], track: true,
    description: 'A failing fishing harbour on a cold northern coast. Eleven boats, one pub, too many debts.', voiceSample: '', voiceNotes: '' };
  const lantern = { id: uid(), type: 'object', name: 'Salt Lantern', aliases: ['the lantern'], track: true,
    description: 'Mara\'s father\'s brass storm lantern. Local legend says it only burns for honest pilots.', voiceSample: '', voiceNotes: '' };
  const ledger = { id: uid(), type: 'lore', name: 'The Sea Ledger', aliases: ['ledger'], track: true,
    description: 'Harbour superstition: the sea keeps accounts and collects every debt at low tide.', voiceSample: '', voiceNotes: '' };
  book.narration = { style: 'first-multi', tense: 'past' };
  book.genre = { genres: ['Romance', 'Mystery'], flavours: ['Enemies to lovers', 'Small-town romance', 'Slow burn'], heat: 'warm', audience: 'Adult' };
  book.codex = [mara, elias, harbour, lantern, ledger];
  book.corrections = [
    { id: uid(), text: 'Mara never says "actually".', characterId: mara.id },
    { id: uid(), text: 'Elias never swears.', characterId: elias.id },
  ];

  const s1 = { id: uid(), title: 'The clerk arrives', pov: mara.id, status: 'Draft',
    summary: 'Elias arrives at Greywater in a storm to audit the harbour. Mara meets him at the dock and decides she does not like him.',
    html: p(`
The rain came in flat and mean off Greywater Harbour, and the clerk stood in it like he'd paid for it. Grey coat. City shoes. A leather case held to his chest like a baby.

"Mr Thorne," I said. "You're late. Tide's turning."

He looked at the boats, then at me, then at the boats again. Counting, I thought. People from the capital always count.

"I was told," he said, "that there would be a carriage."

"There was. It's at the bottom of the harbour." I picked up the lantern and checked the wick. Twice. "Come on. You'll want to see the books before the ledger sees you."`) };
  const s2 = { id: uid(), title: 'Eleven boats', pov: elias.id, status: 'Draft',
    summary: 'Elias inspects the harbour accounts and finds the numbers do not add up. He notices the lantern only lights when Mara holds it.',
    html: p(`
The office, if one could call it that, consisted of a single room above the chandlery, and it smelled powerfully of tar, wet wool and something I eventually identified as fear, though whether it was mine or the building's I could not, in honesty, say.

Miss Quill set the lantern on the desk and touched it twice, exactly as she had done on the dock. I noted it. I note most things; it is, I am told, my least attractive quality.

The accounts were worse than the boats. I counted eleven vessels registered and fourteen insured, which is the kind of arithmetic that tends to end with a man like me being sent somewhere colder.`) };
  const s3 = { id: uid(), title: 'Low tide', pov: mara.id, status: 'Idea',
    summary: 'At low tide Mara takes Elias out to the wreck of the missing carriage. The lantern will not light for him.',
    html: '' };
  const s4 = { id: uid(), title: 'The honest pilot', pov: elias.id, status: 'Idea',
    summary: 'Elias must decide whether to report the extra insured boats, knowing it will ruin Greywater.', html: '' };

  [s1, s2, s3, s4].forEach(s => { s.words = countWords(htmlToText(s.html)); });
  book.acts = [
    { id: uid(), title: 'Act I: The Audit', chapters: [
      { id: uid(), title: 'Chapter 1: Storm Glass', scenes: [s1, s2] },
      { id: uid(), title: 'Chapter 2: What the Tide Owes', scenes: [s3] },
    ] },
    { id: uid(), title: 'Act II: The Reckoning', chapters: [
      { id: uid(), title: 'Chapter 3: Ledger', scenes: [s4] },
    ] },
  ];
  return book;
}
