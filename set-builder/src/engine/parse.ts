import type { DJSet, Track } from './types';
import { splitArtistTitle, trackId } from './normalize';
import { toCamelot } from './harmonic';

export interface ParsedLine {
  track: Track;
}

/**
 * Parse one track line. Accepts typical tracklist formatting:
 *   "01. Artist - Title (Remix) [LABEL]"
 *   "[45:12] Artist - Title"
 *   "w/ Artist - Title"
 *   "Artist - Title | 124 | 8A | 7"      (optional bpm | key | energy)
 */
export function parseTrackLine(raw: string): Track | null {
  const [main, ...meta] = raw.split('|').map((s) => s.trim());
  let line = main
    .replace(/^\s*(\d{1,3}[.)]|\[\d{1,2}(:\d{2}){1,2}\]|\d{1,2}(:\d{2}){1,2}|w\/|-)\s*/i, '')
    .replace(/\s*\[[^\]]*\]\s*$/, '') // trailing [LABEL]
    .trim();
  line = line.replace(/^\s*(\d{1,3}[.)])\s*/, '');
  const at = splitArtistTitle(line);
  if (!at) return null;
  const t: Track = { id: trackId(at.artist, at.title), artist: at.artist, title: at.title };
  for (const m of meta) {
    if (!m) continue;
    const num = Number(m.replace(/bpm$/i, '').trim());
    const cam = toCamelot(m);
    if (cam) t.key = cam;
    else if (/^e(nergy)?\s*[:=]?\s*\d+$/i.test(m)) t.energy = clampEnergy(Number(m.replace(/\D/g, '')));
    else if (!Number.isNaN(num)) {
      if (num >= 60 && num <= 200) t.bpm = num;
      else if (num >= 1 && num <= 10) t.energy = clampEnergy(num);
    }
  }
  return t;
}

function clampEnergy(n: number) {
  return Math.max(1, Math.min(10, Math.round(n)));
}

/** Parse a library: one "Artist - Title" per line, metadata optional. */
export function parseLibrary(text: string): Track[] {
  const res: Track[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const t = parseTrackLine(line);
    if (t && !seen.has(t.id)) {
      seen.add(t.id);
      res.push(t);
    }
  }
  return res;
}

/**
 * Parse one or many tracklists. Each set starts with a header line beginning
 * with "#": "# DJ Name - Set title 2026-05-01". Lines without a header go into
 * a single untitled set.
 */
export function parseTracklists(text: string, source = 'import'): { sets: DJSet[]; tracks: Track[]; skipped: number } {
  const sets: DJSet[] = [];
  const tracks = new Map<string, Track>();
  let skipped = 0;
  let cur: DJSet | null = null;
  const stamp = Date.now().toString(36);
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const header = line.replace(/^#+\s*/, '');
      const date = header.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1];
      const clean = header.replace(/\(?\b\d{4}-\d{2}-\d{2}\b\)?/, '').trim();
      const [dj, ...rest] = clean.split(/\s+[-–—@]\s+/);
      cur = { id: `${source}-${stamp}-${sets.length}`, dj: dj || 'Unknown DJ', title: rest.join(' - ') || undefined, date, trackIds: [], source };
      sets.push(cur);
      continue;
    }
    const t = parseTrackLine(line);
    if (!t) { skipped++; continue; }
    if (!cur) {
      cur = { id: `${source}-${stamp}-${sets.length}`, dj: 'Unknown DJ', trackIds: [], source };
      sets.push(cur);
    }
    const existing = tracks.get(t.id);
    tracks.set(t.id, { ...t, ...existing, bpm: existing?.bpm ?? t.bpm, key: existing?.key ?? t.key, energy: existing?.energy ?? t.energy });
    cur.trackIds.push(t.id);
  }
  return { sets: sets.filter((s) => s.trackIds.length > 1), tracks: [...tracks.values()], skipped };
}
