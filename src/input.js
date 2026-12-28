// Keyboard and gamepad. Driving is polled with read(); everything else calls back
// through onAction(name, fn).
//
// Actions: recover, restart, camera, pause, mute, hideUi, confirm (the gamepad's A),
// and effect, which passes its key: '1' to '9', '0', '-' or '='.

import { STEP } from './loop.js';

// Driving keys go by position, so they work on any keyboard layout.
const DRIVE = {
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'handbrake',
};
const EFFECTS = { Minus: '-', Equal: '=' };
for (let i = 0; i < 10; i++) EFFECTS[`Digit${i}`] = String(i);
const CODES = { Backspace: 'restart', Escape: 'pause' };
// Letters go by what is printed on them.
const LETTERS = { r: 'recover', c: 'camera', m: 'mute', h: 'hideUi' };

// Standard gamepad layout.
const PAD = { handbrake: 0, brake: 6, throttle: 7 };
const PAD_ACTIONS = { 0: 'confirm', 2: 'camera', 3: 'recover', 8: 'restart', 9: 'pause' };
const DEADZONE = 0.12;
const TRIGGER_DEADZONE = 0.05;

// Full lock per second while a steering key is held, and faster back to centre.
const STEER_IN = 4.5;
const STEER_OUT = 6.5;

// Keyboard steering one fixed step on, as the held keys ask for target -1, 0 or 1.
export function easeSteering(current, target) {
  const rate = target === 0 || target * current < 0 ? STEER_OUT : STEER_IN;
  return current + Math.max(-rate * STEP, Math.min(rate * STEP, target - current));
}

const typing = target => Boolean(target?.closest?.('input:not([type=radio]), textarea, select, [contenteditable]'));
// Radio buttons need the arrows and space, and no other key.
const radio = target => Boolean(target?.closest?.('input[type=radio]'));
// A control's reading with its resting wobble removed, still reaching 1.
const past = (value, deadzone) => Math.max(0, Math.min(1, (value - deadzone) / (1 - deadzone)));
const pressable = target => Boolean(target?.closest?.('button, a[href], summary'));

export function createInput() {
  const held = new Set();
  const listeners = new Map();
  const padHeld = new Set();
  let keySteer = 0;

  const fire = (name, value) => listeners.get(name)?.forEach(fn => fn(value));

  function onAction(name, fn) {
    if (!listeners.has(name)) listeners.set(name, []);
    listeners.get(name).push(fn);
  }

  // Lets go of everything, for a pause or a restart.
  function clear() {
    held.clear();
    keySteer = 0;
  }

  window.addEventListener('keydown', event => {
    if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
    if (DRIVE[event.code] && radio(event.target)) return;
    if (event.code === 'Space' && pressable(event.target)) return;
    if (DRIVE[event.code]) {
      event.preventDefault();
      held.add(event.code);
      return;
    }
    const effect = EFFECTS[event.code];
    const action = effect ? 'effect' : CODES[event.code] ?? LETTERS[event.key?.toLowerCase()];
    if (!action) return;
    event.preventDefault();
    if (!event.repeat) fire(action, effect);
  });
  window.addEventListener('keyup', event => {
    held.delete(event.code);
    // macOS sends no keyup for keys released while Cmd is down.
    if (event.key === 'Meta') held.clear();
  });
  window.addEventListener('blur', clear);

  function readPad() {
    const pad = Array.from(navigator.getGamepads?.() ?? []).find(p => p?.connected && p.mapping === 'standard');
    if (!pad) {
      padHeld.clear();
      return null;
    }
    for (const [index, action] of Object.entries(PAD_ACTIONS)) {
      if (!pad.buttons[index]?.pressed) padHeld.delete(index);
      else if (!padHeld.has(index)) {
        padHeld.add(index);
        fire(action);
      }
    }
    const x = pad.axes[0];
    return {
      throttle: past(pad.buttons[PAD.throttle].value, TRIGGER_DEADZONE),
      brake: past(pad.buttons[PAD.brake].value, TRIGGER_DEADZONE),
      steer: Math.sign(x) * past(Math.abs(x), DEADZONE),
      handbrake: pad.buttons[PAD.handbrake].pressed ? 1 : 0,
    };
  }

  // The controls now: {throttle, brake, steer, handbrake}. Call it once per fixed
  // step, paused or not: steering keys ease in by a step each time, and gamepad
  // buttons are noticed here.
  function read() {
    const down = name => {
      for (const code of held) if (DRIVE[code] === name) return 1;
      return 0;
    };
    keySteer = easeSteering(keySteer, down('right') - down('left'));

    const pad = readPad();
    return {
      throttle: Math.max(down('up'), pad?.throttle ?? 0),
      brake: Math.max(down('down'), pad?.brake ?? 0),
      steer: pad?.steer || keySteer,
      handbrake: Math.max(down('handbrake'), pad?.handbrake ?? 0),
    };
  }

  return { read, onAction, clear };
}
