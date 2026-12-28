// Watch a DJ set and follow along: the recording, a timeline of every track in it, what's playing now
// and what's next, with save and preview on every song. Its own page: #watch/<set link>.
const Watch = (() => {
  const $ = (s, el = document) => el.querySelector(s);
  let deps = null;   // helpers from app.js: esc, toast, hms, toggleLibrary, saveSet, isSetSaved, back
  let set = null;    // the set on screen
  let segs = [];     // timed tracks: { i, start, end, track, layered: [...] }
  let untimed = [];  // sections without a time: { track, layered, start: null, u }
  let rows = [];     // every section in tracklist order (timed ones are also in segs)
  const TIMES_KEY = 'crate.setTimes.v1'; // start times you typed in, per set: { [url]: { [song key]: seconds } }
  let duration = 0;
  let now = -1;      // index into segs of what's playing
  let player = null; // { kind, time(), seek(s), play(), pause(), toggle(), destroy() }
  let poll = null;
  let current = 0;   // playback position, seconds
  let playing = false;
  let seekHold = null; // { to, until }: the time you jumped to, until the player catches up

  const esc = (s) => deps.esc(s);
  const hms = (s) => deps.hms(Math.max(0, Math.round(s)));

  // A colour per song, so the same track always looks the same on the timeline.
  function hue(t) {
    let h = 0;
    for (const c of `${t.artist}|${t.title}`) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return h % 360;
  }

  // ---------- the timeline model ----------
  // Sections in tracklist order. "w/" songs join the section before them, timed or not;
  // songs given the same cue time as the one before were played together and join it too.
  function build(s) {
    rows = [];
    for (const t of s.tracks || []) {
      const prev = rows[rows.length - 1];
      if (prev && (t.layered || (t.time != null && t.time === prev.start))) { prev.layered.push(t); continue; }
      rows.push({ track: t, layered: [], start: t.time ?? null, end: 0 });
    }
    segs = rows.filter((r) => r.start != null).sort((a, b) => a.start - b.start);
    untimed = rows.filter((r) => r.start == null);
    untimed.forEach((r, k) => { r.u = k; });
    const est = parseDur(s.duration) || (segs.length ? segs[segs.length - 1].start + 300 : 0);
    setDuration(est);
  }
  function parseDur(d) {
    const p = (d || '').split(':').map(Number);
    if (p.length < 2 || p.some(Number.isNaN)) return 0;
    return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
  }
  function setDuration(d) {
    const last = segs.length ? segs[segs.length - 1].start + 60 : 0;
    duration = Math.max(d || 0, last);
    segs.forEach((g, i) => { g.i = i; g.end = i + 1 < segs.length ? segs[i + 1].start : duration; });
  }
  const segAt = (t) => { let k = -1; for (let i = 0; i < segs.length; i++) if (segs[i].start <= t + 0.5) k = i; return k; };

  // ---------- players ----------
  function loadScript(src, ready) {
    if (ready()) return Promise.resolve();
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => res();
      s.onerror = () => rej(new Error('Could not load the player'));
      document.head.appendChild(s);
    });
  }

  async function mountYouTube(id) {
    $('#watch-stage').innerHTML = '<div class="watch-video"><div id="watch-yt"></div></div>';
    await Player.loadYouTubeApi();
    return new Promise((resolve) => {
      const yt = new YT.Player('watch-yt', {
        videoId: id,
        playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
        events: {
          onReady: () => {
            const d = yt.getDuration?.();
            if (d) setDuration(d);
            resolve({
              kind: 'youtube',
              time: () => yt.getCurrentTime?.() || 0,
              seek: (s) => { yt.seekTo(s, true); yt.playVideo(); },
              play: () => yt.playVideo(),
              pause: () => yt.pauseVideo?.(),
              toggle: () => (yt.getPlayerState() === 1 ? yt.pauseVideo() : yt.playVideo()),
              isPlaying: () => yt.getPlayerState?.() === 1,
              destroy: () => yt.destroy?.(),
            });
          },
          onStateChange: (e) => { playing = e.data === 1; renderPlayState(); if (e.data === 1) Player.stop(); },
        },
      });
    });
  }

  async function mountSoundCloud(url) {
    $('#watch-stage').innerHTML = `<iframe id="watch-sc" class="watch-audio" allow="autoplay" title="Set recording"
      src="https://w.soundcloud.com/player/?url=${encodeURIComponent(url)}&color=%23ff3d7f&visual=true&show_comments=false&show_teaser=false"></iframe>`;
    await loadScript('https://w.soundcloud.com/player/api.js', () => !!window.SC?.Widget);
    const w = SC.Widget($('#watch-sc'));
    let pos = 0;
    return new Promise((resolve) => {
      w.bind(SC.Widget.Events.READY, () => {
        w.getDuration((ms) => { if (ms) setDuration(ms / 1000); renderTimeline(); });
        w.bind(SC.Widget.Events.PLAY_PROGRESS, (e) => { pos = e.currentPosition / 1000; });
        w.bind(SC.Widget.Events.PLAY, () => { playing = true; renderPlayState(); Player.stop(); });
        w.bind(SC.Widget.Events.PAUSE, () => { playing = false; renderPlayState(); });
        resolve({
          kind: 'soundcloud',
          time: () => pos,
          seek: (s) => { w.play(); w.seekTo(s * 1000); pos = s; },
          play: () => w.play(),
          pause: () => w.pause(),
          toggle: () => w.toggle(),
          isPlaying: () => playing,
          destroy: () => {},
        });
      });
    });
  }

  function mountMixcloud(feed) {
    $('#watch-stage').innerHTML = `<iframe class="watch-audio" allow="autoplay" title="Set recording"
      src="https://player-widget.mixcloud.com/widget/iframe/?hide_cover=1&feed=${encodeURIComponent(feed)}"></iframe>
      <p class="muted small">Mixcloud doesn't let other sites follow or jump its player, so the timeline can't move with it here.</p>`;
    return null;
  }

  async function mount() {
    const ps = set.players || [];
    const yt = ps.find((p) => p.kind === 'youtube');
    const sc = ps.find((p) => p.kind === 'soundcloud');
    const mc = ps.find((p) => p.kind === 'mixcloud');
    try {
      if (yt) player = await mountYouTube(yt.id);
      else if (sc) player = await mountSoundCloud(sc.url);
      else if (mc) player = mountMixcloud(mc.feed);
      else $('#watch-stage').innerHTML = `
        <div class="watch-norec">
          <p><b>No recording linked yet.</b> Paste the set's YouTube or SoundCloud link to watch it here and follow along.</p>
          <form id="watch-addrec" class="catalog-bar"><input type="url" placeholder="https://www.youtube.com/watch?v=…" required><button class="btn primary">Add</button></form>
        </div>`;
    } catch (err) {
      $('#watch-stage').innerHTML = `<p class="empty">${esc(err.message)}</p>`;
    }
    renderTimeline();
    renderList();
    tick(true);
    clearInterval(poll);
    if (player) poll = setInterval(() => tick(false), 250);
  }

  // ---------- rendering ----------
  function ticksFor(d) {
    const step = d > 4 * 3600 ? 3600 : d > 2 * 3600 ? 1800 : d > 3600 ? 900 : d > 1200 ? 600 : 300;
    const out = [];
    for (let t = step; t <= d * 0.88; t += step) out.push(t); // none right next to the end time
    return out;
  }

  function renderTimeline() {
    const box = $('#watch-timeline');
    if (!box) return;
    if (!segs.length) {
      box.innerHTML = '<p class="muted small">This tracklist has no times, so there is no timeline. The tracks are listed below.</p>';
      return;
    }
    const pct = (s) => `${(s / duration) * 100}%`;
    box.innerHTML = `
      <div class="tl-bar" role="slider" aria-label="Set timeline" tabindex="0" aria-valuemin="0" aria-valuemax="${Math.round(duration)}">
        ${segs[0].start > 1 ? `<div class="tl-seg intro" style="left:0;width:${pct(segs[0].start)}"></div>` : ''}
        ${segs.map((g) => `
          <button class="tl-seg ${g.track.unknown ? 'unknown' : ''}" data-seg="${g.i}" style="left:${pct(g.start)};width:${pct(g.end - g.start)};--h:${hue(g.track)}"
            aria-label="${esc(`${hms(g.start)} ${g.track.unknown ? 'ID' : `${g.track.artist} – ${g.track.title}`}`)}">
            <span>${g.i + 1}</span>
          </button>`).join('')}
        <div class="tl-played" style="width:0"></div>
        <div class="tl-head" style="left:0"></div>
      </div>
      <div class="tl-ticks">${ticksFor(duration).map((t) => `<span style="left:${pct(t)}">${hms(t)}</span>`).join('')}<span class="end" style="left:100%">${hms(duration)}</span></div>
      <div class="tl-tip" hidden></div>`;
  }

  // link: false inside a button, where a link can't go.
  function trackName(t, link = true) {
    return t.unknown ? '<b>ID</b> <span class="muted">unknown track</span>' : `<b>${esc(t.title)}</b><span>${link ? deps.artistLinks(t.artist) : esc(t.artist)}${t.label ? ` · ${esc(t.label)}` : ''}</span>`;
  }
  // An a cappella or instrumental played in a set is saved as the regular song, and counts as saved when the regular
  // song is. "Song (Acapella)", "Song [Instrumental Version]", "Song - Inst." → "Song"; "Song (X Remix Acapella)" → "Song (X Remix)".
  const ACA = 'a[\\s-]?c{1,2}ap{1,2}el{1,2}a';
  const STEM = `(?:${ACA}|instrumental|inst\\.?)(?![a-z])`;
  function withoutStem(title) {
    return String(title || '')
      .replace(new RegExp(`\\s*[([]([^)\\]]*?)\\b${STEM}([^)\\]]*)[)\\]]`, 'gi'), (m, pre, post) => {
        const rest = `${pre} ${post}`.replace(/\b(version|vocals?|only|studio)\b/gi, ' ').replace(/\s+/g, ' ').trim();
        return rest ? ` (${rest})` : '';
      })
      .replace(new RegExp(`\\s+[-–—]\\s+${STEM}(?:\\s+version)?\\s*$`, 'i'), '')
      // Bare at the end ("Song Acapella"), but not "Inst", which could be part of a title.
      .replace(new RegExp(`\\s+(?:${ACA}|instrumental)(?:\\s+version)?\\s*$`, 'i'), '')
      .trim();
  }
  const regular = (t) => {
    if (!t || t.unknown) return t;
    const title = withoutStem(String(t.title || '').replace(/\s*(?<!\*)\*$/, '')); // "Ghost*" in sets saved before the * was dropped
    return title && title !== t.title ? { ...t, title } : t;
  };
  function libFacts(t) {
    if (t.unknown) return '';
    const lib = Store.findByFingerprint(regular(t));
    if (!lib) return '';
    return [lib.bpm ? `${Math.round(lib.bpm)} BPM` : '', lib.key || ''].filter(Boolean).join(' · ');
  }
  function saveBtn(t, where) {
    if (t.unknown || Mixes.mashupParts(t).length) return ''; // a mashup is saved song by song
    const on = !!Store.findByFingerprint(regular(t));
    return `<button class="w-save ${on ? 'on' : ''}" data-save="${where}" title="${on ? 'In your library' : 'Save to library'}" aria-label="${on ? 'In your library' : 'Save to library'}">${on ? '♥' : '♡'}</button>`;
  }

  // Every song in a section: the main track, the songs layered over it ("w/" lines or the same cue time),
  // and the songs inside any mashup, each with its own preview and save. refs are read by trackFor.
  function songsIn(t, ref, layered = [], layRef = () => '') {
    const out = [];
    const add = (x, r, role) => {
      const ps = Mixes.mashupParts(x);
      if (ps.length) ps.forEach((p, k) => out.push({ song: p, ref: `mash:${r}:${k}`, role: role === 'main' ? 'mashup' : 'w/ · mashup' }));
      else out.push({ song: x, ref: r, role });
    };
    add(t, ref, 'main');
    layered.forEach((l, j) => add(l, layRef(j), 'w/'));
    return out;
  }
  // Shown when a section holds more than one song; a single plain track keeps its usual buttons.
  function breakdown(songs) {
    if (songs.length < 2) return '';
    return `<span class="w-mash"><span class="w-mash-label">In this section · ${songs.length} songs</span>${songs.map(({ song, ref, role }) => `
      <span class="w-part ${song.unknown ? 'unknown' : ''}">${song.unknown ? '<span class="w-part-play off" aria-hidden="true">?</span>'
        : `<button class="w-part-play" data-preview="${ref}" title="Pause the set and play a 30-second clip of this song" aria-label="Play ${esc(song.title)}">▶</button>`}
        <span class="w-part-name">${song.unknown ? 'ID <span class="muted">unknown track</span>' : esc(`${song.artist} – ${song.title}`)}</span>
        ${role === 'main' ? '' : `<span class="w-role">${esc(role)}</span>`}${saveBtn(song, ref)}</span>`).join('')}</span>`;
  }
  const segSongs = (g) => songsIn(g.track, `seg:${g.i}`, g.layered, (j) => `lay:${g.i}:${j}`);

  function renderNow() {
    const box = $('#watch-now');
    if (!box) return;
    const g = segs[now];
    const next = segs[now + 1] || (now === -1 ? segs[0] : null);
    if (!g) {
      box.innerHTML = segs.length
        ? `<div class="now-empty"><span class="muted small">Starts with</span>${next ? trackName(next.track) : ''}<button class="btn small" data-seg-go="0">▶ Play from the first track</button></div>`
        : '<div class="now-empty muted small">Press play on the recording.</div>';
      return;
    }
    const t = g.track;
    const facts = libFacts(t);
    const prev = segs[now - 1];
    const mixIn = prev && !t.unknown && !prev.track.unknown ? deps.transitionInfo(prev.track, t) : '';
    const parts = breakdown(segSongs(g));
    box.innerHTML = `
      <div class="now-card" style="--h:${hue(t)}">
        <div class="now-num">${g.i + 1}<small>/${segs.length}</small></div>
        <div class="now-meta">
          <span class="now-label">Now playing · ${hms(g.start)}</span>
          <div class="now-title">${trackName(t)}</div>
          ${facts ? `<span class="now-facts">${esc(facts)}</span>` : ''}
          ${parts}
          ${mixIn ? `<span class="now-mixin">Mixed in: ${esc(mixIn)}</span>` : ''}
          ${player ? `<div class="w-scrub now-scrub" data-scrub="${g.i}" title="Tap or drag to play any part of this track"><div class="w-bar"><i></i><b></b></div><span class="w-len">${hms(g.end - g.start)}</span></div>` : ''}
        </div>
        <div class="now-act">
          ${parts ? '' : saveBtn(t, `seg:${g.i}`)}
          ${t.unknown || parts ? '' : `<button class="btn small ghost" data-preview="seg:${g.i}" title="Pause the set and play a 30-second clip of the studio version">▶ Original</button>`}
        </div>
      </div>
      ${next ? `<button class="now-next" data-seg-go="${next.i}"><span class="muted small">Next <span id="watch-countdown"></span></span>${trackName(next.track, false)}</button>` : '<div class="now-next muted small">Last track</div>'}`;
  }

  // A one-song section: its preview and save buttons, the same ones a song in a bigger section has.
  function soloActs(t, ref) {
    if (t.unknown) return '';
    return `<button class="w-part-play" data-preview="${ref}" title="Pause the set and play a 30-second clip of this song" aria-label="Play ${esc(t.title)}">▶</button>${saveBtn(t, ref)}`;
  }

  function renderList() {
    const box = $('#watch-list');
    if (!box) return;
    const row = (g) => {
      const t = g.track;
      const facts = libFacts(t);
      const parts = breakdown(segSongs(g));
      return `
      <li class="w-row ${t.unknown ? 'unknown' : ''}" data-seg="${g.i}" style="--h:${hue(t)}">
        ${t.manual ? timeInput(t, hms(g.start)) : `<button class="w-time" data-seg-go="${g.i}" ${player ? '' : 'disabled'}>${t.approx ? '~' : ''}${hms(g.start)}</button>`}
        <div class="w-meta" data-seg-go="${g.i}">${trackName(t)}${facts ? `<span class="w-facts">${esc(facts)}</span>` : ''}
          ${parts}
        </div>
        <div class="w-act">${parts ? '' : soloActs(t, `seg:${g.i}`)}</div>
        ${player ? `<div class="w-scrub" data-scrub="${g.i}" title="Tap or drag to play any part of this track">
          <div class="w-bar"><i></i><b></b></div><span class="w-len">${hms(g.end - g.start)}</span>
        </div>` : ''}
      </li>`;
    };
    // No time yet: the same row, with a blank time to fill in.
    const blank = (r) => {
      const t = r.track;
      const facts = libFacts(t);
      const parts = breakdown(songsIn(t, `un:${r.u}`, r.layered, (j) => `unlay:${r.u}:${j}`));
      return `
      <li class="w-row untimed ${t.unknown ? 'unknown' : ''}" style="--h:${hue(t)}">
        ${timeInput(t, '')}
        <div class="w-meta">${trackName(t)}${facts ? `<span class="w-facts">${esc(facts)}</span>` : ''}
          ${parts}
        </div>
        <div class="w-act">${parts ? '' : soloActs(t, `un:${r.u}`)}</div>
      </li>`;
    };
    box.innerHTML = `<ol class="w-list">${rows.map((r) => (r.start != null ? row(r) : blank(r))).join('')}</ol>`;
  }
  // A time you can type (blank, or one you typed before). ⏱ fills in where the recording is now.
  function timeInput(t, value) {
    const k = (set.tracks || []).indexOf(t);
    return `<span class="w-time-edit">
      <input class="w-time-in" data-time-in="${k}" value="${esc(value)}" placeholder="--:--" inputmode="numeric" autocomplete="off" aria-label="Start time" title="When this starts in the recording, e.g. 12:34 or 1:02:03">
      ${player ? `<button class="w-now" data-time-now="${k}" title="Use where the recording is now" aria-label="Use the current time">⏱</button>` : ''}
    </span>`;
  }

  function renderPlayState() {
    const b = $('#watch-play');
    if (b) b.textContent = playing ? '❚❚' : '▶';
  }

  // Called every quarter second: move the playhead, switch "now playing" when the next track comes in.
  function tick(force) {
    if (player) {
      const t = player.time();
      // Right after a jump the player still reports the old time while it buffers: trust the jump for a moment.
      const held = seekHold && Date.now() < seekHold.until && Math.abs(t - seekHold.to) > 2;
      if (!held) seekHold = null;
      if (!held && typeof t === 'number' && !Number.isNaN(t)) current = t;
      if (player.isPlaying) { const p = player.isPlaying(); if (p !== playing) { playing = p; renderPlayState(); } }
    }
    const k = segAt(current);
    if (k !== now || force) {
      now = k;
      renderNow();
      document.querySelectorAll('.w-row.on, .tl-seg.on').forEach((el) => el.classList.remove('on'));
      // Tracks already played show a full bar; the playing one fills as it goes.
      document.querySelectorAll('.w-row[data-seg]').forEach((el) => {
        const i = Number(el.dataset.seg);
        el.classList.toggle('past', i < k);
        if (i !== k) { const bar = el.querySelector('.w-bar i'); if (bar) bar.style.width = i < k ? '100%' : '0'; }
      });
      if (k >= 0) {
        document.querySelectorAll(`[data-seg="${k}"]`).forEach((el) => el.classList.add('on'));
        const row = document.querySelector(`.w-row[data-seg="${k}"]`);
        const list = $('#watch-list');
        // Keep the playing track in view in the side list (desktop), without yanking the page on phones.
        if (row && list && list.scrollHeight > list.clientHeight + 4) {
          const top = row.offsetTop - list.offsetTop;
          if (top < list.scrollTop || top > list.scrollTop + list.clientHeight - row.offsetHeight) list.scrollTo({ top: top - 60, behavior: 'smooth' });
        }
      }
    }
    if (duration) {
      const p = `${Math.min(100, (current / duration) * 100)}%`;
      const head = $('.tl-head'); if (head) head.style.left = p;
      const played = $('.tl-played'); if (played) played.style.width = p;
      const bar = $('.tl-bar'); if (bar) bar.setAttribute('aria-valuenow', Math.round(current));
    }
    const g = segs[now];
    if (g) {
      const f = `${Math.min(100, ((current - g.start) / Math.max(1, g.end - g.start)) * 100)}%`;
      document.querySelectorAll(`[data-scrub="${g.i}"] .w-bar`).forEach((bar) => {
        bar.querySelector('i').style.width = f;
        bar.querySelector('b').style.left = f;
      });
      const cd = $('#watch-countdown');
      if (cd && segs[now + 1]) cd.textContent = `in ${hms(segs[now + 1].start - current)}`;
    }
    const clock = $('#watch-clock');
    if (clock) clock.textContent = `${hms(current)} / ${hms(duration)}`;
  }

  function seekTo(s) {
    current = s;
    seekHold = { to: s, until: Date.now() + 4000 };
    if (player) player.seek(s);
    tick(true);
  }
  function jump(d) {
    // Back, a few seconds into a track, restarts it (like a music player); press again for the one before.
    if (d < 0 && segs[now] && current - segs[now].start > 4) { seekTo(segs[now].start); return; }
    const k = Math.max(0, Math.min(segs.length - 1, (now < 0 ? -1 : now) + d));
    if (segs[k]) seekTo(segs[k].start);
  }

  function trackFor(ref) {
    const [kind, a, b] = ref.split(':');
    if (kind === 'mash') { // mash:<ref of the mashup>:<song index>
      const bits = ref.split(':');
      return Mixes.mashupParts(trackFor(bits.slice(1, -1).join(':')))[Number(bits[bits.length - 1])];
    }
    if (kind === 'seg') return segs[Number(a)]?.track;
    if (kind === 'lay') return segs[Number(a)]?.layered[Number(b)];
    if (kind === 'un') return untimed[Number(a)]?.track;
    if (kind === 'unlay') return untimed[Number(a)]?.layered[Number(b)];
    return null;
  }

  // ---------- typed-in start times ----------
  const songKey = (t, n) => `${(t.artist || '').toLowerCase()}|${(t.title || '').toLowerCase()}|${n}`;
  // Key each track by artist, title and which repeat it is, so times survive the tracklist being refreshed.
  function keysOf(tracks) {
    const seen = {};
    return tracks.map((t) => { const b = songKey(t, 0); seen[b] = (seen[b] || 0) + 1; return songKey(t, seen[b] - 1); });
  }
  const loadTimes = () => { try { return JSON.parse(localStorage.getItem(TIMES_KEY) || '{}'); } catch { return {}; } };
  function applyTimes(s) {
    const mine = loadTimes()[s.url] || {};
    keysOf(s.tracks || []).forEach((k, i) => {
      const t = s.tracks[i];
      if (k in mine && (t.time == null || t.manual)) { t.time = mine[k]; t.approx = false; t.manual = true; }
    });
  }
  // "12:34", "1:02:03", "12" (minutes) or "12m34s" -> seconds; '' clears; null if it can't be read.
  function parseTyped(v) {
    v = String(v || '').trim().toLowerCase();
    if (!v) return '';
    let m = v.match(/^(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s?)?$/);
    if (m && (m[1] || m[2]) ) return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
    if (/^\d+$/.test(v)) return Number(v) * 60;
    const p = v.split(/[:.]/).map(Number);
    if (p.length < 2 || p.length > 3 || p.some((n) => !Number.isFinite(n)) || p.slice(1).some((n) => n >= 60)) return null;
    return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
  }
  function setTime(i, value) {
    const t = set.tracks[i];
    if (!t) return;
    const all = loadTimes();
    const mine = all[set.url] || (all[set.url] = {});
    const k = keysOf(set.tracks)[i];
    if (value === '') { t.time = null; t.manual = false; delete mine[k]; } else { t.time = Math.max(0, Math.round(value)); t.approx = false; t.manual = true; mine[k] = t.time; }
    try { localStorage.setItem(TIMES_KEY, JSON.stringify(all)); } catch { /* storage full */ }
    deps.updateTracks?.(set); // a saved set keeps them too, and syncs them
    build(set);
    const head = $('#watch-side-head'); if (head) head.innerHTML = sideHead();
    renderTimeline(); renderNow(); renderList(); tick(true);
  }

  // ---------- open / close ----------
  // The 1001tracklists page: one you typed in, else the link a pasted set was saved under.
  const tracklistLink = (s) => ('tracklistUrl' in s ? s.tracklistUrl : (/1001tracklists\.com/i.test(s.url) ? s.url : '')) || '';
  function headHtml() {
    const saved = deps.isSetSaved(set);
    const t1001 = tracklistLink(set);
    const links = [
      set.source === 'mixesdb' || (!set.source && /mixesdb\.com/.test(set.url)) ? `<a href="${esc(set.url)}" target="_blank" rel="noopener">MixesDB ↗</a>` : '',
      t1001 ? `<a href="${esc(t1001)}" target="_blank" rel="noopener">1001tracklists ↗</a>` : '',
    ].filter(Boolean).join('');
    return `
        <button class="btn ghost small" data-watch-back>← DJ Sets</button>
        <div class="watch-title">
          <span class="muted small">${esc([deps.prettyDate(set.date), set.duration].filter(Boolean).join(' · '))}</span>
          <h1>${esc(set.dj || set.title)}</h1>
          <span class="muted">${esc(set.event || '')}</span>
          ${links ? `<span class="watch-links">${links}</span>` : ''}
        </div>
        <div class="watch-acts">
          <span class="watch-rate">${deps.starsHtml(set.url)}</span>
          <button class="btn ghost" data-watch-edit title="Edit the DJ, event, date, links and tracklist">✎ Edit</button>
          <button class="btn ${saved ? '' : 'primary'}" data-watch-saveset>${saved ? '★ Saved' : '☆ Save set'}</button>
        </div>`;
  }
  const sideHead = () => `Tracklist <span class="muted small">${rows.length} tracks${untimed.length ? ` · ${untimed.length} without a time: type one in` : ''}</span>`;

  function render() {
    const page = $('#view-watch');
    page.innerHTML = `
      <div class="watch-top" id="watch-top">${headHtml()}</div>
      <div class="watch-grid">
        <div class="watch-main">
          <div id="watch-stage" class="watch-stage"><div class="watch-video loading"></div></div>
          <div class="watch-controls">
            <button class="w-ctl" data-jump="-1" title="Previous track (←)">⏮</button>
            <button class="w-ctl big" id="watch-play" title="Play / pause (space)">▶</button>
            <button class="w-ctl" data-jump="1" title="Next track (→)">⏭</button>
            <span id="watch-clock" class="muted small"></span>
            <span class="spacer"></span>
            <span class="muted small hide-sm">← → jump between tracks</span>
          </div>
          <div id="watch-timeline" class="watch-timeline"></div>
          <div id="watch-now" class="watch-now"></div>
        </div>
        <aside class="watch-side">
          <h2 id="watch-side-head">${sideHead()}</h2>
          <div id="watch-list" class="watch-listbox"></div>
        </aside>
      </div>`;
    renderTimeline();
    renderNow();
    renderList();
  }

  function open(s) {
    close();
    set = s;
    current = 0;
    now = -1;
    playing = false;
    seekHold = null;
    applyTimes(set);
    build(set);
    render();
    mount();
    fillCensored(s);
  }

  // Censored titles ("Ec***** Of Soul") are looked up and filled in ("Ecstasy Of Soul"), in a plain track or any
  // song of a mashup line. A saved set keeps the filled-in titles.
  async function fillCensored(s) {
    const changed = await Mixes.fillCensored(s.tracks, () => set === s);
    if (!changed || set !== s) return;
    deps.updateTracks?.(s);
    renderTimeline(); renderNow(); renderList();
  }

  function close() {
    clearInterval(poll);
    poll = null;
    try { player?.destroy(); } catch { /* already gone */ }
    player = null;
    set = null;
    const page = $('#view-watch');
    if (page) page.innerHTML = '';
  }

  // ---------- edit the set: DJ, event, date, links and every track ----------
  const dlg = () => $('#setedit-dialog');
  function seRow(t = {}, orig = '') {
    const time = t.time != null ? `${t.approx ? '~' : ''}${hms(t.time)}` : '';
    return `<li class="se-row" data-orig="${orig}">
      <span class="se-num"></span>
      <input type="text" class="se-time" value="${esc(time)}" placeholder="--:--" inputmode="numeric" aria-label="Start time">
      <input type="text" class="se-artist" value="${esc(t.artist || '')}" placeholder="Artist (blank for ID)" aria-label="Artist">
      <input type="text" class="se-title" value="${esc(t.title || '')}" placeholder="Title" aria-label="Title">
      <input type="text" class="se-label" value="${esc(t.label || '')}" placeholder="Label" aria-label="Label">
      <label class="se-w" title="Played over the track before it"><input type="checkbox" class="se-lay" ${t.layered ? 'checked' : ''}>w/</label>
      <span class="se-btns">
        <button type="button" data-se-up title="Move up" aria-label="Move up">↑</button>
        <button type="button" data-se-down title="Move down" aria-label="Move down">↓</button>
        <button type="button" data-se-del title="Remove this track" aria-label="Remove this track">✕</button>
      </span>
    </li>`;
  }
  const renumber = () => dlg().querySelectorAll('.se-row').forEach((r, i) => { r.querySelector('.se-num').textContent = i + 1; });

  function openEditor() {
    if (!set) return;
    const d = dlg();
    $('#se-dj', d).value = set.dj || '';
    $('#se-event', d).value = set.event || '';
    $('#se-date', d).value = /^\d{4}-\d{2}-\d{2}$/.test(set.date || '') ? set.date : '';
    const rec = (set.players || [])[0];
    $('#se-rec', d).value = rec ? rec.url : '';
    $('#se-1001', d).value = tracklistLink(set);
    $('#se-tracks', d).innerHTML = (set.tracks || []).map((t, i) => seRow(t, i)).join('');
    $('#se-error', d).textContent = '';
    $('#se-error', d).classList.remove('ok');
    showPaste(false);
    renumber();
    d.showModal();
  }

  // ---- the whole tracklist as text: edit it in one go, or clear it and paste a new one ----
  // One line per track, in the format the paste parser reads back: "~12:34 Artist - Title [Label]", "w/ …", "ID - ID".
  function rowsAsText() {
    return [...dlg().querySelectorAll('.se-row')].map((r) => {
      const v = (c) => r.querySelector(c).value.trim();
      const [time, artist, title, label] = [v('.se-time'), v('.se-artist'), v('.se-title'), v('.se-label')];
      if (!time && !artist && !title && !label && r.dataset.orig === '') return ''; // a new row left empty; an ID from the tracklist stays
      const name = !artist && !title ? 'ID - ID' : `${artist || 'ID'} - ${title || 'ID'}`;
      return [r.querySelector('.se-lay').checked ? 'w/' : '', time, name, label ? `[${label}]` : ''].filter(Boolean).join(' ');
    }).filter(Boolean).join('\n');
  }
  function showPaste(on) {
    const d = dlg();
    $('#se-paste', d).hidden = !on;
    $('#se-paste-toggle', d).setAttribute('aria-expanded', String(on));
    $('#se-paste-toggle', d).hidden = on;
    $('#se-tracks', d).hidden = on; // one view at a time: the rows or the text
    $('#se-add', d).hidden = on;
    if (on) { $('#se-paste-text', d).value = rowsAsText(); previewPaste(); $('#se-paste-text', d).focus(); }
  }
  function previewPaste() {
    const d = dlg();
    const text = $('#se-paste-text', d).value;
    const p = Mixes.parsePasted(text);
    const n = p.tracks.length;
    const timed = p.tracks.filter((t) => t.time != null).length;
    const head = [p.dj && `DJ “${p.dj}”`, p.event && `event “${p.event}”`, p.date && `date ${p.date}`].filter(Boolean).join(', ');
    $('#se-paste-preview', d).innerHTML = !text.trim() ? 'Paste a tracklist above.'
      : n ? `Found <b>${n}</b> track${n === 1 ? '' : 's'}${timed ? `, ${timed} with times` : ', no times'}${head ? `, and ${esc(head)}` : ''}.`
      : 'No tracks found yet. Each track needs an “Artist - Title” line.';
    return p;
  }
  function usePaste() {
    const d = dlg();
    const p = previewPaste();
    if (!p.tracks.length) { $('#se-paste-text', d).focus(); return false; }
    $('#se-tracks', d).innerHTML = p.tracks.map((t) => seRow(t)).join('');
    // Fill in censored titles once they're found, in rows you haven't changed since.
    const rows = [...d.querySelectorAll('.se-row .se-title')];
    const before = rows.map((r) => r.value);
    Mixes.fillCensored(p.tracks).then((n) => {
      if (!n) return;
      p.tracks.forEach((t, i) => { if (rows[i]?.isConnected && rows[i].value === before[i]) rows[i].value = t.title; });
    });
    if (p.dj) $('#se-dj', d).value = p.dj;
    if (p.event) $('#se-event', d).value = p.event;
    if (p.date) $('#se-date', d).value = p.date;
    $('#se-error', d).textContent = `Replaced the tracklist with ${p.tracks.length} tracks. Press Save changes to keep it.`;
    $('#se-error', d).classList.add('ok');
    showPaste(false);
    renumber();
    return true;
  }

  // Read the dialog back into a set. Returns null (and says why) when something can't be read.
  function readEditor() {
    const d = dlg();
    const err = (msg, el) => { $('#se-error', d).textContent = msg; $('#se-error', d).classList.remove('ok'); el?.focus(); return null; };
    const recText = $('#se-rec', d).value.trim();
    const players = recText ? Mixes.players(recText) : [];
    if (recText && !players.length) return err('The recording link has to be a YouTube, SoundCloud or Mixcloud link.', $('#se-rec', d));
    const link = $('#se-1001', d).value.trim();
    if (link && !/^https?:\/\/\S+$/i.test(link)) return err('The 1001tracklists link has to be a web address (https://…).', $('#se-1001', d));
    const tracks = [];
    for (const r of d.querySelectorAll('.se-row')) {
      r.classList.remove('bad');
      const v = (c) => r.querySelector(c).value.trim();
      const [timeText, artist, title, label] = [v('.se-time'), v('.se-artist'), v('.se-title'), v('.se-label')];
      if (!timeText && !artist && !title && !label) continue; // an empty row
      const approx = timeText.startsWith('~');
      const time = parseTyped(timeText.replace(/^~\s*/, ''));
      if (time === null) { r.classList.add('bad'); return err('Type times like 12:34 or 1:02:03.', r.querySelector('.se-time')); }
      const orig = r.dataset.orig !== '' ? set.tracks[Number(r.dataset.orig)] || {} : {};
      const unknown = (!artist && !title) || /^(\?+|id|unknown)$/i.test(title) || /^(\?+|id)$/i.test(artist);
      const t = { ...orig, time: time === '' ? null : time, approx: time !== '' && approx, artist, title, label, unknown, layered: !!tracks.length && r.querySelector('.se-lay').checked };
      delete t.manual; // the time is part of the tracklist now
      tracks.push(t);
    }
    if (!tracks.length) return err('A set needs at least one track.');
    const dj = $('#se-dj', d).value.trim();
    const event = $('#se-event', d).value.trim();
    const date = $('#se-date', d).value;
    const out = { ...set, dj: dj || set.dj, event, date: date || (/^\d{4}-\d{2}-\d{2}$/.test(set.date || '') ? '' : set.date), players, tracklistUrl: link, tracks, edited: true };
    // A MixesDB set is found by its page title, so that stays; a pasted or YouTube set's title follows its details.
    if (out.source && out.source !== 'mixesdb') out.title = `${out.date || 'Undated'} - ${out.dj || 'Unknown DJ'}${event ? ` @ ${event}` : ''}`;
    return out;
  }

  function saveEditor() {
    // Saving with the text open saves what the text says.
    if (!$('#se-paste', dlg()).hidden && !usePaste()) { $('#se-error', dlg()).textContent = 'The text has no tracks in it yet.'; $('#se-error', dlg()).classList.remove('ok'); return false; }
    const next = readEditor();
    if (!next) return false;
    const recChanged = JSON.stringify((next.players || []).map((p) => p.url)) !== JSON.stringify((set.players || []).map((p) => p.url));
    // Times are part of the saved tracklist now: drop the ones typed in on this page before.
    const all = loadTimes();
    if (all[set.url]) { delete all[set.url]; try { localStorage.setItem(TIMES_KEY, JSON.stringify(all)); } catch { /* storage full */ } }
    const saved = deps.saveEdits(next);
    if (recChanged) { open(saved); return true; }
    // Same recording: keep it playing and redraw the rest.
    set = saved;
    build(set);
    $('#watch-top').innerHTML = headHtml();
    $('#watch-side-head').innerHTML = sideHead();
    renderTimeline(); renderNow(); renderList(); tick(true);
    return true;
  }

  function initEditor() {
    const d = dlg();
    if (!d) return;
    $('#se-paste-toggle', d).addEventListener('click', () => showPaste(true));
    $('#se-paste-close', d).addEventListener('click', () => showPaste(false));
    $('#se-paste-use', d).addEventListener('click', usePaste);
    $('#se-paste-clear', d).addEventListener('click', () => { $('#se-paste-text', d).value = ''; previewPaste(); $('#se-paste-text', d).focus(); });
    $('#se-paste-text', d).addEventListener('input', previewPaste);
    $('#se-add', d).addEventListener('click', () => {
      const list = $('#se-tracks', d);
      list.insertAdjacentHTML('beforeend', seRow());
      renumber();
      list.lastElementChild.querySelector('.se-time').focus();
      list.scrollTop = list.scrollHeight;
    });
    $('#se-tracks', d).addEventListener('click', (e) => {
      const r = e.target.closest('.se-row');
      if (!r) return;
      if (e.target.closest('[data-se-del]')) r.remove();
      else if (e.target.closest('[data-se-up]') && r.previousElementSibling) r.previousElementSibling.before(r);
      else if (e.target.closest('[data-se-down]') && r.nextElementSibling) r.nextElementSibling.after(r);
      else return;
      renumber();
    });
    $('#setedit-form', d).addEventListener('submit', (e) => {
      if (e.submitter?.value !== 'save') return;
      if (!saveEditor()) { e.preventDefault(); return; }
      deps.toast('Saved your changes. They sync to your other devices.');
    });
    // Enter would press the first button (Cancel) and lose your edits: it does nothing instead.
    $('#setedit-form', d).addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) e.preventDefault(); });
  }

  // ---------- events ----------
  function init(d) {
    deps = d;
    initEditor();
    const page = $('#view-watch');
    page.addEventListener('change', (e) => {
      const box = e.target.closest('[data-time-in]');
      if (!box) return;
      const v = parseTyped(box.value);
      if (v === null) { deps.toast('Type a time like 12:34 or 1:02:03'); box.focus(); return; }
      setTime(Number(box.dataset.timeIn), v);
    });
    page.addEventListener('keydown', (e) => {
      if (e.target.matches?.('.w-time-in') && e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
    });
    page.addEventListener('click', (e) => {
      const el = (sel) => e.target.closest(sel);
      if (el('[data-watch-back]')) { deps.back(); return; }
      if (el('[data-watch-edit]')) { openEditor(); return; }
      const star = el('.watch-rate [data-rate]');
      if (star) {
        deps.rateSet(set, Number(star.dataset.rate));
        el('.watch-rate').innerHTML = deps.starsHtml(set.url);
        return;
      }
      const ss = el('[data-watch-saveset]');
      if (ss) {
        deps.saveSet(set);
        const on = deps.isSetSaved(set);
        ss.textContent = on ? '★ Saved' : '☆ Save set';
        ss.classList.toggle('primary', !on);
        return;
      }
      const nowBtn = el('[data-time-now]');
      if (nowBtn) { setTime(Number(nowBtn.dataset.timeNow), current); return; }
      if (el('.w-time-in')) return; // typing a time, not seeking
      const sv = el('[data-save]');
      if (sv) {
        const t = trackFor(sv.dataset.save);
        if (t) { deps.toggleLibrary(regular(t)); renderNow(); renderList(); tick(true); }
        return;
      }
      const pv = el('[data-preview]');
      if (pv) {
        const t = trackFor(pv.dataset.preview);
        if (t) { player?.pause(); Player.toggle({ artist: t.artist, title: t.title }).catch((err) => deps.toast(err.message)); }
        return;
      }
      const go = el('[data-seg-go]');
      if (go && !go.disabled) { seekTo(segs[Number(go.dataset.segGo)].start); if (window.innerWidth < 900) $('#watch-stage').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      const seg = el('.tl-seg[data-seg]');
      if (seg) { seekTo(segs[Number(seg.dataset.seg)].start); return; }
      const j = el('[data-jump]');
      if (j) { jump(Number(j.dataset.jump)); return; }
      if (el('#watch-play')) { player?.toggle(); return; }
    });
    // Hovering the timeline names the track under the pointer.
    page.addEventListener('pointermove', (e) => {
      const bar = e.target.closest('.tl-bar');
      const tip = $('.tl-tip');
      if (!tip) return;
      if (!bar) { tip.hidden = true; return; }
      const r = bar.getBoundingClientRect();
      const t = ((e.clientX - r.left) / r.width) * duration;
      const g = segs[segAt(t)];
      tip.hidden = false;
      tip.style.left = `${Math.max(0, Math.min(r.width, e.clientX - r.left))}px`;
      tip.innerHTML = g ? `<b>${g.i + 1}. ${g.track.unknown ? 'ID' : esc(g.track.title)}</b><span>${g.track.unknown ? '' : esc(g.track.artist)} · ${hms(g.start)}</span>` : `<span>${hms(t)}</span>`;
    });
    page.addEventListener('pointerleave', () => { const tip = $('.tl-tip'); if (tip) tip.hidden = true; });

    // Each track's own bar: tap or drag along it to play any part of that track.
    // While dragging only the screen follows; the player jumps once, when you let go.
    let drag = null;
    const scrubTime = (e, el) => {
      const g = segs[Number(el.dataset.scrub)];
      const r = el.querySelector('.w-bar').getBoundingClientRect();
      const f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      el.style.setProperty('--x', `${f * 100}%`); // where the time label sits
      return Math.min(g.end - 1, g.start + f * (g.end - g.start));
    };
    const showAt = (s) => {
      current = s;
      seekHold = { to: s, until: Date.now() + 4000 };
      tick(false);
    };
    page.addEventListener('pointerdown', (e) => {
      const el = e.target.closest('[data-scrub]');
      if (!el || !player || e.button > 0) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      el.classList.add('dragging');
      drag = el;
      showAt(scrubTime(e, el));
    });
    page.addEventListener('pointermove', (e) => {
      const el = e.target.closest('[data-scrub]');
      if (drag) { showAt(scrubTime(e, drag)); drag.dataset.at = hms(current); return; }
      if (el) el.dataset.at = hms(scrubTime(e, el)); // hovering shows the time you'd jump to
    });
    const endDrag = (e) => {
      if (!drag) return;
      const s = scrubTime(e, drag);
      drag.classList.remove('dragging');
      drag = null;
      seekTo(s);
    };
    page.addEventListener('pointerup', endDrag);
    page.addEventListener('pointercancel', (e) => { if (drag) { drag.classList.remove('dragging'); drag = null; seekTo(current); } });
    page.addEventListener('submit', async (e) => {
      if (e.target.id !== 'watch-addrec') return;
      e.preventDefault();
      const ps = Mixes.players(e.target.querySelector('input').value.trim());
      if (!ps.length) { deps.toast('That isn’t a YouTube, SoundCloud or Mixcloud link'); return; }
      set = deps.addRecording(set, ps);
      render();
      mount();
    });
    document.addEventListener('keydown', (e) => {
      if (!set || !page.classList.contains('active')) return;
      if (e.target.closest('input, textarea, select, [contenteditable]')) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); jump(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); jump(-1); }
      else if (e.key === ' ' && !e.target.closest('button')) { e.preventDefault(); player?.toggle(); }
    });
  }

  return { init, open, close, get set() { return set; } };
})();
