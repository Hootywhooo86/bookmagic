// Keeps the app working offline. Your books are in the browser's storage, not here.
const CACHE = 'bookmagic-v100';
const SHELL = ['./', 'index.html', 'app.css', 'icon.svg', 'manifest.webmanifest',
  'js/main.js', 'js/app.js', 'js/store.js', 'js/providers.js', 'js/ai.js', 'js/voice.js', 'js/prompts.js',
  'js/codex.js', 'js/sample.js', 'js/export.js', 'js/settings.js', 'js/write.js', 'js/plan.js',
  'js/codexview.js', 'js/voiceview.js', 'js/chat.js', 'js/setup.js', 'js/help.js', 'js/develop.js', 'js/extract.js', 'js/style.js', 'js/rulecheck.js', 'js/storymap.js', 'js/relations.js', 'js/series.js', 'js/drafts.js', 'js/timeline.js', 'js/backup.js', 'js/sync.js', 'js/gdrive.js', 'js/savebtn.js', 'js/docx.js', 'js/ncimport.js', 'js/features.js', 'js/costs.js', 'js/balance.js', 'js/readaloud.js', 'js/epub.js', 'js/interview.js', 'js/autopilot.js', 'js/mood.js', 'js/layers.js', 'js/taste.js', 'js/hunt.js', 'js/kinds.js', 'js/ladder.js', 'js/dynamics.js', 'js/calendar.js', 'js/focus.js', 'js/instructions.js', 'js/memory.js', 'js/presets.js', 'js/roles.js', 'js/coach.js', 'js/love.js', 'js/couples.js', 'js/split.js', 'js/plandrag.js', 'js/layout.js', 'js/guide.js', 'js/ready.js', 'js/readybar.js', 'js/must.js', 'js/fold.js', 'js/arcs.js', 'js/chapterwish.js', 'js/cardchanges.js', 'js/chapterplan.js', 'js/stretch.js', 'js/tidy.js', 'js/weave.js', 'js/woven.js', 'js/redo.js', 'js/check.js', 'js/safe.js', 'js/theme.js', 'js/popup.js', 'js/props.js', 'js/pov.js', 'js/povview.js', 'js/ends.js', 'vendor/jszip.min.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
// Network first for the app's own files (so updates arrive), cache as the offline fallback.
// AI requests and other sites are never touched.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // no-cache: always check with the site (cheap: unchanged files come back as 304), so a new
  // version shows up on the next refresh instead of up to 10 minutes later.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(res => {
    const copy = res.clone();
    caches.open(CACHE).then(c => c.put(e.request, copy));
    return res;
  }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
