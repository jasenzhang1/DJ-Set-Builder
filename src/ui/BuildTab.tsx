import { useMemo, useState } from 'react';
import { buildSet, interpolateCurve, slotAlternatives, type BuildResult, type Pin } from '../engine';
import type { AppData } from './store';
import { usePersisted } from './store';
import { CurveEditor, Meta, ScoreBar, TrackSearch, TransitionInfo, trackLabel, type CurvePoint } from './components';

const PRESETS: Record<string, CurvePoint[]> = {
  'Warm-up → Peak': [
    { x: 0, bpm: 120, energy: 4 }, { x: 0.25, bpm: 122, energy: 5 }, { x: 0.5, bpm: 124, energy: 6.5 },
    { x: 0.75, bpm: 126, energy: 8.5 }, { x: 0.9, bpm: 128, energy: 9.5 }, { x: 1, bpm: 127, energy: 8 },
  ],
  'Peak time': [
    { x: 0, bpm: 126, energy: 7 }, { x: 0.25, bpm: 128, energy: 8.5 }, { x: 0.5, bpm: 130, energy: 9 },
    { x: 0.75, bpm: 132, energy: 9.5 }, { x: 0.9, bpm: 132, energy: 10 }, { x: 1, bpm: 130, energy: 8.5 },
  ],
  'Sunset arc': [
    { x: 0, bpm: 118, energy: 3 }, { x: 0.25, bpm: 121, energy: 5 }, { x: 0.5, bpm: 124, energy: 7 },
    { x: 0.7, bpm: 125, energy: 8 }, { x: 0.85, bpm: 123, energy: 6 }, { x: 1, bpm: 120, energy: 4 },
  ],
  'Rollercoaster': [
    { x: 0, bpm: 122, energy: 5 }, { x: 0.2, bpm: 125, energy: 8 }, { x: 0.4, bpm: 124, energy: 5.5 },
    { x: 0.6, bpm: 127, energy: 9 }, { x: 0.8, bpm: 126, energy: 6 }, { x: 1, bpm: 129, energy: 9.5 },
  ],
};

