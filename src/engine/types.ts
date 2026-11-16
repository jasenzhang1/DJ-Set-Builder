/** A single song. Metadata is optional: mined tracklists often only have names. */
export interface Track {
  id: string;
  artist: string;
  title: string;
  bpm?: number;
  /** Camelot notation, e.g. "8A" (A = minor, B = major). */
  key?: string;
  /** Perceived energy on a 1–10 scale. */
  energy?: number;
  genre?: string;
}

/** One played DJ set: an ordered list of track ids. */
export interface DJSet {
  id: string;
  dj: string;
  title?: string;
  /** ISO date (YYYY-MM-DD) when known. Used to favour recent transitions. */
  date?: string;
  trackIds: string[];
  source?: string;
}

export interface Dataset {
  tracks: Record<string, Track>;
  sets: DJSet[];
}

/** Target the user wants at a given point in the set. */
export interface SlotTarget {
  bpm: number;
  energy: number;
}

export interface Pin {
  trackId: string;
  /** Fixed 0-based slot. Omit to let the builder choose where it fits best. */
  slot?: number;
}
