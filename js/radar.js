// Radar: new artists ranked from your own library. Plain arithmetic in this browser, no AI and no tokens.
//   1. Taste    : every artist you save or follow gets a weight from your ratings, plays, tags, sets and how recent it is.
//   2. Two maps : Deezer's "related artists" of your top artists, and who real DJs play beside them (MixesDB tracklists).
//   3. Rank     : artists you don't have, by how many of yours point to them, favouring small ones with new music.
//   4. Check    : BPM and key from the preview, and which of your own tracks it mixes with.
// "Not for me" and earlier picks are kept in Store.state.radar (synced), so each run learns and brings new names.
const Radar = (() => {
  const CACHE = 'crate.radar.v1';
  const GRAPH = 'crate.radarGraph.v1';
  const GRAPH_DAYS = 14;
  const SEEDS = 40;      // top artists whose related artists are read
  const SET_SEEDS = 14;  // top artists whose recent DJ-set appearances are read
  const SHORTLIST = 36;
  const PICKS = 20;
  const REACH = {
    // Deezer counts run low for club music: James Hype has 34K, Cloonee's peers 1K to 20K.
    under: { label: 'Underground (under 2K on Deezer)', max: 2e3 },
    rising: { label: 'Rising (under 15K on Deezer)', max: 1.5e4 },
    any: { label: 'Any size', max: Infinity },
  };

  const DAY = 864e5;
  const today = () => new Date().toLocaleDateString('en-CA');
  const age = (d) => Math.max(0, (Date.now() - new Date(d).getTime()) / DAY) || 0;
  const key = (s) => Catalog.nameKey(s);
  const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full */ } };

  // ---------- 1. taste ----------
  const HARD = /\s*,\s*|\s*;\s*|\s+(?:feat\.?|ft\.?|featuring|vs\.?|x|×|b2b)\s+/i;
  const SOFT = /\s+(?:&|and|with)\s+/i;
  const people = (credit) => String(credit || '').split(HARD).map((s) => s.trim()).filter(Boolean);

  function trackWeight(t, inSets) {
    const rating = [1, 0.2, 0.5, 1, 1.6, 2.2][Math.round(t.rating || 0)] ?? 1;
    return rating
      * (t.owned ? 1.25 : 1)
      * (1 + 0.15 * Math.min(4, Math.log2(1 + (t.playCount || 0))))
      * (t.tags?.length ? 1.15 : 1)
      * (inSets.has(t.id) ? 1.3 : 1)
      * (0.6 + 0.8 * 2 ** (-(t.addedAt ? age(t.addedAt) : 365) / 90));
  }

  // -> Map(name key -> { name, w }), strongest first. With a tag, only tracks carrying it count.
  function tasteOf(state, tag = '') {
    const inSets = new Set((state.sets || []).flatMap((s) => s.trackIds || []));
    const out = new Map();
    const add = (name, w) => {
      const k = key(name);
      if (!k) return;
      const a = out.get(k) || { name, w: 0 };
      a.w += w;
      out.set(k, a);
    };
    for (const t of state.tracks || []) {
      if (tag && !(t.tags || []).includes(tag)) continue;
      const w = trackWeight(t, inSets);
      const remixers = Store.remixersIn(t.title).map(key);
      // On a remix, the remixer made the sound; the original artist counts for less.
      people(t.artist).forEach((n, i) => add(n, w * (remixers.length ? (remixers.includes(key(n)) ? 1 : 0.3) : i ? 0.6 : 1)));
    }
    if (!tag) {
      for (const x of state.taste?.items || []) if (x.track && x.kind === 'like') people(x.track.artist).forEach((n) => add(n, 1));
    }
    // The tenth track by someone says less than the first.
    for (const a of out.values()) a.w **= 0.7;
    if (!tag) for (const f of state.follows || []) add(f.name, 1.5);
    // Artists whose suggestions you keep turning down lead less.
    const misses = {};
    for (const s of Object.values(state.radar?.skips || {})) for (const k of s.seeds || []) misses[k] = (misses[k] || 0) + 1;
    for (const [k, a] of out) a.w /= 1 + 0.15 * (misses[k] || 0);
    return new Map([...out].sort((a, b) => b[1].w - a[1].w));
  }

  // Everyone already in the library, followed, or disliked: never suggested. Groups count whole and by member.
  function knownArtists(state) {
    const out = new Set();
    const add = (credit) => { for (const n of people(credit)) { out.add(key(n)); n.split(SOFT).forEach((p) => out.add(key(p))); } };
    (state.tracks || []).forEach((t) => add(t.artist));
    (state.follows || []).forEach((f) => add(f.name));
    (state.taste?.items || []).forEach((x) => { if (x.track && x.kind === 'dislike') add(x.track.artist); });
    return out;
  }

  // ---------- 2. the two maps ----------
  // Deezer turns away more than 50 requests per 5 seconds: start at most 8 a second, and retry once.
  let nextSlot = 0;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function dz(path, retry = true) {
    const at = Math.max(Date.now(), nextSlot);
    nextSlot = at + 125;
    await wait(at - Date.now());
    const d = await Player.jsonp(`https://api.deezer.com/${path}${path.includes('?') ? '&' : '?'}output=jsonp`).catch((e) => ({ error: { message: e.message } }));
    if (!d.error) return d;
    if (retry && d.error.code !== 800) { await wait(2500); return dz(path, false); } // 800: no such artist
    throw new Error(`Deezer: ${d.error.message || 'error'}`);
  }
  // Run fn over a list a few at a time. Failures come back as null.
  async function pool(list, n, fn) {
    const out = new Array(list.length).fill(null);
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
      while (i < list.length) { const j = i++; try { out[j] = await fn(list[j], j); } catch (e) { console.warn('Radar:', e.message); } }
    }));
    return out;
  }

  // Deezer artists for the strongest names. "A & B" is one act if Deezer has it with a real following, else two people.
  async function resolveSeeds(taste, follows) {
    const ids = new Map(follows.map((f) => [key(f.name), f.id]));
    const found = await pool([...taste.values()].slice(0, SEEDS + 10), 3, async (a) => {
      const k = key(a.name);
      if (ids.has(k)) return [{ ...a, id: ids.get(k) }];
      const hit = await Catalog.exactArtist(a.name);
      const parts = a.name.split(SOFT);
      if (hit && (parts.length === 1 || hit.fans > 1000)) return [{ ...a, id: hit.id }];
      if (parts.length === 1) return [];
      const each = await Promise.all(parts.map((p) => Catalog.exactArtist(p)));
      return parts.flatMap((name, i) => (each[i] ? [{ name, w: a.w * 0.8, id: each[i].id }] : []));
    });
    const seeds = new Map();
    for (const s of found.flat().filter(Boolean)) {
      const had = seeds.get(String(s.id));
      if (had) had.w += s.w; else seeds.set(String(s.id), { ...s, key: key(s.name) });
    }
    return [...seeds.values()].sort((a, b) => b.w - a.w).slice(0, SEEDS);
  }

  async function relatedOf(seeds) {
    const graph = read(GRAPH) || {};
    for (const [id, g] of Object.entries(graph)) if (age(g.at) > GRAPH_DAYS) delete graph[id];
    await pool(seeds.filter((s) => !graph[s.id]), 5, async (s) => {
      const d = await dz(`artist/${s.id}/related?limit=20`);
      graph[s.id] = { at: today(), r: (d.data || []).map((a) => [a.id, a.name, a.nb_fan || 0]) };
    });
    write(GRAPH, graph);
    return graph;
  }

  // The newest sets on MixesDB that mention an artist, with their tracklists: one request per artist.
  async function setsWith(name) {
    const u = new URL('https://www.mixesdb.com/w/api.php');
    const q = { action: 'query', format: 'json', formatversion: 2, origin: '*', generator: 'search', gsrsearch: `"${name.replace(/"/g, '')}"`,
      gsrsort: 'create_timestamp_desc', gsrlimit: 25, prop: 'revisions', rvprop: 'content', rvslots: 'main' };
    for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
    const res = await fetch(u);
    if (!res.ok) throw new Error(`MixesDB ${res.status}`);
    return ((await res.json()).query?.pages || [])
      .map((p) => Mixes.parsePage(p.title, p.revisions?.[0]?.slots?.main?.content || ''))
      .filter((s) => s.tracks.length > 4 && s.date && age(s.date.replace(/-[X?]{2}/g, '-01')) < 540);
  }

  // ---------- 3. rank ----------
  // Who made the sound of a tracklist line: the remixer of a remix, otherwise the credited artists.
  const makers = (t) => {
    const remixers = Store.remixersIn(t.title);
    return (remixers.length ? remixers : people(t.artist)).filter((n) => !/^(id|\?+|unknown|various( artists)?|va)$/i.test(n));
  };

  // For each unknown artist: which of your artists they were played beside, in which sets, and the track played most.
  function fromSets(sets, taste, known) {
    const cands = new Map();
    const close = [];
    for (const s of sets) {
      const line = s.tracks.filter((t) => !t.unknown && t.artist && t.title && !Mixes.mashupParts(t).length)
        .map((t) => ({ t, who: makers(t).flatMap((n) => [n, ...n.split(SOFT)]).map((n) => [key(n), n]) }));
      const mine = line.map((x) => x.who.map(([k]) => (taste.has(k) ? { k, w: taste.get(k).w } : null)).filter(Boolean).sort((a, b) => b.w - a.w)[0] || null);
      const hits = new Set(mine.filter(Boolean).map((m) => m.k));
      if (!hits.size) continue; // the name was only mentioned
      close.push({ title: s.title, dj: s.dj, event: s.event, date: s.date, hits: hits.size, of: line.length, names: [...hits].slice(0, 4).map((k) => taste.get(k).name) });
      const fresh = 2 ** (-age(s.date.replace(/-[X?]{2}/g, '-01')) / 365);
      line.forEach((x, i) => {
        if (mine[i] || x.who.some(([k]) => known.has(k))) return;
        let score = 0, best = null;
        for (let d = 1; d <= 3; d++) for (const j of [i - d, i + d]) {
          if (!mine[j]) continue;
          const c = mine[j].w / d;
          score += c;
          if (!best || c > best.c) best = { c, k: mine[j].k, title: line[j].t.title, artist: line[j].t.artist };
        }
        if (!best) return;
        for (const n of makers(x.t)) {
          const k = key(n);
          if (!cands.has(k)) cands.set(k, { name: n, score: 0, seeds: new Map(), sets: new Set(), tracks: new Map(), beside: null });
          const c = cands.get(k);
          c.score += score * fresh;
          c.sets.add(s.title);
          c.seeds.set(best.k, (c.seeds.get(best.k) || 0) + best.c);
          if (!c.beside || best.c > c.beside.c) c.beside = { ...best, dj: s.dj, set: s.title };
          const tk = Store.titleKey(x.t.title);
          const tr = c.tracks.get(tk) || { artist: x.t.artist, title: x.t.title, label: x.t.label, n: 0 };
          tr.n++;
          tr.label ||= x.t.label;
          c.tracks.set(tk, tr);
        }
      });
    }
    close.sort((a, b) => b.hits - a.hits || b.hits / b.of - a.hits / a.of || b.date.localeCompare(a.date));
    return { cands, close };
  }

  // Both maps together. Each is scaled to its own best, and being on both counts extra.
  function rank({ seeds, graph, setCands, known, radar = {}, reach = 'rising' }) {
    const all = new Map();
    const get = (k, name) => { if (!all.has(k)) all.set(k, { key: k, name, rel: 0, set: 0, seeds: new Map() }); return all.get(k); };
    for (const s of seeds) (graph[s.id]?.r || []).forEach(([id, name, fans], i) => {
      const k = key(name);
      if (known.has(k)) return;
      const c = get(k, name);
      if (c.id && c.id !== id && c.fans >= fans) return; // another artist with the same name
      Object.assign(c, { id, fans });
      const v = s.w * (1 - i / 25);
      c.rel += v;
      c.seeds.set(s.key, (c.seeds.get(s.key) || 0) + v);
    });
    for (const [k, x] of setCands) {
      if (known.has(k)) continue;
      const c = get(k, x.name);
      c.set = x.score * (1 + 0.3 * Math.log2(x.sets.size));
      c.from = x;
      for (const [sk, v] of x.seeds) c.seeds.set(sk, (c.seeds.get(sk) || 0) + v);
    }
    const list = [...all.values()];
    const top = (f) => Math.max(1e-9, ...list.map((c) => c[f]));
    const maxRel = top('rel'), maxSet = top('set');
    for (const c of list) {
      const r = c.rel / maxRel, s = c.set / maxSet;
      c.score = (r + s + 1.5 * Math.sqrt(r * s)) * (1 + 0.25 * Math.log2(c.seeds.size));
      // Shown on earlier days and not acted on: make room for someone else.
      c.score *= 0.7 ** (radar.shown?.[c.key]?.n || 0);
      c.lead = [...c.seeds].sort((a, b) => b[1] - a[1]).map(([k]) => k);
    }
    const max = (REACH[reach] || REACH.rising).max;
    return list.filter((c) => !radar.skips?.[c.key] && (c.fans === undefined || c.fans <= max)).sort((a, b) => b.score - a.score);
  }

  // No more than two picks led by the same artist of yours, while there are others to show.
  function spread(list, n) {
    const led = {};
    const out = [], rest = [];
    for (const c of list) {
      const k = c.lead[0];
      if ((led[k] || 0) < 2) { led[k] = (led[k] || 0) + 1; out.push(c); } else rest.push(c);
    }
    return [...out, ...rest].slice(0, n);
  }

  // ---------- 4. the song to hear, and what it mixes with ----------
  const RECENT = 240;
  async function songFor(c) {
    const [info, albums] = await Promise.all([dz(`artist/${c.id}`), dz(`artist/${c.id}/albums?limit=50`).catch(() => ({ data: [] }))]);
    c.art = info.picture_medium || '';
    c.fans = info.nb_fan ?? c.fans;
    const out = (albums.data || []).filter((a) => a.release_date && a.release_date <= today() && a.record_type !== 'compile')
      .sort((a, b) => b.release_date.localeCompare(a.release_date));
    c.latest = out[0]?.release_date || '';
    const isTheirs = (r) => key(r.artist?.name || '') === c.key || Store.remixersIn(r.title).map(key).includes(c.key);
    // Best: the track DJs are playing.
    for (const t of c.from ? [...c.from.tracks.values()].sort((a, b) => b.n - a.n).slice(0, 2) : []) {
      const bare = t.title.replace(/\s*\((original|extended|club)( mix)?\)/i, '');
      const d = await dz(`search?limit=10&q=${encodeURIComponent(`${people(t.artist)[0]} ${bare}`)}`).catch(() => null);
      const hit = (d?.data || []).find((r) => Store.titleKey(r.title) === Store.titleKey(t.title) && (isTheirs(r) || key(r.artist?.name || '') === key(people(t.artist)[0] || '')));
      if (hit) return { ...Catalog.dzTrack(hit), label: t.label || '', pick: 'played' };
    }
    // Next: their newest release. Otherwise their biggest song.
    if (out[0] && age(out[0].release_date) < RECENT) {
      const d = await dz(`album/${out[0].id}/tracks?limit=3`).catch(() => null);
      const hit = d?.data?.[0];
      if (hit) return { ...Catalog.dzTrack({ ...hit, album: { title: out[0].title, cover_medium: out[0].cover_medium } }), pick: 'new' };
    }
    const hit = (await dz(`artist/${c.id}/top?limit=1`)).data?.[0];
    return hit ? { ...Catalog.dzTrack(hit), pick: 'top' } : null;
  }

  // Your tracks within 3% of the tempo and next to it on the Camelot wheel, favourites first.
  function mixesWith(t, tracks) {
    if (!t.bpm || !t.key) return [];
    return tracks.map((x) => ({ x, d: x.bpm && x.key ? Camelot.distance(t.key, x.key) : null, gap: Math.abs(x.bpm - t.bpm) / t.bpm }))
      .filter((m) => m.d !== null && m.d <= 1 && m.gap <= 0.03)
      .sort((a, b) => a.d - b.d || (b.x.rating || 0) - (a.x.rating || 0) || a.gap - b.gap)
      .map(({ x }) => ({ title: x.title, artist: x.artist, bpm: x.bpm, key: x.key }));
  }

  // ---------- a run ----------
  async function run({ tag = '', reach = 'rising' } = {}, onProgress = () => {}) {
    const state = Store.state;
    const taste = tasteOf(state, tag);
    if (!taste.size) throw new Error(tag ? `No tracks are tagged “${tag}” yet.` : 'Save some tracks or follow a few artists first: Radar works from those.');
    const known = knownArtists(state);
    onProgress('Weighing your artists…');
    const seeds = await resolveSeeds(taste, state.follows || []);
    onProgress(`Reading who's related to your top ${seeds.length} artists…`);
    const graph = await relatedOf(seeds);
    onProgress('Reading what DJs play beside them…');
    const top = [...taste.values()].slice(0, SET_SEEDS);
    const found = await pool(top, 3, (a) => setsWith(a.name));
    const sets = new Map((state.savedMixes || []).filter((m) => m.tracks?.length && m.date).map((m) => [m.title, m]));
    for (const s of found.flat()) if (s && !sets.has(s.title)) sets.set(s.title, s);
    const { cands, close } = fromSets([...sets.values()], taste, known);
    if (!seeds.some((s) => graph[s.id]) && !cands.size) throw new Error('Deezer and MixesDB didn\'t answer. Try again in a minute.');

    const args = { seeds, graph, setCands: cands, known, radar: state.radar, reach };
    let list = rank(args);
    // Names seen only in tracklists need a Deezer page: for their size, and for something to play.
    await pool(list.slice(0, SHORTLIST * 2).filter((c) => !c.id), 3, async (c) => {
      const hit = await Catalog.exactArtist(c.name);
      if (hit) Object.assign(c, hit);
    });
    list = list.filter((c) => c.id && c.fans <= REACH[reach].max).slice(0, SHORTLIST);

    let done = 0;
    await pool(list, 4, async (c) => {
      c.track = await songFor(c);
      onProgress(`Finding a song to start with… ${++done} of ${list.length}`);
      // Upcoming means active: new music counts for them, a long silence against.
      const quiet = c.latest ? age(c.latest) : 999;
      c.score *= quiet < 120 ? 1.25 : quiet > 540 ? 0.5 : 1;
    });
    const songs = new Set();
    list = list.filter((c) => c.track && !Store.findByFingerprint(c.track) && !songs.has(c.track.deezerId) && songs.add(c.track.deezerId))
      .sort((a, b) => b.score - a.score);
    const picks = spread(list, PICKS);

    done = 0;
    await pool(picks, 2, async (c) => {
      onProgress(`Checking BPM and key… ${++done} of ${picks.length}`);
      const url = c.track._info?.url;
      if (!url) return;
      const a = await Analyze.preview(url);
      Object.assign(c.track, { bpm: a.bpm || null, key: a.key ? Camelot.normalize(a.key) : '', bpmSource: a.bpm ? 'estimate' : '', keySource: a.key ? 'estimate' : '' });
    });

    const nameOf = (k) => taste.get(k)?.name || seeds.find((s) => s.key === k)?.name || '';
    const labels = new Set((state.tracks || []).map((t) => key(t.label || '')).filter(Boolean));
    const best = picks[0]?.score || 1;
    const result = {
      at: new Date().toISOString(), day: today(), tag, reach,
      stats: { artists: taste.size, sets: close.length, candidates: cands.size + seeds.reduce((n, s) => n + (graph[s.id]?.r.length || 0), 0) },
      picks: picks.map((c) => ({
        key: c.key, id: c.id, name: c.name, fans: c.fans, art: c.art, latest: c.latest,
        match: Math.max(1, Math.round((100 * c.score) / best)),
        because: c.lead.map(nameOf).filter(Boolean).slice(0, 3), more: Math.max(0, c.lead.length - 3), seeds: c.lead.slice(0, 5),
        sets: c.from?.sets.size || 0,
        beside: c.from?.beside ? { title: c.from.beside.title, artist: c.from.beside.artist, dj: c.from.beside.dj, set: c.from.beside.set } : null,
        label: c.track.label && labels.has(key(c.track.label)) ? c.track.label : '',
        mixes: mixesWith(c.track, state.tracks || []).slice(0, 2), track: c.track,
      })).sort((a, b) => b.match - a.match),
      close: close.slice(0, 5),
    };
    write(CACHE, result);
    Store.radarShown(result.picks.map((p) => p.key), result.day);
    return result;
  }

  return { run, REACH, tasteOf, knownArtists, fromSets, rank, spread, mixesWith, get cached() { return read(CACHE); } };
})();
