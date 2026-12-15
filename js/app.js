// Crate: discovery, library and set builder UI.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ROLE_LABEL = { anthem: 'Anthem', groover: 'Groover', other: 'Other' };

  let drop = null;
  let discoverFilter = { role: 'all', tag: null, q: '' };
  let libFilter = { role: 'all', q: '', need: false, sort: 'added' };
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
  async function loadIndex() {
    try {
      const idx = await (await fetch('data/index.json', { cache: 'no-cache' })).json();
      const sel = $('#drop-select');
      sel.innerHTML = idx.drops.slice().reverse()
        .map((d) => `<option value="${esc(d.file)}">${esc(d.id)}: ${esc(d.title)}</option>`).join('');
      sel.addEventListener('change', () => loadDrop(sel.value));
      if (idx.drops.length) await loadDrop(sel.value);
    } catch (e) {
      $('#drop-title').textContent = 'Could not load crates';
      $('#drop-summary').textContent = 'Open this site over http(s), e.g. GitHub Pages or `python3 -m http.server`, not as a file:// page.';
    }
  }

  async function loadDrop(file) {
    drop = await (await fetch(file, { cache: 'no-cache' })).json();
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
        <div class="title">${esc(t.title)}</div>
        <div class="artist">${esc(t.artist)}</div>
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
  }

  $('#discover-grid').addEventListener('click', (e) => {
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

  // ---------- library ----------
  function filteredLibrary() {
    const q = libFilter.q.toLowerCase();
    let list = Store.state.tracks.filter((t) => {
      if (libFilter.role !== 'all' && t.role !== libFilter.role) return false;
      if (libFilter.need && t.owned) return false;
      if (q && !`${t.title} ${t.artist} ${t.tags.join(' ')} ${t.notes} ${t.genre}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const by = {
      bpm: (a, b) => (a.bpm ?? 999) - (b.bpm ?? 999),
      key: (a, b) => Camelot.sortValue(a.key) - Camelot.sortValue(b.key),
      energy: (a, b) => (b.energy ?? -1) - (a.energy ?? -1),
      rating: (a, b) => (b.rating || 0) - (a.rating || 0),
      artist: (a, b) => a.artist.localeCompare(b.artist),
    }[libFilter.sort];
    if (by) list = list.slice().sort(by);
    return list;
  }

  function stars(n) {
    return [1, 2, 3, 4, 5].map((i) => `<span data-star="${i}" class="${i <= n ? 'on' : ''}">★</span>`).join('');
  }

  function renderLibrary() {
    const list = filteredLibrary();
    $('#library-empty').hidden = Store.state.tracks.length > 0;
    $('#library-table tbody').innerHTML = list.map((t) => `
      <tr data-id="${t.id}">
        <td class="c-track"><div class="t-title">${esc(t.title)}</div><div class="t-artist">${esc(t.artist)}${t.genre ? ' · ' + esc(t.genre) : ''}</div></td>
        <td data-label="Role"><select class="cell" data-field="role">
          ${Object.entries(ROLE_LABEL).map(([v, l]) => `<option value="${v}" ${t.role === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></td>
        <td data-label="BPM"><input class="cell" data-field="bpm" type="number" step="0.1" value="${t.bpm ?? ''}" placeholder="—"></td>
        <td data-label="Key"><input class="cell" data-field="key" value="${esc(t.key)}" placeholder="8A"></td>
        <td data-label="Energy"><input class="cell" data-field="energy" type="number" min="1" max="10" value="${t.energy ?? ''}" placeholder="—"></td>
        <td data-label="Rating"><span class="stars" data-field="rating">${stars(t.rating || 0)}</span></td>
        <td data-label="In RB"><input type="checkbox" data-field="owned" ${t.owned ? 'checked' : ''}></td>
        <td class="c-notes${!t.tags.length && !t.notes ? ' is-empty' : ''}"><div class="t-notes">${t.tags.map((g) => '#' + esc(g)).join(' ')}${t.notes ? '<br>' + esc(t.notes) : ''}</div></td>
        <td class="c-actions">
          <button class="btn small" data-act="edit">Edit</button>
          <button class="btn small ghost" data-act="del" title="Remove">✕</button>
        </td>
      </tr>`).join('');
  }

  const tbody = $('#library-table tbody');
  tbody.addEventListener('change', (e) => {
    const row = e.target.closest('tr');
    const field = e.target.dataset.field;
    if (!row || !field) return;
    let v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (['bpm', 'energy'].includes(field)) v = v === '' ? null : Number(v);
    Store.updateTrack(row.dataset.id, { [field]: v });
    if (field === 'key') e.target.value = Store.state.tracks.find((t) => t.id === row.dataset.id).key;
  });
  tbody.addEventListener('click', (e) => {
    const row = e.target.closest('tr');
    if (!row) return;
    const id = row.dataset.id;
    const star = e.target.closest('[data-star]');
    if (star) {
      const t = Store.state.tracks.find((x) => x.id === id);
      const n = Number(star.dataset.star);
      Store.updateTrack(id, { rating: t.rating === n ? 0 : n });
      renderLibrary();
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'del') {
      const t = Store.state.tracks.find((x) => x.id === id);
      if (confirm(`Remove “${t.title}” from your library?`)) { Store.removeTrack(id); renderLibrary(); }
    }
    if (act === 'edit') openTrackDialog(id);
  });

  $$('#view-library .chip').forEach((chip) => chip.addEventListener('click', () => {
    $$('#view-library .chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    libFilter.role = chip.dataset.librole;
    renderLibrary();
  }));
  $('#library-search').addEventListener('input', (e) => { libFilter.q = e.target.value; renderLibrary(); });
  $('#library-sort').addEventListener('change', (e) => { libFilter.sort = e.target.value; renderLibrary(); });
  $('#lib-need').addEventListener('change', (e) => { libFilter.need = e.target.checked; renderLibrary(); });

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
    dlg.returnValue = '';
    dlg.showModal();
  }
  $('#add-track-btn').addEventListener('click', () => openTrackDialog());
  dlg.addEventListener('close', () => {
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

  // ---------- boot ----------
  function updateCount() { $('#lib-count').textContent = Store.state.tracks.length; }
  Store.onChange(updateCount);
  updateCount();
  loadIndex();
  const start = location.hash.slice(1);
  if (['discover', 'library', 'builder', 'sync'].includes(start)) showView(start);
})();
