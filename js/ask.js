// Ask: a conversation about music with Claude, like talking to a friend who works at a record store.
//   You describe a vibe and why; Claude checks what you mean ("by bouncy, do you mean...?" and A/B pairs),
//   researches with web search, and recommends tracks, some squarely in your taste and some stretches.
//   Your answers and thumbs build a taste profile (Store.taste, synced with the library) that every new chat starts from.
// Chats are kept as plain transcripts (localStorage 'crate.ask.v1'); each turn rebuilds the conversation from them.
const Ask = (() => {
  const $ = (s, el = document) => el.querySelector(s);
  const CHATS_KEY = 'crate.ask.v1';
  const MAX_CHATS = 20;
  const MAX_LIBRARY = 4000;
  const EXPLORE = [
    { label: 'Stay close', note: 'Explore level 0 of 3: no stretches, everything squarely in my taste.' },
    { label: 'A little adventurous', note: 'Explore level 1 of 3: mostly fits, one or two stretches.' },
    { label: 'Half and half', note: 'Explore level 2 of 3: about half fits, half stretches.' },
    { label: 'Push me', note: 'Explore level 3 of 3: mostly stretches, well outside my usual taste, each with a thread back to it.' },
  ];

  let deps = null;   // from app.js: esc, toast, toggleLibrary, syncPlayButtons
  let chats = load();
  let cur = null;    // the open chat
  let busy = false;
  let status = '';
  let explore = 1;

  function load() { try { return JSON.parse(localStorage.getItem(CHATS_KEY) || '[]'); } catch { return []; } }
  function persist() {
    chats = chats.slice(0, MAX_CHATS);
    try { localStorage.setItem(CHATS_KEY, JSON.stringify(chats)); } catch { /* storage full: keep going in memory */ }
  }
  const esc = (s) => deps.esc(s);
  const songLine = (t) => `${t.artist} - ${t.title}`;

  // ---------- what Claude knows going in ----------
  function profileText() {
    const items = Store.taste().items;
    if (!items.length) return 'Nothing yet. This is a new listener.';
    const sec = (kind, title) => {
      const xs = items.filter((x) => x.kind === kind).slice(0, 150);
      if (!xs.length) return '';
      return `${title}:\n${xs.map((x) => `- ${x.term ? `"${x.term}": ` : ''}${x.track ? songLine(x.track) : ''}${x.track && x.text ? ` (${x.text})` : x.text}`).join('\n')}`;
    };
    return [
      sec('definition', 'What their words mean (confirmed)'),
      sec('like', 'Likes'),
      sec('dislike', 'Dislikes'),
      sec('note', 'Other notes'),
    ].filter(Boolean).join('\n\n');
  }
  // The library as it was when the chat started (tracks saved later are mentioned in feedback), so the prompt prefix stays the same.
  function libraryText(since) {
    const all = Store.state.tracks.filter((t) => !t.addedAt || t.addedAt <= since);
    const list = all.slice(-MAX_LIBRARY);
    const lines = list.map((t) => {
      const facts = [t.genre, t.year, ...(t.tags || [])].filter(Boolean).join('; ');
      return `${songLine(t)}${facts ? ` [${facts}]` : ''}`;
    });
    const head = list.length < all.length ? `(${all.length} tracks; the newest ${list.length} are listed)` : `(${all.length} tracks)`;
    return `${head}\n${lines.join('\n')}`;
  }

  // ---------- the conversation sent to Claude ----------
  const SONG = {
    type: 'object',
    properties: { artist: { type: 'string' }, title: { type: 'string', description: 'Exact title as on streaming services; a specific remix in parentheses' } },
    required: ['artist', 'title'], additionalProperties: false,
  };
  const SCHEMA = {
    type: 'object',
    properties: {
      message: { type: 'string', description: 'What you say back: friendly, plain, a few sentences. Don\'t list the tracks here; they are shown as cards below it.' },
      guesses: {
        type: 'array',
        description: 'Zero to three readings of the listener\'s words for them to answer yes or no. Use when a word that matters ("dark", "bouncy", "that sunset feel") is new or ambiguous.',
        items: {
          type: 'object',
          properties: {
            term: { type: 'string', description: 'Their word or phrase' },
            meaning: { type: 'string', description: 'Your concrete reading: tempo, drums, bass, vocals, mood, era, reference artists' },
          },
          required: ['term', 'meaning'], additionalProperties: false,
        },
      },
      ab: {
        type: 'array',
        description: 'Zero to two A/B checks: two real tracks that differ mainly in one way, to learn which way the listener leans.',
        items: {
          type: 'object',
          properties: {
            question: { type: 'string', description: 'e.g. "Which is closer to the dark you mean?"' },
            differs: { type: 'string', description: 'The one way A and B differ' },
            a: SONG, b: SONG,
          },
          required: ['question', 'differs', 'a', 'b'], additionalProperties: false,
        },
      },
      tracks: {
        type: 'array',
        description: 'Recommendations, usually 6 to 10. Fewer (or none) while you are still working out what they mean.',
        items: {
          type: 'object',
          properties: {
            artist: { type: 'string', description: 'Primary artist(s) as credited' },
            title: { type: 'string', description: 'Exact title as on streaming services; a specific remix in parentheses, e.g. "Lean On (Tiësto Remix)"' },
            lane: { type: 'string', enum: ['fit', 'stretch'] },
            why: { type: 'string', description: 'One sentence: what in this track matches what they said, or for a stretch, the thread back to their taste' },
            source: { type: 'string', description: 'A URL from your search results that backs the pick, or ""' },
          },
          required: ['artist', 'title', 'lane', 'why', 'source'], additionalProperties: false,
        },
      },
      learned: {
        type: 'array',
        description: 'What you are now confident about: definitions they confirmed, likes and dislikes they stated plainly. Not guesses. Empty when nothing new.',
        items: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['definition', 'like', 'dislike', 'note'] },
            term: { type: 'string', description: 'For a definition, their word; otherwise ""' },
            text: { type: 'string' },
          },
          required: ['kind', 'term', 'text'], additionalProperties: false,
        },
      },
    },
    required: ['message', 'guesses', 'ab', 'tracks', 'learned'],
    additionalProperties: false,
  };

  const SYSTEM = `You are the listener's music friend inside a DJ app: part record-store clerk, part researcher. They describe a vibe and why they want it, name songs they love, or ask what's missing from their library. You work out what they mean and find music that fits.

Their words are their own vocabulary. "Dark", "bouncy" or "festival" mean something specific to this person. When a word matters to the request and the taste profile doesn't already define it, offer a concrete reading or two as guesses (tempo, drums, bass, vocals, mood, era, reference artists) so they can answer yes or no, and learn from the answers. Don't re-ask what the profile already confirms. When two plausible directions would lead to different picks, an A/B check with two real tracks that differ mainly in that one way is often the fastest way to find out.

Recommend real tracks only. Use web search to check releases, remixes, charts and tracklists instead of relying on memory, especially for recent or obscure music, and leave out anything you can't confirm exists. Give the exact title and primary artist as on streaming services, with a specific remix in parentheses, so the app can find that exact version.

Mark each pick "fit" (squarely what they asked for) or "stretch" (outside their usual taste, connected by a reason you name). Each message states the explore level they want. Their library is listed at the start: don't recommend what they already have unless they ask about it. When they ask what's missing, look at the artists, eras and styles they collect and find the gaps (essential records by artists they already own, the tracks their favorites grew out of, big records in their styles they lack, newer releases that continue a thread) and say which gap each pick fills.

Their feedback arrives at the top of their messages: answers to your guesses, A/B picks, thumbs on tracks, and songs they saved. Put what they confirmed into "learned".

Reply by calling the respond tool once. Keep "message" short and conversational; the guesses, checks and tracks are shown as interactive cards under it.`;

  // A past reply as text, for rebuilding the conversation.
  function replyText(r) {
    const out = [r.message];
    if (r.guesses?.length) out.push(`Guesses:\n${r.guesses.map((g) => `- "${g.term}": ${g.meaning}`).join('\n')}`);
    if (r.ab?.length) out.push(`A/B checks:\n${r.ab.map((x) => `- ${x.question} (differs in: ${x.differs}) A: ${songLine(x.a)} / B: ${songLine(x.b)}`).join('\n')}`);
    if (r.tracks?.length) out.push(`Picks:\n${r.tracks.map((t) => `- [${t.lane}] ${songLine(t)}: ${t.why}`).join('\n')}`);
    return out.join('\n\n');
  }

  function buildMessages(chat) {
    const msgs = [];
    chat.turns.forEach((turn, i) => {
      if (turn.role === 'assistant') { msgs.push({ role: 'assistant', content: [{ type: 'text', text: replyText(turn) }] }); return; }
      const parts = [];
      if (i === 0) {
        parts.push(`<taste_profile>\n${chat.profile}\n</taste_profile>`);
        parts.push(`<library>\n${chat.library}\n</library>`);
      }
      if (turn.feedback) parts.push(`<feedback>\n${turn.feedback}\n</feedback>`);
      parts.push(EXPLORE[turn.explore ?? 1].note);
      parts.push(turn.text ? `<message>\n${turn.text}\n</message>` : '(No message: just the feedback above. Carry on from it.)');
      msgs.push({ role: 'user', content: [{ type: 'text', text: parts.join('\n\n') }] });
    });
    return msgs;
  }

  // ---------- validating Claude's reply ----------
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const song = (s) => (s && str(s.artist) && str(s.title) ? { artist: str(s.artist), title: str(s.title) } : null);
  function clean(input) {
    if (!input || typeof input !== 'object' || !str(input.message)) throw new Error('Claude\'s reply came back incomplete. Try sending again.');
    const arr = (v) => (Array.isArray(v) ? v : []);
    return {
      role: 'assistant',
      message: str(input.message),
      guesses: arr(input.guesses).filter((g) => str(g?.term) && str(g?.meaning)).slice(0, 3)
        .map((g) => ({ term: str(g.term), meaning: str(g.meaning), answer: null, sent: false })),
      ab: arr(input.ab).map((x) => ({ question: str(x?.question), differs: str(x?.differs), a: song(x?.a), b: song(x?.b), pick: null, sent: false }))
        .filter((x) => x.question && x.a && x.b).slice(0, 2),
      tracks: arr(input.tracks).map((t) => ({
        ...song(t), lane: t?.lane === 'stretch' ? 'stretch' : 'fit', why: str(t?.why),
        source: /^https?:\/\//.test(str(t?.source)) ? str(t.source) : '', rating: null, sent: false,
      })).filter((t) => t.artist && t.title),
      learned: arr(input.learned).filter((x) => ['definition', 'like', 'dislike', 'note'].includes(x?.kind) && str(x?.text))
        .map((x) => ({ kind: x.kind, term: str(x.term), text: str(x.text) })),
    };
  }

  async function callClaude(chat, onProgress) {
    const Anthropic = await Curator.sdk();
    // The key is the user's own, typed into Connect and kept in this browser only.
    const client = new Anthropic({ apiKey: Curator.key, dangerouslyAllowBrowser: true });
    const tools = [
      { type: 'web_search_20260318', name: 'web_search', max_uses: 6 },
      {
        name: 'respond',
        description: 'Send your reply to the listener: your message, any guesses and A/B checks, the tracks, and what you learned. Call once per reply.',
        strict: true,
        eager_input_streaming: true,
        input_schema: SCHEMA,
      },
    ];
    const messages = buildMessages(chat);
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
          cache_control: { type: 'ephemeral' },
          system: SYSTEM,
          tools,
          messages,
          ...(container ? { container } : {}),
        });
        stream.on('connect', () => onProgress(turn ? 'Still digging…' : 'Thinking…'));
        stream.on('contentBlock', (b) => {
          if (b.type === 'server_tool_use' && b.name === 'web_search' && b.input?.query) onProgress(`Searching: “${b.input.query}”`);
          if (b.type === 'tool_use' && b.name === 'respond') onProgress('Writing back…');
        });
        const msg = await stream.finalMessage();
        if (msg.container?.id) container = msg.container.id;
        if (msg.stop_reason === 'refusal') throw new Error('Claude declined that one. Try wording it differently.');
        if (msg.stop_reason === 'max_tokens') throw new Error('The reply ran too long. Try a narrower ask.');

        const call = msg.content.find((b) => b.type === 'tool_use' && b.name === 'respond');
        if (call) return clean(call.input);

        messages.push({ role: 'assistant', content: msg.content });
        if (msg.stop_reason === 'pause_turn') continue; // server-side search paused: resume as-is
        if (nudged) break;
        nudged = true;
        if (msg.stop_reason === 'tool_use') {
          messages.push({
            role: 'user',
            content: msg.content.filter((b) => b.type === 'tool_use').map((b) => ({ type: 'tool_result', tool_use_id: b.id, content: 'Unknown tool. Call respond.', is_error: true })),
          });
        } else {
          // Plain text came back: keep it as the message rather than lose it.
          const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
          if (text) return clean({ message: text });
          messages.push({ role: 'user', content: 'Call respond now with your reply.' });
        }
      }
      throw new Error('Claude didn\'t finish the reply. Try sending again.');
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw new Error('Your Anthropic API key was rejected. Check it in Connect.');
      if (e instanceof Anthropic.PermissionDeniedError) throw new Error(`Anthropic: ${e.message}`);
      if (e instanceof Anthropic.RateLimitError) throw new Error('Anthropic rate limit hit. Wait a minute and try again.');
      if (e instanceof Anthropic.BadRequestError) throw new Error(`Anthropic rejected the request: ${e.message}`);
      if (e instanceof Anthropic.APIError) throw new Error(`Anthropic error ${e.status ?? ''}: ${e.message}`);
      throw e;
    }
  }

  // ---------- feedback ----------
  const ANSWER = { yes: 'yes', sortof: 'sort of', no: 'no' };
  // Everything answered since the last message, as text for Claude, and the items it covers.
  function collectFeedback() {
    const lines = [];
    const items = [];
    for (const turn of cur?.turns || []) {
      if (turn.role !== 'assistant') continue;
      for (const g of turn.guesses) if (g.answer && !g.sent) { lines.push(`Your reading of "${g.term}" (${g.meaning}): ${ANSWER[g.answer]}`); items.push(g); }
      for (const x of turn.ab) if (x.pick && !x.sent) {
        const pick = x.pick === 'a' ? `A, ${songLine(x.a)}` : x.pick === 'b' ? `B, ${songLine(x.b)}` : 'neither';
        lines.push(`${x.question}: ${pick}`); items.push(x);
      }
      for (const t of turn.tracks) if ((t.rating || t.saved) && !t.sent) {
        lines.push(`${t.rating === 'up' ? '👍' : t.rating === 'down' ? '👎' : ''}${t.saved ? ' saved to library:' : ''} ${songLine(t)}`.trim()); items.push(t);
      }
    }
    return { text: lines.join('\n'), items };
  }
  const pendingCount = () => (cur?.turns || []).filter((t) => t.role === 'assistant').reduce((n, t) =>
    n + t.guesses.filter((g) => g.answer && !g.sent).length + t.ab.filter((x) => x.pick && !x.sent).length
      + t.tracks.filter((x) => (x.rating || x.saved) && !x.sent).length, 0);

  // ---------- sending ----------
  function newChat() {
    const at = new Date().toISOString();
    cur = { id: `a${Date.now().toString(36)}`, title: '', at, profile: profileText(), library: libraryText(at), turns: [] };
    render();
    $('#ask-text').value = '';
    $('#ask-text')?.focus();
  }

  async function send(text) {
    if (busy) return;
    if (!Curator.key) { deps.toast('Add your Anthropic API key in Connect first'); return; }
    text = String(text || '').trim();
    if (!cur) newChat();
    const { text: feedback, items } = collectFeedback();
    if (!text && !feedback) { deps.toast('Type a message, or answer a question first'); return; }
    items.forEach((x) => { x.sent = true; });
    cur.turns.push({ role: 'user', text, feedback, explore });
    if (!cur.title) cur.title = (text || 'Feedback').slice(0, 70);
    cur.at = new Date().toISOString();
    chats = [cur, ...chats.filter((c) => c.id !== cur.id)];
    persist();
    busy = true; status = 'Thinking…';
    render(true);
    try {
      const reply = await callClaude(cur, (s) => { status = s; renderStatus(); });
      for (const x of reply.learned) Store.addTaste({ kind: x.kind, term: x.term, text: x.text, from: 'claude' });
      cur.turns.push(reply);
    } catch (e) {
      // Take the message back so it can be sent again, with its feedback unsent.
      const failed = cur.turns.pop();
      items.forEach((x) => { x.sent = false; });
      deps.toast(e.message);
      if (!cur.turns.length) chats = chats.filter((c) => c.id !== cur.id);
      busy = false; status = '';
      render();
      if ($('#ask-text')) $('#ask-text').value = failed.text;
      persist();
      return;
    }
    busy = false; status = '';
    persist();
    render(true);
  }

  // ---------- rendering ----------
  function trackRow(t, ref, opts = {}) {
    const saved = !!Store.findByFingerprint(t);
    const q = encodeURIComponent(songLine(t));
    return `
      <div class="trow ask-track ${opts.lane || ''}" data-ref="${ref}">
        <button class="play" data-act="play" data-key="${esc(Player.keyOf(t))}" aria-label="Play preview"></button>
        <div class="tmeta"><b>${esc(t.title)}</b><span>${deps.artistLinks(t.artist)}</span>${t.why ? `<em class="ask-why">${esc(t.why)}</em>` : ''}</div>
        <span class="tact">
          ${opts.rate ? `<button class="ask-thumb ${t.rating === 'up' ? 'on' : ''}" data-act="up" title="More like this" aria-label="Thumbs up">👍</button>
          <button class="ask-thumb ${t.rating === 'down' ? 'on' : ''}" data-act="down" title="Not for me" aria-label="Thumbs down">👎</button>` : ''}
          <a class="hide-sm" href="https://www.youtube.com/results?search_query=${q}" target="_blank" rel="noopener" title="Search YouTube">YT</a>
          ${t.source ? `<a class="hide-sm" href="${esc(t.source)}" target="_blank" rel="noopener" title="Where this pick came from">src</a>` : ''}
          <button class="tsave ${saved ? 'saved' : ''}" data-act="save" title="${saved ? 'In your library' : 'Save to library'}">${saved ? '♥' : '♡'}</button>
        </span>
      </div>`;
  }

  function replyHtml(r, i) {
    const guesses = r.guesses.map((g, k) => `
      <div class="ask-card ask-guess ${g.answer ? 'answered' : ''}">
        <span class="ask-kicker">When you say “${esc(g.term)}”, do you mean…</span>
        <p>${esc(g.meaning)}</p>
        <div class="ask-choices">${Object.entries({ yes: 'Yes', sortof: 'Sort of', no: 'No' }).map(([v, label]) =>
          `<button class="chip ${g.answer === v ? 'active' : ''}" data-guess="${i}:${k}:${v}">${label}</button>`).join('')}</div>
      </div>`).join('');
    const abs = r.ab.map((x, k) => `
      <div class="ask-card ask-ab ${x.pick ? 'answered' : ''}">
        <span class="ask-kicker">${esc(x.question)}</span>
        <span class="muted small">They differ in: ${esc(x.differs)}</span>
        ${['a', 'b'].map((side) => `
          <div class="ask-ab-side ${x.pick === side ? 'picked' : ''}">
            <span class="ask-ab-tag">${side.toUpperCase()}</span>${trackRow(x[side], `ab:${i}:${k}:${side}`)}
            <button class="chip ${x.pick === side ? 'active' : ''}" data-ab="${i}:${k}:${side}">This one</button>
          </div>`).join('')}
        <div class="ask-choices"><button class="chip ${x.pick === 'neither' ? 'active' : ''}" data-ab="${i}:${k}:neither">Neither</button></div>
      </div>`).join('');
    const lane = (name, title, note) => {
      const list = r.tracks.map((t, k) => ({ t, k })).filter(({ t }) => t.lane === name);
      if (!list.length) return '';
      return `<div class="ask-lane ${name}"><h3>${title} <span class="muted small">${note}</span></h3>
        <div class="tlist">${list.map(({ t, k }) => trackRow(t, `t:${i}:${k}`, { rate: true, lane: name })).join('')}</div></div>`;
    };
    return `
      <div class="ask-msg claude">
        <div class="ask-bubble">${esc(r.message).replace(/\n/g, '<br>')}</div>
        ${guesses || abs ? `<div class="ask-checks">${guesses}${abs}</div>` : ''}
        ${lane('fit', 'Fits', 'what you asked for')}
        ${lane('stretch', 'Stretch', 'outside your usual, with a thread back')}
        ${r.learned.length ? `<p class="ask-learned">Learned: ${r.learned.map((x) => esc(x.term ? `“${x.term}” = ${x.text}` : x.text)).join(' · ')}</p>` : ''}
      </div>`;
  }

  function logHtml() {
    if (!cur || !cur.turns.length) {
      return `
        <div class="ask-empty">
          <h2>What are you looking for?</h2>
          <p class="muted">Describe a vibe and why you want it, and I'll check what you mean before I dig. Answer my questions and rate what I find, and I'll learn your taste and your words as we go.</p>
          <div class="ask-starters">
            <button class="btn" data-starter="vibe">Songs with a certain vibe…</button>
            <button class="btn" data-starter="missing">What am I missing from my library?</button>
            <button class="btn" data-starter="new">Take me somewhere new</button>
            <button class="btn" data-starter="word">Teach you what one of my words means</button>
          </div>
        </div>`;
    }
    return cur.turns.map((turn, i) => (turn.role === 'assistant' ? replyHtml(turn, i) : `
      <div class="ask-msg me">
        ${turn.feedback ? `<div class="ask-fb">${esc(turn.feedback).replace(/\n/g, '<br>')}</div>` : ''}
        ${turn.text ? `<div class="ask-bubble">${esc(turn.text).replace(/\n/g, '<br>')}</div>` : ''}
      </div>`)).join('');
  }

  function tasteHtml() {
    const items = Store.taste().items;
    if (!items.length) return '<p class="muted small">Nothing yet. Answer my guesses, pick in A/B checks and thumb tracks up or down, and what I learn shows up here.</p>';
    const label = { definition: 'Your words', like: 'Likes', dislike: 'Not for you', note: 'Notes' };
    return Object.keys(label).map((kind) => {
      const xs = items.filter((x) => x.kind === kind);
      if (!xs.length) return '';
      return `<h3>${label[kind]}</h3><ul class="ask-taste">${xs.map((x) => `
        <li><span>${x.term ? `<b>${esc(x.term)}</b> ` : ''}${x.track ? esc(songLine(x.track)) : ''}${x.track && x.text ? ` <span class="muted">${esc(x.text)}</span>` : esc(x.text)}</span>
          <button class="ask-x" data-forget="${esc(x.id)}" title="Forget this" aria-label="Forget this">×</button></li>`).join('')}</ul>`;
    }).join('') + '<button class="btn ghost small" data-forget-all>Forget everything</button>';
  }

  function render(scroll) {
    const page = $('#view-ask');
    if (!page) return;
    const pending = pendingCount();
    // Keep what's being typed and where the conversation is scrolled to.
    const typed = $('#ask-text')?.value || '';
    const top = $('#ask-log')?.scrollTop || 0;
    page.innerHTML = `
      <div class="ask-grid">
        <div class="ask-main">
          ${Curator.key ? '' : '<p class="ask-nokey">This page talks to Claude, so it needs your Anthropic API key. Add it in <a href="#sync" data-go="sync">Connect</a>.</p>'}
          <div id="ask-log" class="ask-log">${logHtml()}</div>
          <div id="ask-status" class="ask-status" ${busy ? '' : 'hidden'}><span class="spinner"></span> <span>${esc(status)}</span></div>
          <form id="ask-form" class="ask-form" autocomplete="off">
            <textarea id="ask-text" rows="2" placeholder="e.g. Songs like Fred again..'s Boiler Room set, because I love the emotional vocal chops over hard drums" ${busy ? 'disabled' : ''}></textarea>
            <div class="ask-form-row">
              <label class="field small">How far from your taste
                <select id="ask-explore">${EXPLORE.map((x, i) => `<option value="${i}" ${i === explore ? 'selected' : ''}>${x.label}</option>`).join('')}</select>
              </label>
              <span class="spacer"></span>
              ${pending ? `<span class="muted small">${pending} answer${pending === 1 ? '' : 's'} will go with your message</span>` : ''}
              <button class="btn primary" type="submit" ${busy ? 'disabled' : ''}>Send</button>
            </div>
          </form>
        </div>
        <aside class="ask-side">
          <div class="panel">
            <div class="ask-side-head"><h2>Chats</h2><button class="btn small" data-new-chat>+ New chat</button></div>
            <ul class="ask-chats">${chats.map((c) => `
              <li class="${cur?.id === c.id ? 'on' : ''}"><button class="ask-chat" data-open="${esc(c.id)}">${esc(c.title || 'New chat')}</button>
                <button class="ask-x" data-del-chat="${esc(c.id)}" title="Delete chat" aria-label="Delete chat">×</button></li>`).join('') || '<li class="muted small">No chats yet.</li>'}</ul>
          </div>
          <div class="panel">
            <h2>What I know about your taste</h2>
            <div id="ask-taste-box">${tasteHtml()}</div>
          </div>
        </aside>
      </div>`;
    deps.syncPlayButtons();
    $('#ask-text').value = typed;
    const log = $('#ask-log');
    log.scrollTop = scroll ? log.scrollHeight : top;
  }
  function renderStatus() {
    const s = $('#ask-status');
    if (s) { s.hidden = !busy; s.lastElementChild.textContent = status; }
  }

  // ---------- events ----------
  function songFor(ref) {
    const [kind, i, k, side] = ref.split(':');
    const turn = cur?.turns[Number(i)];
    if (kind === 't') return turn?.tracks[Number(k)];
    if (kind === 'ab') return turn?.ab[Number(k)]?.[side];
    return null;
  }

  const STARTERS = {
    vibe: 'I want songs that feel like ___ because ___',
    word: 'When I say “___”, I mean ___',
  };

  function init(d) {
    deps = d;
    const page = $('#view-ask');
    page.addEventListener('submit', (e) => {
      if (e.target.id !== 'ask-form') return;
      e.preventDefault();
      send($('#ask-text').value);
    });
    page.addEventListener('keydown', (e) => {
      // Enter sends; Shift+Enter is a new line.
      if (e.target.id === 'ask-text' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(e.target.value); }
    });
    page.addEventListener('change', (e) => { if (e.target.id === 'ask-explore') explore = Number(e.target.value); });
    page.addEventListener('click', (e) => {
      const el = (s) => e.target.closest(s);
      const go = el('[data-go]');
      if (go) { e.preventDefault(); deps.go(go.dataset.go); return; }
      if (el('[data-new-chat]')) { newChat(); return; }
      const open = el('[data-open]');
      if (open) { if (!busy) { cur = chats.find((c) => c.id === open.dataset.open) || null; render(true); } return; }
      const del = el('[data-del-chat]');
      if (del) {
        if (busy && cur?.id === del.dataset.delChat) return;
        chats = chats.filter((c) => c.id !== del.dataset.delChat);
        if (cur?.id === del.dataset.delChat) cur = null;
        persist(); render(); return;
      }
      const forget = el('[data-forget]');
      if (forget) { Store.removeTaste(forget.dataset.forget); render(); return; }
      if (el('[data-forget-all]')) {
        if (confirm('Forget everything I\'ve learned about your taste? Your chats and library stay.')) { Store.clearTaste(); render(); }
        return;
      }
      const st = el('[data-starter]');
      if (st) {
        const k = st.dataset.starter;
        if (k === 'missing') { send('Look at my library. What am I missing that I ought to add?'); return; }
        if (k === 'new') { explore = 3; send('Take me somewhere new: outside my comfort zone, but give me a thread to follow from what I already like.'); return; }
        const box = $('#ask-text');
        box.value = STARTERS[k];
        box.focus();
        box.setSelectionRange(box.value.indexOf('___'), box.value.indexOf('___') + 3);
        return;
      }
      const guess = el('[data-guess]');
      if (guess) {
        const [i, k, v] = guess.dataset.guess.split(':');
        const g = cur.turns[Number(i)].guesses[Number(k)];
        g.answer = g.answer === v ? null : v;
        g.sent = false;
        // A confirmed reading becomes part of your vocabulary right away.
        if (g.answer === 'yes') Store.addTaste({ kind: 'definition', term: g.term, text: g.meaning, from: 'you' });
        persist(); render(); return;
      }
      const ab = el('[data-ab]');
      if (ab) {
        const [i, k, side] = ab.dataset.ab.split(':');
        const x = cur.turns[Number(i)].ab[Number(k)];
        x.pick = x.pick === side ? null : side;
        x.sent = false;
        if (x.pick === 'a' || x.pick === 'b') {
          const won = x[x.pick], lost = x[x.pick === 'a' ? 'b' : 'a'];
          Store.addTaste({ kind: 'note', text: `${x.question.replace(/\?$/, '')}: ${songLine(won)} over ${songLine(lost)} (${x.differs})`, from: 'you' });
        }
        persist(); render(); return;
      }
      const row = el('[data-ref]');
      if (!row) return;
      const t = songFor(row.dataset.ref);
      if (!t) return;
      const act = el('[data-act]')?.dataset.act;
      if (act === 'play') { Player.toggle({ artist: t.artist, title: t.title }).catch((err) => deps.toast(err.message)); return; }
      if (act === 'save') {
        deps.toggleLibrary(t);
        t.saved = !!Store.findByFingerprint(t);
        t.sent = false;
        persist(); render(); return;
      }
      if (act === 'up' || act === 'down') {
        t.rating = t.rating === act ? null : act;
        t.sent = false;
        const track = { artist: t.artist, title: t.title };
        if (t.rating) Store.addTaste({ kind: t.rating === 'up' ? 'like' : 'dislike', track, from: 'you' });
        else Store.removeTasteFor(track);
        persist(); render();
      }
    });
  }

  return {
    init, profileText,
    show() { if (!cur && chats.length) cur = chats[0]; render(true); },
  };
})();
