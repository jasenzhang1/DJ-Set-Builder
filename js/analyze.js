// BPM and key estimates from a track's 30-second preview clip, analyzed in the browser.
//   Key: a chromagram (energy per pitch class) matched against major and minor key profiles.
//   BPM: autocorrelation of the onset envelope (spectral flux), biased toward dance tempos.
// These are estimates, shown as such. Rekordbox's own analysis of the full file replaces them on import.
const Analyze = (() => {
  // ---------- FFT (radix-2, in place) ----------
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len;
      const wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2;
          const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
          const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
        }
      }
    }
  }

  const hann = (n) => Float32Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));

  // Magnitude spectra of overlapping frames.
  function spectra(x, n, hop, fn) {
    const w = hann(n);
    const re = new Float32Array(n), im = new Float32Array(n);
    for (let start = 0; start + n <= x.length; start += hop) {
      for (let i = 0; i < n; i++) { re[i] = x[start + i] * w[i]; im[i] = 0; }
      fft(re, im);
      const mag = new Float32Array(n / 2);
      for (let k = 0; k < n / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
      fn(mag);
    }
  }

  function downsample(samples, rate, target = 11025) {
    const f = Math.max(1, Math.round(rate / target));
    const out = new Float32Array(Math.floor(samples.length / f));
    for (let i = 0; i < out.length; i++) {
      let s = 0;
      for (let j = 0; j < f; j++) s += samples[i * f + j];
      out[i] = s / f;
    }
    return { x: out, rate: rate / f };
  }

  // ---------- key ----------
  // Key profiles derived from electronic dance music (Faraldo et al., "EDMA"); they beat the classical
  // Krumhansl profiles on dance tracks. Dance music is mostly minor, so minor keys get a small head start.
  const MAJOR = [0.1652, 0.0475, 0.0829, 0.0669, 0.0999, 0.0927, 0.0529, 0.1316, 0.0522, 0.0744, 0.0694, 0.0642];
  const MINOR = [0.1724, 0.0400, 0.0761, 0.1271, 0.0510, 0.1050, 0.0491, 0.1421, 0.0806, 0.0513, 0.0762, 0.0589];
  const MINOR_BIAS = 0.06;
  const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

  function corr(a, b) {
    const ma = a.reduce((s, v) => s + v, 0) / 12, mb = b.reduce((s, v) => s + v, 0) / 12;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < 12; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
    return num / Math.sqrt(da * db || 1);
  }

  function key(x, rate) {
    const n = 8192;
    const chroma = new Float64Array(12);
    const binHz = rate / n;
    const lo = Math.ceil(65 / binHz), hi = Math.min(n / 2 - 1, Math.floor(2100 / binHz));
    spectra(x, n, n / 2, (mag) => {
      const frame = new Float64Array(12);
      for (let k = lo; k <= hi; k++) {
        const p = 12 * Math.log2((k * binHz) / 440) + 69;
        const d = Math.abs(p - Math.round(p));
        if (d > 0.3) continue; // between semitones
        frame[((Math.round(p) % 12) + 12) % 12] += mag[k] * (1 - d / 0.3);
      }
      const max = Math.max(...frame);
      if (max > 0) for (let i = 0; i < 12; i++) chroma[i] += frame[i] / max; // every frame counts equally
    });
    let best = { score: -2 };
    for (let t = 0; t < 12; t++) {
      const rot = (prof) => prof.map((_, i) => prof[(i - t + 12) % 12]);
      const maj = corr([...chroma], rot(MAJOR));
      const min = corr([...chroma], rot(MINOR)) + MINOR_BIAS;
      if (maj > best.score) best = { score: maj, name: NAMES[t] };
      if (min > best.score) best = { score: min, name: `${NAMES[t]}m` };
    }
    return { key: Camelot.normalize(best.name), name: best.name, confidence: best.score };
  }

  // ---------- tempo ----------
  // Onset strength: how much the spectrum jumps up from one short frame to the next (drum hits, note starts).
  function onsets(x, rate) {
    const n = 1024, hop = 128;
    const fps = rate / hop;
    const flux = [];
    let prev = null;
    spectra(x, n, hop, (mag) => {
      const cur = mag.map((m) => Math.log1p(100 * m));
      let f = 0;
      if (prev) for (let k = 1; k < cur.length; k++) { const d = cur[k] - prev[k]; if (d > 0) f += d; }
      flux.push(f);
      prev = cur;
    });
    // Remove the slow trend so only onsets remain, then soften each peak a little so beats that fall
    // between frames still line up when the envelope is compared with itself.
    const half = Math.round(fps * 0.5);
    const pre = new Float32Array(flux.length + 1);
    for (let i = 0; i < flux.length; i++) pre[i + 1] = pre[i] + flux[i];
    const hp = flux.map((v, i) => {
      const lo = Math.max(0, i - half), hi = Math.min(flux.length, i + half + 1);
      return Math.max(0, v - (pre[hi] - pre[lo]) / (hi - lo));
    });
    const g = [0.06, 0.24, 0.4, 0.24, 0.06];
    const env = new Float32Array(hp.length);
    for (let i = 0; i < hp.length; i++) for (let j = -2; j <= 2; j++) if (hp[i + j] !== undefined) env[i] += g[j + 2] * hp[i + j];
    return { env, fps };
  }

  function autocorr(e, maxLag) {
    const out = new Float64Array(maxLag + 2);
    for (let lag = 1; lag <= maxLag + 1 && lag < e.length; lag++) {
      let t = 0;
      for (let i = lag; i < e.length; i++) t += e[i] * e[i - lag];
      out[lag] = t / (e.length - lag);
    }
    return out;
  }
  const at = (ac, lag) => { const i = Math.floor(lag), f = lag - i; return i + 1 < ac.length ? ac[i] * (1 - f) + ac[i + 1] * f : 0; };

  function bpm(x, rate) {
    const { env, fps } = onsets(x, rate);
    const toLag = (b) => (60 * fps) / b;

    // Coarse tempo of one stretch. Scores each candidate by how well the pattern repeats after 1, 2 and 4 beats,
    // leaning toward the 90-150 range where nearly all dance music lives (avoids half- and double-time answers).
    function coarse(e) {
      const ac = autocorr(e, Math.ceil(toLag(60) * 4));
      let best = null;
      for (let b = 60; b <= 200; b += 0.5) {
        const l = toLag(b);
        const prior = Math.exp(-0.5 * (Math.log2(b / 120) / 0.6) ** 2);
        const score = (at(ac, l) + 0.5 * at(ac, 2 * l) + 0.25 * at(ac, 4 * l)) * prior;
        if (!best || score > best.score) best = { bpm: b, score };
      }
      return best;
    }

    // A full track: estimate 20-second stretches separately and keep the tempo most of them agree on,
    // so intros and breakdowns without drums don't throw it off.
    const span = Math.round(fps * 20), step = Math.round(fps * 10);
    const ests = [];
    if (env.length <= span * 1.5) ests.push(coarse(env));
    else for (let i = 0; i + span <= env.length; i += step) ests.push(coarse(env.subarray(i, i + span)));
    const votes = new Map();
    for (const e of ests) if (e) { const k = Math.round(e.bpm); votes.set(k, (votes.get(k) || 0) + e.score); }
    if (!votes.size) return null;
    const top = [...votes.entries()].sort((p, q) => q[1] - p[1])[0][0];

    // Fine tempo: compare the whole envelope with itself 1 to 16 beats later. Long lags pin the tempo down
    // to a few hundredths of a BPM.
    const beats = Math.max(4, Math.min(16, Math.floor(env.length / toLag(top - 2) / 2)));
    const ac = autocorr(env, Math.ceil(toLag(top - 2) * beats) + 1);
    let best = null;
    for (let b = top - 1.5; b <= top + 1.5; b += 0.02) {
      let score = 0;
      for (let k = 1; k <= beats; k++) score += at(ac, k * toLag(b));
      if (!best || score > best.score) best = { bpm: b, score };
    }
    let tempo = best.bpm;
    // Produced dance music is almost always a whole-number BPM; snap when close, as Rekordbox shows it.
    if (Math.abs(tempo - Math.round(tempo)) <= 0.3) tempo = Math.round(tempo);
    return Math.round(tempo * 10) / 10;
  }

  // BPM range, as in Rekordbox's analysis settings: a reading outside it is doubled or halved into it
  // (a 174 drum & bass track can read as 87 otherwise).
  const RANGES = { '70-140': [70, 140], '80-160': [80, 160], '90-180': [90, 180] };
  const RANGE_KEY = 'crate.bpmRange.v1';
  function range() {
    try { return RANGES[localStorage.getItem(RANGE_KEY)] || RANGES['80-160']; } catch { return RANGES['80-160']; }
  }
  function setRange(id) { if (RANGES[id]) localStorage.setItem(RANGE_KEY, id); }
  function rangeId() { const r = range(); return `${r[0]}-${r[1]}`; }
  function fold(b, [lo, hi]) {
    if (!b) return b;
    while (b < lo && b * 2 <= hi * 1.02) b *= 2;
    while (b > hi && b / 2 >= lo * 0.98) b /= 2;
    return Math.round(b * 10) / 10;
  }

  function fromSamples(samples, rate, r = range()) {
    const { x, rate: sr } = downsample(samples, rate);
    return { bpm: fold(bpm(x, sr), r), ...key(x, sr) };
  }

  // Browser: decode a preview URL (Deezer previews allow cross-origin reads) and analyze it.
  let ctx = null;
  async function preview(url) {
    const buf = await (await fetch(url)).arrayBuffer();
    ctx ||= new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 44100, 44100);
    const audio = await ctx.decodeAudioData(buf);
    const ch = audio.getChannelData(0);
    let mono = ch;
    if (audio.numberOfChannels > 1) {
      const r = audio.getChannelData(1);
      mono = new Float32Array(ch.length);
      for (let i = 0; i < ch.length; i++) mono[i] = (ch[i] + r[i]) / 2;
    }
    return fromSamples(mono, audio.sampleRate);
  }

  return { fromSamples, preview, range, setRange, rangeId, RANGES };
})();
