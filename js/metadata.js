// Track facts from reputable sources.
//   MusicBrainz (open, community-verified database): full artist credit, original release year and album,
//     matched exactly by ISRC (the recording's industry ID) where possible.
//   Deezer (label-supplied metadata): ISRC, contributors, label, genre, duration, and a BPM estimate from audio analysis.
//   Musical key has no reliable public source: it comes from Rekordbox (analysis or rekordbox.xml import).
const Meta = (() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const splitArtists = (a) => String(a || '').split(/,|&|×|\bx\b|\bfeat\.?|\bft\.?|\band\b|\bvs\.?|\bwith\b/i).map(norm).filter(Boolean);

  const dz = (path) => Player.jsonp(`https://api.deezer.com/${path}${path.includes('?') ? '&' : '?'}output=jsonp`)
    .then((d) => { if (d?.error) throw new Error(d.error.message || 'Deezer error'); return d; });

  // MusicBrainz allows about one request per second: queue them.
  let mbQueue = Promise.resolve();
  let mbLast = 0;
  function mb(path) {
    const run = async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const wait = mbLast + 1100 - Date.now();
        if (wait > 0) await sleep(wait);
        mbLast = Date.now();
        const res = await fetch(`https://musicbrainz.org/ws/2/${path}${path.includes('?') ? '&' : '?'}fmt=json`);
        if (res.status === 503 || res.status === 429) { await sleep(1500 * (attempt + 1)); continue; }
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`MusicBrainz ${res.status}`);
        return res.json();
      }
      throw new Error('MusicBrainz is busy, try again shortly');
    };
    const p = mbQueue.then(run);
    mbQueue = p.catch(() => {});
    return p;
  }

  // "Major Lazer, DJ Snake feat. MØ" from Deezer contributors.
  function deezerCredit(contributors, fallback) {
    const seen = new Set();
    const pick = (main) => (contributors || [])
      .filter((c) => (c.role === 'Main') === main && !seen.has(c.name) && seen.add(c.name)).map((c) => c.name);
    const main = pick(true);
    const feat = pick(false);
    if (!main.length) return fallback;
    return main.join(', ') + (feat.length ? ` feat. ${feat.join(', ')}` : '');
  }
  const mbCredit = (ac) => (ac || []).map((a) => `${a.name}${a.joinphrase || ''}`).join('').trim();

  // Find the track on Deezer when we don't already know its id.
  async function findDeezer(t) {
    const want = norm(t.title);
    const artists = splitArtists(t.artist);
    const q = `artist:"${splitArtists(t.artist)[0] || t.artist}" track:"${String(t.title).replace(/\(.*?\)|\[.*?\]/g, '').trim()}"`;
    let items = (await dz(`search?limit=15&q=${encodeURIComponent(q)}`)).data || [];
    if (!items.length) items = (await dz(`search?limit=15&q=${encodeURIComponent(`${t.artist} ${t.title}`)}`)).data || [];
    const scored = items.map((r) => {
      const got = norm(r.title);
      let s = got === want ? 5 : (got.includes(want) || want.includes(got)) ? 2 : -9;
      const ra = norm(r.artist?.name);
      s += artists.some((a) => ra.includes(a) || a.includes(ra)) ? 3 : -9;
      // Prefer the same version (remix name in brackets).
      const ver = (String(t.title).match(/\((.*?)\)/) || [])[1];
      const theirs = `${r.title_version || ''} ${(r.title.match(/\((.*?)\)/) || [])[1] || ''}`;
      if (ver) s += norm(theirs).includes(norm(ver)) ? 2 : -1;
      else if (/remix|edit|bootleg|vip|rework|dub|mix\b/i.test(theirs) && !/original|extended|radio/i.test(theirs)) s -= 4;
      return { r, s };
    }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || (b.r.rank || 0) - (a.r.rank || 0));
    return scored[0]?.r || null;
  }

  // Facts about one recording from MusicBrainz: by ISRC first, then by title + artist search.
  async function fromMusicBrainz(t, isrc) {
    let recs = [];
    if (isrc) {
      const d = await mb(`isrc/${encodeURIComponent(isrc)}?inc=artist-credits`);
      recs = d?.recordings || [];
    }
    if (!recs.length) {
      const title = String(t.title).replace(/\(.*?\)|\[.*?\]/g, '').replace(/"/g, '').trim();
      const artist = (splitArtists(t.artist)[0] || t.artist).replace(/"/g, '');
      const d = await mb(`recording?limit=10&query=${encodeURIComponent(`recording:"${title}" AND artist:"${artist}"`)}`);
      recs = (d?.recordings || []).filter((r) => (r.score ?? 100) >= 90);
    }
    const want = norm(t.title);
    recs = recs.filter((r) => { const g = norm(r.title); return g === want || g.includes(want) || want.includes(g); });
    if (!recs.length) return null;
    // Earliest release of this recording is the original (later dates are reissues and compilations).
    const dated = recs.filter((r) => r['first-release-date']).sort((a, b) => a['first-release-date'].localeCompare(b['first-release-date']));
    const first = dated[0] || recs[0];
    // ISRC lookups don't list releases: fetch them for the original recording.
    let rels = first.releases;
    if (!rels) rels = (await mb(`recording/${first.id}?inc=releases+release-groups`))?.releases || [];
    const releases = rels
      .filter((r) => r.date && (!r.status || r.status === 'Official'))
      .sort((a, b) => a.date.localeCompare(b.date));
    const album = releases.find((r) => r['release-group']?.['primary-type'] === 'Album' && !(r['release-group']?.['secondary-types'] || []).length)
      || releases[0];
    return {
      mbid: first.id,
      credit: mbCredit(first['artist-credit']),
      creditCount: (first['artist-credit'] || []).length,
      year: first['first-release-date'] ? Number(first['first-release-date'].slice(0, 4)) : null,
      album: album?.title || '',
    };
  }

  // Look a track up. Returns only facts that were found, and where each came from.
  async function lookup(t) {
    const out = { sources: {} };
    let d = null;
    try {
      d = t.deezerId ? await dz(`track/${t.deezerId}`) : null;
      if (!d) { const hit = await findDeezer(t); if (hit) d = await dz(`track/${hit.id}`); }
    } catch (e) { console.warn('Deezer lookup failed', e); }

    let album = null;
    if (d) {
      out.deezerId = d.id;
      out.isrc = d.isrc || '';
      out.duration = d.duration || null;
      out.preview = d.preview || '';
      if (d.bpm > 0) { out.bpm = Math.round(d.bpm * 10) / 10; out.sources.bpm = 'Deezer audio analysis (estimate)'; }
      out.artist = deezerCredit(d.contributors, d.artist?.name);
      out.sources.artist = 'Deezer';
      out.album = d.album?.title || '';
      out.sources.album = 'Deezer';
      if (d.release_date && d.release_date !== '0000-00-00') { out.year = Number(d.release_date.slice(0, 4)); out.sources.year = 'Deezer'; }
      try { album = d.album?.id ? await dz(`album/${d.album.id}`) : null; } catch { /* optional */ }
      if (album?.label) { out.label = album.label; out.sources.label = 'Deezer (label metadata)'; }
      const g = album?.genres?.data?.[0]?.name;
      if (g) { out.genre = g; out.sources.genre = 'Deezer'; }
    }

    try {
      const m = await fromMusicBrainz(t, out.isrc || t.isrc);
      if (m) {
        out.mbid = m.mbid;
        if (m.year) { out.year = m.year; out.sources.year = 'MusicBrainz (original release)'; }
        if (m.album) { out.album = m.album; out.sources.album = 'MusicBrainz'; }
        const dzCount = d?.contributors ? new Set(d.contributors.map((c) => c.name)).size : 0;
        if (m.credit && m.creditCount >= dzCount) { out.artist = m.credit; out.sources.artist = 'MusicBrainz'; }
        out.verified = { by: 'MusicBrainz', mbid: m.mbid, at: new Date().toISOString().slice(0, 10) };
      }
    } catch (e) { console.warn('MusicBrainz lookup failed', e); }

    if (!d && !out.mbid) return null;
    return out;
  }

  // Turn lookup results into a library patch. Fills blanks; never overwrites what the user or Rekordbox set.
  function patchFor(track, m) {
    const p = {};
    const blank = (v) => v === null || v === undefined || v === '' || v === 0;
    // A verified MusicBrainz fact may replace one that only came from Deezer, never one typed in or from Rekordbox.
    const weaker = (f) => (track.sources?.[f] || '').startsWith('Deezer') && (m.sources?.[f] || '').startsWith('MusicBrainz');
    for (const f of ['album', 'year', 'genre', 'label', 'duration', 'isrc', 'deezerId', 'mbid']) {
      if (!blank(m[f]) && (blank(track[f]) || weaker(f))) p[f] = m[f];
    }
    if (m.bpm && blank(track.bpm)) { p.bpm = m.bpm; p.bpmSource = 'deezer'; }
    // A fuller credit replaces a partial one (it must still contain every artist the track already lists).
    if (m.artist && m.artist !== track.artist) {
      const have = splitArtists(track.artist);
      const got = splitArtists(m.artist);
      if (got.length > have.length && have.every((a) => got.some((g) => g === a || g.includes(a) || a.includes(g)))) p.artist = m.artist;
    }
    if (m.verified) p.verified = m.verified;
    const kept = Object.fromEntries(Object.entries(m.sources || {}).filter(([f]) => f in p || (f === 'bpm' && p.bpm)));
    p.sources = { ...(track.sources || {}), ...kept };
    return p;
  }

  // Sources a better value may replace (never something typed in or from Rekordbox).
  const soft = (src) => !src || src === 'estimate' || src === 'deezer';

  // Look a library track up: MusicBrainz + Deezer facts, then BPM and key from GetSongBPM (if connected),
  // then estimate whatever is still missing from the preview clip.
  async function enrich(track) {
    const m = await lookup(track);
    const p = m ? patchFor(track, m) : {};
    let cur = { ...track, ...p };
    if (GetSong.enabled && (soft(cur.bpmSource) || !cur.bpm || !cur.key || cur.keySource === 'estimate')
      && cur.keySource !== 'manual' && cur.keySource !== 'rekordbox') {
      try {
        const g = await GetSong.lookup(cur);
        const sources = { ...(p.sources || track.sources || {}) };
        if (g?.bpm && (!cur.bpm || soft(cur.bpmSource))) { p.bpm = g.bpm; p.bpmSource = 'getsongbpm'; sources.bpm = 'GetSongBPM'; }
        if (g?.key && (!cur.key || cur.keySource === 'estimate' || !cur.keySource)) { p.key = g.key; p.keySource = 'getsongbpm'; sources.key = 'GetSongBPM'; }
        if (g?.album && !cur.album) { p.album = g.album; sources.album = 'GetSongBPM'; }
        if (g?.year && !cur.year) { p.year = g.year; sources.year = 'GetSongBPM'; }
        if (g?.url) p.getsongUrl = g.url;
        p.sources = sources;
        p.gsbChecked = new Date().toISOString().slice(0, 10);
      } catch (e) { console.warn(e); if (/rejected/.test(e.message)) throw e; }
      cur = { ...track, ...p };
    }
    if (m?.preview && (!cur.key || !cur.bpm)) {
      try {
        const a = await Analyze.preview(m.preview);
        const est = 'an estimate from the 30-second preview';
        if (!cur.key && a.key) { p.key = a.key; p.keySource = 'estimate'; p.sources = { ...(p.sources || track.sources || {}), key: est }; }
        if (!cur.bpm && a.bpm) { p.bpm = a.bpm; p.bpmSource = 'estimate'; p.sources = { ...(p.sources || track.sources || {}), bpm: est }; }
      } catch (e) { console.warn('Preview analysis failed', e); }
    }
    p.lookedUp = new Date().toISOString().slice(0, 10);
    Store.updateTrack(track.id, p);
    return m ? p : null;
  }

  // Full credits for a batch of Deezer search results (search results carry only the main artist).
  const creditCache = new Map();
  async function credits(items) {
    const todo = items.filter((t) => t.deezerId && !t.credited);
    for (let i = 0; i < todo.length; i += 8) {
      await Promise.all(todo.slice(i, i + 8).map(async (t) => {
        try {
          let c = creditCache.get(t.deezerId);
          if (!c) { const d = await dz(`track/${t.deezerId}`); c = deezerCredit(d.contributors, t.artist); creditCache.set(t.deezerId, c); }
          t.artist = Store.creditRemixers(c, t.title);
        } catch { /* keep the main artist */ }
        t.credited = true;
      }));
    }
  }

  return { lookup, enrich, patchFor, credits, deezerCredit };
})();
