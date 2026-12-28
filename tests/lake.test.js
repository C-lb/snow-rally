import { Color, DirectionalLight, Group, PerspectiveCamera } from 'three/webgpu';
import { uniform } from 'three/tsl';
import { beforeAll, describe, expect, test } from 'vitest';
import { buildGroundGrid } from '../src/game/groundGrid.js';
import { createStage } from '../src/game/stage.js';
import { createTerrain } from '../src/game/terrain.js';
import { REFLECTED_LAYER, awayFrom, buildLake, createSight, iceCells, inView, mergeIce, reflect } from '../src/render/lake.js';
import { fakeMaterials } from './fakeMaterials.js';

const PRESETS = ['pinewood', 'long lake', 'night crow'];

// A camera over the road at s, `up` above it, looking `turn` radians from along the road.
function riding(terrain, s, turn = 0, up = 2) {
  const { x, y, z, heading } = terrain.at(s), h = heading + turn;
  const camera = new PerspectiveCamera(60, 1.6, 0.1, 3000);
  camera.position.set(x, y + up, z);
  camera.lookAt(x + Math.sin(h) * 20, y + up - 1, z + Math.cos(h) * 20);
  camera.updateMatrixWorld();
  return camera;
}

function build(stage, terrain, chunks) {
  const ground = new Group(), sky = { sun: new DirectionalLight(new Color(1, 1, 1)), glare: uniform(100) };
  ground.userData.ice = chunks;
  const node = uniform(0), materials = { ...fakeMaterials(), roadEnd: {}, ice: { layers: { snow: node, slope: node, roughness: node, view: node, away: node } } };
  return { lake: buildLake(stage, terrain, materials, ground, sky), materials, sky };
}

