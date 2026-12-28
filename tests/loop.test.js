import { afterEach, describe, expect, test, vi } from 'vitest';
import { advance, startLoop, STEP } from '../src/loop.js';

describe('advance', () => {
  test('runs one step per 1/120s and keeps the remainder', () => {
    const r = advance(0, STEP * 2.5);
    expect(r.steps).toBe(2);
    expect(r.accumulator).toBeCloseTo(STEP * 0.5, 12);
    expect(r.alpha).toBeCloseTo(0.5, 9);
  });

  test('carries the accumulator into the next frame', () => {
    const first = advance(0, STEP * 0.75);
    expect(first.steps).toBe(0);
    expect(advance(first.accumulator, STEP * 0.75).steps).toBe(1);
  });

  test('clamps a long frame to 0.1s', () => {
    const r = advance(0, 5);
    expect(r).toEqual(advance(0, 0.1));
    expect(r.steps * STEP + r.accumulator).toBeCloseTo(0.1, 12);
  });

  test('ignores negative frame time', () => {
    expect(advance(0, -1)).toEqual({ steps: 0, accumulator: 0, alpha: 0 });
  });

  test('alpha stays in [0, 1)', () => {
    let accumulator = 0;
    for (let i = 0; i < 10000; i++) {
      const r = advance(accumulator, ((i * 7919) % 1000) / 8000);
      accumulator = r.accumulator;
      expect(r.alpha).toBeGreaterThanOrEqual(0);
      expect(r.alpha).toBeLessThan(1);
    }
  });
});

describe('startLoop', () => {
  afterEach(() => vi.unstubAllGlobals());

  function harness({ update = vi.fn(), render = vi.fn(), onError = vi.fn() } = {}) {
    let frame;
    const doc = new EventTarget();
    doc.hidden = false;
    vi.stubGlobal('document', doc);
    vi.stubGlobal('requestAnimationFrame', f => { frame = f; return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => { frame = null; });
    const stop = startLoop(update, render, onError);
    return {
      update, render, onError, stop, doc,
      tick: ms => frame?.(ms),
      setHidden(hidden) {
        doc.hidden = hidden;
        doc.dispatchEvent(new Event('visibilitychange'));
      },
    };
  }

  test('updates with a fixed dt and renders with alpha', () => {
    const h = harness();
    h.tick(1000);
    h.tick(1000 + STEP * 2500);
    expect(h.update.mock.calls).toEqual([[STEP], [STEP]]);
    expect(h.render.mock.lastCall[0]).toBeCloseTo(0.5, 6);
  });

  test('clears the accumulator after the page was hidden', () => {
    const h = harness();
    h.tick(1000);
    h.tick(1000 + STEP * 500);
    h.setHidden(true);
    h.setHidden(false);
    h.update.mockClear();
    h.tick(60000);
    expect(h.update).not.toHaveBeenCalled();
    expect(h.render.mock.lastCall[0]).toBe(0);
  });

  test.each(['update', 'render'])('a throwing %s stops the loop and reports the error once', name => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = new Error('boom');
    const thrower = vi.fn(() => { throw error; });
    const h = harness({ [name]: thrower });
    h.tick(1000);
    h.tick(1000 + STEP * 2500);
    h.tick(2000);
    h.tick(3000);
    expect(thrower).toHaveBeenCalledTimes(1);
    expect(h.onError.mock.calls).toEqual([[error]]);
    expect(log).toHaveBeenCalledWith(error);
    log.mockRestore();
  });

  test('stop ends the loop', () => {
    const h = harness();
    h.stop();
    h.tick(1000);
    expect(h.render).not.toHaveBeenCalled();
  });
});
