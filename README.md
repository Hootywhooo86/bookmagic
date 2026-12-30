# bookmagic

**Your books will come out like magic.**

A spellbook for writing novels with a consistent voice.

## What it is

A writing app for people who plan the whole story and then find it hard to write. Say who is in it and what happens; Bookmagic helps turn the plan into chapters.

## Look

A pop-up book with a dark romance mood. Oxblood, black and bone, with light pages for the writing. Grenze Gotisch for the name, the front page and the bookshelf, Literata for page titles, Atkinson Hyperlegible for the interface, Literata for the manuscript. The logo is a sword through a heart, standing in an open book.

## The writing app (v1)

Open `app/` (live at https://hootywhooo86.github.io/bookmagic/app/). A desktop-first website that can also be installed as an app.

- Manuscript: books, acts, chapters and scenes, autosaved in the browser, with daily and total word goals
- Codex: characters, places, objects, lore and factions, spotted and marked in the text as you write
- Plan: the whole book as scene cards with summaries, POV and status
- Book layout: every planned book in singles, duets, trilogies or series, with its length and the months it covers
- AI with your own key: OpenRouter, Groq, Anthropic, OpenAI, Gemini, Mistral, DeepSeek, xAI, Featherless, Ollama, LM Studio, or any OpenAI-compatible service. Recommended models are marked, and "Load models" pulls each provider's live list
- AI drafting: continue a scene, write a scene from its beats, rewrite a selection, chat about the book
- Voice check: every POV scene scored against the character's voice sample and pinned corrections, plus an AI line edit
- Read-through: a second AI checks a page, a chapter or the whole book for slips, loose ends and facts that don't match, with a rough cost first
- Export to Word, Markdown, plain text or a full backup

No build step: plain HTML, CSS and JavaScript modules. Keys and books stay in the browser (IndexedDB).

## Live

https://hootywhooo86.github.io/bookmagic/

## Front page

`index.html`, `front/`. Visitors can open a pop-up book and type their own chapter to see it stand up. It reuses `app/js/popup.js` and `app/app.css`.
