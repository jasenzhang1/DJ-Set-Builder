// Live: choose your own adventure while you play. Pick the song that's on, and see where you could go next:
// lift the energy, hold it, or bring it down. Each pick is key compatible on the Camelot wheel and close in BPM.
// Mashup ideas from the 💡 bubble that include the current song come first. Tap a pick to make it the song that's on.
const Live = (() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SETTINGS = 'crate.live';
  const TRAIL = 'crate.liveTrail'; // the path you've taken, so a reload mid-set doesn't lose it

  let opts = { toast: () => {}, afterRender: () => {} };
  const settings = { bpm: 6, clashes: false, owned: false, perCol: 8, ...load(SETTINGS, {}) };
  let trail = load(TRAIL, []); // [{ id } for library tracks, or { artist, title } for others]

  function load(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
  const saveSettings = () => localStorage.setItem(SETTINGS, JSON.stringify(settings));
  const saveTrail = () => localStorage.setItem(TRAIL, JSON.stringify(trail));

  const resolve = (ref) => (ref?.id ? Store.state.tracks.find((t) => t.id === ref.id) : ref) || null;
  const refOf = (t) => (t.id && Store.state.tracks.includes(t) ? { id: t.id } : { artist: t.artist || '', title: t.title || '' });
  const current = () => resolve(trail.at(-1));
  const songText = (t) => (t.artist ? `${t.artist} – ${t.title}` : t.title);

  // Same song, allowing for a mashup idea typed without the artist.
  function same(a, b) {
    if (!a || !b) return false;
    if (a === b || (a.id && a.id === b.id)) return true;
    if (!a.artist || !b.artist) return Store.titleKey(a.title) === Store.titleKey(b.title);
    return Store.exactSame(a, b) || Store.sameSong(a, b);
  }
  // A mashup song as a library track if you have it, so it has BPM and key.
  function libraryCopy(s) {
    if (s.artist) return Store.findByFingerprint(s) || s;
    return Store.state.tracks.find((t) => Store.titleKey(t.title) === Store.titleKey(s.title)) || s;
  }

  // ---------- the harmonic move ----------
  // How the key moves from a to b, in words, with its usual effect on energy.
  function keyMove(a, b) {
    const x = Camelot.parse(a?.key), y = Camelot.parse(b?.key);
    if (!x || !y) return { d: null, label: 'key unknown', lift: 0 };
    const up = (y.num - x.num + 12) % 12; // steps clockwise
    const step = up > 6 ? up - 12 : up; // -5..6
    const d = Camelot.distance(a.key, b.key);
    if (x.letter === y.letter) {
      if (step === 0) return { d, label: 'same key', lift: 0 };
      if (step === 1) return { d, label: '+1 on the wheel', lift: 1 };
      if (step === -1) return { d, label: '−1 on the wheel', lift: -1 };
      if (step === 2) return { d, label: '+2 energy boost', lift: 1.5 };
      if (step === -2) return { d, label: '−2 step down', lift: -1.5 };
      if (step === 7 || step === -5) return { d, label: '+7 semitone lift', lift: 2 };
      return { d, label: 'key clash', lift: 0 };
    }
    const brighter = y.letter === 'B' ? 0.5 : -0.5; // minor to major lifts the mood, major to minor darkens it
    if (step === 0) return { d, label: y.letter === 'B' ? 'relative major' : 'relative minor', lift: brighter };
    if (Math.abs(step) === 1) return { d, label: 'diagonal', lift: brighter + step * 0.5 };
    return { d, label: 'key clash', lift: 0 };
  }

  // The keys that mix with this one, nearest first.
  function compatibleKeys(key) {
    const p = Camelot.parse(key);
    if (!p) return [];
    const n = (k) => ((k - 1 + 12) % 12) + 1;
    const o = p.letter === 'A' ? 'B' : 'A';
    return [
      [`${p.num}${p.letter}`, 'same'],
      [`${n(p.num + 1)}${p.letter}`, '+1'],
      [`${n(p.num - 1)}${p.letter}`, '−1'],
      [`${p.num}${o}`, p.letter === 'A' ? 'major' : 'minor'],
      [`${n(p.num + 2)}${p.letter}`, '+2'],
      [`${n(p.num + 7)}${p.letter}`, '+7'],
    ];
  }

  // BPM gap, allowing half and double time (a 87 BPM song can ride a 174 BPM one).
  function bpmGap(a, b) {
    if (!a?.bpm || !b?.bpm) return null;
    const opts2 = [b.bpm, b.bpm * 2, b.bpm / 2].map((x) => x - a.bpm);
    return opts2.reduce((m, x) => (Math.abs(x) < Math.abs(m) ? x : m));
  }

  // ---------- energy ----------
  const HIGH = /peak|big drop|euphoric|anthem|banger|build/i;
  const LOW = /cool|chill|closer|warm|opener|deep|ambient|emotional/i;
  function vibe(t) {
    let v = 0;
    if (t.role === 'anthem') v += 1;
    if (t.role === 'groover') v -= 0.3;
    for (const g of t.tags || []) { if (HIGH.test(g)) v += 0.7; else if (LOW.test(g)) v -= 0.7; }
    return v;
  }
  // How much the energy goes up (positive) or down from a to b, from what we know:
  // your energy rating, the tempo, the key move, anthem or groover, and tags like Peak time or Cool-down.
  function energyShift(a, b, move, gap) {
    let e = 0;
    if (a.energy && b.energy) e += (b.energy - a.energy) * 1.2;
    if (gap != null) e += gap * 0.25;
    e += move.lift * 0.6;
    e += (vibe(b) - vibe(a)) * 0.8;
    return e;
  }

  // ---------- suggestions ----------
  function suggest(cur) {
    const ideas = Store.mashups().filter((m) => m.songs.some((s) => same(s, cur)));
    const partners = new Map(); // track -> mashup ideas
    for (const m of ideas) for (const s of m.songs) {
      if (same(s, cur)) continue;
      const t = libraryCopy(s);
      const key = t.id || songText(t).toLowerCase();
      if (!partners.has(key)) partners.set(key, { t, ideas: [] });
      partners.get(key).ideas.push(m);
    }
    const played = trail.map(resolve).filter(Boolean);
    const cols = { up: [], hold: [], down: [] };
    for (const t of Store.state.tracks) {
      if (!t.title || same(t, cur) || played.some((p) => same(p, t))) continue;
      if (settings.owned && !t.owned) continue;
      const move = keyMove(cur, t);
      if (move.d === 9 && !settings.clashes) continue;
      const gap = bpmGap(cur, t);
      if (gap != null && Math.abs(gap) > settings.bpm) continue;
      const mash = partners.get(t.id);
      // Fit: lower is better. Same and adjacent keys first, then near tempo, your ratings and mashup ideas.
      let fit = move.d === null ? 2.5 : { 0: 0, 1: 0.6, 2: 1.6, 9: 6 }[move.d];
      fit += gap == null ? 1.5 : Math.abs(gap) * 0.25;
      fit -= (t.rating || 0) * 0.3;
      if (mash) fit -= 3;
      const e = energyShift(cur, t, move, gap);
      const col = e > 0.6 ? 'up' : e < -0.6 ? 'down' : 'hold';
      cols[col].push({ t, move, gap, e, fit, mash });
    }
    // Best fit first; up and down lean a little toward the clearer moves in that direction.
    const rank = {
      up: (x) => x.fit - 0.4 * Math.min(x.e, 3),
      down: (x) => x.fit - 0.4 * Math.min(-x.e, 3),
      hold: (x) => x.fit + 0.3 * Math.abs(x.e),
    };
    for (const k of Object.keys(cols)) cols[k].sort((a, b) => rank[k](a) - rank[k](b));
    return { cols, partners: [...partners.values()] };
  }

  // ---------- render ----------
  function chip(text, cls = '') { return `<span class="badge ${cls}">${esc(text)}</span>`; }
  function keyChip(t) { return t.key ? `${esc(Camelot.normalize(t.key))}${Camelot.toName(t.key) ? ` <span class="muted">${esc(Camelot.toName(t.key))}</span>` : ''}` : '<span class="muted">no key</span>'; }

  function pickRow(cur, t, extra = {}) {
    const move = extra.move || keyMove(cur, t);
    const gap = extra.gap !== undefined ? extra.gap : bpmGap(cur, t);
    const known = !!t.id;
    const bpm = t.bpm ? `${Math.round(t.bpm)} BPM${gap != null && Math.round(gap) ? ` <span class="muted">(${gap > 0 ? '+' : ''}${Math.round(gap)})</span>` : ''}` : '<span class="muted">no BPM</span>';
    const ref = esc(JSON.stringify(refOf(t)));
    const ideaNote = extra.mash?.[0]?.note || extra.ideas?.[0]?.note;
    return `<li class="live-pick${move.d === 9 ? ' clash' : ''}">
      <button class="play" data-key="${esc(Player.keyOf(t))}" data-live-play='${ref}' aria-label="Play preview"></button>
      <button class="live-go" data-live-go='${ref}' title="Play this next">
        <b>${esc(t.title)}</b><span class="muted">${esc(t.artist || '')}</span>
        <span class="live-facts">${bpm} · ${keyChip(t)} ${chip(move.label, move.d === 9 ? 'clash' : move.d === null ? '' : 'ok')}${t.energy ? ` · E${t.energy}` : ''}${(extra.mash || extra.ideas) ? ' ' + chip('💡 mashup idea', 'idea') : ''}${known ? '' : ' ' + chip('not in library')}</span>
        ${ideaNote ? `<em class="live-idea">${esc(ideaNote)}</em>` : ''}
      </button></li>`;
  }

  function render() {
    const box = $('#live-body');
    if (!box) return;
    const cur = current();
    $('#live-bpm').value = settings.bpm;
    $('#live-clash').checked = settings.clashes;
    $('#live-owned').checked = settings.owned;
    if (!cur) {
      trail = [];
      box.innerHTML = `<div class="panel live-start"><p>Pick the song you're playing to start. Type above, ${Player.state.track ? '<button class="btn small" data-live-fromplayer>use what\'s playing now</button>, ' : ''}or press <b>→ Live</b> from anywhere a song plays.</p>
        <p class="muted small">Picks come from your library (${Store.state.tracks.length} tracks). Songs with BPM and key give the best matches; fill them in the Library or run Analyze.</p></div>`;
      opts.afterRender();
      return;
    }
    const { cols, partners } = suggest(cur);
    const keys = compatibleKeys(cur.key);
    const path = trail.map(resolve).filter(Boolean);
    const col = (id, icon, name, hint) => `
      <div class="live-col live-${id}">
        <h3>${icon} ${name} <span class="muted small">${cols[id].length}</span></h3>
        <p class="muted small">${hint}</p>
        <ul>${cols[id].slice(0, settings.perCol).map((x) => pickRow(cur, x.t, x)).join('') || '<li class="muted small">Nothing in your library fits here. Try a wider BPM range.</li>'}</ul>
        ${cols[id].length > settings.perCol ? `<button class="btn ghost small" data-live-more>Show more</button>` : ''}
      </div>`;
    box.innerHTML = `
      <div class="panel live-now">
        <div class="live-now-head">
          <button class="play" data-key="${esc(Player.keyOf(cur))}" data-live-play='${esc(JSON.stringify(refOf(cur)))}' aria-label="Play preview"></button>
          <div class="tmeta"><span class="muted small">Now playing</span><b>${esc(cur.title)}</b><span>${esc(cur.artist || '')}</span></div>
          <div class="live-now-facts"><b>${cur.bpm ? Math.round(cur.bpm) : '—'}</b><span class="muted small">BPM</span></div>
          <div class="live-now-facts"><b>${cur.key ? esc(Camelot.normalize(cur.key)) : '—'}</b><span class="muted small">${esc(Camelot.toName(cur.key) || 'key')}</span></div>
        </div>
        ${keys.length ? `<p class="live-keys small"><span class="muted">Mixes with:</span> ${keys.map(([k, why]) => `<span class="keychip"><b>${k}</b> ${esc(Camelot.toName(k))} <span class="muted">${why}</span></span>`).join('')}</p>`
          : `<p class="muted small">No key for this song, so every key is shown. Add its key in the Library for harmonic matches.</p>`}
        ${path.length > 1 ? `<div class="live-trail small"><span class="muted">Your path:</span> ${path.map((t, i) => `<button class="link" data-live-back="${i}" title="Go back to this song">${esc(t.title)}</button>`).join(' <span class="muted">→</span> ')}</div>` : ''}
        <div class="live-acts">
          ${path.length > 1 ? '<button class="btn small ghost" data-live-undo>← Back</button>' : ''}
          ${path.length > 1 ? '<button class="btn small" data-live-saveset>Save path as a set</button>' : ''}
          <button class="btn small ghost" data-live-idea title="Jot down a mashup idea with this song">💡 Mashup idea with this</button>
          <button class="btn small ghost danger" data-live-reset>Start over</button>
        </div>
      </div>
      ${partners.length ? `<div class="panel live-ideas"><h3>💡 Your mashup ideas with this song</h3><ul>${partners.map((p) => pickRow(cur, p.t, { ideas: p.ideas })).join('')}</ul></div>` : ''}
      <div class="live-cols">
        ${col('up', '⬆', 'Lift it', 'More energy: a faster tempo, a step up the wheel, a bigger track.')}
        ${col('hold', '➡', 'Hold it', 'Same energy: the same or a neighbouring key, near the same tempo.')}
        ${col('down', '⬇', 'Bring it down', 'Less energy: slower, a step down the wheel, a deeper track.')}
      </div>`;
    opts.afterRender();
  }

  // ---------- actions ----------
  function go(t) {
    if (!t) return;
    if (trail.length && same(current(), t)) return;
    trail.push(refOf(t));
    saveTrail();
    render();
    window.scrollTo({ top: $('#view-live').offsetTop - 70, behavior: 'smooth' });
  }
  function start(t) {
    trail = [];
    go(t);
  }

  function findTyped(text) {
    const s = text.trim();
    if (!s) return null;
    const lc = s.toLowerCase();
    return Store.state.tracks.find((t) => songText(t).toLowerCase() === lc)
      || Store.state.tracks.find((t) => `${t.artist} ${t.title}`.toLowerCase().includes(lc))
      || Store.state.tracks.find((t) => lc.split(/\s+/).every((w) => `${t.artist} ${t.title}`.toLowerCase().includes(w)));
  }

  function fillSuggestions() {
    $('#live-lib').innerHTML = Store.state.tracks.filter((t) => t.title).slice(0, 5000)
      .map((t) => `<option value="${esc(songText(t))}">`).join('');
  }

  function init(o) {
    opts = { ...opts, ...o };
    const view = $('#view-live');
    $('#live-search').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $('#live-q');
      const t = findTyped(input.value);
      if (!t) { opts.toast('Not in your library. Add it first, or pick from the suggestions.'); return; }
      input.value = '';
      start(t);
    });
    $('#live-bpm').addEventListener('change', (e) => { settings.bpm = Math.max(0, Number(e.target.value) || 0); saveSettings(); render(); });
    $('#live-clash').addEventListener('change', (e) => { settings.clashes = e.target.checked; saveSettings(); render(); });
    $('#live-owned').addEventListener('change', (e) => { settings.owned = e.target.checked; saveSettings(); render(); });
    view.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const ref = (attr) => resolve(JSON.parse(b.getAttribute(attr)));
      if (b.hasAttribute('data-live-play')) Player.toggle(ref('data-live-play')).catch((err) => opts.toast(err.message));
      else if (b.hasAttribute('data-live-go')) go(ref('data-live-go'));
      else if (b.hasAttribute('data-live-fromplayer')) start(Store.findByFingerprint(Player.state.track) || Player.state.track);
      else if (b.hasAttribute('data-live-undo')) { trail.pop(); saveTrail(); render(); }
      else if (b.hasAttribute('data-live-back')) { trail = trail.slice(0, Number(b.dataset.liveBack) + 1); saveTrail(); render(); }
      else if (b.hasAttribute('data-live-reset')) { if (trail.length < 3 || confirm('Clear your path and start over?')) { trail = []; saveTrail(); render(); } }
      else if (b.hasAttribute('data-live-more')) { settings.perCol += 8; render(); }
      else if (b.hasAttribute('data-live-idea')) Mashups.open([songText(current())]);
      else if (b.hasAttribute('data-live-saveset')) {
        const path = trail.map(resolve).filter(Boolean);
        const missing = path.filter((t) => !t.id);
        const ids = path.map((t) => (t.id ? t.id : Store.addTrack(t).id));
        const name = prompt('Name this set', `Live ${new Date().toLocaleDateString()}`);
        if (name == null) return;
        Store.saveSet({ id: Store.uid(), name: name.trim() || 'Live set', trackIds: ids, createdAt: new Date().toISOString() });
        opts.toast(`Saved “${name.trim() || 'Live set'}” with ${ids.length} tracks${missing.length ? ` (${missing.length} added to your library)` : ''}`);
      }
    });
    Store.onChange(() => { if (view.classList.contains('active')) render(); });
  }

  function show() { fillSuggestions(); settings.perCol = 8; render(); }

  return { init, show, start, render };
})();
