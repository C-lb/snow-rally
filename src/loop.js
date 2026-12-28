export const STEP = 1 / 120;
export const MAX_FRAME = 0.1;

// Adds a frame to the accumulator and says how many fixed steps to run.
// alpha is how far the leftover reaches into the next step, for interpolation.
export function advance(accumulator, frameTime) {
  let acc = accumulator + Math.min(Math.max(frameTime, 0), MAX_FRAME);
  let steps = 0;
  while (acc >= STEP) {
    acc -= STEP;
    steps++;
  }
  return { steps, accumulator: acc, alpha: acc / STEP };
}

// A throw from update or render stops the loop: it would only repeat every frame.
export function startLoop(update, render, onError) {
  let accumulator = 0;
  let last = null;
  let id;

  // Time spent hidden is not game time.
  const onVisibility = () => {
    if (!document.hidden) return;
    accumulator = 0;
    last = null;
  };
  document.addEventListener('visibilitychange', onVisibility);

  const stop = () => {
    cancelAnimationFrame(id);
    document.removeEventListener('visibilitychange', onVisibility);
  };

  const step = now => {
    const r = advance(accumulator, last === null ? 0 : (now - last) / 1000);
    last = now;
    accumulator = r.accumulator;
    for (let i = 0; i < r.steps; i++) update(STEP);
    render(r.alpha);
  };

  const frame = now => {
    id = requestAnimationFrame(frame);
    try {
      step(now);
    } catch (error) {
      stop();
      console.error(error);
      onError?.(error);
    }
  };
  id = requestAnimationFrame(frame);

  return stop;
}
