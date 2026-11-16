export * from './types';
export * from './normalize';
export * from './harmonic';
export * from './graph';
export * from './recommend';
export * from './builder';
export * from './parse';
export { demoDataset } from './seed';

import type { Dataset } from './types';

/** Merge datasets; later track metadata fills gaps but never overwrites known values. */
export function mergeDatasets(...ds: Dataset[]): Dataset {
  const tracks: Dataset['tracks'] = {};
  const sets: Dataset['sets'] = [];
  for (const d of ds) {
    for (const t of Object.values(d.tracks)) {
      const e = tracks[t.id];
      tracks[t.id] = e ? { ...t, ...e, bpm: e.bpm ?? t.bpm, key: e.key ?? t.key, energy: e.energy ?? t.energy, genre: e.genre ?? t.genre } : t;
    }
    sets.push(...d.sets);
  }
  return { tracks, sets };
}
