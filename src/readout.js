// A plain text readout of the race, until the real interface.

export function formatTime(seconds) {
  const hundredths = Math.round(seconds * 100);
  const minutes = Math.floor(hundredths / 6000);
  return `${minutes}:${((hundredths - minutes * 6000) / 100).toFixed(2).padStart(5, '0')}`;
}

// The last split against the rival, as '+0.42' or '-1.05'.
function split(race, rival) {
  const n = race.sectors.length;
  if (!n) return '';
  const time = `Sector ${n}  ${formatTime(race.sectors[n - 1])}`;
  if (!rival) return time;
  const delta = race.sectors[n - 1] - rival.sectors[n - 1];
  return `${time}  ${delta < 0 ? '-' : '+'}${Math.abs(delta).toFixed(2)} on ${rival.name}`;
}

export function createReadout(element) {
  let shown = '';
  // `note` says how a finished run was saved.
  return (race, rival, note) => {
    const lines = [];
    if (race.phase === 'paused') lines.push('Paused. Press Esc to carry on.');
    if (race.countdown > 0) lines.push(String(Math.ceil(race.countdown)));
    else if (race.phase === 'finished') {
      lines.push(`Finished  ${formatTime(race.time + race.penalty)}`);
      if (race.penalty) lines.push(`Includes ${race.penalty} s of penalties`);
      lines.push(rival ? split(race, rival) : '', note, 'Press Backspace to restart.');
    } else {
      lines.push(race.time < 1 ? 'Go' : formatTime(race.time));
      if (race.penalty) lines.push(`Penalty +${race.penalty} s`);
      lines.push(split(race, rival));
      if (race.missed) lines.push('You skipped part of the stage. Press R to go back.');
    }
    const text = lines.filter(Boolean).join('\n');
    if (text !== shown) element.textContent = shown = text;
  };
}
