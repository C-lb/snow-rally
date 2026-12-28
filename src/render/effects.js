// Which effects are on, how much each may cost, and the size of picture the machine
// can keep up with. Plain state: main.js passes it on to whatever draws.

// Ratios and scales are each way. aoSamples and shaftSteps are off at 0, and blurSamples
// is for motion blur.
export const PRESETS = {
  low: {
    maxPixelRatio: 1, flakes: 15000, spray: 3000, aoSamples: 0, shadowTaps: 8, reflectionScale: 0.25, shaftSteps: 0, blurSamples: 8,
  },
  medium: {
    maxPixelRatio: 1.25, flakes: 35000, spray: 8000, aoSamples: 8, shadowTaps: 16, reflectionScale: 0.5, shaftSteps: 32, blurSamples: 8,
  },
  high: {
    maxPixelRatio: 2, flakes: 60000, spray: 12000, aoSamples: 16, shadowTaps: 32, reflectionScale: 0.75, shaftSteps: 60, blurSamples: 16,
  },
};

const EFFECTS = [
  ['noise', '1', 'Procedural noise'],
  ['normals', '2', 'Normal maps'],
  ['roughness', '3', 'Roughness maps'],
  ['ao', '4', 'Ambient occlusion'],
  ['sky', '5', 'HDRI sky'],
  ['softShadows', '6', 'Soft shadows'],
  ['reflection', '7', 'Planar reflection'],
  ['scattering', '8', 'Subsurface scattering'],
  ['particles', '9', 'Particles'],
  ['shafts', '0', 'Volumetric lighting'],
  ['motionBlur', '-', 'Motion blur'],
  ['grade', '=', 'Colour grade'],
];

// Returns
//
//   list             [{id, key, label, enabled}], in the order of the keys
//   toggle(id)       by id or by key
//   setPreset(name)  'low', 'medium' or 'high'
//   preset           its name
//   settings         true or false for each id, and the preset's numbers. Those of an
//                    effect that is off are 0.
//   onChange(fn)     calls fn(settings) after every change. Returns a function that stops it.
export function createEffects(preset = 'medium') {
  const list = EFFECTS.map(([id, key, label]) => ({ id, key, label, enabled: true }));
  const shafts = list.find(({ id }) => id === 'shafts');
  const listeners = new Set();
  let current = null;

  const settings = () => {
    const on = Object.fromEntries(list.map(({ id, enabled }) => [id, enabled]));
    const numbers = PRESETS[current];
    return {
      ...numbers, ...on,
      // Low leaves this to the shading in the textures, which the same key turns off.
      aoSamples: on.ao ? numbers.aoSamples : 0,
      shaftSteps: on.shafts ? numbers.shaftSteps || PRESETS.medium.shaftSteps : 0,
      blurSamples: on.motionBlur ? numbers.blurSamples : 0,
    };
  };
  const tell = () => { for (const fn of listeners) fn(settings()); };

  function choose(name) {
    if (!Object.hasOwn(PRESETS, name)) throw new Error(`No preset is called ${name}.`);
    // Shafts go on when leaving a preset without them, but not if the player has turned them off.
    const had = current === null || PRESETS[current].shaftSteps === 0 || shafts.enabled;
    current = name;
    shafts.enabled = PRESETS[name].shaftSteps > 0 && had;
  }
  choose(preset);

  return {
    list,
    get preset() { return current; },
    get settings() { return settings(); },
    toggle(id) {
      const effect = list.find(effect => effect.id === id || effect.key === id);
      if (!effect) throw new Error(`No effect is called ${id}.`);
      effect.enabled = !effect.enabled;
      tell();
    },
    setPreset(name) {
      choose(name);
      tell();
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

const SMALLEST = 0.6, STEP = 0.1;
const SLOW = 18.5, ON_TIME = 17.3; // ms a frame, either side of 60Hz
const WINDOW = 2000; // ms of frames that a decision goes by
const AWAY = 250; // ms: a gap, and not a slow frame
const PATIENCE = 8000; // ms on time before a bigger picture is tried
const TRIAL = 30000; // ms that a bigger picture has to last

// How much of its full size to draw the picture at, 0.6 to 1, each way.
//
// Frame times say when a picture is too big, but not when it could be bigger: a screen
// shows frames at its own beat however soon they are ready. So a bigger one is tried
// now and then, and each time that fails the next try waits twice as long.
//
//   scale                the size now
//   sample(ms, now)      once a frame, with how long it took and the time. Returns scale.
//   reset()              back to full size, when what is drawn has changed
export function createResolutionScaler() {
  let steps = 0; // below full size
  let sum = 0, count = 0;
  let changed, grown, patience, before, helpless;
  const scale = () => 1 - steps * STEP;
  const reset = () => {
    steps = sum = count = 0;
    changed = null;
    patience = PATIENCE;
    grown = -Infinity; // when a bigger picture was last tried
    before = 0; // ms a frame at full size
    helpless = false;
  };
  reset();

  function decide(ms, now) {
    changed ??= now;
    const change = to => {
      if (to < steps) grown = now;
      steps = to;
      changed = now;
    };
    if (ms > SLOW && !helpless) {
      if (now - grown < TRIAL) patience *= 2;
      if (steps === 0) before = ms;
      if (scale() - STEP > SMALLEST - 0.01) change(steps + 1);
      else if (ms > before * 0.9) {
        // It wasn't the size: the screen is slow, or the browser is saving power.
        helpless = true;
        change(0);
      }
    } else if (ms < ON_TIME && steps > 0 && now - changed >= patience) change(steps - 1);
  }

  return {
    get scale() { return scale(); },
    sample(ms, now) {
      if (ms > AWAY) sum = count = 0;
      else {
        sum += ms;
        count++;
      }
      if (sum >= WINDOW) {
        decide(sum / count, now);
        sum = count = 0;
      }
      return scale();
    },
    reset,
  };
}
