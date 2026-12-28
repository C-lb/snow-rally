import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createInput } from '../src/input.js';

let input, pads;

const press = (type, code, extra = {}) => {
  const event = Object.assign(new Event(type, { cancelable: true }), { code, key: code, ...extra });
  window.dispatchEvent(event);
  return event;
};
const settle = (steps = 120) => { let r; for (let i = 0; i < steps; i++) r = input.read(); return r; };
const pad = ({ axes = [0, 0], on = {} } = {}) => ({
  connected: true, mapping: 'standard', axes,
  buttons: Array.from({ length: 17 }, (_, i) => ({ value: on[i] ?? 0, pressed: (on[i] ?? 0) > 0.5 })),
});

beforeEach(() => {
  pads = [];
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('navigator', { getGamepads: () => pads });
  input = createInput();
});

describe('keyboard', () => {
  test('drives, with steering that eases in and back', () => {
    press('keydown', 'KeyW');
    press('keydown', 'KeyD');
    const first = input.read();
    expect(first.throttle).toBe(1);
    expect(first.steer).toBeGreaterThan(0);
    expect(first.steer).toBeLessThan(0.1);
    expect(settle().steer).toBe(1);
    press('keyup', 'KeyD');
    expect(settle().steer).toBe(0);
    press('keydown', 'ArrowLeft');
    press('keydown', 'Space');
    expect(settle()).toEqual({ throttle: 1, brake: 0, steer: -1, handbrake: 1 });
  });

  test('blocks scrolling only for its own keys, and leaves shortcuts and text fields alone', () => {
    expect(press('keydown', 'Space').defaultPrevented).toBe(true);
    expect(press('keydown', 'PageDown').defaultPrevented).toBe(false);
    input.clear();
    expect(press('keydown', 'KeyW', { metaKey: true }).defaultPrevented).toBe(false);
    expect(press('keydown', 'KeyS', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(settle()).toEqual({ throttle: 0, brake: 0, steer: 0, handbrake: 0 });
    const field = Object.assign(new Event('keydown', { cancelable: true }), { code: 'KeyW', key: 'w' });
    Object.defineProperty(field, 'target', { value: { closest: () => ({}) } });
    window.dispatchEvent(field);
    expect(field.defaultPrevented).toBe(false);
    expect(input.read().throttle).toBe(0);
  });

  test('actions fire once per press and effects pass their key', () => {
    const recover = vi.fn(), effect = vi.fn();
    input.onAction('recover', recover);
    input.onAction('effect', effect);
    press('keydown', 'KeyR', { key: 'r' });
    press('keydown', 'KeyR', { key: 'r', repeat: true });
    press('keydown', 'KeyR', { key: 'r', metaKey: true });
    expect(recover).toHaveBeenCalledTimes(1);
    for (const code of ['Digit1', 'Digit0', 'Minus', 'Equal']) press('keydown', code);
    expect(effect.mock.calls.flat()).toEqual(['1', '0', '-', '=']);
  });

  test('losing focus lets go of everything', () => {
    press('keydown', 'KeyW');
    window.dispatchEvent(new Event('blur'));
    expect(input.read().throttle).toBe(0);
  });
});

describe('gamepad', () => {
  test('reads triggers and stick, ignoring a stick at rest', () => {
    pads = [null, pad({ axes: [0.05, 0], on: { 7: 0.6 } })];
    expect(input.read()).toEqual({ throttle: expect.closeTo(0.58, 2), brake: 0, steer: 0, handbrake: 0 });
    pads = [pad({ axes: [1, 0], on: { 6: 0.4, 0: 1 } })];
    expect(input.read()).toEqual({ throttle: 0, brake: expect.closeTo(0.37, 2), steer: 1, handbrake: 1 });
  });

  test('ignores triggers that rest slightly pressed, and still reaches full', () => {
    pads = [pad({ on: { 6: 0.01, 7: 0.04 } })];
    expect(input.read()).toEqual({ throttle: 0, brake: 0, steer: 0, handbrake: 0 });
    pads = [pad({ on: { 6: 0.06, 7: 1 } })];
    expect(input.read().brake).toBeLessThan(0.05);
    expect(input.read().throttle).toBe(1);
  });

  test('buttons act once per press', () => {
    const camera = vi.fn(), pause = vi.fn();
    input.onAction('camera', camera);
    input.onAction('pause', pause);
    pads = [pad({ on: { 2: 1 } })];
    settle(5);
    pads = [pad()];
    input.read();
    pads = [pad({ on: { 2: 1, 9: 1 } })];
    settle(5);
    expect(camera).toHaveBeenCalledTimes(2);
    expect(pause).toHaveBeenCalledTimes(1);
  });
});

describe('in menus', () => {
  const on = selector => ({ closest: list => (list.split(', ').includes(selector) ? {} : null) });
  const pressOn = (code, target) => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { code, key: code });
    Object.defineProperty(event, 'target', { value: target });
    window.dispatchEvent(event);
    return event;
  };

  test('a radio button keeps the arrows and space, and lets the other keys through', () => {
    const paused = vi.fn(), toggled = vi.fn();
    input.onAction('pause', paused);
    input.onAction('effect', toggled);
    const radio = on('input[type=radio]');
    expect(pressOn('ArrowDown', radio).defaultPrevented).toBe(false);
    expect(pressOn('Space', radio).defaultPrevented).toBe(false);
    expect(input.read()).toMatchObject({ brake: 0, handbrake: 0 });
    pressOn('Escape', radio);
    pressOn('Digit4', radio);
    expect(paused).toHaveBeenCalledOnce();
    expect(toggled).toHaveBeenCalledWith('4');
  });

  test('space opens a summary', () => {
    expect(pressOn('Space', on('summary')).defaultPrevented).toBe(false);
  });

  test('the A button confirms, once a press', () => {
    const confirmed = vi.fn();
    input.onAction('confirm', confirmed);
    pads = [pad({ on: { 0: 1 } })];
    input.read();
    input.read();
    expect(confirmed).toHaveBeenCalledOnce();
    pads = [pad()];
    input.read();
    pads = [pad({ on: { 0: 1 } })];
    input.read();
    expect(confirmed).toHaveBeenCalledTimes(2);
  });
});

