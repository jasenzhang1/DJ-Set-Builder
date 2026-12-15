import { useMemo, useRef, useState, type ReactNode } from 'react';
import { bpmDelta, keyRelation, mixTip, normalizePart, type Track, type TransitionScore, type TransitionGraph } from '../engine';

export function trackLabel(t: Track) {
  return `${t.artist} – ${t.title}`;
}

export function Meta({ t }: { t: Track }) {
  return (
    <span className="meta">
      {t.bpm ? <span>{Math.round(t.bpm)} BPM</span> : <span className="muted">? BPM</span>}
      {t.key ? <span>{t.key}</span> : <span className="muted">? key</span>}
      {t.energy != null ? <span>E{t.energy}</span> : <span className="muted">E?</span>}
      {t.genre && <span className="muted">{t.genre}</span>}
    </span>
  );
}

export function TrackSearch({ graph, onPick, placeholder, exclude }: { graph: TransitionGraph; onPick: (t: Track) => void; placeholder?: string; exclude?: Set<string> }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const results = useMemo(() => {
    const n = normalizePart(q);
    if (n.length < 2) return [];
    const terms = n.split(' ');
    return Object.values(graph.dataset.tracks)
      .filter((t) => !exclude?.has(t.id) && terms.every((term) => t.id.includes(term)))
      .sort((a, b) => (graph.stats.get(b.id)?.plays ?? 0) - (graph.stats.get(a.id)?.plays ?? 0))
      .slice(0, 8);
  }, [q, graph, exclude]);
  const pick = (t: Track) => {
    onPick(t);
    setQ('');
    setOpen(false);
  };
  return (
    <div className="search">
      <input
        value={q}
        placeholder={placeholder ?? 'Search artist or title…'}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) pick(results[0]); }}
        aria-label={placeholder ?? 'Search tracks'}
      />
      {open && results.length > 0 && (
        <ul className="dropdown" role="listbox">
          {results.map((t) => (
            <li key={t.id} role="option" aria-selected={false} onMouseDown={(e) => { e.preventDefault(); pick(t); }}>
              <div className="ellipsis">{trackLabel(t)}</div>
              <Meta t={t} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const REL_LABEL: Record<string, string> = {
  same: 'same key', adjacent: '±1 smooth', relative: 'relative maj/min', boost: 'energy boost', diagonal: 'diagonal', clash: 'key clash', unknown: 'key ?',
};

export function ScoreBar({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  const cls = value >= 0.75 ? 'good' : value >= 0.55 ? 'ok' : 'weak';
  return (
    <span className={`scorebar ${cls}`} title={`Transition score ${pct}/100`}>
      <span className="track"><i style={{ width: `${pct}%` }} /></span>
      <b>{pct}</b>
    </span>
  );
}

export function TransitionInfo({ graph, a, b, score, compact }: { graph: TransitionGraph; a: Track; b: Track; score: TransitionScore; compact?: boolean }) {
  const e = graph.out.get(a.id)?.get(b.id);
  const rel = keyRelation(a.key, b.key);
  const d = bpmDelta(a.bpm, b.bpm);
  return (
    <div className="transition">
      <div className="transition-row">
        <ScoreBar value={score.total} />
        {e?.count ? (
          <span className="badge proven" title={e.lastDate ? `Last seen ${e.lastDate}` : undefined}>
            Proven · {e.count}× by {e.djs.size} DJ{e.djs.size === 1 ? '' : 's'}
          </span>
        ) : (
          <span className="badge fresh">Untested pairing</span>
        )}
        <span className={`badge rel-${rel}`}>{a.key ?? '?'}→{b.key ?? '?'} {REL_LABEL[rel]}</span>
        {d && <span className="badge">{d.pct >= 0 ? '+' : ''}{d.pct.toFixed(1)}% BPM{d.halfTime ? ' (½×)' : ''}</span>}
      </div>
      {!compact && <p className="tip">{mixTip(a, b)}</p>}
    </div>
  );
}

export interface CurvePoint { x: number; bpm: number; energy: number }

/** Two stacked draggable line charts: energy (1–10) and BPM. Works with touch. */
export function CurveEditor({ points, onChange, slots }: { points: CurvePoint[]; onChange: (p: CurvePoint[]) => void; slots: { bpm: number; energy: number }[] }) {
  return (
    <div className="curves">
      <Lane label="Energy" field="energy" min={1} max={10} points={points} onChange={onChange} slots={slots} fmt={(v) => v.toFixed(1)} />
      <Lane label="BPM" field="bpm" min={100} max={150} points={points} onChange={onChange} slots={slots} fmt={(v) => String(Math.round(v))} />
    </div>
  );
}

function Lane({ label, field, min, max, points, onChange, slots, fmt }: {
  label: string; field: 'bpm' | 'energy'; min: number; max: number; points: CurvePoint[]; onChange: (p: CurvePoint[]) => void; slots: { bpm: number; energy: number }[]; fmt: (v: number) => string;
}) {
  const W = 600, H = 130, PX = 18, PY = 14;
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const sx = (x: number) => PX + x * (W - 2 * PX);
  const sy = (v: number) => PY + (1 - (v - min) / (max - min)) * (H - 2 * PY);
  const fromEvent = (ev: React.PointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    const yv = (ev.clientY - r.top) / r.height * H;
    const v = min + (1 - (yv - PY) / (H - 2 * PY)) * (max - min);
    return Math.max(min, Math.min(max, v));
  };
  const move = (ev: React.PointerEvent) => {
    if (drag == null) return;
    const v = fromEvent(ev);
    onChange(points.map((p, i) => (i === drag ? { ...p, [field]: field === 'bpm' ? Math.round(v) : Math.round(v * 2) / 2 } : p)));
  };
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x)},${sy(p[field])}`).join(' ');
  const grid: ReactNode[] = [];
  const step = field === 'bpm' ? 10 : 3;
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) {
    grid.push(
      <g key={v}>
        <line x1={PX} x2={W - PX} y1={sy(v)} y2={sy(v)} className="grid" />
        <text x={2} y={sy(v) + 3} className="axis">{v}</text>
      </g>,
    );
  }
  return (
    <div className="lane">
      <div className="lane-label">{label}</div>
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="curve-svg" onPointerMove={move} onPointerUp={() => setDrag(null)} onPointerLeave={() => setDrag(null)} style={{ touchAction: drag != null ? 'none' : 'pan-y' }}>
        {grid}
        {slots.map((s, i) => (
          <circle key={i} cx={sx(slots.length === 1 ? 0 : i / (slots.length - 1))} cy={sy(s[field])} r={2.5} className="slot-dot" />
        ))}
        <path d={path} className={`curve-line ${field}`} />
        {points.map((p, i) => (
          <g key={i}>
            <circle
              cx={sx(p.x)} cy={sy(p[field])} r={16} className="handle-hit"
              onPointerDown={(ev) => { (ev.target as Element).setPointerCapture?.(ev.pointerId); setDrag(i); }}
              role="slider" aria-label={`${label} at ${Math.round(p.x * 100)}% of the set`} aria-valuemin={min} aria-valuemax={max} aria-valuenow={p[field]} tabIndex={0}
              onKeyDown={(ev) => {
                const d = ev.key === 'ArrowUp' ? 1 : ev.key === 'ArrowDown' ? -1 : 0;
                if (!d) return;
                ev.preventDefault();
                const inc = field === 'bpm' ? 1 : 0.5;
                onChange(points.map((q, j) => (j === i ? { ...q, [field]: Math.max(min, Math.min(max, q[field] + d * inc)) } : q)));
              }}
            />
            <circle cx={sx(p.x)} cy={sy(p[field])} r={drag === i ? 8 : 6} className={`handle ${field}`} pointerEvents="none" />
            <text x={sx(p.x)} y={sy(p[field]) - 11} className="handle-label" textAnchor="middle">{fmt(p[field])}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}
