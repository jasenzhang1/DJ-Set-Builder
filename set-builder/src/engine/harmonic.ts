import type { Track } from './types';

/** Parse Camelot ("8A") or common musical key ("Am", "F#m", "C") into Camelot. */
const MUSICAL_TO_CAMELOT: Record<string, string> = {
  'G#m': '1A', 'Abm': '1A', 'B': '1B', 'D#m': '2A', 'Ebm': '2A', 'F#': '2B', 'Gb': '2B',
  'A#m': '3A', 'Bbm': '3A', 'C#': '3B', 'Db': '3B', 'Fm': '4A', 'G#': '4B', 'Ab': '4B',
  'Cm': '5A', 'D#': '5B', 'Eb': '5B', 'Gm': '6A', 'A#': '6B', 'Bb': '6B', 'Dm': '7A', 'F': '7B',
  'Am': '8A', 'C': '8B', 'Em': '9A', 'G': '9B', 'Bm': '10A', 'D': '10B', 'F#m': '11A', 'Gbm': '11A',
  'A': '11B', 'C#m': '12A', 'Dbm': '12A', 'E': '12B',
};

export function toCamelot(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  const cam = s.toUpperCase().match(/^(1[0-2]|[1-9])([AB])$/);
  if (cam) return `${cam[1]}${cam[2]}`;
  const norm = s.replace(/\s*(min|minor)$/i, 'm').replace(/\s*(maj|major)$/i, '');
  const key = norm.charAt(0).toUpperCase() + norm.slice(1);
  return MUSICAL_TO_CAMELOT[key];
}

function parse(k: string): { n: number; l: string } | null {
  const m = k.match(/^(\d{1,2})([AB])$/);
  return m ? { n: Number(m[1]), l: m[2] } : null;
}

export type KeyRelation = 'same' | 'adjacent' | 'relative' | 'boost' | 'diagonal' | 'clash' | 'unknown';

/** How two Camelot keys relate, from the outgoing track's point of view. */
export function keyRelation(a?: string, b?: string): KeyRelation {
  const pa = a ? parse(a) : null;
  const pb = b ? parse(b) : null;
  if (!pa || !pb) return 'unknown';
  const step = ((pb.n - pa.n) % 12 + 12) % 12; // 0..11 clockwise
  if (pa.l === pb.l) {
    if (step === 0) return 'same';
    if (step === 1 || step === 11) return 'adjacent';
    if (step === 2 || step === 7) return 'boost'; // +2 = whole-tone lift, +7 = semitone lift
    return 'clash';
  }
  if (step === 0) return 'relative';
  if ((pa.l === 'A' && step === 1) || (pa.l === 'B' && step === 11)) return 'diagonal';
  return 'clash';
}

const KEY_SCORE: Record<KeyRelation, number> = {
  same: 1, adjacent: 0.9, relative: 0.85, boost: 0.7, diagonal: 0.6, clash: 0.15, unknown: 0.5,
};

export function keyScore(a?: string, b?: string): number {
  return KEY_SCORE[keyRelation(a, b)];
}

/** Percentage BPM change from a to b, accounting for half/double-time mixing. */
export function bpmDelta(a?: number, b?: number): { pct: number; halfTime: boolean } | null {
  if (!a || !b) return null;
  const direct = (b - a) / a;
  const candidates = [
    { pct: direct, halfTime: false },
    { pct: (b / 2 - a) / a, halfTime: true },
    { pct: (b * 2 - a) / a, halfTime: true },
  ];
  candidates.sort((x, y) => Math.abs(x.pct) - Math.abs(y.pct));
  return { pct: candidates[0].pct * 100, halfTime: candidates[0].halfTime };
}

/** 1 for ≤2% tempo change, falling to 0 at 10%. */
export function bpmScore(a?: number, b?: number): number {
  const d = bpmDelta(a, b);
  if (!d) return 0.5;
  const p = Math.abs(d.pct);
  const base = p <= 2 ? 1 : Math.max(0, 1 - (p - 2) / 8);
  return d.halfTime ? base * 0.8 : base;
}

/** Practical mixing advice for a pair, for beginners. */
export function mixTip(a: Track, b: Track): string {
  const rel = keyRelation(a.key, b.key);
  const d = bpmDelta(a.bpm, b.bpm);
  const p = d ? Math.abs(d.pct) : 0;
  const parts: string[] = [];
  if (d?.halfTime) parts.push('Half/double-time switch — cut on a phrase boundary rather than beat-matching for long.');
  else if (p > 6) parts.push(`Large tempo jump (${p.toFixed(1)}%) — use an echo/reverb out or a hard cut on the drop.`);
  else if (p > 3) parts.push(`Ride the pitch fader over 16–32 bars to cover the ${p.toFixed(1)}% tempo change.`);
  if (rel === 'same' || rel === 'adjacent' || rel === 'relative') parts.push('Harmonically safe: a long 32-bar blend with EQ swaps (bass swap on the drop) works well.');
  else if (rel === 'boost') parts.push('Energy-boost key change: bring it in on the breakdown and let the new key hit at the drop.');
  else if (rel === 'diagonal') parts.push('Mood shift (minor↔major diagonal): keep the overlap short, ~8–16 bars.');
  else if (rel === 'clash') parts.push('Keys clash: avoid overlapping melodies — mix drums-only intro/outro sections or cut.');
  else parts.push('Key unknown: check by ear; start with a short drums-only overlap.');
  const ea = a.energy, eb = b.energy;
  if (ea != null && eb != null && eb - ea >= 2) parts.push('Big energy lift — let the outgoing track break down first.');
  return parts.join(' ');
}
