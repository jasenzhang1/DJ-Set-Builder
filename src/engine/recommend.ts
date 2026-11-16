import type { Track } from './types';
import { scoreTransition, type TransitionGraph, type TransitionScore } from './graph';

export interface Suggestion {
  track: Track;
  score: TransitionScore;
  /** Times played back-to-back, and by how many DJs. */
  count: number;
  djCount: number;
  /** Number of A→X→B paths in the data: "DJs get here via one track". */
  viaPaths: number;
}

/**
 * Sequential collaborative signal: how strongly the crowd connects A to B
 * through one intermediate track, even if nobody played A→B directly.
 */
function twoHop(g: TransitionGraph, from: string): Map<string, number> {
  const res = new Map<string, number>();
  const first = g.out.get(from);
  if (!first) return res;
  for (const [x, e1] of first) {
    if (!e1.count) continue;
    const second = g.out.get(x);
    if (!second) continue;
    for (const [b, e2] of second) {
      if (!e2.count || b === from) continue;
      res.set(b, (res.get(b) ?? 0) + Math.min(e1.count, e2.count));
    }
  }
  return res;
}

export interface NextOptions {
  limit?: number;
  /** Only consider these ids (e.g. the user's library). */
  pool?: Set<string>;
  exclude?: Set<string>;
}

/** Crowd-proven next tracks, best first. */
export function provenNext(g: TransitionGraph, fromId: string, opts: NextOptions = {}): Suggestion[] {
  const a = g.dataset.tracks[fromId];
  const out = g.out.get(fromId);
  if (!a || !out) return [];
  const res: Suggestion[] = [];
  for (const [id, e] of out) {
    if (!e.count || opts.exclude?.has(id) || (opts.pool && !opts.pool.has(id))) continue;
    const b = g.dataset.tracks[id];
    if (!b) continue;
    res.push({ track: b, score: scoreTransition(g, a, b), count: e.count, djCount: e.djs.size, viaPaths: 0 });
  }
  res.sort((x, y) => y.score.total - x.score.total);
  return res.slice(0, opts.limit ?? 15);
}

/**
 * Untested-but-promising transitions: never played back-to-back, but harmonically
 * and rhythmically compatible, ideally connected through the crowd via one hop.
 */
export function discoverNext(g: TransitionGraph, fromId: string, opts: NextOptions = {}): Suggestion[] {
  const a = g.dataset.tracks[fromId];
  if (!a) return [];
  const direct = g.out.get(fromId);
  const hops = twoHop(g, fromId);
  let maxHop = 1;
  for (const v of hops.values()) maxHop = Math.max(maxHop, v);
  const res: Suggestion[] = [];
  for (const b of Object.values(g.dataset.tracks)) {
    if (b.id === fromId || direct?.get(b.id)?.count || opts.exclude?.has(b.id)) continue;
    if (opts.pool && !opts.pool.has(b.id)) continue;
    const s = scoreTransition(g, a, b);
    const via = hops.get(b.id) ?? 0;
    const collab = Math.log1p(via) / Math.log1p(maxHop);
    const total = 0.75 * s.total + 0.25 * collab;
    if (total < 0.45) continue;
    res.push({ track: b, score: { ...s, total }, count: 0, djCount: 0, viaPaths: via });
  }
  res.sort((x, y) => y.score.total - x.score.total);
  return res.slice(0, opts.limit ?? 15);
}

export interface Bridge {
  path: Track[];
  /** Weakest-link-aware score: mean minus a penalty on the worst hop. */
  score: number;
  hops: TransitionScore[];
}

/**
 * Find 1–2 track "bridges" from A to B. Exhaustively trying every combination is
 * O(N²); we prune to each track's strongest neighbours so it stays interactive.
 */
export function findBridges(g: TransitionGraph, fromId: string, toId: string, opts: { limit?: number; pool?: Set<string> } = {}): Bridge[] {
  const tracks = g.dataset.tracks;
  const a = tracks[fromId];
  const z = tracks[toId];
  if (!a || !z) return [];
  const beam = 40;
  const all = Object.values(tracks).filter((t) => t.id !== fromId && t.id !== toId && (!opts.pool || opts.pool.has(t.id)));

  const rank = (from: Track) =>
    all
      .map((t) => ({ t, s: scoreTransition(g, from, t) }))
      .sort((x, y) => y.s.total - x.s.total)
      .slice(0, beam);

  const finish = (path: Track[]): Bridge => {
    const hops: TransitionScore[] = [];
    for (let i = 0; i < path.length - 1; i++) hops.push(scoreTransition(g, path[i], path[i + 1]));
    const mean = hops.reduce((s, h) => s + h.total, 0) / hops.length;
    const worst = Math.min(...hops.map((h) => h.total));
    return { path, hops, score: 0.6 * mean + 0.4 * worst };
  };

  const results: Bridge[] = [];
  const firstHop = rank(a);
  for (const { t: x } of firstHop) {
    results.push(finish([a, x, z]));
  }
  // Two-track bridges: expand the strongest first hops.
  for (const { t: x } of firstHop.slice(0, 15)) {
    for (const { t: y } of rank(x).slice(0, 15)) {
      if (y.id === x.id) continue;
      results.push(finish([a, x, y, z]));
    }
  }
  results.sort((p, q) => q.score - p.score);
  const seen = new Set<string>();
  const unique: Bridge[] = [];
  for (const r of results) {
    const k = r.path.map((t) => t.id).join('|');
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push(r);
    if (unique.length >= (opts.limit ?? 8)) break;
  }
  return unique;
}
