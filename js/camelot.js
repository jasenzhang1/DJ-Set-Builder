// Camelot wheel helpers for harmonic mixing.
const Camelot = (() => {
  // Map of musical key names -> Camelot code, so users can paste either form.
  const NAMES = {
    'abm': '1A', 'g#m': '1A', 'b': '1B',
    'ebm': '2A', 'd#m': '2A', 'f#': '2B', 'gb': '2B',
    'bbm': '3A', 'a#m': '3A', 'db': '3B', 'c#': '3B',
    'fm': '4A', 'ab': '4B', 'g#': '4B',
    'cm': '5A', 'eb': '5B', 'd#': '5B',
    'gm': '6A', 'bb': '6B', 'a#': '6B',
    'dm': '7A', 'f': '7B',
    'am': '8A', 'c': '8B',
    'em': '9A', 'g': '9B',
    'bm': '10A', 'd': '10B',
    'f#m': '11A', 'gbm': '11A', 'a': '11B',
    'c#m': '12A', 'dbm': '12A', 'e': '12B',
  };

  function parse(key) {
    if (!key) return null;
    let k = String(key).trim().toLowerCase().replace(/\s+/g, '').replace('min', 'm').replace('maj', '');
    if (NAMES[k]) k = NAMES[k].toLowerCase();
    const m = k.match(/^(1[0-2]|[1-9])([ab])$/);
    if (!m) return null;
    return { num: parseInt(m[1], 10), letter: m[2].toUpperCase() };
  }

  function normalize(key) {
    const p = parse(key);
    return p ? `${p.num}${p.letter}` : (key || '').trim();
  }

  // 0 = perfect, 1 = smooth, 2 = energy shift (+2 / diagonal), 9 = clash, null = unknown
  function distance(a, b) {
    const x = parse(a), y = parse(b);
    if (!x || !y) return null;
    const step = Math.min((x.num - y.num + 12) % 12, (y.num - x.num + 12) % 12);
    if (x.letter === y.letter) {
      if (step === 0) return 0;
      if (step === 1) return 1;
      if (step === 2) return 2;
      return 9;
    }
    if (step === 0) return 1; // relative major/minor
    if (step === 1) return 2; // diagonal
    return 9;
  }

  function describe(a, b) {
    const d = distance(a, b);
    if (d === null) return { label: 'key unknown', ok: true };
    if (d === 0) return { label: 'same key', ok: true };
    if (d === 1) return { label: 'harmonic', ok: true };
    if (d === 2) return { label: 'energy shift', ok: true };
    return { label: 'key clash', ok: false };
  }

  function sortValue(key) {
    const p = parse(key);
    return p ? p.num * 2 + (p.letter === 'B' ? 1 : 0) : 999;
  }

  const DISPLAY = {
    '1A': 'Abm', '2A': 'Ebm', '3A': 'Bbm', '4A': 'Fm', '5A': 'Cm', '6A': 'Gm',
    '7A': 'Dm', '8A': 'Am', '9A': 'Em', '10A': 'Bm', '11A': 'F#m', '12A': 'C#m',
    '1B': 'B', '2B': 'F#', '3B': 'Db', '4B': 'Ab', '5B': 'Eb', '6B': 'Bb',
    '7B': 'F', '8B': 'C', '9B': 'G', '10B': 'D', '11B': 'A', '12B': 'E',
  };
  // Camelot code -> musical key name (e.g. 8A -> Am)
  function toName(key) {
    const p = parse(key);
    return p ? DISPLAY[`${p.num}${p.letter}`] : '';
  }

  return { parse, normalize, distance, describe, sortValue, toName };
})();
