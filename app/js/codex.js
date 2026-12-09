// Finds Codex entries (characters, places, lore) mentioned in text.

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cache = new Map();

export function namesOf(entry) {
  const names = [entry.name, ...(entry.aliases || [])].map(n => n.trim()).filter(n => n.length >= 2);
  // People are usually called by their first name: "Ryan" finds "Ryan Cole".
  if (entry.type === 'character') {
    const first = (entry.name || '').trim().split(/\s+/);
    if (first.length > 1 && first[0].length >= 3 && !names.includes(first[0])) names.push(first[0]);
  }
  return names;
}

export function regexFor(entry) {
  const key = entry.id + '|' + namesOf(entry).join('|');
  if (!cache.has(key)) {
    const names = namesOf(entry).sort((a, b) => b.length - a.length).map(escapeRe);
    cache.set(key, names.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null);
  }
  const re = cache.get(key);
  if (re) re.lastIndex = 0;
  return re;
}

export function mentionsIn(codex, text) {
  return codex.filter(e => e.track !== false && regexFor(e) && regexFor(e).test(text));
}

export function countMentions(entry, text) {
  const re = regexFor(entry);
  return re ? (text.match(re) || []).length : 0;
}

// Highlight Codex mentions inside the editor without touching the text,
// using the CSS Custom Highlight API. Returns the ranges so clicks can be matched.
export function highlightEditor(root, codex) {
  if (!('highlights' in CSS)) return [];
  const byType = {};
  const found = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const tracked = codex.filter(e => e.track !== false && regexFor(e));
  let node;
  while ((node = walker.nextNode())) {
    const t = node.nodeValue;
    if (!t || t.length < 2) continue;
    for (const e of tracked) {
      const re = regexFor(e);
      let m;
      while ((m = re.exec(t))) {
        const r = new Range();
        r.setStart(node, m.index);
        r.setEnd(node, m.index + m[0].length);
        (byType[e.type] ||= []).push(r);
        found.push({ range: r, entry: e });
      }
    }
  }
  ['character', 'location', 'object', 'lore', 'faction'].forEach(type => {
    const ranges = byType[type] || [];
    if (ranges.length) CSS.highlights.set('cx-' + type, new Highlight(...ranges));
    else CSS.highlights.delete('cx-' + type);
  });
  return found;
}

export function clearHighlights() {
  if (!('highlights' in CSS)) return;
  ['character', 'location', 'object', 'lore', 'faction'].forEach(t => CSS.highlights.delete('cx-' + t));
}
