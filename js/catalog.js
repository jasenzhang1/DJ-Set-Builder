// Catalog search: any artist or track, not just the curated crates.
//   Deezer  : full catalog search, artist pages and 30-second clips (no key).
//   Apple   : fallback track search if Deezer is unreachable (no key).
//   YouTube : remixes, edits and bootlegs that only exist there (user's API key),
//             plus pasted YouTube links, which need no key at all.
const Catalog = (() => {
  const LS_YT = 'crate.ytSearchCache.v1';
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

  const ytTrack = (id, rawTitle, channel, art) => ({
    ...splitYtTitle(rawTitle, channel),
    ytId: id,
    channel: String(channel || '').replace(/\s*-\s*Topic$/i, ''),
    art: art || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    source: `https://www.youtube.com/watch?v=${id}`,
  });

  const dzTrack = (r) => ({
    title: r.title,
    // Artist top-track lists include every contributor; search results only the main artist (filled in later).
    artist: r.contributors ? Meta.deezerCredit(r.contributors, r.artist?.name || '') : (r.artist?.name || ''),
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
      title: r.trackName, artist: r.artistName, album: r.collectionName,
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
  async function releaseTracks(rel) {
    const data = await deezer(`album/${rel.id}/tracks?limit=100`);
    return (data.data || []).map((r) => dzTrack({ ...r, album: { title: rel.title, cover_medium: rel.art } }));
  }

  // YouTube search with the user's API key. Each search costs 100 of the 10,000 free daily units, so cache it.
  async function youtube(q) {
    const key = Player.settings.ytKey;
    if (!key) throw new Error('Add a YouTube API key in Connect to search YouTube');
    let cache = {};
    try { cache = JSON.parse(localStorage.getItem(LS_YT) || '{}'); } catch { /* ignore */ }
    const ck = q.toLowerCase().trim();
    if (cache[ck] && Date.now() - cache[ck].ts < 7 * 864e5) return cache[ck].items;
    const res = await fetch(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=20&q=${encodeURIComponent(q)}&key=${encodeURIComponent(key)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(`YouTube: ${data.error?.message || res.status}`);
    const items = (data.items || []).map((v) => ytTrack(v.id.videoId, v.snippet.title, v.snippet.channelTitle, v.snippet.thumbnails?.medium?.url));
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

  return { search, artistTop, discography, releaseTracks, youtube, youtubeLink, ytIdFrom, ytTrack, dzTrack };
})();