describe.each(PRESETS)('the lake on %s', code => {
  let stage, terrain, grid, chunks, sheet, cells, start, end;
  beforeAll(() => {
    stage = createStage(code);
    terrain = createTerrain(stage);
    grid = buildGroundGrid(stage, terrain);
    chunks = Object.values(grid).flat().filter(chunk => chunk.ice);
    sheet = mergeIce(chunks, terrain);
    cells = iceCells(sheet);
    [start, end] = stage.features.lake;
  });
  const at = v => `${sheet.positions[v * 3]},${sheet.positions[v * 3 + 2]}`;

  test('one flat sheet with every triangle of the ice in it', () => {
    expect(sheet.indices.length).toBe(chunks.reduce((n, chunk) => n + chunk.indices.length, 0));
    const places = new Set();
    for (let v = 0; v < sheet.positions.length / 3; v++) {
      expect(sheet.positions[v * 3 + 1]).toBe(0);
      places.add(at(v));
    }
    expect(places.size).toBe(sheet.positions.length / 3);
  });

  test('the shoreline is closed, and is where the snow begins', () => {
    const ends = new Map();
    for (const [a, b] of sheet.shore) {
      ends.set(a, (ends.get(a) ?? 0) + 1);
      ends.set(b, (ends.get(b) ?? 0) - 1);
    }
    expect(sheet.shore.length).toBeGreaterThan(50);
    expect([...ends.values()].every(n => n === 0)).toBe(true);
    // Each piece of it is an edge of the ground too, corner for corner, so nothing shows between.
    const edges = new Set();
    for (const { ice, positions: p, indices } of Object.values(grid).flat()) if (!ice) for (let i = 0; i < indices.length; i += 3) for (let k = 0; k < 3; k++) {
      const [a, b] = [indices[i + k], indices[i + (k + 1) % 3]];
      if (p[a * 3 + 1] === 0 && p[b * 3 + 1] === 0) edges.add(`${p[a * 3]},${p[a * 3 + 2]} ${p[b * 3]},${p[b * 3 + 2]}`);
    }
    expect(sheet.shore.filter(([a, b]) => !edges.has(`${at(b)} ${at(a)}`))).toEqual([]);
  });

  test('metres from the shore, the road and the start', () => {
    const shore = new Set(sheet.shore.flat());
    let deepest = 0;
    for (let v = 0; v < sheet.positions.length / 3; v++) {
      const [inland, , s] = sheet.lake.subarray(v * 3, v * 3 + 3);
      if (shore.has(v)) expect(inland).toBe(0);
      expect(inland).toBeGreaterThanOrEqual(0);
      expect(s).toBeGreaterThan(start - 120);
      expect(s).toBeLessThan(end + 120);
      deepest = Math.max(deepest, inland);
    }
    expect(deepest).toBeGreaterThan(50);
  });

  test('its squares hold all of it', () => {
    for (let v = 0; v < sheet.positions.length / 3; v++) {
      const x = sheet.positions[v * 3], z = sheet.positions[v * 3 + 2];
      expect(cells.some(({ center, radius }) => Math.hypot(center.x - x, center.z - z) < radius + 0.01)).toBe(true);
    }
    const middle = terrain.at((start + end) / 2), far = terrain.at(start - 400);
    expect(awayFrom(cells, middle)).toBe(0);
    expect(awayFrom(cells, far)).toBeGreaterThan(200);
  });

  test('in view ahead and not behind', () => {
    expect(inView(cells, riding(terrain, start - 60))).toBe(true);
    expect(inView(cells, riding(terrain, start - 60, Math.PI))).toBe(false);
    for (let turn = 0; turn < 6.3; turn += 0.3) expect(inView(cells, riding(terrain, (start + end) / 2, turn))).toBe(true);
  });

  // Wherever a ray from the camera meets the ice before any hill, the lake must be drawn.
  test('never out of sight when some of it can be seen from the road', () => {
    const sight = createSight(stage, terrain, cells);
    const seen = eye => cells.some(({ center }) => {
      const d = Math.hypot(center.x - eye.x, center.z - eye.z);
      if (d > 150 || terrain.surface(center.x, center.z) !== 'ice') return false;
      for (let t = 1 / d; t < 1; t += 1 / d) if (terrain.height(eye.x + (center.x - eye.x) * t, eye.z + (center.z - eye.z) * t) > eye.y * (1 - t) + 0.01) return false;
      return true;
    });
    let hidden = 0;
    for (let s = start - 300; s < end + 300; s += 7) {
      const { x, y, z } = terrain.at(s), eye = { x, y: y + 2.5, z };
      if (sight(eye)) continue;
      hidden++;
      expect(seen(eye), `at ${s}`).toBe(false);
    }
    expect(hidden).toBeGreaterThan(10);
    expect(sight(terrain.at(start - 600))).toBe(false);
  });

  test('is mirrored only near it, facing it, and while switched on', () => {
    const { lake, materials } = build(stage, terrain, chunks);
    const look = camera => { lake.update(camera); return lake.reflecting; };
    const middle = riding(terrain, (start + end) / 2);
    expect(look(middle)).toBe(true);
    expect(look(riding(terrain, start - 700))).toBe(false);
    expect(look(riding(terrain, start - 60, Math.PI))).toBe(false);
    expect(lake.mesh.visible).toBe(false);
    lake.setReflection(false);
    expect(look(middle)).toBe(false);
    expect(lake.mesh.visible).toBe(true);
    expect(lake.reflector.resolutionScale).toBe(0.5);
    lake.setReflection(true, 0.33);
    expect(lake.reflector.resolutionScale).toBe(0.33);
    lake.setReflection(true);
    expect(lake.reflector.resolutionScale).toBe(0.33);
    expect(look(middle)).toBe(true);
    expect(materials.ice.mirrorNode).toBeTruthy();
    lake.dispose();
    expect(materials.ice.mirrorNode).toBe(null);
  });
});

