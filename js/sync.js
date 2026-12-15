// Automatic sync between devices through a private GitHub Gist.
// Shared by the main app and the Set Builder. It works on localStorage only, so either page can run it.
//
// Two files live in the Gist:
//   crate-library.json  the library (localStorage 'crate.v1'): tracks, sets, crates, follows, tags
//   set-builder.json    the Set Builder's saved data (every localStorage key starting with 'dsb.')
//
// After each sync it remembers a hash of what both sides agreed on (the "base"). On the next sync:
//   only the Gist changed       -> take the Gist's copy
//   only this device changed    -> push it
//   both changed                -> merge, then push the merge
(() => {
  if (window.CrateSync) return;

  const TOKEN_KEY = 'crate.gistToken';
  const GIST_KEY = 'crate.gistId';
  const BASE_KEY = 'crate.syncBase';
  const LIB = 'crate-library.json';
  const SB = 'set-builder.json';
  const PUSH_DELAY = 3000;
  const POLL = 60000;

  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { console.warn('Could not save', k, e); } },
    del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
  };

  // cyrb53: a fast 53-bit string hash, enough to tell versions apart.
  function hash(str) {
    if (str == null) return '';
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  const loadBase = () => { try { return JSON.parse(ls.get(BASE_KEY)) || {}; } catch { return {}; } };
  const saveBase = (b) => ls.set(BASE_KEY, JSON.stringify(b));

  // ---- the library: one JSON document ----
  const canonLib = (s) => { try { return JSON.stringify(JSON.parse(s)); } catch { return null; } };
  const readLib = () => { const s = ls.get('crate.v1'); return s ? canonLib(s) : null; };
  let libMerger = null; // set by the main app: (local, remote) => merged JSON string

  // ---- the Set Builder: a map of keys, synced key by key ----
  function readSB() {
    const o = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('dsb.')) o[k] = ls.get(k);
      }
    } catch { /* storage blocked */ }
    return o;
  }
  // In the Gist the values are stored as JSON, not as strings of JSON, so the file is readable.
  function sbToFile(map) {
    const out = {};
    for (const k of Object.keys(map).sort()) { try { out[k] = JSON.parse(map[k]); } catch { out[k] = map[k]; } }
    return JSON.stringify(out, null, 1);
  }
  function sbFromFile(text) {
    const out = {};
    try { for (const [k, v] of Object.entries(JSON.parse(text) || {})) if (k.startsWith('dsb.')) out[k] = JSON.stringify(v); } catch { /* bad file */ }
    return out;
  }
  function writeSB(map, previous) {
    for (const k of Object.keys(previous)) if (!(k in map)) ls.del(k);
    for (const [k, v] of Object.entries(map)) if (previous[k] !== v) ls.set(k, v);
  }

  // ---- GitHub ----
  const token = () => ls.get(TOKEN_KEY) || '';
  const gistId = () => ls.get(GIST_KEY) || '';

  async function api(path, opts = {}) {
    const res = await fetch(`https://api.github.com${path}`, {
      cache: 'no-store',
      ...opts,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token()}`,
        'Content-Type': 'application/json',
      },
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      if (res.status === 401) throw new Error('GitHub rejected the token. Paste a new one with the gist scope.');
      if (res.status === 404 && path.startsWith('/gists/')) throw new Error('Gist not found. Check the Gist ID, or clear it to find or create one.');
      throw new Error(`GitHub ${res.status}: ${body.message || res.statusText}`);
    }
    return res.json();
  }

  async function fileText(f) {
    if (!f) return null;
    if (!f.truncated) return f.content;
    // Files over 1 MB come back cut short; raw_url carries the revision, so it is never stale.
    const res = await fetch(f.raw_url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`Could not download ${f.filename} from the Gist`);
    return res.text();
  }

  // A device that has a token but no Gist ID looks for the library Gist it already made elsewhere.
  async function findGist() {
    const list = await api('/gists?per_page=100');
    const g = list.find((x) => x.files && x.files[LIB]);
    return g ? g.id : '';
  }

  // ---- status ----
  let status = { state: 'off', message: 'Sync is off. Add a GitHub token to turn it on.', at: null };
  function setStatus(state, message) {
    status = { state, message, at: new Date() };
    window.dispatchEvent(new CustomEvent('crate-sync-status', { detail: status }));
  }

  // ---- the sync itself ----
  let running = null;
  let again = false;
  let lastRun = 0;

  function sync() {
    if (!token()) { setStatus('off', 'Sync is off. Add a GitHub token to turn it on.'); return Promise.resolve(); }
    if (running) { again = true; return running; }
    running = run()
      .catch((err) => { setStatus('error', err.message); })
      .finally(() => {
        running = null;
        lastRun = Date.now();
        if (again) { again = false; sync(); }
      });
    return running;
  }

  async function run() {
    setStatus('syncing', 'Syncing…');
    if (!gistId()) {
      const found = await findGist();
      if (found) { ls.set(GIST_KEY, found); saveBase({}); }
    }
    const remote = {};
    if (gistId()) {
      const g = await api(`/gists/${gistId()}`);
      remote[LIB] = await fileText(g.files[LIB]);
      remote[SB] = await fileText(g.files[SB]);
    }

    // Everything from here to the push is synchronous, so no local edit can slip in between reading and writing.
    const base = loadBase();
    const push = {};
    const applied = [];

    // Library
    const L = readLib();
    const R = remote[LIB] != null ? canonLib(remote[LIB]) : null;
    const hL = hash(L), hR = hash(R);
    let libAgreed = base[LIB];
    let libPushed = null;
    const adopt = () => { ls.set('crate.v1', R); libAgreed = hR; applied.push(LIB); };
    const send = () => { push[LIB] = L; libPushed = L; };
    if (L === null && R === null) { /* nothing yet */ }
    else if (hL === hR) libAgreed = hL;
    else if (L === null) adopt();
    else if (R === null) send();
    else if (hL === base[LIB]) adopt();
    else if (hR === base[LIB]) send();
    else if (libMerger) {
      // Both changed since the last sync. The main app merges (keeps your edits, adds what the other device added).
      const merged = canonLib(libMerger(L, R));
      if (merged) {
        ls.set('crate.v1', merged);
        applied.push(LIB);
        if (hash(merged) === hR) libAgreed = hR;
        else { push[LIB] = merged; libPushed = merged; }
      }
    }
    // (With no merger, as on the Set Builder page, a two-sided change waits for the main app to open.)

    // Set Builder, key by key
    const sbBase = base[SB] || {};
    const sbL = readSB();
    const sbR = remote[SB] != null ? sbFromFile(remote[SB]) : null;
    const sbNew = { ...sbL };
    if (sbR) {
      for (const k of new Set([...Object.keys(sbL), ...Object.keys(sbR)])) {
        const l = sbL[k], r = sbR[k];
        if (l === r) continue;
        const take = () => { if (r === undefined) delete sbNew[k]; else sbNew[k] = r; };
        // A key this device has never synced takes the Gist's value, so a fresh device's defaults never win.
        if (!(k in sbBase)) { if (r !== undefined) take(); }
        // Unchanged here since the last sync: the Gist's value is newer. Otherwise this device's value stays.
        else if (hash(l) === sbBase[k]) take();
      }
    }
    const sbChangedHere = JSON.stringify(sbNew) !== JSON.stringify(sbL);
    if (sbChangedHere) { writeSB(sbNew, sbL); applied.push(SB); }
    const sbFile = Object.keys(sbNew).length ? sbToFile(sbNew) : null;
    if (sbFile && (!sbR || sbToFile(sbR) !== sbFile)) push[SB] = sbFile;

    if (applied.length) window.dispatchEvent(new CustomEvent('crate-sync', { detail: { files: applied } }));

    if (Object.keys(push).length) {
      const files = Object.fromEntries(Object.entries(push).map(([name, content]) => [name, { content }]));
      if (gistId()) {
        await api(`/gists/${gistId()}`, { method: 'PATCH', body: JSON.stringify({ files }) });
      } else {
        const g = await api('/gists', { method: 'POST', body: JSON.stringify({ description: 'Crate DJ library', public: false, files }) });
        ls.set(GIST_KEY, g.id);
        window.dispatchEvent(new CustomEvent('crate-sync-gist', { detail: { id: g.id } }));
      }
    }

    // Remember what both sides now hold.
    const next = loadBase();
    if (libPushed !== null) next[LIB] = hash(libPushed);
    else if (libAgreed !== undefined) next[LIB] = libAgreed;
    next[SB] = Object.fromEntries(Object.entries(sbNew).map(([k, v]) => [k, hash(v)]));
    saveBase(next);

    const parts = [];
    if (applied.length) parts.push('got changes from your other devices');
    if (Object.keys(push).length) parts.push('sent this device\'s changes');
    setStatus('synced', parts.length ? `Synced: ${parts.join(' and ')}.` : 'Up to date.');
  }

  // Has anything here changed since the last sync?
  function dirty() {
    const base = loadBase();
    const lib = readLib();
    if (lib !== null && hash(lib) !== (base[LIB] || '')) return true;
    const sbBase = base[SB] || {};
    const sb = readSB();
    const keys = new Set([...Object.keys(sb), ...Object.keys(sbBase)]);
    for (const k of keys) if (hash(sb[k]) !== (sbBase[k] || '')) return true;
    return false;
  }

  let pushTimer = null;
  function changed() {
    if (!token()) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { if (dirty()) sync(); }, PUSH_DELAY);
  }

  let started = false;
  function start() {
    if (started) return;
    started = true;
    sync();
    // Catch changes from other devices when you come back to the page, and every minute while it is open.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - lastRun > 10000) sync();
      // Leaving the page: send pending changes now rather than after the delay.
      if (document.visibilityState === 'hidden' && pushTimer && dirty()) { clearTimeout(pushTimer); sync(); }
    });
    setInterval(() => { if (document.visibilityState === 'visible' && token()) sync(); }, POLL);
  }

  window.CrateSync = {
    LIB, SB,
    start, sync, changed,
    get status() { return status; },
    get token() { return token(); },
    get gistId() { return gistId(); },
    setMerger(fn) { libMerger = fn; },
    // Changing the token or Gist forgets the base, so the next sync merges instead of overwriting.
    setToken(v) { if (v === token()) return; v ? ls.set(TOKEN_KEY, v) : ls.del(TOKEN_KEY); saveBase({}); },
    setGistId(v) { if (v === gistId()) return; v ? ls.set(GIST_KEY, v) : ls.del(GIST_KEY); saveBase({}); },
  };
})();
