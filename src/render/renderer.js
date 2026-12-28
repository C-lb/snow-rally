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
