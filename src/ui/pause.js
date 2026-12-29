// The pause screen, made as menu.js makes its own.

import { formatTime } from '../game/format.js';
import { createControls } from './controls.js';
import { button, element, newId, toggle } from './dom.js';

export function createPause(game, { resume, restart, quit, setMuted }) {
  const { race, stage, effects, audio } = game;
  const heading = element('h1', { id: newId() }, 'Paused');
  const progress = element('p', { class: 'fine' });

  const sound = toggle('Sound', () => setMuted(!audio.muted), 'M');
  const keys = { '-': '\u2212' };
  const list = effects.list.map(effect => ({ effect, ...toggle(effect.label, () => effects.toggle(effect.id), keys[effect.key] ?? effect.key) }));

  const main = button('Resume', resume, { kind: 'primary' });
  const node = element('div', { class: 'sheet', role: 'dialog', 'aria-labelledby': heading.id },
    element('div', { class: 'sheet-body' },
      heading, progress,
      element('fieldset', {}, element('legend', {}, 'Sound'), sound.node),
      element('fieldset', {}, element('legend', {}, 'Effects'), ...list.map(({ node }) => node)),
      createControls()),
    element('div', { class: 'sheet-foot' }, main, button('Restart', restart), button('Quit to menu', quit)));

  // Also when one is changed by its key.
  function refresh() {
    progress.textContent = race.countdown > 0 ? 'The run has not started.'
      : `${formatTime(race.time + race.penalty, 1)} so far, ${((stage.length - race.progress) / 1000).toFixed(1)} km to go.`;
    sound.show(!audio.muted);
    for (const { effect, show } of list) show(effect.enabled);
  }

  return { element: node, main, refresh };
}
