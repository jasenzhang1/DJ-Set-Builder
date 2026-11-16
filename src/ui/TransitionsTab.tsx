import { useMemo, useState } from 'react';
import { discoverNext, findBridges, provenNext, scoreTransition, type Track } from '../engine';
import type { AppData } from './store';
import { Meta, TrackSearch, TransitionInfo, trackLabel } from './components';

export function TransitionsTab({ data }: { data: AppData }) {
  const { graph, library } = data;
  const [from, setFrom] = useState<Track | null>(null);
  const [to, setTo] = useState<Track | null>(null);
  const [mine, setMine] = useState(false);
  const pool = mine && library.size ? library : undefined;

  const proven = useMemo(() => (from ? provenNext(graph, from.id, { pool, limit: 10 }) : []), [graph, from, pool]);
  const fresh = useMemo(() => (from ? discoverNext(graph, from.id, { pool, limit: 10 }) : []), [graph, from, pool]);
  const bridges = useMemo(() => (from && to ? findBridges(graph, from.id, to.id, { pool, limit: 6 }) : []), [graph, from, to, pool]);
  const direct = from && to ? scoreTransition(graph, from, to) : null;
  const stats = from ? graph.stats.get(from.id) : undefined;

  return (
    <div className="build">
      <section className="card">
        <h2>Transition explorer</h2>
        <p className="hint">Pick a track to see what the pros play after it, plus untested pairings that should work. Add a destination to find bridge tracks between two songs that don’t mix directly.</p>
        <div className="two">
          <div>
            <div className="lane-label">From</div>
            {from ? <Picked t={from} onClear={() => setFrom(null)} /> : <TrackSearch graph={graph} onPick={setFrom} placeholder="Start track…" />}
          </div>
          <div>
            <div className="lane-label">To (optional)</div>
            {to ? <Picked t={to} onClear={() => setTo(null)} /> : <TrackSearch graph={graph} onPick={setTo} placeholder="Destination track…" />}
          </div>
        </div>
        {library.size > 0 && (
          <label className="check"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only suggest tracks from my library</label>
        )}
        {stats && (
          <p className="hint">
            Played {stats.plays}× by {stats.djs.size} DJs · usually {stats.avgPosition < 0.33 ? 'early (warm-up)' : stats.avgPosition < 0.66 ? 'mid-set' : 'late (peak/closing)'}
          </p>
        )}
      </section>

      {from && to && direct && (
        <section className="card">
          <h2>Bridges: {from.title} → {to.title}</h2>
          <div className="direct">
            <span className="muted">Direct mix:</span>
            <TransitionInfo graph={graph} a={from} b={to} score={direct} compact />
          </div>
          <ol className="bridges">
            {bridges.map((b, i) => (
              <li key={i}>
                <div className="bridge-score">{Math.round(b.score * 100)}</div>
                <div className="grow">
                  {b.path.map((t, j) => (
                    <div key={t.id + j}>
                      {j > 0 && <TransitionInfo graph={graph} a={b.path[j - 1]} b={t} score={b.hops[j - 1]} compact />}
                      <div className={`bridge-track ${j === 0 || j === b.path.length - 1 ? 'muted' : ''}`}>
                        <span className="ellipsis">{trackLabel(t)}</span> <Meta t={t} />
                      </div>
                    </div>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {from && (
        <div className="grid2">
          <section className="card">
            <h2>Crowd-proven next</h2>
            {proven.length === 0 && <p className="hint">No recorded transitions out of this track yet.</p>}
            <SuggestionList graph={graph} from={from} items={proven} onPick={setFrom} />
          </section>
          <section className="card">
            <h2>Untested but promising</h2>
            <p className="hint">Never played back-to-back in the data, but compatible in key, tempo and energy — and often connected through one shared track.</p>
            <SuggestionList graph={graph} from={from} items={fresh} onPick={setFrom} />
          </section>
        </div>
      )}
    </div>
  );
}

function Picked({ t, onClear }: { t: Track; onClear: () => void }) {
  return (
    <div className="picked">
      <div className="grow">
        <div className="ellipsis">{trackLabel(t)}</div>
        <Meta t={t} />
      </div>
      <button className="icon" aria-label="Clear" onClick={onClear}>✕</button>
    </div>
  );
}

function SuggestionList({ graph, from, items, onPick }: { graph: AppData['graph']; from: Track; items: ReturnType<typeof provenNext>; onPick: (t: Track) => void }) {
  return (
    <ul className="suggestions">
      {items.map((s) => (
        <li key={s.track.id}>
          <button className="linkish" onClick={() => onPick(s.track)} title="Explore from this track">
            <span className="ellipsis">{trackLabel(s.track)}</span>
          </button>
          <Meta t={s.track} />
          <TransitionInfo graph={graph} a={from} b={s.track} score={s.score} compact />
          {s.viaPaths > 0 && <div className="muted small">Connected via {s.viaPaths} shared play{s.viaPaths === 1 ? '' : 's'}</div>}
        </li>
      ))}
    </ul>
  );
}
