import { element } from './dom.js';

const CONTROLS = [
  ['Accelerate, brake', 'W S', 'RT LT'], ['Steer', 'A D', 'Left stick'], ['Handbrake', 'Space', 'A'],
  ['Recover, +3 s', 'R', 'Y'], ['Restart', 'Backspace', 'Back'], ['Camera', 'C', 'X'], ['Pause', 'Esc', 'Start'],
  ['Mute', 'M', ''], ['Hide interface', 'H', ''],
];

// The list of keys and gamepad buttons, folded away until it is opened.
export const createControls = () => element('details', {
  class: 'controls',
  ontoggle: event => { if (event.target.open) event.target.scrollIntoView({ block: 'nearest' }); }, // it may open below the edge
},
  element('summary', {}, 'Controls'),
  element('table', {},
    element('thead', {}, element('tr', {}, ...['Action', 'Keyboard', 'Gamepad'].map(name => element('th', { scope: 'col' }, name)))),
    element('tbody', {}, ...CONTROLS.map(([action, keys, pad]) => element('tr', {},
      element('th', { scope: 'row' }, action), element('td', {}, keys), element('td', {}, pad || 'None'))))),
  element('p', {}, 'The arrow keys drive as well. Keys 1 to 0, minus and equals turn effects on and off.'));
