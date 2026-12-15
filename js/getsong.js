// BPM and key from GetSongBPM / GetSongKey (api.getsong.co), the official API behind getsongbpm.com
// and getsongkey.com. Needs the user's free API key (getsongbpm.com/api); the site must link back to
// getsongbpm.com, which the app does in its footer.
const GetSong = (() => {
  const KEY = 'crate.getsongKey';
  const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const firstArtist = (a) => String(a || '').split(/,|&|×|\bx\b|\bfeat\.?|\bft\.?|\bwith\b|\bvs\.?/i)[0].trim();

  // "F♯m" / "B♭" / "Em" -> Camelot code
  const toKey = (k) => {
    const s = String(k || '').replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\s*(minor|min)\b/i, 'm').replace(/\s*(major|maj)\b/i, '').trim();
    return Camelot.parse(s) ? Camelot.normalize(s) : '';
  };

  async function lookup(t) {
    const apiKey = localStorage.getItem(KEY);
    if (!apiKey) return null;
    const title = String(t.title).replace(/\(.*?\)|\[.*?\]/g, '').trim();
    const artist = firstArtist(t.artist);
    const q = `song:${title} artist:${artist}`;
    const res = await fetch(`https://api.getsong.co/search/?api_key=${encodeURIComponent(apiKey)}&type=both&lookup=${encodeURIComponent(q)}`);
    const d = await res.json().catch(() => ({}));
    if (res.status === 401 || d.error) {
      if (/key/i.test(d.error || '') || res.status === 401) throw new Error('GetSongBPM: API key rejected or not active yet');
      return null;
    }
    const list = Array.isArray(d.search) ? d.search : [];
    const want = norm(title);
    const who = norm(artist);
    // Same song and artist; then the same version (a remix only when the title asks for one).
    const plain = (x) => String(x || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
    const ver = plain((String(t.title).match(/\((.*?)\)|\[(.*?)\]/) || [])[0] || '').replace(/\b(original|extended|radio|mix|edit)\b/g, '').trim();
    const isRemix = (x) => /remix|edit|bootleg|vip|rework|dub|flip/i.test((String(x).match(/\((.*?)\)|\[(.*?)\]/g) || []).join(' '));
    const scored = list.map((s) => {
      const got = norm(s.title);
      if (!norm(s.artist?.name).includes(who)) return null;
      let sc = got === want ? 3 : (got.includes(want) || want.includes(got)) ? 1 : -1;
      if (sc < 0) return null;
      const theirs = plain((String(s.title).match(/\((.*?)\)|\[(.*?)\]/g) || []).join(' '));
      if (ver) sc += theirs.includes(ver) ? 3 : -2;
      else if (isRemix(s.title)) sc -= 3;
      return { s, sc };
    }).filter(Boolean).sort((x, y) => y.sc - x.sc);
    const hit = scored[0]?.s;
    if (!hit) return null;
    // Search results normally carry tempo and key; if not, ask the song endpoint.
    let song = hit;
    if ((!hit.tempo || !hit.key_of) && hit.id) {
      try {
        const r = await fetch(`https://api.getsong.co/song/?api_key=${encodeURIComponent(apiKey)}&id=${encodeURIComponent(hit.id)}`);
        const sd = await r.json();
        if (sd?.song) song = { ...hit, ...sd.song };
      } catch { /* keep what search gave */ }
    }
    const bpm = parseFloat(song.tempo);
    return {
      bpm: bpm > 40 && bpm < 250 ? Math.round(bpm * 10) / 10 : null,
      key: toKey(song.key_of),
      url: song.uri || '',
      album: song.album?.title || '',
      year: Number(song.album?.year) || null,
    };
  }

  return {
    lookup, toKey,
    get key() { return localStorage.getItem(KEY) || ''; },
    set key(v) { v ? localStorage.setItem(KEY, v.trim()) : localStorage.removeItem(KEY); },
    get enabled() { return !!localStorage.getItem(KEY); },
  };
})();
