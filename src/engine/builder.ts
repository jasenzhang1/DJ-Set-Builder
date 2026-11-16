import type { Pin, SlotTarget, Track } from './types';
import { gemScores, scoreTransition, type TransitionGraph, type TransitionScore } from './graph';

export interface BuildOptions {
  slots: SlotTarget[];
  pins: Pin[];
  /** Tracks the user knows/owns. Empty = draw from the whole dataset. */
  library: Set<string>;
  /**
   * 0 = only the user's library (plus pins) and crowd-proven mixes;
   * 1 = freely pull in new tracks and try untested transitions.
   */
  discovery: number;
  /** 0..1 how much to favour underrated "hidden gem" fillers. */
  gemBias: number;
  /** Tracks to never use. */
  exclude?: Set<string>;
  beamWidth?: number;
}

export type SlotTag = 'pinned' | 'library' | 'discovery' | 'gem';

export interface BuiltSlot {
  track: Track;
  target: SlotTarget;
  fit: number;
  transition?: TransitionScore;
  tags: SlotTag[];
}

export interface BuildResult {
  slots: BuiltSlot[];
  score: number;
  unplacedPins: string[];
}

/** How well a track matches the curve at a slot, 0..1. Unknown metadata is neutral. */
export function fitScore(t: Track, target: SlotTarget): number {
  const b = t.bpm ? Math.max(0, 1 - Math.abs(t.bpm - target.bpm) / (target.bpm * 0.06)) : 0.5;
  const e = t.energy != null ? Math.max(0, 1 - Math.abs(t.energy - target.energy) / 3.5) : 0.5;
  return 0.5 * b + 0.5 * e;
}

interface Beam {
  seq: string[];
  used: Set<string>;
  score: number;
  floatingLeft: number;
}

/** Linear interpolation of control points (0..1 positions) into n slot targets. */
export function interpolateCurve(points: { x: number; bpm: number; energy: number }[], n: number): SlotTarget[] {
  const pts = [...points].sort((a, b) => a.x - b.x);
  const out: SlotTarget[] = [];
  for (let i = 0; i < n; i++) {
    const x = n === 1 ? 0 : i / (n - 1);
    let j = 0;
    while (j < pts.length - 2 && pts[j + 1].x < x) j++;
    const p = pts[j], q = pts[Math.min(j + 1, pts.length - 1)];
    const f = q.x === p.x ? 0 : Math.min(1, Math.max(0, (x - p.x) / (q.x - p.x)));
    out.push({ bpm: p.bpm + (q.bpm - p.bpm) * f, energy: p.energy + (q.energy - p.energy) * f });
  }
  return out;
}

/**
 * Beam search over slot positions. Each step extends the best partial sets with
 * candidates that fit the slot's curve target and connect well from the previous
 * track. Evaluating every ordering is factorial; the beam keeps it ~O(slots × beam × K).
 */
