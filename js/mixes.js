// DJ sets and their tracklists, from MixesDB (mixesdb.com), a community wiki of DJ mixes.
// Its MediaWiki API can be read straight from the browser. 1001tracklists has no API and refuses
// apps, so the app only links to its search.
const Mixes = (() => {
  const API = 'https://www.mixesdb.com/w/api.php';
  const SITE = 'https://www.mixesdb.com/w/';
  const pageUrl = (title) => SITE + encodeURIComponent(title.replace(/ /g, '_')).replace(/%2F/g, '/').replace(/%3A/g, ':');
  const tracklistsSearch = (q) => `https://www.1001tracklists.com/search/result.php?main_search=${encodeURIComponent(q)}`;
  // Below this size a page holds little more than a player: no tracklist yet.
  const MIN_SIZE = 600;

  async function api(params) {
    const u = new URL(API);
    for (const [k, v] of Object.entries({ format: 'json', formatversion: 2, origin: '*', ...params })) u.searchParams.set(k, v);
    const res = await fetch(u);
    if (!res.ok) throw new Error(`MixesDB didn't answer (${res.status}). Try again in a minute.`);
    const j = await res.json();
    if (j.error) throw new Error(`MixesDB: ${j.error.info}`);
    return j;
  }

  // "2024-11-08 - FISHER @ kineticFIELD, Electric Daisy Carnival, Orlando"
  // "2026-12-14 - Nora En Pure - Purified 538"
  function parseTitle(title) {
    const m = title.match(/^(\d{4}(?:-[\dX?]{2}){0,2})\s+-\s+(.*)$/);
    if (!m) return { title, date: '', dj: '', event: title };
    const rest = m[2];
    const at = rest.indexOf(' @ ');
    const dash = rest.indexOf(' - ');
    let dj = rest, event = '';
    if (at >= 0 && (dash < 0 || at < dash)) { dj = rest.slice(0, at); event = rest.slice(at + 3); }
    else if (dash >= 0) { dj = rest.slice(0, dash); event = rest.slice(dash + 3); }
    return { title, date: m[1], dj: dj.trim(), event: event.trim() };
  }

  const toItem = (p) => ({ ...parseTitle(p.title), pageid: p.pageid, size: p.length ?? p.size ?? 0, url: pageUrl(p.title) });
  const newestFirst = (a, b) => b.title.localeCompare(a.title);

  // Categories: every set page is filed under its DJs, event, venue, radio show and genres.
  async function findCategories(q) {
    const j = await api({ action: 'query', list: 'search', srnamespace: 14, srlimit: 8, srprop: 'size', srsearch: q });
    return (j.query?.search || []).map((x) => x.title.replace(/^Category:/, ''));
  }

  // All sets in a category, newest first.
  async function category(name) {
    const pages = [];
    let cont = {};
    for (let i = 0; i < 6; i++) {
      const j = await api({ action: 'query', generator: 'categorymembers', gcmtitle: `Category:${name}`, gcmnamespace: 0, gcmlimit: 500, prop: 'info', ...cont });
      pages.push(...(j.query?.pages || []));
      if (!j.continue) break;
      cont = j.continue;
    }
    return pages.map(toItem).sort(newestFirst);
  }

  // Sets whose page mentions the words anywhere, tracklists included (to find who played a track).
  async function fullText(q) {
    const j = await api({ action: 'query', list: 'search', srsearch: q, srlimit: 50, srprop: 'size' });
    return (j.query?.search || []).map(toItem);
  }

  // The newest sets added, by date in the title.
  async function latest() {
    const today = new Date().toISOString().slice(0, 10);
    const j = await api({ action: 'query', generator: 'allpages', gapdir: 'descending', gapfrom: `${today}~`, gaplimit: 120, prop: 'info' });
    return (j.query?.pages || []).map(toItem).filter((x) => x.date).sort(newestFirst);
  }

  // ---- one set: its tracklist and recording ----
  // Wiki markup to plain text.
  function plain(s) {
    return s
      .replace(/<ref[^>]*\/>|<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1')
      .replace(/\[https?:\/\/\S+\s+([^\]]+)\]/g, '$1')
      .replace(/\{\{[^{}]*\}\}/g, '')
      .replace(/'''?/g, '')
      .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // "[03]" minutes, "[1:02:03]", "[63:20]", "[0?]" (about), "[??]" (unknown).
  function parseTime(raw) {
    const s = raw.trim();
    if (!/\d/.test(s)) return { time: null, approx: true };
    const approx = s.includes('?');
    const parts = s.replace(/\?/g, '0').split(':').map((x) => Number(x));
    if (parts.some((n) => Number.isNaN(n))) return { time: null, approx: true };
    let sec;
    if (parts.length === 1) sec = parts[0] * 60;
    else if (parts.length === 2) sec = parts[0] * 60 + parts[1];
    else sec = parts[0] * 3600 + parts[1] * 60 + parts[2];
    return { time: sec, approx };
  }

  // One tracklist line: "# [06] FISHER Feat. Kita Alexander - Atmosphere [Catch & Release]".
  function parseTrackLine(line) {
    let s = plain(line.replace(/^[#*:]+\s*/, ''));
    if (!s) return null;
    let time = null, approx = false;
    const tm = s.match(/^\[([\d:?]+)\]\s*/) || s.match(/^\(([\d:?]+)\)\s*/) || s.match(/^(\d{1,2}:\d{2}(?::\d{2})?)\s+/);
    if (tm) { ({ time, approx } = parseTime(tm[1])); s = s.slice(tm[0].length); }
    s = s.replace(/^\d{1,3}[.)]\s+/, '');
    let label = '';
    const lm = s.match(/\s*\[([^\]]*)\]\s*$/);
    if (lm) { label = lm[1].trim(); s = s.slice(0, lm.index).trim(); }
    if (!s) return null;
    if (/^\?+$/.test(s) || /^(id|unknown)$/i.test(s)) return { time, approx, artist: '', title: '', label, unknown: true, raw: s };
    const dash = s.search(/\s[-–—]\s/);
    if (dash < 0) return { time, approx, artist: '', title: s, label, unknown: false, raw: s };
    const artist = s.slice(0, dash).trim();
    const title = s.slice(dash + 3).trim();
    const unknown = /^\?+$/.test(title) || /^\?+$/.test(artist);
    return { time, approx, artist, title, label, unknown, raw: s };
  }

  // Recordings in {{Player}} templates and links: YouTube, SoundCloud, Mixcloud.
  function players(text) {
    const out = [];
    const seen = new Set();
    const add = (p) => { if (!seen.has(p.url)) { seen.add(p.url); out.push(p); } };
    for (const m of text.matchAll(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^\s|}\]]*&)?v=|embed\/|live\/))([\w-]{11})/g)) {
      add({ kind: 'youtube', id: m[1], url: `https://www.youtube.com/watch?v=${m[1]}` });
    }
    for (const m of text.matchAll(/https?:\/\/(?:www\.|m\.)?soundcloud\.com\/[^\s|}\]<]+/g)) {
      add({ kind: 'soundcloud', url: m[0].replace(/[.,)]+$/, '') });
    }
    for (const m of text.matchAll(/https?:\/\/(?:www\.)?mixcloud\.com\/[^\s|}\]<]+/g)) {
      const url = m[0].replace(/[.,)]+$/, '').replace(/\/?$/, '/');
      add({ kind: 'mixcloud', url, feed: new URL(url).pathname });
    }
    return out;
  }

  function parsePage(title, wikitext, categories = []) {
    const info = parseTitle(title);
    const lines = wikitext.split(/\r?\n/);
    const start = lines.findIndex((l) => /^==+\s*Tracklist\s*==+/i.test(l.trim()));
    const tracks = [];
    let part = '';
    if (start >= 0) {
      for (let i = start + 1; i < lines.length; i++) {
        const l = lines[i].trim();
        const h = l.match(/^(==+)\s*(.*?)\s*\1$/);
        if (h) {
          if (h[1].length <= 2) break; // the next main section
          part = plain(h[2]);
          continue;
        }
        if (!/^[#*]/.test(l)) continue;
        // "#:" or "##" lines are layered over the track before (played together).
        const layered = /^(#[:#*]|\*[*:])/.test(l);
        const t = parseTrackLine(l);
        if (!t) continue;
        t.layered = layered;
        t.part = part;
        tracks.push(t);
      }
    }
    const cats = categories.map((c) => (typeof c === 'string' ? c : c.category).replace(/_/g, ' '));
    const status = cats.find((c) => /^Tracklist: /.test(c))?.replace('Tracklist: ', '') || '';
    const genres = cats.filter((c) => GENRES.has(c));
    const dur = wikitext.match(/\|\s*(\d{1,2}:\d{2}:\d{2})\s*\n/)?.[1] || '';
    return { ...info, url: pageUrl(title), players: players(wikitext), tracks, status, genres, duration: dur, categories: cats };
  }

  const GENRES = new Set(['House', 'Tech House', 'Deep House', 'Progressive House', 'Techno', 'Minimal', 'Trance', 'Progressive Trance',
    'Drum & Bass', 'Dubstep', 'Breaks', 'Electro', 'Electro House', 'Disco', 'Nu Disco', 'Afro House', 'Melodic Techno', 'Hard Techno',
    'Bass', 'UK Garage', 'Garage', 'Hip Hop', 'EDM', 'Big Room', 'Hardstyle', 'Ambient', 'Downtempo', 'Pop', 'Funk', 'Jungle', 'Acid House']);

  const pageCache = new Map();
  async function page(title) {
    if (pageCache.has(title)) return pageCache.get(title);
    const j = await api({ action: 'parse', page: title, prop: 'wikitext|categories', redirects: 1 });
    const set = parsePage(j.parse.title, j.parse.wikitext, j.parse.categories || []);
    set.pageid = j.parse.pageid;
    pageCache.set(title, set);
    return set;
  }

  return { findCategories, category, fullText, latest, page, parsePage, parseTitle, parseTrackLine, pageUrl, tracklistsSearch, MIN_SIZE };
})();
if (typeof module !== 'undefined') module.exports = Mixes;