describe('keys held as screens come and go', () => {
  const button = { closest: list => (list.split(', ').includes('button') ? {} : null) };
  const pressOn = (code, target, extra = {}) => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { code, key: code, ...extra });
    Object.defineProperty(event, 'target', { value: target });
    window.dispatchEvent(event);
  };
  const still = { throttle: 0, brake: 0, steer: 0, handbrake: 0 };

  test('a restart keeps what is held and only straightens the wheel', () => {
    for (const code of ['KeyW', 'KeyD', 'Space']) press('keydown', code);
    settle();
    input.setDriving(true);
    const now = input.read();
    expect(now).toMatchObject({ throttle: 1, handbrake: 1 });
    expect(now.steer).toBeLessThan(0.1);
    expect(settle().steer).toBe(1);
  });

  test('nothing drives while a screen is open, and what is still held drives again after', () => {
    for (const code of ['KeyW', 'KeyA', 'Space']) press('keydown', code);
    settle();
    input.setDriving(false);
    expect(input.read()).toEqual(still);
    input.setDriving(true);
    expect(settle()).toEqual({ throttle: 1, brake: 0, steer: -1, handbrake: 1 });
  });

  test('a key let go while a screen is open is not stuck, and one pressed there counts', () => {
    for (const code of ['KeyW', 'KeyA', 'Space']) press('keydown', code);
    input.setDriving(false);
    for (const code of ['KeyW', 'KeyA', 'Space']) press('keyup', code);
    pressOn('KeyS', button);
    input.setDriving(true);
    expect(settle()).toEqual({ ...still, brake: 1 });
  });

  test('losing focus lets go of everything, and a key still held is known again when it repeats', () => {
    press('keydown', 'KeyW');
    input.setDriving(false);
    window.dispatchEvent(new Event('blur'));
    input.setDriving(true);
    expect(settle()).toEqual(still);
    press('keydown', 'KeyW', { repeat: true });
    expect(input.read().throttle).toBe(1);
  });

  test('space held on a button is never the handbrake until pressed anew', () => {
    input.setDriving(false);
    pressOn('Space', button);
    input.setDriving(true);
    press('keydown', 'Space', { repeat: true }); // the button has gone, the key has not
    expect(input.read().handbrake).toBe(0);
    press('keyup', 'Space');
    press('keydown', 'Space');
    expect(input.read().handbrake).toBe(1);
  });

  test('nor is the A button that pressed one', () => {
    input.setDriving(false);
    input.onAction('confirm', () => input.setDriving(true));
    pads = [pad({ on: { 0: 1 } })];
    settle(5);
    expect(input.read().handbrake).toBe(0);
    pads = [pad()];
    input.read();
    pads = [pad({ on: { 0: 1 } })];
    expect(input.read().handbrake).toBe(1);
  });

  test('a gamepad does not steer behind a screen either, but its buttons are noticed', () => {
    const pause = vi.fn();
    input.onAction('pause', pause);
    input.setDriving(false);
    pads = [pad({ axes: [1, 0], on: { 7: 1, 9: 1 } })];
    expect(input.read()).toEqual(still);
    expect(pause).toHaveBeenCalledOnce();
  });
});
