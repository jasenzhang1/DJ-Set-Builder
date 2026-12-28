// Persistence: localStorage. Syncing between devices is js/sync.js.
const Store = (() => {
  const KEY = 'crate.v1';

  // My Tag, as in Rekordbox: your own tags in groups. These are starters; rename or delete any of them.
  const DEFAULT_TAGS = [
    { group: 'Situation', tags: ['Opener', 'Warm-up', 'Build-up', 'Peak time', 'Cool-down', 'Closer'] },
    { group: 'Components', tags: ['Vocal', 'Instrumental', 'Piano', 'Synth', 'Guitar', 'Big drop'] },
    { group: 'Mood', tags: ['Dark', 'Euphoric', 'Groovy', 'Chill', 'Emotional'] },
  ];

  let state = load();
  const listeners = [];

  function blank() {
    return { version: 1, tracks: [], sets: [], crates: [], follows: [], savedMixes: [], mashups: [], myTags: structuredClone(DEFAULT_TAGS), updatedAt: new Date().toISOString() };
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return blank();
      const data = JSON.parse(raw);
      return { ...blank(), ...data };
    } catch (e) {
      console.warn('Could not read library, starting fresh', e);
      return blank();
    }
  }

  function save() {
    state.updatedAt = new Date().toISOString();
    localStorage.setItem(KEY, JSON.stringify(state));
    listeners.forEach((fn) => fn(state));
  }

  function onChange(fn) { listeners.push(fn); }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function fingerprint(t) {
    return `${(t.artist || '').toLowerCase().trim()}::${(t.title || '').toLowerCase().trim()}`;
  }

  // ---- Same song? ----
  // The same song often exists as a single, on an EP or album, on a compilation, as "(Original Mix)", "- Single Version",
  // "(Bonus Track)" or "(From 'Some Album')". Those count as one song. Remixes, VIPs, live, acoustic, instrumental and
  // sped-up versions are different songs.
  const VERSION_WORDS = /\b(original|extended|club|radio|album|single|lp|ep|main|clean|explicit|dirty|censored|uncensored|unedited|remaster(ed)?( \d{4})?|\d{4} remaster(ed)?|mono|stereo|version|mix|edit|bonus|track|deluxe|full|length|official|audio)\b/g;
  // Lowercase, no accents, no apostrophes ("Don't" and "Dont", "We've" and "We’ve" are the same word).
  const plain = (s) => (s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/['‘’`´]/g, '');
  function titleKey(title) {
    let t = plain(title).replace(/\s+[-–—]\s+/g, ' (').replace(/[\[\]]/g, (c) => (c === '[' ? '(' : ')'));
    // Drop featured artists and brackets that only name a version ("(Original Mix)", "(Album Version)").
    t = t.replace(/\((feat|ft|featuring|with)\.?\s[^)]*\)?/g, ' ').replace(/\b(feat|ft|featuring)\.?\s.*$/, ' ');
    t = t.replace(/\(([^)]*)\)?/g, (m, inner) => (!/^\s*from\s/.test(inner) && inner.replace(VERSION_WORDS, '').replace(/[^a-z0-9]+/g, '') ? ` ${inner} ` : ' '));
    return t.replace(/[^a-z0-9]+/g, ' ').trim();
  }
  // Every artist named in a credit, "The" dropped ("The Chainsmokers" and "Chainsmokers").
  const artistsIn = (a) => plain(a).split(/,|&|\+|\/|;|\bx\b|×|\band\b|\bwith\b|\bvs\.?\s|\bfeat\.?\s|\bft\.?\s|\bfeaturing\b/)
    .map((n) => n.replace(/[^a-z0-9]+/g, ' ').trim().replace(/^the /, '')).filter(Boolean);
  const mainArtist = (a) => artistsIn(a)[0] || '';
  const songKey = (t) => `${mainArtist(t.artist)}|${titleKey(t.title)}`;
  // Credits list artists in any order and often leave some out: one artist in common is enough.
  const shareArtist = (a, b) => { const y = new Set(artistsIn(b.artist)); return artistsIn(a.artist).some((n) => y.has(n)); };
  // Very different lengths mean different edits, e.g. a radio edit and an extended mix. A single and its album
  // version can be several seconds apart (a longer fade, a gap before the next track), so allow 15 seconds.
  const closeLength = (a, b) => !a.duration || !b.duration || Math.abs(a.duration - b.duration) <= 15;
  const exactSame = (a, b) => !!((a.deezerId && a.deezerId === b.deezerId) || (a.isrc && a.isrc === b.isrc) || (a.ytId && a.ytId === b.ytId)
    || (fingerprint(a) === fingerprint(b) && closeLength(a, b)));
  const notDupe = (a, b) => (state.notDupes || []).includes([a.id, b.id].sort().join('~'));
  function sameSong(a, b) {
    if (!a || !b || a === b) return false;
    if (a.id && b.id && notDupe(a, b)) return false;
    if (exactSame(a, b)) return true;
    const ta = titleKey(a.title);
    return !!ta && ta === titleKey(b.title) && shareArtist(a, b) && closeLength(a, b);
  }

  // ---- Remixers are artists ----
  // "Anti-Hero (ILLENIUM Remix)" by Taylor Swift is credited "Taylor Swift, ILLENIUM".
  // Names come from "(X Remix)", "[X Flip]", "- X Edit" ...; version tags like "(Radio Edit)" or "(Extended Mix)" name no one.
  const NOT_A_NAME = new Set(('original extended radio club album single main clean explicit dirty dub instrumental vocal vocals short long full '
    + 'festival acoustic live version vip mix remix edit re the official special bonus alternate alt intro outro mono stereo remaster remastered '
    + 'sped up slowed reverb nightcore extended 12 7 inch tv acapella a cappella capella piano orchestral unplugged deluxe dance house techno '
    + 'trap dubstep hardstyle drum bass dnb lofi lo fi chill workout cut short rework flip bootleg refix').split(' '));
  function remixersIn(title) {
    const out = [];
    const parts = [...String(title || '').matchAll(/[([]([^)\]]+)[)\]]/g)].map((m) => m[1]);
    const dash = String(title || '').match(/\s[-–—]\s([^()[\]]+)$/);
    if (dash) parts.push(dash[1]);
    for (const p of parts) {
      const m = p.trim().match(/^(.+?)(?:'s)?\s+(?:(?:19|20)\d{2}\s+)?(?:remix|flip|bootleg|rework|refix|re-?edit|edit|mix|vip)(?:\s+(?:edit|mix|vip))?$/i);
      if (!m) continue;
      // "Tiësto's Club Remix", "Nero 2014 Extended Remix": the name is the part before the descriptors.
      let name = m[1].trim(), prev;
      do { prev = name; name = name.replace(/(?:'s|’s)$/i, '').replace(/\s+(?:(?:19|20)\d{2}|club|extended|radio|dub|vocal|instrumental|original|festival|special|official|short|long|main|vip|deluxe)$/i, '').trim(); } while (name !== prev);
      const words = name.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
      if (!words.length || words.every((w) => NOT_A_NAME.has(w)) || /^(feat|ft|featuring|with)\b/i.test(name)) continue;
      out.push(name);
    }
    return out;
  }
  function creditRemixers(artist, title, remixer) {
    let credit = String(artist || '').trim();
    const names = [...remixersIn(title), ...String(remixer || '').split(/\s*[;/]\s*/)].map((s) => s.trim()).filter(Boolean);
    const have = () => plain(credit).replace(/[^a-z0-9]+/g, ' ');
    const has = (n) => ` ${have()} `.includes(` ${plain(n).replace(/[^a-z0-9]+/g, ' ').trim()} `);
    for (const n of names) {
      // Already credited, whole ("ILLENIUM & NURKO") or name by name ("ILLENIUM, NURKO")? Or the artist's own mix ("Kaskade Let's Make Out Mix")?
      if (has(n) || n.split(/\s*(?:&|,|\band\b)\s*/i).every(has)) continue;
      const own = mainArtist(credit);
      if (own && `${plain(n).replace(/[^a-z0-9]+/g, ' ').trim()} `.startsWith(`${own} `)) continue;
      if (!credit) { credit = n; continue; }
      const feat = credit.match(/\s+(?:feat\.?|ft\.?|featuring)\s/i);
      credit = feat ? `${credit.slice(0, feat.index)}, ${n}${credit.slice(feat.index)}` : `${credit}, ${n}`;
    }
    return credit;
  }
  function creditTrack(t) {
    t.remixer ||= remixersIn(t.title).join(', ');
    t.artist = creditRemixers(t.artist, t.title, t.remixer);
    return t;
  }
  // Library tracks saved before remixers were credited, and ones arriving from a backup or another device.
  const creditAll = () => { for (const t of state.tracks || []) creditTrack(t); };
  creditAll();

  // Find the library copy of a song: the exact recording first, then the same song in another release.
  function findByFingerprint(t) {
    return state.tracks.find((x) => exactSame(t, x)) || state.tracks.find((x) => x !== t && sameSong(t, x));
  }

  // Groups of library tracks that look like the same song.
  function duplicateGroups() {
    const parent = new Map(state.tracks.map((t) => [t.id, t.id]));
    const find = (i) => (parent.get(i) === i ? i : (parent.set(i, find(parent.get(i))), parent.get(i)));
    const buckets = new Map();
    const add = (k, t) => { if (!k) return; if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(t); };
    for (const t of state.tracks) {
      add(`s:${titleKey(t.title)}`, t);
      if (t.isrc) add(`i:${t.isrc}`, t);
      if (t.deezerId) add(`d:${t.deezerId}`, t);
      if (t.ytId) add(`y:${t.ytId}`, t);
    }
    for (const list of buckets.values()) {
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        if (sameSong(list[i], list[j])) parent.set(find(list[i].id), find(list[j].id));
      }
    }
    const groups = new Map();
    for (const t of state.tracks) { const r = find(t.id); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(t); }
    return [...groups.values()].filter((g) => g.length > 1).map((g) => g.sort((a, b) => keepScore(b) - keepScore(a)));
  }
  // Which copy to keep by default: the one in Rekordbox, with your edits, tags and plays, verified, then the oldest.
  function keepScore(t) {
    return (t.owned ? 50 : 0) + (t.location ? 20 : 0) + (t.tags?.length || 0) * 5 + (t.rating || 0) * 3 + (t.playCount ? 10 : 0)
      + (t.verified ? 8 : 0) + (t.notes ? 4 : 0) + (t.keySource === 'manual' || t.keySource === 'rekordbox' || t.keySource === 'analyzed' ? 6 : 0)
      + (t.album ? 1 : 0) - new Date(t.addedAt || 0).getTime() / 1e13;
  }

  // Fold duplicates into one track. Nothing you added is lost: tags are combined, the best rating and the play
  // counts carry over, blanks are filled from the other copies, and sets point to the kept track.
  function mergeTracks(keepId, removeIds) {
    const keep = state.tracks.find((t) => t.id === keepId);
    const gone = state.tracks.filter((t) => removeIds.includes(t.id) && t.id !== keepId);
    if (!keep || !gone.length) return 0;
    for (const t of gone) {
      keep.tags = [...new Set([...(keep.tags || []), ...(t.tags || [])])];
      keep.rating = Math.max(keep.rating || 0, t.rating || 0);
      keep.playCount = (keep.playCount || 0) + (t.playCount || 0);
      keep.owned = keep.owned || t.owned;
      if (t.notes && !(keep.notes || '').includes(t.notes)) keep.notes = keep.notes ? `${keep.notes} · ${t.notes}` : t.notes;
      for (const f of ['album', 'year', 'genre', 'label', 'remixer', 'isrc', 'deezerId', 'mbid', 'location', 'file', 'ytId', 'energy', 'source', 'duration', 'rbId']) {
        if ((keep[f] === undefined || keep[f] === null || keep[f] === '') && t[f]) keep[f] = t[f];
      }
      // BPM and key: a value you typed, from Rekordbox or from your file beats an estimate.
      const rank = (src) => ({ manual: 5, rekordbox: 4, analyzed: 3, file: 3, getsongbpm: 2, deezer: 1, estimate: 0 }[src] ?? 1);
      if (t.bpm && (!keep.bpm || rank(t.bpmSource) > rank(keep.bpmSource))) { keep.bpm = t.bpm; keep.bpmSource = t.bpmSource; }
      if (t.key && (!keep.key || rank(t.keySource) > rank(keep.keySource))) { keep.key = t.key; keep.keySource = t.keySource; }
      if (t.role && t.role !== 'other' && (!keep.role || keep.role === 'other')) keep.role = t.role;
      if (!keep.verified && t.verified) keep.verified = t.verified;
      keep.sources = { ...(t.sources || {}), ...(keep.sources || {}) };
      if ((t.addedAt || '') < (keep.addedAt || '9')) keep.addedAt = t.addedAt;
    }
    const ids = new Set(gone.map((t) => t.id));
    for (const set of state.sets) {
      const seen = new Set();
      // Point the set at the kept track; if the set had both copies, keep the first position only.
      set.trackIds = set.trackIds.map((id) => (ids.has(id) ? keepId : id)).filter((id) => !seen.has(id) && seen.add(id));
    }
    state.tracks = state.tracks.filter((t) => !ids.has(t.id));
    save();
    return gone.length;
  }

  // "These aren't duplicates": remember the pairs so they aren't flagged again.
  function markNotDuplicates(ids) {
    state.notDupes = state.notDupes || [];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const k = [ids[i], ids[j]].sort().join('~');
      if (!state.notDupes.includes(k)) state.notDupes.push(k);
    }
    save();
  }

  function addTrack(t) {
    const existing = findByFingerprint(t);
    if (existing) return existing;
    const track = {
      id: uid(),
      title: t.title || '',
      artist: t.artist || '',
      role: t.role || 'other',
      genre: t.genre || '',
      bpm: t.bpm ? Number(t.bpm) : null,
      key: t.key ? Camelot.normalize(t.key) : '',
      energy: t.energy ? Number(t.energy) : null,
      rating: t.rating ? Number(t.rating) : 0,
      tags: Array.isArray(t.tags) ? t.tags : [],
      notes: t.notes || '',
      owned: !!t.owned,
      source: t.source || '',
      ytId: t.ytId || '',
      album: t.album || '',
      year: t.year ? Number(t.year) : null,
      label: t.label || '',
      remixer: t.remixer || '',
      duration: t.duration ? Number(t.duration) : null,
      playCount: t.playCount ? Number(t.playCount) : 0,
      isrc: t.isrc || '',
      deezerId: t.deezerId || null,
      mbid: t.mbid || '',
      location: t.location || '',
      bpmSource: t.bpm ? (t.bpmSource || 'manual') : '',
      verified: t.verified || null,
      sources: t.sources || {},
      addedAt: new Date().toISOString(),
    };
    state.tracks.unshift(creditTrack(track));
    save();
    return track;
  }

  function updateTrack(id, patch) {
    const t = state.tracks.find((x) => x.id === id);
    if (!t) return;
    Object.assign(t, patch);
    if ('key' in patch) t.key = Camelot.normalize(patch.key);
    if ('artist' in patch || 'title' in patch || 'remixer' in patch) creditTrack(t);
    save();
  }

  function removeTrack(id) {
    state.tracks = state.tracks.filter((x) => x.id !== id);
    save();
  }

  function saveSet(set) {
    const idx = state.sets.findIndex((s) => s.id === set.id);
    if (idx >= 0) state.sets[idx] = set; else state.sets.unshift(set);
    save();
  }

  function removeSet(id) {
    state.sets = state.sets.filter((s) => s.id !== id);
    save();
  }

  // Crates the user generated (from a prompt). Kept with the library so backups and Gist sync carry them.
  function saveCrate(crate) {
    state.crates = state.crates || [];
    const idx = state.crates.findIndex((c) => c.id === crate.id);
    if (idx >= 0) state.crates[idx] = crate; else state.crates.unshift(crate);
    save();
  }

  function removeCrate(id) {
    state.crates = (state.crates || []).filter((c) => c.id !== id);
    save();
  }

  // Followed artists (Deezer artist ids), for the Feed tab.
  const follows = () => (state.follows = state.follows || []);
  const isFollowing = (id) => follows().some((a) => String(a.id) === String(id));
  function follow(artist) {
    if (isFollowing(artist.id)) return;
    follows().unshift({ id: artist.id, name: artist.name, art: artist.art || '', followedAt: new Date().toISOString() });
    save();
  }
  function unfollow(id) {
    state.follows = follows().filter((a) => String(a.id) !== String(id));
    save();
  }

  // DJ sets saved from the DJ Sets tab (MixesDB), with their tracklists, so they open offline and sync.
  const savedMixes = () => (state.savedMixes = state.savedMixes || []);
  const isMixSaved = (url) => savedMixes().some((m) => m.url === url);
  function saveMix(mix) {
    if (isMixSaved(mix.url)) return;
    savedMixes().unshift({ ...mix, savedAt: new Date().toISOString() });
    save();
  }
  // A saved set's tracklist was filled in on MixesDB: keep the newer copy, and when it was saved.
  function updateMix(url, data) {
    const m = savedMixes().find((x) => x.url === url);
    if (!m) return;
    Object.assign(m, data, { url, savedAt: m.savedAt });
    save();
  }
  function removeMix(url) {
    state.savedMixes = savedMixes().filter((m) => m.url !== url);
    save();
  }

  // Star ratings for DJ sets, saved or not: link -> { stars, at, and enough to list the set and learn from it }.
  // A cleared rating stays as 0 stars, so another device's older copy doesn't bring it back.
  const mixRatings = () => (state.mixRatings = state.mixRatings || {});
  const mixStars = (url) => mixRatings()[url]?.stars || 0;
  function rateMix(url, set, stars) {
    const at = new Date().toISOString();
    mixRatings()[url] = stars ? { ...set, stars, at } : { stars: 0, at };
    save();
  }
  // Best first, then the most recently rated.
  const ratedMixes = () => Object.entries(mixRatings()).filter(([, r]) => r.stars)
    .map(([url, r]) => ({ ...r, url })).sort((a, b) => b.stars - a.stars || b.at.localeCompare(a.at));

  // Followed artists you marked as a DJ (true) or not (false) yourself.
  const djMark = (id) => state.djMarks?.[id];
  function markDj(id, on) {
    state.djMarks = { ...state.djMarks, [id]: on };
    save();
  }

  // Mashup ideas jotted down from the 💡 bubble: two or more songs that might work together.
  // Deleted ids are remembered so a merge with another device doesn't bring them back.
  const mashups = () => (state.mashups = state.mashups || []);
  function saveMashup(m) {
    const now = new Date().toISOString();
    const old = mashups().find((x) => x.id === m.id);
    if (old) Object.assign(old, m, { updatedAt: now });
    else mashups().unshift({ ...m, id: m.id || uid(), createdAt: now });
    save();
  }
  function removeMashup(id) {
    state.mashups = mashups().filter((x) => x.id !== id);
    state.deletedMashups = [...new Set([...(state.deletedMashups || []), id])];
    save();
  }

  // ---- My Tag ----
  const groups = () => (state.myTags = state.myTags || structuredClone(DEFAULT_TAGS));
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const tagExists = (name) => groups().some((g) => g.tags.some((t) => same(t, name)));
  function addTag(group, name) {
    name = name.trim();
    if (!name || tagExists(name)) return false;
    let g = groups().find((x) => x.group === group);
    if (!g) { g = { group, tags: [] }; groups().push(g); }
    g.tags.push(name);
    save();
    return true;
  }
  // Renaming or deleting a tag changes it on every track that has it, as Rekordbox does.
  function renameTag(oldName, name) {
    name = name.trim();
    if (!name || (tagExists(name) && !same(name, oldName))) return false;
    for (const g of groups()) g.tags = g.tags.map((t) => (t === oldName ? name : t));
    for (const t of state.tracks) if (t.tags?.includes(oldName)) t.tags = t.tags.map((x) => (x === oldName ? name : x));
    save();
    return true;
  }
  function removeTag(name) {
    for (const g of groups()) g.tags = g.tags.filter((t) => t !== name);
    for (const t of state.tracks) if (t.tags?.includes(name)) t.tags = t.tags.filter((x) => x !== name);
    save();
  }
  function addGroup(name) {
    name = name.trim();
    if (!name || groups().some((g) => same(g.group, name))) return false;
    groups().push({ group: name, tags: [] });
    save();
    return true;
  }
  function renameGroup(oldName, name) {
    name = name.trim();
    const g = groups().find((x) => x.group === oldName);
    if (!g || !name || groups().some((x) => x !== g && same(x.group, name))) return false;
    g.group = name;
    save();
    return true;
  }
  function removeGroup(name) {
    const g = groups().find((x) => x.group === name);
    if (!g) return;
    for (const t of state.tracks) if (t.tags?.length) t.tags = t.tags.filter((x) => !g.tags.includes(x));
    state.myTags = groups().filter((x) => x !== g);
    save();
  }
  // Put a tag on (or take it off) several tracks at once.
  function setTag(ids, name, on) {
    const want = new Set(ids);
    for (const t of state.tracks) {
      if (!want.has(t.id)) continue;
      const has = (t.tags || []).includes(name);
      if (on && !has) t.tags = [...(t.tags || []), name];
      if (!on && has) t.tags = t.tags.filter((x) => x !== name);
    }
    save();
  }

  // ---- Taste profile (the Ask page learns it) ----
  // items: { id, kind: 'definition'|'like'|'dislike'|'note', term, text, track: {artist,title}|null, from: 'you'|'claude', at }
  const taste = () => (state.taste = state.taste || { items: [] });
  const tasteKey = (x) => (x.track ? `track:${songKey(x.track)}` : `${x.kind}:${plain(x.term)}:${plain(x.text)}`);
  function addTaste(item) {
    const items = taste().items;
    const key = tasteKey(item);
    // A song has one verdict (a new thumbs replaces the old); a definition of the same word is replaced by the newer one.
    const old = items.findIndex((x) => tasteKey(x) === key || (item.kind === 'definition' && x.kind === 'definition' && plain(x.term) === plain(item.term)));
    if (old >= 0) items.splice(old, 1);
    items.unshift({ id: uid(), term: '', text: '', track: null, from: 'you', ...item, at: new Date().toISOString() });
    save();
  }
  function removeTaste(id) { taste().items = taste().items.filter((x) => x.id !== id); save(); }
  function removeTasteFor(track) { const k = tasteKey({ track }); taste().items = taste().items.filter((x) => tasteKey(x) !== k); save(); }
  function clearTaste() { state.taste = { items: [] }; save(); }

  // ---- Radar (js/radar.js): artists turned down, and on how many days each was suggested ----
  const radar = () => (state.radar = { skips: {}, shown: {}, ...(state.radar || {}) });
  function radarSkip(p, on = true) {
    if (on) radar().skips[p.key] = { name: p.name, seeds: p.seeds || [], at: new Date().toISOString() };
    else delete radar().skips[p.key];
    save();
  }
  // Running it again the same day doesn't count twice.
  function radarShown(keys, day) {
    const shown = radar().shown;
    for (const k of keys) if (shown[k]?.day !== day) shown[k] = { n: (shown[k]?.n || 0) + 1, day };
    const old = Object.entries(shown).sort((a, b) => b[1].day.localeCompare(a[1].day)).slice(600);
    for (const [k] of old) delete shown[k];
    save();
  }

  function replaceAll(data) {
    if (!data || !Array.isArray(data.tracks)) throw new Error('Not a Crate backup file');
    state = { ...blank(), ...data };
    creditAll();
    save();
  }

  // Merge: keep local edits, add tracks/sets that only exist remotely.
  function merge(data) {
    if (!data || !Array.isArray(data.tracks)) throw new Error('Not a Crate backup file');
    let added = 0;
    for (const t of data.tracks) {
      if (!findByFingerprint(t)) { state.tracks.push(creditTrack(t)); added++; }
    }
    for (const s of data.sets || []) {
      if (!state.sets.find((x) => x.id === s.id)) state.sets.push(s);
    }
    for (const a of data.follows || []) if (!isFollowing(a.id)) follows().push(a);
    for (const m of data.savedMixes || []) if (!isMixSaved(m.url)) savedMixes().push(m);
    state.deletedMashups = [...new Set([...(state.deletedMashups || []), ...(data.deletedMashups || [])])];
    const gone = new Set(state.deletedMashups);
    for (const m of data.mashups || []) if (!mashups().some((x) => x.id === m.id)) mashups().push(m);
    state.mashups = mashups().filter((m) => !gone.has(m.id)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    for (const g of data.myTags || []) for (const t of g.tags || []) if (!tagExists(t)) {
      let mine = groups().find((x) => x.group === g.group);
      if (!mine) { mine = { group: g.group, tags: [] }; groups().push(mine); }
      mine.tags.push(t);
    }
    const have = new Set(taste().items.map((x) => x.id));
    for (const x of data.taste?.items || []) if (!have.has(x.id)) taste().items.push(x);
    taste().items.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    if (data.radar) {
      radar().skips = { ...data.radar.skips, ...radar().skips };
      for (const [k, x] of Object.entries(data.radar.shown || {})) if ((radar().shown[k]?.n || 0) < x.n) radar().shown[k] = x;
    }
    for (const [url, r] of Object.entries(data.mixRatings || {})) if (!mixRatings()[url] || r.at > mixRatings()[url].at) mixRatings()[url] = r;
    state.djMarks = { ...data.djMarks, ...state.djMarks };
    state.notDupes = [...new Set([...(state.notDupes || []), ...(data.notDupes || [])])];
    state.crates = state.crates || [];
    for (const c of data.crates || []) {
      if (!state.crates.find((x) => x.id === c.id)) state.crates.push(c);
    }
    save();
    return added;
  }

  // Another device's changes arrived (js/sync.js wrote them to localStorage): read them in.
  function reload() {
    state = load();
    creditAll();
    listeners.forEach((fn) => fn(state));
  }

  return {
    get state() { return state; },
    onChange, addTrack, updateTrack, removeTrack, findByFingerprint, sameSong, exactSame, duplicateGroups, mergeTracks, markNotDuplicates, titleKey, remixersIn, creditRemixers,
    groups, addTag, renameTag, removeTag, addGroup, renameGroup, removeGroup, setTag,
    saveSet, removeSet, saveCrate, removeCrate, follow, unfollow, isFollowing, savedMixes, isMixSaved, saveMix, updateMix, removeMix, mixStars, rateMix, ratedMixes, djMark, markDj, mashups, saveMashup, removeMashup, replaceAll, merge, reload, uid,
    radarSkip, radarShown,
    taste, addTaste, removeTaste, removeTasteFor, clearTaste,
  };
})();
