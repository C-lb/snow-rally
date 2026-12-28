// The game cameras: chase, behind the car, and bonnet, fixed to it.
//
//   const view = createCamera(terrain, room);
//   view.camera              the PerspectiveCamera to render with
//   view.mode                'chase' or 'bonnet'
//   view.cycle()             switch to the other one
//   view.snap()              jump into place on the next update, after the car
//                            has been moved rather than driven
//   view.update(state, dt)   once per rendered frame, with the interpolated car
//                            state and the seconds since the last frame
//
// The caller sets camera.aspect. `room` keeps the chase camera out of walls: it takes
// (x, z) and returns {x, z, ceiling}, moved to where there is space.

import { Euler, MathUtils, PerspectiveCamera, Vector3 } from 'three/webgpu';

const CHASE = {
  distance: 5.4, distancePerSpeed: 0.045, height: 2.15,
  ahead: 4, lookHeight: 0.95,
  travel: 0.8, // 1 looks purely along the direction of travel, 0 along the car
  turnRate: 5.5, heightRate: 9, clearance: 0.9,
};
const BONNET = { x: 0, y: 1.22, z: 0.85, dip: 0.04, sway: 0.6 };
const NEAR = { chase: 0.5, bonnet: 0.15 };

export function createCamera(terrain, room = (x, z) => ({ x, z, ceiling: Infinity })) {
  const camera = new PerspectiveCamera(60, 1, NEAR.chase, 2000);
  const euler = new Euler(0, 0, 0, 'YXZ');
  const target = new Vector3();
  let mode = 'chase';
  let fresh = true;
  // Smoothed on their own, so the camera never lags in distance and can't judder.
  let dirX = 0, dirZ = 1, baseY = 0, lift = 0;

  function chase(state, dt) {
    const { speed } = state;
    const headX = Math.sin(state.heading), headZ = Math.cos(state.heading);
    // Reversing is slow, and shouldn't swing the view round to the front.
    const backwards = state.vx * headX + state.vz * headZ < 0;
    const weight = CHASE.travel * MathUtils.smoothstep(speed, backwards ? 8 : 2, backwards ? 12 : 8);
    const wantX = headX * (1 - weight) + (speed > 0.1 ? state.vx / speed : 0) * weight;
    const wantZ = headZ * (1 - weight) + (speed > 0.1 ? state.vz / speed : 0) * weight;

    const turn = fresh ? 1 : 1 - Math.exp(-CHASE.turnRate * dt);
    const angle = Math.atan2(dirX, dirZ);
    const off = Math.atan2(wantX * dirZ - wantZ * dirX, wantX * dirX + wantZ * dirZ);
    dirX = Math.sin(angle + off * turn);
    dirZ = Math.cos(angle + off * turn);
    baseY = fresh ? state.y : MathUtils.damp(baseY, state.y, CHASE.heightRate, dt);

    const distance = CHASE.distance + CHASE.distancePerSpeed * speed;
    const { x, z, ceiling } = room(state.x - dirX * distance, state.z - dirZ * distance);
    const wanted = baseY + CHASE.height;
    // Rise early for ground between here and the car, and come down gently.
    const ground = Math.max(
      terrain.height(x, z), terrain.height(state.x - dirX * distance * 0.6, state.z - dirZ * distance * 0.6));
    const needed = Math.max(0, ground + CHASE.clearance - wanted);
    lift = fresh ? needed : MathUtils.damp(lift, needed, needed > lift ? 14 : 3, dt);
    camera.position.set(x, Math.min(ceiling, Math.max(wanted + lift, terrain.height(x, z) + 0.6)), z);
    camera.up.set(0, 1, 0);
    camera.lookAt(target.set(
      state.x + dirX * CHASE.ahead, baseY + CHASE.lookHeight, state.z + dirZ * CHASE.ahead));
  }

  function bonnet(state) {
    euler.set(-state.pitch, state.heading, state.roll);
    camera.position.set(BONNET.x, BONNET.y, BONNET.z).applyEuler(euler);
    camera.position.add(target.set(state.x, state.y, state.z));
    // Less roll and pitch than the car has: enough to feel it, not to be seasick.
    euler.set(-state.pitch * BONNET.sway + BONNET.dip, state.heading, state.roll * BONNET.sway);
    camera.up.set(0, 1, 0).applyEuler(euler);
    camera.lookAt(target.set(0, 0, 1).applyEuler(euler).add(camera.position));
  }

  return {
    camera,
    get mode() { return mode; },
    cycle() {
      mode = mode === 'chase' ? 'bonnet' : 'chase';
      camera.near = NEAR[mode];
      camera.updateProjectionMatrix();
      fresh = true;
    },
    snap() { fresh = true; },
    update(state, dt) {
      if (mode === 'chase') chase(state, dt);
      else bonnet(state);
      fresh = false;
    },
  };
}
