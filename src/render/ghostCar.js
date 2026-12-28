// The rival on screen. It has no collision, and it is hidden while it would sit on
// top of the player's car or the camera.
//
//   const rival = createGhostCar(materials);
//   scene.add(rival.group);
//   rival.update(ghost, time, player, camera)   each frame; ghost may be null
//   rival.snap()                                after a restart

import { sampleGhost } from '../game/ghost.js';
import { AXLE, createState, TRACK_HALF, WHEEL_RADIUS } from '../game/car.js';
import { buildCar } from './carModel.js';

const ON_TOP = { along: 3.8, side: 1.8 }; // metres from the player, in the player's frame
const AT_CAMERA = 4;
const LINGER = 3; // seconds it stays on the finish line

export function createGhostCar(materials) {
  const model = buildCar(materials, { ghost: true });
  const state = createState();
  let rolled = 0, last = null;
  model.group.visible = false;

  function update(ghost, time, player, camera) {
    model.group.visible = false;
    if (!ghost || time > ghost.time + LINGER) return;
    Object.assign(state, sampleGhost(ghost, time));

    // Wheels stand level with the body and roll with the distance covered.
    const sin = Math.sin(state.heading), cos = Math.cos(state.heading);
    if (last) {
      const moved = (state.x - last.x) * sin + (state.z - last.z) * cos;
      if (Math.abs(moved) < 5) rolled += moved / WHEEL_RADIUS;
    }
    last = { x: state.x, z: state.z };
    state.wheels.forEach((wheel, i) => {
      const along = i < 2 ? AXLE.front : -AXLE.rear, side = i % 2 ? -TRACK_HALF : TRACK_HALF;
      wheel.y = state.y + along * Math.sin(state.pitch) + side * Math.sin(state.roll) + WHEEL_RADIUS;
      wheel.spin = rolled;
    });
    model.sync(state);

    const dx = state.x - player.x, dz = state.z - player.z;
    const ahead = dx * Math.sin(player.heading) + dz * Math.cos(player.heading);
    const across = dx * Math.cos(player.heading) - dz * Math.sin(player.heading);
    const onTop = Math.abs(ahead) < ON_TOP.along && Math.abs(across) < ON_TOP.side;
    const inView = Math.hypot(
      state.x - camera.position.x, state.y + 0.7 - camera.position.y, state.z - camera.position.z) > AT_CAMERA;
    model.group.visible = !onTop && inView;
  }

  return {
    group: model.group,
    state,
    update,
    snap() { last = null; },
  };
}
