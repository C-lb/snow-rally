// The screen after the finish, made as menu.js makes its own.

import { compareSectors, formatTime } from '../game/format.js';
import { tooLong } from '../game/ghost.js';
import { button, CLEARED, createNotice, element, named, newId } from './dom.js';
import { exportGhost } from './exportGhost.js';

const total = ghost => ghost.time + ghost.penalty;

export function createResults(game, { restart, quit }) {
  const heading = element('h1', { id: newId() }, 'Finished');
  const time = element('div', { class: 'result-time' });
  const parts = element('p', { class: 'fine' });
  const verdict = createNotice(), notice = createNotice();
  const against = element('th', { scope: 'col' });
  const rows = element('tbody');

  const exportRun = button('Export ghost', () => notice.say('good', `Exported as ${exportGhost(game.result.ghost)}`), { iconName: 'export' });
  const main = button('Retry', restart, { kind: 'primary' });
  const node = element('div', { class: 'sheet', role: 'dialog', 'aria-labelledby': heading.id },
    element('div', { class: 'sheet-body' },
      heading,
      element('div', {}, time, parts),
      verdict.node,
      element('table', { class: 'splits' },
        element('thead', {}, element('tr', {}, element('th', { scope: 'col' }, 'Sector'), element('th', { scope: 'col' }, 'Time'), against)),
        rows),
      element('div', { class: 'actions' }, exportRun),
      notice.node),
    element('div', { class: 'sheet-foot' }, main, button('Menu', quit)));

  function refresh() {
    const { ghost, saved, previous } = game.result;
    notice.clear();
    time.textContent = formatTime(total(ghost));
    parts.textContent = ghost.penalty
      ? `${formatTime(ghost.time)} driving and ${ghost.penalty} s of penalties.` : 'No penalties.';

    const long = exportRun.disabled = tooLong(ghost);
    const cleared = saved === 'cleared' ? ` ${CLEARED}` : '';
    if (saved === 'slower') verdict.say('', `Your best is still ${formatTime(total(previous))}.${long ? ' Runs over an hour can\'t be exported.' : ''}`);
    else if (long) verdict.say('bad', 'Runs over an hour can\'t be saved or exported.');
    else if (saved === 'full') verdict.say('bad', 'New best, but storage is full. Export the ghost to keep it.');
    else if (saved === 'failed') verdict.say('bad', 'New best, but your browser would not save it. Export the ghost to keep it.');
    else if (previous) verdict.say('good', `New best. It was ${formatTime(total(previous))} before.${cleared}`);
    else verdict.say('good', `First time on this stage, saved as your best.${cleared}`);

    // The rival, or your best before this run if you had none.
    const other = game.rival ?? previous;
    against.replaceChildren(...(!other ? [] : other === game.rival && game.storage.rivalKind(ghost.code) === 'import'
      ? ['Against ', named(other.name)] : ['Against your best']));
    rows.replaceChildren(...compareSectors(ghost.sectors, other?.sectors).map(row => element('tr', {},
      element('th', { scope: 'row' }, row.sector === 4 ? 'Finish' : String(row.sector)),
      element('td', {}, row.time),
      element('td', { 'data-standing': row.split?.standing ?? '' }, row.split?.text ?? ''))));
  }

  return { element: node, main, refresh };
}
