// Runs before the page draws, so it opens in the right colours. Its own file because the page only
// runs scripts that are Bookmagic's own files (see the Content-Security-Policy in index.html).
try { document.documentElement.dataset.theme = localStorage.getItem('bm-theme') || 'light'; } catch (e) { document.documentElement.dataset.theme = 'light'; }
