// Keyboard and gamepad. Driving is polled with read(); everything else calls back
// through onAction(name, fn).
//
// setDriving(false) stops the controls while a screen is open. Which keys are down is
// still followed, so that what is held when driving goes on counts, and what was let go
// of in the meantime doesn't.
//
// Actions: recover, restart, camera, pause, mute, hideUi, confirm (the gamepad's A),
// and effect, which passes its key: '1' to '9', '0', '-' or '='.

import { STEP } from './loop.js';

// Driving keys go by position, so they work on any keyboard layout.
const DRIVE = {
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'handbrake',
};
const LETTER_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']);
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
  const held = new Set(); // driving keys that are down
  const spent = new Set(); // and those that were pressed on a button or in a field
  const listeners = new Map();
  const padHeld = new Set();
  let keySteer = 0;
  let driving = true;
  let padSpent = false; // the A button has pressed a button, and is still down

  const fire = (name, value) => listeners.get(name)?.forEach(fn => fn(value));

  function onAction(name, fn) {
    if (!listeners.has(name)) listeners.set(name, []);
    listeners.get(name).push(fn);
  }

  // Forgets what is held, for when keys may be let go of unseen.
  function clear() {
    held.clear();
    keySteer = 0;
  }

  // Whether the controls drive the car. The wheel starts out straight either way.
  function setDriving(on) {
    driving = on;
    keySteer = 0;
  }

  // Whether a key is of use to what has the focus. If so it stays that way until pressed
  // again, as the button may be gone while the key is still down.
  function taken({ code, target, repeat }) {
    if (!repeat) spent.delete(code);
    if (typing(target) || (radio(target) && !LETTER_KEYS.has(code)) || (code === 'Space' && pressable(target))) spent.add(code);
    return spent.has(code);
  }

  window.addEventListener('keydown', event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (DRIVE[event.code] ? taken(event) : typing(event.target)) return;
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
        if (action === 'confirm') padSpent = !driving;
        fire(action);
      }
    }
    if (!pad.buttons[PAD.handbrake].pressed) padSpent = false;
    const x = pad.axes[0];
    return {
      throttle: past(pad.buttons[PAD.throttle].value, TRIGGER_DEADZONE),
      brake: past(pad.buttons[PAD.brake].value, TRIGGER_DEADZONE),
      steer: Math.sign(x) * past(Math.abs(x), DEADZONE),
      handbrake: pad.buttons[PAD.handbrake].pressed && !padSpent ? 1 : 0,
    };
  }

  // The controls now: {throttle, brake, steer, handbrake}. Call it once per fixed
  // step, paused or not: steering keys ease in by a step each time, and gamepad
  // buttons are noticed here. All zero unless driving.
  function read() {
    const down = name => {
      for (const code of held) if (DRIVE[code] === name) return 1;
      return 0;
    };
    const pad = readPad(); // first, as a button can start the driving
    if (!driving) return { throttle: 0, brake: 0, steer: 0, handbrake: 0 };
    keySteer = easeSteering(keySteer, down('right') - down('left'));

    return {
      throttle: Math.max(down('up'), pad?.throttle ?? 0),
      brake: Math.max(down('down'), pad?.brake ?? 0),
      steer: pad?.steer || keySteer,
      handbrake: Math.max(down('handbrake'), pad?.handbrake ?? 0),
    };
  }

  return { read, onAction, setDriving, clear };
}
