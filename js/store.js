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

  // Same recording: matching Deezer id, ISRC or YouTube video, else same artist + title.
  function findByFingerprint(t) {
    const fp = fingerprint(t);
    return state.tracks.find((x) => (t.deezerId && x.deezerId === t.deezerId) || (t.isrc && x.isrc === t.isrc)
      || (t.ytId && x.ytId === t.ytId) || fingerprint(x) === fp);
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
    onChange, addTrack, updateTrack, removeTrack, findByFingerprint,
    groups, addTag, renameTag, removeTag, addGroup, renameGroup, removeGroup, setTag,
    saveSet, removeSet, saveCrate, removeCrate, follow, unfollow, isFollowing, replaceAll, merge, uid, gist,
  };
})();
