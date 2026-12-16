// Crate curator: turns a prompt like "songs from 2015" into a new crate.
//   With an Anthropic API key: Claude researches the prompt with web search and hand-picks tracks,
//     each with a reason, a role (anthem / groover) and a source.
//   Without a key: the best-matching Deezer playlist becomes the crate.
const Curator = (() => {
  const KEY = 'crate.anthropicKey';
  const SDK_URL = 'https://esm.sh/@anthropic-ai/sdk@1.21.0';
  const MODEL = 'claude-opus-5-5';

  let sdkPromise = null;
  const loadSdk = () => (sdkPromise ||= import(SDK_URL).then((m) => m.default));

  const str = { type: 'string' };
  const CRATE_SCHEMA = {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Short crate title, e.g. "2015 Party Throwbacks"' },
      summary: { type: 'string', description: 'Two or three sentences: what the crate is and where the picks came from' },
      tracks: {
        type: 'array',
        description: '25 to 40 tracks',
        items: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Official track title as on streaming services. Put a specific remix in parentheses, e.g. "Lean On (Tiësto Remix)"' },
            artist: { type: 'string', description: 'Primary artist(s) as credited, joined with " & "' },
            role: { type: 'string', enum: ['anthem', 'groover', 'other'] },
            genre: str,
            tags: { type: 'array', items: str, description: '1-4 short lowercase tags, e.g. "2015", "vocal", "viral"' },
            why: { type: 'string', description: 'One sentence on why it fits this crate and how a DJ would use it' },
            source: { type: 'string', description: 'A URL from your search results that backs this pick, or ""' },
          },
          required: ['title', 'artist', 'role', 'genre', 'tags', 'why', 'source'],
          additionalProperties: false,
        },
      },
      sets: {
        type: 'array',
        description: 'Up to 6 real DJ sets or tracklists worth digging through, found in search results',
        items: {
          type: 'object',
          properties: { title: str, url: str, date: str, note: str },
          required: ['title', 'url', 'date', 'note'],
          additionalProperties: false,
        },
      },
      charts: {
        type: 'array',
        description: 'Up to 6 charts or playlists related to the prompt, found in search results',
        items: { type: 'object', properties: { title: str, url: str }, required: ['title', 'url'], additionalProperties: false },
      },
    },
    required: ['title', 'summary', 'tracks', 'sets', 'charts'],
    additionalProperties: false,
  };

  const SYSTEM = `You curate "crates" for a DJ app. A crate is a list of 25 to 40 tracks a DJ should dig into, built around the user's prompt (an era, a genre, a vibe, an artist, an event).

How to work:
- Use web_search to ground the picks in real data: year-end charts, Beatport/Traxsource charts, festival and club tracklists, radio and streaming data, articles. Do a few focused searches, not dozens.
- Only include tracks that really exist. Use the exact title and primary artist as they appear on streaming services, so the app can find each one in Deezer and YouTube search.
- Roles: "anthem" is a big recognisable peak-time or singalong record. "groover" is a rolling, DJ-friendly track that carries the floor between anthems (often tech house or house). "other" is anything that is neither. Aim for a useful mix of anthems and groovers when the prompt allows it.
- For "source", "sets" and "charts", only use URLs that appeared in your search results. Never invent a URL; use "" or leave the list short instead.
- Leave BPM and key out: the DJ takes them from Rekordbox.

When you have the list, call save_crate exactly once with the whole crate. Do not write the crate out as text.`;

  const getKey = () => localStorage.getItem(KEY) || '';
  const setKey = (v) => (v ? localStorage.setItem(KEY, v.trim()) : localStorage.removeItem(KEY));

  function clean(input, prompt) {
    const tracks = (Array.isArray(input?.tracks) ? input.tracks : [])
      .filter((t) => t && typeof t.title === 'string' && t.title.trim() && typeof t.artist === 'string' && t.artist.trim())
      .map((t) => ({
        title: t.title.trim(),
        artist: t.artist.trim(),
        role: ['anthem', 'groover', 'other'].includes(t.role) ? t.role : 'other',
        genre: String(t.genre || ''),
        tags: Array.isArray(t.tags) ? t.tags.map(String).slice(0, 4) : [],
        why: String(t.why || ''),
        source: /^https?:\/\//.test(t.source || '') ? t.source : '',
      }));
    if (!tracks.length) throw new Error('Claude returned an empty crate. Try rewording the prompt.');
    const okUrl = (x) => x && /^https?:\/\//.test(x.url || '');
    return {
      title: String(input.title || prompt),
      summary: String(input.summary || ''),
      tracks,
      sets: (input.sets || []).filter(okUrl).slice(0, 6),
      charts: (input.charts || []).filter(okUrl).slice(0, 6),
    };
  }

  async function withClaude(prompt, onProgress) {
    const Anthropic = await loadSdk();
    // The key is the user's own, typed into this page and kept in this browser only.
    const client = new Anthropic({ apiKey: getKey(), dangerouslyAllowBrowser: true });
    const tools = [
      { type: 'web_search_20260318', name: 'web_search', max_uses: 8 },
      {
        name: 'save_crate',
        description: 'Save the finished crate. Call once, at the end, with every track.',
        strict: true,
        eager_input_streaming: true,
        input_schema: CRATE_SCHEMA,
      },
    ];
    const messages = [{ role: 'user', content: `Make a crate for: ${prompt}` }];
    let container;
    let nudged = false;

    try {
      for (let turn = 0; turn < 8; turn++) {
        const stream = client.beta.messages.stream({
          model: MODEL,
          max_tokens: 64000,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          output_config: { effort: 'medium' },
          system: SYSTEM,
          tools,
          messages,
          ...(container ? { container } : {}),
        });
        stream.on('contentBlock', (b) => {
          if (b.type === 'server_tool_use' && b.name === 'web_search' && b.input?.query) onProgress(`Searching the web: “${b.input.query}”`);
          if (b.type === 'tool_use' && b.name === 'save_crate') onProgress('Writing the crate…');
        });
        stream.on('connect', () => onProgress(turn ? 'Still researching…' : 'Claude is researching…'));
        const msg = await stream.finalMessage();
        if (msg.container?.id) container = msg.container.id;

        if (msg.stop_reason === 'refusal') throw new Error('Claude declined this prompt. Try wording it differently.');
        if (msg.stop_reason === 'max_tokens') throw new Error('The crate came out too long. Try a narrower prompt.');

        const call = msg.content.find((b) => b.type === 'tool_use' && b.name === 'save_crate');
        if (call) return clean(call.input, prompt);

        messages.push({ role: 'assistant', content: msg.content });
        if (msg.stop_reason === 'pause_turn') continue; // server-side search loop paused: resume as-is
        if (nudged) break;
        nudged = true;
        if (msg.stop_reason === 'tool_use') {
          // Answer any other tool call so the conversation stays valid, then ask for the crate.
          messages.push({
            role: 'user',
            content: msg.content.filter((b) => b.type === 'tool_use').map((b) => ({ type: 'tool_result', tool_use_id: b.id, content: 'Unknown tool. Call save_crate.', is_error: true })),
          });
        } else {
          messages.push({ role: 'user', content: 'Call save_crate now with the finished crate.' });
        }
      }
      throw new Error('Claude did not finish the crate. Try again.');
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw new Error('Your Anthropic API key was rejected. Check it in Connect.');
      if (e instanceof Anthropic.PermissionDeniedError) throw new Error(`Anthropic: ${e.message}`);
      if (e instanceof Anthropic.RateLimitError) throw new Error('Anthropic rate limit hit. Wait a minute and try again.');
      if (e instanceof Anthropic.BadRequestError) throw new Error(`Anthropic rejected the request: ${e.message}`);
      if (e instanceof Anthropic.APIError) throw new Error(`Anthropic error ${e.status ?? ''}: ${e.message}`);
      throw e;
    }
  }

  // No key: use the most popular matching Deezer playlist as the crate.
  async function withDeezer(prompt, onProgress) {
    onProgress('Finding playlists on Deezer…');
    const dz = (path) => Player.jsonp(`https://api.deezer.com/${path}${path.includes('?') ? '&' : '?'}output=jsonp`);
    const found = await dz(`search/playlist?limit=10&q=${encodeURIComponent(prompt)}`);
    const seen = new Set();
    const lists = (found.data || []).filter((p) => p.nb_tracks >= 12 && p.nb_tracks <= 300 && !seen.has(p.id) && seen.add(p.id));
    if (!lists.length) throw new Error(`No Deezer playlists match “${prompt}”. Try different words, or add an Anthropic API key in Connect.`);
    // Search results carry no popularity, so look up the top few and take the most-followed one.
    const details = await Promise.all(lists.slice(0, 5).map((p) => dz(`playlist/${p.id}`).catch(() => null)));
    const pl = details.filter((p) => p && !p.error).sort((a, b) => (b.fans || 0) - (a.fans || 0))[0] || lists[0];
    onProgress(`Loading “${pl.title}”…`);
    const items = await dz(`playlist/${pl.id}/tracks?limit=50`);
    const tracks = (items.data || []).filter((t) => t.title && t.artist?.name).map((t) => ({
      title: t.title, artist: t.artist.name, role: 'other', genre: '', tags: [], why: '', source: t.link,
    }));
    if (!tracks.length) throw new Error('That playlist came back empty. Try again.');
    return {
      title: prompt,
      summary: `Built from the Deezer playlist “${pl.title}” by ${pl.creator?.name || pl.user?.name || "a Deezer user"}. Add an Anthropic API key in Connect to have Claude research and hand-pick crates instead, with a reason for every track.`,
      tracks,
      sets: [],
      charts: [{ title: `${pl.title} on Deezer`, url: pl.link }],
    };
  }

  async function create(prompt, onProgress = () => {}) {
    prompt = prompt.trim();
    if (!prompt) throw new Error('Type what the crate should be about');
    const useClaude = !!getKey();
    const body = useClaude ? await withClaude(prompt, onProgress) : await withDeezer(prompt, onProgress);
    return {
      ...body,
      id: `c${Date.now().toString(36)}`,
      prompt,
      by: useClaude ? 'claude' : 'deezer',
      date: new Date().toISOString().slice(0, 10),
    };
  }

  return {
    create, MODEL,
    sdk: loadSdk, // the Anthropic SDK, loaded on first use (js/ask.js shares it)
    get key() { return getKey(); },
    set key(v) { setKey(v); },
  };
})();
