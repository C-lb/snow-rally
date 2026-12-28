import { DirectionalLight, PerspectiveCamera, Vector3 } from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import { applySoftShadow, followShadow } from '../src/render/softShadow.js';
import { REFLECTED_LAYER } from '../src/render/lake.js';
import { buildScatter } from '../src/render/scatter.js';
import { sunDirection } from '../src/render/sunPath.js';
import { fakeMaterials } from './fakeMaterials.js';

// A pine every 10m over a level square, a rock every 20.
const EXTENT = 900;
function field() {
  const placements = { pine: [], dead: [], rock: [], grass: [], pole: [], post: [] };
  const put = (kind, x, z, variant) => placements[kind].push({
    x, y: 0, z, rot: x + z, scale: 1, variant, chance: placements[kind].length * 0.6180339887 % 1,
  });
  for (let x = -EXTENT + 5; x < EXTENT; x += 10) for (let z = -EXTENT + 5; z < EXTENT; z += 10) put('pine', x, z, Math.abs(x + 3 * z) / 10 % 3 | 0);
  for (let x = -190; x < 200; x += 20) for (let z = -190; z < 200; z += 20) put('rock', x, z, 0);
  return placements;
}

const heading = (x, z) => Math.atan2(x, z);
function lookingAt(x, z, h) {
  const camera = new PerspectiveCamera(60, 1.6, 0.5, 2000);
  camera.position.set(x, 3, z);
  camera.lookAt(x + Math.sin(h) * 20, 2, z + Math.cos(h) * 20);
  return camera;
}

function sunOver(x, z, bearing = 0) {
  const sun = new DirectionalLight(), to = sunDirection(bearing);
  sun.position.set(to.x, to.y, to.z);
  applySoftShadow(sun);
  followShadow(sun, new Vector3(x, 0, z));
  return sun;
}

// What is drawn, by mesh name: [{x, z, d}], d from (x, z).
function drawn(group, x, z) {
  const found = {};
  const walk = o => {
    if (!o.visible) return;
    if (o.isInstancedMesh) for (let i = 0; i < o.count; i++) {
      const [px, , pz] = o.root.array.subarray(i * 4);
      (found[o.name] ??= []).push({ x: px, z: pz, d: Math.hypot(px - x, pz - z) });
    }
    o.children.forEach(walk);
  };
  walk(group);
  return name => found[name] ?? [];
}
const keys = list => list.map(p => `${p.x},${p.z}`).sort();
// Trees well inside the picture, or well outside it. The picture is 86 degrees wide.
const off = (p, x, z, h) => Math.abs(Math.atan2(Math.sin(heading(p.x - x, p.z - z) - h), Math.cos(heading(p.x - x, p.z - z) - h)));
const WIDE = 43 * Math.PI / 180;

