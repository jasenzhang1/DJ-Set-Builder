// Daily briefing: what a DJ should know about this morning, researched by Claude with web search.
//   Normally a scheduled Claude agent writes it every morning to data/briefings/<date>.json (on the Claude plan,
//   no API key); this page reads those files. "Build now" can also make one here with your own API key.
//   Files in the repo are public, so they carry no follow list: whether an item is from an artist you follow
//   is worked out here, from your own follows.
//   New drops, what's trending (TikTok, charts, sets), edits and mashups going around, announced releases,
//   and other news, tuned to the artists you follow, your library and your taste profile (from Ask).
// One briefing a day, built the first time the Feed is opened that day; the last week is kept in this browser.
const Briefing = (() => {
  const KEY = 'crate.briefing.v1';
  const KEEP = 7;
  const SECTIONS = [
    { key: 'new_drops', title: 'New drops', note: 'out in the last few days' },
    { key: 'trending', title: 'Trending', note: 'TikTok, charts and DJ sets' },
    { key: 'edits', title: 'Edits & mashups', note: 'bootlegs, mashups and IDs going around' },
    { key: 'upcoming', title: 'Coming up', note: 'announced, not out yet' },
    { key: 'news', title: 'Worth knowing', note: '' },
  ];
  const TYPES = ['single', 'remix', 'edit', 'mashup', 'bootleg', 'ep', 'album', 'id', 'trend', 'news'];

  const OFFICIAL = new Set(['single', 'remix', 'ep', 'album']);
  const FAN_SITE = /(^|\.)(youtube\.com|youtu\.be|soundcloud\.com)$/i;
  const official = (x) => {
    if (!OFFICIAL.has(x.type)) return false;
    try { return !FAN_SITE.test(new URL(x.source).hostname); } catch { return true; }
  };
  const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
  const persist = (list) => { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, KEEP))); } catch { /* full */ } };

  const str = { type: 'string' };
  const ITEM = {
    type: 'object',
    properties: {
      artist: { type: 'string', description: 'Primary artist(s) as credited; "" for a news item' },
      title: { type: 'string', description: 'Exact track title as on streaming services, a specific remix or edit in parentheses; for a news item, a short headline' },
      type: { type: 'string', enum: TYPES },
      date: { type: 'string', description: 'Release, upload or announcement date as YYYY-MM-DD; for upcoming, the announced release date; "" if unknown' },
      why: { type: 'string', description: 'One or two sentences: what it is and why this DJ should care' },
      source: { type: 'string', description: 'A URL from your search results that backs this item' },
    },
    required: ['artist', 'title', 'type', 'date', 'why', 'source'],
    additionalProperties: false,
  };
  const SCHEMA = {
    type: 'object',
    properties: {
      headline: { type: 'string', description: 'One line: the single most important thing today' },
      summary: { type: 'string', description: 'Two or three sentences on the shape of the day' },
      ...Object.fromEntries(SECTIONS.map((s) => [s.key, { type: 'array', items: ITEM }])),
    },
    required: ['headline', 'summary', ...SECTIONS.map((s) => s.key)],
    additionalProperties: false,
  };

  const SYSTEM = `You write a DJ's morning briefing inside a DJ app: what's worth their attention today, like a sharp assistant who read everything overnight.

Use web search to find what's new since the last briefing (or the last few days if there wasn't one), across:
- new_drops: notable releases out in the last few days, first from artists they follow, then in the styles they play.
- trending: tracks taking off right now: TikTok and Reels sounds, Shazam and Beatport movers, tracks turning up across recent DJ sets.
- edits: edits, mashups, bootlegs and IDs going around (SoundCloud free downloads, YouTube, big sets).
- upcoming: official releases (single, remix, EP, album) announced for the coming weeks, especially from followed artists: announced by the artist or label on Instagram, TikTok or X, in press, or with a pre-save. Give the release date when one was announced. No fan edits, bootlegs or fan uploads here; they belong in edits.
- news: anything else a DJ should know today (lineups, tours, label news), briefly.

Everything must come from your search results, with its source URL and a date. Only include what you can confirm, and skip or shorten a section rather than pad it; an empty section is fine. Use exact titles as on streaming services with a specific remix or edit in parentheses, so the app can find that version. Weigh what you pick by their taste profile and library; leave out what's already in their library unless it's newly blowing up.

Call the brief tool once with the whole briefing. Don't write it as text.`;

  function context() {
    const follows = (Store.state.follows || []).map((a) => a.name);
    const tracks = Store.state.tracks || [];
    // The library in brief: who and what they collect, and their latest saves.
    const count = (key) => {
      const m = new Map();
      for (const t of tracks) for (const v of key(t)) if (v) m.set(v, (m.get(v) || 0) + 1);
      return [...m].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([v, n]) => `${v} (${n})`).join(', ');
    };
    const latest = tracks.slice(-40).map((t) => `${t.artist} - ${t.title}`).join('\n');
    const prev = load().find((b) => b.day !== today());
    return [
      `Today is ${today()}.${prev ? ` The last briefing was on ${prev.day}.` : ' This is their first briefing.'}`,
      `<followed_artists>\n${follows.join(', ') || 'None yet.'}\n</followed_artists>`,
      `<library tracks="${tracks.length}">\nTop artists: ${count((t) => String(t.artist).split(/,|&| feat\.? /i).map((s) => s.trim()))}\nGenres: ${count((t) => [t.genre])}\nLatest saves:\n${latest}\n</library>`,
      `<taste_profile>\n${typeof Ask !== 'undefined' ? Ask.profileText() : ''}\n</taste_profile>`,
      prev ? `<last_briefing>\n${SECTIONS.flatMap((s) => (prev.data[s.key] || []).map((x) => `${x.artist} - ${x.title}`)).join('\n')}\n</last_briefing>\nDon't repeat these unless something changed.` : '',
      'Write today\'s briefing.',
    ].filter(Boolean).join('\n\n');
  }

  const s = (v) => (typeof v === 'string' ? v.trim() : '');
  function clean(input) {
    if (!input || typeof input !== 'object' || !s(input.headline)) throw new Error('The briefing came back incomplete. Try again.');
    const out = { headline: s(input.headline), summary: s(input.summary) };
    for (const sec of SECTIONS) {
      out[sec.key] = (Array.isArray(input[sec.key]) ? input[sec.key] : [])
        .map((x) => ({
          artist: s(x?.artist), title: s(x?.title), type: TYPES.includes(x?.type) ? x.type : 'news',
          date: /^\d{4}-\d{2}-\d{2}$/.test(s(x?.date)) ? s(x.date) : '', why: s(x?.why),
          source: /^https?:\/\//.test(s(x?.source)) ? s(x.source) : '',
        }))
        .filter((x) => x.title);
    }
    return out;
  }

  let building = null;
  async function build(onProgress = () => {}) {
    if (building) return building;
    building = (async () => {
      if (!Curator.key) throw new Error('Add your Anthropic API key in Connect to get a daily briefing.');
      const Anthropic = await Curator.sdk();
      const client = new Anthropic({ apiKey: Curator.key, dangerouslyAllowBrowser: true });
      const tools = [
        { type: 'web_search_20260318', name: 'web_search', max_uses: 14 },
        { name: 'brief', description: 'Deliver the finished briefing. Call once.', strict: true, eager_input_streaming: true, input_schema: SCHEMA },
      ];
      const messages = [{ role: 'user', content: context() }];
      let container;
      let nudged = false;
      try {
        for (let turn = 0; turn < 8; turn++) {
          const stream = client.beta.messages.stream({
            model: Curator.MODEL,
            max_tokens: 64000,
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            output_config: { effort: 'medium' },
            system: SYSTEM,
            tools,
            messages,
            ...(container ? { container } : {}),
          });
          stream.on('connect', () => onProgress(turn ? 'Still reading…' : 'Reading the overnight news…'));
          stream.on('contentBlock', (b) => {
            if (b.type === 'server_tool_use' && b.name === 'web_search' && b.input?.query) onProgress(`Searching: “${b.input.query}”`);
            if (b.type === 'tool_use' && b.name === 'brief') onProgress('Writing your briefing…');
          });
          const msg = await stream.finalMessage();
          if (msg.container?.id) container = msg.container.id;
          if (msg.stop_reason === 'refusal') throw new Error('Claude declined to write the briefing. Try again later.');
          if (msg.stop_reason === 'max_tokens') throw new Error('The briefing ran too long. Try again.');
          const call = msg.content.find((b) => b.type === 'tool_use' && b.name === 'brief');
          if (call) {
            const entry = { day: today(), at: new Date().toISOString(), data: clean(call.input) };
            persist([entry, ...load().filter((b) => b.day !== entry.day)]);
            return entry;
          }
          messages.push({ role: 'assistant', content: msg.content });
          if (msg.stop_reason === 'pause_turn') continue; // server-side search paused: resume as-is
          if (nudged) break;
          nudged = true;
          if (msg.stop_reason === 'tool_use') {
            messages.push({ role: 'user', content: msg.content.filter((b) => b.type === 'tool_use').map((b) => ({ type: 'tool_result', tool_use_id: b.id, content: 'Unknown tool. Call brief.', is_error: true })) });
          } else {
            messages.push({ role: 'user', content: 'Call brief now with the finished briefing.' });
          }
        }
        throw new Error('Claude didn\'t finish the briefing. Try again.');
      } catch (e) {
        if (e instanceof Anthropic.AuthenticationError) throw new Error('Your Anthropic API key was rejected. Check it in Connect.');
        if (e instanceof Anthropic.PermissionDeniedError) throw new Error(`Anthropic: ${e.message}`);
        if (e instanceof Anthropic.RateLimitError) throw new Error('Anthropic rate limit hit. Wait a minute and try again.');
        if (e instanceof Anthropic.BadRequestError) throw new Error(`Anthropic rejected the request: ${e.message}`);
        if (e instanceof Anthropic.APIError) throw new Error(`Anthropic error ${e.status ?? ''}: ${e.message}`);
        throw e;
      }
    })();
    try { return await building; } finally { building = null; }
  }

  // ---------- briefings the morning agent wrote (data/briefings/) ----------
  let remote = [];
  let fetched = 0;
  async function refresh() {
    if (Date.now() - fetched < 5 * 60e3) return; // at most every 5 minutes
    fetched = Date.now();
    try {
      const res = await fetch('data/briefings/index.json', { cache: 'no-cache' });
      if (!res.ok) return;
      const list = (await res.json()).briefings || [];
      const files = list.slice(-KEEP).reverse();
      const got = await Promise.all(files.map(async (f) => {
        try {
          const r = await fetch(f.file, { cache: 'no-cache' });
          if (!r.ok) return null;
          const b = await r.json();
          return { day: b.day, at: b.at || `${b.day}T06:00:00`, by: 'agent', data: clean(b.data || b) };
        } catch { return null; }
      }));
      remote = got.filter((b) => b && /^\d{4}-\d{2}-\d{2}$/.test(b.day));
    } catch { /* offline: keep what we had */ }
  }
  // Newest first, one per day: the agent's, or one built here if it's newer.
  function all() {
    const byDay = new Map();
    for (const b of [...remote, ...load()]) {
      const have = byDay.get(b.day);
      if (!have || (Date.parse(b.at) || 0) > (Date.parse(have.at) || 0)) byDay.set(b.day, b);
    }
    return [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day)).slice(0, KEEP);
  }
  // Is this item from (or remixed by) an artist you follow? Matched on whole words of the name.
  const plain = (v) => ` ${String(v || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
  function followed(x) {
    const hay = plain(`${x.artist} ${x.title}`);
    return (Store.state.follows || []).some((a) => { const n = plain(a.name).trim(); return n && hay.includes(` ${n} `); });
  }

  return {
    SECTIONS, build, refresh, followed,
    get all() { return all(); },
    get today() { return all().find((b) => b.day === today()) || null; },
    get busy() { return !!building; },
    // Announced releases from followed artists, from the latest briefing.
    // Following shows official releases only: no edits, bootlegs or mashups, nothing sourced from a fan upload site.
    upcoming() {
      const now = today();
      const b = all()[0];
      return (b?.data.upcoming || []).filter((x) => official(x) && followed(x) && (!x.date || x.date >= now));
    },
  };
})();
