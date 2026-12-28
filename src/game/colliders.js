// Solid obstacles in plan view: upright circles (trees, posts) and boxes (walls,
// buildings), found through a grid.

const CELL = 8;

export function createColliders() {
  const cells = new Map();
  const key = (ix, iz) => (ix + 32768) * 65536 + (iz + 32768);
  let stamp = 0;

  function insert(item, x, z, ex, ez) {
    const x1 = Math.floor((x + ex) / CELL), z1 = Math.floor((z + ez) / CELL);
    for (let ix = Math.floor((x - ex) / CELL); ix <= x1; ix++) {
      for (let iz = Math.floor((z - ez) / CELL); iz <= z1; iz++) {
        const k = key(ix, iz);
        const list = cells.get(k);
        if (list) list.push(item);
        else cells.set(k, [item]);
      }
    }
  }

  function addCircle(x, z, r) {
    insert({ x, z, r, seen: 0, hit: hitCircle }, x, z, r, r);
  }

  // hw and hd are half sizes. angle is a heading: the depth axis points along
  // (sin angle, cos angle) and the width axis lies across it.
  function addBox(x, z, hw, hd, angle) {
    const sin = Math.sin(angle), cos = Math.cos(angle);
    insert({ x, z, hw, hd, sin, cos, seen: 0, hit: hitBox }, x, z,
      Math.abs(hd * sin) + Math.abs(hw * cos), Math.abs(hd * cos) + Math.abs(hw * sin));
  }

  // Everything a circle overlaps, as [{nx, nz, depth}]: moving the circle by
  // depth along the unit vector (nx, nz) takes it just clear of that obstacle.
  function query(x, z, r) {
    const hits = [];
    stamp++;
    const x1 = Math.floor((x + r) / CELL), z1 = Math.floor((z + r) / CELL);
    for (let ix = Math.floor((x - r) / CELL); ix <= x1; ix++) {
      for (let iz = Math.floor((z - r) / CELL); iz <= z1; iz++) {
        for (const item of cells.get(key(ix, iz)) ?? []) {
          if (item.seen === stamp) continue;
          item.seen = stamp;
          const hit = item.hit(item, x, z, r);
          if (hit) hits.push(hit);
        }
      }
    }
    return hits;
  }

  return { addCircle, addBox, query };
}

function hitCircle(c, x, z, r) {
  const dx = x - c.x, dz = z - c.z;
  const d = Math.hypot(dx, dz), depth = c.r + r - d;
  if (depth <= 0) return null;
  return d > 1e-9 ? { nx: dx / d, nz: dz / d, depth } : { nx: 1, nz: 0, depth };
}

function hitBox(b, x, z, r) {
  const dx = x - b.x, dz = z - b.z;
  // Into the box's frame: w across, d along.
  const w = dx * b.cos - dz * b.sin, d = dx * b.sin + dz * b.cos;
  const ow = w - Math.max(-b.hw, Math.min(b.hw, w)), od = d - Math.max(-b.hd, Math.min(b.hd, d));
  const out = Math.hypot(ow, od);
  let nw, nd, depth;
  if (out > 1e-9) {
    depth = r - out;
    if (depth <= 0) return null;
    nw = ow / out;
    nd = od / out;
  } else {
    // Centre inside: leave through the nearest face.
    const gapW = b.hw - Math.abs(w), gapD = b.hd - Math.abs(d);
    nw = gapW < gapD ? (w < 0 ? -1 : 1) : 0;
    nd = gapW < gapD ? 0 : (d < 0 ? -1 : 1);
    depth = r + Math.min(gapW, gapD);
  }
  return { nx: nw * b.cos + nd * b.sin, nz: -nw * b.sin + nd * b.cos, depth };
}
