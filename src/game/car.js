// The rally car: a bicycle model on four sprung wheels.
//
// Axes follow stage.js: heading 0 is +Z and rising heading turns LEFT, but
// input.steer +1 turns RIGHT, as on a gamepad stick. The car's own frame is
// `along` (forwards) and `side` (positive to the LEFT).
//
// Forces are per unit of mass, so everything here is an acceleration in m/s².

export const WHEEL_RADIUS = 0.33;
export const AXLE = { front: 1.25, rear: 1.25 }; // metres from the centre of mass
export const TRACK_HALF = 0.78;
// The body as circles for collisions, centred on the car's long axis.
export const BODY = [{ along: 1.15, radius: 0.88 }, { along: 0, radius: 0.88 }, { along: -1.15, radius: 0.88 }];

const GRAVITY = 9.81;

// Tyres.
const GRIP = { snow: 0.7, powder: 0.5, ice: 0.32, timber: 0.85 };
const TYRE_STIFFNESS = 8;
const HANDBRAKE_GRIP = 0.35; // rear sideways grip left under the handbrake
const HANDBRAKE_DRAG = 0.45; // share of rear grip it brakes with
const GRIP_SHARING = 0.65; // how much of the sideways grip full power or braking uses up
// Snow piles up against a car that is going sideways and pushes it back, in m/s². That
// is what carries a slide round a hairpin. It starts at the first angle and is all there
// at the second.
const PILE = { snow: 3.2, powder: 2.5, ice: 1, timber: 0 };
const PILE_FROM = 0.15, PILE_FULL = 0.5; // radians

// Engine, brakes and drag.
const PEAK_DRIVE = 9;
const POWER = 100; // drive force times speed, once past peak
const REAR_DRIVE = 0.7; // share of drive at the rear: throttle nudges the tail out
const REVERSE_DRIVE = 4;
const REVERSE_SPEED = 7;
const ROLLING = 0.25;
const AIR_DRAG = 0.0012; // per (m/s)²
const POWDER_DRAG = [0.8, 0.06]; // constant, and per m/s

// Steering and turning.
const YAW_INERTIA = 1.55; // m², radius of gyration squared
const LOCK = 0.58; // front wheel angle at a standstill
const LOCK_FADE = 19; // m/s at which speed has halved the lock
const LOCK_MIN = 0.13;
const COUNTER_STEER = 0.9; // how far the wheels turn into a slide by themselves
const COUNTER_LIMIT = 0.4;
const YAW_DAMPING = 1.2; // per second
const YAW_LIMIT = 3.5;
// More helping hands, all off under the handbrake. Past SLIDE_EASY the car is
// pulled back towards its direction of travel, so an unplanned slide doesn't turn
// into a spin, and as a slide straightens the swing is damped, so it doesn't snap
// into another one the other way.
const SLIDE_EASY = 0.3; // radians
const SLIDE_PULL = 5; // rad/s² per radian beyond that
const SWING_DAMPING = 1.2; // per second
// On their own those straighten every slide within a second or so. A slide begun
// with the handbrake, or steered into past DRIFT_START, therefore counts as meant:
// while the throttle is down they give way to a pull towards DRIFT_ANGLE. Taps of
// steering into the slide keep it going, letting go ends it in about two seconds,
// and lifting off or steering against it brings back the full help at once. Below
// DRIFT_END it is over.
const DRIFT_START = 0.5; // radians
const DRIFT_END = 0.15;
const DRIFT_ANGLE = 0.55;
const DRIFT_PULL = 12; // rad/s² per radian from that angle
const DRIFT_COAST = 0.9; // share of the hold left just after letting go of the steering
const DRIFT_FADE = 0.7; // and how fast the rest goes, per second
const DRIFT_SWING = 5; // swing damping meanwhile, per second

