// Crate: discovery, library and set builder UI.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ROLE_LABEL = { anthem: 'Anthem', groover: 'Groover', other: 'Other' };

  let drop = null;
  let discoverFilter = { role: 'all', tag: null, q: '' };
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
    $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
    if (name === 'library') renderLibrary();
    if (name === 'builder') renderSavedSets();
    if (name === 'sync') { $('#gist-id').value = Store.gist.id; $('#gist-token').value = Store.gist.token; }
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
    const items = drop.tracks.filter((t) => {
      if (discoverFilter.role !== 'all' && t.role !== discoverFilter.role) return false;
      if (discoverFilter.tag && !(t.tags || []).includes(discoverFilter.tag)) return false;
      if (q && !`${t.title} ${t.artist} ${(t.tags || []).join(' ')} ${t.genre}`.toLowerCase().includes(q)) return false;
      return true;
    });
    $('#discover-grid').innerHTML = items.map((t, i) => {
      const saved = !!Store.findByFingerprint(t);
      const idx = drop.tracks.indexOf(t);
      return `
      <article class="card ${esc(t.role)}">
        <button class="save ${saved ? 'saved' : ''}" data-idx="${idx}" title="${saved ? 'In your library' : 'Save to library'}">${saved ? '♥' : '♡'}</button>
        <div class="card-head">
          <button class="play" data-play="${idx}" data-key="${esc(Player.keyOf(t))}" aria-label="Play preview"></button>
          <div class="card-name"><div class="title">${esc(t.title)}</div><div class="artist">${esc(t.artist)}</div></div>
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
    }).join('') || '<p class="empty">No tracks match.</p>';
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
    if (existing) {
      Store.removeTrack(existing.id);
      toast(`Removed “${t.title}”`);
    } else {
      Store.addTrack(t);
      toast(`Saved “${t.title}” to library`);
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

  function trackRows(list) {
    if (!list.length) return '<p class="empty">No tracks found.</p>';
    return `<div class="tlist">${list.map((t) => {
      const i = cat.items.push(t) - 1;
      const saved = !!Store.findByFingerprint(t);
      const sub = t.ytId ? `${esc(t.artist)}${t.channel && t.channel !== t.artist ? ` · <span class="muted">${esc(t.channel)}</span>` : ''}`
        : `${esc(t.artist)}${t.album ? ` · ${esc(t.album)}` : ''}`;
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
    }).join('')}</div>`;
  }

  function ytSection(q, label) {
    const y = cat.yt;
    const head = `<h2>On YouTube <span class="muted small">remixes, edits, bootlegs, live sets</span></h2>`;
    const links = `<div class="links">
      <a href="https://www.youtube.com/results?search_query=${encodeURIComponent(q)}" target="_blank" rel="noopener">Search YouTube ↗</a>
      <a href="https://soundcloud.com/search?q=${encodeURIComponent(q)}" target="_blank" rel="noopener">Search SoundCloud ↗</a></div>`;
    if (!Player.settings.ytKey) {
      return `<div class="cat-sec">${head}<p class="muted small">Add a free YouTube API key in <a href="#sync" data-go="sync">Connect</a> to search YouTube right here. Without a key you can still paste any YouTube link into the search bar to play and save it.</p>${links}</div>`;
    }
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
          <a href="${esc(p.artist.link)}" target="_blank" rel="noopener">Deezer ↗</a></p></div></div>
          <div class="cat-sec"><h2>Top tracks</h2>${trackRows(p.tracks)}</div>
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
      } catch (e) {
        if (seq !== cat.seq) return;
        cat.view = 'error';
        cat.error = e.message;
      }
      renderCatalog();
    }
    if (youtube && Player.settings.ytKey) searchYouTube(q);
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

  async function openArtist(id) {
    cat.view = 'artist';
    cat.artistPage = { artist: null, tracks: [] };
    renderCatalog();
    $('#catalog').scrollIntoView({ block: 'start', behavior: 'smooth' });
    try {
      const p = await Catalog.artistTop(id);
      if (cat.view !== 'artist') return;
      cat.artistPage = p;
    } catch (e) {
      cat.view = 'error';
      cat.error = e.message;
    }
    renderCatalog();
  }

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
    const yb = e.target.closest('[data-yt]');
    if (yb) { searchYouTube(yb.dataset.yt); return; }
    const row = e.target.closest('.trow');
    if (!row) return;
    const t = cat.items[Number(row.dataset.ci)];
    if (e.target.closest('.play')) { Player.toggle(t).catch((err) => toast(err.message)); return; }
    const sv = e.target.closest('.tsave');
    if (sv) {
      const existing = Store.findByFingerprint(t);
      if (existing) { Store.removeTrack(existing.id); toast(`Removed “${t.title}”`); }
      else { Store.addTrack(t); toast(`Saved “${t.title}” to library`); }
      sv.classList.toggle('saved', !existing);
      sv.textContent = existing ? '♡' : '♥';
      renderDiscover();
    }
  });

  // ---------- library (spreadsheet) ----------
  function filteredLibrary() {
    const q = libFilter.q.toLowerCase();
    let list = Store.state.tracks.filter((t) => !q || `${t.title} ${t.artist}`.toLowerCase().includes(q));
    const by = {
      added: (a, b) => (a.addedAt || '').localeCompare(b.addedAt || ''),
      title: (a, b) => a.title.localeCompare(b.title),
      artist: (a, b) => a.artist.localeCompare(b.artist),
      bpm: (a, b) => (a.bpm ?? 1e9) - (b.bpm ?? 1e9),
      key: (a, b) => (Camelot.toName(a.key) || '~').localeCompare(Camelot.toName(b.key) || '~'),
      camelot: (a, b) => Camelot.sortValue(a.key) - Camelot.sortValue(b.key),
    }[libFilter.col];
    list = list.slice().sort(by);
    if (libFilter.dir < 0) list.reverse();
    return list;
  }

  function renderLibrary() {
    const all = Store.state.tracks;
    const list = filteredLibrary();
    const order = all.slice().sort((a, b) => (a.addedAt || '').localeCompare(b.addedAt || ''));
    $('#library-empty').hidden = all.length > 0;
    $('#lib-total').textContent = all.length ? `${list.length === all.length ? '' : list.length + ' of '}${all.length} tracks` : '';
    $$('#library-table th').forEach((th) => {
      const on = th.dataset.sort === libFilter.col;
      th.classList.toggle('sorted', on);
      th.dataset.dir = on ? (libFilter.dir > 0 ? '\u25B2' : '\u25BC') : '';
    });
    $('#library-table tbody').innerHTML = list.map((t) => {
      const valid = !!Camelot.parse(t.key);
      return `
      <tr data-id="${t.id}">
        <td class="num">${order.indexOf(t) + 1}</td>
        <td class="title"><button class="link" data-act="edit">${esc(t.title)}</button><span class="sub">${esc(t.artist)}</span></td>
        <td class="artist">${esc(t.artist)}</td>
        <td class="r"><input class="cell" data-field="bpm" inputmode="decimal" value="${t.bpm ?? ''}" aria-label="BPM"></td>
        <td><input class="cell${t.key && !valid ? ' bad' : ''}" data-field="keyname" value="${esc(valid ? Camelot.toName(t.key) : t.key)}" aria-label="Key"></td>
        <td><input class="cell" data-field="key" value="${esc(valid ? t.key : '')}" aria-label="Camelot"></td>
      </tr>`;
    }).join('');
  }

  const tbody = $('#library-table tbody');
  tbody.addEventListener('change', (e) => {
    const row = e.target.closest('tr');
    const field = e.target.dataset.field;
    if (!row || !field) return;
    const id = row.dataset.id;
    const v = e.target.value.trim();
    if (field === 'bpm') {
      const n = parseFloat(v.replace(',', '.'));
      Store.updateTrack(id, { bpm: Number.isFinite(n) ? n : null });
      e.target.value = Number.isFinite(n) ? n : '';
      return;
    }
    // Key and Camelot both store the Camelot code; refresh the sibling cell.
    Store.updateTrack(id, { key: v });
    const t = Store.state.tracks.find((x) => x.id === id);
    const valid = !!Camelot.parse(t.key);
    const nameCell = row.querySelector('[data-field=keyname]');
    row.querySelector('[data-field=key]').value = valid ? t.key : '';
    nameCell.value = valid ? Camelot.toName(t.key) : v;
    nameCell.classList.toggle('bad', !!v && !valid);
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
    if (row && e.target.closest('[data-act=edit]')) openTrackDialog(row.dataset.id);
  });

  $$('#library-table th').forEach((th) => th.addEventListener('click', () => {
    const col = th.dataset.sort;
    if (libFilter.col === col) libFilter.dir *= -1;
    else { libFilter.col = col; libFilter.dir = col === 'added' ? -1 : 1; }
    renderLibrary();
  }));
  $('#library-search').addEventListener('input', (e) => { libFilter.q = e.target.value; renderLibrary(); });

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
      bpm: f.bpm.value ? Number(f.bpm.value) : null,
      key: f.key.value.trim(),
      energy: f.energy.value ? Number(f.energy.value) : null,
      rating: f.rating.value ? Number(f.rating.value) : 0,
      tags: f.tags.value.split(',').map((s) => s.trim()).filter(Boolean),
      notes: f.notes.value.trim(),
      owned: f.owned.checked,
    };
    if (editingId) Store.updateTrack(editingId, data);
    else {
      if (Store.findByFingerprint(data)) toast('That track is already in your library');
      Store.addTrack(data);
    }
    renderLibrary();
    renderDiscover();
  });

  $('#export-csv').addEventListener('click', () => {
    const cols = ['artist', 'title', 'role', 'genre', 'bpm', 'key', 'energy', 'rating', 'owned', 'tags', 'notes', 'source'];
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

  function buildSet() {
    const len = Math.max(3, Number($('#set-length').value) || 16);
    const every = Math.max(1, Number($('#set-every').value) || 3);
    const maxJump = Number($('#set-bpm-jump').value) || 4;
    const startAnthem = $('#set-start').value === 'anthem';
    const ownedOnly = $('#set-owned').checked;

    const pool = Store.state.tracks.filter((t) => !ownedOnly || t.owned);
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
        <span><b>${esc(t.title)}</b> <span class="muted">· ${esc(t.artist)}</span>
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

  const gistStatus = (m) => { $('#gist-status').textContent = m; };
  $('#gist-token').addEventListener('change', (e) => { Store.gist.token = e.target.value.trim(); });
  $('#gist-id').addEventListener('change', (e) => { Store.gist.id = e.target.value.trim(); });
  $('#gist-push').addEventListener('click', async () => {
    Store.gist.token = $('#gist-token').value.trim();
    Store.gist.id = $('#gist-id').value.trim();
    gistStatus('Pushing…');
    try {
      const id = await Store.gist.push();
      $('#gist-id').value = id;
      gistStatus(`Pushed ${Store.state.tracks.length} tracks to gist ${id} at ${new Date().toLocaleTimeString()}. Save this Gist ID to use on other computers.`);
    } catch (err) { gistStatus(err.message); }
  });
  $('#gist-pull').addEventListener('click', async () => {
    Store.gist.token = $('#gist-token').value.trim();
    Store.gist.id = $('#gist-id').value.trim();
    gistStatus('Pulling…');
    try {
      const data = await Store.gist.pull();
      const added = Store.merge(data);
      gistStatus(`Pulled from gist. ${added} new tracks merged in.`);
      renderLibrary();
      renderDiscover();
    } catch (err) { gistStatus(err.message); }
  });
  $('#gist-forget').addEventListener('click', () => {
    Store.gist.token = '';
    $('#gist-token').value = '';
    gistStatus('Token removed from this browser.');
  });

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
      b.closest(".card, .trow")?.classList.toggle('is-playing', mine && s !== 'stopped');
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
    $('#pl-sub').textContent = st.status === 'loading' ? `${st.track.artist} · finding preview…` : `${st.track.artist} · ${PROVIDER[info?.provider] || ''}`;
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
    $('#ai-status').className = `status-dot ${Curator.key ? 'on' : ''}`;
    $('#ai-status').textContent = Curator.key ? 'key saved' : 'not connected';
  }
  $('#ai-key').addEventListener('change', (e) => { Curator.key = e.target.value; renderConnections(); });
  $$('input[name=pv-source]').forEach((r) => r.addEventListener('change', () => {
    if (r.value === 'youtube' && !S.ytKey) toast('Add a YouTube API key below to use YouTube');
    if (r.value === 'spotify' && !Player.Spotify.connected) toast('Connect Spotify below to use Spotify');
    S.source = r.value;
    Player.saveSettings();
    Player.stop();
  }));
  $('#yt-key').addEventListener('change', (e) => { S.ytKey = e.target.value.trim(); Player.saveSettings(); renderConnections(); });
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
  if (['discover', 'library', 'builder', 'sync'].includes(start)) showView(start);
})();
