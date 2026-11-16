/** Normalise "Artist - Title" strings so the same song typed differently matches. */
export function normalizePart(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\((original|extended|club)( mix)?\)/g, '')
    .replace(/\b(feat|ft|featuring)\.?\s+[^()\-]+/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function trackId(artist: string, title: string): string {
  return `${normalizePart(artist)} - ${normalizePart(title)}`;
}

/** Split "Artist - Title" (also accepts en/em dashes). Returns null for IDs / unparseable lines. */
export function splitArtistTitle(line: string): { artist: string; title: string } | null {
  const m = line.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (!m) return null;
  const artist = m[1].trim();
  const title = m[2].trim();
  if (!artist || !title) return null;
  if (/^id$/i.test(artist) && /^id$/i.test(title)) return null;
  return { artist, title };
}
