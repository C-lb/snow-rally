import { WebGPURenderer } from 'three/webgpu';

const fail = reason => ({ ok: false, reason });

export async function createRenderer(canvas) {
  if (new URLSearchParams(location.search).has('nogpu')) return fail('Turned off by ?nogpu.');
  if (!navigator.gpu) return fail('This browser has no WebGPU support.');

  let renderer;
  try {
    // Same feature level three asks for, so this check matches what init() will find.
    const adapter = await navigator.gpu.requestAdapter({ featureLevel: 'compatibility' });
    if (!adapter) return fail('No graphics adapter is available.');

    renderer = new WebGPURenderer({ canvas, antialias: false });
    await renderer.init();
  } catch (error) {
    console.error(error);
    return fail('WebGPU failed to start.');
  }

  // If the device request fails, three swaps in its WebGL 2 backend without throwing.
  if (!renderer.backend.isWebGPUBackend) {
    renderer.dispose();
    return fail('WebGPU failed to start.');
  }

  return { ok: true, renderer };
}

// Returns a function that puts the canvas and camera at the window's size. `ratio` is
// how many pixels to draw for each of the page's. Call it just before drawing: a new
// canvas is black until something is drawn on it. It returns whether anything changed,
// and going by the last call's values means a move to another display counts too.
export function createFit(renderer, camera) {
  let last = '';
  return ratio => {
    const { innerWidth: width, innerHeight: height } = window, now = [width, height, ratio].join();
    // A picture has whole pixels, and WebGPU refuses one with none.
    if (now === last || Math.min(width, height) * ratio < 1) return false;
    last = now;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    return true;
  };
}
