# bookmagic

**Your books will come out like magic.**

A spellbook for writing novels with a consistent voice.

## What it is

Drop in a voice sample for each point of view. The spellbook learns how each character sounds. Write a chapter, cast the spell, and every drift gets flagged before it spreads. Tell it a correction once and it sticks, forever.

## Look

Same house style as Boyfriend Book Box ("Dark Luxe"): velvet black, brushed gold, champagne text, Allura script accents, Barlow Condensed headings, Nunito Sans body.

## The writing app (v1)

Open `app/` (live at https://hootywhooo86.github.io/bookmagic/app/). A desktop-first website that can also be installed as an app.

- Manuscript: books, acts, chapters and scenes, autosaved in the browser, with daily and total word goals
- Codex: characters, places, objects, lore and factions, spotted and marked in the text as you write
- Plan: the whole book as scene cards with summaries, POV and status
- Book layout: every planned book in singles, duets, trilogies or series, with its length and the months it covers
- AI with your own key: OpenRouter, Groq, Anthropic, OpenAI, Gemini, Mistral, DeepSeek, xAI, Ollama, LM Studio, or any OpenAI-compatible service. Recommended models are marked, and "Load models" pulls each provider's live list
- AI drafting: continue a scene, write a scene from its beats, rewrite a selection, chat about the book
- Voice check: every POV scene scored against the character's voice sample and pinned corrections, plus an AI line edit
- Read-through: a second AI checks a page, a chapter or the whole book for slips, loose ends and facts that don't match, with a rough cost first
- Export to Word, Markdown, plain text or a full backup

No build step: plain HTML, CSS and JavaScript modules. Keys and books stay in the browser (IndexedDB).

## Live

https://hootywhooo86.github.io/bookmagic/

## The mock (v1)

- Five POV voice cards with saveable samples (on-device)
- A living spellbook that grows from samples and corrections
- Write and cast the spell: a small on-device consistency check with a score and drift flags
- Corrections that stick: pinned corrections are honoured on every check after

## Open questions

- Where do voice samples live long term (on-device only, or synced)?
- What runs the deep check (on-device rules, or a model like Groq)?
- How do corrections sync across chapters and books?
- Multi-book support: one spellbook per book, or one per author?
- Platform: web first, then phone app?
- Still needs a Formspree ID for the waitlist form.
