// A simple scripted driver: steers at a point down the road, brakes for bends.

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// `grip` is the cornering it plans for and `braking` its slowing, in m/s².
export function createDriver(terrain, { grip = 4.6, braking = 3.6, max = 40 } = {}) {
  const bendSpeed = s => {
    const curvature = Math.abs(wrap(terrain.at(s + 4).heading - terrain.at(s - 4).heading)) / 8;
    const mu = terrain.surface(terrain.at(s).x, terrain.at(s).z) === 'ice' ? 0.45 : 1;
    return Math.min(max, Math.sqrt(grip * mu / Math.max(curvature, 1e-4)));
  };

  return car => {
    const { s, lateral } = terrain.nearest(car.x, car.z);
    const aim = terrain.at(s + 5 + 0.5 * car.speed);
    const travel = car.speed > 3 ? Math.atan2(car.vx, car.vz) : car.heading;
    const error = wrap(Math.atan2(aim.x - car.x, aim.z - car.z) - travel);

    let target = Math.abs(lateral) > 6 ? 12 : max;
    for (let d = 0; d < 130; d += 4) {
      const onIce = terrain.surface(terrain.at(s + d).x, terrain.at(s + d).z) === 'ice';
      target = Math.min(target, Math.sqrt(bendSpeed(s + d) ** 2 + 2 * braking * (onIce ? 0.45 : 1) * d));
    }
    const over = car.speed - target;
    const lift = clamp(1.5 - 2 * Math.abs(car.slip), 0, 1); // off the power in a big slide
    return {
      throttle: clamp(-over * 0.5, 0, 1) * lift, brake: clamp(over * 0.4, 0, 1),
      steer: clamp(-error * 4, -1, 1), handbrake: 0,
    };
  };
}
