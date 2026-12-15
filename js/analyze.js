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
  function bpm(x, rate) {
    const n = 1024, hop = 256;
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
    // Remove the slow trend so only onsets remain.
    const win = Math.round(fps * 0.5);
    const env = flux.map((v, i) => {
      let s = 0, c = 0;
      for (let j = Math.max(0, i - win); j <= Math.min(flux.length - 1, i + win); j++) { s += flux[j]; c++; }
      return Math.max(0, v - s / c);
    });
    const ac = (lag) => { let s = 0; for (let i = lag; i < env.length; i++) s += env[i] * env[i - lag]; return s / (env.length - lag); };
    const minLag = Math.floor((60 * fps) / 200), maxLag = Math.ceil((60 * fps) / 60);
    const acs = [];
    for (let lag = minLag; lag <= maxLag + 1; lag++) acs[lag] = ac(lag);
    let best = { score: -1, lag: 0 };
    for (let lag = minLag + 1; lag <= maxLag; lag++) {
      const tempo = (60 * fps) / lag;
      const prior = Math.exp(-0.5 * (Math.log2(tempo / 120) / 0.9) ** 2); // dance music sits around 120
      const harm = acs[lag] + 0.5 * (acs[lag * 2] ?? ac(lag * 2));
      const score = harm * prior;
      if (score > best.score && acs[lag] >= acs[lag - 1] && acs[lag] >= acs[lag + 1]) best = { score, lag };
    }
    if (!best.lag) return null;
    // Parabolic interpolation for a fractional lag.
    const [a, b, c] = [acs[best.lag - 1], acs[best.lag], acs[best.lag + 1]];
    const off = (a - c) / (2 * (a - 2 * b + c) || 1);
    return Math.round(((60 * fps) / (best.lag + off)) * 10) / 10;
  }

  function fromSamples(samples, rate) {
    const { x, rate: r } = downsample(samples, rate);
    return { bpm: bpm(x, r), ...key(x, r) };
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

  return { fromSamples, preview };
})();