export function buildSet(g: TransitionGraph, opts: BuildOptions): BuildResult {
  const tracks = g.dataset.tracks;
  const n = opts.slots.length;
  const gems = gemScores(g);
  const exclude = opts.exclude ?? new Set<string>();
  const beamWidth = opts.beamWidth ?? 60;

  const fixed = new Map<number, string>();
  const floating = new Set<string>();
  for (const p of opts.pins) {
    if (!tracks[p.trackId]) continue;
    if (p.slot != null && p.slot >= 0 && p.slot < n && !fixed.has(p.slot)) fixed.set(p.slot, p.trackId);
    else floating.add(p.trackId);
  }
  const pinnedIds = new Set([...fixed.values(), ...floating]);
  const fixedIds = new Set(fixed.values());
  for (const id of fixedIds) floating.delete(id);

  const hasLibrary = opts.library.size > 0;
  const libPenalty = hasLibrary ? 0.35 * (1 - opts.discovery) : 0;
  const allowOutside = !hasLibrary || opts.discovery > 0;
  const pool = Object.values(tracks).filter(
    (t) => !exclude.has(t.id) && !pinnedIds.has(t.id) && (allowOutside || opts.library.has(t.id)),
  );

  const nodeValue = (t: Track, i: number): number => {
    let v = 1.1 * fitScore(t, opts.slots[i]);
    if (pinnedIds.has(t.id)) v += 0.6;
    else if (hasLibrary && !opts.library.has(t.id)) v -= libPenalty;
    v += 0.35 * opts.gemBias * (gems.get(t.id) ?? 0);
    return v;
  };

  const K = 30;
  let beams: Beam[] = [{ seq: [], used: new Set(), score: 0, floatingLeft: floating.size }];
  for (let i = 0; i < n; i++) {
    const freeSlotsLeft = [...Array(n - i).keys()].filter((k) => !fixed.has(i + k)).length;
    // Pre-rank pool by curve fit once per slot.
    const byFit = fixed.has(i)
      ? []
      : pool
          .map((t) => ({ t, v: nodeValue(t, i) }))
          .sort((a, b) => b.v - a.v)
          .slice(0, K)
          .map((x) => x.t);

    const next: Beam[] = [];
    for (const beam of beams) {
      const prev = beam.seq.length ? tracks[beam.seq[beam.seq.length - 1]] : undefined;
      let cands: Track[];
      if (fixed.has(i)) cands = [tracks[fixed.get(i)!]];
      else {
        const unplaced = [...floating].filter((id) => !beam.used.has(id)).map((id) => tracks[id]);
        if (unplaced.length >= freeSlotsLeft) cands = unplaced; // must place pins now
        else {
          const set = new Map<string, Track>();
          for (const t of unplaced) set.set(t.id, t);
          for (const t of byFit) set.set(t.id, t);
          // Also consider what DJs actually play after the previous track.
          const out = prev && g.out.get(prev.id);
          if (out) {
            const top = [...out.entries()].filter(([, e]) => e.count).sort((x, y) => y[1].count - x[1].count).slice(0, 12);
            for (const [id] of top) {
              const t = tracks[id];
              if (t && !exclude.has(id) && (allowOutside || opts.library.has(id) || pinnedIds.has(id))) set.set(id, t);
            }
          }
          cands = [...set.values()];
        }
      }
      for (const c of cands) {
        if (beam.used.has(c.id)) continue;
        // Fixed pins later in the set must stay available.
        if (!fixed.has(i) && fixedIds.has(c.id)) continue;
        let trans = 0.5;
        if (prev) {
          const ts = scoreTransition(g, prev, c);
          // At high discovery, nudge towards untested-but-sound pairings to surface new mixes.
          trans = ts.total + (ts.proven ? 0 : 0.18 * Math.max(0, opts.discovery - 0.4) * (ts.key * ts.bpm));
        }
        const used = new Set(beam.used);
        used.add(c.id);
        next.push({
          seq: [...beam.seq, c.id],
          used,
          score: beam.score + nodeValue(c, i) + 1.6 * trans,
          floatingLeft: beam.floatingLeft - (floating.has(c.id) ? 1 : 0),
        });
      }
    }
    // Diversity: keep at most a few beams ending in the same track.
    next.sort((a, b) => b.score - a.score);
    const perEnd = new Map<string, number>();
    beams = [];
    for (const b of next) {
      const end = b.seq[b.seq.length - 1];
      const c = perEnd.get(end) ?? 0;
      if (c >= 3) continue;
      perEnd.set(end, c + 1);
      beams.push(b);
      if (beams.length >= beamWidth) break;
    }
    if (!beams.length) break;
  }

  const best = beams.sort((a, b) => b.score - a.score)[0];
  const seq = best?.seq ?? [];
  const slots: BuiltSlot[] = seq.map((id, i) => {
    const t = tracks[id];
    const prev = i ? tracks[seq[i - 1]] : undefined;
    const tags: SlotTag[] = [];
    if (pinnedIds.has(id)) tags.push('pinned');
    else if (opts.library.has(id)) tags.push('library');
    else tags.push('discovery');
    if ((gems.get(id) ?? 0) > 0.55 && !pinnedIds.has(id)) tags.push('gem');
    return { track: t, target: opts.slots[i], fit: fitScore(t, opts.slots[i]), transition: prev ? scoreTransition(g, prev, t) : undefined, tags };
  });
  const placed = new Set(seq);
  return {
    slots,
    score: best ? best.score / Math.max(1, n) : 0,
    unplacedPins: [...pinnedIds].filter((id) => !placed.has(id)),
  };
}

/** Alternatives for one slot given its neighbours — the "fill in the blank" view. */
export function slotAlternatives(
  g: TransitionGraph,
  seq: string[],
  i: number,
  target: SlotTarget,
  opts: { pool?: Set<string>; limit?: number; gemBias?: number } = {},
): { track: Track; score: number; inScore?: TransitionScore; outScore?: TransitionScore }[] {
  const tracks = g.dataset.tracks;
  const prev = i > 0 ? tracks[seq[i - 1]] : undefined;
  const next = i < seq.length - 1 ? tracks[seq[i + 1]] : undefined;
  const used = new Set(seq);
  const gems = gemScores(g);
  const res = [];
  for (const t of Object.values(tracks)) {
    if (used.has(t.id) || (opts.pool && !opts.pool.has(t.id))) continue;
    const inScore = prev ? scoreTransition(g, prev, t) : undefined;
    const outScore = next ? scoreTransition(g, t, next) : undefined;
    const score =
      fitScore(t, target) * 0.6 + (inScore?.total ?? 0.5) + (outScore?.total ?? 0.5) + 0.3 * (opts.gemBias ?? 0) * (gems.get(t.id) ?? 0);
    res.push({ track: t, score, inScore, outScore });
  }
  res.sort((a, b) => b.score - a.score);
  return res.slice(0, opts.limit ?? 8);
}
