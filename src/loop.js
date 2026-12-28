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

export function startLoop(update, render) {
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

  const frame = now => {
    id = requestAnimationFrame(frame);
    const r = advance(accumulator, last === null ? 0 : (now - last) / 1000);
    last = now;
    accumulator = r.accumulator;
    for (let i = 0; i < r.steps; i++) update(STEP);
    render(r.alpha);
  };
  id = requestAnimationFrame(frame);

  return () => {
    cancelAnimationFrame(id);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
