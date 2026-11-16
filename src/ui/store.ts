import { useEffect, useMemo, useState } from 'react';
import { buildGraph, demoDataset, mergeDatasets, parseLibrary, type Dataset, type DJSet, type Track } from '../engine';

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** useState that persists to localStorage (best-effort). */
export function usePersisted<T>(key: string, fallback: T) {
  const [v, setV] = useState<T>(() => load(key, fallback));
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {
      /* storage unavailable: keep in memory */
    }
  }, [key, v]);
  return [v, setV] as const;
}

export interface Imported {
  sets: DJSet[];
  tracks: Record<string, Track>;
}

export function useAppData() {
  const [useDemo, setUseDemo] = usePersisted('dsb.useDemo', true);
  const [imported, setImported] = usePersisted<Imported>('dsb.imported', { sets: [], tracks: {} });
  const [libraryText, setLibraryText] = usePersisted('dsb.library', '');

  const libraryTracks = useMemo(() => parseLibrary(libraryText), [libraryText]);

  const dataset: Dataset = useMemo(() => {
    const parts: Dataset[] = [];
    // Library first so the user's own BPM/key/energy tags win over mined metadata.
    parts.push({ tracks: Object.fromEntries(libraryTracks.map((t) => [t.id, t])), sets: [] });
    parts.push({ tracks: imported.tracks, sets: imported.sets });
    if (useDemo) parts.push(demoDataset());
    return mergeDatasets(...parts);
  }, [useDemo, imported, libraryTracks]);

  const graph = useMemo(() => buildGraph(dataset), [dataset]);
  const library = useMemo(() => new Set(libraryTracks.map((t) => t.id)), [libraryTracks]);

  return { useDemo, setUseDemo, imported, setImported, libraryText, setLibraryText, libraryTracks, library, dataset, graph };
}

export type AppData = ReturnType<typeof useAppData>;