describe('the scenery that is drawn', () => {
  const placements = field();
  const { group, update } = buildScatter(placements, fakeMaterials());
  // Everything as it should be from one place, whatever was drawn before.
  const check = (x, z, h) => {
    const by = drawn(group, x, z);
    const near = by('pine'), far = by('pine far'), block = by('pine block');
    const all = placements.pine.map(p => ({ ...p, d: Math.hypot(p.x - x, p.z - z) }));
    const seen = all.filter(p => off(p, x, z, h) < WIDE);
    const has = new Set(keys(near)), simple = new Set(keys([...far, ...block])), key = p => `${p.x},${p.z}`;
    for (const p of seen) {
      if (p.d < 88) expect(has.has(key(p)), `full at ${p.d}`).toBe(true);
      if (p.d > 72 && p.d < 600) expect(simple.has(key(p)), `simple at ${p.d}`).toBe(true);
    }
    expect(Math.max(...near.map(p => p.d))).toBeLessThan(92);
    expect(Math.min(...far.map(p => p.d))).toBeGreaterThan(68);
    expect(Math.max(...block.map(p => p.d))).toBeLessThan(604);
    // None twice, and nothing well out of view.
    for (const list of [near, [...far, ...block]]) expect(new Set(keys(list)).size).toBe(list.length);
    for (const p of [...near, ...far, ...block]) if (p.d > 40) expect(off(p, x, z, h)).toBeLessThan(WIDE + 0.3);
    return { near, far, block };
  };

  test('full trees to 88m, simple ones from 72 to 600, none beyond', () => {
    update(lookingAt(3, 4, 0), { seconds: 1 });
    const { near } = check(3, 4, 0);
    // Nearest first.
    group.traverse(mesh => {
      if (mesh.name !== 'pine') return;
      const d = Array.from({ length: mesh.count }, (_, i) => Math.hypot(mesh.root.array[i * 4] - 3, mesh.root.array[i * 4 + 2] - 4));
      expect(d).toEqual([...d].sort((a, b) => a - b));
    });
    expect(near.length).toBeGreaterThan(20);
  });

  test('squares beyond 240m are drawn in blocks of four, and only there', () => {
    update(lookingAt(3, 4, 0), { seconds: 1 });
    const { far, block } = check(3, 4, 0);
    expect(block.length).toBeGreaterThan(1000);
    expect(Math.min(...block.map(p => p.d))).toBeGreaterThanOrEqual(240);
    expect(Math.max(...far.map(p => p.d))).toBeLessThan(240 + 200 * Math.SQRT2);
    group.children.filter(o => o.visible).forEach(o => o.children.filter(m => m.name === 'pine block').forEach(m => {
      expect(m.boundingSphere.radius).toBeLessThan(170);
    }));
  });

  test('rocks are drawn close by only', () => {
    update(lookingAt(3, 4, 0), { seconds: 1 });
    const rocks = drawn(group, 3, 4)('rock');
    for (const p of placements.rock) if (Math.hypot(p.x - 3, p.z - 4) < 80) expect(keys(rocks)).toContain(`${p.x},${p.z}`);
    expect(rocks.length).toBeLessThan(placements.rock.length);
  });

  test('a teleport', () => {
    update(lookingAt(3, 4, 0), { seconds: 1 });
    update(lookingAt(-410, 333, 2), { seconds: 1.1 });
    check(-410, 333, 2);
    update(lookingAt(3, 4, 0), { seconds: 1.2 });
    check(3, 4, 0);
  });

  test('a turn on the spot, fast or slow', () => {
    update(lookingAt(3, 4, 0), { seconds: 1 });
    update(lookingAt(3, 4, Math.PI), { seconds: 1.1 });
    check(3, 4, Math.PI);
    for (let h = Math.PI; h < Math.PI * 3; h += 0.05) {
      update(lookingAt(3, 4, h), { seconds: 1.2 });
      check(3, 4, h);
    }
  });

  test('driving along, with every step complete', () => {
    for (let i = 0; i < 80; i++) {
      const h = Math.sin(i * 0.05) * 0.6;
      update(lookingAt(3 + i * 0.4, i * 0.6, h), { seconds: 1 + i / 60 });
      check(3 + i * 0.4, i * 0.6, h);
    }
  });

  test('looking down keeps what is all round', () => {
    const camera = new PerspectiveCamera(60, 1.6, 0.5, 2000);
    camera.position.set(3, 80, 4);
    camera.up.set(0, 0, 1);
    camera.lookAt(3, 0, 4);
    update(camera, { seconds: 1 });
    expect(drawn(group, 3, 4)('pine').length).toBeGreaterThan(placements.pine.filter(p => Math.hypot(p.x - 3, p.z - 4) < 72).length);
  });

  test.each([0, 1, 2, 3, 4, 5, 6])('trees out of view keep the shadows that fall in it, sun at %i radians', bearing => {
    for (const h of [0, 2]) {
      const aim = [3 + Math.sin(h) * 50, 4 + Math.cos(h) * 50], sun = sunOver(...aim, bearing * 180 / Math.PI);
      update(lookingAt(1000, 1000, 0), { sun, seconds: 1 });
      update(lookingAt(3, 4, h), { sun, seconds: 1 });
      const casters = new Set(keys(drawn(group, 3, 4)('pine shadow'))), visible = new Set(keys(drawn(group, 3, 4)('pine')));
      const to = sun.position.clone().sub(sun.target.position).normalize(), flat = Math.hypot(to.x, to.z);
      let hidden = 0;
      for (const p of placements.pine) {
        if (Math.hypot(p.x - 3, p.z - 4) > 230) continue;
        // Where the shadow of each part of the trunk falls: in view, and on the map?
        for (let y = 0.5; y < 6; y += 0.5) {
          const x = p.x - to.x * y / to.y, z = p.z - to.z * y / to.y;
          const dx = x - sun.target.position.x, dz = z - sun.target.position.z;
          const across = Math.abs(dx * to.z - dz * to.x) / flat, up = -(dx * to.x + dz * to.z) / flat * to.y;
          if (off({ x, z }, 3, 4, h) > WIDE || across > 70 || up > 36 || up < -22) continue;
          expect(casters.has(`${p.x},${p.z}`)).toBe(true);
          if (!visible.has(`${p.x},${p.z}`)) hidden++;
          break;
        }
      }
      expect(hidden).toBeGreaterThan(10);
      expect(casters.size).toBeLessThan(placements.pine.filter(p => Math.hypot(p.x - 3, p.z - 4) < 240).length * 0.7);
    }
  });

  test('bounds hold the tallest tree', () => {
    const tall = { pine: [{ x: 0, y: 0, z: 0, rot: 0, scale: 1.6, variant: 1, chance: 0.52 }], dead: [], rock: [], grass: [], pole: [], post: [] };
    const { group: one } = buildScatter(tall, fakeMaterials());
    one.traverse(mesh => {
      if (!mesh.isInstancedMesh) return;
      const at = mesh.geometry.getAttribute('position'), v = new Vector3(), m = mesh.matrixWorld.clone().fromArray(mesh.instanceMatrix.array);
      for (let i = 0; i < at.count; i++) expect(mesh.boundingSphere.distanceToPoint(v.fromBufferAttribute(at, i).applyMatrix4(m))).toBeLessThan(0);
    });
  });

  test('dispose() frees every shape and list', () => {
    const { group: own, dispose } = buildScatter(field(), fakeMaterials());
    const left = new Set();
    own.traverse(mesh => {
      if (!mesh.isInstancedMesh) return;
      for (const thing of [mesh, mesh.geometry, mesh.instanceMatrix, mesh.root]) {
        left.add(thing);
        thing.addEventListener('dispose', () => left.delete(thing));
      }
    });
    dispose();
    expect(left.size).toBe(0);
  });
});

