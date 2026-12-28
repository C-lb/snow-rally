// The view behind the menu: from ahead of the car at the start, low down and drifting
// slowly, with the car to the right of the middle, clear of the menu. It holds still for
// anyone who has asked their system for less motion.

const AHEAD = 7.6, SIDE = -2.5, UP = 1.15; // metres from the car
const DRIFT = 0.8, PERIOD = 26; // metres each way, and seconds
const AIM_ASIDE = 0.34; // how far off the car it looks, as a share of the distance

// Returns update(car, seconds), for once a frame.
export function createMenuCamera(terrain, camera) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  return (car, seconds) => {
    const turn = calm.matches ? 0 : seconds * 2 * Math.PI / PERIOD;
    const along = AHEAD + 0.6 * Math.cos(turn), side = SIDE + DRIFT * Math.sin(turn);
    const sin = Math.sin(car.heading), cos = Math.cos(car.heading);
    const place = (a, b) => [car.x + a * sin + b * cos, car.z + a * cos - b * sin];
    const [x, z] = place(along, side);
    camera.position.set(x, Math.max(car.y + UP + 0.15 * Math.sin(turn * 0.7), terrain.height(x, z) + 0.7), z);
    camera.up.set(0, 1, 0);
    // Looking back at the car, its left is on the right of the picture.
    const [aimX, aimZ] = place(0, -along * AIM_ASIDE);
    camera.lookAt(aimX, car.y + 1.1, aimZ);
  };
}
