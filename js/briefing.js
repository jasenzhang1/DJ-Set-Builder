// Daily briefing: what a DJ should know about this morning.
//   A scheduled Claude agent researches it every morning at about 6 AM Pacific (on the Claude plan, no API key)
//   and publishes data/briefings/<date>.json; this page only reads those files. Nothing here calls the API.
//   Files in the repo are public, so they carry no follow list: whether an item is from an artist you follow
//   is worked out here, from your own follows.
const Briefing = (() => {
  const KEEP = 7;
  const SECTIONS = [
    { key: 'new_drops', title: 'New drops', note: 'out in the last few days' },
    { key: 'trending', title: 'Trending in EDM', note: 'DJ sets, Beatport and dance charts' },
    { key: 'trending_pop', title: 'Trending beyond EDM', note: 'pop, rock, hip-hop and the mainstream: TikTok, Spotify and Billboard' },
    { key: 'remixes', title: 'Fresh remixes & viral mashups', note: 'new uploads from YouTube remixers' },
    { key: 'edits', title: 'Edits & IDs', note: 'bootlegs and IDs from SoundCloud and DJ sets' },
    { key: 'asian', title: 'Asian & Asian American', note: 'Asian and Asian American artists and tracks going viral' },
    { key: 'upcoming', title: 'Coming up', note: 'announced, not out yet' },
    { key: 'news', title: 'Worth knowing', note: '' },
  ];
  const TYPES = ['single', 'remix', 'edit', 'mashup', 'bootleg', 'ep', 'album', 'id', 'trend', 'news'];
  // 'upcoming' isn't shown in the briefing itself: Following > Coming soon shows it for artists you follow.

  // Briefings built in this browser with an API key are no longer used: forget them so the agent's always shows.
  try { localStorage.removeItem('crate.briefing.v1'); } catch { /* ignore */ }

  const OFFICIAL = new Set(['single', 'remix', 'ep', 'album']);
  const FAN_SITE = /(^|\.)(youtube\.com|youtu\.be|soundcloud\.com)$/i;
  const official = (x) => {
    if (!OFFICIAL.has(x.type)) return false;
    try { return !FAN_SITE.test(new URL(x.source).hostname); } catch { return true; }
  };
  const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local

  const s = (v) => (typeof v === 'string' ? v.trim() : '');
  function clean(input) {
    const out = { headline: s(input?.headline), summary: s(input?.summary) };
    for (const sec of SECTIONS) {
      out[sec.key] = (Array.isArray(input?.[sec.key]) ? input[sec.key] : [])
        .map((x) => ({
          artist: s(x?.artist), title: s(x?.title), type: TYPES.includes(x?.type) ? x.type : 'news',
          date: /^\d{4}-\d{2}-\d{2}$/.test(s(x?.date)) ? s(x.date) : '', why: s(x?.why),
          source: /^https?:\/\//.test(s(x?.source)) ? s(x.source) : '',
        }))
        .filter((x) => x.title);
    }
    return out;
  }

  // ---------- briefings the morning agent wrote (data/briefings/) ----------
  let list = [];
  let fetched = 0;
  let loaded = false;
  async function refresh() {
    if (Date.now() - fetched < 60e3) return; // at most once a minute
    fetched = Date.now();
    try {
      const res = await fetch('data/briefings/index.json', { cache: 'no-cache' });
      if (!res.ok) return;
      const files = ((await res.json()).briefings || []).slice(-KEEP).reverse();
      const got = await Promise.all(files.map(async (f) => {
        try {
          const r = await fetch(f.file, { cache: 'no-cache' });
          if (!r.ok) return null;
          const b = await r.json();
          return { day: b.day, at: b.at || `${b.day}T06:00:00`, data: clean(b.data || b) };
        } catch { return null; }
      }));
      list = got.filter((b) => b && /^\d{4}-\d{2}-\d{2}$/.test(b.day)).sort((a, b) => b.day.localeCompare(a.day));
    } catch { /* offline: keep what we had */ } finally { loaded = true; }
  }

  // Is this item from (or remixed by) an artist you follow? Matched on whole words of the name.
  const plain = (v) => ` ${String(v || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
  function followed(x) {
    const hay = plain(`${x.artist} ${x.title}`);
    return (Store.state.follows || []).some((a) => { const n = plain(a.name).trim(); return n && hay.includes(` ${n} `); });
  }

  return {
    SECTIONS, refresh, followed,
    get all() { return list; },
    get loaded() { return loaded; },
    get today() { return list.find((b) => b.day === today()) || null; },
    // Announced releases from followed artists, from the latest briefing.
    // Following shows official releases only: no edits, bootlegs or mashups, nothing sourced from a fan upload site.
    upcoming() {
      const now = today();
      return (list[0]?.data.upcoming || []).filter((x) => official(x) && followed(x) && (!x.date || x.date >= now));
    },
  };
})();
