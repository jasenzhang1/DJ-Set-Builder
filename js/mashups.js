// The 💡 bubble: a notepad for mashup ideas, always one tap away on every tab.
// Jot down two or more songs, a note on how they'd fit, and where you heard it. Saved in the library, so it syncs.
const Mashups = (() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DRAFT = 'crate.mashDraft'; // what you're typing survives closing the bubble or reloading

  let opts = { toast: () => {}, context: () => null, afterRender: () => {}, showAll: () => {} };
  let editing = null; // id of the idea in the form, or null for a new one
  let q = '';

  // "Artist - Title" or "Artist – Title" into parts; anything else is kept as the title.
  function parseSong(text) {
    const s = text.trim();
    const m = s.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    return m ? { artist: m[1].trim(), title: m[2].trim() } : { artist: '', title: s };
  }
  const songText = (s) => (s.artist ? `${s.artist} – ${s.title}` : s.title);

  // ---------- the bubble and its panel ----------
  const fab = document.createElement('button');
  fab.id = 'mash-fab';
  fab.className = 'mash-fab';
  fab.type = 'button';
  fab.title = 'Mashup ideas';
  fab.setAttribute('aria-label', 'Mashup ideas');
  fab.setAttribute('aria-expanded', 'false');
  fab.innerHTML = '<span aria-hidden="true">💡</span><span class="mash-count" hidden></span>';

  const panel = document.createElement('section');
  panel.id = 'mash-panel';
  panel.className = 'mash-panel';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Mashup ideas');
  panel.innerHTML = `
    <div class="mash-head"><b>Mashup ideas</b><button type="button" class="btn ghost small" data-mash-close aria-label="Close">✕</button></div>
    <form class="mash-form" autocomplete="off">
      <div class="mash-songs"></div>
      <div class="mash-row">
        <button type="button" class="btn ghost small" data-mash-addsong>+ Another song</button>
        <button type="button" class="btn ghost small" data-mash-now hidden>♪ Add what's playing</button>
      </div>
      <textarea name="note" rows="2" placeholder="How it fits: acapella of A over B's drop, swap at the breakdown, 126 BPM…" aria-label="Note"></textarea>
      <div class="mash-source">
        <input name="source" placeholder="Heard it in… (a set, a video, a link)" aria-label="Where you heard it">
        <button type="button" class="btn ghost small" data-mash-here hidden>This set</button>
      </div>
      <div class="mash-row end">
        <button type="button" class="btn ghost small" data-mash-cancel hidden>Cancel edit</button>
        <button class="btn primary small" type="submit">Save idea</button>
      </div>
    </form>
    <div class="mash-foot small"><span class="muted" data-mash-saved></span><button type="button" class="link" data-mash-all>See all ideas →</button></div>
    <datalist id="mash-lib"></datalist>`;

  const form = $('.mash-form', panel);
  const songsBox = $('.mash-songs', panel);

  function songInput(value = '', i = 0) {
    const row = document.createElement('div');
    row.className = 'mash-song';
    row.innerHTML = `<span class="mash-x">${i ? '×' : ''}</span><input list="mash-lib" placeholder="Artist – Title" aria-label="Song ${i + 1}" value="${esc(value)}">`
      + (i > 1 ? '<button type="button" class="btn ghost small" data-mash-rmsong aria-label="Remove this song">−</button>' : '');
    return row;
  }
  function setSongs(values) {
    const v = values.length >= 2 ? values : [...values, '', ''].slice(0, 2);
    songsBox.replaceChildren(...v.map((x, i) => songInput(x, i)));
  }
  const songInputs = () => [...songsBox.querySelectorAll('input')];

  // Library songs as suggestions while typing. Filled when the bubble opens.
  function fillSuggestions() {
    const seen = new Set();
    const opts = [];
    for (const t of Store.state.tracks) {
      const s = songText({ artist: t.artist, title: t.title });
      if (!t.title || seen.has(s)) continue;
      seen.add(s);
      opts.push(`<option value="${esc(s)}">`);
      if (opts.length >= 4000) break;
    }
    $('#mash-lib', panel).innerHTML = opts.join('');
  }

  // ---------- draft ----------
  function readForm() {
    return { songs: songInputs().map((i) => i.value), note: form.note.value, source: form.source.value, editing };
  }
  function saveDraft() {
    const d = readForm();
    if (!d.editing && !d.songs.some((s) => s.trim()) && !d.note.trim() && !d.source.trim()) localStorage.removeItem(DRAFT);
    else localStorage.setItem(DRAFT, JSON.stringify(d));
  }
  function loadDraft() {
    try { return JSON.parse(localStorage.getItem(DRAFT)); } catch { return null; }
  }
  function resetForm() {
    editing = null;
    setSongs([]);
    form.note.value = '';
    form.source.value = '';
    form.dataset.url = '';
    localStorage.removeItem(DRAFT);
    updateFormButtons();
  }

  function updateFormButtons() {
    $('[data-mash-cancel]', panel).hidden = !editing;
    $('[type=submit]', panel).textContent = editing ? 'Save changes' : 'Save idea';
    const st = Player.state;
    $('[data-mash-now]', panel).hidden = !(st.status !== 'stopped' && st.track);
    const here = opts.context();
    const btn = $('[data-mash-here]', panel);
    btn.hidden = !here;
    if (here) btn.title = `Fill in “${here.title}”`;
  }

  // ---------- list ----------
  function matches(m) {
    if (!q) return true;
    const hay = [...m.songs.map(songText), m.note, m.source?.title].join(' ').toLowerCase();
    return q.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
  }
  function render() {
    const all = Store.mashups();
    const count = $('.mash-count', fab);
    count.hidden = !all.length;
    count.textContent = all.length;
    $('[data-mash-saved]', panel).textContent = all.length ? `${all.length} idea${all.length === 1 ? '' : 's'} saved` : '';
    $('[data-mash-all]', panel).hidden = !all.length;
    // The full list lives on its own page (#mashups); the bubble stays a small notepad.
    const view = document.getElementById('view-mashups');
    if (!view?.classList.contains('active')) return;
    $('.mash-viewhead .muted', view).textContent = all.length ? `${all.length} idea${all.length === 1 ? '' : 's'}` : '';
    const shown = all.filter(matches);
    $('.mash-list', view).innerHTML = shown.map((m) => {
      const songs = m.songs.map((s) => `
        <li class="mash-track"><button class="play" data-key="${esc(Player.keyOf(s))}" data-mash-play aria-label="Play preview"></button>
          <span><b>${esc(s.title)}</b>${s.artist ? ` <span class="muted">${esc(s.artist)}</span>` : ''}</span></li>`).join('');
      const src = m.source?.title
        ? (m.source.url ? `<a href="${esc(m.source.url)}" target="_blank" rel="noopener">${esc(m.source.title)}</a>` : esc(m.source.title))
        : '';
      const yt = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${m.songs.map((s) => s.title).join(' ')} mashup`)}`;
      return `<li class="mash-item${m.tried ? ' tried' : ''}" data-id="${esc(m.id)}">
        <ul class="mash-tracks">${songs}</ul>
        ${m.note ? `<p class="mash-note">${esc(m.note)}</p>` : ''}
        <div class="mash-meta muted small">
          <span>${src ? `${src} · ` : ''}${new Date(m.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</span>
          <span class="mash-acts">
            <button type="button" class="link" data-mash-tried title="Mark whether you've tried it in a mix">${m.tried ? '✓ Tried' : 'Tried?'}</button>
            <a href="${esc(yt)}" target="_blank" rel="noopener" title="See if someone has already made this mashup">Done before?</a>
            <button type="button" class="link" data-mash-edit>Edit</button>
            <button type="button" class="link danger" data-mash-del>Delete</button>
          </span>
        </div></li>`;
    }).join('') || `<li class="muted small mash-empty">${all.length ? 'No ideas match that search.' : 'No ideas yet. Tap the 💡 bubble the next time two songs click in your head.'}</li>`;
    opts.afterRender();
  }

  // ---------- open / close ----------
  // prefill: songs ("Artist – Title") to put in the empty song boxes, e.g. the song on in Live.
  function open(prefill = []) {
    panel.hidden = false;
    fab.classList.add('open');
    fab.setAttribute('aria-expanded', 'true');
    fillSuggestions();
    const d = loadDraft();
    if (d && !songInputs().some((i) => i.value)) {
      editing = d.editing && Store.mashups().some((m) => m.id === d.editing) ? d.editing : null;
      setSongs(d.songs || []);
      form.note.value = d.note || '';
      form.source.value = d.source || '';
    }
    for (const s of Array.isArray(prefill) ? prefill : []) {
      if (songInputs().some((i) => i.value.trim().toLowerCase() === s.toLowerCase())) continue;
      let input = songInputs().find((i) => !i.value.trim());
      if (!input) { songsBox.append(songInput('', songInputs().length)); input = songInputs().at(-1); }
      input.value = s;
    }
    if (prefill.length) saveDraft();
    updateFormButtons();
    render();
    (songInputs().find((i) => !i.value) || songInputs()[0]).focus();
  }
  function close() {
    saveDraft();
    panel.hidden = true;
    fab.classList.remove('open');
    fab.setAttribute('aria-expanded', 'false');
  }
  const toggle = () => (panel.hidden ? open() : close());

  fab.addEventListener('click', () => toggle());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden && !document.querySelector('dialog[open]')) { close(); fab.focus(); }
  });
  // Tapping elsewhere closes it; your typing is kept as a draft.
  document.addEventListener('pointerdown', (e) => {
    if (!panel.hidden && !panel.contains(e.target) && !fab.contains(e.target) && !e.target.closest('#player')) close();
  });

  // ---------- form ----------
  form.addEventListener('input', saveDraft);
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const songs = songInputs().map((i) => i.value.trim()).filter(Boolean).map(parseSong);
    if (songs.length < 2) {
      opts.toast('Add at least two songs');
      songInputs().find((i) => !i.value.trim())?.focus();
      return;
    }
    const title = form.source.value.trim();
    const url = /^https?:\/\//i.test(title) ? title : (form.dataset.url && title === form.dataset.title ? form.dataset.url : '');
    const prev = editing && Store.mashups().find((m) => m.id === editing);
    Store.saveMashup({
      ...(editing ? { id: editing } : {}),
      songs,
      note: form.note.value.trim(),
      source: title ? { title, url: url || (prev?.source?.title === title ? prev.source.url || '' : '') } : null,
    });
    opts.toast(editing ? 'Idea updated' : 'Mashup idea saved 💡');
    resetForm();
    render();
    songInputs()[0].focus();
  });

  panel.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.matches('[data-mash-close]')) { close(); fab.focus(); return; }
    if (b.matches('[data-mash-addsong]')) {
      const n = songInputs().length;
      songsBox.append(songInput('', n));
      songInputs()[n].focus();
      return;
    }
    if (b.matches('[data-mash-rmsong]')) {
      const vals = songInputs().filter((i) => i.closest('.mash-song') !== b.closest('.mash-song')).map((i) => i.value);
      setSongs(vals);
      saveDraft();
      return;
    }
    if (b.matches('[data-mash-now]')) {
      const t = Player.state.track;
      if (!t) return;
      const text = songText({ artist: t.artist, title: t.title });
      let input = songInputs().find((i) => !i.value.trim());
      if (!input) { songsBox.append(songInput('', songInputs().length)); input = songInputs().at(-1); }
      input.value = text;
      saveDraft();
      return;
    }
    if (b.matches('[data-mash-here]')) {
      const here = opts.context();
      if (!here) return;
      form.source.value = here.title;
      form.dataset.title = here.title;
      form.dataset.url = here.url || '';
      saveDraft();
      return;
    }
    if (b.matches('[data-mash-cancel]')) { resetForm(); return; }
    if (b.matches('[data-mash-all]')) { close(); opts.showAll(); }
  });

  // Buttons on an idea in the full list.
  function itemClick(e) {
    const b = e.target.closest('button');
    if (!b) return;
    const item = b.closest('.mash-item');
    const m = item && Store.mashups().find((x) => x.id === item.dataset.id);
    if (!m) return;
    if (b.matches('[data-mash-play]')) {
      const i = [...item.querySelectorAll('[data-mash-play]')].indexOf(b);
      Player.toggle(m.songs[i]).catch((err) => opts.toast(err.message));
    } else if (b.matches('[data-mash-tried]')) {
      Store.saveMashup({ id: m.id, tried: !m.tried });
      render();
    } else if (b.matches('[data-mash-edit]')) {
      // Edit in the bubble.
      editing = m.id;
      setSongs(m.songs.map(songText));
      form.note.value = m.note || '';
      form.source.value = m.source?.title || '';
      form.dataset.title = m.source?.title || '';
      form.dataset.url = m.source?.url || '';
      saveDraft();
      open();
      songInputs()[0].focus();
    } else if (b.matches('[data-mash-del]')) {
      if (!confirm(`Delete this idea?\n\n${m.songs.map(songText).join('\n× ')}`)) return;
      Store.removeMashup(m.id);
      if (editing === m.id) resetForm();
      render();
    }
  }

  // context(): { title, url } of the set you're looking at, if any.
  // afterRender(): lets the app mark the play button of the song that's playing.
  // showAll(): opens the page with every idea.
  function init(o) {
    opts = { ...opts, ...o };
    const view = document.getElementById('view-mashups');
    view.addEventListener('click', itemClick);
    $('.mash-viewhead input', view).addEventListener('input', (e) => { q = e.target.value.trim(); render(); });
    setSongs([]);
    document.body.append(fab, panel);
    Store.onChange(() => render());
    Player.onChange(() => { if (!panel.hidden) updateFormButtons(); });
    render();
  }

  return { init, open, close, toggle, render };
})();