describe("the trees that the lake mirrors", () => {
  const placements = field(), near = p => Math.hypot(p.x, p.z) < 300;
  const { group, update } = buildScatter(placements, fakeMaterials(), near);
  const check = (x, z, h) => {
    const list = drawn(group, x, z)('pine reflected'), has = new Set(keys(list));
    for (const p of placements.pine.filter(near)) if (off(p, x, z, h) < WIDE) expect(has.has(`${p.x},${p.z}`), `${p.x},${p.z}`).toBe(true);
    expect(list.every(near)).toBe(true);
    expect(has.size).toBe(list.length);
  };

  test('are not drawn unless asked for, even when the camera stands still', () => {
    update(lookingAt(3, 4, 0), { seconds: 1 });
    expect(drawn(group, 3, 4)('pine reflected')).toEqual([]);
    update(lookingAt(3, 4, 0), { seconds: 1, reflecting: true });
    check(3, 4, 0);
    update(lookingAt(3, 4, 0), { seconds: 1 });
    expect(drawn(group, 3, 4)('pine reflected')).toEqual([]);
  });

  test('are complete at every step of a spin', () => {
    for (let h = 0; h < 7; h += 0.05) {
      update(lookingAt(3, 4, h), { seconds: 1, reflecting: true });
      check(3, 4, h);
    }
  });

  test('are seen by the camera under the ice alone', () => {
    let meshes = 0;
    group.traverse(o => {
      if (!o.isMesh) return;
      if (/reflected/.test(o.name)) meshes++;
      expect(o.layers.isEnabled(REFLECTED_LAYER)).toBe(/reflected/.test(o.name));
      if (/reflected/.test(o.name)) expect(o.layers.isEnabled(0)).toBe(false);
    });
    expect(meshes).toBeGreaterThan(0);
  });
});
