import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshStandardNodeMaterial,
} from 'three/webgpu';
import { buildGroundGrid } from '../game/groundGrid.js';

// Placeholder colours until the real materials.
const LOOK = {
  terrain: { color: 0xdbe4ee, roughness: 0.9 },
  road: { color: 0xa9b4c2, roughness: 0.75 },
  bankL: { color: 0xeef3f8, roughness: 0.85 },
  bankR: { color: 0xeef3f8, roughness: 0.85 },
  ice: { color: 0x6f93ad, roughness: 0.2 },
};

// A group holding groups named terrain, road, bankL and bankR, each of chunk
// meshes with the same name. Chunks with userData.ice are the lake surface.
export function buildGround(stage, terrain) {
  const materials = Object.fromEntries(
    Object.entries(LOOK).map(([name, look]) => [name, new MeshStandardNodeMaterial(look)]));
  const ground = new Group();
  ground.name = 'ground';

  for (const [name, chunks] of Object.entries(buildGroundGrid(stage, terrain))) {
    const group = new Group();
    group.name = name;
    for (const chunk of chunks) {
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(chunk.positions, 3));
      geometry.setAttribute('normal', new BufferAttribute(chunk.normals, 3));
      geometry.setAttribute('uv', new BufferAttribute(chunk.uvs, 2));
      geometry.setIndex(new BufferAttribute(chunk.indices, 1));
      geometry.computeBoundingSphere();
      const mesh = new Mesh(geometry, materials[chunk.ice ? 'ice' : name]);
      mesh.name = name;
      mesh.userData.ice = chunk.ice;
      // The road is flat: it takes shadows but has none to give.
      mesh.castShadow = name !== 'road' && !chunk.ice;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    ground.add(group);
  }
  return ground;
}
