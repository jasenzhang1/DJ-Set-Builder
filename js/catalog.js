// Catalog search: any artist or track, not just the curated crates.
//   Deezer  : full catalog search, artist pages and 30-second clips (no key).
//   Apple   : fallback track search if Deezer is unreachable (no key).
//   YouTube : remixes, edits and bootlegs that only exist there: the user's API key if set,
//             otherwise public Invidious/Piped mirrors. Pasted YouTube links need nothing.
const Catalog = (() => {
  const LS_YT = 'crate.ytSearchCache.v1';
  const LS_DATES = 'crate.trackDates.v1';
  const decode = (s) => { const el = document.createElement('textarea'); el.innerHTML = s || ''; return el.value; };

  function ytIdFrom(s) {
    const m = String(s || '').match(/(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/);
    return m ? m[1] : null;
  }

  // "ILLENIUM - Good Things Fall Apart (Official Video)" -> { artist, title }
  function splitYtTitle(rawTitle, channel) {
    const ch = String(channel || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
    const t = decode(rawTitle)
      .replace(/\s*[[(](official|lyric|lyrics|audio|video|visuali[sz]er|music video|hd|hq|4k)\b[^\])]*[\])]/ig, '')
      .replace(/\s+/g, ' ').trim();
    const m = t.match(/^(.+?)\s+[-–—|]\s+(.+)$/);
    return m ? { artist: m[1].trim(), title: m[2].trim() } : { artist: ch, title: t };
  }

  // Remixers named in a title join the artist credit (Store.creditRemixers).
  const credit = (t) => ({ ...t, artist: Store.creditRemixers(t.artist, t.title) });
  const ytTrack = (id, rawTitle, channel, art) => ({
    ...credit(splitYtTitle(rawTitle, channel)),
    ytId: id,
    channel: String(channel || '').replace(/\s*-\s*Topic$/i, ''),
    art: art || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    source: `https://www.youtube.com/watch?v=${id}`,
  });

  const dzTrack = (r) => ({
    title: r.title,
    // Artist top-track lists include every contributor; search results only the main artist (filled in later).
    artist: Store.creditRemixers(r.contributors ? Meta.deezerCredit(r.contributors, r.artist?.name || '') : (r.artist?.name || ''), r.title),
    credited: !!r.contributors,
    deezerId: r.id,
    isrc: r.isrc || '',
    album: r.album?.title || '',
    duration: r.duration,
    art: r.album?.cover_medium || r.album?.cover,
    source: r.link,
    _info: r.preview ? {
      provider: 'deezer', url: r.preview, link: r.link, art: r.album?.cover_medium,
      name: r.title, artist: r.artist?.name, ts: Date.now(),
    } : null,
  });

  async function deezer(path) {
    const data = await Player.jsonp(`https://api.deezer.com/${path}${path.includes('?') ? '&' : '?'}output=jsonp`);
    if (data?.error) throw new Error(`Deezer: ${data.error.message || 'error'}`);
    return data;
  }

  async function appleTracks(q) {
    const data = await Player.jsonp(`https://itunes.apple.com/search?media=music&entity=song&limit=25&term=${encodeURIComponent(q)}`);
    return (data.results || []).map((r) => ({
      title: r.trackName, artist: Store.creditRemixers(r.artistName, r.trackName), album: r.collectionName,
      duration: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : null,
      art: (r.artworkUrl100 || '').replace('100x100', '200x200'), source: r.trackViewUrl,
      _info: r.previewUrl ? { provider: 'apple', url: r.previewUrl, link: r.trackViewUrl, art: r.artworkUrl100, name: r.trackName, artist: r.artistName } : null,
    }));
  }

  // Artists + tracks for a query.
  async function search(q) {
    const [artists, tracks] = await Promise.allSettled([
      deezer(`search/artist?limit=8&q=${encodeURIComponent(q)}`),
      deezer(`search?limit=30&q=${encodeURIComponent(q)}`),
    ]);
    let list = tracks.status === 'fulfilled' ? (tracks.value.data || []).map(dzTrack) : null;
    if (!list) list = await appleTracks(q).catch(() => []);
    return {
      artists: artists.status === 'fulfilled' ? (artists.value.data || []).map((a) => ({
        id: a.id, name: a.name, fans: a.nb_fan, art: a.picture_medium, link: a.link,
      })) : [],
      tracks: list,
    };
  }

  // Exact-name artist lookups on Deezer, kept between visits: name key -> { id, fans } or null
  // (no artist has exactly that name). Accents, punctuation and "and"/"&" don't count.
  const nameKey = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\band\b/g, '').replace(/[^\p{L}\p{N}]+/gu, '') || String(s).trim().toLowerCase();
  const EXACT_KEY = 'crate.artistExact';
  let exact;
  try { exact = JSON.parse(localStorage.getItem(EXACT_KEY) || '{}'); } catch { exact = {}; }
  let saveTimer;
  const saveExact = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { try { localStorage.setItem(EXACT_KEY, JSON.stringify(exact)); } catch { /* full: keep in memory */ } }, 500);
  };
  // At most three lookups at a time, so a long library doesn't flood Deezer.
  let active = 0;
  const waiting = [];
  const slot = () => new Promise((r) => { if (active < 3) { active++; r(); } else waiting.push(r); });
  const release = () => { const next = waiting.shift(); if (next) next(); else active--; };
  const inflight = new Map();

  // The cached answer without asking Deezer: undefined if never looked up.
  const exactArtistCached = (name) => exact[nameKey(name)];
  function exactArtist(name) {
    const k = nameKey(name);
    if (k in exact) return Promise.resolve(exact[k]);
    if (!inflight.has(k)) {
      inflight.set(k, (async () => {
        await slot();
        try {
          const list = (await deezer(`search/artist?limit=10&q=${encodeURIComponent(name)}`)).data || [];
          const best = list.filter((a) => nameKey(a.name) === k).sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0))[0];
          exact[k] = best ? { id: best.id, fans: best.nb_fan || 0 } : null;
          saveExact();
          return exact[k];
        } finally { release(); inflight.delete(k); }
      })());
    }
    return inflight.get(k);
  }

  // The Deezer artist a credited name means: an exact name match (the most-followed one if
  // several share it), else Deezer's top hit.
  async function findArtist(name) {
    const hit = await exactArtist(name);
    if (hit) return hit.id;
    const list = (await deezer(`search/artist?limit=1&q=${encodeURIComponent(name)}`)).data || [];
    return list[0]?.id ?? null;
  }

  async function artistTop(id) {
    const [info, top] = await Promise.all([deezer(`artist/${id}`), deezer(`artist/${id}/top?limit=50`)]);
    return {
      artist: { id, name: info.name, fans: info.nb_fan, art: info.picture_medium, link: info.link, albums: info.nb_album },
      tracks: (top.data || []).map(dzTrack),
    };
  }

  // Every release on the artist's Deezer page (albums, EPs, singles, compilations), newest first.
  // Deezer often lists a release twice (explicit and clean); keep one of each.
  const TYPES = { album: 'Album', ep: 'EP', single: 'Single', compile: 'Compilation' };
  async function discography(id) {
    const all = [];
    for (let index = 0; index < 1000; index += 100) {
      const page = await deezer(`artist/${id}/albums?limit=100&index=${index}`);
      all.push(...(page.data || []));
      if (!page.next || !(page.data || []).length) break;
    }
    const seen = new Set();
    return all
      .map((a) => ({ id: a.id, title: a.title, type: TYPES[a.record_type] ? a.record_type : 'album', typeLabel: TYPES[a.record_type] || 'Album',
        date: a.release_date || '', art: a.cover_medium || a.cover || '', link: a.link }))
      .sort((a, b) => b.date.localeCompare(a.date))
      .filter((a) => { const k = `${a.title.toLowerCase().trim()}|${a.type}|${a.date}`; return !seen.has(k) && seen.add(k); });
  }
  // The artist's remixes of other people's songs. Deezer files these under the original artist,
  // so search "<name> remix" / "<name> edit" and keep tracks credited "(… <name> … Remix)" by someone else.
  // Search results carry no release date: each remix's track page supplies it.
  async function remixes(id, name) {
    const rx = new RegExp(`[\\[(][^\\])]*(?<![\\w])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])[^\\])]*\\b(?:remix|edit|flip|bootleg|rework|vip|refix|re-?edit)\\b`, 'i');
    const found = new Map();
    for (const q of [`${name} remix`, `${name} edit`]) {
      for (let index = 0; index < 300; index += 100) {
        const page = await deezer(`search?limit=100&index=${index}&q=${encodeURIComponent(q)}`).catch(() => null);
        for (const t of page?.data || []) {
          // Skip the artist's own tracks, including ones filed under a duplicate profile of the same name.
          if (String(t.artist?.id) === String(id) || (t.artist?.name || '').toLowerCase() === name.toLowerCase() || !rx.test(t.title)) continue;
          // The same remix often sits on a single and on a remix EP: keep the first.
          const k = `${t.artist?.name}|${t.title}`.toLowerCase();
          if (!found.has(k)) found.set(k, t);
        }
        if (!page?.next || !(page.data || []).length) break;
      }
    }
    const list = [...found.values()].slice(0, 150);
    // Deezer allows about 50 requests per 5 seconds: fetch 10 at a time, about a second apart,
    // and give the ones it turned away a second try. Dates never change, so they're kept.
    let dates = {};
    try { dates = JSON.parse(localStorage.getItem(LS_DATES) || '{}'); } catch { /* ignore */ }
    for (let attempt = 0; attempt < 2; attempt++) {
      const todo = list.filter((t) => !(t.id in dates));
      for (let i = 0; i < todo.length; i += 10) {
        if (i) await new Promise((r) => setTimeout(r, 1100));
        await Promise.all(todo.slice(i, i + 10).map((t) => deezer(`track/${t.id}`)
          .then((d) => { dates[t.id] = d.release_date || d.album?.release_date || ''; }).catch(() => {})));
      }
      if (!list.some((t) => !(t.id in dates))) break;
      await new Promise((r) => setTimeout(r, 5000));
    }
    const keys = Object.keys(dates);
    if (keys.length > 5000) keys.slice(0, keys.length - 5000).forEach((k) => delete dates[k]);
    try { localStorage.setItem(LS_DATES, JSON.stringify(dates)); } catch { /* full */ }
    return list.map((t) => ({
      id: `t${t.id}`, title: t.title, by: t.artist?.name || '', type: 'remix', typeLabel: 'Remix',
      date: dates[t.id] || '', art: t.album?.cover_medium || t.album?.cover || '', link: t.link, track: dzTrack(t),
    }));
  }

  async function releaseTracks(rel) {
    const data = await deezer(`album/${rel.id}/tracks?limit=100`);
    return (data.data || []).map((r) => dzTrack({ ...r, album: { title: rel.title, cover_medium: rel.art } }));
  }

  // Keyless YouTube search through public Invidious / Piped mirrors (they allow cross-origin requests).
  // Mirrors come and go: try the one that worked last, then race the rest, plus any the Invidious directory lists.
  const LS_MIRROR = 'crate.ytMirror.v1';
  const MIRRORS = [
    'inv:https://invidious.f5.si',
    'piped:https://api.piped.private.coffee',
    'inv:https://iv.melmac.space',
    'inv:https://invidious.privacyredirect.com',
    'inv:https://yt.artemislena.eu',
    'inv:https://invidious.jing.rocks',
    'piped:https://pipedapi.kavin.rocks',
  ];
  let directory = null;
  function mirrorList() {
    directory ||= fetch('https://api.invidious.io/instances.json?sort_by=health')
      .then((r) => r.json())
      .then((d) => d.filter(([, i]) => i.type === 'https' && i.api && i.cors).map(([, i]) => `inv:${i.uri.replace(/\/$/, '')}`))
      .catch(() => []);
    return directory.then((found) => [...new Set([...MIRRORS, ...found])]);
  }
  async function mirrorSearch(m, q) {
    const [kind, base] = [m.slice(0, m.indexOf(':')), m.slice(m.indexOf(':') + 1)];
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 7000);
    try {
      const url = kind === 'inv'
        ? `${base}/api/v1/search?type=video&q=${encodeURIComponent(q)}`
        : `${base}/search?filter=videos&q=${encodeURIComponent(q)}`;
      const res = await fetch(url, { signal: ctl.signal });
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      const list = kind === 'inv' ? data : data?.items;
      if (!Array.isArray(list)) throw new Error('bad response');
      const items = kind === 'inv'
        ? list.filter((v) => v.type === 'video' && v.videoId).map((v) => ytTrack(v.videoId, v.title, v.author))
        : list.filter((v) => v.type === 'stream' && v.url).map((v) => ytTrack(ytIdFrom(`https://www.youtube.com${v.url}`), v.title, v.uploaderName));
      return items.filter((t) => t.ytId).slice(0, 20);
    } finally { clearTimeout(timer); }
  }
  async function youtubeKeyless(q) {
    const last = localStorage.getItem(LS_MIRROR);
    if (last) {
      try { return await mirrorSearch(last, q); } catch { /* try the others */ }
    }
    const rest = (await mirrorList()).filter((m) => m !== last);
    try {
      return await Promise.any(rest.map((m) => mirrorSearch(m, q).then((items) => {
        try { localStorage.setItem(LS_MIRROR, m); } catch { /* ignore */ }
        return items;
      })));
    } catch {
      throw new Error('YouTube search is unreachable right now (the public mirrors are down). Try again later, add a YouTube API key in Connect, or paste a YouTube link.');
    }
  }

  // YouTube search: the user's API key if they have one (100 of 10,000 free daily units per search),
  // otherwise, or when the key's quota runs out, the public mirrors. Cached either way.
  async function youtube(q) {
    const key = Player.settings.ytKey;
    let cache = {};
    try { cache = JSON.parse(localStorage.getItem(LS_YT) || '{}'); } catch { /* ignore */ }
    const ck = q.toLowerCase().trim();
    if (cache[ck] && Date.now() - cache[ck].ts < 7 * 864e5) return cache[ck].items;
    let items = null;
    if (key) {
      try {
        const res = await fetch(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=20&q=${encodeURIComponent(q)}&key=${encodeURIComponent(key)}`);
        const data = await res.json();
        if (!res.ok) throw new Error(`YouTube: ${data.error?.message || res.status}`);
        items = (data.items || []).map((v) => ytTrack(v.id.videoId, v.snippet.title, v.snippet.channelTitle, v.snippet.thumbnails?.medium?.url));
      } catch { /* quota used up or key broken: fall back to the mirrors */ }
    }
    if (!items) items = await youtubeKeyless(q);
    cache[ck] = { ts: Date.now(), items };
    const keys = Object.keys(cache);
    if (keys.length > 200) keys.sort((a, b) => cache[a].ts - cache[b].ts).slice(0, keys.length - 200).forEach((k) => delete cache[k]);
    try { localStorage.setItem(LS_YT, JSON.stringify(cache)); } catch { /* full */ }
    return items;
  }

  // A pasted YouTube link: oEmbed gives title and channel, no key needed.
  async function youtubeLink(url) {
    const id = ytIdFrom(url);
    if (!id) return null;
    try {
      const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`);
      if (!res.ok) throw new Error(res.status);
      const d = await res.json();
      return ytTrack(id, d.title, d.author_name);
    } catch {
      return ytTrack(id, 'YouTube video', '');
    }
  }

  // Tracklists often censor titles: "Zeds Dead, GRiZ - Ec***** Of Soul". Find the artist's song whose title fits,
  // each * standing for one hidden letter ("Ecstasy Of Soul"), or a run of them for a whole word if nothing fits
  // letter for letter. Answers are kept between visits; '' means no song fits.
  const censored = (s) => /[\p{L}\p{N}]\*|\*[\p{L}\p{N}]|\*{2,}/u.test(String(s || ''));
  const UNC_KEY = 'crate.uncensor.v1';
  let unc;
  try { unc = JSON.parse(localStorage.getItem(UNC_KEY) || '{}'); } catch { unc = {}; }
  const fold = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[‘’`´]/g, "'").replace(/\s+/g, ' ').trim();
  function fits(censoredTitle, loose) {
    const esc = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    const body = fold(censoredTitle).split(/(\*+)/).map((p) => (!p.startsWith('*') ? esc(p)
      : loose ? "[\\p{L}\\p{N}']+" : `[\\p{L}\\p{N}]{${p.length}}`)).join('');
    return new RegExp(`^${body}$`, 'iu');
  }
  // The title as written, and without "(feat. ...)", the version tag or anything bracketed.
  const titleForms = (t) => [...new Set([t, t.replace(/\s*[([](feat|ft|with)\b[^)\]]*[)\]]/gi, ''), t.replace(/\s*[([][^)\]]*[)\]]/g, ''),
    t.replace(/\s+[-–—]\s+.*$/, '')].map(fold).filter(Boolean))];
  async function uncensor(artist, title) {
    if (!censored(title)) return null;
    const k = `${nameKey(artist)}|${fold(title).toLowerCase()}`;
    if (k in unc) return unc[k] || null;
    const names = String(artist || '').split(/\s*(?:,|&|\bx\b|\bfeat\.?|\bft\.?|\bvs\.?)\s*/i).map((s) => s.trim()).filter(Boolean);
    const keys = names.map(nameKey);
    const byThem = (t) => keys.some((n) => nameKey(t.artist).includes(n) || n.includes(nameKey(t.artist)));
    const visible = fold(title).split(' ').filter((w) => !w.includes('*')).join(' ');
    const pick = (list) => {
      const mine = list.filter(byThem);
      for (const loose of [false, true]) {
        const re = fits(title, loose);
        const hit = mine.find((t) => titleForms(t.title).some((f) => re.test(f)));
        if (hit) {
          // Keep what the tracklist wrote around the hidden word ("(VIP)"), with the hidden letters filled in.
          const f = titleForms(hit.title).find((x) => re.test(x));
          return f === fold(hit.title) ? hit.title : f;
        }
      }
      return null;
    };
    let found = null, failed = false;
    const tries = [
      () => search(`${names[0] || ''} ${visible}`.trim()).then((r) => r.tracks),
      async () => { const id = await findArtist(names[0]); return id ? (await artistTop(id)).tracks : []; },
      ...names.slice(1, 3).map((n) => () => search(`${n} ${visible}`.trim()).then((r) => r.tracks)),
    ];
    for (const tryIt of tries) {
      try { found = pick(await tryIt()); } catch { failed = true; }
      if (found) break;
    }
    if (found || !failed) { unc[k] = found || ''; try { localStorage.setItem(UNC_KEY, JSON.stringify(unc)); } catch { /* full */ } }
    return found;
  }

  return { nameKey, censored, uncensor, search, findArtist, exactArtist, exactArtistCached, artistTop, discography, remixes, releaseTracks, youtube, youtubeLink, ytIdFrom, ytTrack, dzTrack };
})();
