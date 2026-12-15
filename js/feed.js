// New-release feed for followed artists.
//   Deezer: each artist's singles, EPs and albums (label-supplied release dates), including remix singles credited to them.
//   YouTube (if a key is set): the newest "<artist> remix" uploads, for edits and bootlegs that never reach streaming.
// Refreshes at most once a day on its own; results are cached in this browser.
const Feed = (() => {
  const CACHE = 'crate.feed.v1';
  const SEEN = 'crate.feedSeen.v1';
  const DAYS = 45;
  const YT_DAYS = 14;
  const YT_MAX_ARTISTS = 15; // each YouTube search costs 100 of the 10,000 free daily units

  const dz = (path) => Player.jsonp(`https://api.deezer.com/${path}${path.includes('?') ? '&' : '?'}output=jsonp`);
  const load = () => { try { return JSON.parse(localStorage.getItem(CACHE)) || null; } catch { return null; } };
  const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local time

  async function forArtist(a, cutoff) {
    const d = await dz(`artist/${a.id}/albums?limit=40`);
    return (d.data || [])
      .filter((r) => r.release_date && r.release_date >= cutoff)
      .map((r) => ({
        kind: 'release', id: `dz${r.id}`, albumId: r.id, type: r.record_type || 'single',
        title: r.title, artist: a.name, artistId: a.id, date: r.release_date,
        art: r.cover_medium, link: r.link,
      }));
  }

  async function refresh(follows, onProgress = () => {}) {
    const cutoff = new Date(Date.now() - DAYS * 864e5).toISOString().slice(0, 10);
    const items = [];
    const errors = [];
    for (let i = 0; i < follows.length; i += 5) {
      onProgress(`Checking ${Math.min(i + 5, follows.length)} of ${follows.length} artists…`);
      const batch = await Promise.allSettled(follows.slice(i, i + 5).map((a) => forArtist(a, cutoff)));
      batch.forEach((r, j) => (r.status === 'fulfilled' ? items.push(...r.value) : errors.push(follows[i + j].name)));
    }
    if (Player.settings.ytKey) {
      const after = new Date(Date.now() - YT_DAYS * 864e5).toISOString().slice(0, 10);
      for (const a of follows.slice(0, YT_MAX_ARTISTS)) {
        onProgress(`Checking YouTube for new ${a.name} remixes…`);
        try {
          const res = await fetch(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&order=date&maxResults=6&publishedAfter=${after}T00:00:00Z&q=${encodeURIComponent(`${a.name} remix`)}&key=${encodeURIComponent(Player.settings.ytKey)}`);
          const data = await res.json();
          if (!res.ok) throw new Error(data.error?.message || res.status);
          const name = a.name.toLowerCase();
          for (const v of data.items || []) {
            const t = Catalog.ytTrack(v.id.videoId, v.snippet.title, v.snippet.channelTitle, v.snippet.thumbnails?.medium?.url);
            if (!`${t.artist} ${t.title}`.toLowerCase().includes(name)) continue; // keep uploads that name the artist
            items.push({ kind: 'youtube', id: `yt${t.ytId}`, type: 'YouTube', title: t.title, artist: t.artist, artistId: a.id,
              date: v.snippet.publishedAt.slice(0, 10), art: t.art, link: t.source, track: t });
          }
        } catch (e) { errors.push(`YouTube (${e.message})`); break; }
      }
    }
    const seen = new Set();
    const unique = items.filter((x) => !seen.has(x.id) && seen.add(x.id)).sort((a, b) => b.date.localeCompare(a.date));
    const result = { day: today(), at: new Date().toISOString(), items: unique, errors };
    try { localStorage.setItem(CACHE, JSON.stringify(result)); } catch { /* full */ }
    return result;
  }

  const albumTracks = async (albumId) => ((await dz(`album/${albumId}/tracks?limit=50`)).data || []);

  return {
    refresh, albumTracks,
    get cached() { return load(); },
    get stale() { const c = load(); return !c || c.day !== today(); },
    unseen() {
      const c = load();
      const last = localStorage.getItem(SEEN) || '';
      return c ? c.items.filter((x) => x.date > last).length : 0;
    },
    markSeen() { const c = load(); if (c?.items[0]) localStorage.setItem(SEEN, c.items[0].date); },
  };
})();
