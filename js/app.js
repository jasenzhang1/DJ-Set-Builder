// Crate: discovery, library and set builder UI.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ROLE_LABEL = { anthem: 'Anthem', groover: 'Groover', other: 'Other' };

  let drop = null;
  let discoverFilter = { role: 'all', tag: null, q: '' };
  // "Hide songs in my library": show only music you don't have yet in search and crates.
  const HIDE_KNOWN = 'crate.hideKnown';
  let hideKnown = localStorage.getItem(HIDE_KNOWN) === '1';
  const withoutKnown = (list) => (hideKnown ? list.filter((t) => !Store.findByFingerprint(t)) : list);
  let libFilter = { q: '', col: 'added', dir: -1 };
  let currentSet = null;

  // ---------- helpers ----------
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, 2600);
  }

  // Each artist in a credit becomes its own link to their artist page.
  // feat., ft., vs. and x always separate people. Commas, "&", "and" and "with" usually do too,
  // but are also inside group names (Above & Beyond, Earth, Wind & Fire): Deezer decides those.
  const HARD_SEP = /(\s+(?:feat\.?|ft\.?|featuring|vs\.?|x|×)\s+)/i;
  const SOFT_SEP = /(\s*,\s*|\s+(?:&|and|with)\s+)/i;
  const artistLink = (text) => {
    const name = text.trim();
    return name ? `<a class="artist-link" href="#discover" data-artist-q="${esc(name)}" title="Open ${esc(name)}'s artist page">${esc(text)}</a>` : esc(text);
  };
  // Runs of up to three names joined by soft separators, which might be one group's name.
  function groupCandidates(toks) {
    const n = (toks.length + 1) / 2;
    const out = [];
    for (let i = 0; i < n; i++) {
      for (let len = Math.min(3, n - i); len >= 2; len--) {
        out.push({ i, len, text: toks.slice(2 * i, 2 * (i + len) - 1).join('').trim(), parts: Array.from({ length: len }, (_, k) => toks[2 * (i + k)]) });
      }
    }
    return out;
  }
  // A run is one artist when Deezer has an artist with exactly that name who is at least as
  // followed as the least-followed of the separate names (a collab page Deezer made for
  // "Fred again.. & Skrillex" has far fewer fans than either of them).
  function isGroup(c, info) {
    const whole = info(c.text);
    if (!whole) return false;
    return whole.fans >= Math.min(...c.parts.map((p) => info(p)?.fans || 0));
  }
  // HTML for a soft-separated segment, or null if Deezer hasn't been asked about all of it yet.
  function softSegmentHtml(toks) {
    const cands = groupCandidates(toks);
    const info = Catalog.exactArtistCached;
    if (cands.some((c) => info(c.text) === undefined)) return null;
    if (cands.some((c) => info(c.text) && c.parts.some((p) => info(p) === undefined))) return null;
    const n = (toks.length + 1) / 2;
    let html = '';
    for (let i = 0; i < n;) {
      const c = cands.find((x) => x.i === i && isGroup(x, info));
      const len = c ? c.len : 1;
      html += (i ? esc(toks[2 * i - 1]) : '') + artistLink(toks.slice(2 * i, 2 * (i + len) - 1).join(''));
      i += len;
    }
    return html;
  }
  // Ask Deezer, then redraw every place this segment is shown.
  const pendingSegments = new Set();
  async function resolveSegment(seg) {
    if (pendingSegments.has(seg)) return;
    pendingSegments.add(seg);
    const toks = seg.split(SOFT_SEP);
    try {
      const cands = groupCandidates(toks);
      const wholes = await Promise.all(cands.map((c) => Catalog.exactArtist(c.text)));
      await Promise.all(cands.filter((_, k) => wholes[k]).flatMap((c) => c.parts.map((p) => Catalog.exactArtist(p))));
    } catch { return; } finally { pendingSegments.delete(seg); }
    const html = softSegmentHtml(toks);
    if (html == null) return;
    for (const el of document.querySelectorAll('.artist-pending')) if (el.dataset.seg === seg) el.outerHTML = html;
  }
  function artistLinks(credit) {
    return String(credit ?? '').split(HARD_SEP).map((seg, i) => {
      if (i % 2) return esc(seg);
      const toks = seg.split(SOFT_SEP);
      if (toks.length === 1) return artistLink(seg);
      const html = softSegmentHtml(toks);
      if (html != null) return html;
      // Until Deezer answers, show each name separately (the usual case).
      resolveSegment(seg);
      return `<span class="artist-pending" data-seg="${esc(seg)}">${toks.map((t, k) => (k % 2 ? esc(t) : artistLink(t))).join('')}</span>`;
    }).join('');
  }

  function searchLinks(t) {
    const q = encodeURIComponent(`${t.artist} ${t.title}`);
    return [
      ['Beatport', `https://www.beatport.com/search?q=${q}`],
      ['Traxsource', `https://www.traxsource.com/search?term=${q}`],
      ['Spotify', `https://open.spotify.com/search/${q}`],
      ['YouTube', `https://www.youtube.com/results?search_query=${q}`],
      ['SoundCloud', `https://soundcloud.com/search?q=${q}`],
    ];
  }

  function download(name, text, type = 'text/plain') {
    const blob = new Blob([text], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function csvCell(v) {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  // ---------- tabs ----------
  $$('.tab').forEach((btn) => btn.addEventListener('click', () => showView(btn.dataset.view)));
  function showView(name) {
    if (Watch.set) Watch.close(); // leaving a set's watch page stops its video
    $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
    if (name === 'library') renderLibrary();
    if (name === 'feed') {
      showFeedTab(feedTab);
      renderFeed();
      if (Feed.stale || feedDirty) refreshFeed();
      Feed.markSeen();
      updateFeedBadge();
    }
    if (name === 'builder') { renderSavedSets(); fillSetTagSelect(); }
    if (name === 'mixes') showMixes();
    if (name === 'ask') Ask.show();
    if (name === 'live') Live.show();
    if (name === 'mashups') Mashups.render();
    if (name === 'sync') { $('#gist-id').value = CrateSync.gistId; $('#gist-token').value = CrateSync.token; if (Player.settings.ytKey) testYouTube(); }
    location.hash = name;
  }

  // ---------- discover ----------
  // The dropdown lists the user's own crates (made from a prompt) first, then the built-in ones.
  let builtIn = [];
  function renderCrateSelect(selected) {
    const sel = $('#drop-select');
    const mine = (Store.state.crates || []).map((c) =>
      `<option value="user:${esc(c.id)}">★ ${esc(c.title)} (${esc(c.date)})</option>`).join('');
    const ours = builtIn.slice().reverse().map((d) =>
      `<option value="file:${esc(d.file)}">${esc(d.id)}: ${esc(d.title)}</option>`).join('');
    sel.innerHTML = (mine ? `<optgroup label="Your crates">${mine}</optgroup>` : '')
      + (ours ? `<optgroup label="Curated">${ours}</optgroup>` : '');
    if (selected && [...sel.options].some((o) => o.value === selected)) sel.value = selected;
  }

  async function loadIndex() {
    try {
      const idx = await (await fetch('data/index.json', { cache: 'no-cache' })).json();
      builtIn = idx.drops || [];
    } catch (e) {
      builtIn = [];
      if (!(Store.state.crates || []).length) {
        $('#drop-title').textContent = 'Could not load crates';
        $('#drop-summary').textContent = 'Open this site over http(s), e.g. GitHub Pages or `python3 -m http.server`, not as a file:// page.';
        return;
      }
    }
    renderCrateSelect(builtIn.length ? `file:${builtIn[builtIn.length - 1].file}` : null);
    if ($('#drop-select').value) await loadDrop($('#drop-select').value);
  }
  $('#drop-select').addEventListener('change', (e) => loadDrop(e.target.value));

  async function loadDrop(value) {
    const [kind, ref] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)];
    if (kind === 'user') {
      drop = (Store.state.crates || []).find((c) => c.id === ref);
      if (!drop) return;
    } else {
      drop = await (await fetch(ref, { cache: 'no-cache' })).json();
    }
    $('#delete-crate-btn').hidden = kind !== 'user';
    $('#drop-title').textContent = drop.title;
    $('#drop-summary').textContent = drop.summary || '';
    $('#sets-list').innerHTML = (drop.sets || []).map((s) => `
      <li><span><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>
      <span class="sub">${esc(s.date || '')}${s.note ? ' · ' + esc(s.note) : ''}</span></span></li>`).join('') || '<li class="muted">No sets in this crate.</li>';
    $('#charts-list').innerHTML = (drop.charts || []).map((c) => `
      <li><a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.title)}</a></li>`).join('');
    renderDiscover();
  }

  function renderDiscover() {
    if (!drop) return;
    const q = discoverFilter.q.toLowerCase();
    const matching = drop.tracks.filter((t) => {
      if (discoverFilter.role !== 'all' && t.role !== discoverFilter.role) return false;
      if (discoverFilter.tag && !(t.tags || []).includes(discoverFilter.tag)) return false;
      if (q && !`${t.title} ${t.artist} ${(t.tags || []).join(' ')} ${t.genre}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const items = withoutKnown(matching);
    const gone = matching.length - items.length;
    $('#discover-grid').innerHTML = items.map((t, i) => {
      const saved = !!Store.findByFingerprint(t);
      const idx = drop.tracks.indexOf(t);
      return `
      <article class="card ${esc(t.role)}">
        <button class="save ${saved ? 'saved' : ''}" data-idx="${idx}" title="${saved ? 'In your library' : 'Save to library'}">${saved ? '♥' : '♡'}</button>
        <div class="card-head">
          <button class="play" data-play="${idx}" data-key="${esc(Player.keyOf(t))}" aria-label="Play preview"></button>
          <div class="card-name"><div class="title">${esc(t.title)}</div><div class="artist">${artistLinks(t.artist)}</div></div>
        </div>
        <div class="badges">
          <span class="badge ${esc(t.role)}">${ROLE_LABEL[t.role] || t.role}</span>
          ${t.genre ? `<span class="badge">${esc(t.genre)}</span>` : ''}
          ${(t.tags || []).map((g) => `<span class="badge">#${esc(g)}</span>`).join('')}
        </div>
        <div class="why">${esc(t.why || '')}</div>
        <div class="links">
          ${searchLinks(t).map(([n, u]) => `<a href="${u}" target="_blank" rel="noopener">${n}</a>`).join('')}
          ${t.source ? `<a href="${esc(t.source)}" target="_blank" rel="noopener" title="Where this pick came from">source</a>` : ''}
        </div>
      </article>`;
    }).join('') + (gone && items.length ? `<p class="muted small hidden-note full">${gone} song${gone === 1 ? '' : 's'} already in your library hidden.</p>` : '')
      || `<p class="empty">${gone ? `You already have all ${gone} of these in your library.` : 'No tracks match.'}</p>`;
    syncPlayButtons();
  }

  $('#discover-grid').addEventListener('click', (e) => {
    const playBtn = e.target.closest('.play');
    if (playBtn) {
      Player.toggle(drop.tracks[Number(playBtn.dataset.play)]).catch((err) => toast(err.message));
      return;
    }
    const btn = e.target.closest('.save');
    if (!btn) return;
    const t = drop.tracks[Number(btn.dataset.idx)];
    const existing = Store.findByFingerprint(t);
    if (existing && !Store.exactSame(t, existing)) {
      // Another release of the same song is saved: say where, and don't remove that copy from here.
      toast(`Already in your library as ${whereIs(existing)}. Remove it in Library if you want it gone.`);
      return;
    }
    if (existing) {
      Store.removeTrack(existing.id);
      toast(`Removed “${t.title}”`);
    } else {
      saveToLibrary(t);
    }
    renderDiscover();
  });

  $$('#view-discover .chip').forEach((chip) => chip.addEventListener('click', () => {
    $$('#view-discover .chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    discoverFilter.role = chip.dataset.role || 'all';
    discoverFilter.tag = chip.dataset.tag || null;
    renderDiscover();
  }));
  $('#discover-search').addEventListener('input', (e) => { discoverFilter.q = e.target.value; renderDiscover(); });

  // ---------- new crate from a prompt ----------
  const crateDlg = $('#crate-dialog');
  let crateRun = 0;
  function crateBusy(on) {
    $('#crate-make').disabled = on;
    $('#crate-prompt').disabled = on;
    $$('.crate-examples .chip').forEach((c) => { c.disabled = on; });
  }
  $('#new-crate-btn').addEventListener('click', () => {
    $('#crate-method').innerHTML = Curator.key
      ? 'Claude will search the web and hand-pick 25–40 tracks, each with a reason. This takes a minute or two.'
      : 'No Anthropic API key yet, so this builds the crate from the best-matching Deezer playlist. Add a key in <a href="#sync" data-go="sync">Connect</a> to have Claude curate it.';
    $('#crate-progress').textContent = '';
    crateBusy(false);
    crateDlg.showModal();
    $('#crate-prompt').focus();
  });
  $$('.crate-examples .chip').forEach((c) => c.addEventListener('click', () => { $('#crate-prompt').value = c.textContent; }));
  $('#crate-prompt').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#crate-make').click(); }
  });
  crateDlg.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { e.preventDefault(); crateDlg.close(); showView(go.dataset.go); }
  });
  crateDlg.addEventListener('close', () => { crateRun++; }); // closing abandons a run in progress
  $('#crate-form').addEventListener('submit', async (e) => {
    if (e.submitter?.value !== 'make') return; // Cancel closes the dialog
    e.preventDefault();
    const prompt = $('#crate-prompt').value.trim();
    if (!prompt) return;
    const run = ++crateRun;
    crateBusy(true);
    const progress = (m) => { if (run === crateRun) $('#crate-progress').textContent = m; };
    try {
      const crate = await Curator.create(prompt, progress);
      if (run !== crateRun) return;
      Store.saveCrate(crate);
      renderCrateSelect(`user:${crate.id}`);
      await loadDrop(`user:${crate.id}`);
      crateDlg.close();
      $('#crate-prompt').value = '';
      toast(`Made “${crate.title}”: ${crate.tracks.length} tracks`);
    } catch (err) {
      if (run !== crateRun) return;
      progress(err.message);
      crateBusy(false);
    }
  });
  $('#delete-crate-btn').addEventListener('click', async () => {
    if (!drop?.id || !confirm(`Delete the crate “${drop.title}”? Tracks you saved to your library stay.`)) return;
    Store.removeCrate(drop.id);
    renderCrateSelect();
    if ($('#drop-select').value) await loadDrop($('#drop-select').value);
    else { drop = null; $('#discover-grid').innerHTML = ''; $('#drop-title').textContent = 'No crates'; $('#drop-summary').textContent = ''; }
  });

  // ---------- catalog search (any artist or track) ----------
  const cat = {
    q: '', items: [], view: null, results: null, artistPage: null,
    yt: { q: '', status: 'idle', items: [], error: '' }, seq: 0,
  };
  const fmtTime = (s) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '');
  const fmtFans = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n || 0));

  // Search rows (not the Feed) can hide what's already in the library, so only new music shows.
  function trackRows(all, bucket = cat.items) {
    if (!all.length) return '<p class="empty">No tracks found.</p>';
    const list = bucket === cat.items ? withoutKnown(all) : all;
    const gone = all.length - list.length;
    const note = gone ? `<p class="muted small hidden-note">${gone} song${gone === 1 ? '' : 's'} already in your library hidden.</p>` : '';
    if (!list.length) return `<p class="empty">You already have all ${all.length} of these in your library.</p>`;
    return `<div class="tlist">${list.map((t) => {
      const i = bucket.push(t) - 1;
      const saved = !!Store.findByFingerprint(t);
      const sub = t.ytId ? `${artistLinks(t.artist)}${t.channel && t.channel !== t.artist ? ` · <span class="muted">${esc(t.channel)}</span>` : ''}`
        : `${artistLinks(t.artist)}${t.album ? ` · ${esc(t.album)}` : ''}`;
      const yt = t.ytId ? t.source : `https://www.youtube.com/results?search_query=${encodeURIComponent(`${t.artist} ${t.title}`)}`;
      return `
      <div class="trow" data-ci="${i}">
        <button class="play" data-key="${esc(Player.keyOf(t))}" aria-label="Play"></button>
        ${t.art ? `<img class="tart${t.ytId ? ' wide' : ''}" src="${esc(t.art)}" alt="" loading="lazy">` : '<span class="tart"></span>'}
        <div class="tmeta"><b>${esc(t.title)}</b><span>${sub}</span></div>
        <span class="tdur">${t.ytId ? '<span class="badge yt">YouTube</span>' : fmtTime(t.duration)}</span>
        <span class="tact">
          <a href="${esc(yt)}" target="_blank" rel="noopener" title="Open on YouTube">YT</a>
          <a class="hide-sm" href="https://www.beatport.com/search?q=${encodeURIComponent(`${t.artist} ${t.title}`)}" target="_blank" rel="noopener" title="Find on Beatport">BP</a>
          <button class="tsave ${saved ? 'saved' : ''}" title="${saved ? 'In your library' : 'Save to library'}">${saved ? '♥' : '♡'}</button>
        </span>
      </div>`;
    }).join('')}</div>${note}`;
  }

  function ytSection(q, label) {
    const y = cat.yt;
    const head = `<h2>On YouTube <span class="muted small">remixes, edits, bootlegs, live sets</span></h2>`;
    const links = `<div class="links">
      <a href="https://www.youtube.com/results?search_query=${encodeURIComponent(q)}" target="_blank" rel="noopener">Search YouTube ↗</a>
      <a href="https://soundcloud.com/search?q=${encodeURIComponent(q)}" target="_blank" rel="noopener">Search SoundCloud ↗</a></div>`;
    let body;
    if (y.q === q && y.status === 'done') body = trackRows(y.items);
    else if (y.q === q && y.status === 'loading') body = '<p class="muted">Searching YouTube…</p>';
    else if (y.q === q && y.status === 'error') body = `<p class="muted">${esc(y.error)}</p>`;
    else body = `<button class="btn" data-yt="${esc(q)}">Search YouTube for “${esc(label || q)}”</button>`;
    return `<div class="cat-sec">${head}${body}${links}</div>`;
  }

  function renderCatalog() {
    const box = $('#catalog');
    box.hidden = !cat.view;
    if (!cat.view) return;
    cat.items = [];
    const close = '<button class="btn small ghost" data-cat-close title="Close search">✕</button>';
    let html = '';
    if (cat.view === 'loading') html = `<div class="cat-head"><h2>Searching “${esc(cat.q)}”…</h2>${close}</div>`;
    else if (cat.view === 'error') html = `<div class="cat-head"><h2>Search failed</h2>${close}</div><p class="muted">${esc(cat.error)}</p>`;
    else if (cat.view === 'link') {
      html = `<div class="cat-head"><h2>YouTube link</h2>${close}</div>${trackRows([cat.link])}
        <p class="muted small">Check the title and artist after saving: they're read from the video title. Click a title in Library to fix them.</p>`;
    } else if (cat.view === 'artist') {
      const p = cat.artistPage;
      html = `<div class="cat-head"><button class="btn small ghost" data-cat-back>← Results</button>${close}</div>`;
      if (!p.artist) html += '<p class="muted">Loading artist…</p>';
      else {
        html += `<div class="artist-hero">
          ${p.artist.art ? `<img src="${esc(p.artist.art)}" alt="">` : ''}
          <div><h1>${esc(p.artist.name)}</h1><p class="muted">${fmtFans(p.artist.fans)} fans · ${p.artist.albums || 0} releases ·
          <a href="${esc(p.artist.link)}" target="_blank" rel="noopener">Deezer ↗</a></p>
          ${Store.isFollowing(p.artist.id)
            ? '<button class="btn small" data-follow>Following ✓</button>'
            : '<button class="btn small primary" data-follow>+ Follow</button>'}
          <span class="muted small">New releases show up in your Feed.</span></div></div>
          <div class="tabs-inline" role="tablist">
            <button role="tab" class="chip${p.tab !== 'disco' ? ' active' : ''}" data-atab="top">Top tracks</button>
            <button role="tab" class="chip${p.tab === 'disco' ? ' active' : ''}" data-atab="disco">Discography${Array.isArray(p.disco) ? ` (${p.disco.length + (Array.isArray(p.remixes) ? p.remixes.length : 0)})` : ''}</button>
          </div>`;
        html += p.tab === 'disco' ? discoHtml(p)
          : `<div class="cat-sec"><h2>Top tracks</h2>${trackRows(p.tracks)}</div>
          ${ytSection(`${p.artist.name} remix`, `${p.artist.name} remixes & edits`)}`;
      }
    } else {
      const r = cat.results;
      html = `<div class="cat-head"><h2>Results for “${esc(cat.q)}”</h2>${close}</div>`;
      if (r.artists.length) {
        html += `<div class="artist-row">${r.artists.map((a) => `
          <button class="artist-chip" data-artist="${a.id}">
            ${a.art ? `<img src="${esc(a.art)}" alt="" loading="lazy">` : '<span class="ph"></span>'}
            <b>${esc(a.name)}</b><span>${fmtFans(a.fans)} fans</span></button>`).join('')}</div>`;
      }
      html += `<div class="cat-sec"><h2>Tracks</h2>${trackRows(r.tracks)}</div>${ytSection(cat.q)}`;
    }
    box.innerHTML = html;
    syncPlayButtons();
  }

  async function runSearch(q, { youtube = false } = {}) {
    q = q.trim();
    const seq = ++cat.seq;
    if (q.length < 2) { cat.view = null; renderCatalog(); return; }
    const ytId = Catalog.ytIdFrom(q);
    cat.q = q;
    if (ytId) {
      cat.view = 'loading';
      renderCatalog();
      const t = await Catalog.youtubeLink(q);
      if (seq !== cat.seq) return;
      cat.link = t;
      cat.view = 'link';
      renderCatalog();
      return;
    }
    if (!(cat.results && cat.resultsQ === q && cat.view === 'results')) {
      cat.view = 'loading';
      renderCatalog();
      try {
        const r = await Catalog.search(q);
        if (seq !== cat.seq) return;
        cat.results = r;
        cat.resultsQ = q;
        cat.view = 'results';
        // Search results only name the main artist: fetch every contributor, then redraw.
        Meta.credits(r.tracks).then(() => { if (cat.results === r && cat.view === 'results') renderCatalog(); });
      } catch (e) {
        if (seq !== cat.seq) return;
        cat.view = 'error';
        cat.error = e.message;
      }
      renderCatalog();
    }
    // Enter searches YouTube too; so does a query streaming services have nothing for (underground remixes, bootlegs).
    if (seq !== cat.seq || cat.view !== 'results') return;
    if (youtube || !cat.results.tracks.length) { if (!(cat.yt?.q === q && cat.yt.status !== 'error')) searchYouTube(q); }
  }

  async function searchYouTube(q) {
    cat.yt = { q, status: 'loading', items: [], error: '' };
    renderCatalog();
    try {
      const items = await Catalog.youtube(q);
      if (cat.yt.q !== q) return;
      cat.yt = { q, status: 'done', items, error: '' };
    } catch (e) {
      if (cat.yt.q !== q) return;
      cat.yt = { q, status: 'error', items: [], error: e.message };
    }
    renderCatalog();
  }

  // ---------- discography timeline ----------
  let discoItems = [];       // track rows inside opened releases (play / save look up here)
  const relOpen = new Map(); // release id -> tracks | 'loading' | error message
  function discoHtml(p) {
    discoItems = [];
    if (p.disco === 'loading' || !p.disco) return '<p class="muted">Loading discography…</p>';
    if (typeof p.disco === 'string') return `<p class="empty">${esc(p.disco)}</p>`;
    // The artist's own releases plus their remixes of other artists' songs, in one timeline.
    const all = Array.isArray(p.remixes) && p.remixes.length
      ? [...p.disco, ...p.remixes].sort((a, b) => b.date.localeCompare(a.date)) : p.disco;
    if (!all.length) return p.remixes === 'loading' ? '<p class="muted">Loading discography…</p>' : '<p class="empty">Deezer lists no releases for this artist.</p>';
    const f = p.discoFilter || 'all';
    const counts = { all: all.length };
    for (const r of all) counts[r.type] = (counts[r.type] || 0) + 1;
    const names = { all: 'All', album: 'Albums', ep: 'EPs', single: 'Singles', compile: 'Compilations', remix: 'Remixes' };
    let list = all.filter((r) => f === 'all' || r.type === f);
    if (p.discoOrder === 'old') list = list.slice().reverse();
    const years = [];
    for (const r of list) {
      const y = r.date.slice(0, 4) || 'Unknown';
      if (!years.length || years[years.length - 1].y !== y) years.push({ y, rels: [] });
      years[years.length - 1].rels.push(r);
    }
    const rel = (r) => {
      const open = relOpen.get(r.id);
      let body = '';
      if (open === 'loading') body = '<p class="muted small">Loading songs…</p>';
      else if (typeof open === 'string') body = `<p class="empty">${esc(open)}</p>`;
      else if (Array.isArray(open)) {
        body = `<div class="rel-actions"><button class="btn small primary" data-playall="${r.id}">▶ Play all</button>
          <a class="btn small ghost" href="${esc(r.link)}" target="_blank" rel="noopener">Deezer ↗</a></div>${trackRows(open, discoItems)}`;
      }
      const d = r.date ? new Date(`${r.date}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
      return `<div class="rel${open ? ' open' : ''}">
        <button class="rel-head" data-rel="${r.id}" aria-expanded="${!!open}">
          ${r.art ? `<img src="${esc(r.art)}" alt="" loading="lazy">` : '<span class="rel-noart"></span>'}
          <span class="rel-meta"><b>${esc(r.title)}</b><span class="muted small">${r.by ? `${esc(r.by)}${d ? ' · ' : ''}` : ''}${d}</span></span>
          <span class="badge rel-${r.type}">${r.typeLabel}</span>
          <span class="rel-caret">▾</span>
        </button>
        ${open ? `<div class="rel-body">${body}</div>` : ''}
      </div>`;
    };
    return `<div class="cat-sec disco">
      <div class="disco-bar">
        <div class="filters">${Object.keys(names).filter((k) => counts[k]).map((k) =>
          `<button class="chip${f === k ? ' active' : ''}" data-dfilter="${k}">${names[k]} <span class="muted">${counts[k]}</span></button>`).join('')}</div>
        ${p.remixes === 'loading' ? '<span class="muted small">Finding remixes…</span>' : ''}
        <button class="btn small ghost" data-dorder>${p.discoOrder === 'old' ? 'Oldest first ↑' : 'Newest first ↓'}</button>
      </div>
      <div class="timeline">${years.map((y) => `<section class="tl-year"><h3>${y.y}<span class="muted small"> · ${y.rels.length}</span></h3>${y.rels.map(rel).join('')}</section>`).join('')}</div>
    </div>`;
  }
  async function loadDisco() {
    const p = cat.artistPage;
    if (!p?.artist || p.disco) return;
    p.disco = 'loading';
    renderCatalog();
    p.remixes = 'loading';
    // Remixes take longer (a search, then a date per track): show the releases first.
    Catalog.remixes(p.artist.id, p.artist.name)
      .then((list) => { p.remixes = list; })
      .catch(() => { p.remixes = []; })
      .then(() => { if (cat.artistPage === p && Array.isArray(p.disco)) renderCatalog(); });
    try { p.disco = await Catalog.discography(p.artist.id); } catch (e) { p.disco = `Couldn't load the discography: ${e.message}`; }
    if (cat.artistPage === p) renderCatalog();
  }
  async function toggleRelease(id) {
    const p = cat.artistPage;
    const r = Array.isArray(p?.disco) && [...p.disco, ...(Array.isArray(p.remixes) ? p.remixes : [])].find((x) => String(x.id) === String(id));
    if (!r) return;
    if (relOpen.has(r.id) && relOpen.get(r.id) !== 'loading') { relOpen.delete(r.id); renderCatalog(); return; }
    if (r.track) {
      // A remix is one song on someone else's release: open just that song.
      relOpen.set(r.id, [r.track]);
      renderCatalog();
      await Meta.credits([r.track]).catch(() => {});
      renderCatalog();
      return;
    }
    relOpen.set(r.id, 'loading');
    renderCatalog();
    try {
      const tracks = await Catalog.releaseTracks(r);
      await Meta.credits(tracks).catch(() => {});
      relOpen.set(r.id, tracks.length ? tracks : 'No songs listed for this release.');
    } catch (e) { relOpen.set(r.id, `Couldn't load the songs: ${e.message}`); }
    renderCatalog();
  }

  // Play a list in order: when one song ends, the next starts. Playing anything else stops the queue.
  let queue = null;
  function playQueue(tracks, i = 0) {
    if (i >= tracks.length) { queue = null; return; }
    queue = { tracks, i };
    Player.play(tracks[i]).catch((err) => { toast(err.message); if (queue?.tracks === tracks) playQueue(tracks, i + 1); });
  }
  Player.onChange((s) => {
    if (!queue || !s.key) return;
    const cur = queue.tracks[queue.i];
    if (s.key !== Player.keyOf(cur)) { queue = null; return; }
    if (s.status === 'paused' && s.progress === 1) playQueue(queue.tracks, queue.i + 1);
  });

  // id may be a promise (a name still being looked up): the page shows "Loading artist…" meanwhile.
  async function openArtist(id) {
    const seq = ++cat.seq;
    cat.view = 'artist';
    cat.artistPage = { artist: null, tracks: [] };
    relOpen.clear();
    renderCatalog();
    $('#catalog').scrollIntoView({ block: 'start', behavior: 'smooth' });
    try {
      const p = await Catalog.artistTop(await id);
      if (cat.view !== 'artist' || seq !== cat.seq) return;
      cat.artistPage = p;
    } catch (e) {
      if (seq !== cat.seq) return;
      if (e.noArtist) { runSearch(e.noArtist); return; }
      cat.view = 'error';
      cat.error = e.message;
    }
    renderCatalog();
  }

  // Clicking an artist's name anywhere opens their artist page in Discover.
  // Only if Deezer has no artist by that name does it fall back to a search.
  function goToArtist(name) {
    showView('discover');
    clearTimeout(catTimer);
    openArtist(Catalog.findArtist(name).then((id) => {
      if (id == null) throw Object.assign(new Error('no such artist'), { noArtist: name });
      return id;
    }));
  }
  // Capture phase, so the click doesn't also play, edit or seek in the row the name sits in.
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-artist-q]');
    if (!a) return;
    e.preventDefault();
    e.stopPropagation();
    goToArtist(a.dataset.artistQ);
  }, true);

  $('#hide-known').checked = hideKnown;
  $('#hide-known').addEventListener('change', (e) => {
    hideKnown = e.target.checked;
    localStorage.setItem(HIDE_KNOWN, hideKnown ? '1' : '0');
    renderCatalog();
    renderDiscover();
  });

  let catTimer;
  $('#catalog-q').addEventListener('input', (e) => {
    clearTimeout(catTimer);
    const q = e.target.value;
    catTimer = setTimeout(() => runSearch(q), 450);
  });
  $('#catalog-form').addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(catTimer);
    $('#catalog-q').blur();
    runSearch($('#catalog-q').value, { youtube: true });
  });
  $('#catalog').addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { e.preventDefault(); showView(go.dataset.go); return; }
    if (e.target.closest('[data-cat-close]')) { cat.view = null; cat.seq++; $('#catalog-q').value = ''; renderCatalog(); return; }
    if (e.target.closest('[data-cat-back]')) { cat.view = cat.results ? 'results' : null; renderCatalog(); return; }
    const ar = e.target.closest('[data-artist]');
    if (ar) { openArtist(ar.dataset.artist); return; }
    const p = cat.artistPage;
    const tab = e.target.closest('[data-atab]');
    if (tab && p) { p.tab = tab.dataset.atab; renderCatalog(); if (p.tab === 'disco') loadDisco(); return; }
    const df = e.target.closest('[data-dfilter]');
    if (df && p) { p.discoFilter = df.dataset.dfilter; renderCatalog(); return; }
    if (e.target.closest('[data-dorder]') && p) { p.discoOrder = p.discoOrder === 'old' ? 'new' : 'old'; renderCatalog(); return; }
    const relBtn = e.target.closest('[data-rel]');
    if (relBtn) { toggleRelease(relBtn.dataset.rel); return; }
    const pa = e.target.closest('[data-playall]');
    if (pa) { const t = relOpen.get(Number(pa.dataset.playall)) || relOpen.get(pa.dataset.playall); if (Array.isArray(t)) playQueue(t); return; }
    if (e.target.closest('.disco')) {
      // ▶ on a song in a release plays from there to the end of the release, like an album.
      const row = e.target.closest('.trow');
      if (row && e.target.closest('.play')) {
        const t = discoItems[Number(row.dataset.ci)];
        if (Player.state.key === Player.keyOf(t) && Player.state.status !== 'stopped') { Player.toggle(t); return; }
        const list = [...relOpen.values()].find((v) => Array.isArray(v) && v.includes(t));
        if (list) playQueue(list, list.indexOf(t)); else Player.toggle(t).catch((err) => toast(err.message));
        return;
      }
      if (trackRowClick(e, discoItems)) return;
    }
    const yb = e.target.closest('[data-yt]');
    if (yb) { searchYouTube(yb.dataset.yt); return; }
    if (e.target.closest('[data-follow]') && cat.artistPage?.artist) {
      const a = cat.artistPage.artist;
      if (Store.isFollowing(a.id)) { Store.unfollow(a.id); toast(`Unfollowed ${a.name}`); }
      else { Store.follow(a); toast(`Following ${a.name}. New releases will show up in Feed.`); feedDirty = true; }
      renderCatalog();
      return;
    }
    trackRowClick(e, cat.items);
  });

  // Play / save buttons on a track row (search results, artist pages, feed).
  function trackRowClick(e, bucket) {
    const row = e.target.closest('.trow');
    if (!row) return false;
    const t = bucket[Number(row.dataset.ci)];
    if (e.target.closest('.play')) { Player.toggle(t).catch((err) => toast(err.message)); return true; }
    const sv = e.target.closest('.tsave');
    if (sv) {
      const existing = Store.findByFingerprint(t);
      if (existing && !Store.exactSame(t, existing)) {
        toast(`Already in your library as ${whereIs(existing)}. Remove it in Library if you want it gone.`);
        return true;
      }
      if (existing) { Store.removeTrack(existing.id); toast(`Removed “${t.title}”`); }
      else saveToLibrary(t);
      sv.classList.toggle('saved', !existing);
      sv.textContent = existing ? '♡' : '♥';
      renderDiscover();
      return true;
    }
    return false;
  }

  // ---------- feed: new drops from followed artists ----------
  let feedDirty = false;
  let feedBusy = false;
  let feedItems = [];
  const feedOpen = new Map(); // albumId -> tracks (expanded releases)
  const ago = (d) => {
    const days = Math.round((Date.now() - new Date(`${d}T12:00:00`).getTime()) / 864e5);
    return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 7 ? `${days} days ago` : new Date(`${d}T12:00:00`).toLocaleDateString();
  };
  const TYPE = { single: 'Single', ep: 'EP', album: 'Album', compile: 'Compilation' };

  function updateFeedBadge() {
    const n = Feed.unseen();
    $('#feed-count').hidden = !n;
    $('#feed-count').textContent = n;
  }

  function renderFeed() {
    const follows = Store.state.follows || [];
    const c = Feed.cached;
    $('#feed-sub').textContent = c?.at
      ? `Official singles, EPs and albums from ${follows.length} artist${follows.length === 1 ? '' : 's'} you follow. Checked ${new Date(c.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}; it checks again on its own once a day. To unfollow someone, open their artist page.`
      : 'Official singles, EPs and albums from artists you follow.';
    feedItems = [];
    const list = $('#feed-list');
    if (!follows.length) {
      list.innerHTML = '<p class="empty">You aren\'t following anyone yet. Search for an artist in <a href="#discover" data-go="discover">Discover</a>, open their page and press <b>+ Follow</b>.</p>';
      return;
    }
    const followed = new Set(follows.map((a) => String(a.id)));
    const day = new Date().toLocaleDateString('en-CA');
    const mine = (c?.items || []).filter((x) => followed.has(String(x.artistId)));
    renderSoon(mine.filter((x) => x.date > day));
    const items = mine.filter((x) => x.date <= day);
    if (!items.length) { list.innerHTML = `<p class="empty">${c ? 'Nothing new in the last 45 days.' : 'Checking for new releases…'}</p>`; return; }
    list.innerHTML = items.map((x) => {
      const open = x.kind === 'release' && feedOpen.has(x.albumId);
      const tracks = open ? feedOpen.get(x.albumId) : null;
      return `
      <article class="drop" data-drop="${esc(x.id)}">
        <div class="drop-head">
          ${x.art ? `<img class="drop-art" src="${esc(x.art)}" alt="" loading="lazy">` : ''}
          <div class="drop-meta">
            <span class="badge">${TYPE[x.type] || x.type}</span>
            <b>${esc(x.title)}</b>
            <span class="muted">${artistLinks(x.artist)} · ${ago(x.date)}</span>
          </div>
          <div class="drop-act">
            <button class="btn small" data-feed-open>${open ? 'Hide tracks' : 'Tracks'}</button>
            <a class="btn small ghost" href="${esc(x.link)}" target="_blank" rel="noopener">↗</a>
          </div>
        </div>
        ${tracks ? trackRows(tracks, feedItems) : ''}
      </article>`;
    }).join('');
    syncPlayButtons();
  }

  async function refreshFeed() {
    const follows = Store.state.follows || [];
    if (feedBusy || !follows.length) return;
    feedBusy = true;
    $('#feed-refresh').disabled = true;
    const status = $('#feed-status');
    try {
      const r = await Feed.refresh(follows, (m) => { status.textContent = m; });
      status.textContent = r.errors.length ? `Couldn't check: ${r.errors.join(', ')}` : '';
      feedDirty = false;
    } catch (e) { status.textContent = e.message; }
    feedBusy = false;
    $('#feed-refresh').disabled = false;
    updateFeedBadge();
    if ($('#view-feed').classList.contains('active')) { renderFeed(); Feed.markSeen(); updateFeedBadge(); }
  }

  // Coming soon: pre-release dates on Deezer, plus releases the daily briefing found announced (socials, press).
  function renderSoon(dz) {
    const day = new Date().toLocaleDateString('en-CA');
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const seen = new Set(dz.map((x) => norm(x.title)));
    const told = Briefing.upcoming().filter((x) => !seen.has(norm(x.title).replace(/ (original mix|extended mix)$/, '')));
    const rows = [
      ...dz.map((x) => ({ date: x.date, title: x.title, artist: x.artist, how: 'Pre-release on Deezer', link: x.link, why: TYPE[x.type] || x.type })),
      ...told.map((x) => ({ date: x.date, title: x.title, artist: x.artist, how: 'Announced', link: x.source, why: x.why })),
    ].sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
    const hint = '';
    $('#feed-soon').innerHTML = rows.length || hint ? `
      <div class="panel soon">
        <h2>Coming soon <span class="muted small">from artists you follow</span></h2>
        ${rows.map((x) => `
          <div class="soon-row">
            <span class="soon-date">${x.date ? soonDate(x.date, day) : 'Date TBA'}</span>
            <div class="soon-meta"><b>${esc(x.title)}</b><span>${artistLinks(x.artist)} · <span class="badge">${esc(x.how)}</span></span>${x.why ? `<em>${esc(x.why)}</em>` : ''}</div>
            ${x.link ? `<a class="btn small ghost" href="${esc(x.link)}" target="_blank" rel="noopener">↗</a>` : ''}
          </div>`).join('') || '<p class="muted small">Nothing announced yet.</p>'}
        ${hint}
      </div>` : '';
  }
  const soonDate = (d, day) => {
    const n = Math.round((new Date(`${d}T12:00:00`) - new Date(`${day}T12:00:00`)) / 864e5);
    const pretty = new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n < 7 ? pretty.split(',')[0] : pretty;
  };
  $('#feed-soon').addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { e.preventDefault(); showView(go.dataset.go); }
  });

  // ---------- feed: the daily briefing ----------
  let feedTab = localStorage.getItem('crate.feedTab') || 'brief';
  let briefDay = null;     // an earlier briefing being looked at, or null for the latest
  let briefSongs = [];     // songs on screen, for play and save
  let briefArt = [];       // items whose artwork is on screen, by data-art
  function showFeedTab(tab) {
    feedTab = tab;
    localStorage.setItem('crate.feedTab', tab);
    $$('[data-feed-tab]').forEach((b) => b.classList.toggle('active', b.dataset.feedTab === tab));
    $('#feed-brief').hidden = tab !== 'brief';
    $('#feed-following').hidden = tab !== 'following';
    $('#feed-radar').hidden = tab !== 'radar';
    if (tab === 'radar') renderRadar();
    if (tab === 'brief') {
      renderBriefing();
      // The morning agent's briefing comes from the site itself: look for a new one.
      Briefing.refresh().then(() => { if (feedTab === 'brief') renderBriefing(); renderFeed(); });
    }
  }
  $$('[data-feed-tab]').forEach((b) => b.addEventListener('click', () => showFeedTab(b.dataset.feedTab)));

  const BRIEF_TYPE = { single: 'Single', remix: 'Remix', edit: 'Edit', mashup: 'Mashup', bootleg: 'Bootleg', ep: 'EP', album: 'Album', id: 'ID', trend: 'Trend', news: 'News' };
  function renderBriefing() {
    const box = $('#feed-brief');
    const all = Briefing.all;
    const shown = (briefDay && all.find((b) => b.day === briefDay)) || all[0] || null;
    const day = new Date().toLocaleDateString('en-CA');
    briefSongs = [];
    const head = `
      <div class="view-head">
        <div>
          <h1>Today's briefing</h1>
          <p class="muted">New drops, what's trending, edits and mashups going around, and what's coming, picked for you each morning.${shown ? ` Built ${new Date(shown.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : ''}</p>
        </div>
        <div class="crate-pick">
          ${all.length > 1 ? `<label class="field">Day<select id="brief-day">${all.map((b) => `<option value="${b.day}" ${b === shown ? 'selected' : ''}>${b.day === day ? 'Today' : new Date(`${b.day}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}</option>`).join('')}</select></label>` : ''}
        </div>
      </div>`;
    const AGENT = 'A Claude agent researches a new briefing every morning at about 6 AM Pacific and it shows up here, with no API key needed.';
    if (!shown) {
      box.innerHTML = `${head}<p class="empty">${Briefing.loaded ? `No briefing yet. ${AGENT}` : 'Loading the latest briefing…'}</p>`;
      return;
    }
    const old = shown.day !== day ? `<p class="muted small">This is the briefing from ${new Date(`${shown.day}T12:00:00`).toLocaleDateString([], { dateStyle: 'full' })}.${Briefing.today ? '' : ` Today's arrives each morning at about 6 AM Pacific.`}</p>` : '';
    const when = (x, key) => {
      if (!x.date) return key === 'upcoming' ? 'Date TBA' : '';
      return key === 'upcoming' ? `Out ${soonDate(x.date, day)}` : ago(x.date);
    };
    // ---- the pieces of the page ----
    briefArt = [];
    const hue = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
    // Artwork: the cover or video thumbnail once known, over a colored tile with the title's first letter.
    const art = (x, cls = '') => {
      const src = Briefing.artNow(x);
      const n = briefArt.push(x) - 1;
      return `<span class="b-art ${cls}" style="--h:${hue(x.title)}" data-art="${n}"><i aria-hidden="true">${esc((x.title.match(/[\p{L}\p{N}]/u) || ['♪'])[0].toUpperCase())}</i>${src ? `<img src="${esc(src)}" alt="" loading="lazy">` : ''}</span>`;
    };
    // Everything a song needs to play and save, kept by index for the click handler.
    const songOf = (x) => {
      if (x.type === 'news' || !x.artist || !x.title) return null;
      const yt = Briefing.ytIdOf(x); // a YouTube remix plays that exact video
      const t = { artist: x.artist, title: x.title, why: x.why, ...(yt ? { ytId: yt, source: `https://www.youtube.com/watch?v=${yt}` } : {}) };
      return { t, i: briefSongs.push(t) - 1, saved: !!Store.findByFingerprint(x), fol: Briefing.followed(x) };
    };
    const play = (s) => `<button class="play" data-key="${esc(Player.keyOf(s.t))}" aria-label="Play preview"></button>`;
    const saveBtn = (s) => `<button class="tsave ${s.saved ? 'saved' : ''}" data-brief-save title="${s.saved ? 'In your library' : 'Save to library'}" aria-label="${s.saved ? 'In your library' : 'Save to library'}">${s.saved ? '♥' : '♡'}</button>`;
    const meta = (x, key, s) => `<div class="b-meta">
        <span class="badge">${BRIEF_TYPE[x.type] || x.type}</span>${when(x, key) ? `<span>${when(x, key)}</span>` : ''}
        <span class="spacer"></span>
        ${x.source ? `<a href="${esc(x.source)}" target="_blank" rel="noopener" title="Where this came from">src</a>` : ''}${s ? saveBtn(s) : ''}
      </div>`;
    const who = (x, s) => (x.artist ? `<span class="b-artist">${artistLinks(x.artist)}${s?.fol ? ' <span class="badge follow">following</span>' : ''}</span>` : '');
    // A cover card: big artwork with play on it, then title, artist, why.
    const card = (x, key, wide) => {
      const s = songOf(x);
      return `<article class="b-item b-card ${s?.fol ? 'followed' : ''}" ${s ? `data-bi="${s.i}"` : ''}>
        <div class="b-cover">${art(x, wide ? 'wide' : '')}${s ? play(s) : ''}</div>
        <b class="b-title" title="${esc(x.title)}">${esc(x.title)}</b>${who(x, s)}
        ${x.why ? `<p class="b-why" title="${esc(x.why)}">${esc(x.why)}</p>` : ''}
        ${meta(x, key, s)}
      </article>`;
    };
    // A chart row: rank, small artwork you can play from, title and artist, why on one line.
    const row = (x, key, n) => {
      const s = songOf(x);
      return `<div class="b-item b-row ${s?.fol ? 'followed' : ''}" ${s ? `data-bi="${s.i}"` : ''}>
        <span class="b-rank">${n}</span>
        <div class="b-cover small">${art(x)}${s ? play(s) : ''}</div>
        <div class="b-text"><b class="b-title" title="${esc(x.title)}">${esc(x.title)}</b>${who(x, s)}${x.why ? `<span class="b-why" title="${esc(x.why)}">${esc(x.why)}</span>` : ''}</div>
        <div class="b-side">${x.source ? `<a href="${esc(x.source)}" target="_blank" rel="noopener" title="Where this came from">src</a>` : ''}${s ? saveBtn(s) : ''}</div>
      </div>`;
    };
    const site = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
    const news = (x) => `<a class="b-news" ${x.source ? `href="${esc(x.source)}" target="_blank" rel="noopener"` : ''}>
        <span class="b-kicker">${esc([site(x.source), when(x, 'news')].filter(Boolean).join(' · '))}</span>
        <b>${esc(x.title)}${x.source ? ' <span aria-hidden="true">↗</span>' : ''}</b>
        ${x.why ? `<p>${esc(x.why)}</p>` : ''}
      </a>`;
    const head2 = (sec, n) => `<header class="b-head"><h2>${sec.title}</h2>${sec.note ? `<span>${sec.note}</span>` : ''}${n ? `<span class="b-count">${n}</span>` : ''}</header>`;
    const secOf = (key) => Briefing.SECTIONS.find((x) => x.key === key);
    const items = (key) => shown.data[key] || [];
    const block = (key) => {
      const sec = secOf(key), list = items(key);
      if (!sec || !list.length) return '';
      if (key === 'news') return `<section class="b-sec news">${head2(sec)}<div class="b-news-grid">${list.map(news).join('')}</div></section>`;
      if (key === 'trending' || key === 'trending_pop') return `<section class="b-sec chart ${key}">${head2(sec, list.length)}<div class="b-chart">${list.map((x, n) => row(x, key, n + 1)).join('')}</div></section>`;
      const wide = list.some((x) => Briefing.ytIdOf(x)); // video thumbnails: every card in the row the same shape
      return `<section class="b-sec ${key}">${head2(sec)}<div class="b-grid ${wide ? 'videos' : 'covers'}">${list.map((x) => card(x, key, wide)).join('')}</div></section>`;
    };
    // The front page: a few covers from across the briefing beside the headline.
    const mosaic = ['new_drops', 'trending', 'trending_pop', 'asian', 'remixes', 'edits']
      .flatMap((k) => items(k).slice(0, 2)).filter((x) => x.artist).slice(0, 6);
    // Announced releases live on Following (Coming soon), filtered to artists you follow, not here.
    const known = new Set(['new_drops', 'trending', 'trending_pop', 'remixes', 'edits', 'asian', 'upcoming', 'news']);
    const charts = [block('trending'), block('trending_pop')].filter(Boolean);
    const body = [
      block('new_drops'),
      charts.length ? `<div class="b-pair ${charts.length === 1 ? 'one' : ''}">${charts.join('')}</div>` : '',
      block('remixes'), block('edits'), block('asian'),
      ...Briefing.SECTIONS.filter((x) => !known.has(x.key)).map((x) => block(x.key)),
      block('news'),
    ].join('');
    box.innerHTML = `${head}${old}
      <div class="b-hero">
        <div class="b-hero-text">
          <span class="b-kicker">${esc(new Date(`${shown.day}T12:00:00`).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }))}</span>
          <p class="b-headline">${esc(shown.data.headline)}</p>
          <p class="b-summary">${esc(shown.data.summary)}</p>
        </div>
        ${mosaic.length >= 4 ? `<div class="b-mosaic n${mosaic.length}" aria-hidden="true">${mosaic.map((x) => art(x)).join('')}</div>` : ''}
      </div>
      ${body || '<p class="empty">A quiet day: nothing new to report.</p>'}`;
    syncPlayButtons();
    fillBriefArt();
  }
  // Covers not looked up yet arrive one by one, without redrawing the page.
  function fillBriefArt() {
    const mine = briefArt;
    $$('#feed-brief .b-art[data-art]').forEach((el) => {
      if (el.querySelector('img')) return;
      const x = mine[Number(el.dataset.art)];
      if (!x) return;
      Briefing.artFor(x).then((src) => {
        if (!src || mine !== briefArt || !el.isConnected) return;
        const img = new Image();
        img.alt = '';
        img.src = src;
        el.append(img);
      });
    });
  }

  $('#feed-brief').addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { e.preventDefault(); showView(go.dataset.go); return; }
    const row = e.target.closest('[data-bi]');
    if (!row) return;
    const t = briefSongs[Number(row.dataset.bi)];
    if (e.target.closest('.play')) { Player.toggle(t).catch((err) => toast(err.message)); return; }
    if (e.target.closest('[data-brief-save]')) { toggleLibrary(t); renderBriefing(); }
  });
  $('#feed-brief').addEventListener('change', (e) => {
    if (e.target.id === 'brief-day') { briefDay = e.target.value; renderBriefing(); }
  });

  // ---------- feed: Radar, new artists worked out from your library (js/radar.js) ----------
  const radar = { tag: '', reach: localStorage.getItem('crate.radarReach') || 'rising', busy: false, status: '' };
  const radarWhy = (p) => {
    const why = [];
    if (p.because.length) why.push(`Points back to <b>${p.because.map(esc).join(', ')}</b>${p.more ? ` and ${p.more} more of yours` : ''}`);
    if (p.beside) why.push(`${esc(p.beside.dj || 'A DJ')} played them next to <b>${esc(p.beside.title)}</b>${p.sets > 1 ? `, and they're in ${p.sets} recent sets` : ''}`);
    if (p.label) why.push(`On ${esc(p.label)}, a label you collect`);
    return why.join('. ');
  };
  function renderRadar() {
    const box = $('#feed-radar');
    const r = Radar.cached;
    const tags = Store.groups().flatMap((g) => g.tags).filter((t) => Store.state.tracks.some((x) => (x.tags || []).includes(t)));
    if (!tags.includes(radar.tag)) radar.tag = '';
    const picks = (r?.picks || []).filter((p) => !Store.state.radar?.skips?.[p.key]);
    box.innerHTML = `
      <div class="view-head">
        <div>
          <h1>Radar</h1>
          <p class="muted">Artists you don't have yet, worked out from what you save, rate, tag and follow, and from what DJs play beside it. It's calculated on this device, so running it is free.</p>
        </div>
        <div class="crate-pick">
          <label class="field">Based on<select id="radar-tag"><option value="">My whole library</option>${tags.map((t) => `<option ${t === radar.tag ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
          <label class="field">Artist size<select id="radar-reach">${Object.entries(Radar.REACH).map(([k, x]) => `<option value="${k}" ${k === radar.reach ? 'selected' : ''}>${x.label}</option>`).join('')}</select></label>
          <button class="btn primary" id="radar-run" ${radar.busy ? 'disabled' : ''}>${radar.busy ? 'Working…' : 'Find new artists'}</button>
        </div>
      </div>
      <p id="radar-status" class="muted small" aria-live="polite">${esc(radar.status)}</p>
      ${r ? `<p class="muted small">From ${new Date(r.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}${r.tag ? `, based on “${esc(r.tag)}”` : ''}: ${r.stats.artists} of your artists and ${r.stats.sets} DJ sets that play them.</p>` : ''}
      ${picks.length ? `<div class="tlist">${picks.map((p) => {
        const t = p.track;
        const saved = !!Store.findByFingerprint(t);
        const fol = Store.isFollowing(p.id);
        const facts = [`${fmtFans(p.fans)} fans`, p.latest ? `last release ${ago(p.latest)}` : '', t.bpm ? `~${Math.round(t.bpm)} BPM` : '', t.key ? `~${esc(t.key)}` : ''].filter(Boolean).join(' · ');
        return `
        <div class="trow radar-row" data-radar="${esc(p.key)}">
          <button class="play" data-key="${esc(Player.keyOf(t))}" aria-label="Play preview"></button>
          ${p.art ? `<img class="tart" src="${esc(p.art)}" alt="" loading="lazy">` : '<span class="tart"></span>'}
          <div class="tmeta">
            <b>${artistLink(p.name)}</b>
            <span>${{ played: 'DJs play', new: 'New', top: 'Start with' }[t.pick] || ''} “${esc(t.title)}” · ${facts}</span>
            <em class="ask-why">${radarWhy(p)}.</em>
            ${p.mixes.length ? `<em class="ask-why radar-mix">Should mix with your ${p.mixes.map((m) => `“${esc(m.title)}” (${esc(m.key)}, ${Math.round(m.bpm)})`).join(' or ')}</em>` : ''}
          </div>
          <span class="tact">
            <button class="btn small ${fol ? 'ghost' : ''}" data-radar-follow>${fol ? 'Following' : '+ Follow'}</button>
            <button class="btn small ghost" data-radar-skip title="Never suggest them again, and lean less on what led here">Not for me</button>
            <button class="tsave ${saved ? 'saved' : ''}" data-radar-save title="${saved ? 'In your library' : 'Save to library'}">${saved ? '♥' : '♡'}</button>
          </span>
        </div>`;
      }).join('')}</div>` : `<p class="empty">${r ? 'Nothing left here. Press <b>Find new artists</b> for more, or try a larger artist size.' : 'Press <b>Find new artists</b> to start. It takes about a minute.'}</p>`}
      ${r?.close?.length ? `<div class="panel radar-sets"><h2>Sets closest to your library</h2>${r.close.map((s) => `
        <div class="soon-row"><span class="soon-date">${esc(s.date)}</span>
          <div class="soon-meta"><b>${esc(s.dj || s.title)}</b><span>${s.event ? `${esc(s.event)} · ` : ''}plays ${s.hits} of your artists: ${s.names.map(esc).join(', ')}${s.hits > s.names.length ? '…' : ''}</span></div>
          <button class="btn small" data-radar-set="${esc(s.title)}">Open</button></div>`).join('')}</div>` : ''}`;
    syncPlayButtons();
  }
  async function runRadar() {
    if (radar.busy) return;
    radar.busy = true;
    radar.status = 'Starting…';
    renderRadar();
    try {
      const r = await Radar.run({ tag: radar.tag, reach: radar.reach }, (m) => { radar.status = m; const el = $('#radar-status'); if (el) el.textContent = m; });
      radar.status = r.picks.length ? '' : 'No one new turned up. Try a larger artist size.';
    } catch (e) { radar.status = e.message; }
    radar.busy = false;
    renderRadar();
  }
  $('#feed-radar').addEventListener('change', (e) => {
    if (e.target.id === 'radar-tag') radar.tag = e.target.value;
    if (e.target.id === 'radar-reach') { radar.reach = e.target.value; localStorage.setItem('crate.radarReach', radar.reach); }
  });
  $('#feed-radar').addEventListener('click', (e) => {
    if (e.target.closest('#radar-run')) { runRadar(); return; }
    const set = e.target.closest('[data-radar-set]');
    if (set) { showView('mixes'); openMix(set.dataset.radarSet); return; }
    const row = e.target.closest('[data-radar]');
    const p = row && (Radar.cached?.picks || []).find((x) => x.key === row.dataset.radar);
    if (!p) return;
    if (e.target.closest('.play')) { Player.toggle(p.track).catch((err) => toast(err.message)); return; }
    if (e.target.closest('[data-radar-save]')) toggleLibrary(p.track);
    else if (e.target.closest('[data-radar-skip]')) { Store.radarSkip(p); toast(`Won't suggest ${p.name} again`); }
    else if (e.target.closest('[data-radar-follow]')) {
      if (Store.isFollowing(p.id)) { Store.unfollow(p.id); toast(`Unfollowed ${p.name}`); }
      else { Store.follow({ id: p.id, name: p.name, art: p.art }); toast(`Following ${p.name}. New releases will show up in Feed.`); feedDirty = true; }
    } else return;
    renderRadar();
  });

  $('#feed-refresh').addEventListener('click', refreshFeed);
  $('#feed-list').addEventListener('click', async (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { e.preventDefault(); showView(go.dataset.go); return; }
    if (trackRowClick(e, feedItems)) return;
    const card = e.target.closest('[data-drop]');
    if (!card) return;
    const x = (Feed.cached?.items || []).find((i) => i.id === card.dataset.drop);
    if (!x) return;
    if (e.target.closest('[data-feed-open]')) {
      if (feedOpen.has(x.albumId)) { feedOpen.delete(x.albumId); renderFeed(); return; }
      e.target.textContent = 'Loading…';
      try {
        const tracks = (await Feed.albumTracks(x.albumId)).map((r) => ({ ...Catalog.dzTrack({ ...r, album: { title: x.title, cover_medium: x.art } }) }));
        await Meta.credits(tracks);
        feedOpen.set(x.albumId, tracks);
      } catch (err) { toast(err.message); }
      renderFeed();
    }
  });

  // ---------- DJ sets: browse sets and tracklists (MixesDB), hear transitions, save favorites ----------
  const mix = { mode: 'saved', q: '', cats: [], cat: '', items: [], mentions: [], shown: 40, onlyLists: true, latestAll: false, editDjs: false, recBusy: false, open: null, loading: false, req: 0, openReq: 0, fest: null, ytCache: new Map() };
  const FESTIVALS = ['EDC Las Vegas', 'Ultra', 'Tomorrowland', 'Coachella', 'Creamfields', 'Electric Zoo', 'CRSSD', 'Beyond Wonderland', 'Awakenings', 'Boiler Room'];
  const hms = (s) => {
    if (s == null) return '';
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
  };
  const prettyDate = (d) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return d.replace(/-XX/g, '');
    return new Date(`${d}T12:00:00`).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
  };
  const mixStatus = (m) => { $('#mix-status').textContent = m; };

  function renderMixQuick() {
    const saved = Store.savedMixes().length;
    const rated = ratedSets().length;
    $('#mix-quick').innerHTML = `
      <button class="chip ${mix.mode === 'saved' ? 'active' : ''}" data-mix-mode="saved">★ Saved (${saved})</button>
      <button class="chip ${mix.mode === 'rated' ? 'active' : ''}" data-mix-mode="rated">Rated (${rated})</button>
      <button class="chip ${mix.mode === 'foryou' ? 'active' : ''}" data-mix-mode="foryou" title="Sets picked from the ones you rated">✨ For you</button>
      <button class="chip ${mix.mode === 'latest' ? 'active' : ''}" data-mix-mode="latest">🆕 Latest</button>
      <button class="chip" data-mix-paste title="Add a set from a tracklist you copied, e.g. from 1001tracklists">＋ Paste a tracklist</button>
      <label class="check" title="Hide sets that don't have a tracklist yet"><input type="checkbox" id="mix-only" ${mix.onlyLists ? 'checked' : ''}> Only with tracklists</label>`;
    const on = (name) => (mix.mode === 'search' || mix.mode === 'festival') && mix.q.toLowerCase() === name.toLowerCase();
    $('#mix-fests').innerHTML = `<span class="muted small">Festivals:</span>` + FESTIVALS.map((f) => `<button class="chip ${on(f) ? 'active' : ''}" data-mix-q="${esc(f)}">${esc(f)}</button>`).join('');
    renderMixDjs(on);
    const cats = $('#mix-cats');
    cats.hidden = !((mix.mode === 'search' || mix.mode === 'festival') && mix.cats.length > 1);
    cats.innerHTML = `<span class="muted small">Matches:</span>` + mix.cats.map((c) =>
      `<button class="chip ${c === mix.cat ? 'active' : ''}" data-mix-cat="${esc(c)}">${esc(c)}</button>`).join('');
  }

  // Followed artists who DJ. Those not looked up yet are checked on MixesDB in the background.
  function renderMixDjs(on) {
    const follows = Store.state.follows || [];
    const box = $('#mix-djs');
    box.hidden = !follows.length;
    if (!follows.length) return;
    const pending = SetRecs.needsCheck(follows);
    if (mix.editDjs) {
      box.innerHTML = `<span class="muted small">Tap to show or hide artists you follow:</span>${follows.map((a) => {
        const yes = SetRecs.isDj(a);
        return `<button class="chip ${yes ? 'active' : ''}" data-dj-mark="${esc(String(a.id))}" aria-pressed="${yes}">${yes ? '✓ ' : ''}${esc(a.name)}</button>`;
      }).join('')}<button class="btn small" data-dj-edit>Done</button>`;
    } else {
      const djs = follows.filter(SetRecs.isDj);
      const note = pending ? (mix.djFailed ? 'Some couldn’t be checked; trying again later.' : 'Checking who DJs…') : djs.length ? '' : 'none found.';
      box.innerHTML = `<span class="muted small">DJs you follow:</span>${djs.map((a) => `<button class="chip ${on(a.name) ? 'active' : ''}" data-mix-q="${esc(a.name)}">${esc(a.name)}</button>`).join('')}${note ? `<span class="muted small">${note}</span>` : ''}<button class="btn ghost small" data-dj-edit title="Choose which followed artists show here">✎ Edit</button>`;
    }
    if (pending && !mix.djChecking) {
      mix.djChecking = true;
      SetRecs.check(follows).then((learned) => {
        mix.djChecking = false;
        const left = SetRecs.needsCheck(Store.state.follows || []);
        const changed = learned || mix.djFailed !== left;
        mix.djFailed = left;
        if (changed) renderMixQuick();
      });
    }
  }

  // ---- star ratings ----
  const starsHtml = (url) => `<span class="stars" title="Rate this set">${[1, 2, 3, 4, 5].map((i) => `<button type="button" data-rate="${i}" class="${i <= Store.mixStars(url) ? 'on' : ''}" aria-label="${i} star${i > 1 ? 's' : ''}">★</button>`).join('')}</span>`;
  // Tap the same star again to clear the rating.
  function rateSet(s, n) {
    const stars = Store.mixStars(s.url) === n ? 0 : n;
    Store.rateMix(s.url, {
      title: s.title, date: s.date || '', dj: s.dj || '', event: s.event || '', source: s.source || 'mixesdb', genres: s.genres || [],
      ...(s.tracks?.length ? { artists: [...SetRecs.artistsOf(s.tracks).values()].slice(0, 60) } : {}),
    }, stars);
  }
  // Rated sets, with the saved copy's details where there is one. A pasted set you've since removed can't be opened.
  function ratedSets() {
    const saved = new Map(Store.savedMixes().map((m) => [m.url, m]));
    return Store.ratedMixes().map((r) => ({ ...r, ...saved.get(r.url) })).filter((r) => saved.has(r.url) || r.source === 'mixesdb' || r.source === 'youtube');
  }
  const mixByUrl = (url) => [...Store.savedMixes(), ...mix.items, ...mix.mentions, ...(SetRecs.cached()?.picks || []), ...ratedSets()].find((x) => x.url === url);

  function renderForYou() {
    const list = $('#mix-list');
    const rated = Store.ratedMixes();
    if (!rated.some((r) => r.stars >= 3)) {
      mixStatus('');
      list.innerHTML = '<p class="empty">Give a few sets 3 stars or more and this page fills with sets like them. Tap the stars on any set in a list, or at the top of its page.</p>';
      return;
    }
    const c = SetRecs.cached();
    if (mix.recBusy) return;
    mixStatus(`Picked from the ${rated.length} set${rated.length === 1 ? '' : 's'} you rated: the same DJs and events, and tracklists that share artists with your favorites. Low ratings push similar sets down.`);
    const again = `<p><button class="btn small" data-rec-refresh>${SetRecs.stale(rated) ? 'Update with your new ratings' : 'Look again'}</button></p>`;
    list.innerHTML = again + (c?.picks.length ? c.picks.map(mixCard).join('') : '<p class="empty">Nothing close enough found yet. Rate a few more sets and look again.</p>');
  }
  async function loadForYou() {
    if (mix.recBusy) return;
    mix.recBusy = true;
    const show = (m) => { if (mix.mode === 'foryou') mixStatus(m); };
    let error = '';
    if (mix.mode === 'foryou') $('#mix-list').innerHTML = '<p class="empty">Finding sets for you…</p>';
    try { await SetRecs.recommend(Store.ratedMixes(), Store.savedMixes(), show); } catch (err) { error = err.message; }
    mix.recBusy = false;
    if (mix.mode !== 'foryou') return;
    renderMixList();
    if (error) mixStatus(error);
  }
  function forYou() {
    Object.assign(mix, { mode: 'foryou', q: '', cats: [], cat: '', items: [], mentions: [], fest: null, loading: false });
    mix.req++;
    renderMixList();
    const rated = Store.ratedMixes();
    if (mix.recBusy) $('#mix-list').innerHTML = '<p class="empty">Finding sets for you…</p>';
    else if (rated.some((r) => r.stars >= 3) && SetRecs.stale(rated)) loadForYou();
  }

  function mixCard(x) {
    const saved = Store.isMixSaved(x.url);
    const noList = x.size != null && x.size < Mixes.MIN_SIZE && !x.tracks;
    const n = x.tracks ? x.tracks.filter((t) => !t.layered && !t.unknown).length : x.count;
    const count = n ? `${n} tracks` : '';
    const yt = x.source === 'youtube' && !saved ? x.url.match(/v=([\w-]{11})/)?.[1] : '';
    return `
      <article class="drop mix-card" data-mix-url="${esc(x.url)}" ${yt ? `data-yt-id="${esc(yt)}" data-yt-act="${esc(x.dj)}"` : `data-mix-title="${esc(x.title)}"`}>
        <div class="mix-date">${esc(prettyDate(x.date))}</div>
        <div class="drop-meta">
          <b>${esc(x.dj || x.title)}</b>
          <span class="muted">${esc(x.event)}${count ? ` · ${count}` : ''}</span>
          ${x.why ? `<em class="mix-why">${esc(x.why)}</em>` : ''}
        </div>
        <div class="drop-act">
          ${noList ? '<span class="badge">no tracklist yet</span>' : ''}
          ${saved ? '<span class="badge">Saved</span>' : ''}
          ${starsHtml(x.url)}
          <span class="muted">›</span>
        </div>
      </article>`;
  }

  function renderMixList() {
    $('#mix-detail').hidden = true;
    const list = $('#mix-list');
    list.hidden = false;
    renderMixQuick();
    if (mix.mode === 'saved') {
      const saved = Store.savedMixes();
      mixStatus(saved.length ? `${saved.length} saved set${saved.length === 1 ? '' : 's'}. They open without a connection and sync to your other devices.` : '');
      list.innerHTML = saved.length ? saved.map(mixCard).join('')
        : `<p class="empty">No saved sets yet. Search for a DJ, festival or radio show above, open a set and press <b>☆ Save</b>.<br>Try <a href="#" data-mix-q="Tomorrowland">Tomorrowland</a>, <a href="#" data-mix-q="Boiler Room">Boiler Room</a> or <a href="#" data-mix-mode="latest">the latest sets</a>.</p>`;
      return;
    }
    if (mix.mode === 'rated') {
      const rated = ratedSets();
      mixStatus(rated.length ? 'Your rated sets, best first. Tap the same star again to clear a rating.' : '');
      list.innerHTML = rated.length ? rated.map(mixCard).join('') : '<p class="empty">No rated sets yet. Tap the stars on any set in a list, or at the top of its page.</p>';
      return;
    }
    if (mix.mode === 'foryou') { renderForYou(); return; }
    const keep = (x) => !mix.onlyLists || x.size >= Mixes.MIN_SIZE;
    const items = mix.items.filter(keep);
    const hidden = mix.items.length - items.length;
    const more = items.length > mix.shown ? `<button class="btn" data-mix-more>Show more (${items.length - mix.shown} left)</button>` : '';
    const mentions = mix.mentions.filter(keep).filter((x) => !mix.items.some((i) => i.url === x.url));
    const ext = mix.q ? `<p class="muted small">Not here? <a href="${esc(Mixes.tracklistsSearch(mix.q))}" target="_blank" rel="noopener">Search “${esc(mix.q)}” on 1001tracklists ↗</a></p>` : '';
    if (mix.loading) return;
    if (mix.mode === 'festival' && mix.fest) { renderFestival(); return; }
    const whose = mix.mode === 'latest' && latestPeople().length ? `<div class="filters">
      <button class="chip ${mix.latestAll ? '' : 'active'}" data-latest-all="">DJs you like</button>
      <button class="chip ${mix.latestAll ? 'active' : ''}" data-latest-all="1">Everyone</button></div>` : '';
    list.innerHTML = whose + (items.length ? items.slice(0, mix.shown).map(mixCard).join('') + more
      : `<p class="empty">${mix.items.length ? 'None of these sets has a tracklist yet. Untick “Only with tracklists” to see them anyway.' : 'No sets found.'}</p>`)
      + (mentions.length ? `<h2 class="section-gap">Sets that mention “${esc(mix.q)}” in their tracklist</h2>${mentions.slice(0, 20).map(mixCard).join('')}` : '')
      + ext;
    if (mix.mode === 'latest') mixStatus(`${whose && !mix.latestAll ? 'The past year’s sets by DJs you follow or rated 4 stars and up' : 'The newest sets on MixesDB'}${hidden ? `; ${hidden} without a tracklist yet hidden` : ''}.`);
    else mixStatus(mix.cat ? `${items.length} set${items.length === 1 ? '' : 's'} filed under “${mix.cat}”${hidden ? ` (${hidden} more without a tracklist yet)` : ''}, newest first.` : '');
  }

  async function mixLoad(label, fn) {
    const id = ++mix.req;
    mix.loading = true;
    mixStatus(label);
    $('#mix-list').innerHTML = '<p class="empty">Loading…</p>';
    $('#mix-detail').hidden = true;
    $('#mix-list').hidden = false;
    try {
      await fn();
      if (id !== mix.req) return;
      mix.loading = false;
      renderMixList();
    } catch (err) {
      if (id !== mix.req) return;
      mix.loading = false;
      $('#mix-list').innerHTML = '';
      mixStatus(err.message);
    }
  }

  function searchMixes(q) {
    q = q.trim();
    if (!q) return;
    $('#mix-q').value = q;
    Object.assign(mix, { mode: 'search', q, cats: [], cat: '', items: [], mentions: [], shown: 40, fest: null });
    renderMixQuick();
    mixLoad(`Searching for “${q}”…`, async () => {
      // "EDC Las Vegas 2024": the category (Electric Daisy Carnival), then a place and year to narrow it.
      const [res, mentions] = await Promise.all([Mixes.resolve(q), Mixes.fullText(q).catch(() => [])]);
      mix.cats = res.cats;
      mix.mentions = mentions;
      mix.cat = res.cat;
      mix.items = mix.cat ? await Mixes.category(mix.cat) : [];
      setFestival(res.head, res.rest);
    });
  }

  function pickMixCategory(cat) {
    Object.assign(mix, { mode: 'search', cat, items: [], shown: 40, fest: null });
    renderMixQuick();
    mixLoad(`Loading “${cat}”…`, async () => { mix.items = await Mixes.category(cat); setFestival(cat, ''); });
  }

  // A festival (or club night, or series): editions by year and city, each with its lineup.
  function setFestival(head, rest) {
    const ev = mix.cat ? Mixes.asEvent(mix.items, mix.cat) : null;
    if (!ev) { mix.fest = null; if (mix.mode === 'festival') mix.mode = 'search'; return; }
    mix.mode = 'festival';
    const year = rest.match(/\b(19|20)\d{2}\b/)?.[0] || '';
    const place = rest.replace(/\b(19|20)\d{2}\b/, '').trim().toLowerCase();
    const inPlace = (e) => !place || e.city.toLowerCase().includes(place);
    const first = ev.editions.find((e) => inPlace(e) && (!year || e.year === year)) || ev.editions.find(inPlace) || ev.editions[0];
    mix.fest = { ...ev, head, place, edition: first.key };
  }

  const ytKeyOf = (f, ed) => `${f.head}|${ed.city}|${ed.year}`;
  async function loadFestYouTube(f, ed) {
    const k = ytKeyOf(f, ed);
    if (mix.ytCache.has(k) || !Player.settings.ytKey) return;
    mix.ytCache.set(k, { loading: true });
    try {
      const phrase = `${f.head} ${ed.city.split(',')[0]}`.replace(/\s+/g, ' ').trim();
      mix.ytCache.set(k, { acts: await Mixes.ytEdition(phrase, ed.year, Player.settings.ytKey) });
    } catch (err) {
      mix.ytCache.set(k, { error: err.message });
    }
    if (mix.mode === 'festival' && mix.fest === f && f.edition === ed.key && $('#mix-detail').hidden && !mix.loading) renderMixList();
  }

  function renderFestival() {
    const f = mix.fest;
    const list = $('#mix-list');
    const ed = f.edition === 'all' ? null : f.editions.find((e) => e.key === f.edition);
    const keep = (x) => !mix.onlyLists || x.size >= Mixes.MIN_SIZE;
    // "EDC Las Vegas": only the Las Vegas editions, unless you ask for the other cities.
    const inPlace = (city) => !f.place || city.toLowerCase().includes(f.place);
    const editions = f.editions.filter((e) => inPlace(e.city));
    const otherCities = f.editions.length - editions.length;
    const all = ed ? ed.sets : f.sets.filter((x) => inPlace(x.place.city));
    const sets = all.filter(keep);
    const hiddenCount = all.length - sets.length;
    const edLabel = (e) => `${e.year}${e.city ? ` · ${e.city}` : ''}`;
    const dayOf = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(x.date)
      ? new Date(`${x.date}T12:00:00`).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }) : 'Day not listed');
    // One edition reads like a timetable, by day; all years list the newest first.
    const groups = new Map();
    const sorted = [...sets].sort((a, b) => (ed ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)) || a.dj.localeCompare(b.dj));
    for (const x of sorted) {
      const g = ed ? dayOf(x) : edLabel({ year: x.date.slice(0, 4), city: x.place.city });
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(x);
    }
    const act = (x) => `
      <div class="act" data-mix-title="${esc(x.title)}">
        <b>${esc(x.dj)}</b>
        <span class="muted act-stage">${esc(x.place.stage)}</span>
        <span class="act-badges">${x.size < Mixes.MIN_SIZE ? '<span class="badge">no tracklist yet</span>' : ''}${Store.isMixSaved(x.url) ? '<span class="mix-star">★</span>' : ''}</span>
        <span class="muted">›</span>
      </div>`;
    // YouTube: full sets the festival or fans posted, for artists MixesDB doesn't have.
    let ytHtml = '';
    if (ed) {
      if (!Player.settings.ytKey) {
        ytHtml = `<p class="muted small fest-note">Festivals post many more full sets on YouTube. Add a free YouTube API key in <a href="#sync" data-go="sync">Connect</a> to add them to this lineup, with tracklists from the video descriptions.</p>`;
      } else {
        const y = mix.ytCache.get(ytKeyOf(f, ed));
        if (!y) loadFestYouTube(f, ed);
        const known = new Set(ed.sets.map((x) => x.dj.toLowerCase()));
        if (!y || y.loading) ytHtml = '<p class="muted small fest-note">Looking for more sets on YouTube…</p>';
        else if (y.error) ytHtml = `<p class="muted small fest-note">${esc(y.error)}</p>`;
        else {
          const more = y.acts.filter((a) => !known.has(a.act.toLowerCase()));
          ytHtml = more.length ? `<h3 class="fest-day">On YouTube <span class="muted small">full sets posted from ${esc(edLabel(ed))}</span></h3>${more.map((a) => `
            <div class="act" data-yt-id="${esc(a.id)}" data-yt-act="${esc(a.act)}">
              <b>${esc(a.act)}</b>
              <span class="muted act-stage">${esc(a.stage)}</span>
              <span class="act-badges"><span class="badge yt">YouTube</span>${Store.isMixSaved(`https://www.youtube.com/watch?v=${a.id}`) ? '<span class="mix-star">★</span>' : ''}</span>
              <span class="muted">›</span>
            </div>`).join('')}` : '<p class="muted small fest-note">No other full sets from this edition found on YouTube.</p>';
        }
      }
    }
    const djs = new Set(sets.map((x) => x.dj.toLowerCase())).size;
    const q1001 = `${f.head}${ed ? ` ${ed.year}` : ''}`;
    list.innerHTML = `
      <div class="fest-head">
        <h2>${esc(f.cat)}</h2>
        <input id="fest-filter" type="search" placeholder="Find an artist in this lineup…" aria-label="Find an artist">
      </div>
      <div class="filters fest-eds">
        ${editions.map((e) => `<button class="chip ${e.key === f.edition ? 'active' : ''}" data-fest-ed="${esc(e.key)}">${esc(edLabel(e))} <span class="muted">${e.sets.length}</span></button>`).join('')}
        <button class="chip ${f.edition === 'all' ? 'active' : ''}" data-fest-ed="all">All years</button>
        ${otherCities ? `<button class="chip" data-fest-cities>Other cities (${otherCities})</button>` : ''}
      </div>
      <p class="muted small">${djs} artist${djs === 1 ? '' : 's'}${ed ? ` at ${esc(edLabel(ed))}` : ' across all years'}${hiddenCount ? ` (${hiddenCount} more without a tracklist yet)` : ''}. This lineup is built from the sets people have posted, so it isn't the full bill. <a href="${esc(Mixes.tracklistsSearch(q1001))}" target="_blank" rel="noopener">More on 1001tracklists ↗</a></p>
      <div class="fest-lineup">
        ${[...groups].map(([g, xs]) => `<h3 class="fest-day">${esc(g)}</h3>${xs.map(act).join('')}`).join('') || '<p class="empty">No sets with tracklists for this one. Untick “Only with tracklists” to see the rest.</p>'}
        ${ytHtml}
      </div>`;
    mixStatus('');
  }

  // Whose sets Latest shows: followed DJs, and the DJs of sets you rated 4 or 5.
  function latestPeople() {
    const out = new Map();
    for (const a of (Store.state.follows || []).filter(SetRecs.isDj)) out.set(Catalog.nameKey(a.name), a);
    for (const r of Store.ratedMixes().filter((x) => x.stars >= 4)) for (const name of SetRecs.names(r.dj)) if (!out.has(Catalog.nameKey(name))) out.set(Catalog.nameKey(name), { name });
    return [...out.values()].slice(0, 60);
  }
  function latestMixes() {
    Object.assign(mix, { mode: 'latest', q: '', cats: [], cat: '', items: [], mentions: [], shown: 40, fest: null });
    renderMixQuick();
    mixLoad('Loading the newest sets…', async () => {
      const id = mix.req;
      if (!mix.latestAll) await SetRecs.check(Store.state.follows || []);
      const people = mix.latestAll ? [] : latestPeople();
      const items = people.length ? await SetRecs.latestBy(people) : await Mixes.latest();
      if (id === mix.req) mix.items = items;
    });
  }

  // What we keep of a set when it's saved: enough to show it offline.
  const mixRecord = (m) => ({
    url: m.url, title: m.title, date: m.date, dj: m.dj, event: m.event, players: m.players, status: m.status,
    genres: m.genres, duration: m.duration, source: m.source || 'mixesdb',
    ...(m.tracklistUrl != null ? { tracklistUrl: m.tracklistUrl } : {}), ...(m.edited ? { edited: true } : {}),
    tracks: m.tracks.map(({ time, approx, artist, title, label, unknown, layered, part, manual }) => ({ time, approx, artist, title, label, unknown, layered, part, ...(manual ? { manual } : {}) })),
  });

  async function openMix(title) {
    const req = ++mix.openReq;
    mix.req++; // a search still loading shouldn't replace the set view
    mix.loading = false;
    const saved = Store.savedMixes().find((m) => m.title === title);
    $('#mix-list').hidden = true;
    const box = $('#mix-detail');
    box.hidden = false;
    window.scrollTo({ top: 0 });
    if (saved) { mix.open = saved; renderMixDetail(); }
    else { box.innerHTML = '<p class="empty">Loading the tracklist…</p>'; mixStatus(''); }
    if (saved?.source && saved.source !== 'mixesdb') return; // YouTube or pasted: not a MixesDB page
    if (saved?.edited) return; // you edited it: MixesDB's copy would undo your changes
    try {
      const fresh = await Mixes.page(title);
      if (req !== mix.openReq || $('#mix-detail').hidden) return; // moved on
      if (saved) {
        // Tracklists get filled in over time: keep the saved copy up to date.
        const known = (s) => s.tracks.filter((t) => !t.unknown).length;
        if (known(fresh) > known(saved) || fresh.players.length !== (saved.players || []).length) {
          // Keep start times you typed in where the refreshed tracklist still has none.
          const typed = new Map(saved.tracks.filter((t) => t.manual).map((t) => [`${t.artist}|${t.title}`, t.time]));
          for (const t of fresh.tracks) if (t.time == null && typed.has(`${t.artist}|${t.title}`)) { t.time = typed.get(`${t.artist}|${t.title}`); t.manual = true; }
          Store.updateMix(saved.url, mixRecord(fresh));
          mix.open = Store.savedMixes().find((m) => m.url === saved.url);
          renderMixDetail();
          toast('This tracklist was filled in since you saved it');
        }
      } else {
        mix.open = fresh;
        renderMixDetail();
      }
    } catch (err) {
      if (!saved && req === mix.openReq) box.innerHTML = `<p class="empty">${esc(err.message)}</p><p><button class="btn" data-mix-back>← Back</button></p>`;
    }
  }

  // A set found on YouTube: its tracklist comes from the video description.
  async function openYouTubeSet(id, act) {
    const url = `https://www.youtube.com/watch?v=${id}`;
    const req = ++mix.openReq;
    mix.req++;
    mix.loading = false;
    $('#mix-list').hidden = true;
    const box = $('#mix-detail');
    box.hidden = false;
    window.scrollTo({ top: 0 });
    const saved = Store.savedMixes().find((m) => m.url === url);
    if (saved) { mix.open = saved; renderMixDetail(); return; }
    box.innerHTML = '<p class="empty">Loading the set…</p>';
    try {
      const ed = mix.fest?.editions.find((e) => e.key === mix.fest.edition);
      const event = mix.fest ? `${mix.fest.cat}${ed?.city ? `, ${ed.city}` : ''}` : '';
      const set = await Mixes.ytSet(id, Player.settings.ytKey, { act, event });
      if (req !== mix.openReq) return;
      mix.open = set;
      renderMixDetail();
    } catch (err) {
      if (req === mix.openReq) box.innerHTML = `<p class="empty">${esc(err.message)}</p><p><button class="btn" data-mix-back>← Back</button></p>`;
    }
  }

  // ---------- the watch page: a set's recording with a timeline to follow along ----------
  // How BPM and key move between two songs, for songs in your library.
  function transitionInfo(a, b) {
    const la = Store.findByFingerprint(a), lb = Store.findByFingerprint(b);
    const bits = [];
    if (la?.bpm && lb?.bpm) {
      const d = Math.round((lb.bpm - la.bpm) * 10) / 10;
      bits.push(`${Math.round(la.bpm)} → ${Math.round(lb.bpm)} BPM${d ? ` (${d > 0 ? '+' : ''}${d})` : ''}`);
    }
    if (la?.key && lb?.key) bits.push(`${la.key} → ${lb.key} ${Camelot.describe(la.key, lb.key).label}`);
    return bits.join(' · ');
  }

  // Save a song from a set to the library, or take it out again.
  function toggleLibrary(t) {
    const tr = { artist: t.artist, title: t.title, label: t.label };
    const existing = Store.findByFingerprint(tr);
    if (existing && !Store.exactSame(tr, existing)) { toast(`Already in your library as ${whereIs(existing)}`); return true; }
    if (existing) { Store.removeTrack(existing.id); toast(`Removed “${t.title}”`); return false; }
    saveToLibrary(tr);
    return true;
  }

  function showWatch(s, push = true) {
    $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.view === 'mixes'));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-watch'));
    Watch.open(s);
    const h = `#watch/${encodeURIComponent(s.url)}`;
    if (push && location.hash !== h) history.pushState(null, '', h);
    window.scrollTo({ top: 0 });
  }
  function leaveWatch() {
    Watch.close();
    mix.open = null;
    showView('mixes');
    if (mixStarted) renderMixList(); else showMixes();
  }
  // #watch/<link>: a saved set opens straight away; a MixesDB set is fetched again.
  async function openWatchFromHash() {
    const url = decodeURIComponent(location.hash.slice('#watch/'.length));
    const saved = Store.savedMixes().find((m) => m.url === url);
    if (saved) { showWatch(saved, false); return; }
    const m = url.match(/mixesdb\.com\/w\/(.+)$/);
    if (m) {
      try { showWatch(await Mixes.page(decodeURIComponent(m[1]).replace(/_/g, ' ')), false); return; } catch (err) { toast(err.message); }
    }
    leaveWatch();
  }
  const TABS = ['discover', 'ask', 'feed', 'library', 'builder', 'sync'];
  window.addEventListener('popstate', () => {
    if (location.hash.startsWith('#watch/')) { openWatchFromHash(); return; }
    if (!$('#view-watch').classList.contains('active')) return;
    const v = location.hash.slice(1);
    if (TABS.includes(v)) { Watch.close(); showView(v); } else leaveWatch();
  });

  Ask.init({ esc, artistLinks, toast, toggleLibrary, syncPlayButtons, go: showView });

  Watch.init({
    esc, artistLinks, toast, hms, prettyDate, toggleLibrary, transitionInfo, back: leaveWatch,
    isSetSaved: (s) => Store.isMixSaved(s.url), starsHtml, rateSet,
    saveSet: (s) => {
      if (Store.isMixSaved(s.url)) { Store.removeMix(s.url); toast('Removed from saved sets'); }
      else { Store.saveMix(mixRecord(s)); toast('Saved. It syncs to your other devices.'); }
    },
    updateTracks: (s) => { if (Store.isMixSaved(s.url)) Store.updateMix(s.url, { tracks: mixRecord(s).tracks }); },
    // Changes from the edit dialog. Editing a set you hadn't saved saves it, so the changes stay.
    saveEdits: (s) => {
      const rec = mixRecord(s);
      if (Store.isMixSaved(s.url)) Store.updateMix(s.url, rec); else Store.saveMix(rec);
      return Store.savedMixes().find((m) => m.url === s.url);
    },
    addRecording: (s, players) => {
      if (Store.isMixSaved(s.url)) Store.updateMix(s.url, { players });
      return { ...s, players };
    },
  });

  // Opening a set goes to its watch page. A refresh of the same set (its tracklist filled in) doesn't restart the video.
  function renderMixDetail() {
    const m = mix.open;
    if (!m) return;
    if (Watch.set && Watch.set.url === m.url && $('#view-watch').classList.contains('active')) return;
    $('#mix-detail').hidden = true;
    $('#mix-list').hidden = false;
    showWatch(m);
  }

  $('#mix-form').addEventListener('submit', (e) => { e.preventDefault(); searchMixes($('#mix-q').value); });
  // ---- paste a tracklist (from 1001tracklists or anywhere) ----
  const pasteDlg = $('#paste-dialog');
  const pasteEdited = new Set(); // fields you typed in yourself, which the parser leaves alone
  let pasted = null;
  function updatePaste() {
    pasted = Mixes.parsePasted($('#paste-text').value, $('#paste-url').value.trim());
    for (const [f, v] of [['dj', pasted.dj], ['event', pasted.event], ['date', pasted.date]]) {
      if (!pasteEdited.has(f) && v) $(`#paste-${f}`).value = v;
    }
    const n = pasted.tracks.filter((t) => !t.layered).length;
    const timed = pasted.tracks.filter((t) => t.time != null).length;
    const sample = pasted.tracks.slice(0, 4).map((t) => `<li>${t.time != null ? `${hms(t.time)} ` : ''}${t.unknown ? 'ID' : `${esc(t.artist)} – ${esc(t.title)}`}${t.label ? ` <span class="muted">[${esc(t.label)}]</span>` : ''}</li>`).join('');
    $('#paste-preview').innerHTML = $('#paste-text').value.trim()
      ? (n ? `Found <b>${n}</b> track${n === 1 ? '' : 's'}${timed ? `, ${timed} with times` : ', no times'}.<ol class="paste-preview-list">${sample}</ol>${pasted.tracks.length > 4 ? '…' : ''}` : 'No tracks found yet. Each track needs an “Artist - Title” line.')
      : '';
  }
  function openPaste() {
    $('#paste-form').reset();
    pasteEdited.clear();
    pasted = null;
    $('#paste-preview').textContent = '';
    pasteDlg.showModal();
  }
  ['paste-text', 'paste-url'].forEach((id) => $(`#${id}`).addEventListener('input', updatePaste));
  ['dj', 'event', 'date'].forEach((f) => $(`#paste-${f}`).addEventListener('input', () => pasteEdited.add(f)));
  $('#paste-form').addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'save') return;
    updatePaste();
    if (!pasted || pasted.tracks.filter((t) => !t.unknown).length < 2) {
      e.preventDefault();
      $('#paste-preview').textContent = 'Paste at least two tracks (“Artist - Title” lines) to save the set.';
      return;
    }
    const link = $('#paste-url').value.trim();
    const is1001 = /1001tracklists\.com/i.test(link);
    const url = link || `pasted:${Store.uid()}`;
    const existing = Store.savedMixes().find((m) => m.url === url);
    if (existing) { toast('You already saved this set'); openMix(existing.title); return; }
    const dj = $('#paste-dj').value.trim() || 'Unknown DJ';
    const event = $('#paste-event').value.trim();
    const date = $('#paste-date').value;
    const title = `${date || 'Undated'} - ${dj}${event ? ` @ ${event}` : ''}`;
    const rec = $('#paste-rec').value.trim();
    Store.saveMix(mixRecord({
      url, title, date, dj, event, players: rec ? Mixes.players(rec) : [], status: '', genres: [], duration: '',
      source: is1001 ? '1001tracklists' : 'pasted', tracks: pasted.tracks,
    }));
    toast('Set saved. It syncs to your other devices.');
    mix.mode = 'saved';
    openMix(title);
    // Censored titles ("Ec***** Of Soul") are looked up and filled in on the saved set.
    const saved = Store.savedMixes().find((m) => m.url === url);
    Mixes.fillCensored(saved?.tracks).then((n) => {
      if (!n || !Store.isMixSaved(url)) return;
      Store.updateMix(url, { tracks: saved.tracks });
      if (mix.open?.url === url) { mix.open = Store.savedMixes().find((m) => m.url === url); renderMixDetail(); }
      toast(`Filled in ${n} censored title${n === 1 ? '' : 's'}`);
    });
  });

  // Find an artist in a festival lineup.
  $('#view-mixes').addEventListener('input', (e) => {
    if (e.target.id !== 'fest-filter') return;
    const q = e.target.value.trim().toLowerCase();
    $$('#mix-list .act').forEach((a) => { a.hidden = !!q && !a.querySelector('b').textContent.toLowerCase().includes(q); });
    $$('#mix-list .fest-day').forEach((h) => {
      let n = h.nextElementSibling;
      let any = false;
      while (n && !n.classList.contains('fest-day')) { if (n.classList.contains('act') && !n.hidden) any = true; n = n.nextElementSibling; }
      h.hidden = !!q && !any;
    });
  });
  $('#view-mixes').addEventListener('change', (e) => {
    if (e.target.id === 'mix-only') { mix.onlyLists = e.target.checked; renderMixList(); }
  });
  $('#view-mixes').addEventListener('click', (e) => {
    const star = e.target.closest('[data-rate]');
    if (star) {
      const card = star.closest('[data-mix-url]');
      const s = mixByUrl(card.dataset.mixUrl);
      if (s) rateSet(s, Number(star.dataset.rate));
      // The Rated list has just been redrawn in its new order; elsewhere only this card changes.
      if (card.isConnected) card.querySelector('.stars').outerHTML = starsHtml(card.dataset.mixUrl);
      return;
    }
    if (e.target.closest('.mix-card .stars')) return; // a near miss between stars shouldn't open the set
    const mark = e.target.closest('[data-dj-mark]');
    if (mark) { Store.markDj(mark.dataset.djMark, mark.getAttribute('aria-pressed') !== 'true'); return; }
    if (e.target.closest('[data-dj-edit]')) { mix.editDjs = !mix.editDjs; renderMixQuick(); return; }
    if (e.target.closest('[data-rec-refresh]')) { loadForYou(); return; }
    const all = e.target.closest('[data-latest-all]');
    if (all) { mix.latestAll = !!all.dataset.latestAll; latestMixes(); return; }
    const q = e.target.closest('[data-mix-q]');
    if (q) { e.preventDefault(); searchMixes(q.dataset.mixQ); return; }
    const mode = e.target.closest('[data-mix-mode]');
    if (mode) {
      e.preventDefault();
      if (mode.dataset.mixMode === 'latest') latestMixes();
      else if (mode.dataset.mixMode === 'foryou') forYou();
      else { mix.mode = mode.dataset.mixMode; mix.req++; mix.loading = false; renderMixList(); }
      return;
    }
    const cat = e.target.closest('[data-mix-cat]');
    if (cat) { pickMixCategory(cat.dataset.mixCat); return; }
    if (e.target.closest('[data-mix-more]')) { mix.shown += 40; renderMixList(); return; }
    if (e.target.closest('[data-mix-paste]')) { openPaste(); return; }
    const fed = e.target.closest('[data-fest-ed]');
    if (fed) { mix.fest.edition = fed.dataset.festEd; renderMixList(); return; }
    if (e.target.closest('[data-fest-cities]')) { mix.fest.place = ''; renderMixList(); return; }
    const yta = e.target.closest('[data-yt-id]');
    if (yta) { openYouTubeSet(yta.dataset.ytId, yta.dataset.ytAct); return; }
    const go = e.target.closest('[data-go]');
    if (go) { e.preventDefault(); showView(go.dataset.go); return; }
    const card = e.target.closest('[data-mix-title]');
    if (card) { openMix(card.dataset.mixTitle); return; }
    if (e.target.closest('[data-mix-back]')) { mix.open = null; mix.openReq++; renderMixList(); }
  });
  let mixStarted = false;
  function showMixes() {
    if (mixStarted) return;
    mixStarted = true;
    if (Store.savedMixes().length) renderMixList(); else latestMixes();
  }
  // Saved sets can change from another device: keep the counts and the saved list current.
  Store.onChange(() => {
    if (!mixStarted) return;
    if (['saved', 'rated'].includes(mix.mode) && $('#mix-detail').hidden && !mix.loading) renderMixList(); else renderMixQuick();
  });

  // ---------- library (Rekordbox-style spreadsheet) ----------
  // Columns like Rekordbox's track list. `edit` makes the cell typeable.
  const LIB_COLS = [
    { id: 'sel', label: '', w: 34, fixed: true },
    { id: 'num', label: '#', w: 44, fixed: true },
    { id: 'title', label: 'Track Title', w: 250, fixed: true },
    { id: 'artist', label: 'Artist', w: 180 },
    { id: 'album', label: 'Album', w: 170, edit: 'text' },
    { id: 'genre', label: 'Genre', w: 110, edit: 'text' },
    { id: 'bpm', label: 'BPM', w: 70, edit: 'num', r: true },
    { id: 'keyname', label: 'Key', w: 62 },
    { id: 'camelot', label: 'Camelot', w: 74 },
    { id: 'time', label: 'Time', w: 60, r: true },
    { id: 'year', label: 'Year', w: 62, edit: 'int', r: true },
    { id: 'rating', label: 'Rating', w: 92 },
    { id: 'label', label: 'Label', w: 140, edit: 'text' },
    { id: 'remixer', label: 'Remixer', w: 120, edit: 'text' },
    { id: 'notes', label: 'Comments', w: 180, edit: 'text' },
    { id: 'tags', label: 'My Tag', w: 200 },
    { id: 'role', label: 'Role', w: 80 },
    { id: 'playCount', label: 'Play Count', w: 76, r: true },
    { id: 'added', label: 'Date Added', w: 96 },
    { id: 'owned', label: 'In RB', w: 56 },
  ];
  const COLS_KEY = 'crate.libCols.v1';
  const DEFAULT_COLS = ['num', 'title', 'artist', 'album', 'genre', 'bpm', 'keyname', 'camelot', 'time', 'year', 'rating', 'tags'];
  let libCols = (() => { try { return JSON.parse(localStorage.getItem(COLS_KEY)) || DEFAULT_COLS; } catch { return DEFAULT_COLS; } })();
  const visibleCols = () => LIB_COLS.filter((c) => c.fixed || libCols.includes(c.id));
  const fmtDur = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}` : '');
  const srcNote = (t, f) => (t.sources?.[f] ? ` title="From ${esc(t.sources[f])}"` : '');

  function filteredLibrary() {
    const q = libFilter.q.toLowerCase();
    let list = Store.state.tracks.filter((t) => [...libTags].every((g) => (t.tags || []).includes(g)));
    list = list.filter((t) => !q
      || `${t.title} ${t.artist} ${t.album || ''} ${t.genre || ''} ${t.label || ''} ${(t.tags || []).join(' ')}`.toLowerCase().includes(q));
    const str = (f) => (a, b) => String(a[f] || '~').localeCompare(String(b[f] || '~'));
    const n = (f) => (a, b) => (a[f] ?? 1e9) - (b[f] ?? 1e9);
    const by = {
      num: str('addedAt'), added: str('addedAt'), title: str('title'), artist: str('artist'), album: str('album'),
      genre: str('genre'), label: str('label'), remixer: str('remixer'), notes: str('notes'), role: str('role'),
      bpm: n('bpm'), year: n('year'), time: n('duration'), playCount: n('playCount'),
      rating: (a, b) => (a.rating || 0) - (b.rating || 0),
      owned: (a, b) => Number(!!a.owned) - Number(!!b.owned),
      tags: (a, b) => (a.tags || []).join().localeCompare((b.tags || []).join()),
      keyname: (a, b) => (Camelot.toName(a.key) || '~').localeCompare(Camelot.toName(b.key) || '~'),
      camelot: (a, b) => Camelot.sortValue(a.key) - Camelot.sortValue(b.key),
    }[libFilter.col] || str('addedAt');
    list = list.slice().sort(by);
    if (libFilter.dir < 0) list.reverse();
    return list;
  }

  function cellHtml(c, t, order) {
    const valid = !!Camelot.parse(t.key);
    const input = (field, value, extra = '') => `<input class="cell" data-field="${field}" value="${esc(value ?? '')}" aria-label="${c.label}"${extra}>`;
    switch (c.id) {
      case 'num': return order.indexOf(t) + 1;
      case 'title': {
        const ok = t.verified ? `<span class="verified" title="Artists, year and album checked against MusicBrainz (${esc(t.verified.at || '')})">✓</span>` : '';
        return `<div class="tcell"><button class="play" data-act="play" data-key="${esc(Player.keyOf(t))}" aria-label="Play preview"></button>`
          + `<div class="tname"><button class="link" data-act="edit">${esc(t.title)}</button>${ok}<span class="sub">${artistLinks(t.artist)}</span></div></div>`;
      }
      case 'artist': return `<span${srcNote(t, 'artist')}>${artistLinks(t.artist)}</span>`;
      case 'bpm': {
        const est = t.bpmSource === 'deezer' || t.bpmSource === 'estimate';
        return input('bpm', t.bpm, ` inputmode="decimal"${est ? ` title="Estimate (${t.bpmSource === 'deezer' ? 'Deezer audio analysis' : 'from the 30-second preview'}). Analyze files, a Rekordbox import or GetSongBPM replaces it."` : srcNote(t, 'bpm')}`)
          .replace('class="cell"', `class="cell${est ? ' est' : ''}"`);
      }
      case 'keyname':
      case 'camelot': {
        const est = t.keySource === 'estimate';
        const tip = est ? ' title="Estimated from the 30-second preview: often right or one step away on the Camelot wheel. Use Analyze files, a Rekordbox import or GetSongBPM to replace it."'
          : t.sources?.key ? ` title="From ${esc(t.sources.key)}"` : '';
        const val = c.id === 'keyname' ? (valid ? Camelot.toName(t.key) : t.key) : (valid ? t.key : '');
        return `<input class="cell${est ? ' est' : ''}${c.id === 'keyname' && t.key && !valid ? ' bad' : ''}" data-field="${c.id === 'keyname' ? 'keyname' : 'key'}" value="${esc(val)}" aria-label="${c.label}"${tip}>`;
      }
      case 'time': return fmtDur(t.duration);
      case 'year': return input('year', t.year, ` inputmode="numeric"${srcNote(t, 'year')}`);
      case 'rating': return `<span class="stars" data-act="rate">${[1, 2, 3, 4, 5].map((i) => `<button data-rate="${i}" class="${i <= (t.rating || 0) ? 'on' : ''}" aria-label="${i} stars">★</button>`).join('')}</span>`;
      case 'sel': return `<input type="checkbox" data-sel ${libSel.has(t.id) ? 'checked' : ''} aria-label="Select ${esc(t.title)}">`;
      case 'tags': return `<button class="tag-cell" data-act="tags" title="Tap to tag">${(t.tags || []).map((g) => `<span class="tagchip">${esc(g)}</span>`).join('') || '<span class="muted">+ tag</span>'}</button>`;
      case 'role': return `<span class="badge ${esc(t.role)}">${ROLE_LABEL[t.role] || ''}</span>`;
      case 'playCount': return t.playCount || '';
      case 'added': return t.addedAt ? new Date(t.addedAt).toLocaleDateString() : '';
      case 'owned': return `<input type="checkbox" data-field="owned" ${t.owned ? 'checked' : ''} aria-label="In Rekordbox">`;
      default: return c.edit ? input(c.id, t[c.id], srcNote(t, c.id)) : esc(t[c.id] ?? '');
    }
  }

  function renderLibrary() {
    const all = Store.state.tracks;
    const list = filteredLibrary();
    const cols = visibleCols();
    const order = all.slice().sort((a, b) => (a.addedAt || '').localeCompare(b.addedAt || ''));
    $('#library-empty').hidden = all.length > 0;
    $('#lib-total').textContent = all.length ? `${list.length === all.length ? '' : list.length + ' of '}${all.length} tracks` : '';
    const table = $('#library-table');
    table.style.minWidth = `${cols.reduce((s, c) => s + c.w, 0)}px`;
    table.querySelector('colgroup').innerHTML = cols.map((c) => `<col class="c-${c.id}" style="width:${c.w}px">`).join('');
    table.querySelector('thead').innerHTML = `<tr>${cols.map((c) => {
      const on = c.id === libFilter.col || (c.id === 'num' && libFilter.col === 'added');
      if (c.id === 'sel') return `<th class="c-sel"><input type="checkbox" id="sel-all" aria-label="Select all shown" ${list.length && list.every((t) => libSel.has(t.id)) ? 'checked' : ''}></th>`;
      return `<th data-sort="${c.id}" class="c-${c.id}${c.r ? ' r' : ''}${on ? ' sorted' : ''}" data-dir="${on ? (libFilter.dir > 0 ? '▲' : '▼') : ''}">${c.label}</th>`;
    }).join('')}</tr>`;
    table.querySelector('tbody').innerHTML = list.map((t) => `<tr data-id="${t.id}"${libSel.has(t.id) ? ' class="selected"' : ''}>${cols.map((c) =>
      `<td class="c-${c.id}${c.r ? ' r' : ''}">${cellHtml(c, t, order)}</td>`).join('')}</tr>`).join('');
    $('#col-menu').innerHTML = LIB_COLS.filter((c) => !c.fixed).map((c) =>
      `<label><input type="checkbox" value="${c.id}" ${libCols.includes(c.id) ? 'checked' : ''}> ${c.label}</label>`).join('');
    renderTagBar();
    renderSelBar();
    updateDupeButton();
    syncPlayButtons();
  }

  // ---------- duplicates ----------
  const dupDlg = $('#dupes-dialog');
  let dupGroups = [];
  function updateDupeButton() {
    const n = Store.duplicateGroups().length;
    $('#find-dupes').textContent = n ? `Duplicates (${n})` : 'Find duplicates';
    $('#find-dupes').classList.toggle('warn', n > 0);
  }
  function renderDupes() {
    dupGroups = Store.duplicateGroups();
    const n = dupGroups.length;
    $('#dupes-sum').textContent = n
      ? `${n} song${n > 1 ? 's are' : ' is'} in your library more than once. For each, pick the copy to keep (the best one is picked for you). Merging moves tags, rating, play count, notes and set positions onto the kept copy, then removes the others.`
      : 'No duplicates in your library.';
    $('#dupes-all').hidden = n < 2;
    $('#dupes-all').textContent = `Merge all ${n}`;
    const fact = (t) => [t.album && esc(t.album), t.year, t.duration && fmtDur(t.duration), t.bpm && `${t.bpm} BPM`, t.key && esc(t.key)].filter(Boolean).join(' · ');
    $('#dupes-list').innerHTML = dupGroups.map((g, gi) => `
      <section class="dupe-group" data-g="${gi}">
        <div class="dupe-head"><b>${esc(g[0].title)}</b> <span class="muted">${esc(g[0].artist)} · ${g.length} copies</span></div>
        ${g.map((t, i) => `<label class="dupe-row">
          <input type="radio" name="keep${gi}" value="${t.id}" ${i === 0 ? 'checked' : ''}>
          <span><b>${esc(t.title)}</b> <span class="muted">${esc(t.artist)}</span>
            <span class="sub muted small">${fact(t) || 'no details'}</span>
            <span class="sub small">${t.owned ? '<span class="badge">In Rekordbox</span> ' : ''}${(t.tags || []).map((x) => `<span class="tagchip">${esc(x)}</span>`).join(' ')}${t.rating ? ` ${'★'.repeat(t.rating)}` : ''}${t.playCount ? ` · ${t.playCount} plays` : ''}
            · added ${t.addedAt ? new Date(t.addedAt).toLocaleDateString() : '?'}${Store.state.sets.some((s) => s.trackIds.includes(t.id)) ? ' · in a set' : ''}</span></span>
        </label>`).join('')}
        <div class="dupe-actions">
          <button type="button" class="btn small primary" data-merge="${gi}">Keep the marked copy, remove the other${g.length > 2 ? 's' : ''}</button>
          <button type="button" class="btn small ghost" data-notdupe="${gi}">Not duplicates</button>
        </div>
      </section>`).join('');
  }
  const keepOf = (gi) => dupDlg.querySelector(`input[name="keep${gi}"]:checked`)?.value;
  $('#find-dupes').addEventListener('click', () => { renderDupes(); dupDlg.showModal(); });
  $('#dupes-list').addEventListener('click', (e) => {
    const m = e.target.closest('[data-merge]');
    if (m) {
      const g = dupGroups[Number(m.dataset.merge)];
      const keep = keepOf(m.dataset.merge);
      const n = Store.mergeTracks(keep, g.map((t) => t.id));
      toast(`Merged: removed ${n} cop${n > 1 ? 'ies' : 'y'} of “${g[0].title}”`);
      renderDupes();
      renderLibrary();
      return;
    }
    const nd = e.target.closest('[data-notdupe]');
    if (nd) {
      Store.markNotDuplicates(dupGroups[Number(nd.dataset.notdupe)].map((t) => t.id));
      toast('Got it: those won’t be flagged again');
      renderDupes();
      renderLibrary();
    }
  });
  $('#dupes-all').addEventListener('click', () => {
    const removed = dupGroups.reduce((s, g) => s + g.length - 1, 0);
    if (!confirm(`Merge all ${dupGroups.length} songs? ${removed} extra cop${removed > 1 ? 'ies' : 'y'} will be removed; tags, ratings, plays and set positions move to the copy marked to keep.`)) return;
    let n = 0;
    dupGroups.forEach((g, gi) => { n += Store.mergeTracks(keepOf(gi), g.map((t) => t.id)); });
    toast(`Merged ${dupGroups.length} songs, removed ${n} extra copies`);
    renderDupes();
    renderLibrary();
  });

  // ---------- My Tags ----------
  const libSel = new Set();   // selected track ids
  const libTags = new Set();  // tag filter (tracks must have all of them)
  const allTagNames = () => {
    const grouped = Store.groups().flatMap((g) => g.tags);
    const loose = [...new Set(Store.state.tracks.flatMap((t) => t.tags || []))].filter((t) => !grouped.includes(t));
    return { grouped, loose };
  };
  function renderTagBar() {
    const counts = new Map();
    for (const t of Store.state.tracks) for (const g of t.tags || []) counts.set(g, (counts.get(g) || 0) + 1);
    for (const g of [...libTags]) if (!counts.has(g)) libTags.delete(g);
    const { grouped, loose } = allTagNames();
    const used = [...grouped, ...loose].filter((g) => counts.has(g));
    $('#lib-tagbar').innerHTML = (used.length ? `<span class="muted small">Filter by tag:</span>` : '')
      + used.map((g) => `<button class="chip${libTags.has(g) ? ' active' : ''}" data-tagfilter="${esc(g)}">${esc(g)} <span class="muted">${counts.get(g)}</span></button>`).join('')
      + `<button class="chip ghost" id="manage-tags">Manage tags…</button>`;
  }
  function renderSelBar() {
    for (const id of [...libSel]) if (!Store.state.tracks.some((t) => t.id === id)) libSel.delete(id);
    $('#lib-selbar').hidden = !libSel.size;
    $('#lib-selcount').textContent = `${libSel.size} selected`;
  }
  $('#lib-tagbar').addEventListener('click', (e) => {
    if (e.target.closest('#manage-tags')) { openTagsDialog(); return; }
    const b = e.target.closest('[data-tagfilter]');
    if (!b) return;
    const g = b.dataset.tagfilter;
    libTags.has(g) ? libTags.delete(g) : libTags.add(g);
    renderLibrary();
  });
  $('#library-table').addEventListener('change', (e) => {
    if (e.target.id === 'sel-all') {
      for (const t of filteredLibrary()) e.target.checked ? libSel.add(t.id) : libSel.delete(t.id);
      renderLibrary();
    } else if (e.target.matches('[data-sel]')) {
      const id = e.target.closest('tr').dataset.id;
      e.target.checked ? libSel.add(id) : libSel.delete(id);
      e.target.closest('tr').classList.toggle('selected', e.target.checked);
      renderSelBar();
    }
  });
  $('#sel-clear').addEventListener('click', () => { libSel.clear(); renderLibrary(); });
  $('#sel-tag').addEventListener('click', (e) => openTagPop([...libSel], e.currentTarget));

  // The tag picker: tap a tag to put it on the track(s), tap again to take it off. Partly-tagged selections show a dash.
  const pop = $('#tag-pop');
  let popIds = [];
  function openTagPop(ids, anchor) {
    popIds = ids;
    renderTagPop();
    pop.hidden = false;
    const r = anchor.getBoundingClientRect();
    const w = Math.min(340, window.innerWidth - 16);
    pop.style.width = `${w}px`;
    pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
    const below = r.bottom + 6 + pop.offsetHeight < window.innerHeight;
    pop.style.top = `${below ? r.bottom + 6 : Math.max(8, r.top - pop.offsetHeight - 6)}px`;
    pop.querySelector('input')?.focus({ preventScroll: true });
  }
  function closeTagPop() { if (!pop.hidden) { pop.hidden = true; renderLibrary(); } }
  function renderTagPop() {
    const tracks = Store.state.tracks.filter((t) => popIds.includes(t.id));
    const state = (g) => { const n = tracks.filter((t) => (t.tags || []).includes(g)).length; return n === 0 ? '' : n === tracks.length ? 'on' : 'some'; };
    const chips = (list) => list.map((g) => `<button type="button" class="chip ${state(g)}" data-poptag="${esc(g)}">${state(g) === 'some' ? '– ' : state(g) === 'on' ? '✓ ' : ''}${esc(g)}</button>`).join('');
    const { loose } = allTagNames();
    const groups = Store.groups();
    pop.innerHTML = `<div class="tag-pop-head"><b>${tracks.length === 1 ? esc(tracks[0].title) : `${tracks.length} tracks`}</b><button type="button" class="btn ghost small" data-popclose>✕</button></div>`
      + groups.map((g) => `<div class="tag-group"><div class="muted small">${esc(g.group)}</div><div class="filters">${chips(g.tags)}</div></div>`).join('')
      + (loose.length ? `<div class="tag-group"><div class="muted small">Other</div><div class="filters">${chips(loose)}</div></div>` : '')
      + `<form class="tag-new"><input placeholder="New tag" aria-label="New tag"><select aria-label="Group">${groups.map((g) => `<option>${esc(g.group)}</option>`).join('')}</select><button class="btn">Add</button></form>`;
  }
  pop.addEventListener('click', (e) => {
    if (e.target.closest('[data-popclose]')) { closeTagPop(); return; }
    const b = e.target.closest('[data-poptag]');
    if (!b) return;
    const g = b.dataset.poptag;
    Store.setTag(popIds, g, !b.classList.contains('on'));
    renderTagPop();
  });
  pop.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = e.target.querySelector('input').value.trim();
    if (!name) return;
    const group = e.target.querySelector('select').value || 'My tags';
    if (!Store.addTag(group, name) && !allTagNames().grouped.some((t) => t.toLowerCase() === name.toLowerCase())) { toast('That tag already exists'); return; }
    const real = allTagNames().grouped.find((t) => t.toLowerCase() === name.toLowerCase()) || name;
    Store.setTag(popIds, real, true);
    renderTagPop();
    pop.querySelector('input').focus();
  });
  document.addEventListener('mousedown', (e) => { if (!pop.hidden && !pop.contains(e.target) && !e.target.closest('[data-act=tags], #sel-tag')) closeTagPop(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) closeTagPop(); });

  // Manage tags: rename, delete, add tags and groups.
  const tagsDlg = $('#tags-dialog');
  function renderTagsDialog() {
    $('#tags-groups').innerHTML = Store.groups().map((g) => `
      <fieldset class="tag-groupbox" data-group="${esc(g.group)}">
        <legend><input class="group-name" value="${esc(g.group)}" aria-label="Group name"> <button type="button" class="btn ghost small danger" data-delgroup>Delete group</button></legend>
        <div class="filters">${g.tags.map((t) => `<span class="tag-edit"><input value="${esc(t)}" data-tagname="${esc(t)}" size="${Math.max(4, t.length)}" aria-label="Tag name"><button type="button" data-deltag="${esc(t)}" aria-label="Delete ${esc(t)}">×</button></span>`).join('')}
          <span class="tag-add"><input placeholder="+ tag" aria-label="New tag in ${esc(g.group)}"></span></div>
      </fieldset>`).join('');
  }
  function openTagsDialog() { closeTagPop(); renderTagsDialog(); tagsDlg.showModal(); }
  tagsDlg.addEventListener('close', () => renderLibrary());
  $('#tags-groups').addEventListener('change', (e) => {
    const box = e.target.closest('[data-group]');
    if (e.target.matches('.tag-add input')) return; // added on Enter, not on blur
    if (e.target.matches('.group-name')) {
      if (!Store.renameGroup(box.dataset.group, e.target.value)) toast('Give the group a new, unused name');
    } else if (e.target.dataset.tagname !== undefined) {
      if (!Store.renameTag(e.target.dataset.tagname, e.target.value)) toast('That name is empty or already used');
    }
    renderTagsDialog();
  });
  $('#tags-groups').addEventListener('click', (e) => {
    const del = e.target.closest('[data-deltag]');
    if (del) {
      const n = Store.state.tracks.filter((t) => (t.tags || []).includes(del.dataset.deltag)).length;
      if (n && !confirm(`Delete “${del.dataset.deltag}”? It comes off ${n} track${n > 1 ? 's' : ''}.`)) return;
      Store.removeTag(del.dataset.deltag);
      renderTagsDialog();
      return;
    }
    if (e.target.closest('[data-delgroup]')) {
      const g = e.target.closest('[data-group]').dataset.group;
      if (!confirm(`Delete the group “${g}” and all its tags? They come off every track.`)) return;
      Store.removeGroup(g);
      renderTagsDialog();
    }
  });
  // The whole dialog is one <form method="dialog">, so Enter in any of its boxes would close it.
  // Enter instead adds the tag ("+ tag"), adds the group, or saves a rename.
  tagsDlg.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches('input')) return;
    e.preventDefault();
    if (e.target.matches('.tag-add input')) {
      const group = e.target.closest('[data-group]').dataset.group;
      if (!Store.addTag(group, e.target.value)) { toast('That tag is empty or already exists'); return; }
      renderTagsDialog();
      [...$('#tags-groups').querySelectorAll('[data-group]')].find((x) => x.dataset.group === group)?.querySelector('.tag-add input')?.focus();
    } else if (e.target.id === 'new-group') {
      $('#add-group').click();
    } else {
      e.target.blur(); // commits a rename through the change handler
    }
  });
  $('#add-group').addEventListener('click', () => {
    if (!Store.addGroup($('#new-group').value)) { toast('Give the group a new, unused name'); return; }
    $('#new-group').value = '';
    renderTagsDialog();
  });

  // Track dialog: the same tags as tappable chips.
  function renderDialogTags() {
    const input = form.elements.tags;
    const on = new Set(input.value.split(',').map((s) => s.trim()).filter(Boolean));
    const { loose } = allTagNames();
    const extra = [...on].filter((t) => !allTagNames().grouped.includes(t) && !loose.includes(t));
    const chips = (list) => list.map((g) => `<button type="button" class="chip ${on.has(g) ? 'on' : ''}" data-dtag="${esc(g)}">${on.has(g) ? '✓ ' : ''}${esc(g)}</button>`).join('');
    $('#tdlg-tags').innerHTML = Store.groups().map((g) => `<div class="tag-group"><span class="muted small">${esc(g.group)}</span><div class="filters">${chips(g.tags)}</div></div>`).join('')
      + ([...loose, ...extra].length ? `<div class="tag-group"><span class="muted small">Other</span><div class="filters">${chips([...loose, ...extra])}</div></div>` : '');
  }
  $('#tdlg-tags').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dtag]');
    if (!b) return;
    const input = form.elements.tags;
    const on = new Set(input.value.split(',').map((s) => s.trim()).filter(Boolean));
    on.has(b.dataset.dtag) ? on.delete(b.dataset.dtag) : on.add(b.dataset.dtag);
    input.value = [...on].join(', ');
    renderDialogTags();
  });

  $('#col-menu').addEventListener('change', (e) => {
    const box = e.target;
    libCols = box.checked ? [...new Set([...libCols, box.value])] : libCols.filter((x) => x !== box.value);
    localStorage.setItem(COLS_KEY, JSON.stringify(libCols));
    renderLibrary();
  });

  const tbody = $('#library-table tbody');
  tbody.addEventListener('change', (e) => {
    const row = e.target.closest('tr');
    const field = e.target.dataset.field;
    if (!row || !field) return;
    const id = row.dataset.id;
    const t = Store.state.tracks.find((x) => x.id === id);
    const v = e.target.value.trim();
    const manual = (f) => ({ sources: { ...(t.sources || {}), [f]: 'manual' } });
    if (field === 'owned') { Store.updateTrack(id, { owned: e.target.checked }); return; }
    if (field === 'bpm' || field === 'year') {
      const n = field === 'bpm' ? parseFloat(v.replace(',', '.')) : parseInt(v, 10);
      Store.updateTrack(id, { [field]: Number.isFinite(n) ? n : null, ...(field === 'bpm' ? { bpmSource: 'manual' } : {}), ...manual(field) });
      e.target.value = Number.isFinite(n) ? n : '';
      e.target.classList.remove('est');
      return;
    }
    if (field === 'keyname' || field === 'key') {
      // Key and Camelot both store the Camelot code; refresh the sibling cell.
      Store.updateTrack(id, { key: v, keySource: v ? 'manual' : '' });
      const valid = !!Camelot.parse(t.key);
      row.querySelectorAll('[data-field=keyname], [data-field=key]').forEach((el) => el.classList.remove('est'));
      const nameCell = row.querySelector('[data-field=keyname]');
      const camCell = row.querySelector('[data-field=key]');
      if (camCell) camCell.value = valid ? t.key : '';
      if (nameCell) { nameCell.value = valid ? Camelot.toName(t.key) : v; nameCell.classList.toggle('bad', !!v && !valid); }
      return;
    }
    Store.updateTrack(id, { [field]: v, ...manual(field) });
  });
  tbody.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches('input.cell')) return;
    e.preventDefault();
    // Spreadsheet feel: Enter commits and moves down one row in the same column.
    const td = e.target.closest('td');
    const next = td.parentElement.nextElementSibling?.children[td.cellIndex]?.querySelector('input');
    e.target.blur();
    if (next) { next.focus(); next.select(); }
  });
  tbody.addEventListener('focusin', (e) => { if (e.target.matches('input.cell')) e.target.select(); });
  tbody.addEventListener('click', (e) => {
    const row = e.target.closest('tr');
    if (!row) return;
    if (e.target.closest('[data-act=edit]')) { openTrackDialog(row.dataset.id); return; }
    const tagBtn = e.target.closest('[data-act=tags]');
    if (tagBtn) {
      // Tagging a selected row tags the whole selection.
      const ids = libSel.has(row.dataset.id) ? [...libSel] : [row.dataset.id];
      openTagPop(ids, tagBtn);
      return;
    }
    if (e.target.closest('[data-act=play]')) {
      const t = Store.state.tracks.find((x) => x.id === row.dataset.id);
      if (t) Player.toggle(t).catch((err) => toast(err.message));
      return;
    }
    const star = e.target.closest('[data-rate]');
    if (star) {
      const t = Store.state.tracks.find((x) => x.id === row.dataset.id);
      const n = Number(star.dataset.rate);
      Store.updateTrack(t.id, { rating: t.rating === n ? 0 : n }); // tap the same star again to clear
      renderLibrary();
    }
  });
  $('#library-table thead').addEventListener('click', (e) => {
    const th = e.target.closest('th');
    if (!th || !th.dataset.sort) return;
    const col = th.dataset.sort === 'num' ? 'added' : th.dataset.sort;
    if (libFilter.col === col) libFilter.dir *= -1;
    else { libFilter.col = col; libFilter.dir = col === 'added' ? -1 : 1; }
    renderLibrary();
  });
  $('#library-search').addEventListener('input', (e) => { libFilter.q = e.target.value; renderLibrary(); });

  // Save a track from Discover or search, then look up its facts in the background.
  // The library never takes the same song twice (single vs. album version, "(Original Mix)", a remaster…).
  const whereIs = (x) => `“${x.title}” by ${x.artist}${x.album ? ` (from ${x.album})` : ''}`;
  function saveToLibrary(t) {
    const dupe = Store.findByFingerprint(t);
    if (dupe) { toast(`Already in your library as ${whereIs(dupe)}`); return dupe; }
    const saved = Store.addTrack({ ...t, sources: { ...(t.sources || {}), ...(t.album ? { album: 'Deezer' } : {}) } });
    toast(`Saved “${t.title}” to library`);
    setTimeout(() => autoFill(), 0);
    return saved;
  }

  // Fill in album, year, genre, label, full credits, and BPM / key estimates for tracks that haven't been looked up.
  // Runs on its own in the background (new saves and older tracks alike); "Fill in info" re-checks everything still missing.
  let filling = false;
  async function autoFill(force = false) {
    if (filling) return;
    // Also re-check tracks with estimated BPM or key once GetSongBPM is connected.
    const gsb = (t) => GetSong.enabled && !t.gsbChecked && t.keySource !== 'manual' && t.keySource !== 'rekordbox'
      && (!t.key || t.keySource === 'estimate' || !t.bpm || t.bpmSource === 'estimate' || t.bpmSource === 'deezer');
    const todo = Store.state.tracks.filter((t) => force ? (!t.verified || !t.key || !t.bpm || !t.album) : (!t.lookedUp || gsb(t)));
    if (!todo.length) { if (force) toast('Nothing left to look up'); return; }
    filling = true;
    $('#fill-info').disabled = true;
    const status = $('#lib-status');
    let found = 0;
    for (let i = 0; i < todo.length; i++) {
      const t = Store.state.tracks.find((x) => x.id === todo[i].id);
      if (!t) continue;
      status.textContent = `Filling in track info ${i + 1} of ${todo.length}: ${t.artist} - ${t.title}`;
      try { if (await Meta.enrich(t)) found++; } catch (err) {
        console.warn(err);
        if (/GetSongBPM/.test(err.message)) { status.textContent = `${err.message}. Check the key in Connect.`; break; }
        Store.updateTrack(t.id, { lookedUp: new Date().toISOString().slice(0, 10) });
      }
      if ($('#view-library').classList.contains('active') && (i % 3 === 2 || i === todo.length - 1)) renderLibrary();
    }
    if (!/GetSongBPM/.test(status.textContent)) status.textContent = `Filled in ${found} of ${todo.length} tracks.${GetSong.enabled ? '' : ' Grey BPM and key values are estimates from 30-second previews: use Analyze files to read them from your own tracks.'}`;
    filling = false;
    $('#fill-info').disabled = false;
    if ($('#view-library').classList.contains('active')) renderLibrary();
  }
  $('#fill-info').addEventListener('click', () => autoFill(true));

  // Rekordbox collection XML
  $('#rb-import').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let rb;
    try { rb = Rekordbox.parse(await file.text()); } catch (err) { toast(err.message); return; }
    const addAll = confirm(`Found ${rb.length} tracks in your Rekordbox collection.\n\nOK = add them all to your library\nCancel = only update tracks already in your library`);
    let updated = 0, added = 0;
    for (const r of rb) {
      const existing = Store.findByFingerprint(r);
      const facts = { owned: true, location: r.location, playCount: r.playCount, rbId: r.rbId };
      if (r.bpm) Object.assign(facts, { bpm: r.bpm, bpmSource: 'rekordbox' });
      if (Camelot.parse(r.key)) Object.assign(facts, { key: r.key, keySource: 'rekordbox' });
      for (const f of ['album', 'genre', 'year', 'label', 'remixer', 'duration']) if (r[f]) facts[f] = r[f];
      if (r.rating) facts.rating = r.rating;
      if (existing) {
        const src = { ...(existing.sources || {}) };
        for (const f of ['album', 'genre', 'year', 'label', 'remixer', 'bpm']) if (facts[f]) src[f] = 'Rekordbox';
        Store.updateTrack(existing.id, { ...facts, sources: src });
        updated++;
      } else if (addAll) {
        const t = Store.addTrack({ ...r, ...facts });
        // Already analyzed by Rekordbox: skip the automatic lookup ("Fill in info" can still check them).
        Store.updateTrack(t.id, { bpmSource: r.bpm ? 'rekordbox' : '', keySource: Camelot.parse(r.key) ? 'rekordbox' : '', lookedUp: 'rekordbox' });
        added++;
      }
    }
    toast(`Rekordbox: updated ${updated}, added ${added} tracks`);
    renderLibrary();
    renderDiscover();
  });
  $('#rb-export').addEventListener('click', () => {
    const { xml, linked, skipped } = Rekordbox.build(Store.state.tracks, Store.state.sets);
    if (!linked) { toast('Import your Rekordbox collection first, so Crate knows where your files are'); return; }
    download('crate-rekordbox.xml', xml, 'application/xml');
    toast(`Exported ${linked} tracks and ${Store.state.sets.length} sets${skipped ? ` (${skipped} tracks without a file in Rekordbox were left out)` : ''}`);
  });

  // ---------- Analyze your own audio files (BPM and key, like Rekordbox) ----------
  const azDlg = $('#analyze-dialog');
  const azQueue = [];
  let azBusy = false, azDone = 0, azUpdated = 0, azAdded = 0, azFailed = 0;
  $('#analyze-btn').addEventListener('click', () => {
    $('#az-range').value = Analyze.rangeId();
    azDlg.showModal();
  });
  $('#az-range').addEventListener('change', (e) => Analyze.setRange(e.target.value));
  for (const id of ['#az-files', '#az-folder']) {
    $(id).addEventListener('change', (e) => { queueFiles([...e.target.files]); e.target.value = ''; });
  }
  const azDrop = $('#az-drop');
  azDrop.addEventListener('dragover', (e) => { e.preventDefault(); azDrop.classList.add('over'); });
  azDrop.addEventListener('dragleave', () => azDrop.classList.remove('over'));
  azDrop.addEventListener('drop', async (e) => {
    e.preventDefault();
    azDrop.classList.remove('over');
    // Folders: walk them with the entries API; plain files otherwise.
    const entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    if (!entries.length) { queueFiles([...e.dataTransfer.files]); return; }
    const files = [];
    const walk = async (entry) => {
      if (entry.isFile) { files.push(await new Promise((res, rej) => entry.file(res, rej))); return; }
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const x of batch) await walk(x);
      }
    };
    for (const en of entries) await walk(en);
    queueFiles(files);
  });

  function queueFiles(files) {
    const audio = files.filter(Files.isAudio);
    if (!audio.length) { $('#az-status').textContent = 'No audio files there.'; return; }
    $('.az-wrap').hidden = false;
    for (const file of audio) {
      const row = document.createElement('tr');
      row.innerHTML = `<td class="az-file" title="${esc(file.webkitRelativePath || file.name)}">${esc(file.name)}</td><td></td><td class="r"></td><td></td><td class="muted">Waiting</td>`;
      $('#az-rows').append(row);
      azQueue.push({ file, row });
    }
    runAnalysis();
  }

  async function runAnalysis() {
    if (azBusy) return;
    azBusy = true;
    const status = $('#az-status');
    while (azQueue.length) {
      const { file, row } = azQueue.shift();
      const cells = row.children;
      cells[4].textContent = 'Analyzing…';
      status.textContent = `Analyzing ${file.name} (${azQueue.length} more waiting)`;
      try {
        const r = await Files.analyze(file);
        const name = (k) => (Camelot.parse(k) ? `${Camelot.toName(k)} · ${k}` : '');
        cells[1].innerHTML = `${esc(r.tags.title)}<span class="sub">${esc(r.tags.artist)}</span>`;
        cells[2].textContent = r.bpm ?? '';
        cells[2].title = r.bpmFrom === 'tag' ? `From the file's tags (our analysis: ${r.analyzed.bpm})` : 'Analyzed';
        cells[3].textContent = name(r.key);
        cells[3].title = r.keyFrom === 'tag' ? `From the file's tags (our analysis: ${name(r.analyzed.key)})` : 'Analyzed';
        const existing = Files.match(r.tags, Store.state.tracks)
          || Store.findByFingerprint({ title: r.tags.title, artist: r.tags.artist, duration: r.duration });
        if (existing) {
          Store.updateTrack(existing.id, Files.patchFor(existing, r, file.name));
          cells[4].textContent = 'Updated in library';
          azUpdated++;
        } else if ($('#az-add').checked) {
          const t = Store.addTrack({ title: r.tags.title, artist: r.tags.artist, notes: r.tags.notes });
          Store.updateTrack(t.id, Files.patchFor(t, r, file.name));
          cells[4].textContent = 'Added to library';
          azAdded++;
        } else {
          cells[4].textContent = 'Not in library';
        }
      } catch (err) {
        console.warn(file.name, err);
        cells[4].textContent = err.message;
        cells[4].className = 'bad';
        azFailed++;
      }
      azDone++;
      if ($('#view-library').classList.contains('active')) renderLibrary();
    }
    status.textContent = `Done: ${azDone} files. ${azUpdated} library tracks updated, ${azAdded} added${azFailed ? `, ${azFailed} couldn't be read` : ''}.`;
    azBusy = false;
    renderLibrary();
    // New tracks still get album, year and full credits looked up in the background.
    if (azAdded) setTimeout(() => autoFill(), 0);
  }

  // track dialog
  const dlg = $('#track-dialog');
  const form = $('#track-form');
  let editingId = null;
  function openTrackDialog(id = null) {
    editingId = id;
    form.reset();
    $('#track-dialog-title').textContent = id ? 'Edit track' : 'Add track';
    if (id) {
      const t = Store.state.tracks.find((x) => x.id === id);
      for (const [k, v] of Object.entries(t)) {
        const el = form.elements[k];
        if (!el) continue;
        if (el.type === 'checkbox') el.checked = !!v;
        else el.value = Array.isArray(v) ? v.join(', ') : (v ?? '');
      }
    }
    renderDialogTags();
    $('#track-delete').hidden = !id;
    dlg.returnValue = '';
    dlg.showModal();
  }
  $('#add-track-btn').addEventListener('click', () => openTrackDialog());
  dlg.addEventListener('close', () => {
    if (dlg.returnValue === 'delete' && editingId) {
      const t = Store.state.tracks.find((x) => x.id === editingId);
      if (t && confirm(`Remove \u201C${t.title}\u201D from your library?`)) {
        Store.removeTrack(editingId);
        renderLibrary();
        renderDiscover();
      }
      return;
    }
    if (dlg.returnValue !== 'save') return;
    const f = form.elements;
    const data = {
      title: f.title.value.trim(),
      artist: f.artist.value.trim(),
      role: f.role.value,
      genre: f.genre.value.trim(),
      album: f.album.value.trim(),
      year: f.year.value ? Number(f.year.value) : null,
      label: f.label.value.trim(),
      remixer: f.remixer.value.trim(),
      bpm: f.bpm.value ? Number(f.bpm.value) : null,
      key: f.key.value.trim(),
      energy: f.energy.value ? Number(f.energy.value) : null,
      rating: f.rating.value ? Number(f.rating.value) : 0,
      tags: f.tags.value.split(',').map((s) => s.trim()).filter(Boolean),
      notes: f.notes.value.trim(),
      owned: f.owned.checked,
    };
    if (editingId) {
      const old = Store.state.tracks.find((x) => x.id === editingId);
      const sources = { ...(old.sources || {}) };
      for (const k of ['artist', 'album', 'year', 'genre', 'label', 'bpm']) if (String(old[k] ?? '') !== String(data[k] ?? '')) sources[k] = 'manual';
      if (String(old.bpm ?? '') !== String(data.bpm ?? '')) data.bpmSource = data.bpm ? 'manual' : '';
      Store.updateTrack(editingId, { ...data, sources });
    }
    else {
      const dupe = Store.findByFingerprint(data);
      if (dupe) toast(`Not added: it's already in your library as ${whereIs(dupe)}`);
      else Store.addTrack(data);
    }
    renderLibrary();
    renderDiscover();
  });

  $('#export-csv').addEventListener('click', () => {
    const cols = ['artist', 'title', 'album', 'year', 'genre', 'label', 'remixer', 'role', 'bpm', 'key', 'duration', 'energy', 'rating', 'owned', 'tags', 'notes', 'isrc', 'source'];
    const rows = [cols.join(',')].concat(Store.state.tracks.map((t) =>
      cols.map((c) => csvCell(Array.isArray(t[c]) ? t[c].join('; ') : t[c])).join(',')));
    download('crate-library.csv', rows.join('\n'), 'text/csv');
  });
  $('#export-txt').addEventListener('click', async () => {
    const need = Store.state.tracks.filter((t) => !t.owned);
    if (!need.length) return toast('Everything is already in Rekordbox 🎉');
    const text = need.map((t) => `${t.artist} - ${t.title}`).join('\n');
    try { await navigator.clipboard.writeText(text); toast(`Copied ${need.length} tracks to clipboard`); }
    catch { download('shopping-list.txt', text); }
  });

  // ---------- set builder ----------
  function energyTarget(i, n) {
    // Warm up, climb to peak around 80%, ease off for the closer.
    const x = n <= 1 ? 1 : i / (n - 1);
    if (x < 0.8) return 4 + (x / 0.8) * 5;
    return 9 - ((x - 0.8) / 0.2) * 1.5;
  }

  function scoreNext(prev, cand, target, maxJump) {
    let s = 0;
    const kd = Camelot.distance(prev?.key, cand.key);
    s += kd === null ? 2 : { 0: 0, 1: 1, 2: 3, 9: 10 }[kd];
    if (prev?.bpm && cand.bpm) {
      const d = Math.abs(prev.bpm - cand.bpm);
      s += d > maxJump ? 8 + d : d * 0.5;
    } else s += 1.5;
    s += cand.energy ? Math.abs(cand.energy - target) * 0.8 : 1;
    s -= (cand.rating || 0) * 0.4;
    return s;
  }

  function fillSetTagSelect() {
    const sel = $('#set-tag'), cur = sel.value;
    const used = new Set(Store.state.tracks.flatMap((t) => t.tags || []));
    sel.innerHTML = '<option value="">Any tag</option>' + [...used].sort().map((t) => `<option>${esc(t)}</option>`).join('');
    sel.value = used.has(cur) ? cur : '';
  }

  function buildSet() {
    const len = Math.max(3, Number($('#set-length').value) || 16);
    const every = Math.max(1, Number($('#set-every').value) || 3);
    const maxJump = Number($('#set-bpm-jump').value) || 4;
    const startAnthem = $('#set-start').value === 'anthem';
    const ownedOnly = $('#set-owned').checked;

    const onlyTag = $('#set-tag').value;
    const pool = Store.state.tracks.filter((t) => (!ownedOnly || t.owned) && (!onlyTag || (t.tags || []).includes(onlyTag)));
    const anthems = pool.filter((t) => t.role === 'anthem');
    const groovers = pool.filter((t) => t.role !== 'anthem');
    if (!pool.length) { toast('Your library has no tracks to use'); return; }

    const used = new Set();
    const out = [];
    let short = 0;
    const n = Math.min(len, pool.length);
    for (let i = 0; i < n; i++) {
      const wantAnthem = startAnthem ? i % every === 0 : (i + 1) % every === 0;
      let cands = (wantAnthem ? anthems : groovers).filter((t) => !used.has(t.id));
      if (!cands.length) { cands = pool.filter((t) => !used.has(t.id)); short++; }
      if (!cands.length) break;
      // My Tags steer the ends of the set: open with an Opener / Warm-up track and close on a Closer if you have them.
      const want = i === 0 ? ['Opener', 'Warm-up'] : i === n - 1 && n > 2 ? ['Closer', 'Cool-down'] : null;
      const fit = want && pool.filter((t) => !used.has(t.id) && want.some((w) => (t.tags || []).includes(w)));
      if (fit?.length) cands = fit;
      const prev = out[out.length - 1];
      const target = energyTarget(i, n);
      let best;
      if (!prev) {
        best = cands.slice().sort((a, b) =>
          Math.abs((a.energy ?? 5) - target) - Math.abs((b.energy ?? 5) - target) ||
          (a.bpm ?? 999) - (b.bpm ?? 999) || (b.rating || 0) - (a.rating || 0))[0];
      } else {
        best = cands.reduce((acc, c) => {
          const sc = scoreNext(prev, c, target, maxJump);
          return !acc || sc < acc.sc ? { c, sc } : acc;
        }, null).c;
      }
      used.add(best.id);
      out.push(best);
    }
    currentSet = { id: Store.uid(), name: $('#set-name').value.trim() || 'Untitled set', trackIds: out.map((t) => t.id), createdAt: new Date().toISOString() };
    renderSet();
    if (n < len) toast(`Only ${n} tracks available. Save more to make longer sets.`);
    else if (short) toast(`Ran out of ${anthems.length < groovers.length ? 'anthems' : 'groovers'}, so ${short} slot(s) were filled with the other role. Save more to balance the set.`);
  }

  function renderSet() {
    const box = $('#set-output');
    if (!currentSet) return;
    const tracks = currentSet.trackIds.map((id) => Store.state.tracks.find((t) => t.id === id)).filter(Boolean);
    if (!tracks.length) { box.innerHTML = '<p class="empty">This set has no tracks left in your library.</p>'; return; }
    const bars = tracks.map((t) => `<div class="${t.role}" style="height:${(t.energy || 5) * 10}%" title="${esc(t.title)}: energy ${t.energy ?? '?'}"></div>`).join('');
    const rows = tracks.map((t, i) => {
      let trans = '';
      if (i > 0) {
        const p = tracks[i - 1];
        const k = Camelot.describe(p.key, t.key);
        const bpmTxt = p.bpm && t.bpm ? `${(t.bpm - p.bpm > 0 ? '+' : '')}${(t.bpm - p.bpm).toFixed(1)} BPM` : 'BPM unknown';
        const bigJump = p.bpm && t.bpm && Math.abs(t.bpm - p.bpm) > (Number($('#set-bpm-jump').value) || 4);
        trans = `<div class="transition ${!k.ok || bigJump ? 'warn' : ''}">↳ ${k.label} · ${bpmTxt}</div>`;
      }
      return `${trans}
      <div class="set-row ${t.role}" data-i="${i}">
        <span class="num">${String(i + 1).padStart(2, '0')}</span>
        <span><b>${esc(t.title)}</b> <span class="muted">· ${artistLinks(t.artist)}</span>
          <span class="meta-sm">${t.bpm ? t.bpm + ' BPM' : '— BPM'} · ${esc(t.key || '—')} · ${ROLE_LABEL[t.role]}</span></span>
        <span class="hide-sm">${t.bpm ? t.bpm + ' BPM' : '—'}</span>
        <span class="hide-sm">${esc(t.key || '—')}</span>
        <span class="hide-sm badge ${t.role}">${ROLE_LABEL[t.role]}</span>
        <span class="ctrl">
          <button class="btn small ghost" data-mv="-1" title="Move up">↑</button>
          <button class="btn small ghost" data-mv="1" title="Move down">↓</button>
          <button class="btn small ghost" data-rm title="Remove">✕</button>
        </span>
      </div>`;
    }).join('');
    box.innerHTML = `
      <div class="view-head" style="margin-bottom:0">
        <h2>${esc(currentSet.name)} <span class="muted">· ${tracks.length} tracks</span></h2>
        <div class="actions-row" style="margin:0">
          <button class="btn primary" id="set-save">Save set</button>
          <button class="btn" id="set-copy">Copy tracklist</button>
          <button class="btn" id="set-csv">Export CSV</button>
        </div>
      </div>
      <div class="energy-bar">${bars}</div>
      ${rows}`;
  }

  $('#build-set').addEventListener('click', buildSet);
  $('#set-output').addEventListener('click', async (e) => {
    if (!currentSet) return;
    const row = e.target.closest('.set-row');
    if (row) {
      const i = Number(row.dataset.i);
      const ids = currentSet.trackIds;
      const mv = e.target.closest('[data-mv]');
      if (mv) {
        const j = i + Number(mv.dataset.mv);
        if (j >= 0 && j < ids.length) [ids[i], ids[j]] = [ids[j], ids[i]];
        renderSet();
      } else if (e.target.closest('[data-rm]')) {
        ids.splice(i, 1);
        renderSet();
      }
      return;
    }
    const tracks = currentSet.trackIds.map((id) => Store.state.tracks.find((t) => t.id === id)).filter(Boolean);
    if (e.target.id === 'set-save') {
      Store.saveSet({ ...currentSet, trackIds: [...currentSet.trackIds] });
      renderSavedSets();
      toast('Set saved');
    }
    if (e.target.id === 'set-copy') {
      const text = `${currentSet.name}\n` + tracks.map((t, i) =>
        `${String(i + 1).padStart(2, '0')}. ${t.artist} - ${t.title}${t.bpm ? ` [${t.bpm} BPM` + (t.key ? ` ${t.key}` : '') + ']' : ''}`).join('\n');
      try { await navigator.clipboard.writeText(text); toast('Tracklist copied'); }
      catch { download(`${currentSet.name}.txt`, text); }
    }
    if (e.target.id === 'set-csv') {
      const rows = ['#,artist,title,role,bpm,key,energy'].concat(tracks.map((t, i) =>
        [i + 1, t.artist, t.title, t.role, t.bpm ?? '', t.key, t.energy ?? ''].map(csvCell).join(',')));
      download(`${currentSet.name}.csv`, rows.join('\n'), 'text/csv');
    }
  });

  function renderSavedSets() {
    const ul = $('#saved-sets');
    ul.innerHTML = Store.state.sets.map((s) => `
      <li data-id="${s.id}"><span><b>${esc(s.name)}</b><span class="sub">${s.trackIds.length} tracks · ${new Date(s.createdAt).toLocaleDateString()}</span></span>
      <span><button class="btn small" data-open>Open</button> <button class="btn small ghost" data-del>✕</button></span></li>`).join('')
      || '<li class="muted">No saved sets yet.</li>';
  }
  $('#saved-sets').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    const s = Store.state.sets.find((x) => x.id === li.dataset.id);
    if (e.target.closest('[data-open]')) {
      currentSet = { ...s, trackIds: [...s.trackIds] };
      $('#set-name').value = s.name;
      renderSet();
    }
    if (e.target.closest('[data-del]') && confirm(`Delete set “${s.name}”?`)) {
      Store.removeSet(s.id);
      renderSavedSets();
    }
  });

  // ---------- backup & sync ----------
  $('#backup-download').addEventListener('click', () => {
    download(`crate-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(Store.state, null, 2), 'application/json');
  });
  $('#backup-upload').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const mode = confirm('OK = merge the backup into your library\nCancel = replace your library with the backup');
      if (mode) toast(`Merged ${Store.merge(data)} new tracks`);
      else { Store.replaceAll(data); toast('Library restored'); }
      renderLibrary();
      renderDiscover();
    } catch (err) { toast(err.message); }
    e.target.value = '';
  });

  // Sync across devices (js/sync.js does the work; this is its panel).
  const gistStatus = (m) => { $('#gist-status').textContent = m; };
  const showSyncStatus = (st) => gistStatus(st.state === 'synced' ? `${st.message} Last checked ${st.at.toLocaleTimeString()}.` : st.message);
  window.addEventListener('crate-sync-status', (e) => showSyncStatus(e.detail));
  window.addEventListener('crate-sync-gist', (e) => { $('#gist-id').value = e.detail.id; });
  $('#gist-token').addEventListener('change', (e) => { CrateSync.setToken(e.target.value.trim()); CrateSync.start(); CrateSync.sync(); });
  $('#gist-id').addEventListener('change', (e) => { CrateSync.setGistId(e.target.value.trim()); CrateSync.sync(); });
  $('#gist-sync').addEventListener('click', async () => {
    CrateSync.setToken($('#gist-token').value.trim());
    CrateSync.setGistId($('#gist-id').value.trim());
    CrateSync.start();
    await CrateSync.sync();
    $('#gist-id').value = CrateSync.gistId;
  });
  $('#gist-forget').addEventListener('click', () => {
    CrateSync.setToken('');
    $('#gist-token').value = '';
    gistStatus('Token removed from this browser. Sync is off on this device.');
  });
  showSyncStatus(CrateSync.status);

  // ---------- player UI ----------
  const PROVIDER = { apple: 'Apple Music preview', deezer: 'Deezer preview', youtube: 'YouTube', spotify: 'Spotify' };
  const OPEN_LABEL = { apple: 'Apple Music', deezer: 'Deezer', youtube: 'YouTube', spotify: 'Spotify' };

  function syncPlayButtons() {
    const st = Player.state;
    $$('.play[data-key]').forEach((b) => {
      const mine = b.dataset.key === st.key;
      const s = mine ? st.status : 'stopped';
      b.dataset.state = s;
      b.setAttribute('aria-label', s === 'playing' ? 'Pause' : 'Play preview');
      b.closest(".card, .trow, .b-item, .sheet tr")?.classList.toggle('is-playing', mine && s !== 'stopped');
    });
  }

  function renderPlayer(st) {
    const box = $('#player');
    const on = st.status !== 'stopped' && st.track;
    box.hidden = !on;
    document.body.classList.toggle('has-player', !!on);
    syncPlayButtons();
    if (!on) return;
    const info = st.info;
    $('#pl-title').textContent = st.track.title;
    $('#pl-sub').innerHTML = `${artistLinks(st.track.artist)} · ${st.status === 'loading' ? 'finding preview…' : esc(PROVIDER[info?.provider] || '')}`;
    const art = $('#pl-art');
    art.hidden = !info?.art;
    if (info?.art && art.src !== info.art) art.src = info.art;
    $('#pl-toggle').dataset.state = st.status;
    const open = $('#pl-open');
    open.hidden = !info?.link;
    if (info?.link) { open.href = info.link; open.textContent = `Open in ${OPEN_LABEL[info.provider]}`; }
    $('#pl-progress').hidden = !info || info.provider === 'spotify';
    $('#pl-fill').style.width = `${Math.round((st.progress || 0) * 1000) / 10}%`;
  }
  $('#pl-art').addEventListener('error', (e) => { e.target.hidden = true; });
  Player.onChange(renderPlayer);
  $('#pl-toggle').addEventListener('click', () => {
    const st = Player.state;
    if (st.status === 'playing') Player.pause(); else if (st.status === 'paused') Player.resume();
  });
  $('#pl-close').addEventListener('click', () => Player.stop());
  // The song that's playing becomes the start of a Live path.
  $('#pl-live').addEventListener('click', () => {
    const t = Player.state.track;
    if (!t) return;
    Live.start(Store.findByFingerprint(t) || t);
    showView('live');
  });
  $('#pl-progress').addEventListener('click', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    Player.seek(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
  });
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || e.target.closest('input, textarea, select, button, [contenteditable]')) return;
    const st = Player.state;
    if (st.status === 'stopped') return;
    e.preventDefault();
    if (st.status === 'playing') Player.pause(); else Player.resume();
  });
  // keep the player above the phone tab bar
  function placePlayer() {
    const tabs = $('.tabs');
    const fixed = getComputedStyle(tabs).position === 'fixed';
    document.documentElement.style.setProperty('--tabs-h', fixed ? `${tabs.offsetHeight}px` : '0px');
  }
  window.addEventListener('resize', placePlayer);
  placePlayer();

  // ---------- connections ----------
  const S = Player.settings;
  function renderConnections() {
    $$('input[name=pv-source]').forEach((r) => { r.checked = r.value === S.source; });
    $('#yt-key').value = S.ytKey;
    $('#sp-client').value = S.spClientId;
    $('#sp-redirect').textContent = Player.Spotify.redirectUri();
    $('#yt-referrer').textContent = `${location.origin}/*`;
    const sp = Player.Spotify.connected;
    $('#sp-connected').hidden = !sp;
    $('#sp-setup').hidden = sp;
    $('#sp-name').textContent = Player.Spotify.name || 'your account';
    $('#sp-status').className = `status-dot ${sp ? 'on' : ''}`;
    $('#sp-status').textContent = sp ? 'connected' : 'not connected';
    $('#yt-status').className = `status-dot ${S.ytKey ? 'on' : ''}`;
    $('#yt-status').textContent = S.ytKey ? 'key saved' : 'not connected';
    $('#ai-key').value = Curator.key;
    $('#gsb-key').value = GetSong.key;
    $('#gsb-status').className = `status-dot ${GetSong.enabled ? 'on' : ''}`;
    $('#gsb-status').textContent = GetSong.enabled ? 'key saved' : 'not connected';
    $('#ai-status').className = `status-dot ${Curator.key ? 'on' : ''}`;
    $('#ai-status').textContent = Curator.key ? 'key saved' : 'not connected';
  }
  $('#ai-key').addEventListener('change', (e) => { Curator.key = e.target.value; renderConnections(); });
  $('#gsb-key').addEventListener('change', (e) => {
    GetSong.key = e.target.value;
    renderConnections();
    if (GetSong.enabled) { toast('GetSongBPM connected: looking up BPM and key for your library'); autoFill(); }
  });
  $$('input[name=pv-source]').forEach((r) => r.addEventListener('change', () => {
    if (r.value === 'youtube' && !S.ytKey) toast('Add a YouTube API key below to use YouTube');
    if (r.value === 'spotify' && !Player.Spotify.connected) toast('Connect Spotify below to use Spotify');
    S.source = r.value;
    Player.saveSettings();
    Player.stop();
  }));
  async function testYouTube() {
    const out = $('#yt-test-result');
    out.hidden = false; out.className = 'key-test small'; out.textContent = 'Testing…';
    const r = await Player.testYouTubeKey(S.ytKey);
    out.className = `key-test small ${r.ok ? 'good' : 'bad'}`;
    out.textContent = `${r.ok ? '✓' : '✕'} ${r.message}`;
    $('#yt-status').className = `status-dot ${r.ok ? 'on' : S.ytKey ? 'bad' : ''}`;
    $('#yt-status').textContent = r.ok ? 'working' : S.ytKey ? 'not working' : 'not connected';
  }
  $('#yt-key').addEventListener('change', (e) => {
    S.ytKey = e.target.value.trim(); Player.saveSettings(); Player.clearCache(); renderConnections();
    if (S.ytKey) testYouTube(); else $('#yt-test-result').hidden = true;
  });
  $('#yt-test').addEventListener('click', testYouTube);
  $('#sp-client').addEventListener('change', (e) => { S.spClientId = e.target.value.trim(); Player.saveSettings(); });
  $('#sp-copy-redirect').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(Player.Spotify.redirectUri()); toast('Redirect URI copied'); } catch { toast('Copy failed: select the text and copy it'); }
  });
  $('#sp-connect').addEventListener('click', () => {
    S.spClientId = $('#sp-client').value.trim();
    Player.saveSettings();
    Player.Spotify.connect().catch((e) => toast(e.message));
  });
  $('#sp-disconnect').addEventListener('click', () => {
    Player.Spotify.disconnect();
    if (S.source === 'spotify') { S.source = 'auto'; Player.saveSettings(); }
    renderConnections();
    toast('Spotify disconnected');
  });
  $('#sp-mirror').addEventListener('click', async (e) => {
    const tracks = Store.state.tracks;
    const status = $('#sp-mirror-status');
    if (!tracks.length) { status.textContent = 'Your library is empty.'; return; }
    e.target.disabled = true;
    try {
      const r = await Player.Spotify.mirror(tracks, (m) => { status.textContent = m; });
      status.innerHTML = `Added ${r.added} new track${r.added === 1 ? '' : 's'} to <a href="${esc(r.url)}" target="_blank" rel="noopener">Crate Library</a> on Spotify.`
        + (r.missing.length ? ` Not found on Spotify: ${esc(r.missing.join('; '))}.` : '');
    } catch (err) { status.textContent = err.message; }
    e.target.disabled = false;
  });

  // ---------- boot ----------
  function updateCount() { $('#lib-count').textContent = Store.state.tracks.length; }
  Store.onChange(updateCount);
  // Backups and Gist pulls can bring in crates: keep the dropdown current.
  let crateCount = (Store.state.crates || []).length;
  Store.onChange(() => {
    const n = (Store.state.crates || []).length;
    if (n !== crateCount) { crateCount = n; renderCrateSelect($('#drop-select').value); }
  });
  // Sync across devices. Every change is sent to the Gist a few seconds later (the morning agent reads
  // followed artists from there too), and changes from other devices are read back in here.
  Store.onChange(() => CrateSync.changed());
  CrateSync.setMerger((local, remote) => {
    const data = JSON.parse(remote);
    const s = Store.state;
    // A device with nothing saved yet just takes the synced library, as it is.
    if (!s.tracks.length && !s.sets.length && !(s.crates || []).length && !(s.follows || []).length && !(s.savedMixes || []).length && !Object.keys(s.mixRatings || {}).length && !(s.mashups || []).length) return remote;
    // Both sides changed: keep this device's edits and add what only the other device has.
    Store.merge(data);
    return localStorage.getItem('crate.v1');
  });
  const refreshAll = () => {
    renderLibrary();
    renderDiscover();
    renderSavedSets();
    renderCrateSelect($('#drop-select').value);
    if (mixStarted && mix.open && !$('#mix-detail').hidden) renderMixDetail();
  };
  window.addEventListener('crate-sync', (e) => {
    if (!e.detail.files.includes(CrateSync.LIB)) return;
    Store.reload();
    refreshAll();
    toast('Updated with changes from your other devices');
  });
  // The app open in another tab of this browser saved: read it in so the two tabs don't overwrite each other.
  window.addEventListener('storage', (e) => {
    if (e.key !== 'crate.v1') return;
    Store.reload();
    refreshAll();
  });
  // The 💡 bubble for mashup ideas, on every tab. "This set" fills in the set you're watching or reading.
  Mashups.init({
    toast,
    afterRender: syncPlayButtons,
    showAll: () => { showView('mashups'); window.scrollTo(0, 0); },
    context: () => {
      const label = (m) => m && { title: m.title || [m.dj, m.event].filter(Boolean).join(' @ '), url: m.url || '' };
      if (Watch.set && $('#view-watch')?.classList.contains('active')) return label(Watch.set);
      if (mixStarted && mix.open && $('#view-mixes').classList.contains('active') && !$('#mix-detail').hidden) return label(mix.open);
      return null;
    },
  });
  Live.init({ toast, afterRender: syncPlayButtons });
  // Links between pages, e.g. "Live" on the mashup ideas page.
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-goto]');
    if (!a) return;
    e.preventDefault();
    showView(a.dataset.goto);
  });
  CrateSync.start();
  updateCount();
  loadIndex();
  renderConnections();
  Player.Spotify.handleRedirect().then((r) => {
    if (!r) return;
    toast(r.message);
    renderConnections();
    showView('sync');
  });
  const start = location.hash.slice(1);
  if (['discover', 'ask', 'feed', 'mixes', 'library', 'live', 'mashups', 'builder', 'sync'].includes(start)) showView(start);
  else if (start.startsWith('watch/')) openWatchFromHash();
  // Fill in info for saved tracks that haven't been looked up yet.
  setTimeout(() => autoFill(), 1500);
  // Once a day, check followed artists for new releases in the background.
  updateFeedBadge();
  if ((Store.state.follows || []).length && Feed.stale) refreshFeed();
})();
