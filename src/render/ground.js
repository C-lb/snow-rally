import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
} from 'three/webgpu';
import { drivingLine } from '../game/drivingLine.js';
import { buildGroundGrid } from '../game/groundGrid.js';
import { BANK_CREST, BANK_END, ROAD_HALF, smooth } from '../game/terrain.js';

// What the road material needs to draw ruts, from (lateral, s) uvs: the driving
// line's offset, then the cosine and sine of the heading.
function lineAttribute(uvs, path, line) {
  const out = new Float32Array(uvs.length / 2 * 3);
  const step = path[1].s - path[0].s;
  for (let v = 0; v < uvs.length / 2; v++) {
    const f = Math.max(0, Math.min(path.length - 1, (uvs[v * 2 + 1] - path[0].s) / step));
    const i = Math.min(path.length - 2, Math.floor(f)), t = f - i;
    const heading = path[i].heading + (path[i + 1].heading - path[i].heading) * t;
    out.set([line[i] + (line[i + 1] - line[i]) * t, Math.cos(heading), Math.sin(heading)], v * 3);
  }
  return new BufferAttribute(out, 3);
}

// How near the top of its bank each vertex is: 1 on the crest, 0 at both edges.
function crestAttribute(positions, terrain) {
  const out = new Float32Array(positions.length / 3);
  for (let v = 0; v < out.length; v++) {
    const d = Math.abs(terrain.nearest(positions[v * 3], positions[v * 3 + 2]).lateral);
    out[v] = d < BANK_CREST
      ? smooth((d - ROAD_HALF) / (BANK_CREST - ROAD_HALF))
      : smooth((BANK_END - d) / (BANK_END - BANK_CREST));
  }
  return new BufferAttribute(out, 1);
}

// A group holding groups named terrain, road, bankL and bankR, each of chunk
// meshes with the same name. The lake's surface is left out: userData.ice has its
// chunks from buildGroundGrid() for buildLake(), those of the road with a `line`.
export function buildGround(stage, terrain, materials) {
  const looks = { terrain: materials.ground, road: materials.road, bankL: materials.bank, bankR: materials.bank };
  const line = drivingLine(terrain.path);
  const ground = new Group();
  ground.name = 'ground';
  ground.userData.ice = [];

  for (const [name, chunks] of Object.entries(buildGroundGrid(stage, terrain))) {
    const group = new Group();
    group.name = name;
    for (const chunk of chunks) {
      if (chunk.ice) {
        ground.userData.ice.push(name === 'road' ? { ...chunk, line: lineAttribute(chunk.uvs, terrain.path, line).array } : chunk);
        continue;
      }
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(chunk.positions, 3));
      geometry.setAttribute('normal', new BufferAttribute(chunk.normals, 3));
      geometry.setAttribute('uv', new BufferAttribute(chunk.uvs, 2));
      if (name === 'road') geometry.setAttribute('line', lineAttribute(chunk.uvs, terrain.path, line));
      if (looks[name] === materials.bank) geometry.setAttribute('crest', crestAttribute(chunk.positions, terrain));
      geometry.setIndex(new BufferAttribute(chunk.indices, 1));
      geometry.computeBoundingSphere();
      const mesh = new Mesh(geometry, looks[name]);
      mesh.name = name;
      // The road is flat: it takes shadows but has none to give.
      mesh.castShadow = name !== 'road';
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    ground.add(group);
  }
  return ground;
}
