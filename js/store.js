// Persistence: localStorage plus optional GitHub Gist sync.
const Store = (() => {
  const KEY = 'crate.v1';
  const TOKEN_KEY = 'crate.gistToken';
  const GIST_KEY = 'crate.gistId';
  const GIST_FILE = 'crate-library.json';

  // My Tag, as in Rekordbox: your own tags in groups. These are starters; rename or delete any of them.
  const DEFAULT_TAGS = [
    { group: 'Situation', tags: ['Opener', 'Warm-up', 'Build-up', 'Peak time', 'Cool-down', 'Closer'] },
    { group: 'Components', tags: ['Vocal', 'Instrumental', 'Piano', 'Synth', 'Guitar', 'Big drop'] },
    { group: 'Mood', tags: ['Dark', 'Euphoric', 'Groovy', 'Chill', 'Emotional'] },
  ];

  let state = load();
  const listeners = [];

  function blank() {
    return { version: 1, tracks: [], sets: [], crates: [], follows: [], myTags: structuredClone(DEFAULT_TAGS), updatedAt: new Date().toISOString() };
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
  // The same song often exists as a single, on an album, on a compilation, as "(Original Mix)" or "- Single Version".
  // Those count as one song. Remixes, VIPs, live, acoustic, instrumental and sped-up versions are different songs.
  const VERSION_WORDS = /\b(original|extended|club|radio|album|single|main|clean|explicit|dirty|remaster(ed)?( \d{4})?|\d{4} remaster(ed)?|mono|stereo|version|mix|edit)\b/g;
  const plain = (s) => (s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  function titleKey(title) {
    let t = plain(title).replace(/\s+[-–—]\s+/g, ' (').replace(/[\[\]]/g, (c) => (c === '[' ? '(' : ')'));
    // Drop featured artists and brackets that only name a version ("(Original Mix)", "(Album Version)").
    t = t.replace(/\((feat|ft|featuring|with)\.?\s[^)]*\)?/g, ' ').replace(/\b(feat|ft|featuring)\.?\s.*$/, ' ');
    t = t.replace(/\(([^)]*)\)?/g, (m, inner) => (inner.replace(VERSION_WORDS, '').replace(/[^a-z0-9]+/g, '') ? ` ${inner} ` : ' '));
    return t.replace(/[^a-z0-9]+/g, ' ').trim();
  }
  const mainArtist = (a) => plain(a).split(/,|&|\+|\bx\b|×|\band\b|\bwith\b|\bvs\.?\s|\bfeat\.?\s|\bft\.?\s|\bfeaturing\b/)[0].replace(/[^a-z0-9]+/g, ' ').trim();
  const songKey = (t) => `${mainArtist(t.artist)}|${titleKey(t.title)}`;
  // Different lengths (more than 8 seconds apart) mean different edits, e.g. a radio edit and an extended mix.
  const closeLength = (a, b) => !a.duration || !b.duration || Math.abs(a.duration - b.duration) <= 8;
  const exactSame = (a, b) => !!((a.deezerId && a.deezerId === b.deezerId) || (a.isrc && a.isrc === b.isrc) || (a.ytId && a.ytId === b.ytId)
    || (fingerprint(a) === fingerprint(b) && closeLength(a, b)));
  const notDupe = (a, b) => (state.notDupes || []).includes([a.id, b.id].sort().join('~'));
  function sameSong(a, b) {
    if (!a || !b || a === b) return false;
    if (a.id && b.id && notDupe(a, b)) return false;
    if (exactSame(a, b)) return true;
    const ka = songKey(a);
    return !!titleKey(a.title) && ka === songKey(b) && closeLength(a, b);
  }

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
      add(`s:${songKey(t)}`, t);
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
    state.tracks.unshift(track);
    save();
    return track;
  }

  function updateTrack(id, patch) {
    const t = state.tracks.find((x) => x.id === id);
    if (!t) return;
    Object.assign(t, patch);
    if ('key' in patch) t.key = Camelot.normalize(patch.key);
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

  function replaceAll(data) {
    if (!data || !Array.isArray(data.tracks)) throw new Error('Not a Crate backup file');
    state = { ...blank(), ...data };
    save();
  }

  // Merge: keep local edits, add tracks/sets that only exist remotely.
  function merge(data) {
    if (!data || !Array.isArray(data.tracks)) throw new Error('Not a Crate backup file');
    let added = 0;
    for (const t of data.tracks) {
      if (!findByFingerprint(t)) { state.tracks.push(t); added++; }
    }
    for (const s of data.sets || []) {
      if (!state.sets.find((x) => x.id === s.id)) state.sets.push(s);
    }
    for (const a of data.follows || []) if (!isFollowing(a.id)) follows().push(a);
    for (const g of data.myTags || []) for (const t of g.tags || []) if (!tagExists(t)) {
      let mine = groups().find((x) => x.group === g.group);
      if (!mine) { mine = { group: g.group, tags: [] }; groups().push(mine); }
      mine.tags.push(t);
    }
    state.notDupes = [...new Set([...(state.notDupes || []), ...(data.notDupes || [])])];
    state.crates = state.crates || [];
    for (const c of data.crates || []) {
      if (!state.crates.find((x) => x.id === c.id)) state.crates.push(c);
    }
    save();
    return added;
  }

  // ---- GitHub Gist sync ----
  const gist = {
    get token() { return localStorage.getItem(TOKEN_KEY) || ''; },
    set token(v) { v ? localStorage.setItem(TOKEN_KEY, v) : localStorage.removeItem(TOKEN_KEY); },
    get id() { return localStorage.getItem(GIST_KEY) || ''; },
    set id(v) { v ? localStorage.setItem(GIST_KEY, v) : localStorage.removeItem(GIST_KEY); },

    async request(path, opts = {}) {
      if (!this.token) throw new Error('Add a GitHub token first');
      const res = await fetch(`https://api.github.com${path}`, {
        ...opts,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
          ...(opts.headers || {}),
        },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(`GitHub ${res.status}: ${body.message || res.statusText}`);
      }
      return res.json();
    },

    async push() {
      const files = { [GIST_FILE]: { content: JSON.stringify(state, null, 2) } };
      if (this.id) {
        await this.request(`/gists/${this.id}`, { method: 'PATCH', body: JSON.stringify({ files }) });
      } else {
        const g = await this.request('/gists', {
          method: 'POST',
          body: JSON.stringify({ description: 'Crate DJ library', public: false, files }),
        });
        this.id = g.id;
      }
      return this.id;
    },

    async pull() {
      if (!this.id) throw new Error('Enter a Gist ID to pull from');
      const g = await this.request(`/gists/${this.id}`);
      const file = g.files[GIST_FILE];
      if (!file) throw new Error(`Gist has no ${GIST_FILE}`);
      let content = file.content;
      if (file.truncated) content = await (await fetch(file.raw_url)).text();
      return JSON.parse(content);
    },
  };

  return {
    get state() { return state; },
    onChange, addTrack, updateTrack, removeTrack, findByFingerprint, sameSong, exactSame, duplicateGroups, mergeTracks, markNotDuplicates, titleKey,
    groups, addTag, renameTag, removeTag, addGroup, renameGroup, removeGroup, setTag,
    saveSet, removeSet, saveCrate, removeCrate, follow, unfollow, isFollowing, replaceAll, merge, uid, gist,
  };
})();
