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
