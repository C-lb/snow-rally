// Times, splits and file names as text.

// 62.345 as '1:02.35', or '1:02.3' to one place.
export function formatTime(seconds, places = 2) {
  const unit = 10 ** places, parts = Math.round(seconds * unit);
  const minutes = Math.floor(parts / (60 * unit));
  return `${minutes}:${((parts - minutes * 60 * unit) / unit).toFixed(places).padStart(places + 3, '0')}`;
}

// How far your time is behind the rival's, as {text, standing}. standing is 'ahead',
// 'behind' or 'level'. It goes by the times as shown, so equal ones never differ.
export function formatSplit(time, rivalTime) {
  const parts = Math.round(time * 100) - Math.round(rivalTime * 100);
  if (parts === 0) return { text: '0.00', standing: 'level' };
  const size = Math.abs(parts) / 100;
  const amount = size < 60 ? size.toFixed(2) : formatTime(size);
  return parts < 0 ? { text: `\u2212${amount}`, standing: 'ahead' } : { text: `+${amount}`, standing: 'behind' };
}

// A row for each sector driven: {sector, time, split}, split being null without a rival.
export function compareSectors(sectors, rivalSectors) {
  return sectors.map((time, i) => ({
    sector: i + 1,
    time: formatTime(time),
    split: rivalSectors ? formatSplit(time, rivalSectors[i]) : null,
  }));
}

const PART_MAX = 24; // characters, which take up to 4 bytes each in a name of at most 255

// Letters and digits of any script, with a dash for each run of anything else.
function safePart(text, fallback) {
  const words = text.normalize('NFC').match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) ?? [];
  return Array.from(words.join('-')).slice(0, PART_MAX).join('').replace(/-$/, '') || fallback;
}

// What to call an exported ghost, such as 'long-lake-Ann-3m02.11s.rally.json'.
export function ghostFileName({ code, name, time, penalty }) {
  const clock = formatTime(time + penalty).replace(':', 'm');
  return `${safePart(code, 'stage')}-${safePart(name, 'driver')}-${clock}s.rally.json`;
}
