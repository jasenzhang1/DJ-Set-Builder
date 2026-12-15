import { useMemo, useRef, useState } from 'react';
import { gemScores, parseTracklists } from '../engine';
import type { AppData, Imported } from './store';
import { Meta, trackLabel } from './components';

const EXAMPLE = `# DJ Example - Warehouse Set 2026-06-14
01. Artist One - First Track [LABEL]
02. Artist Two - Second Track (Extended Mix)
03. ID - ID
04. Artist Three - Third Track | 126 | 8A | 7`;

export function DataTab({ data }: { data: AppData }) {
  const { graph, imported, setImported, useDemo, setUseDemo, libraryText, setLibraryText, libraryTracks } = data;
  const [paste, setPaste] = useState('');
  const [msg, setMsg] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const gems = useMemo(() => {
    const g = gemScores(graph);
    return [...g.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id, v]) => ({ t: graph.dataset.tracks[id], v })).filter((x) => x.t);
  }, [graph]);

  const importText = () => {
    const res = parseTracklists(paste, 'paste');
    if (!res.sets.length) {
      setMsg('No sets found. Each set needs at least two “Artist - Title” lines.');
      return;
    }
    const tracks = { ...imported.tracks };
    for (const t of res.tracks) tracks[t.id] = { ...t, ...tracks[t.id] };
    setImported({ sets: [...imported.sets, ...res.sets], tracks });
    setMsg(`Imported ${res.sets.length} set${res.sets.length === 1 ? '' : 's'}, ${res.tracks.length} tracks${res.skipped ? ` (skipped ${res.skipped} unreadable/ID lines)` : ''}.`);
    setPaste('');
  };

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(imported, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'dj-set-builder-data.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const importJson = async (f: File) => {
    try {
      const d = JSON.parse(await f.text()) as Imported;
      if (!Array.isArray(d.sets) || typeof d.tracks !== 'object') throw new Error('bad');
      setImported({ sets: [...imported.sets, ...d.sets], tracks: { ...d.tracks, ...imported.tracks } });
      setMsg(`Loaded ${d.sets.length} sets from file.`);
    } catch {
      setMsg('That file isn’t a Set Builder export.');
    }
  };

  return (
    <div className="build">
      <section className="card">
        <h2>Dataset</h2>
        <div className="summary">
          <div><b>{graph.dataset.sets.length}</b><span>sets mined</span></div>
          <div><b>{Object.keys(graph.dataset.tracks).length}</b><span>tracks</span></div>
          <div><b>{[...graph.out.values()].reduce((s, m) => s + [...m.values()].filter((e) => e.count).length, 0)}</b><span>transitions</span></div>
        </div>
        <label className="check">
          <input type="checkbox" checked={useDemo} onChange={(e) => setUseDemo(e.target.checked)} /> Include demo dataset
          <span className="muted"> — 320 synthetic sets with fictional artists, for trying the app</span>
        </label>
        <p className="hint">{imported.sets.length} set{imported.sets.length === 1 ? '' : 's'} imported by you.</p>
        <div className="row wrap">
          <button className="chip" onClick={exportJson} disabled={!imported.sets.length}>Export my data</button>
          <button className="chip" onClick={() => fileRef.current?.click()}>Load data file</button>
          <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
          <button className="chip danger" disabled={!imported.sets.length} onClick={() => { if (confirm('Delete all imported sets?')) setImported({ sets: [], tracks: {} }); }}>Clear imported sets</button>
        </div>
      </section>

      <section className="card">
        <h2>My library</h2>
        <p className="hint">The songs you know or own, one per line. Optional tags after “|”: BPM, key (Camelot like 8A or musical like Am), energy 1–10. Your tags override mined metadata.</p>
        <textarea rows={7} value={libraryText} onChange={(e) => setLibraryText(e.target.value)} placeholder={'Artist - Title | 124 | 8A | 6\nAnother Artist - Another Song'} />
        <p className="hint">{libraryTracks.length} tracks in library{libraryTracks.length ? ` · ${libraryTracks.filter((t) => graph.stats.has(t.id)).length} appear in mined sets` : ''}.</p>
      </section>

      <section className="card">
        <h2>Import tracklists</h2>
        <p className="hint">Paste one or more tracklists. Start each set with a “#” header line (DJ name, title, optional date). Numbering, timestamps, [labels] and ID lines are handled.</p>
        <textarea rows={8} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={EXAMPLE} />
        <div className="row">
          <button className="primary" onClick={importText} disabled={!paste.trim()}>Import</button>
          <span className="hint">{msg}</span>
        </div>
      </section>

      <section className="card">
        <h2>💎 Top hidden gems</h2>
        <p className="hint">Rarely played overall, but used by several DJs right next to big tracks.</p>
        <ul className="suggestions">
          {gems.map(({ t, v }) => (
            <li key={t.id}>
              <span className="ellipsis">{trackLabel(t)}</span>
              <Meta t={t} />
              <span className="muted small">gem {Math.round(v * 100)} · {graph.stats.get(t.id)?.plays ?? 0} plays by {graph.stats.get(t.id)?.djs.size ?? 0} DJs</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
