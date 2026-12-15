import { useEffect, useMemo, useRef, useState } from 'react';
import { buildGraph, demoDataset, mergeDatasets, parseLibrary, type Dataset, type DJSet, type Track } from '../engine';

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

declare global {
  interface Window {
    /** Sync across devices (js/sync.js in the main app). Absent in the dev server. */
    CrateSync?: { start(): void; changed(): void; SB: string };
  }
}

/** useState that persists to localStorage (best-effort) and syncs across devices. */
export function usePersisted<T>(key: string, fallback: T) {
  const [v, setV] = useState<T>(() => load(key, fallback));
  const fallbackRef = useRef(fallback);
  fallbackRef.current = fallback;
  useEffect(() => {
    try {
      const next = JSON.stringify(v);
      if (localStorage.getItem(key) !== next) {
        localStorage.setItem(key, next);
        window.CrateSync?.changed();
      }
    } catch {
      /* storage unavailable: keep in memory */
    }
  }, [key, v]);
  // Another device's changes arrived: show them.
  useEffect(() => {
    const onSync = (e: Event) => {
      const files = (e as CustomEvent<{ files: string[] }>).detail?.files ?? [];
      if (window.CrateSync && files.includes(window.CrateSync.SB)) setV(load(key, fallbackRef.current));
    };
    window.addEventListener('crate-sync', onSync);
    return () => window.removeEventListener('crate-sync', onSync);
  }, [key]);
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
