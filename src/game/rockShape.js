// The shape of the boulders, by variant: a ball cut by planes, which leaves broad faces
// and blunt edges. The drawn mesh and the colliders both come from here.

import { makeRng } from './rng.js';

const SIZES = [{ wide: 1, tall: 0.78, cuts: 9 }, { wide: 1.3, tall: 0.5, cuts: 8 }, { wide: 0.85, tall: 1.05, cuts: 11 }];

// Returns a function from a point on the unit sphere to one on the rock, in metres.
export function rockShape(variant) {
  const rng = makeRng(`rock ${variant}`);
  const { wide, tall, cuts } = SIZES[variant];
  const planes = Array.from({ length: cuts }, () => {
    const a = rng() * 2 * Math.PI, y = rng() * 1.5 - 0.5, r = Math.sqrt(Math.max(0, 1 - y * y));
    return { x: Math.sin(a) * r, y, z: Math.cos(a) * r, d: 0.62 + 0.26 * rng() };
  });
  return (x, y, z) => {
    const swell = 1 + 0.03 * (Math.sin(x * 7 + y * 5) + Math.sin(z * 8 - y * 6 + variant) + Math.sin((x + z) * 11));
    x *= swell; y *= swell; z *= swell;
    for (const n of planes) {
      const over = 0.92 * Math.max(0, x * n.x + y * n.y + z * n.z - n.d);
      x -= n.x * over; y -= n.y * over; z -= n.z * over;
    }
    return [x * wide, y * tall + 0.18, z];
  };
}
