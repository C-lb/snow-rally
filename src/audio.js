// All the sound, made on the spot with WebAudio: engine, tyres, wind, knocks and beeps.
//
//   const audio = createAudio();
//   audio.resume()                    on a key press or click: browsers allow no sound before one
//   audio.update(state, {throttle, surface, dt})   once a frame while driving
//   audio.beep(high)                  for the countdown
//   audio.reset()                     after the car has been moved rather than driven
//   audio.setPlaying(bool)            fades everything in, or out and to a stop
//   audio.setMuted(bool)

import { makeRng } from './game/rng.js';
import { createKnocks, createMixer } from './game/soundMix.js';

const LEVELS = { engine: 0.14, breath: 0.1, tyres: 0.3, planks: 0.5, wind: 0.24, knock: 0.5, beep: 0.12 };
const JOLTS = 110; // brings so slow a part of the hiss up to about 1
const GLIDE = 0.03; // seconds a level takes to get most of the way to a new value
const FADE = 0.05;
const FADED = 500; // ms, after which it is silent
const KNOCK_GAP = 0.15; // seconds between knocks, or a scrape along a fence would rattle

// How strong each multiple of half the crank's speed is, as that is how often a four-stroke
// engine repeats itself. The 4th is the cylinders firing. The odd ones make it uneven.
const HARMONICS = {
  1: 0.14, 2: 0.22, 3: 0.16, 4: 0.62, 5: 0.17, 6: 0.34, 7: 0.14, 8: 0.42, 9: 0.12, 10: 0.28, 11: 0.1, 12: 0.32, 14: 0.18, 16: 0.28, 20: 0.18, 24: 0.12,
};

// Builds the sound in any audio context, so that it can be rendered to a file as well as
// heard. Every function takes the time to do it at.
export function createSoundGraph(context) {
  const rng = makeRng('sound');
  const gainOf = (value, to) => {
    const node = new GainNode(context, { gain: value });
    node.connect(to);
    return node;
  };
  const filter = (type, frequency, Q, to) => {
    const node = new BiquadFilterNode(context, { type, frequency, Q });
    node.connect(to);
    return node;
  };

  const limiter = new DynamicsCompressorNode(context, { threshold: -10, knee: 8, ratio: 12, attack: 0.003, release: 0.18 });
  limiter.connect(context.destination);
  const master = gainOf(0, limiter);

  // Hiss that is different in each ear. Two lengths, so that no loop is ever noticed.
  const noise = seconds => {
    const buffer = new AudioBuffer({ numberOfChannels: 2, length: Math.round(seconds * context.sampleRate), sampleRate: context.sampleRate });
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < data.length; i++) data[i] = 2 * rng() - 1;
    }
    const source = new AudioBufferSourceNode(context, { buffer, loop: true });
    source.start();
    return source;
  };
  const hiss = noise(5.3), air = noise(7.1);

  // Engine: two oscillators a touch apart, warmed by a soft clip.
  const engine = gainOf(0, master);
  const effort = gainOf(1, engine);
  const rumble = filter('highpass', 65, 0.6, effort);
  const muffler = filter('lowpass', 300, 0.4, rumble);
  const curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh(1.6 * (i / 512 - 1)));
  const warmth = new WaveShaperNode(context, { curve, oversample: '2x' });
  warmth.connect(muffler);
  const sizes = Array.from({ length: 25 }, (_, n) => HARMONICS[n] ?? 0);
  const phases = sizes.map(() => rng() * 2 * Math.PI);
  const wave = new PeriodicWave(context, {
    real: sizes.map((size, n) => size * Math.cos(phases[n])), imag: sizes.map((size, n) => size * Math.sin(phases[n])),
  });
  const pistons = [[0, 0.7], [9, 0.3]].map(([detune, level]) => {
    const node = new OscillatorNode(context, { type: 'custom', periodicWave: wave, frequency: 7.5, detune });
    node.connect(gainOf(level, warmth));
    node.start();
    return node;
  });
  // Never quite steady, or holding one speed would drone: its pitch, how hard it seems to
  // work and how open it sounds all drift, and more so the rougher the road is.
  const drift = (source, cents, level, open) => {
    for (const [amount, params] of [[cents, pistons.map(p => p.detune)], [level, [effort.gain]], [open, [muffler.detune]]]) {
      const depth = new GainNode(context, { gain: amount });
      source.connect(depth);
      for (const param of params) depth.connect(param);
    }
  };
  for (const [frequency, ...depths] of [[0.37, 9, 0.07, 200], [1.13, 6, 0.06, 120], [0.21, 0, 0.1, 250]]) {
    const node = new OscillatorNode(context, { frequency });
    drift(node, ...depths);
    node.start();
  }
  const jolts = new GainNode(context, { gain: 0 }); // hiss with all but the slowest of it taken away
  air.connect(new BiquadFilterNode(context, { type: 'lowpass', frequency: 7, Q: 0.5 })).connect(jolts);
  drift(jolts, 14, 0.2, 350);
  // The breath of the intake, in puffs as the cylinders fire.
  const breath = gainOf(0, master);
  const puffs = gainOf(0.6, filter('bandpass', 900, 0.8, breath));
  hiss.connect(puffs);
  const firing = new OscillatorNode(context, { frequency: 30 });
  firing.connect(gainOf(0.4, puffs.gain));
  firing.start();

  // Tyres: the same hiss through three filters, and the boards of the bridge.
  const tyres = {
    low: gainOf(0, master), mid: gainOf(0, master), high: gainOf(0, master),
  };
  hiss.connect(filter('lowpass', 260, 0.5, tyres.low));
  hiss.connect(filter('bandpass', 850, 0.6, tyres.mid));
  hiss.connect(filter('bandpass', 2300, 0.8, tyres.high));
  const planks = gainOf(0, master);
  const deck = gainOf(0.5, planks); // opened and shut as each board goes by
  hiss.connect(filter('lowpass', 420, 0.7, deck));
  const boards = new OscillatorNode(context, { frequency: 40 });
  boards.connect(gainOf(0.5, deck.gain));
  boards.start();

  // Wind, rising and falling slowly by itself.
  const wind = gainOf(0, master);
  const gusts = gainOf(0.8, wind);
  const whistle = filter('bandpass', 400, 0.7, gusts);
  air.connect(whistle);
  for (const [frequency, depth] of [[0.13, 0.12], [0.31, 0.08]]) {
    const node = new OscillatorNode(context, { frequency });
    node.connect(gainOf(depth, gusts.gain));
    node.start();
  }

  const glide = (param, value, time, by = GLIDE) => param.setTargetAtTime(value, time, by);

  // Everything from createMixer().
  function set(mix, time) {
    const { pitch, gain, cutoff, load, rough } = mix.engine;
    for (const node of pistons) glide(node.frequency, pitch / 4, time);
    glide(firing.frequency, pitch, time);
    glide(muffler.frequency, cutoff, time);
    glide(engine.gain, gain * LEVELS.engine, time);
    glide(jolts.gain, rough * JOLTS, time, 0.1);
    glide(breath.gain, gain * load * LEVELS.breath, time);
    for (const part of ['low', 'mid', 'high']) glide(tyres[part].gain, mix.tyres[part] * LEVELS.tyres, time, 0.05);
    glide(planks.gain, mix.tyres.planks * LEVELS.planks, time, 0.05);
    glide(boards.frequency, Math.max(20, mix.tyres.plankPitch), time);
    glide(wind.gain, mix.wind.gain * LEVELS.wind, time, 0.15);
    glide(whistle.frequency, mix.wind.pitch, time, 0.15);
  }

  // Plays a source once: it rises at once, dies away and takes itself apart. `through` is
  // the filter it has been connected to, if any.
  function strike(source, { through = source, level, rise, fall, time }) {
    const envelope = gainOf(0, master);
    envelope.gain.setTargetAtTime(level, time, rise / 3);
    envelope.gain.setTargetAtTime(0, time + rise, fall / 5);
    through.connect(envelope);
    source.start(time);
    source.stop(time + rise + fall * 2);
    source.onended = () => envelope.disconnect();
  }

  // A low thud with a crunch on top.
  function knock(strength, time) {
    const level = strength * LEVELS.knock;
    const thud = new OscillatorNode(context, { frequency: 95 });
    thud.frequency.setTargetAtTime(42, time, 0.05);
    strike(thud, { level, rise: 0.008, fall: 0.28, time });
    const crunch = new AudioBufferSourceNode(context, { buffer: hiss.buffer });
    const dull = new BiquadFilterNode(context, { type: 'lowpass', frequency: 500 + 900 * strength });
    crunch.connect(dull);
    strike(crunch, { through: dull, level: level * 0.5, rise: 0.012, fall: 0.18, time });
  }

  function beep(high, time) {
    strike(new OscillatorNode(context, { frequency: high ? 880 : 587 }), {
      level: LEVELS.beep, rise: high ? 0.2 : 0.07, fall: high ? 0.3 : 0.12, time,
    });
  }

  const setVolume = (value, time) => glide(master.gain, value, time, FADE);

  return { set, knock, beep, setVolume };
}

