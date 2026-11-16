import type { Dataset, Track } from './types';
import { bpmScore, keyScore } from './harmonic';

/** Evidence that DJs actually played `to` right after `from`. */
export interface EdgeStats {
  /** Times played back-to-back. */
  count: number;
  /** Distinct DJs who played it — guards against one DJ's habit dominating. */
  djs: Set<string>;
  /** Times `to` appeared 2 tracks after `from` (weaker "same vibe" signal). */
  near: number;
  /** Most recent date seen (ISO), if known. */
  lastDate?: string;
}

export interface TrackStats {
  plays: number;
  djs: Set<string>;
  sets: number;
  /** Mean position in sets, 0 = opener, 1 = closer. Tells us where a track "lives". */
  avgPosition: number;
}

export interface TransitionGraph {
  dataset: Dataset;
  out: Map<string, Map<string, EdgeStats>>;
  inc: Map<string, Map<string, EdgeStats>>;
  stats: Map<string, TrackStats>;
  maxPlays: number;
}

function addEdge(m: Map<string, Map<string, EdgeStats>>, a: string, b: string): EdgeStats {
  let inner = m.get(a);
  if (!inner) m.set(a, (inner = new Map()));
  let e = inner.get(b);
  if (!e) inner.set(b, (e = { count: 0, djs: new Set(), near: 0 }));
  return e;
}

/** Mine every set once: O(total tracks played). */
export function buildGraph(dataset: Dataset): TransitionGraph {
  const out = new Map<string, Map<string, EdgeStats>>();
  const inc = new Map<string, Map<string, EdgeStats>>();
  const stats = new Map<string, TrackStats>();
  const posSum = new Map<string, number>();

  for (const set of dataset.sets) {
    const ids = set.trackIds;
    const seen = new Set<string>();
    ids.forEach((id, i) => {
      let s = stats.get(id);
      if (!s) stats.set(id, (s = { plays: 0, djs: new Set(), sets: 0, avgPosition: 0 }));
      s.plays++;
      s.djs.add(set.dj);
      if (!seen.has(id)) { s.sets++; seen.add(id); }
      posSum.set(id, (posSum.get(id) ?? 0) + (ids.length > 1 ? i / (ids.length - 1) : 0.5));

      const next = ids[i + 1];
      if (next && next !== id) {
        for (const [m, a, b] of [[out, id, next], [inc, next, id]] as const) {
          const e = addEdge(m, a, b);
          e.count++;
          e.djs.add(set.dj);
          if (set.date && (!e.lastDate || set.date > e.lastDate)) e.lastDate = set.date;
        }
      }
      const skip = ids[i + 2];
      if (skip && skip !== id) {
        addEdge(out, id, skip).near++;
        addEdge(inc, skip, id).near++;
      }
    });
  }
  let maxPlays = 1;
  for (const [id, s] of stats) {
    s.avgPosition = (posSum.get(id) ?? 0) / s.plays;
    maxPlays = Math.max(maxPlays, s.plays);
  }
  return { dataset, out, inc, stats, maxPlays };
}

function rawEvidence(e: EdgeStats): number {
  // Distinct DJs count more than repeat plays by one DJ; near-misses are a weak signal.
  return Math.log1p(e.count + 1.5 * Math.max(0, e.djs.size - 1) + 0.25 * e.near);
}

/** 0..1 confidence that a transition is crowd-proven. */
export function evidence(g: TransitionGraph, from: string, to: string): number {
  const e = g.out.get(from)?.get(to);
  if (!e || !e.count) return 0;
  // Saturating curve: a single play is already meaningful, many distinct DJs approach 1.
  return 1 - Math.exp(-rawEvidence(e) / 1.2);
}

export interface TransitionScore {
  total: number;
  evidence: number;
  key: number;
  bpm: number;
  energy: number;
  proven: boolean;
}

/**
 * Blend crowd evidence with music theory. Pairs nobody has played can still score
 * well on theory alone — that's how we surface *new* transitions, not just repeats.
 */
export function scoreTransition(g: TransitionGraph, a: Track, b: Track): TransitionScore {
  const ev = evidence(g, a.id, b.id);
  const k = keyScore(a.key, b.key);
  const bp = bpmScore(a.bpm, b.bpm);
  const en = a.energy != null && b.energy != null ? Math.max(0, 1 - Math.abs(b.energy - a.energy) / 4) : 0.5;
  const theory = 0.45 * k + 0.4 * bp + 0.15 * en;
  // Crowd evidence is a bonus on top of theory, so a proven pair always beats an
  // otherwise-identical untested one, while a clash stays penalised.
  const total = 0.78 * theory + 0.25 * ev;
  return { total: Math.min(1, total), evidence: ev, key: k, bpm: bp, energy: en, proven: ev > 0 };
}

/**
 * Hidden-gem score: tracks that DJs place next to big tunes, played by several
 * distinct DJs, but rarely played overall. High = underrated filler candidate.
 */
const gemCache = new WeakMap<TransitionGraph, Map<string, number>>();

export function gemScores(g: TransitionGraph): Map<string, number> {
  const cached = gemCache.get(g);
  if (cached) return cached;
  const res = new Map<string, number>();
  // Popularity as a percentile rank, so "obscure" means obscure relative to this dataset.
  const byPlays = [...g.stats.entries()].sort((a, b) => a[1].plays - b[1].plays);
  const pct = new Map<string, number>();
  byPlays.forEach(([id], i) => pct.set(id, byPlays.length > 1 ? i / (byPlays.length - 1) : 0));
  for (const [id, s] of g.stats) {
    if (s.djs.size < 2) { res.set(id, 0); continue; }
    const pop = pct.get(id) ?? 0;
    let neighbourPop = 0;
    let weight = 0;
    for (const m of [g.out.get(id), g.inc.get(id)]) {
      if (!m) continue;
      for (const [nid, e] of m) {
        if (!e.count) continue;
        const np = (g.stats.get(nid)?.plays ?? 0) / g.maxPlays;
        neighbourPop += np * e.count;
        weight += e.count;
      }
    }
    const company = weight ? neighbourPop / weight : 0; // how big are the tracks it's mixed with
    const djSpread = Math.min(1, s.djs.size / 5);
    const obscurity = Math.pow(1 - pop, 1.5);
    res.set(id, Math.sqrt(company) * djSpread * obscurity);
  }
  // Normalise to 0..1
  let max = 1e-9;
  for (const v of res.values()) max = Math.max(max, v);
  for (const [k, v] of res) res.set(k, v / max);
  gemCache.set(g, res);
  return res;
}
