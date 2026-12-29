// Light on the ground that is worked out once per stage and kept in a texture, seen
// from above: red is the trees' shadow, for beyond the shadow map's reach, green how
// much sky the trees hide, blue the glow under lit windows, and alpha the same shadow as
// red, but by the moon.
//
// Shadows are laid out along the sun's direction on level ground. That is wrong by a
// little on a slope, and is only ever seen from further than the real ones reach.

const TEXEL = 2; // metres
const MARGIN = 80;

// `trees` are [{x, z, height, reach}] and `lamps` [{x, z, dx, dz}], pointing out of the
// window. `moonDirection` may be left out. Returns {data, width, height, x0, z0, texel}, four bytes to a texel.
export function bakeTreeShade(trees, lamps, sunDirection, moonDirection = null) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const { x, z } of [...trees, ...lamps]) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  }
  x0 -= MARGIN; z0 -= MARGIN;
  const width = Math.ceil((x1 + MARGIN - x0) / TEXEL), height = Math.ceil((z1 + MARGIN - z0) / TEXEL);
  const light = [0, 1, 2, 3].map(() => new Float32Array(width * height).fill(1)); // what gets through

  // Darkens round a point, shared between the four nearest texels.
  const dab = (layer, x, z, amount) => {
    const u = (x - x0) / TEXEL - 0.5, v = (z - z0) / TEXEL - 0.5;
    const i = Math.floor(u), k = Math.floor(v), fu = u - i, fv = v - k;
    if (i < 0 || k < 0 || i + 1 >= width || k + 1 >= height) return;
    const at = k * width + i;
    layer[at] *= 1 - amount * (1 - fu) * (1 - fv);
    layer[at + 1] *= 1 - amount * fu * (1 - fv);
    layer[at + width] *= 1 - amount * (1 - fu) * fv;
    layer[at + width + 1] *= 1 - amount * fu * fv;
  };

  const shadow = (layer, { x: sx, y: sy, z: sz }, { x, z, height: tall, reach }) => {
    const flat = Math.hypot(sx, sz), ax = -sx / flat, az = -sz / flat, stretch = flat / sy;
    const length = Math.min(tall * stretch, MARGIN - 4);
    for (let d = 0; d < length; d += TEXEL) {
      const t = d / (tall * stretch), half = Math.max(0.6, reach * (1 - t));
      const strength = 0.8 * Math.min(1, 2 * half / TEXEL) * (1 - 0.45 * t);
      const across = Math.max(1, Math.round(2 * half / TEXEL));
      for (let k = 0; k < across; k++) {
        const off = (k + 0.5 - across / 2) * TEXEL;
        dab(layer, x + ax * d + az * off, z + az * d - ax * off, strength);
      }
    }
  };
  for (const tree of trees) {
    const { x, z, reach } = tree;
    shadow(light[0], sunDirection, tree);
    if (moonDirection) shadow(light[3], moonDirection, tree);
    dab(light[1], x, z, 0.75);
    for (let k = 0; k < 6; k++) {
      const a = k * Math.PI / 3;
      dab(light[1], x + Math.sin(a) * reach, z + Math.cos(a) * reach, 0.3);
    }
  }
  for (const { x, z, dx, dz } of lamps) for (let d = 0.6; d < 9; d += 1) for (let k = -3; k <= 3; k++) {
    const off = k * 0.28 * (1 + d * 0.55), fade = (1 - d / 9) ** 2 * (1 - Math.abs(k) / 4);
    dab(light[2], x + dx * d + dz * off, z + dz * d - dx * off, 0.42 * fade);
  }

  const data = new Uint8Array(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i++) for (let k = 0; k < 4; k++) data[i * 4 + k] = Math.round(255 * (1 - light[k][i]));
  return { data, width, height, x0, z0, texel: TEXEL };
}