export function createAudio({ muted = false } = {}) {
  const mixer = createMixer(), knocks = createKnocks();
  let context = null, graph = null;
  let playing = false, broken = false;
  let quiet; // timer for the end of a fade
  let sinceKnock = 0;

  const heard = () => graph !== null && playing && !muted;

  // Fades towards how it should be, and stops the work altogether once silent.
  function settle() {
    if (!graph) return;
    clearTimeout(quiet);
    if (heard() && context.state !== 'running') context.resume().catch(() => {});
    graph.setVolume(heard() ? 1 : 0, context.currentTime);
    if (!heard()) quiet = setTimeout(() => context.suspend().catch(() => {}), FADED);
  }

  function resume() {
    // Browsers warn about sound set up before they allow it, which not every key does.
    if (graph || broken || navigator.userActivation?.hasBeenActive === false) return;
    try {
      context = new AudioContext({ latencyHint: 'interactive' });
      graph = createSoundGraph(context);
    } catch (error) {
      console.warn('There will be no sound.', error);
      broken = true;
    }
    settle();
  }

  function update(state, { throttle, surface, dt }) {
    const mix = mixer.mix(state, { throttle, surface, dt });
    const strength = knocks.listen(state, dt);
    sinceKnock += dt;
    if (!heard()) return;
    graph.set(mix, context.currentTime);
    if (strength > 0 && sinceKnock > KNOCK_GAP) {
      sinceKnock = 0;
      graph.knock(strength, context.currentTime);
    }
  }

  return {
    resume, update,
    reset: knocks.reset,
    beep(high) { if (heard()) graph.beep(high, context.currentTime); },
    setPlaying(on) {
      if (on === playing) return;
      playing = on;
      settle();
    },
    setMuted(on) {
      muted = on;
      settle();
    },
    get muted() { return muted; },
  };
}
