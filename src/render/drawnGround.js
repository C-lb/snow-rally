// The height of the ground as it is drawn. Away from the road the mesh is coarser than
// terrain.height(), by enough to bury a tyre track or leave it in the air.

const CELL = 4; // metres
const LARGEST = 24; // metres: bigger triangles lie far from the road and are left out

// `ground` is what buildGround() returns. Returns a function that writes the height and
// the smooth normal at (x, z) into `out`, as {y, nx, ny, nz}, and returns it. On the
// lake, and far from the road, they are terrain's own.
export function createDrawnGround(ground, terrain) {
  const parts = [];
  ground.traverse(mesh => {
    if (!mesh.isMesh) return;
    const { position, normal } = mesh.geometry.attributes;
    parts.push({ at: position.array, normal: normal.array, index: mesh.geometry.index.array });
  });

  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  const boxOf = ({ at, index }, i) => {
    const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
    return [
      Math.min(at[a], at[b], at[c]), Math.min(at[a + 2], at[b + 2], at[c + 2]),
      Math.max(at[a], at[b], at[c]), Math.max(at[a + 2], at[b + 2], at[c + 2]),
    ];
  };
  const small = [];
  parts.forEach((part, p) => {
    for (let i = 0; i < part.index.length; i += 3) {
      const box = boxOf(part, i);
      if (box[2] - box[0] > LARGEST || box[3] - box[1] > LARGEST) continue;
      small.push(p, i);
      x0 = Math.min(x0, box[0]); z0 = Math.min(z0, box[1]);
      x1 = Math.max(x1, box[2]); z1 = Math.max(z1, box[3]);
    }
  });

  // Every cell's triangles in one list, with where each cell starts in `starts`.
  const across = Math.floor((x1 - x0) / CELL) + 1, down = Math.floor((z1 - z0) / CELL) + 1;
  const starts = new Uint32Array(across * down + 1);
  const eachCell = (t, visit) => {
    const [ax, az, bx, bz] = boxOf(parts[small[t]], small[t + 1]);
    for (let iz = Math.floor((az - z0) / CELL); iz <= Math.floor((bz - z0) / CELL); iz++) {
      for (let ix = Math.floor((ax - x0) / CELL); ix <= Math.floor((bx - x0) / CELL); ix++) visit(iz * across + ix);
    }
  };
  for (let t = 0; t < small.length; t += 2) eachCell(t, cell => { starts[cell + 1]++; });
  for (let i = 0; i < across * down; i++) starts[i + 1] += starts[i];
  const list = new Uint32Array(starts[across * down]), filled = starts.slice();
  for (let t = 0; t < small.length; t += 2) eachCell(t, cell => { list[filled[cell]++] = t; });
  const which = Uint32Array.from(small);

  return (x, z, out) => {
    const ix = Math.floor((x - x0) / CELL), iz = Math.floor((z - z0) / CELL);
    if (ix >= 0 && ix < across && iz >= 0 && iz < down) {
      const cell = iz * across + ix;
      for (let k = starts[cell]; k < starts[cell + 1]; k++) {
        const { at, normal, index } = parts[which[list[k]]], i = which[list[k] + 1];
        const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
        const ax = at[a], az = at[a + 2], bx = at[b] - ax, bz = at[b + 2] - az, cx = at[c] - ax, cz = at[c + 2] - az;
        const area = bx * cz - bz * cx;
        if (area === 0) continue;
        const px = x - ax, pz = z - az, u = (px * cz - pz * cx) / area, v = (bx * pz - bz * px) / area;
        if (u < -1e-5 || v < -1e-5 || u + v > 1 + 1e-5) continue;
        const w = 1 - u - v;
        out.y = w * at[a + 1] + u * at[b + 1] + v * at[c + 1];
        out.nx = w * normal[a] + u * normal[b] + v * normal[c];
        out.ny = w * normal[a + 1] + u * normal[b + 1] + v * normal[c + 1];
        out.nz = w * normal[a + 2] + u * normal[b + 2] + v * normal[c + 2];
        return out;
      }
    }
    out.y = terrain.height(x, z);
    [out.nx, out.ny, out.nz] = terrain.normal(x, z);
    return out;
  };
}
