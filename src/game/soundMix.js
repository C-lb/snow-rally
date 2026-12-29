// What the car should sound like, worked out from its state. audio.js plays it.

const clamp01 = v => Math.max(0, Math.min(1, v));
const lerp = (a, b, t) => a + (b - a) * t;

const REDLINE = 7400; // as in car.js
const SHIFT = 0.12; // seconds off the power at a gear change

// How loud the low, middle and high parts of the tyre noise are on each surface, and how
// much its bumps are heard in the engine.
const SURFACES = {
  snow: { low: 0.6, mid: 0.8, high: 0.16, rough: 0.6 },
  powder: { low: 1.4, mid: 0.4, high: 0.03, rough: 1 },
  ice: { low: 0.1, mid: 0.3, high: 0.5, rough: 0.2 },
  timber: { low: 1, mid: 0.5, high: 0.08, rough: 0.8 },
};
const PLANK = 0.2; // metres of bridge deck to a board
const FASTEST = 35; // m/s at which rolling noise is loudest
const SLIDING = 6; // m/s of slip that is well into a slide

// mix(state, {throttle, surface, dt}) returns every level from 0 to 1, and pitches in Hz:
//
//   engine  {pitch, gain, cutoff, load, rough}   pitch is how often a cylinder fires
//   tyres   {low, mid, high, planks, plankPitch}
//   wind    {gain, pitch}
export function createMixer() {
  let gear = null, shifting = 0;

  function mix(state, { throttle, surface, dt }) {
    if (gear !== null && state.gear !== gear && state.gear > 0 && gear > 0) shifting = SHIFT;
    gear = state.gear;
    const load = shifting > 0 ? 0 : throttle;
    shifting -= dt;

    const revs = clamp01(state.rpm / REDLINE);
    const rolling = 0.3 * clamp01(state.speed / FASTEST);
    let slip = 0, contact = 0;
    for (const wheel of state.wheels) if (wheel.contact) {
      slip += wheel.slip / 4;
      contact += 1 / 4;
    }
    const tyres = rolling * contact + 0.7 * (1 - Math.exp(-slip / SLIDING));
    const { low, mid, high, rough } = SURFACES[surface];
    const onDeck = surface === 'timber' ? contact * clamp01(state.speed / 15) : 0;

    return {
      engine: {
        pitch: state.rpm / 30,
        gain: lerp(0.45, 1, load) * lerp(0.9, 1, revs),
        cutoff: 420 + 750 * revs + 1500 * load * (0.3 + revs),
        load,
        rough: rough * contact * clamp01(state.speed / 25),
      },
      tyres: { low: low * tyres, mid: mid * tyres, high: high * tyres, planks: onDeck, plankPitch: state.speed / PLANK },
      wind: { gain: clamp01(state.speed / 40) ** 2, pitch: 350 + 14 * state.speed },
    };
  }

  return { mix };
}

const HARDEST = 20; // m/s² that tyres, brakes and hills can add up to
const JOLT = 0.6; // m/s of sudden change on top of that which is only a scrape
const AIRBORNE = 0.1; // seconds with every wheel off the ground before landing is heard

// Hears the car hit things and land:
//
//   knocks.listen(state, dt)   once a frame; how hard a knock was, 0 to 1, mostly 0
//   knocks.reset()             after the car has been moved rather than driven
export function createKnocks() {
  let vx = null, vz = null, air = 0;

  function listen(state, dt) {
    const jolt = vx === null ? 0 : Math.hypot(state.vx - vx, state.vz - vz) - HARDEST * dt - JOLT;
    vx = state.vx;
    vz = state.vz;
    let landing = 0;
    if (state.wheels.every(wheel => !wheel.contact)) air += dt;
    else {
      if (air > AIRBORNE) landing = clamp01(0.15 + (air - AIRBORNE) * 1.2);
      air = 0;
    }
    return Math.max(landing, jolt > 0 ? clamp01(0.2 + jolt / 9) : 0);
  }

  function reset() {
    vx = vz = null;
    air = 0;
  }

  return { listen, reset };
}
