// The box the sun's shadow map covers, in metres along the light's own axes.
//
// It is wide across the light and shallow up it: at 9 degrees, 140m of ground is
// only 22m tall as the sun sees it. Spending the map's rows on that height keeps
// shadow edges sharp along their length, where a low sun stretches them six times.
//
// Everything that can shade a point lies on the line from it to the sun, which is a
// single point on the map. So the box has to hold what is seen, plus enough depth
// towards the sun to reach what casts on it, trees and valley sides alike.

export const BOX = {
  size: 2048, // texels each way
  half: 70, above: 36, below: 22,
  sunward: 340, beyond: 260,
};
export const RANGE = BOX.sunward + BOX.beyond;
const TEXEL = { x: 2 * BOX.half / BOX.size, y: (BOX.above + BOX.below) / BOX.size };

const length = v => Math.hypot(v.x, v.y, v.z);
const scaled = (v, k) => ({ x: v.x * k, y: v.y * k, z: v.z * k });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

// Moves a point to the nearest whole texel of the shadow map of a light shining
// from `direction`, a unit vector. The texels then stay put in the world however
// the box moves, and shadow edges don't crawl.
export function snapToTexels(point, direction) {
  // The axes that lookAt gives the shadow camera.
  const right = { x: direction.z, y: 0, z: -direction.x };
  const across = scaled(right, 1 / length(right));
  const up = {
    x: direction.y * across.z, y: direction.z * across.x - direction.x * across.z, z: -direction.y * across.x,
  };
  const u = Math.round(dot(point, across) / TEXEL.x) * TEXEL.x;
  const v = Math.round(dot(point, up) / TEXEL.y) * TEXEL.y;
  const w = Math.round(dot(point, direction));
  return {
    x: across.x * u + up.x * v + direction.x * w,
    y: across.y * u + up.y * v + direction.y * w,
    z: across.z * u + up.z * v + direction.z * w,
  };
}
