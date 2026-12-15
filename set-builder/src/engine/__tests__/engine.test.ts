import { describe, expect, it } from 'vitest';
import {
  buildGraph, buildSet, demoDataset, discoverNext, findBridges, gemScores, interpolateCurve,
  keyRelation, parseTracklists, parseTrackLine, provenNext, toCamelot, bpmDelta, mergeDatasets, slotAlternatives,
} from '..';
import type { Dataset } from '../types';

describe('harmonic rules', () => {
  it('parses keys', () => {
    expect(toCamelot('Am')).toBe('8A');
    expect(toCamelot('8a')).toBe('8A');
    expect(toCamelot('F# minor')).toBe('11A');
  });
  it('classifies relations', () => {
    expect(keyRelation('8A', '8A')).toBe('same');
    expect(keyRelation('8A', '9A')).toBe('adjacent');
    expect(keyRelation('12A', '1A')).toBe('adjacent');
    expect(keyRelation('8A', '8B')).toBe('relative');
    expect(keyRelation('8A', '10A')).toBe('boost');
    expect(keyRelation('8A', '9B')).toBe('diagonal');
    expect(keyRelation('8A', '2B')).toBe('clash');
  });
  it('handles half-time BPM', () => {
    expect(bpmDelta(87, 174)!.halfTime).toBe(true);
    expect(Math.abs(bpmDelta(124, 126)!.pct - 1.61)).toBeLessThan(0.01);
  });
});

describe('parsing', () => {
  it('parses tracklist lines', () => {
    const t = parseTrackLine('03. Some Artist - Big Tune (Extended Mix) [LABEL] | 126 | Am | 8')!;
    expect(t.artist).toBe('Some Artist');
    expect(t.title).toBe('Big Tune (Extended Mix)');
    expect(t.bpm).toBe(126);
    expect(t.key).toBe('8A');
    expect(t.energy).toBe(8);
    expect(parseTrackLine('ID - ID')).toBeNull();
    expect(parseTrackLine('[12:30] A - B')!.artist).toBe('A');
  });
  it('treats original mix and feat. as the same track', () => {
    expect(parseTrackLine('A - Song (Original Mix)')!.id).toBe(parseTrackLine('a - song')!.id);
  });
  it('parses multiple sets', () => {
    const { sets, tracks } = parseTracklists(`# DJ One - Live 2026-01-02\n1. A - X\n2. B - Y\n3. ID - ID\n# DJ Two\nA - X\nC - Z`);
    expect(sets).toHaveLength(2);
    expect(sets[0].dj).toBe('DJ One');
    expect(sets[0].date).toBe('2026-01-02');
    expect(sets[0].trackIds).toHaveLength(2);
    expect(tracks).toHaveLength(3);
  });
});

const tiny: Dataset = (() => {
  const t = (id: string, bpm: number, key: string, energy: number) => ({ id, artist: id, title: id, bpm, key, energy });
  const tracks = Object.fromEntries(
    [t('a', 124, '8A', 5), t('b', 125, '9A', 6), t('c', 126, '9A', 7), t('d', 126, '3B', 7), t('e', 128, '10A', 8)].map((x) => [x.id, x]),
  );
  return {
    tracks,
    sets: [
      { id: '1', dj: 'x', trackIds: ['a', 'b', 'c'] },
      { id: '2', dj: 'y', trackIds: ['a', 'b', 'e'] },
      { id: '3', dj: 'z', trackIds: ['d', 'c', 'e'] },
    ],
  };
})();

describe('graph mining', () => {
  const g = buildGraph(tiny);
  it('counts transitions and distinct DJs', () => {
    const e = g.out.get('a')!.get('b')!;
    expect(e.count).toBe(2);
    expect(e.djs.size).toBe(2);
    expect(g.out.get('a')!.get('c')!.near).toBe(1);
  });
  it('ranks proven next tracks', () => {
    expect(provenNext(g, 'a')[0].track.id).toBe('b');
  });
  it('discovers unplayed but compatible tracks', () => {
    const ids = discoverNext(g, 'a').map((s) => s.track.id);
    expect(ids).not.toContain('b');
    expect(ids).toContain('c');
  });
  it('finds bridges', () => {
    const br = findBridges(g, 'a', 'e');
    expect(br.length).toBeGreaterThan(0);
    expect(br[0].path[0].id).toBe('a');
    expect(br[0].path[br[0].path.length - 1].id).toBe('e');
  });
  it('merges datasets without losing metadata', () => {
    const m = mergeDatasets(tiny, { tracks: { a: { id: 'a', artist: 'a', title: 'a' } }, sets: [] });
    expect(m.tracks.a.bpm).toBe(124);
  });
});

describe('set builder (demo data)', () => {
  const ds = demoDataset();
  const g = buildGraph(ds);
  const slots = interpolateCurve(
    [{ x: 0, bpm: 121, energy: 4 }, { x: 0.7, bpm: 127, energy: 9 }, { x: 1, bpm: 124, energy: 6 }],
    16,
  );

  it('demo dataset has structure', () => {
    expect(Object.keys(ds.tracks).length).toBe(420);
    expect(ds.sets.length).toBe(320);
    const gems = gemScores(g);
    expect([...gems.values()].some((v) => v > 0.5)).toBe(true);
  });

  it('builds a full set honouring pins and the curve', () => {
    const ids = Object.keys(ds.tracks);
    const fixedPin = ids[5];
    const floatPin = ids[10];
    const res = buildSet(g, { slots, pins: [{ trackId: fixedPin, slot: 15 }, { trackId: floatPin }], library: new Set(), discovery: 1, gemBias: 0.5 });
    expect(res.slots).toHaveLength(16);
    expect(res.slots[15].track.id).toBe(fixedPin);
    expect(res.slots.map((s) => s.track.id)).toContain(floatPin);
    expect(res.unplacedPins).toHaveLength(0);
    expect(new Set(res.slots.map((s) => s.track.id)).size).toBe(16);
    // Energy should rise towards the peak.
    const e = res.slots.map((s) => s.track.energy!);
    expect(e.slice(9, 12).reduce((a, b) => a + b) / 3).toBeGreaterThan(e.slice(0, 3).reduce((a, b) => a + b) / 3);
    const alts = slotAlternatives(g, res.slots.map((s) => s.track.id), 3, slots[3]);
    expect(alts.length).toBeGreaterThan(0);
  });

  it('respects library-only mode', () => {
    const lib = new Set(Object.keys(ds.tracks).slice(0, 60));
    const res = buildSet(g, { slots, pins: [], library: lib, discovery: 0, gemBias: 0 });
    expect(res.slots.every((s) => lib.has(s.track.id))).toBe(true);
  });
});
