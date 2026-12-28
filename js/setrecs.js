// DJ Sets tab: which followed artists are DJs, their newest sets, and sets picked from the ones you rated.
// Everything is worked out in this browser from MixesDB data. No AI and no tokens.
const SetRecs = (() => {
  const DJ_CACHE = 'crate.djCheck.v1';
  const REC_CACHE = 'crate.setRecs.v1';
  const DJ_DAYS = 30;
  const REC_DAYS = 3;
  const DAY = 864e5;
  const PICKS = 24;
  const key = (s) => Catalog.nameKey(s);
  const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full */ } };
  const daysOld = (d) => Math.max(0, (Date.now() - new Date(String(d).replace(/-[X?]{2}/g, '-01')).getTime()) / DAY) || 0;

  // A few requests at a time. Failed ones come back as null.
  async function pool(list, n, fn) {
    const out = new Array(list.length).fill(null);
    let i = 0, failed = 0;
    await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
      while (i < list.length) { const j = i++; try { out[j] = await fn(list[j]); } catch (e) { failed++; console.warn('Sets:', e.message); } }
    }));
    if (list.length && failed === list.length) throw new Error('MixesDB didn\'t answer. Try again in a minute.');
    return out;
  }

  // "Tiësto, Above & Beyond b2b MK" -> each name, with "A & B" also split in two.
  function names(dj) {
    const whole = String(dj || '').replace(/\([^)]*\)/g, ' ').split(/\s*,\s*|\s+(?:b2b|vs\.?)\s+/i).map((x) => x.trim()).filter(Boolean);
    return [...new Set(whole.flatMap((x) => [x, ...x.split(/\s+&\s+/)]))].filter((x) => !/^(va|various( artists)?|unknown( dj)?)$/i.test(x));
  }
  const djKeys = (dj) => [...new Set(names(dj).map(key))];

  // ---------- who is a DJ ----------
  // MixesDB files sets under their DJs, but bands have pages too (concerts, promo mixes, one guest mix years ago).
  // A DJ is someone billed on several real sets in recent years.
  const RECENT_YEARS = 8;
  const MIN_SETS = 3;
  const notASet = (title) => /\b(promo mix|live pa|headline set)\b/i.test(title);
  function looksLikeDj(name, sets) {
    const k = key(name);
    const from = new Date().getFullYear() - RECENT_YEARS;
    return sets.filter((x) => Number(x.date.slice(0, 4)) >= from && !notASet(x.title) && djKeys(x.dj).includes(k)).length >= MIN_SETS;
  }

  const categoryOf = async (name) => (await Mixes.findCategories(name)).find((c) => key(c) === key(name)) || '';

  let djs = read(DJ_CACHE) || {};
  let checking = null;
  let retryAt = 0;
  const checked = (a) => djs[a.id] && daysOld(djs[a.id].at) < DJ_DAYS;
  // Your own choice wins over the check.
  const isDj = (a) => Store.djMark(a.id) ?? !!djs[a.id]?.dj;
  const needsCheck = (follows) => follows.some((a) => !checked(a));

  // Looks up the followed artists not checked yet. Resolves to true if anything was learned.
  function check(follows) {
    if (checking) return checking;
    const todo = follows.filter((a) => !checked(a));
    if (!todo.length || Date.now() < retryAt) return Promise.resolve(false);
    checking = pool(todo, 3, async (a) => {
      const cat = await categoryOf(a.name);
      const sets = cat ? await Mixes.newestIn(cat, 40) : [];
      djs[a.id] = { dj: looksLikeDj(a.name, sets), cat, at: new Date().toISOString() };
      return true;
    }).then((r) => { if (r.includes(null)) retryAt = Date.now() + 5 * 60e3; return true; })
      .catch(() => { retryAt = Date.now() + 5 * 60e3; return false; })
      .finally(() => { write(DJ_CACHE, djs); checking = null; });
    return checking;
  }

  // ---------- the newest sets by DJs you care about ----------
  async function latestBy(people) {
    const lists = await pool(people, 4, async (a) => {
      const cat = djs[a.id]?.cat || await categoryOf(a.name);
      return cat ? Mixes.newestIn(cat, 12) : [];
    });
    const seen = new Map();
    for (const x of lists.flat()) if (x && x.date && daysOld(x.date) < 365 && !notASet(x.title)) seen.set(x.url, x);
    return [...seen.values()].sort((a, b) => b.date.localeCompare(a.date));
  }

  // ---------- recommendations ----------
  const STAR_WEIGHT = [0, -1, -0.5, 0.25, 0.7, 1];
  const ratingSig = (rated) => rated.map((r) => `${r.url}=${r.stars}`).sort().join('|');

  // Who made the sound of each line: remixers of a remix, otherwise the credited artists. key -> name
  function artistsOf(tracks) {
    const out = new Map();
    for (const t of tracks || []) {
      if (t.unknown) continue;
      const songs = Mixes.mashupParts(t);
      for (const s of songs.length ? songs : [t]) {
        const remixers = Store.remixersIn(s.title);
        const who = remixers.length ? remixers : String(s.artist || '').split(/\s*[,;]\s*|\s+(?:&|feat\.?|ft\.?|featuring|vs\.?|x|b2b)\s+/i);
        for (const n of who) if (n.trim() && !/^(id|\?+|unknown|various( artists)?|va)$/i.test(n.trim())) out.set(key(n), n.trim());
      }
    }
    return out;
  }

  // MixesDB files a set under its year, DJs, genres and upkeep labels; what remains is the festival, club or show.
  function eventsOf(set) {
    const own = new Set(djKeys(set.dj));
    return (set.categories || []).filter((c) => !/^\d{4}$|^(tracklist|artwork|file)\b|players?$|^(youtube|soundcloud|mixcloud|promo mix|live pa|podcast|radio)$/i.test(c)
      && !(set.genres || []).includes(c) && !own.has(key(c)));
  }

  const featuresOf = (set) => ({ djs: djKeys(set.dj), events: eventsOf(set), genres: set.genres || [], artists: artistsOf(set.tracks) });

  // What the ratings add up to. `rated`: [{ stars, dj, title, f }]
  function profile(rated) {
    const p = { djs: new Map(), events: new Map(), genres: new Map(), artists: new Map() };
    for (const r of rated) {
      const w = STAR_WEIGHT[r.stars] || 0;
      const add = (m, k, v, name) => {
        const e = m.get(k) || { name, w: 0, best: null };
        e.w += v;
        if (v > 0 && (!e.best || r.stars > e.best.stars)) e.best = r;
        m.set(k, e);
      };
      for (const n of names(r.dj)) add(p.djs, key(n), w, n);
      for (const e of r.f.events) add(p.events, e, w, e);
      for (const g of r.f.genres) add(p.genres, g, w, g);
      const share = 1 / Math.sqrt(r.f.artists.size || 1); // a long tracklist shouldn't outweigh a short one
      for (const [k, name] of r.f.artists) add(p.artists, k, w * share, name);
    }
    return p;
  }

  const best = (m, n) => [...m.values()].filter((x) => x.w > 0).sort((a, b) => b.w - a.w).slice(0, n);

  // Scores sets against the profile. Rare shared artists say more than ones every DJ plays.
  function score(sets, p) {
    const rows = sets.map((set) => ({ set, f: featuresOf(set) }));
    const df = new Map();
    for (const r of rows) for (const k of r.f.artists.keys()) df.set(k, (df.get(k) || 0) + 1);
    const top = (m) => Math.max(1e-9, ...[...m.values()].map((x) => Math.abs(x.w)));
    const maxDj = top(p.djs), maxEv = top(p.events), maxGe = top(p.genres);
    const strongest = (m, keys) => keys.map((k) => m.get(k)).filter(Boolean).sort((a, b) => Math.abs(b.w) - Math.abs(a.w))[0];
    for (const r of rows) {
      let sum = 0;
      const shared = [];
      for (const k of r.f.artists.keys()) {
        const a = p.artists.get(k);
        if (!a) continue;
        const v = a.w * Math.log(1 + rows.length / df.get(k));
        sum += v;
        if (v > 0 && !r.f.djs.includes(k)) shared.push({ name: a.name, v });
      }
      r.music = sum / Math.sqrt(r.f.artists.size || 1);
      r.shared = shared.sort((a, b) => b.v - a.v).map((x) => x.name);
      r.dj = strongest(p.djs, r.f.djs);
      r.event = strongest(p.events, r.f.events);
      r.genre = strongest(p.genres, r.f.genres);
    }
    const maxMusic = Math.max(1e-9, ...rows.map((r) => Math.abs(r.music)));
    for (const r of rows) {
      r.score = 3 * (r.music / maxMusic) + 1.2 * ((r.dj?.w || 0) / maxDj) + 0.5 * ((r.event?.w || 0) / maxEv)
        + 0.7 * ((r.genre?.w || 0) / maxGe) + 0.4 * 2 ** (-daysOld(r.set.date) / 730);
    }
    return rows.sort((a, b) => b.score - a.score);
  }

  function why(r) {
    const out = [];
    if (r.dj?.w > 0 && r.dj.best) out.push(`You gave ${r.dj.name} ${r.dj.best.stars}★`);
    if (r.shared.length) out.push(`Plays ${r.shared.slice(0, 3).join(', ')}, like sets you rated highly`);
    if (r.event?.w > 0) out.push(`Also from ${r.event.name}`);
    if (!out.length && r.genre?.w > 0) out.push(`${r.genre.name}, like sets you rated highly`);
    return out.slice(0, 2).join(' · ');
  }

  // At most two sets per DJ, so the page isn't one name over and over.
  function spread(rows, n) {
    const count = {};
    const out = [];
    for (const r of rows) {
      const ks = r.f.djs.length ? r.f.djs : [r.set.title];
      if (ks.some((k) => (count[k] || 0) >= 2)) continue;
      ks.forEach((k) => { count[k] = (count[k] || 0) + 1; });
      out.push(r);
      if (out.length === n) break;
    }
    return out;
  }

  const inBatches = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
  const fetchSets = async (titles) => (await pool(inBatches(titles, 25), 3, (b) => Mixes.pages(b))).flat().filter(Boolean);

  // rated: Store.ratedMixes(); saved: Store.savedMixes()
  async function recommend(rated, saved, onStep = () => {}) {
    if (!rated.some((r) => r.stars >= 3)) throw new Error('Give a set 3 stars or more first.');
    const sig = ratingSig(rated);
    onStep('Reading the sets you rated…');
    const byUrl = new Map(saved.map((m) => [m.url, m]));
    const wiki = (r) => /mixesdb\.com\/w\//.test(r.url);
    const pages = new Map((await fetchSets(rated.filter(wiki).map((r) => r.title))).map((s) => [s.url, s]));
    const mine = rated.map((r) => {
      const page = pages.get(r.url), own = byUrl.get(r.url);
      const f = featuresOf({ ...r, ...page, ...(own?.tracks?.length ? { dj: own.dj, tracks: own.tracks } : {}) });
      if (!f.artists.size) f.artists = new Map((r.artists || []).map((n) => [key(n), n]));
      return { ...r, f };
    });
    const p = profile(mine);

    // Where to look: the DJs and events you rated highly, and sets that play the same artists.
    onStep('Looking for sets like them…');
    const searches = [
      ...best(p.djs, 8).map((d) => async () => { const c = await categoryOf(d.name); return c ? Mixes.newestIn(c, 25) : []; }),
      ...best(p.events, 5).map((e) => () => Mixes.newestIn(e.name, 40)),
      ...best(p.artists, 14).map((a) => () => Mixes.mentioning(a.name, 40)),
    ];
    const found = await pool(searches, 4, (f) => f());
    const known = new Set([...rated.map((r) => r.url), ...byUrl.keys()]);
    const cands = new Map();
    for (const list of found) for (const x of list || []) {
      if (known.has(x.url) || !x.date || x.size < Mixes.MIN_SIZE || notASet(x.title) || !djKeys(x.dj).length) continue;
      const c = cands.get(x.url) || { x, n: 0 };
      c.n++;
      cands.set(x.url, c);
    }
    // Sets that several searches agree on are read first.
    const read1 = [...cands.values()].sort((a, b) => b.n - a.n || b.x.date.localeCompare(a.x.date)).slice(0, 200).map((c) => c.x.title);
    onStep(`Comparing ${read1.length} tracklists…`);
    const sets = (await fetchSets(read1)).filter((s) => s.tracks.filter((t) => !t.unknown).length >= 8 && !known.has(s.url));
    const picks = spread(score(sets, p).filter((r) => r.score > 0), PICKS).map((r) => ({
      title: r.set.title, url: r.set.url, date: r.set.date, dj: r.set.dj, event: r.set.event, genres: r.set.genres,
      count: r.set.tracks.filter((t) => !t.layered && !t.unknown).length, why: why(r),
    }));
    const res = { sig, at: new Date().toISOString(), picks };
    write(REC_CACHE, res);
    return res;
  }

  const cached = () => read(REC_CACHE);
  const stale = (rated) => { const c = cached(); return !c || c.sig !== ratingSig(rated) || daysOld(c.at) > REC_DAYS; };

  return { names, looksLikeDj, isDj, needsCheck, check, latestBy, artistsOf, profile, featuresOf, score, spread, recommend, cached, stale };
})();