// Suspension. Heave, pitch and roll are sprung separately from the road.
const SPRING = 70;
const DAMPER = 9;
const SAG = GRAVITY / SPRING; // compression at rest, so also the droop travel
const BUMP = 0.12; // travel up from rest before the stops
const BUMP_SPRING = 450;
const PITCH_INERTIA = 1.5;
const ROLL_INERTIA = 0.42;
const MASS_HEIGHT = 0.55;
const MAX_LEAN = 0.65;
const MAX_LOAD = 3 * GRAVITY;
const BELLY = 0.2; // the floor touches down this far below standing height

const SLOPE_PULL = 0.6; // share of gravity's pull downhill: hills are kinder than real ones
const LEDGE = 1.1; // ground this far above the car, just ahead, is a wall
const LEDGE_REACH = 1.6;

const HIT_KEEP = 0.85;
const HIT_MIN = 0.5; // m/s inward; anything gentler is a scrape

const GEARS = [9, 15, 22, 29, 37, 50]; // top speed of each
const IDLE = 900, REDLINE = 7400;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smooth = t => { const u = clamp(t, 0, 1); return u * u * (3 - 2 * u); };
const wrap = a => (a > Math.PI || a < -Math.PI ? Math.atan2(Math.sin(a), Math.cos(a)) : a);
const lerp = (a, b, t) => a + (b - a) * t;
const lerpAngle = (a, b, t) => wrap(a + wrap(b - a) * t);

// Front left, front right, rear left, rear right.
const WHEELS = [
  { along: AXLE.front, side: TRACK_HALF }, { along: AXLE.front, side: -TRACK_HALF },
  { along: -AXLE.rear, side: TRACK_HALF }, { along: -AXLE.rear, side: -TRACK_HALF },
];

// Units and signs:
//   x, y, z    the car's origin, at ground level between the wheels when standing
//   pitch      positive is nose up;   roll   positive is left side up
//   yawRate    rad/s, positive left;  speed  over the ground, never negative
//   slip       radians from the car's long axis to its direction of travel,
//              within ±π/2, negative when the tail is out in a left turn
//   gear       1 to 6, or -1 for reverse
//   wheels     front left, front right, rear left, rear right:
//     x, y, z    the wheel's centre
//     slip       m/s the tyre is sliding or spinning over the ground
//     steer      radians, positive left;  spin  rolled angle in radians
export function createState() {
  return {
    x: 0, y: 0, z: 0, heading: 0, pitch: 0, roll: 0, vx: 0, vz: 0,
    yawRate: 0, speed: 0, slip: 0,
    wheels: WHEELS.map(() => ({ x: 0, y: 0, z: 0, slip: 0, contact: true, steer: 0, spin: 0 })),
    rpm: IDLE, gear: 1,
  };
}

const ANGLES = new Set(['heading', 'slip']);

// Writes the state `t` of the way from a to b into `out`.
export function interpolateState(a, b, t, out) {
  for (const key in a) {
    if (key === 'wheels') continue;
    out[key] = ANGLES.has(key) ? lerpAngle(a[key], b[key], t) : lerp(a[key], b[key], t);
  }
  out.gear = b.gear;
  a.wheels.forEach((from, i) => {
    const to = b.wheels[i], wheel = out.wheels[i];
    for (const key in from) wheel[key] = key === 'contact' ? to.contact : lerp(from[key], to[key], t);
  });
  return out;
}

export const copyState = (from, out) => interpolateState(from, from, 0, out);

