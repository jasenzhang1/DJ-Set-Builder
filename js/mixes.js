// DJ sets and their tracklists, from MixesDB (mixesdb.com), a community wiki of DJ mixes.
// Its MediaWiki API can be read straight from the browser. 1001tracklists has no API and refuses
// apps, so the app links to it, and reads tracklists you copy from it yourself (parsePasted).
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

  // Just the newest sets in a category (sets sort by the date their title starts with).
  async function newestIn(name, n = 25) {
    const j = await api({ action: 'query', generator: 'categorymembers', gcmtitle: `Category:${name}`, gcmnamespace: 0, gcmsort: 'sortkey', gcmdir: 'desc', gcmlimit: n, prop: 'info' });
    return (j.query?.pages || []).map(toItem).sort(newestFirst);
  }

  // Sets that name an artist in their title or tracklist, newest pages first.
  async function mentioning(name, n = 40) {
    const j = await api({ action: 'query', list: 'search', srsearch: `"${name.replace(/"/g, '')}"`, srnamespace: 0, srsort: 'create_timestamp_desc', srlimit: n, srprop: 'size' });
    return (j.query?.search || []).map(toItem);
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

  // "[03]" minutes, "[1:02:03]", "[63:20]", "[0?]" or "~3:30" (about), "[??]" (unknown).
  function parseTime(raw) {
    let s = raw.trim();
    if (!/\d/.test(s)) return { time: null, approx: true };
    const approx = s.includes('?') || s.startsWith('~');
    s = s.replace(/^~\s*/, '');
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
    const tm = s.match(/^\[([\d:?]+)\]\s*/) || s.match(/^\(([\d:?]+)\)\s*/) || s.match(/^(~?\s*\d{1,2}:\d{2}(?::\d{2})?)\s+/);
    if (tm) { ({ time, approx } = parseTime(tm[1])); s = s.slice(tm[0].length); }
    s = s.replace(/^\d{1,3}[.)]\s+/, '');
    let label = '';
    const lm = s.match(/\s*\[([^\]]*)\]\s*$/);
    if (lm) { label = lm[1].trim(); s = s.slice(0, lm.index).trim(); }
    if (!s) return null;
    if (/^\?+$/.test(s) || /^(id|unknown)$/i.test(s)) return { time, approx, artist: '', title: '', label, unknown: true, raw: s };
    const dash = s.search(/\s[-–—]\s/);
    if (dash < 0) return { time, approx, artist: '', title: s, label, unknown: false, raw: s };
    // "K-Pop x EDM Intro w/ ODESZA - A Moment Apart": an intro or edit built on a song; the song's artist is after "w/".
    const artist = s.slice(0, dash).trim().replace(/^.*\sw\/\s+/i, '');
    // A trailing "*" marks an edit or mashup in many tracklists ("Ghost*"); it isn't part of the title.
    const title = s.slice(dash + 3).trim().replace(/\s*(?<!\*)\*$/, '');
    const unknown = /^(\?+|id)$/i.test(title) || /^(\?+|id)$/i.test(artist);
    return { time, approx, artist, title, label, unknown, raw: s };
  }

  // The songs inside a mashup, so each can be previewed and saved on its own.
  //   "A vs. B - X vs. Y (DJ Mashup)" -> A - X, B - Y
  //   "A - X vs. B - Y"               -> A - X, B - Y  (parsed as artist "A", title "X vs. B - Y")
  //   "A - X x B - Y x C - Z"         -> A - X, B - Y, C - Z
  // "A vs. B - X" is a collaboration credit, not a mashup: only a "vs." in the title splits. " x " also names
  // collaborations ("Song x Song" can be one title), so it splits only when every song after it names its artist.
  const VS = /\s+vs\.?\s+/i;
  const X = /\s+[x×]\s+/i;
  function mashupParts(t) {
    if (!t || t.unknown) return [];
    const title0 = String(t.title || '').replace(/\s*(?<!\*)\*$/, '');
    let titles = [];
    if (VS.test(title0)) titles = title0.split(VS).map((x) => x.trim()).filter(Boolean);
    else if (X.test(title0)) {
      titles = title0.split(X).map((x) => x.trim()).filter(Boolean);
      if (!titles.slice(1).every((x) => /\s[-–—]\s/.test(x))) return [];
    }
    if (titles.length < 2) return [];
    const artists = String(t.artist || '').split(VS).map((x) => x.trim()).filter(Boolean);
    const paired = artists.length === titles.length;
    const parts = titles.map((x, i) => {
      // Tags that describe the mashup itself, not one of its songs.
      const title = x.replace(/\s*[([][^)\]]*\b(mash ?up|bootleg mix|blend)\b[^)\]]*[)\]]/gi, '').replace(/\s*(?<!\*)\*$/, '').trim();
      const own = title.match(/^(.+?)\s[-–—]\s(.+)$/); // "B - Y": the part names its own artist
      if (own) return { artist: own[1].trim(), title: own[2].trim() };
      return { artist: paired ? artists[i] : (i === 0 || !artists.length ? artists[0] || t.artist : t.artist), title };
    }).filter((x) => x.artist && x.title && !/^(id|\?+)$/i.test(x.title) && !/^(id|\?+)$/i.test(x.artist));
    return parts; // one known song is still worth showing when the other side is an ID
  }

  // Censored titles ("Ec***** Of Soul") filled in from the artist's songs ("Ecstasy Of Soul"), in a plain track or
  // any song of a mashup line. Changes the tracks in place; resolves to how many titles were filled in.
  async function fillCensored(tracks, keep = () => true) {
    const jobs = [];
    for (const t of tracks || []) {
      if (!t || t.unknown || !Catalog.censored(t.title)) continue;
      const parts = mashupParts(t);
      for (const p of parts.length ? parts : [{ artist: t.artist, title: t.title }]) {
        if (!Catalog.censored(p.title)) continue;
        jobs.push(Catalog.uncensor(p.artist, p.title).then((real) => {
          if (!real || !keep() || !t.title.includes(p.title)) return 0;
          t.title = t.title.replace(p.title, real);
          return 1;
        }).catch(() => 0));
      }
    }
    return (await Promise.all(jobs)).reduce((a, b) => a + b, 0);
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

  // Several sets at once, tracklists included (up to 50 titles).
  async function pages(titles) {
    if (!titles.length) return [];
    const j = await api({ action: 'query', titles: titles.join('|'), redirects: 1, prop: 'revisions|categories', rvprop: 'content', rvslots: 'main', cllimit: 'max', clshow: '!hidden' });
    return (j.query?.pages || []).filter((p) => !p.missing && p.revisions)
      .map((p) => parsePage(p.title, p.revisions[0].slots?.main?.content || '', (p.categories || []).map((c) => c.title.replace(/^Category:/, ''))));
  }

  // ---- a tracklist you copied from a page (1001tracklists or anywhere) ----
  // Copied text often puts the cue time, track number, "Artist - Title" and label on separate lines,
  // mixed with button text. Times attach to the next track; a capitalised line right after a track is its label.
  const TIME = /^\[?(~?\s*\d{1,2}:\d{2}(?::\d{2})?)\]?$/;
  const NOISE = /^(save|play|buy|download|share|more|less|show|hide|edit|report|track ?id|id request|tracklist|media|links?|comments?|login|log in|sign up|\d+\s*(likes?|views?|comments?|plays?|tracks?)?|[-–—•·|]+)$/i;
  const looksLikeLabel = (l) => {
    const letters = l.replace(/[^A-Za-zÀ-ÿ]/g, '');
    return letters.length >= 2 && l.length <= 60 && !/\s[-–—]\s/.test(l) && letters.replace(/[^A-ZÀ-Þ]/g, '').length / letters.length >= 0.6;
  };

  // From a 1001tracklists link: ".../tracklist/2k9vq3w1/fisher-kineticfield-edc-las-vegas-united-states-2024-05-18.html"
  function fromTracklistUrl(url) {
    const m = (url || '').match(/1001tracklists\.com\/tracklist\/[^/]+\/([^/?#]+?)(?:\.html)?(?:[?#].*)?$/i);
    if (!m) return null;
    const slug = decodeURIComponent(m[1]);
    const date = slug.match(/(\d{4}-\d{2}-\d{2})$/)?.[1] || '';
    const words = slug.replace(/-?\d{4}-\d{2}-\d{2}$/, '').split('-').filter(Boolean);
    return { date, title: words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') };
  }

  function parsePasted(text, url = '') {
    const lines = text.split(/\r?\n/).map((l) => l.replace(/ /g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
    const tracks = [];
    let header = null;
    let pendingTime = null;
    let last = null; // the track just read, waiting for its label
    // Do times come before their track (the usual) or after it?
    const firstTime = lines.findIndex((l) => TIME.test(l));
    const firstTrack = lines.findIndex((l) => /\s[-–—]\s/.test(l) && !/ @ /.test(l));
    const timesAfter = firstTime > -1 && firstTrack > -1 && firstTrack < firstTime;
    let lastTrack = null;
    for (const raw of lines) {
      const tm = raw.match(TIME);
      if (tm) {
        const pt = parseTime(tm[1]);
        if (timesAfter) { if (lastTrack && lastTrack.time == null) { lastTrack.time = pt.time; lastTrack.approx = pt.approx; } }
        else pendingTime = pt;
        last = null;
        continue;
      }
      if (/^\d{1,3}\.?$/.test(raw) || NOISE.test(raw)) continue;
      // The title line: "FISHER @ kineticFIELD, EDC Las Vegas, United States 2024-05-18".
      if (!tracks.length && !header && / @ /.test(raw) && !/^w\//i.test(raw)) { header = raw; continue; }
      const layered = /^(w\/|with\s)/i.test(raw);
      let line = raw.replace(/^(w\/|with\s)\s*/i, '');
      line = line.replace(/^\d{1,3}[.)]?\s+(?=\S)/, '');
      const t = parseTrackLine(line);
      const isTrack = t && (t.unknown || (t.artist && t.title)) && /\s[-–—]\s/.test(line);
      if (isTrack) {
        if (t.time == null && pendingTime) { t.time = pendingTime.time; t.approx = pendingTime.approx; }
        pendingTime = null;
        t.layered = layered && tracks.length > 0;
        t.part = '';
        tracks.push(t);
        last = t;
        lastTrack = t;
        continue;
      }
      if (last && !last.label && looksLikeLabel(raw)) { last.label = raw; last = null; continue; }
      last = null;
    }
    const fromUrl = fromTracklistUrl(url);
    let dj = '', event = '', date = fromUrl?.date || '';
    if (header) {
      date = header.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1] || date;
      const h = header.replace(/\b\d{4}-\d{2}-\d{2}\b/, '').replace(/\s*[-–|]\s*1001\s*tracklists.*$/i, '').trim();
      const at = h.indexOf(' @ ');
      dj = h.slice(0, at).trim();
      event = h.slice(at + 3).trim();
    } else if (fromUrl) {
      event = fromUrl.title;
    }
    return { dj, event, date, tracks };
  }

  // ---- festivals and other events ----
  // Short names people search by, and the MixesDB category they mean.
  const ALIASES = {
    edc: 'Electric Daisy Carnival',
    umf: 'Ultra Music Festival', ultra: 'Ultra Music Festival',
    ezoo: 'Electric Zoo', 'e zoo': 'Electric Zoo', ade: 'Amsterdam Dance Event', tml: 'Tomorrowland',
    coachella: 'Coachella Festival', crssd: 'CRSSD Festival', 'hard summer': 'Hard Summer Music Festival',
    'day trip': 'Day Trip Festival', demf: 'Movement', 'movement detroit': 'Movement', 'beyond': 'Beyond Wonderland',
  };

  // "EDC Las Vegas 2024" -> category "Electric Daisy Carnival", place "Las Vegas", year "2024".
  // The longest leading phrase that names a category wins; the words after it narrow the results.
  async function resolve(q) {
    const words = q.trim().split(/\s+/).slice(0, 6);
    const tries = words.map((_, i) => {
      const head = words.slice(0, words.length - i).join(' ');
      return { head, rest: words.slice(words.length - i).join(' '), name: ALIASES[head.toLowerCase()] || head };
    });
    const found = await Promise.all(tries.map((t) => findCategories(t.name).catch(() => [])));
    for (let i = 0; i < tries.length; i++) {
      const exact = found[i].find((c) => c.toLowerCase() === tries[i].name.toLowerCase());
      if (exact) return { cats: found[i], cat: exact, head: tries[i].head, rest: tries[i].rest };
    }
    return { cats: found[0], cat: found[0][0] || '', head: q.trim(), rest: '' };
  }

  // Where a set was played: the stage before the event's name and the city after it.
  // "circuitGROUNDS, Electric Daisy Carnival, Las Vegas" -> stage circuitGROUNDS, city Las Vegas.
  function placeOf(item, cat) {
    const segs = item.event.replace(/\s*\([^)]*\)?/g, '').split(/,\s*/);
    const names = [cat, ...Object.keys(ALIASES).filter((k) => ALIASES[k] === cat && !k.includes(' '))].map((n) => n.toLowerCase());
    const first = cat.toLowerCase().split(' ').slice(0, 2).join(' ');
    const i = segs.findIndex((x) => { const l = x.toLowerCase(); return names.some((n) => l.includes(n)) || l.startsWith(first); });
    if (i < 0) return null;
    let stage = segs.slice(0, i).join(', ');
    const own = segs[i].split(/\s+[-–]\s+/);
    if (!stage && own.length > 1) stage = own.slice(1).join(' - ');
    const city = segs.slice(i + 1).join(', ').replace(/\s*\([^)]*\)\s*/g, ' ').trim();
    return { stage, city };
  }

  // A category is an event (festival, club night, series) when many different DJs played at it.
  function asEvent(items, cat) {
    const played = items.map((x) => ({ ...x, place: placeOf(x, cat) })).filter((x) => x.place && x.date);
    const djs = new Set(played.map((x) => x.dj.toLowerCase()));
    if (played.length < 6 || djs.size < 5 || played.length < items.length * 0.4) return null;
    // Sets with no city join that year's main edition (most festivals list the city only sometimes).
    const mainCity = new Map();
    for (const x of played) {
      if (!x.place.city) continue;
      const y = x.date.slice(0, 4);
      const c = mainCity.get(y) || {};
      c[x.place.city] = (c[x.place.city] || 0) + 1;
      mainCity.set(y, c);
    }
    for (const x of played) {
      if (x.place.city) continue;
      const c = mainCity.get(x.date.slice(0, 4));
      if (c) x.place.city = Object.entries(c).sort((a, b) => b[1] - a[1])[0][0];
    }
    const editions = new Map();
    for (const x of played) {
      const year = x.date.slice(0, 4);
      const key = `${year}|${x.place.city}`;
      if (!editions.has(key)) editions.set(key, { key, year, city: x.place.city, sets: [] });
      editions.get(key).sets.push(x);
    }
    return { cat, sets: played, editions: [...editions.values()].sort((a, b) => b.year.localeCompare(a.year) || b.sets.length - a.sets.length) };
  }

  // ---- YouTube: festivals post full sets there, often with a tracklist in the description ----
  async function yt(path, params, key) {
    const u = new URL(`https://www.googleapis.com/youtube/v3/${path}`);
    for (const [k, v] of Object.entries({ ...params, key })) u.searchParams.set(k, v);
    const res = await fetch(u);
    const j = await res.json();
    if (!res.ok) throw new Error(`YouTube: ${j.error?.message || res.status}`);
    return j;
  }
  const decode = (s) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

  // "JOHN SUMMIT LIVE @ EDC LAS VEGAS 2025 | KINETICFIELD STAGE" -> John Summit, kineticFIELD.
  function ytAct(title, festWords) {
    const fest = new RegExp(festWords.filter((w) => w.length > 2).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') || '^$', 'i');
    const t = decode(title).replace(/[【\[][^】\]]*[】\]]/g, ' ').replace(/\s+/g, ' ').trim();
    const parts = t.split(/\s+(?:@|-|–|—|\||live at|live @|live from|live in|at)\s+|:\s+|\s+\|\s*/i).filter(Boolean);
    let act = parts.length > 1 && fest.test(parts[0]) ? parts[1] : parts[0];
    act = (act || '').replace(/\([^)]*\)/g, ' ').replace(/\b(live|full set|full|dj set|set|hd|4k|official|stream|livestream)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    if (!act || act.length > 48 || fest.test(act) || /\b(19|20)\d{2}\b/.test(act)) return null;
    const stage = t.match(/\b([a-z]*(?:field|grounds|meadow|bloom|garden|beach|park|dome|stage|tent|arena))\b/i)?.[1] || '';
    return { act, stage: /^stage$/i.test(stage) ? '' : stage };
  }

  // Full sets from one edition of a festival on YouTube.
  async function ytEdition(phrase, year, key) {
    const j = await yt('search', {
      part: 'snippet', type: 'video', maxResults: 50, videoDuration: 'long', q: `${phrase} ${year} set`,
      publishedAfter: `${year}-01-01T00:00:00Z`, publishedBefore: `${Number(year) + 1}-03-01T00:00:00Z`,
    }, key);
    const words = phrase.toLowerCase().split(/\s+/);
    const seen = new Set();
    return (j.items || []).map((v) => {
      const title = decode(v.snippet.title);
      if (!words.some((w) => w.length > 2 && title.toLowerCase().includes(w))) return null;
      const a = ytAct(title, words);
      if (!a || seen.has(a.act.toLowerCase())) return null;
      seen.add(a.act.toLowerCase());
      return { ...a, id: v.id.videoId, title, channel: v.snippet.channelTitle, date: v.snippet.publishedAt.slice(0, 10) };
    }).filter(Boolean);
  }

  // A tracklist in a video description: "00:00 Artist - Title", "[1:02:03] Artist - Title", "1. Artist - Title 12:30".
  function parseDescription(text) {
    const out = [];
    for (const raw of text.split(/\r?\n/)) {
      const l = raw.trim();
      let m = l.match(/^[[(]?(\d{1,2}:\d{2}(?::\d{2})?)[\])]?\s*[-–—|:.]?\s*(.+)$/);
      let time, rest;
      if (m) { time = m[1]; rest = m[2]; }
      else if ((m = l.match(/^(?:\d{1,3}[.)]\s*)?(.+?)\s*[-–—|([]*\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*[)\]]?$/))) { rest = m[1]; time = m[2]; }
      else continue;
      rest = rest.replace(/^\d{1,3}[.)]\s+/, '');
      if (!/\s[-–—]\s/.test(rest) && !/^(id|\?+)$/i.test(rest)) continue;
      const t = parseTrackLine(`[${time}] ${rest}`);
      if (t) out.push({ ...t, layered: false, part: '' });
    }
    return out.length >= 3 ? out : [];
  }

  function isoDuration(d) {
    const m = (d || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
    if (!m) return '';
    const [h, mi, se] = [m[1], m[2], m[3]].map((x) => Number(x || 0));
    return `${h}:${String(mi).padStart(2, '0')}:${String(se).padStart(2, '0')}`;
  }

  // One YouTube set, shaped like a MixesDB set.
  async function ytSet(id, key, hint = {}) {
    const j = await yt('videos', { part: 'snippet,contentDetails', id }, key);
    const v = j.items?.[0];
    if (!v) throw new Error('That video is no longer on YouTube');
    const title = decode(v.snippet.title);
    const tracks = parseDescription(v.snippet.description || '');
    return {
      title, dj: hint.act || title, event: hint.event || v.snippet.channelTitle, date: v.snippet.publishedAt.slice(0, 10),
      url: `https://www.youtube.com/watch?v=${id}`, players: [{ kind: 'youtube', id, url: `https://www.youtube.com/watch?v=${id}` }],
      tracks, status: tracks.length ? 'from the video description' : '', genres: [], duration: isoDuration(v.contentDetails?.duration),
      source: 'youtube',
    };
  }

  return { parsePasted, mashupParts, fillCensored, fromTracklistUrl, players, resolve, asEvent, placeOf, ytEdition, ytSet, parseDescription, ytAct, ALIASES, findCategories, category, fullText, newestIn, mentioning, latest, page, pages, parsePage, parseTitle, parseTrackLine, pageUrl, tracklistsSearch, MIN_SIZE };
})();
if (typeof module !== 'undefined') module.exports = Mixes;
