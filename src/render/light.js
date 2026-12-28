// Stand-in lighting until the real sky: a sun 9 degrees up and a blue ambient.
// The renderer needs tone mapping with it, since sunlit snow is brighter than 1.

import { ACESFilmicToneMapping, Color, DirectionalLight, HemisphereLight, Vector3 } from 'three/webgpu';
import { uniform } from 'three/tsl';

const ELEVATION = 9 * Math.PI / 180, BEARING = Math.atan2(-0.8, 0.5);

export function addPlaceholderLight(renderer, scene) {
  const direction = new Vector3(
    Math.sin(BEARING) * Math.cos(ELEVATION), Math.sin(ELEVATION), Math.cos(BEARING) * Math.cos(ELEVATION));
  const light = new DirectionalLight(0xffcb88, 10.5);
  light.position.copy(direction).multiplyScalar(60);
  scene.add(light, light.target, new HemisphereLight(0x7fb0f2, 0x8799b4, 1.9));
  scene.background = new Color(0x9db4d2);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.8;
  // What createMaterials() takes.
  return { light, sun: { direction: uniform(direction), color: uniform(light.color) } };
}