export function createCar(terrain, colliders) {
  const state = createState();
  const ground = new Float64Array(4); // height under each wheel, last step
  const load = new Float64Array(4);
  let vy = 0, pitchRate = 0, rollRate = 0;
  let reversing = false;
  let drift = 0; // 0 to 1: how far the slide in progress counts as meant

  // Stands the car, stopped, at a position.
  function place(x, z, heading) {
    const sin = Math.sin(heading), cos = Math.cos(heading);
    WHEELS.forEach(({ along, side }, i) => {
      ground[i] = terrain.height(x + along * sin + side * cos, z + along * cos - side * sin);
      load[i] = GRAVITY / 4;
    });
    const [fl, fr, rl, rr] = ground;
    Object.assign(state, {
      x, z, heading: wrap(heading), vx: 0, vz: 0, yawRate: 0, speed: 0, slip: 0, rpm: IDLE, gear: 1,
      y: Math.max((fl + fr + rl + rr) / 4, terrain.height(x, z) - BELLY),
      pitch: clamp(Math.atan((fl + fr - rl - rr) / 2 / (AXLE.front + AXLE.rear)), -MAX_LEAN, MAX_LEAN),
      roll: clamp(Math.atan((fl + rl - fr - rr) / 4 / TRACK_HALF), -MAX_LEAN, MAX_LEAN),
    });
    vy = pitchRate = rollRate = drift = 0;
    reversing = false;
    for (const wheel of state.wheels) Object.assign(wheel, { slip: 0, contact: true, steer: 0, spin: 0 });
    placeWheels();
  }

  // Stands the car on the centre line at distance s, facing down the stage.
  function reset(s) {
    const p = terrain.at(s);
    place(p.x, p.z, p.heading);
  }

  function placeWheels() {
    const sin = Math.sin(state.heading), cos = Math.cos(state.heading);
    WHEELS.forEach(({ along, side }, i) => {
      const wheel = state.wheels[i];
      wheel.x = state.x + along * sin + side * cos;
      wheel.z = state.z + along * cos - side * sin;
      const mount = state.y + along * Math.sin(state.pitch) + side * Math.sin(state.roll);
      wheel.y = WHEEL_RADIUS + clamp(ground[i], mount - SAG, mount + BUMP + 0.06);
    });
  }

  function step(input, dt) {
    const throttle = clamp(input.throttle, 0, 1), brake = clamp(input.brake, 0, 1);
    const handbrake = clamp(input.handbrake, 0, 1), steer = clamp(input.steer, -1, 1);
    const sin = Math.sin(state.heading), cos = Math.cos(state.heading);
    const u = state.vx * sin + state.vz * cos; // forwards
    const w = state.vx * cos - state.vz * sin; // sideways, positive left
    const speed = Math.hypot(u, w);
    const r = state.yawRate;

    // What each axle stands on.
    const axles = [0, 2].map(i => {
      const N = load[i] + load[i + 1];
      let mu = 0, powder = 0, pile = 0;
      for (const k of [i, i + 1]) {
        const surface = terrain.surface(state.wheels[k].x, state.wheels[k].z);
        const share = N > 0 ? load[k] / N : 0.5;
        mu += GRIP[surface] * share;
        pile += PILE[surface] * load[k] / GRAVITY;
        if (surface === 'powder') powder += load[k] / GRAVITY;
      }
      return { N, limit: mu * N, powder, pile };
    });
    const [front, rear] = axles;
    const grounded = front.N + rear.N > 0;

    // Steering. The lock shrinks with speed, then the wheels turn part of the way
    // into any slide, which is what lets a keyboard hold one.
    const lock = Math.max(LOCK_MIN, LOCK / (1 + (speed / LOCK_FADE) ** 2));
    const slide = u > 2 ? Math.atan2(w, u) : 0;
    const into = steer * Math.sign(slide); // positive when steering into the slide
    const meant = handbrake > 0 || (into > 0 && (drift > 0 || Math.abs(slide) > DRIFT_START));
    const over = Math.abs(slide) < DRIFT_END;
    drift = clamp(drift + (over ? -6 : meant ? 8 : -DRIFT_FADE) * dt, 0, 1);
    const holding = drift * (1 - handbrake) * throttle
      * smooth((Math.abs(slide) - DRIFT_END) / 0.1) * clamp(DRIFT_COAST + into, 0, 1);
    const counter = clamp(COUNTER_STEER * slide, -COUNTER_LIMIT, COUNTER_LIMIT)
      * (1 - 0.8 * handbrake) * (1 - holding);
    const delta = clamp(-steer * lock + counter * smooth((speed - 3) / 5), -LOCK, LOCK);

    // Along the car. Once it has all but stopped the brake becomes reverse, and
    // stays so until released. Rolling backwards for any other reason, it brakes.
    reversing = brake > 0 && throttle === 0 && u < 0.3 && (reversing || speed < 0.5);
    let demand = throttle * Math.min(PEAK_DRIVE, POWER / Math.max(Math.abs(u), 1));
    if (reversing) demand = u > -REVERSE_SPEED ? -brake * REVERSE_DRIVE : 0;
    const braking = reversing ? 0 : brake;
    const drive = (axle, share) => clamp(demand * share, -axle.limit, axle.limit);
    const slow = (axle, amount) => -Math.sign(u) * Math.min(axle.limit * amount, Math.abs(u) / dt / 2);
    const fxFront = clamp(drive(front, 1 - REAR_DRIVE) + slow(front, braking), -front.limit, front.limit);
    const fxRear = clamp(
      drive(rear, REAR_DRIVE) * (1 - handbrake) + slow(rear, Math.max(braking, HANDBRAKE_DRAG * handbrake)),
      -rear.limit, rear.limit);

    // Across the car. Power and braking use up part of the sideways grip.
    const sideways = (axle, fx, slip) => {
      const used = axle.limit > 0 ? fx / axle.limit : 0;
      return -axle.limit * Math.tanh(TYRE_STIFFNESS * slip) * Math.sqrt(1 - GRIP_SHARING * used * used);
    };
    const forward = Math.max(Math.abs(u), 0.5);
    const slipFront = Math.atan2(w + AXLE.front * r, forward) - delta * (u < 0 ? -1 : 1);
    const slipRear = Math.atan2(w - AXLE.rear * r, forward);
    const fyFront = sideways(front, fxFront, slipFront);
    const fyRear = sideways(rear, fxRear, slipRear) * lerp(1, HANDBRAKE_GRIP, handbrake);

    const beyond = Math.sign(slide) * Math.max(0, Math.abs(slide) - SLIDE_EASY);
    const pullIn = lerp(SLIDE_PULL * beyond, DRIFT_PULL * (slide - Math.sign(slide) * DRIFT_ANGLE), holding);
    const swing = r * slide > 0 ? lerp(SWING_DAMPING, DRIFT_SWING, holding) * r : 0;
    const assist = (1 - handbrake) * (pullIn - swing);

    const piled = -Math.sign(slide) * (front.pile + rear.pile)
      * smooth((Math.abs(slide) - PILE_FROM) / (PILE_FULL - PILE_FROM));

    const dynamic = {
      along: fxFront * Math.cos(delta) - fyFront * Math.sin(delta) + fxRear,
      side: fyFront * Math.cos(delta) + fxFront * Math.sin(delta) + fyRear + piled,
      yaw: ((fyFront * Math.cos(delta) + fxFront * Math.sin(delta)) * AXLE.front - fyRear * AXLE.rear) / YAW_INERTIA
        - YAW_DAMPING * (1 - 0.7 * handbrake) * r + (grounded ? assist : 0),
    };
    // At a crawl slip angles mean nothing: roll where the wheels point instead.
    const blend = grounded ? smooth((speed - 1) / 2) : 1;
    const total = front.limit + rear.limit;
    const rolling = {
      along: fxFront + fxRear,
      side: clamp((AXLE.rear * r - w) * 12, -total, total),
      yaw: (u * Math.tan(delta) / (AXLE.front + AXLE.rear) - r) * 12,
    };
    const ax = lerp(rolling.along, dynamic.along, blend);
    const ay = lerp(rolling.side, dynamic.side, blend);

    // Downhill, from the heights under the wheels.
    const [fl, fr, rl, rr] = ground;
    const rise = clamp((fl + fr - rl - rr) / 2 / (AXLE.front + AXLE.rear), -1, 1);
    const tilt = clamp((fl + rl - fr - rr) / 4 / TRACK_HALF, -1, 1);
    const pull = -SLOPE_PULL * Math.min(GRAVITY, front.N + rear.N) / (1 + rise * rise + tilt * tilt);

    const parked = grounded && speed < 0.3 && throttle === 0 && brake === 0
      && Math.abs(pull) * Math.hypot(rise, tilt) < total;
    if (parked) {
      state.vx = state.vz = state.yawRate = 0;
    } else {
      const along = ax + pull * rise, side = ay + pull * tilt;
      state.vx += (along * sin + side * cos) * dt;
      state.vz += (along * cos - side * sin) * dt;
      const now = Math.hypot(state.vx, state.vz);
      if (now > 0) {
        const powder = Math.min(1, front.powder + rear.powder);
        const drag = (grounded ? ROLLING : 0) + AIR_DRAG * now * now + powder * (POWDER_DRAG[0] + POWDER_DRAG[1] * now);
        const keep = Math.max(0, 1 - drag * dt / now);
        state.vx *= keep;
        state.vz *= keep;
      }
      state.yawRate = clamp(r + lerp(rolling.yaw, dynamic.yaw, blend) * dt, -YAW_LIMIT, YAW_LIMIT);
    }

    state.x += state.vx * dt;
    state.z += state.vz * dt;
    state.heading = wrap(state.heading + state.yawRate * dt);
    hitLedge();
    hitColliders();
    suspend(parked ? 0 : ax, parked ? 0 : ay, dt);
    placeWheels();

    updateReadings(dt, { delta, demand, throttle, handbrake, axles, slipFront, slipRear });
  }

  // Ground that rises like a wall, such as the side of the gully, acts as one.
  function hitLedge() {
    const speed = Math.hypot(state.vx, state.vz);
    if (speed < 0.1) return;
    const x = state.x + state.vx / speed * LEDGE_REACH, z = state.z + state.vz / speed * LEDGE_REACH;
    if (terrain.height(x, z) - state.y < LEDGE) return;
    const e = 0.3;
    const gx = terrain.height(x + e, z) - terrain.height(x - e, z);
    const gz = terrain.height(x, z + e) - terrain.height(x, z - e);
    const g = Math.hypot(gx, gz);
    if (g > 0) bounce(-gx / g, -gz / g);
    else state.vx = state.vz = 0;
  }

  // Removes the velocity into a surface with this normal. Returns its size.
  function bounce(nx, nz) {
    const inward = -(state.vx * nx + state.vz * nz);
    if (inward <= 0) return 0;
    const keep = inward > HIT_MIN ? HIT_KEEP : 1;
    state.vx = (state.vx + inward * nx) * keep;
    state.vz = (state.vz + inward * nz) * keep;
    return inward;
  }

  function hitColliders() {
    // A push out of one obstacle can lead into another, so go round a few times.
    for (let pass = 0; pass < 6; pass++) {
      let touching = false;
      for (const { along, radius } of BODY) {
        const sin = Math.sin(state.heading), cos = Math.cos(state.heading);
        for (const { nx, nz, depth } of colliders.query(state.x + along * sin, state.z + along * cos, radius)) {
          touching = true;
          state.x += nx * (depth + 1e-4);
          state.z += nz * (depth + 1e-4);
          const inward = bounce(nx, nz);
          // A knock on the nose or tail also turns the car. The turn is a left one
          // when a nose hit pushes left.
          if (inward > HIT_MIN) {
            const arm = along * (nx * cos - nz * sin);
            state.yawRate = clamp(state.yawRate * HIT_KEEP + 0.25 * inward * arm / YAW_INERTIA, -2, 2);
          }
        }
      }
      if (!touching) break;
    }
  }

  function suspend(ax, ay, dt) {
    const sin = Math.sin(state.heading), cos = Math.cos(state.heading);
    let lift = 0, pitching = 0, rolling = 0;
    WHEELS.forEach(({ along, side }, i) => {
      const h = terrain.height(state.x + along * sin + side * cos, state.z + along * cos - side * sin);
      const climb = clamp((h - ground[i]) / dt, -5, 5);
      ground[i] = h;
      const squash = h - (state.y + along * Math.sin(state.pitch) + side * Math.sin(state.roll));
      const rate = climb - (vy + along * pitchRate + side * rollRate);
      let force = 0;
      if (squash > -SAG) {
        force = SPRING * (squash + SAG) + DAMPER * rate + BUMP_SPRING * Math.max(0, squash - BUMP);
        force = clamp(force, 0, MAX_LOAD) / 4;
      }
      load[i] = force;
      state.wheels[i].contact = squash > -SAG;
      lift += force;
      pitching += force * along;
      rolling += force * side;
    });

    // Tyre forces act at the ground, below the centre of mass.
    const planted = Math.min(1, lift / GRAVITY);
    vy += (lift - GRAVITY) * dt;
    pitchRate += (pitching + ax * MASS_HEIGHT * planted) / PITCH_INERTIA * dt;
    rollRate += (rolling + ay * MASS_HEIGHT * planted) / ROLL_INERTIA * dt;
    if (lift === 0) {
      pitchRate -= pitchRate * 1.5 * dt;
      rollRate -= rollRate * 1.5 * dt;
    }
    state.y += vy * dt;
    state.pitch += pitchRate * dt;
    state.roll += rollRate * dt;
    if (Math.abs(state.pitch) > MAX_LEAN) { state.pitch = clamp(state.pitch, -MAX_LEAN, MAX_LEAN); pitchRate = 0; }
    if (Math.abs(state.roll) > MAX_LEAN) { state.roll = clamp(state.roll, -MAX_LEAN, MAX_LEAN); rollRate = 0; }

    const floor = terrain.height(state.x, state.z) - BELLY;
    if (state.y < floor) {
      state.y = floor;
      vy = Math.max(vy, 0);
      // Resting on its floor, over a bank say, the car would hang its wheels in
      // the air and never move. Soft snow packs up under them, so let them drive.
      const missing = Math.max(0, GRAVITY - lift) / 4;
      for (let i = 0; i < 4; i++) load[i] += missing;
    }
  }

  // Everything other code only reads: slip, wheels, engine.
  function updateReadings(dt, { delta, demand, throttle, handbrake, axles, slipFront, slipRear }) {
    const sin = Math.sin(state.heading), cos = Math.cos(state.heading);
    const u = state.vx * sin + state.vz * cos, w = state.vx * cos - state.vz * sin;
    state.speed = Math.hypot(u, w);
    state.slip = state.speed > 1 ? Math.atan2(w, Math.abs(u)) : 0;

    let spinning = 0;
    state.wheels.forEach((wheel, i) => {
      const isFront = i < 2, axle = axles[isFront ? 0 : 1];
      wheel.steer = isFront ? delta : 0;
      // Drive the tyres can't put down spins the wheels.
      const share = isFront ? 1 - REAR_DRIVE : REAR_DRIVE;
      const spare = Math.max(0, Math.abs(demand * share) - axle.limit) * Math.sign(demand);
      const locked = isFront ? 0 : handbrake;
      const surface = (u + spare * 1.2) * (1 - locked);
      wheel.spin += surface / WHEEL_RADIUS * dt;
      const across = Math.sin(isFront ? slipFront : slipRear) * state.speed;
      wheel.slip = wheel.contact ? Math.hypot(across, surface - u) : 0;
      spinning = Math.max(spinning, Math.abs(surface));
    });

    if (reversing || u < -1) state.gear = -1;
    else {
      state.gear = Math.max(1, state.gear);
      const forward = Math.max(0, u);
      if (state.gear < GEARS.length && forward > GEARS[state.gear - 1] * 0.95) state.gear++;
      else if (state.gear > 1 && forward < GEARS[state.gear - 2] * 0.75) state.gear--;
    }
    const top = GEARS[Math.max(0, state.gear - 1)];
    const target = clamp(IDLE + (REDLINE - IDLE) * spinning / top + 400 * throttle, IDLE, REDLINE);
    state.rpm += (target - state.rpm) * Math.min(1, 12 * dt);
  }

  reset(0);
  return { state, step, reset, place };
}