export function BuildTab({ data }: { data: AppData }) {
  const { graph, library } = data;
  const tracks = graph.dataset.tracks;
  const [count, setCount] = usePersisted('dsb.count', 16);
  const [points, setPoints] = usePersisted<CurvePoint[]>('dsb.curve', PRESETS['Warm-up → Peak']);
  const [pins, setPins] = usePersisted<Pin[]>('dsb.pins', []);
  const [discovery, setDiscovery] = usePersisted('dsb.discovery', 0.5);
  const [gemBias, setGemBias] = usePersisted('dsb.gem', 0.5);
  const [excluded, setExcluded] = usePersisted<string[]>('dsb.excluded', []);
  const [result, setResult] = useState<BuildResult | null>(null);
  const [altFor, setAltFor] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const slots = useMemo(() => interpolateCurve(points, count), [points, count]);
  const validPins = pins.filter((p) => tracks[p.trackId]);
  const hasLibrary = library.size > 0;

  const run = (overridePins = validPins, overrideExcluded = excluded) => {
    const res = buildSet(graph, { slots, pins: overridePins, library, discovery, gemBias, exclude: new Set(overrideExcluded) });
    setResult(res);
    setAltFor(null);
  };

  const seq = result?.slots.map((s) => s.track.id) ?? [];
  const alts = useMemo(
    () => (altFor != null && result ? slotAlternatives(graph, seq, altFor, slots[altFor] ?? result.slots[altFor].target, { gemBias, pool: hasLibrary && discovery === 0 ? library : undefined }) : []),
    [altFor, result, graph],
  );

  const replaceSlot = (i: number, id: string) => {
    if (!result) return;
    // Lock everything currently in the set in place, swap one, rebuild transitions.
    const newPins = result.slots.map((s, j) => ({ trackId: j === i ? id : s.track.id, slot: j }));
    const res = buildSet(graph, { slots, pins: newPins, library, discovery: 1, gemBias, exclude: new Set(excluded) });
    // Keep the user's real pins tagged as pinned.
    const realPins = new Set(validPins.map((p) => p.trackId));
    res.slots.forEach((s) => {
      if (!realPins.has(s.track.id)) s.tags = s.tags.filter((t) => t !== 'pinned').concat(library.has(s.track.id) ? 'library' : 'discovery');
    });
    setResult(res);
    setAltFor(null);
  };

  const pinAt = (i: number) => {
    if (!result) return;
    const id = result.slots[i].track.id;
    const next = [...validPins.filter((p) => p.trackId !== id), { trackId: id, slot: i }];
    setPins(next);
    setResult({ ...result, slots: result.slots.map((s, j) => (j === i && !s.tags.includes('pinned') ? { ...s, tags: ['pinned', ...s.tags.filter((t) => t !== 'library' && t !== 'discovery')] } : s)) });
  };

  const exclude = (i: number) => {
    if (!result) return;
    const id = result.slots[i].track.id;
    const nextEx = [...excluded, id];
    setExcluded(nextEx);
    const nextPins = validPins.filter((p) => p.trackId !== id);
    setPins(nextPins);
    run(nextPins, nextEx);
  };

  const copy = async () => {
    if (!result) return;
    const text = result.slots.map((s, i) => `${String(i + 1).padStart(2, '0')}. ${s.track.artist} - ${s.track.title}${s.track.bpm ? ` | ${s.track.bpm}` : ''}${s.track.key ? ` | ${s.track.key}` : ''}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt('Copy your set:', text);
    }
  };

  const avg = result && result.slots.length > 1 ? result.slots.slice(1).reduce((s, x) => s + (x.transition?.total ?? 0), 0) / (result.slots.length - 1) : 0;
  const proven = result ? result.slots.filter((s) => s.transition?.proven).length : 0;

  return (
    <div className="build">
      <section className="card">
        <div className="card-head">
          <h2>1 · Shape the night</h2>
          <div className="chips">
            {Object.keys(PRESETS).map((k) => (
              <button key={k} className="chip" onClick={() => setPoints(PRESETS[k])}>{k}</button>
            ))}
          </div>
        </div>
        <p className="hint">Drag the handles to set energy and tempo across the set. Dots show each track slot.</p>
        <CurveEditor points={points} onChange={setPoints} slots={slots} />
        <label className="field">
          <span>Tracks in set: <b>{count}</b> <span className="muted">(~{Math.round(count * 4.5)} min)</span></span>
          <input type="range" min={6} max={40} value={count} onChange={(e) => setCount(Number(e.target.value))} />
        </label>
      </section>

      <section className="card">
        <h2>2 · Must-play tracks</h2>
        <p className="hint">Add the songs you definitely want. Leave “Anywhere” and the builder puts them where they fit the curve best.</p>
        <TrackSearch graph={graph} exclude={new Set(validPins.map((p) => p.trackId))} onPick={(t) => setPins([...validPins, { trackId: t.id }])} placeholder="Add a must-play track…" />
        {validPins.length > 0 && (
          <ul className="pins">
            {validPins.map((p) => (
              <li key={p.trackId}>
                <div className="grow">
                  <div className="ellipsis">{trackLabel(tracks[p.trackId])}</div>
                  <Meta t={tracks[p.trackId]} />
                </div>
                <select value={p.slot ?? ''} aria-label="Slot" onChange={(e) => setPins(validPins.map((q) => (q.trackId === p.trackId ? { ...q, slot: e.target.value === '' ? undefined : Number(e.target.value) } : q)))}>
                  <option value="">Anywhere</option>
                  {Array.from({ length: count }, (_, i) => (
                    <option key={i} value={i}>#{i + 1}{i === 0 ? ' (opener)' : i === count - 1 ? ' (closer)' : ''}</option>
                  ))}
                </select>
                <button className="icon" aria-label="Remove" onClick={() => setPins(validPins.filter((q) => q.trackId !== p.trackId))}>✕</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2>3 · Fill the blanks</h2>
        {!hasLibrary && <p className="hint">No library added — the builder draws from the whole dataset. Add the songs you know on the <b>Data</b> tab to stay in familiar territory.</p>}
        <label className="field">
          <span>Discovery: <b>{discovery === 0 ? (hasLibrary ? 'only my library' : 'safe picks') : discovery < 0.5 ? 'mostly familiar' : discovery < 1 ? 'balanced' : 'go exploring'}</b></span>
          <input type="range" min={0} max={1} step={0.1} value={discovery} onChange={(e) => setDiscovery(Number(e.target.value))} />
        </label>
        <label className="field">
          <span>Underrated fillers: <b>{gemBias === 0 ? 'off' : gemBias < 0.5 ? 'a few' : gemBias < 1 ? 'some' : 'lots'}</b></span>
          <input type="range" min={0} max={1} step={0.1} value={gemBias} onChange={(e) => setGemBias(Number(e.target.value))} />
        </label>
        {excluded.length > 0 && (
          <p className="hint">{excluded.length} track{excluded.length === 1 ? '' : 's'} excluded. <button className="link" onClick={() => setExcluded([])}>Reset</button></p>
        )}
        <button className="primary" onClick={() => run()} disabled={!Object.keys(tracks).length}>Build my set</button>
      </section>

      {result && (
        <section className="card result">
          <div className="card-head">
            <h2>Your set</h2>
            <button className="chip" onClick={copy}>{copied ? 'Copied ✓' : 'Copy tracklist'}</button>
          </div>
          <div className="summary">
            <div><b>{Math.round(avg * 100)}</b><span>avg transition</span></div>
            <div><b>{proven}/{Math.max(0, result.slots.length - 1)}</b><span>crowd-proven</span></div>
            <div><b>{result.slots.filter((s) => s.tags.includes('gem')).length}</b><span>hidden gems</span></div>
          </div>
          {result.unplacedPins.length > 0 && <p className="warn">Couldn’t place: {result.unplacedPins.map((id) => trackLabel(tracks[id])).join(', ')}</p>}
          <ol className="setlist">
            {result.slots.map((s, i) => (
              <li key={s.track.id + i}>
                {s.transition && i > 0 && <TransitionInfo graph={graph} a={result.slots[i - 1].track} b={s.track} score={s.transition} />}
                <div className={`slot ${altFor === i ? 'active' : ''}`}>
                  <span className="num">{i + 1}</span>
                  <div className="grow">
                    <div className="ellipsis title">{trackLabel(s.track)}</div>
                    <div className="row">
                      <Meta t={s.track} />
                      {s.tags.map((t) => <span key={t} className={`tag tag-${t}`}>{t === 'gem' ? '💎 gem' : t}</span>)}
                    </div>
                    <div className="target muted">target {Math.round(s.target.bpm)} BPM · E{s.target.energy.toFixed(1)} · fit {Math.round(s.fit * 100)}%</div>
                  </div>
                  <div className="actions">
                    <button className="icon" title="Swap for an alternative" aria-label="Swap" onClick={() => setAltFor(altFor === i ? null : i)}>⇄</button>
                    <button className="icon" title="Pin here" aria-label="Pin here" onClick={() => pinAt(i)}>📌</button>
                    <button className="icon" title="Never use this track" aria-label="Exclude" onClick={() => exclude(i)}>✕</button>
                  </div>
                </div>
                {altFor === i && (
                  <ul className="alts">
                    {alts.map((a) => (
                      <li key={a.track.id} onClick={() => replaceSlot(i, a.track.id)}>
                        <div className="grow">
                          <div className="ellipsis">{trackLabel(a.track)}</div>
                          <Meta t={a.track} />
                        </div>
                        <span className="alt-scores">
                          {a.inScore && <span title="from previous">in <ScoreBar value={a.inScore.total} /></span>}
                          {a.outScore && <span title="into next">out <ScoreBar value={a.outScore.total} /></span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
