// Where the sun stands. It is low enough for the valley's sides to shade the road,
// so each stage gets the bearing that leaves most of its road in the light.

import { DAY_ELEVATION as ELEVATION } from '../game/daylight.js';

// Bearings are from +Z, which the road follows, towards +X. These light the scene
// from ahead and to one side, so that shadows fall across the road towards you.
const BEARINGS = [-60, -50, -40, 40, 50, 60];
const REACH = 400; // metres; the hills are no taller than what this can hide

export function sunDirection(bearing, elevation = ELEVATION) {
  const angle = bearing * Math.PI / 180;
  return {
    x: Math.sin(angle) * Math.cos(elevation), y: Math.sin(elevation), z: Math.cos(angle) * Math.cos(elevation),
  };
}

// The moon is out on the other side of the road, ahead, and high enough to clear the
// trees. Any higher and the shadow map would not hold all the ground it has to.
export const moonDirection = bearing => sunDirection(-35 * Math.sign(bearing), 22 * Math.PI / 180);

// The share of the road that the ground leaves in sunlight, 0 to 1.
export function sunlitShare(terrain, length, bearing, step = 40) {
  const { x, z } = sunDirection(bearing);
  const flat = Math.hypot(x, z), climb = Math.tan(ELEVATION);
  let lit = 0, all = 0;
  for (let s = 0; s <= length; s += step) {
    const from = terrain.at(s);
    let shaded = false;
    // Banks and nearby bumps are left out: they shade a strip, not the road.
    for (let d = 20; d < REACH && !shaded; d *= 1.12) {
      shaded = terrain.height(from.x + x / flat * d, from.z + z / flat * d) > from.y + d * climb;
    }
    all++;
    if (!shaded) lit++;
  }
  return lit / all;
}

// Wide angles make better light, so a narrower one has to win by a clear margin.
export function chooseBearing(terrain, length) {
  const score = bearing => sunlitShare(terrain, length, bearing) + Math.abs(bearing) * 0.004;
  return BEARINGS.reduce((best, bearing) => score(bearing) > score(best) ? bearing : best);
}
