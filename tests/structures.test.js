import { Box3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { createColliders } from '../src/game/colliders.js';
import { createStage, PRESETS } from '../src/game/stage.js';
import { createTerrain } from '../src/game/terrain.js';
import { buildStructures } from '../src/render/structures.js';

test('structures are hidden beyond 600m, wherever the viewer goes, and can be freed', () => {
  const stage = createStage(PRESETS[0].code), terrain = createTerrain(stage);
  const materials = new Proxy({}, { get: (_, name) => ({ name }) });
  const structures = buildStructures(stage, terrain, materials, createColliders());
  const seen = new Set();
  for (const s of [0, 1500, 3000, 400, stage.length, 0]) {
    const at = terrain.at(s);
    structures.update(at);
    for (const building of structures.children) {
      const { min, max } = new Box3().setFromObject(building);
      const d = Math.hypot(Math.max(min.x - at.x, 0, at.x - max.x), Math.max(min.z - at.z, 0, at.z - max.z));
      expect(building.visible, `${building.name} at ${d.toFixed()}m`).toBe(d < 600);
      seen.add(building.visible);
    }
  }
  expect(seen.size).toBe(2);
  let left = 0;
  structures.traverse(({ geometry }) => {
    if (!geometry) return;
    left++;
    geometry.addEventListener('dispose', () => { left--; });
  });
  expect(left).toBeGreaterThan(10);
  structures.dispose();
  expect(left).toBe(0);
});
