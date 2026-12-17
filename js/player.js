// Track previews and music-service connections.
// Sources:
//   apple / deezer : free 30-second preview clips (no account). Apple picks the clip, usually around the hook.
//   youtube        : YouTube Data API search (user's own API key) + IFrame player, started near the first chorus.
//   spotify        : user's own Spotify app (PKCE login) for search + Spotify embed player, and playlist sync.
const Player = (() => {
  const $ = (s) => document.querySelector(s);
  const CACHE_KEY = 'crate.previewCache.v2'; // v2: stricter matching, drops older wrong-version matches
  const SETTINGS_KEY = 'crate.music.v1';
  const DEEZER_TTL = 6 * 3600 * 1000; // Deezer preview URLs carry expiring tokens

  const load = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || '{}') }; } catch { return d; } };
  const persist = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };

  let cache = load(CACHE_KEY, {});
  const settings = load(SETTINGS_KEY, { source: 'auto', ytKey: '', spClientId: '' });
  const saveSettings = () => persist(SETTINGS_KEY, settings);
  const saveCache = () => persist(CACHE_KEY, cache);

  const keyOf = (t) => t.ytId ? `yt:${t.ytId}` : t.deezerId ? `dz:${t.deezerId}` : `${(t.artist || '').toLowerCase().trim()}::${(t.title || '').toLowerCase().trim()}`;

  // ---------- matching ----------
  // A result counts only if it is the same song AND the same version. Asked for a remix, the original
  // is not a match (and vice versa): better to say "not found" than to play something else.
  const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const stripParens = (s) => String(s || '').replace(/\(.*?\)|\[.*?\]/g, '');
  const artistTokens = (a) => String(a || '').split(/,|&|\bx\b|\bfeat\.?|\bft\.?|\bfeaturing\b|\band\b|\bvs\.?|\bwith\b/i).map(norm).filter(Boolean);
  const hasWord = (hay, w) => ` ${hay} `.includes(` ${w} `);
  // Bracket tags that name the same recording, not a different version.
  const NEUTRAL = /^(original|original mix|original version|extended|extended mix|extended version|extended edit|radio edit|radio mix|radio version|edit|single|single version|single edit|album version|main mix|mixed|explicit|clean|remaster|remastered|(\d{4} )?remaster(ed)?( \d{4})?( version)?|(feat|ft|featuring|with|from|prod|prod by) .*)$/;
  const VERSION_FILLER = new Set(['remix', 'mix', 'extended', 'original', 'radio', 'version', 'official', 'the']);

  // "Summer - Fisher Remix" / "Summer (Fisher Remix) [Extended]" -> { base: 'summer', versions: ['fisher remix'] }
  function parts(title) {
    let s = String(title || '');
    const tags = [];
    s = s.replace(/\(([^)]*)\)|\[([^\]]*)\]/g, (_, a, b) => { tags.push(a ?? b); return ' '; });
    const dash = s.match(/\s[-–—]\s(.+)$/); // Spotify and Deezer write versions after a dash
    if (dash) { tags.push(dash[1]); s = s.slice(0, dash.index); }
    s = s.replace(/\s(feat|ft|featuring)\.?\s.*$/i, '');
    return { base: norm(s), versions: tags.map(norm).filter((x) => x && !NEUTRAL.test(x)) };
  }
  const versionKey = (v) => v.split(' ').filter((w) => !VERSION_FILLER.has(w));

  // Same version? Wanted "Fisher Remix": a result tag must name Fisher (or the result is by Fisher) and be
  // a remix-type tag. Wanted the original: the result must carry no remix/edit/live/etc. tag at all.
  function sameVersion(want, got, resArtist = '') {
    if (!want.length) return !got.length;
    return want.every((w) => {
      const key = versionKey(w);
      return got.some((g) => {
        if (!key.length) return hasWord(g, 'remix') || hasWord(g, 'mix');
        const inTag = key.filter((k) => hasWord(g, k));
        return inTag.length && key.every((k) => inTag.includes(k) || hasWord(resArtist, k));
      });
    });
  }

  function score(track, resTitle, resArtist) {
    const w = parts(track.title);
    const g = parts(resTitle);
    if (!w.base || w.base !== g.base) return -1;
    const ra = norm(resArtist);
    if (!sameVersion(w.versions, g.versions, ra)) return -1;
    const gotFull = norm(resTitle);
    const hits = artistTokens(track.artist).filter((t) => hasWord(ra, t) || hasWord(gotFull, t)).length;
    if (!hits) return -1;
    return 5 + hits;
  }

  // YouTube video titles carry the artist and extra words: "Calvin Harris - Summer (Fisher Remix) [Official Audio]".
  const YT_NOISE = /\b(official( music)? (video|audio|visualizer|lyric video)|lyric video|lyrics?|visualizer|audio|hd|hq|4k|out now|free download|premiere)\b/g;
  const YT_OTHER = /\b(remix|edit|bootleg|vip|rework|flip|mashup|cover|live|sped up|slowed|nightcore|reverb|8d|karaoke|instrumental|acoustic|reaction|tutorial|type beat|loop|hour)\b/;
  function ytScore(track, videoTitle, channel) {
    const w = parts(track.title);
    if (!w.base) return -1;
    const full = norm(videoTitle).replace(YT_NOISE, ' ').replace(/\s+/g, ' ').trim();
    const outside = norm(stripParens(videoTitle));
    if (!hasWord(outside, w.base)) return -1;
    const hits = artistTokens(track.artist).filter((t) => hasWord(full, t) || hasWord(norm(channel), t)).length;
    if (!hits) return -1;
    // Whatever's left after the artist and title must be the wanted version, nothing else.
    let rest = ` ${full} `.replace(` ${w.base} `, ' ');
    for (const t of artistTokens(track.artist)) rest = rest.replace(` ${t} `, ' ');
    rest = rest.replace(/\b(original mix|extended mix|radio edit|extended|feat|ft)\b/g, ' ');
    const ok = w.versions.length
      ? w.versions.every((v) => versionKey(v).every((k) => hasWord(full, k)))
        && !YT_OTHER.test(w.versions.reduce((r, v) => r.replace(new RegExp(`\\b(${v.split(' ').join('|')})\\b`, 'g'), ' '), rest))
      : !YT_OTHER.test(rest);
    return ok ? 5 + hits : -1;
  }

  // Unnamed tracks ("ID - ID", "Fisher - ID (ID Remix)") have nothing to look up.
  const isUnknown = (t) => /^(id|\?+|unknown)$/i.test(String(t.title || '').trim()) || /^(id|\?+)$/i.test(String(t.artist || '').trim())
    || /\(\s*id( remix| edit)?\s*\)/i.test(String(t.title || ''));

  // What to say when nothing matches: name the missing version rather than imply the song is unavailable.
  function missMessage(t) {
    if (isUnknown(t)) return `“${t.artist} - ${t.title}” is unreleased or unidentified, so there's no preview`;
    const tag = (String(t.title).match(/\(([^)]*)\)|\[([^\]]*)\]|\s[-–—]\s(.+)$/g) || [])
      .map((x) => x.replace(/^\s*[-–—(\[]\s*|[)\]]\s*$/g, '').trim()).find((x) => !NEUTRAL.test(norm(x)));
    const base = stripParens(t.title).replace(/\s[-–—]\s.+$/, '').trim();
    return tag ? `Couldn't find the ${tag} of “${base}”, so nothing's playing rather than a different version`
      : `No preview found for “${t.title}”`;
  }
  const best = (track, items, title, artist) => items
    .map((x) => ({ x, s: score(track, title(x), artist(x)) }))
    .filter((r) => r.s >= 0)
    .sort((a, b) => b.s - a.s)[0]?.x;

  const queryOf = (t) => {
    const { versions } = parts(t.title);
    const base = stripParens(t.title).replace(/\s[-–—]\s.+$/, '');
    return `${artistTokens(t.artist)[0] || t.artist} ${base} ${versions.map((v) => versionKey(v).join(' ')).join(' ')}`.replace(/\s+/g, ' ').trim();
  };

  // ---------- JSONP (Apple and Deezer search have no CORS headers) ----------
  let jsonpN = 0;
  function jsonp(url, param = 'callback', timeout = 9000) {
    return new Promise((resolve, reject) => {
      const cb = `__crateJsonp${Date.now()}${jsonpN++}`;
      const el = document.createElement('script');
      const timer = setTimeout(() => { done(); reject(new Error('timeout')); }, timeout);
      function done() { clearTimeout(timer); delete window[cb]; el.remove(); }
      window[cb] = (data) => { done(); resolve(data); };
      el.onerror = () => { done(); reject(new Error('network')); };
      el.src = `${url}${url.includes('?') ? '&' : '?'}${param}=${cb}`;
      document.head.appendChild(el);
    });
  }

  async function findApple(t) {
    const data = await jsonp(`https://itunes.apple.com/search?media=music&entity=song&limit=15&term=${encodeURIComponent(queryOf(t))}`);
    const hit = best(t, (data.results || []).filter((r) => r.previewUrl), (r) => r.trackName, (r) => r.artistName);
    return hit && {
      provider: 'apple', url: hit.previewUrl, link: hit.trackViewUrl,
      art: (hit.artworkUrl100 || '').replace('100x100', '200x200'), name: hit.trackName, artist: hit.artistName,
    };
  }

  async function findDeezer(t) {
    const data = await jsonp(`https://api.deezer.com/search?output=jsonp&limit=15&q=${encodeURIComponent(queryOf(t))}`);
    const hit = best(t, (data.data || []).filter((r) => r.preview), (r) => r.title, (r) => r.artist?.name);
    return hit && {
      provider: 'deezer', url: hit.preview, link: hit.link, art: hit.album?.cover_medium,
      name: hit.title, artist: hit.artist?.name, ts: Date.now(),
    };
  }

  // skip: a provider whose clip just failed to load, so the other one is tried instead.
  async function findPreview(t, skip = '') {
    const k = keyOf(t);
    const c = cache[k];
    if (!skip) {
      if (c?.provider === 'apple') return c;
      if (c?.provider === 'deezer' && Date.now() - c.ts < DEEZER_TTL) return c;
    }
    let hit = null;
    if (skip !== 'apple') { try { hit = await findApple(t); } catch (e) { console.warn('Apple lookup failed', e); } }
    if (!hit && skip !== 'deezer') { try { hit = await findDeezer(t); } catch (e) { console.warn('Deezer lookup failed', e); } }
    if (hit) { cache[k] = hit; saveCache(); } else if (skip && c?.provider === skip) { delete cache[k]; saveCache(); }
    return hit;
  }

  // ---------- YouTube ----------
  const decodeHtml = (s) => { const el = document.createElement('textarea'); el.innerHTML = String(s || ''); return el.value; };
  async function findYouTube(t) {
    const k = `yt:${keyOf(t)}`;
    if (cache[k]) return cache[k];
    if (!settings.ytKey) throw new Error('Add a YouTube API key in Connect first');
    const q = encodeURIComponent(`${t.artist} ${t.title}`);
    const res = await fetch(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&videoCategoryId=10&maxResults=10&q=${q}&key=${encodeURIComponent(settings.ytKey)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(`YouTube: ${data.error?.message || res.status}`);
    // The top search result is often another song or version: take the first one that really matches.
    const v = (data.items || []).find((x) => ytScore(t, decodeHtml(x.snippet?.title), x.snippet?.channelTitle || '') >= 0);
    if (!v) return null;
    const hit = {
      provider: 'youtube', id: v.id.videoId, link: `https://www.youtube.com/watch?v=${v.id.videoId}`,
      art: v.snippet.thumbnails?.default?.url, name: decodeHtml(v.snippet.title), artist: v.snippet.channelTitle,
    };
    cache[k] = hit; saveCache();
    return hit;
  }

  // Check a YouTube API key with the cheapest call there is (1 quota unit; a search costs 100),
  // and turn Google's error into what to fix.
  async function testYouTubeKey(key) {
    if (!key) return { ok: false, message: 'No key saved yet.' };
    let res, data;
    try {
      res = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=id&id=dQw4w9WgXcQ&key=${encodeURIComponent(key)}`);
      data = await res.json().catch(() => ({}));
    } catch {
      return { ok: false, message: 'Couldn\'t reach YouTube. Check your connection and try again.' };
    }
    if (res.ok) return { ok: true, message: 'The key works: YouTube search, previews, Feed remixes and festival sets are on.' };
    const e = data.error || {};
    const why = [e.status, e.message, ...(e.errors || []).map((x) => x.reason), ...(e.details || []).map((x) => x.reason)].join(' ');
    if (/REFERRER_BLOCKED|referer/i.test(why)) return { ok: false, message: `The key's website restriction blocks this site. In Google Cloud → Credentials, add ${location.origin}/* under Website restrictions (changes can take 5 minutes).` };
    if (/SERVICE_DISABLED|accessNotConfigured|has not been used|is disabled/i.test(why)) return { ok: false, message: 'YouTube Data API v3 isn\'t enabled in this key\'s Google Cloud project. Open the YouTube Data API v3 link above and click Enable.' };
    if (/SERVICE_BLOCKED|API_KEY_SERVICE_BLOCKED/i.test(why)) return { ok: false, message: 'The key is restricted to other APIs. In Credentials, add YouTube Data API v3 to the key\'s API restrictions.' };
    if (/quotaExceeded|dailyLimitExceeded|RATE_LIMIT|rateLimitExceeded/i.test(why)) return { ok: true, message: 'The key is valid, but today\'s free quota is used up. It resets at midnight Pacific time.' };
    if (/API_KEY_INVALID|keyInvalid|API key not valid/i.test(why)) return { ok: false, message: 'Google doesn\'t recognize this key. Copy it again from Google Cloud → Credentials (it starts with AIza).' };
    return { ok: false, message: `YouTube said: ${e.message || res.status}` };
  }

  let ytReady = null;
  function loadYouTubeApi() {
    if (window.YT?.Player) return Promise.resolve();
    if (!ytReady) {
      ytReady = new Promise((resolve) => {
        const prev = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(); };
        const s = document.createElement('script');
        s.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(s);
      });
    }
    return ytReady;
  }

  // ---------- Spotify (PKCE, user's own app) ----------
  const Spotify = (() => {
    const TOK = 'crate.spotify.tokens';
    const PL = 'crate.spotify.playlist';
    const SYNCED = 'crate.spotify.synced';
    const SCOPES = 'playlist-modify-private playlist-modify-public user-read-private';
    let tokens = load(TOK, {});
    const redirectUri = () => location.origin + location.pathname;

    const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const randomString = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));

    async function connect() {
      if (!settings.spClientId) throw new Error('Paste your Spotify Client ID first');
      const verifier = randomString(64);
      const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
      const state = randomString(16);
      sessionStorage.setItem('crate.sp.verifier', verifier);
      sessionStorage.setItem('crate.sp.state', state);
      const p = new URLSearchParams({
        response_type: 'code', client_id: settings.spClientId, scope: SCOPES,
        redirect_uri: redirectUri(), code_challenge_method: 'S256', code_challenge: challenge, state,
      });
      location.assign(`https://accounts.spotify.com/authorize?${p}`);
    }

    async function tokenRequest(body) {
      const res = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: settings.spClientId, ...body }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(`Spotify: ${data.error_description || data.error || res.status}`);
      tokens = {
        access: data.access_token,
        refresh: data.refresh_token || tokens.refresh,
        exp: Date.now() + (data.expires_in || 3600) * 1000,
      };
      persist(TOK, tokens);
    }

    // Called on page load: finishes the login if Spotify redirected back with ?code=
    async function handleRedirect() {
      const q = new URLSearchParams(location.search);
      if (!q.has('code') && !q.has('error')) return null;
      const clean = () => history.replaceState(null, '', location.pathname + '#sync');
      if (q.get('error')) { clean(); return { ok: false, message: `Spotify login cancelled (${q.get('error')})` }; }
      if (q.get('state') !== sessionStorage.getItem('crate.sp.state')) { clean(); return { ok: false, message: 'Spotify login expired, please try again' }; }
      try {
        await tokenRequest({
          grant_type: 'authorization_code', code: q.get('code'), redirect_uri: redirectUri(),
          code_verifier: sessionStorage.getItem('crate.sp.verifier'),
        });
        clean();
        const me = await api('/me');
        tokens.name = me.display_name || me.id;
        tokens.userId = me.id;
        persist(TOK, tokens);
        return { ok: true, message: `Connected to Spotify as ${tokens.name}` };
      } catch (e) {
        clean();
        return { ok: false, message: e.message };
      }
    }

    async function accessToken() {
      if (!tokens.refresh && !tokens.access) throw new Error('Connect Spotify first');
      if (tokens.access && Date.now() < tokens.exp - 60000) return tokens.access;
      await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refresh });
      return tokens.access;
    }

    async function api(path, opts = {}) {
      const res = await fetch(`https://api.spotify.com/v1${path}`, {
        ...opts,
        headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
      });
      if (res.status === 204) return {};
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { const err = new Error(`Spotify ${res.status}: ${data.error?.message || res.statusText}`); err.status = res.status; throw err; }
      return data;
    }

    async function find(t) {
      const k = `sp:${keyOf(t)}`;
      if (cache[k]) return cache[k];
      const q = encodeURIComponent(`track:${stripParens(t.title).trim()} artist:${artistTokens(t.artist)[0] || t.artist}`);
      let items = (await api(`/search?type=track&limit=10&q=${q}`)).tracks?.items || [];
      let hit = best(t, items, (x) => x.name, (x) => x.artists.map((a) => a.name).join(', '));
      if (!hit) {
        items = (await api(`/search?type=track&limit=10&q=${encodeURIComponent(queryOf(t))}`)).tracks?.items || [];
        hit = best(t, items, (x) => x.name, (x) => x.artists.map((a) => a.name).join(', '));
      }
      if (!hit) return null;
      const r = {
        provider: 'spotify', uri: hit.uri, link: hit.external_urls?.spotify,
        art: hit.album?.images?.slice(-1)[0]?.url, name: hit.name, artist: hit.artists.map((a) => a.name).join(', '),
      };
      cache[k] = r; saveCache();
      return r;
    }

    // Try the current endpoint first, then the older one.
    async function createPlaylist() {
      const body = JSON.stringify({ name: 'Crate Library', public: false, description: 'Tracks saved in Crate (DJ set builder).' });
      try { return await api('/me/playlists', { method: 'POST', body }); } catch (e) {
        if (![403, 404, 405].includes(e.status) || !tokens.userId) throw e;
        return api(`/users/${encodeURIComponent(tokens.userId)}/playlists`, { method: 'POST', body });
      }
    }
    async function addItems(playlistId, uris) {
      const body = JSON.stringify({ uris });
      try { return await api(`/playlists/${playlistId}/items`, { method: 'POST', body }); } catch (e) {
        if (![403, 404, 405].includes(e.status)) throw e;
        return api(`/playlists/${playlistId}/tracks`, { method: 'POST', body });
      }
    }

    // Mirror the library into a private "Crate Library" playlist (adds what's missing).
    async function mirror(tracks, onProgress = () => {}) {
      let playlistId = localStorage.getItem(PL);
      let synced = new Set(JSON.parse(localStorage.getItem(SYNCED) || '[]'));
      const uris = [];
      const missing = [];
      for (let i = 0; i < tracks.length; i++) {
        onProgress(`Finding on Spotify… ${i + 1}/${tracks.length}`);
        const hit = await find(tracks[i]).catch(() => null);
        if (hit) uris.push(hit.uri); else missing.push(`${tracks[i].artist} - ${tracks[i].title}`);
      }
      if (!playlistId) {
        playlistId = (await createPlaylist()).id;
        localStorage.setItem(PL, playlistId);
        synced = new Set();
      }
      const toAdd = [...new Set(uris)].filter((u) => !synced.has(u));
      const push = async () => {
        for (let i = 0; i < toAdd.length; i += 100) {
          onProgress(`Adding to playlist… ${Math.min(i + 100, toAdd.length)}/${toAdd.length}`);
          await addItems(playlistId, toAdd.slice(i, i + 100));
        }
      };
      try { await push(); } catch (e) {
        if (e.status !== 404) throw e;
        playlistId = (await createPlaylist()).id; // playlist was deleted on Spotify: start a new one
        localStorage.setItem(PL, playlistId);
        await push();
      }
      toAdd.forEach((u) => synced.add(u));
      localStorage.setItem(SYNCED, JSON.stringify([...synced]));
      return { added: toAdd.length, missing, url: `https://open.spotify.com/playlist/${playlistId}` };
    }

    function disconnect() {
      tokens = {};
      localStorage.removeItem(TOK);
    }

    return {
      connect, handleRedirect, find, mirror, disconnect, redirectUri,
      get connected() { return !!(tokens.refresh || tokens.access); },
      get name() { return tokens.name || ''; },
    };
  })();

  let spReady = null;
  function loadSpotifyApi() {
    if (!spReady) {
      spReady = new Promise((resolve) => {
        window.onSpotifyIframeApiReady = (api) => resolve(api);
        const s = document.createElement('script');
        s.src = 'https://open.spotify.com/embed/iframe-api/v1';
        document.head.appendChild(s);
      });
    }
    return spReady;
  }

  // ---------- playback ----------
  const audio = new Audio();
  audio.preload = 'none';
  // A tiny silent clip played on the tap itself, so iOS lets us start the real preview after the async lookup.
  const silent = (() => {
    const b = new ArrayBuffer(46); const v = new DataView(b);
    [0x52494646, 0, 0x57415645, 0x666d7420].forEach((x, i) => v.setUint32(i * 4, x));
    v.setUint32(4, 38, true); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    v.setUint32(36, 0x64617461); v.setUint32(40, 2, true); v.setUint16(44, 0x8080);
    return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
  })();

  let state = { key: null, status: 'stopped', info: null, track: null, progress: 0 };
  let yt = null;
  let sp = null;
  let spSeeked = false;
  let reqId = 0;
  const listeners = [];
  const emit = (patch) => { state = { ...state, ...patch }; listeners.forEach((fn) => fn(state)); };

  function stopEmbeds() {
    try { yt?.destroy(); } catch { /* already gone */ }
    try { sp?.destroy(); } catch { /* already gone */ }
    yt = null; sp = null;
    const box = $('#player-embed');
    if (box) { box.innerHTML = ''; box.hidden = true; }
  }

  function stop() {
    reqId++;
    audio.pause();
    stopEmbeds();
    emit({ key: null, status: 'stopped', info: null, track: null, progress: 0 });
  }

  // A clip's first load sometimes fails on a cold connection (the server resets it) and works a moment later:
  // retry before calling it a failure.
  const LOAD_FAILED = new Set(['NotSupportedError', 'AbortError', 'NetworkError']);
  async function playAudio(info, id) {
    for (let attempt = 0; ; attempt++) {
      if (id !== reqId) return;
      audio.src = info.url; // setting src again starts a fresh load
      audio.currentTime = 0;
      try { await audio.play(); return; } catch (e) {
        if (id !== reqId) return; // another track was tapped meanwhile
        if (!LOAD_FAILED.has(e.name) || attempt >= 2) throw e;
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
  }

  async function playYouTube(info, id) {
    await loadYouTubeApi();
    if (id !== reqId) return;
    const box = $('#player-embed');
    box.hidden = false;
    box.className = 'player-embed yt';
    box.innerHTML = '<div id="yt-slot"></div>';
    yt = new YT.Player('yt-slot', {
      videoId: info.id, width: '100%', height: '100%',
      playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1 },
      events: {
        onReady: (e) => {
          // Jump toward the first chorus/drop (about 30% into the track).
          const d = e.target.getDuration();
          if (d > 90) e.target.seekTo(Math.round(d * 0.3), true);
          e.target.playVideo();
          // Phones may block autoplay: show "paused" so the next tap starts it.
          setTimeout(() => { if (id === reqId && state.status === 'loading') emit({ status: 'paused' }); }, 1500);
        },
        onStateChange: (e) => {
          if (id !== reqId) return;
          if (e.data === YT.PlayerState.PLAYING) emit({ status: 'playing' });
          else if (e.data === YT.PlayerState.PAUSED) emit({ status: 'paused' });
          else if (e.data === YT.PlayerState.ENDED) emit({ status: 'paused', progress: 1 });
        },
      },
    });
  }

  async function playSpotify(info, id) {
    const api = await loadSpotifyApi();
    if (id !== reqId) return;
    const box = $('#player-embed');
    box.hidden = false;
    box.className = 'player-embed sp';
    box.innerHTML = '<div id="sp-slot"></div>';
    spSeeked = false;
    await new Promise((resolve) => api.createController($('#sp-slot'), { uri: info.uri, width: '100%', height: 152 }, (c) => {
      sp = c;
      c.addListener('ready', () => { c.play(); resolve(); });
      c.addListener('playback_update', (e) => {
        if (id !== reqId) return;
        const { isPaused, position, duration } = e.data;
        // Full tracks (logged-in Spotify users) start near the first chorus; 30s previews play as-is.
        if (!spSeeked && duration > 60000 && position < 3000) { spSeeked = true; c.seek(Math.round(duration * 0.3 / 1000)); }
        emit({ status: isPaused ? 'paused' : 'playing', progress: duration ? position / duration : 0 });
      });
    }));
  }

  async function lookup(t) {
    const src = settings.source;
    // A track tied to a specific YouTube video (pasted link or YouTube result) always plays that video.
    if (t.ytId) {
      return { provider: 'youtube', id: t.ytId, link: `https://www.youtube.com/watch?v=${t.ytId}`,
        art: `https://i.ytimg.com/vi/${t.ytId}/default.jpg`, name: t.title, artist: t.artist };
    }
    // Catalog results come with their own clip; use it unless a full-track source is chosen.
    if (t._info && src === 'auto') return t._info;
    if (isUnknown(t)) return null;
    if (src === 'youtube') return findYouTube(t);
    if (src === 'spotify') return Spotify.find(t);
    let hit = await findPreview(t);
    if (!hit && settings.ytKey) hit = await findYouTube(t).catch(() => null);
    if (!hit && Spotify.connected) hit = await Spotify.find(t).catch(() => null);
    return hit;
  }

  async function play(t) {
    const id = ++reqId;
    const key = keyOf(t);
    audio.pause();
    stopEmbeds();
    // Unlock audio on iOS while we're still inside the tap.
    if (settings.source === 'auto' && !t.ytId) { audio.src = silent; audio.play().catch(() => {}); }
    emit({ key, status: 'loading', track: t, info: null, progress: 0 });
    try {
      const info = await lookup(t);
      if (id !== reqId) return;
      if (!info) {
        emit({ key: null, status: 'stopped', track: null });
        throw new Error(missMessage(t));
      }
      emit({ info });
      if (info.provider === 'youtube') await playYouTube(info, id);
      else if (info.provider === 'spotify') await playSpotify(info, id);
      else {
        try { await playAudio(info, id); } catch (e) {
          if (!LOAD_FAILED.has(e.name) || id !== reqId) throw e;
          // The clip still won't load: try the same song from the other preview source.
          const other = await findPreview(t, info.provider).catch(() => null);
          if (id !== reqId) return;
          if (!other) throw new Error(`Found “${t.title}”, but its preview wouldn't load. Check your connection and try again.`);
          emit({ info: other });
          await playAudio(other, id).catch((err) => {
            if (LOAD_FAILED.has(err.name)) throw new Error(`Found “${t.title}”, but its preview wouldn't load. Check your connection and try again.`);
            throw err;
          });
        }
      }
    } catch (e) {
      if (id !== reqId) return;
      if (e.name === 'NotAllowedError') { emit({ status: 'paused' }); return; } // browser wants another tap
      emit({ key: null, status: 'stopped', track: null, info: null });
      throw e;
    }
  }

  function pause() {
    if (state.info?.provider === 'youtube') yt?.pauseVideo?.();
    else if (state.info?.provider === 'spotify') sp?.pause?.();
    else audio.pause();
  }

  function resume() {
    if (state.info?.provider === 'youtube') yt?.playVideo?.();
    else if (state.info?.provider === 'spotify') sp?.resume?.();
    else audio.play().catch(() => {});
  }

  // Tap a track: play it, or pause/resume if it's already the current one.
  async function toggle(t) {
    const key = keyOf(t);
    if (state.key === key && state.status !== 'stopped') {
      if (state.status === 'playing') pause();
      else if (state.status === 'paused') resume();
      return;
    }
    await play(t);
  }

  audio.addEventListener('playing', () => { if (state.info && audio.src !== silent) emit({ status: 'playing' }); });
  audio.addEventListener('pause', () => { if (state.info && !['youtube', 'spotify'].includes(state.info.provider)) emit({ status: 'paused' }); });
  audio.addEventListener('ended', () => { if (state.info && audio.src !== silent) emit({ status: 'paused', progress: 1 }); });
  audio.addEventListener('timeupdate', () => {
    if (state.info && audio.duration && audio.src !== silent) emit({ progress: audio.currentTime / audio.duration });
  });

  function seek(fraction) {
    if (!state.info) return;
    if (state.info.provider === 'youtube' && yt?.getDuration) yt.seekTo(yt.getDuration() * fraction, true);
    else if (state.info.provider === 'spotify') { /* Spotify embed has its own scrubber */ }
    else if (audio.duration) audio.currentTime = audio.duration * fraction;
  }

  return {
    keyOf, jsonp, score, testYouTubeKey, toggle, play, pause, resume, stop, seek, Spotify, loadYouTubeApi,
    onChange: (fn) => listeners.push(fn),
    get state() { return state; },
    get settings() { return settings; },
    saveSettings,
    clearCache() { cache = {}; saveCache(); },
  };
})();
