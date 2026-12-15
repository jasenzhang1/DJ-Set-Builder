// Analyze the user's own audio files, like Rekordbox does: read the tags, then work out BPM and key from the
// whole track. Everything runs in the browser; files are never uploaded.
const Files = (() => {
  const AUDIO = /\.(mp3|wav|wave|flac|m4a|aac|mp4|ogg|oga|opus|aif|aiff|webm)$/i;
  const isAudio = (f) => AUDIO.test(f.name) || /^audio\//.test(f.type);

  // ---------- tags ----------
  const latin1 = (b) => { let s = ''; for (const c of b) s += String.fromCharCode(c); return s; };
  const utf8 = (b) => new TextDecoder('utf-8').decode(b);
  const utf16 = (b, le) => new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(b);
  const clean = (s) => (s || '').replace(/\0+$/g, '').split('\0')[0].trim();

  // ID3v2.2 / 2.3 / 2.4 text frames (MP3, and AIFF/WAV files that carry an ID3 chunk at the start).
  function id3(u8) {
    if (latin1(u8.subarray(0, 3)) !== 'ID3') return null;
    const ver = u8[3], flags = u8[5];
    const syncsafe = (o) => (u8[o] << 21) | (u8[o + 1] << 14) | (u8[o + 2] << 7) | u8[o + 3];
    const end = Math.min(u8.length, 10 + syncsafe(6));
    let p = 10;
    if (flags & 0x40) p += ver === 4 ? syncsafe(10) : ((u8[10] << 24) | (u8[11] << 16) | (u8[12] << 8) | u8[13]) + 4;
    const idLen = ver === 2 ? 3 : 4, hdr = ver === 2 ? 6 : 10;
    const out = {};
    while (p + hdr <= end) {
      const id = latin1(u8.subarray(p, p + idLen));
      if (!/^[A-Z0-9]+$/.test(id)) break;
      const size = ver === 2 ? (u8[p + 3] << 16) | (u8[p + 4] << 8) | u8[p + 5]
        : ver === 4 ? syncsafe(p + 4) : ((u8[p + 4] << 24) | (u8[p + 5] << 16) | (u8[p + 6] << 8) | u8[p + 7]) >>> 0;
      const body = u8.subarray(p + hdr, p + hdr + size);
      p += hdr + size;
      if (!size || (id[0] !== 'T' && id !== 'COMM' && id !== 'COM')) continue;
      let enc = body[0], data = body.subarray(1);
      if (id === 'COMM' || id === 'COM') {
        // language (3 bytes), short description, then the text
        data = data.subarray(3);
        const term = enc === 1 || enc === 2 ? 2 : 1;
        let i = 0;
        while (i + term <= data.length && !(data[i] === 0 && (term === 1 || data[i + 1] === 0))) i += term;
        data = data.subarray(i + term);
      }
      const text = clean(enc === 0 ? latin1(data) : enc === 3 ? utf8(data)
        : enc === 1 ? (data[0] === 0xff && data[1] === 0xfe ? utf16(data.subarray(2), true) : data[0] === 0xfe && data[1] === 0xff ? utf16(data.subarray(2), false) : utf16(data, true))
          : utf16(data, false));
      if (text && !(id in out)) out[id] = text;
    }
    const g = (...ids) => ids.map((i) => out[i]).find(Boolean) || '';
    return {
      title: g('TIT2', 'TT2'), artist: g('TPE1', 'TP1'), album: g('TALB', 'TAL'),
      year: (g('TDRC', 'TYER', 'TYE', 'TDOR', 'TORY').match(/\d{4}/) || [])[0] || '',
      bpm: g('TBPM', 'TBP'), key: g('TKEY', 'TKE'), genre: g('TCON', 'TCO').replace(/^\((\d+)\)$/, ''),
      label: g('TPUB', 'TPB'), remixer: g('TPE4', 'TP4'), notes: g('COMM', 'COM'),
    };
  }

  // FLAC Vorbis comments.
  function flac(u8) {
    if (latin1(u8.subarray(0, 4)) !== 'fLaC') return null;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let p = 4;
    while (p + 4 <= u8.length) {
      const last = u8[p] & 0x80, type = u8[p] & 0x7f, len = (u8[p + 1] << 16) | (u8[p + 2] << 8) | u8[p + 3];
      p += 4;
      if (type === 4) {
        let q = p + 4 + dv.getUint32(p, true);
        const n = dv.getUint32(q, true); q += 4;
        const c = {};
        for (let i = 0; i < n && q + 4 <= p + len; i++) {
          const l = dv.getUint32(q, true); q += 4;
          const s = utf8(u8.subarray(q, q + l)); q += l;
          const eq = s.indexOf('=');
          const k = s.slice(0, eq).toUpperCase();
          if (eq > 0 && !(k in c)) c[k] = s.slice(eq + 1).trim();
        }
        return {
          title: c.TITLE || '', artist: c.ARTIST || '', album: c.ALBUM || '', year: ((c.DATE || c.YEAR || '').match(/\d{4}/) || [])[0] || '',
          bpm: c.BPM || c.TEMPO || '', key: c.INITIALKEY || c.KEY || '', genre: c.GENRE || '', label: c.LABEL || c.ORGANIZATION || c.PUBLISHER || '',
          remixer: c.REMIXER || c.MIXARTIST || '', notes: c.COMMENT || c.DESCRIPTION || '',
        };
      }
      if (last) break;
      p += len;
    }
    return null;
  }

  // MP4 / M4A (iTunes-style) metadata atoms.
  function mp4(u8) {
    if (latin1(u8.subarray(4, 8)) !== 'ftyp') return null;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const out = {};
    const walk = (s, e, path) => {
      while (s + 8 <= e) {
        let size = dv.getUint32(s), type = latin1(u8.subarray(s + 4, s + 8)), h = 8;
        if (size === 1) { size = Number(dv.getBigUint64(s + 8)); h = 16; }
        if (size < h || s + size > e) size = e - s;
        if (['moov', 'udta', 'ilst'].includes(type)) walk(s + h, s + size, type);
        else if (type === 'meta') walk(s + h + 4, s + size, type);
        else if (path === 'ilst') {
          let name = type;
          let q = s + h;
          while (q + 8 <= s + size) {
            const sz = dv.getUint32(q), t = latin1(u8.subarray(q + 4, q + 8));
            if (t === 'name') name = utf8(u8.subarray(q + 12, q + sz));
            if (t === 'data') {
              const kind = dv.getUint32(q + 8) & 0xffffff;
              const body = u8.subarray(q + 16, q + sz);
              out[name] = kind === 21 || kind === 0 ? (body.length === 2 ? (body[0] << 8) | body[1] : body.length === 1 ? body[0] : utf8(body)) : utf8(body);
            }
            if (sz < 8) break;
            q += sz;
          }
        }
        s += size;
      }
    };
    walk(0, u8.length, '');
    if (!Object.keys(out).length) return null;
    const g = (k) => String(out[k] ?? '');
    return {
      title: g('©nam'), artist: g('©ART') || g('aART'), album: g('©alb'), year: (g('©day').match(/\d{4}/) || [])[0] || '',
      bpm: g('tmpo') === '0' ? '' : g('tmpo'), key: g('initialkey') || g('KEY'), genre: g('©gen'), label: g('LABEL') || g('PUBLISHER'), remixer: g('REMIXER'), notes: g('©cmt'),
    };
  }

  // "01 - Artist - Title (Extended Mix).mp3" → artist and title.
  function fromName(name) {
    const base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/^\s*\d{1,3}[\s.\-_)]+(?=\D)/, '').trim();
    const m = base.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    return m ? { artist: m[1].trim(), title: m[2].trim() } : { artist: '', title: base };
  }

  function readTags(buf, name) {
    const u8 = new Uint8Array(buf);
    let t = null;
    try { t = id3(u8) || flac(u8) || mp4(u8); } catch (e) { console.warn('tags', name, e); }
    const f = fromName(name);
    t = t || {};
    return { ...t, title: t.title || f.title, artist: t.artist || f.artist, tagged: !!(t.title && t.artist) };
  }

  // Keys as taggers write them: "Am", "A minor", "08A" (Mixed In Key), "1m" (Open Key), "F#m", "G♭".
  function tagKey(k) {
    if (!k) return '';
    let s = String(k).trim().replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\s*minor$/i, 'm').replace(/\s*min$/i, 'm').replace(/\s*major$/i, '').replace(/\s*maj$/i, '');
    s = s.replace(/^0(\d[AB])$/i, '$1');
    const ok = s.match(/^(1[0-2]|[1-9])([dm])$/i);
    if (ok) s = `${((Number(ok[1]) + 6) % 12) + 1}${ok[2].toLowerCase() === 'm' ? 'A' : 'B'}`;
    return Camelot.parse(s) ? Camelot.normalize(s) : '';
  }

  // ---------- matching against the library ----------
  const simple = (s) => (s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/\((original|extended|radio|club|album|main)( mix| version| edit)?\)/g, '').replace(/\b(feat|ft|featuring)\b.*$/, '')
    .replace(/[^a-z0-9]+/g, ' ').trim();
  const firstArtist = (a) => simple((a || '').split(/,|&|\bx\b|\band\b|\bwith\b|\bvs\.?\b|\bfeat\.?|\bft\.?/i)[0]);

  function match(tags, tracks) {
    const t = simple(tags.title), a = firstArtist(tags.artist);
    if (!t) return null;
    return tracks.find((x) => simple(x.title) === t && (!a || simple(x.artist).includes(a) || firstArtist(x.artist) === a))
      || (a ? null : tracks.find((x) => simple(x.title) === t))
      || null;
  }

  // ---------- decoding + analysis ----------
  let worker = null, jobs = 0;
  const pending = new Map();
  function runWorker(samples, rate, range) {
    try {
      worker ||= Object.assign(new Worker('js/analyze-worker.js'), {
        onmessage: (e) => { const p = pending.get(e.data.id); pending.delete(e.data.id); e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data.result); },
        onerror: (e) => { for (const p of pending.values()) p.reject(new Error(e.message || 'analysis failed')); pending.clear(); worker = null; },
      });
    } catch {
      return Promise.resolve(Analyze.fromSamples(samples, rate, range)); // no workers (file:// pages): analyze here
    }
    const id = ++jobs;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      worker.postMessage({ id, samples, rate, range }, [samples.buffer]);
    });
  }

  let ctx = null;
  async function analyze(file) {
    const buf = await file.arrayBuffer();
    const tags = readTags(buf, file.name);
    // 22 kHz is plenty for tempo and key and halves the memory a long mix needs.
    ctx ||= new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 22050);
    let audio;
    try { audio = await ctx.decodeAudioData(buf.slice(0)); } catch {
      throw new Error(/\.aiff?$/i.test(file.name) ? 'This browser can’t decode AIFF (Safari can). Convert it, or import it through Rekordbox.' : 'Could not decode this file');
    }
    const mono = new Float32Array(audio.length);
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const ch = audio.getChannelData(c);
      for (let i = 0; i < ch.length; i++) mono[i] += ch[i] / audio.numberOfChannels;
    }
    const res = await runWorker(mono, audio.sampleRate, Analyze.range());
    const key = tagKey(tags.key);
    // Our BPM reading is used, as Rekordbox does. A BPM tag only settles half- or double-time
    // (a 174 tag on a track we read as 87). A key tag from the store or a tagger (Beatport, Mixed In Key) wins.
    const tbpm = parseFloat(tags.bpm);
    const octave = res.bpm && tbpm && [2, 0.5].some((f) => Math.abs(res.bpm * f - tbpm) <= 1.5);
    return {
      tags, duration: Math.round(audio.duration),
      analyzed: res,
      bpm: octave ? Math.round(tbpm * 10) / 10 : res.bpm,
      bpmFrom: octave ? 'tag' : 'analyzed',
      key: key || res.key,
      keyFrom: key ? 'tag' : 'analyzed',
    };
  }

  // Facts to write onto a library track. Only BPM and key replace what's there (except your own edits);
  // other tags just fill blanks.
  function patchFor(track, r, fileName) {
    const p = { owned: true, file: fileName, duration: track.duration || r.duration };
    const src = { ...(track.sources || {}) };
    const note = (f, from) => { src[f] = from === 'tag' ? `your file's tags (${fileName})` : `analysis of your file (${fileName})`; };
    if (r.bpm && track.bpmSource !== 'manual') { p.bpm = r.bpm; p.bpmSource = r.bpmFrom === 'tag' ? 'file' : 'analyzed'; note('bpm', r.bpmFrom); }
    if (r.key && track.keySource !== 'manual') { p.key = r.key; p.keySource = r.keyFrom === 'tag' ? 'file' : 'analyzed'; note('key', r.keyFrom); }
    for (const f of ['album', 'genre', 'label', 'remixer']) if (!track[f] && r.tags[f]) { p[f] = r.tags[f]; note(f, 'tag'); }
    if (!track.year && /^\d{4}$/.test(r.tags.year)) { p.year = Number(r.tags.year); note('year', 'tag'); }
    p.sources = src;
    return p;
  }

  return { isAudio, readTags, tagKey, fromName, match, analyze, patchFor };
})();