test('reflect() reaches everything inside, and leaves its other layers', () => {
  const outer = new Group(), inner = new Group();
  outer.add(inner);
  reflect(outer);
  expect(inner.layers.isEnabled(REFLECTED_LAYER)).toBe(true);
  expect(inner.layers.isEnabled(0)).toBe(true);
});

describe('drawing the reflection', () => {
  const stage = createStage('pinewood'), terrain = createTerrain(stage);
  const chunks = Object.values(buildGroundGrid(stage, terrain)).flat().filter(chunk => chunk.ice);
  const [start, end] = stage.features.lake;

  // Enough of a renderer for three's reflector. render() notes how things stand.
  function rig({ autoUpdate = true, needsUpdate = true, fail = false } = {}) {
    const { lake, sky } = build(stage, terrain, chunks), { shadow } = sky.sun, passes = [];
    Object.assign(shadow, { autoUpdate, needsUpdate });
    const occluded = { name: 'ambient occlusion' };
    const renderer = {
      contextNode: occluded, autoClear: true,
      getDrawingBufferSize: size => size.set(1000, 600),
      getRenderTarget: () => null, setRenderTarget() {}, getMRT: () => null, setMRT() {}, clear() {},
      getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0, getRenderObjectFunction: () => null, setRenderObjectFunction() {},
      getPixelRatio: () => 1, setPixelRatio() {}, getClearColor: color => color, getClearAlpha: () => 1, setClearColor() {},
      getScissorTest: () => false, setScissorTest() {}, getScissor: v => v, setScissor() {}, getViewport: v => v, setViewport() {},
      render(scene, camera) {
        passes.push({
          camera, layers: camera.layers.mask, contextNode: renderer.contextNode, glare: sky.glare.value,
          autoUpdate: shadow.autoUpdate, needsUpdate: shadow.needsUpdate,
        });
        if (fail) throw new Error('device lost');
      },
    };
    const camera = riding(terrain, (start + end) / 2);
    const draw = () => lake.reflector.updateBefore({ renderer, camera, scene: {}, material: { visible: true } });
    const restored = () => {
      expect(renderer.contextNode).toBe(occluded);
      expect(sky.glare.value).toBe(100);
      expect([shadow.autoUpdate, shadow.needsUpdate]).toEqual([autoUpdate, needsUpdate]);
      expect(camera.layers.mask).toBe(1);
    };
    return { lake, camera, passes, occluded, draw, restored };
  }

  test('nothing is drawn unless the lake is reflecting', () => {
    const { lake, camera, passes, draw, restored } = rig();
    draw();
    lake.update(riding(terrain, start - 700));
    draw();
    lake.setReflection(false);
    lake.update(camera);
    draw();
    expect(passes).toEqual([]);
    restored();
  });

  test.each([[true, true], [true, false], [false, true]])('it sees its own layer alone, with shadows held (%s, %s)', (autoUpdate, needsUpdate) => {
    const { lake, camera, passes, occluded, draw, restored } = rig({ autoUpdate, needsUpdate });
    lake.update(camera);
    draw();
    draw();
    expect(passes.length).toBe(2);
    for (const pass of passes) {
      expect(pass.camera).not.toBe(camera);
      expect(pass.camera.position.y).toBeCloseTo(-camera.position.y);
      expect(pass).toMatchObject({ layers: 1 << REFLECTED_LAYER, autoUpdate: false, needsUpdate: false, glare: 4 });
      expect(pass.contextNode).not.toBe(occluded);
      expect(pass.contextNode.isContextNode).toBe(true);
      expect(Object.keys(pass.contextNode.value)).toEqual([]);
    }
    // A new one each time would build every material again.
    expect(passes[1].contextNode).toBe(passes[0].contextNode);
    restored();
  });

  // Last, because three's reflector never recovers from this.
  test('all is put back when the draw fails', () => {
    const { lake, camera, passes, draw, restored } = rig({ fail: true });
    lake.update(camera);
    expect(draw).toThrow('device lost');
    expect(passes.length).toBe(1);
    restored();
  });
});
