import { Vector2 } from 'three/webgpu';

// Stands in for createMaterials() where only names matter.
export function fakeMaterials() {
  return {
    air: { eye: { value: new Vector2() }, now: { value: 0 }, before: { value: 0 } },
    tree: { name: 'tree' }, treeFar: { name: 'treeFar' }, treeFull: { name: 'treeFull' }, treeNear: { name: 'treeNear' },
    treeShadow: { name: 'treeShadow' },
    rock: { name: 'rock' }, grass: { name: 'grass' }, pole: { name: 'pole' }, post: { name: 'post' },
  };
}
