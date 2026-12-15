/**
 * SYNTHETIC demo dataset. Every artist, DJ, and track here is fictional and
 * generated procedurally so the app works offline before you import real
 * tracklists. Sets are generated the way DJs tend to play (energy arcs,
 * harmonic mixing, a few "signature" transitions) so that the mining engine
 * has realistic structure to discover.
 */
import type { Dataset, DJSet, Track } from './types';
import { bpmScore, keyScore } from './harmonic';
import { trackId } from './normalize';

function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GENRES = [
  { name: 'Deep House', bpm: [118, 123], energy: [3, 6] },
  { name: 'Afro House', bpm: [118, 124], energy: [4, 7] },
  { name: 'House', bpm: [122, 126], energy: [5, 8] },
  { name: 'Tech House', bpm: [124, 129], energy: [6, 9] },
  { name: 'Melodic Techno', bpm: [121, 126], energy: [5, 8] },
  { name: 'Techno', bpm: [128, 138], energy: [7, 10] },
] as const;

const SYL = ['ka', 'lo', 'mi', 'ra', 'vel', 'zen', 'tor', 'nia', 'sol', 'dex', 'mar', 'qui', 'bel', 'ox', 'lun', 'fey', 'ari', 'tek', 'vo', 'syl'];
const WORDS = ['Night', 'Signal', 'Pulse', 'Gravity', 'Echoes', 'Neon', 'Horizon', 'Drift', 'Velvet', 'Prism', 'Solar', 'Tide', 'Ritual', 'Motion', 'Ember', 'Static', 'Bloom', 'Orbit', 'Mirage', 'Cascade', 'Voltage', 'Shadow', 'Aurora', 'Fever', 'Lucid', 'Rush', 'Silk', 'Atlas', 'Hollow', 'Glow', 'Paradox', 'Spiral'];
const SUFFIX = ['', '', '', '', ' (Dub Mix)', ' (Extended Mix)', ' (VIP)', ' (Club Edit)'];

function name(r: () => number, parts: number) {
  let s = '';
  for (let i = 0; i < parts; i++) s += SYL[Math.floor(r() * SYL.length)];
  return s.charAt(0).toUpperCase() + s.slice(1);
}
const pick = <T,>(r: () => number, a: readonly T[]) => a[Math.floor(r() * a.length)];

let cache: Dataset | null = null;

export function demoDataset(): Dataset {
  if (cache) return cache;
  const r = rng(1001);
  const artists = Array.from({ length: 110 }, () => (r() < 0.25 ? `${name(r, 2)} & ${name(r, 2)}` : name(r, 2 + Math.floor(r() * 2))));
  const tracks: Track[] = [];
  const pop: number[] = [];
  const seenIds = new Set<string>();
  while (tracks.length < 420) {
    const g = GENRES[Math.floor(r() * GENRES.length)];
    const artist = pick(r, artists);
    const title = (r() < 0.5 ? pick(r, WORDS) : `${pick(r, WORDS)} ${pick(r, WORDS)}`) + pick(r, SUFFIX);
    const id = trackId(artist, title);
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    tracks.push({
      id,
      artist,
      title,
      genre: g.name,
      bpm: Math.round(g.bpm[0] + r() * (g.bpm[1] - g.bpm[0])),
      key: `${1 + Math.floor(r() * 12)}${r() < 0.7 ? 'A' : 'B'}`,
      energy: Math.round(g.energy[0] + r() * (g.energy[1] - g.energy[0])),
    });
  }
  // Zipf-ish popularity with random rank order.
  const order = tracks.map((_, i) => i).sort(() => r() - 0.5);
  order.forEach((ti, rank) => (pop[ti] = 1 / Math.pow(rank + 1, 0.8)));

  // Hidden "signature" transitions: pairs that just work and DJs discover.
  const partners = new Map<number, Set<number>>();
  tracks.forEach((a, i) => {
    const comp = tracks
      .map((b, j) => ({ j, s: keyScore(a.key, b.key) * bpmScore(a.bpm, b.bpm) }))
      .filter((x) => x.j !== i && x.s > 0.75)
      .sort(() => r() - 0.5)
      .slice(0, 3);
    partners.set(i, new Set(comp.map((c) => c.j)));
  });

  const djs = Array.from({ length: 48 }, () => ({
    name: `DJ ${name(r, 2)}`.replace('DJ ', r() < 0.5 ? 'DJ ' : ''),
    genres: new Set<string>([pick(r, GENRES).name, pick(r, GENRES).name]),
  }));

  const sets: DJSet[] = [];
  for (let s = 0; s < 320; s++) {
    const dj = pick(r, djs);
    const len = 14 + Math.floor(r() * 11);
    const pool = tracks.map((_, i) => i).filter((i) => dj.genres.has(tracks[i].genre!) || r() < 0.06);
    const used = new Set<number>();
    const seq: number[] = [];
    for (let p = 0; p < len; p++) {
      const x = p / (len - 1);
      const targetE = 4 + 5 * Math.sin(Math.PI * Math.min(1, x * 1.15)); // build → peak → ease out
      const prev = seq.length ? tracks[seq[seq.length - 1]] : null;
      const prevIdx = seq[seq.length - 1];
      let total = 0;
      const w = pool.map((i) => {
        if (used.has(i)) return 0;
        const t = tracks[i];
        let v = pop[i] + 0.02;
        v *= Math.exp(-Math.abs((t.energy ?? 5) - targetE) / 1.5);
        if (prev) {
          v *= Math.pow(keyScore(prev.key, t.key), 2) * Math.pow(bpmScore(prev.bpm, t.bpm) + 0.05, 2);
          if (partners.get(prevIdx)?.has(i)) v *= 25;
        }
        total += v;
        return v;
      });
      if (total <= 0) break;
      let roll = r() * total;
      let k = 0;
      while (k < w.length - 1 && (roll -= w[k]) > 0) k++;
      used.add(pool[k]);
      seq.push(pool[k]);
    }
    const month = 1 + Math.floor(r() * 12);
    sets.push({
      id: `demo-${s}`,
      dj: dj.name,
      title: `${pick(r, ['Live at', 'Boiler', 'Sunrise Set at', 'Radio Show', 'Warehouse'])} ${pick(r, WORDS)}`,
      date: `${2024 + Math.floor(r() * 3)}-${String(month).padStart(2, '0')}-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}`,
      trackIds: seq.map((i) => tracks[i].id),
      source: 'demo',
    });
  }
  cache = { tracks: Object.fromEntries(tracks.map((t) => [t.id, t])), sets };
  return cache;
}
