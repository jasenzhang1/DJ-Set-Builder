// Rekordbox collection XML (File > Export Collection in xml format), read and written.
// Import brings in Rekordbox's own analysis (BPM, key), ratings, play counts and file locations.
// Export writes saved sets as playlists that Rekordbox can import (Preferences > Advanced > rekordbox xml).
const Rekordbox = (() => {
  const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };

  function parse(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror') || !doc.querySelector('DJ_PLAYLISTS')) throw new Error('Not a Rekordbox collection XML file');
    // Collection entries only (playlist entries are TRACK elements with just a Key).
    return [...doc.querySelectorAll('COLLECTION > TRACK')].map((el) => {
      const a = (n) => el.getAttribute(n) || '';
      const rating = num(a('Rating'));
      return {
        rbId: a('TrackID'),
        title: a('Name'),
        artist: a('Artist'),
        album: a('Album'),
        genre: a('Genre'),
        year: num(a('Year')) || null,
        bpm: num(a('AverageBpm')) ? Math.round(num(a('AverageBpm')) * 100) / 100 : null,
        key: a('Tonality'),
        label: a('Label'),
        remixer: a('Remixer'),
        notes: a('Comments'),
        rating: rating ? Math.round(rating / 51) : 0, // Rekordbox stores stars as 0/51/102/153/204/255
        playCount: num(a('PlayCount')) || 0,
        duration: num(a('TotalTime')) || null,
        location: a('Location'),
        dateAdded: a('DateAdded'),
      };
    }).filter((t) => t.title);
  }

  const attr = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // tracks: library tracks; sets: [{ name, trackIds }]. Only tracks with a file location can be linked by Rekordbox.
  function build(tracks, sets) {
    const withFile = tracks.filter((t) => t.location);
    const ids = new Map(withFile.map((t, i) => [t.id, i + 1]));
    const rows = withFile.map((t) => {
      const fields = {
        TrackID: ids.get(t.id), Name: t.title, Artist: t.artist, Album: t.album, Genre: t.genre,
        Year: t.year || '', AverageBpm: t.bpm ? Number(t.bpm).toFixed(2) : '', Tonality: Camelot.toName(t.key) || t.key || '',
        Label: t.label, Remixer: t.remixer, Comments: t.notes, Rating: Math.round((t.rating || 0) * 51),
        PlayCount: t.playCount || 0, TotalTime: t.duration || '', Location: t.location,
      };
      return `    <TRACK ${Object.entries(fields).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}="${attr(v)}"`).join(' ')}/>`;
    });
    const lists = sets.map((s) => {
      const keys = s.trackIds.filter((id) => ids.has(id)).map((id) => `        <TRACK Key="${ids.get(id)}"/>`);
      return `      <NODE Name="${attr(s.name)}" Type="1" KeyType="0" Entries="${keys.length}">\n${keys.join('\n')}\n      </NODE>`;
    });
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0">
  <PRODUCT Name="Crate" Version="1.0" Company="Crate"/>
  <COLLECTION Entries="${rows.length}">
${rows.join('\n')}
  </COLLECTION>
  <PLAYLISTS>
    <NODE Type="0" Name="ROOT" Count="1">
     <NODE Type="0" Name="Crate sets" Count="${lists.length}">
${lists.join('\n')}
     </NODE>
    </NODE>
  </PLAYLISTS>
</DJ_PLAYLISTS>
`;
    return { xml, linked: withFile.length, skipped: tracks.length - withFile.length };
  }

  return { parse, build };
})();
