// Everything between the scene and the screen. In order:
//
//   pre-pass      depth, normals and motion of all that is solid
//   occlusion     GTAO at half size, which the scene takes off its ambient light only
//   scene         drawn over the pre-pass's depth, so nothing hidden is ever shaded
//   light shafts  added to it
//   TRAA          averages frames, which smooths edges and all the grain above
//   motion blur   along the pre-pass's motion
//   bloom
//   grade         AgX tone mapping, a colour table and a light vignette
//
// Effects that are off are left out of the chain, and rebuild() makes a new one. The
// pre-pass and the scene pass stay for good, since the scene's materials are compiled for them.

import {
  AgXToneMapping, Data3DTexture, DataTexture, HalfFloatType, LinearFilter, Matrix4, MeshBasicNodeMaterial, PassNode,
  RGFormat, RedFormat, RenderPipeline, SRGBColorSpace, UnsignedByteType,
} from 'three/webgpu';
import {
  Fn, Loop, builtinAOContext, context, float, fract, int, interleavedGradientNoise, mrt, normalView, packNormalToRGB,
  perspectiveDepthToViewZ, renderOutput, rtt, sample, screenCoordinate, screenUV, smoothstep, texture, texture3D, uniform,
  unpackRGBToNormal, uv, vec2, vec4, velocity, velocityViewZ, viewZToPerspectiveDepth,
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { lut3D } from 'three/addons/tsl/display/Lut3DNode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { gradeCube } from './grade.js';
import { shafts, spreadShafts } from './shafts.js';
import { applySoftShadow } from './softShadow.js';

const OCCLUSION = { radius: 2.8, thickness: 2.5, scale: 2.1 }; // metres, metres, and a power
const SHUTTER = 1 / 90; // seconds
const LONGEST = 0.035; // of the picture's width, for a blur
// Light above `threshold` glows, and above `most` no more than that, or the sun on the car's
// roof would hide the rest of the car.
const BLOOM = { strength: 0.17, radius: 0.55, threshold: 3, nightly: 1.4, most: 14 };
const VIGNETTE = 0.2; // how much darker the corners are
const CUBE = 32;
const DEPTHWAYS = 4; // metres a frame, towards and away together, that the pre-pass can tell

// ---- Pre-pass ----

// Stands in for a material in the pre-pass: the same shape, moved and cut out in the
// same way, and nothing else.
function outline(material) {
  const twin = new MeshBasicNodeMaterial({ name: `${material.name} outline`, side: material.side, fog: false });
  twin.positionNode = material.positionNode;
  twin.maskNode = material.cutNode ?? material.maskNode;
  twin.lights = false;
  // The ghost is seen through, so it moves pixels without hiding what is behind them.
  twin.depthWrite = !material.transparent;
  return twin;
}

class PrePass extends PassNode {
  static get type() { return 'PrePass'; }

  constructor(scene, camera, steady) {
    super(PassNode.COLOR, scene, camera, { type: UnsignedByteType });
    this.contextNode = context({ invariant: true });
    // The normal, and in alpha how much nearer the surface has come since the last frame.
    const nearer = velocityViewZ.div(DEPTHWAYS).add(0.5).clamp();
    // `steady` is 0 on a cut, when there is no frame before to go by.
    this.setMRT(mrt({ output: vec4(packNormalToRGB(normalView), nearer), velocity: velocity.mul(steady) }));
    Object.assign(this.getTexture('velocity'), { type: HalfFloatType, format: RGFormat });
    this.twins = new Map();

    // The sky is a sphere without a place, so its motion is worked out from the turn of
    // the camera alone.
    this.turned = uniform(new Matrix4());
    this.now = new Matrix4();
    this.before = null;
    const here = vec2(screenUV.x, screenUV.y.oneMinus()).mul(2).sub(1);
    const there = this.turned.mul(vec4(here, 1, 1));
    this.skyMotion = mrt({ velocity: here.sub(there.xy.div(there.w)).mul(steady) });
  }

  twinOf(object, material) {
    const sky = object.name === 'Background.mesh';
    if (material.transparent && !material.moves) return null;
    let twin = this.twins.get(material);
    if (!twin) {
      twin = outline(material);
      if (sky) Object.assign(twin, { vertexNode: material.vertexNode, mrtNode: this.skyMotion, depthTest: false, depthWrite: false });
      this.twins.set(material, twin);
    }
    return twin;
  }

  updateBefore(frame) {
    const { renderer } = frame, { camera, now } = this;
    now.copy(camera.matrixWorldInverse).setPosition(0, 0, 0).premultiply(velocity.projectionMatrix ?? camera.projectionMatrix);
    this.before ??= now.clone();
    this.turned.value.copy(now).invert().premultiply(this.before);
    this.before.copy(now);

    const draw = renderer.getRenderObjectFunction();
    renderer.setRenderObjectFunction((object, scene, view, geometry, material, ...rest) => {
      const twin = this.twinOf(object, material);
      if (twin) renderer.renderObject(object, scene, view, geometry, twin, ...rest);
    });
    try {
      super.updateBefore(frame);
    } finally {
      renderer.setRenderObjectFunction(draw);
    }
  }

  dispose() {
    super.dispose();
    for (const twin of this.twins.values()) twin.dispose();
    this.twins.clear();
  }
}

// ---- Scene ----

// Starts from a copy of the pre-pass's depth. It has to be a copy: puffs of snow read
// the depth behind them while the pass is testing against its own.
class ScenePass extends PassNode {
  static get type() { return 'ScenePass'; }

  constructor(scene, camera, prePass, occlusion) {
    super(PassNode.COLOR, scene, camera, { type: HalfFloatType, autoClearDepth: false });
    this.prePass = prePass;
    this.needs = []; // nodes to be ready before the scene is drawn
    this.width = this.height = 0;
    this.contextNode = builtinAOContext(occlusion, context({ invariant: true }));
  }

  setup(builder) {
    builder.addStack(); // only for the sake of their updates: their code goes nowhere
    for (const node of [this.prePass.getTextureNode('depth'), ...this.needs]) node.build(builder);
    builder.removeStack();
    return super.setup(builder);
  }

  updateBefore(frame) {
    const { renderer } = frame, { renderTarget } = this, { width, height, depthTexture } = this.prePass.renderTarget;
    if (width !== this.width || height !== this.height) {
      Object.assign(this, { width, height });
      this.setSize(width, height);
      // three clears the depth of a target that is new, or new again after a change of
      // size, just before it first draws there. That would wipe the copy, so have it done now.
      const current = renderer.getRenderTarget();
      renderer.setRenderTarget(renderTarget);
      renderer.clearDepth();
      renderer.setRenderTarget(current);
    }
    renderer.copyTextureToTexture(depthTexture, renderTarget.depthTexture);
    super.updateBefore(frame);
  }
}

// ---- Occlusion ----

// GTAO's grain, smoothed over 5 texels each way without crossing from one thing to
// another. Frames being averaged would do much of it, but not on what has just appeared.
const soften = (map, depth) => Fn(() => {
  const at = uv(), texel = vec2(map.size()).reciprocal().mul(1.5).toVar();
  const near = depth.sample(at).r.oneMinus().max(1e-6).toVar(); // in inverse proportion to distance
  const sum = map.sample(at).r.toVar(), total = float(1).toVar();
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) {
    if (!x && !y) continue;
    const spot = at.add(texel.mul(vec2(x, y))).toVar();
    const weight = depth.sample(spot).r.oneMinus().div(near).sub(1).abs().mul(-14).add(1).max(0).toVar();
    sum.addAssign(map.sample(spot).r.mul(weight));
    total.addAssign(weight);
  }
  return vec4(sum.div(total), 0, 0, 1);
})();

// ---- Motion blur ----

// What three's motionBlur() does, except that a pixel only takes from those that move
// far enough to have crossed it. The car hardly moves on the screen, so it stays sharp
// and leaves no smear on the road that rushes by behind it.
const blurAlong = (picture, motion, { samples, exposure, turn }) => Fn(() => {
  const at = uv(), flip = vec2(0.5, -0.5);
  const run = motion.sample(at).xy.mul(flip).mul(exposure).toVar(), length = run.length().toVar();
  run.mulAssign(float(LONGEST).div(length.max(LONGEST)));
  const sum = vec4(picture.sample(at).rgb, 1).toVar();
  const noise = fract(interleavedGradientNoise(screenCoordinate.xy).add(turn)).toVar(), count = float(samples);
  const size = vec2(picture.size()).toVar(), pixel = size.x.reciprocal().toVar();
  Loop({ start: int(0), end: samples, type: 'int', condition: '<' }, ({ i }) => {
    const t = float(i).add(noise).div(count).sub(0.5).toVar();
    // The middle of a texel: between two, the speed is a mix of the car's and the road's,
    // and the car's edge would spill on to the road.
    const spot = at.add(run.mul(t)).mul(size).floor().add(0.5).div(size).toVar();
    const reach = motion.sample(spot).xy.mul(flip).mul(exposure).length().mul(0.5);
    const crosses = smoothstep(0, 1, reach.sub(run.length().mul(t.abs())).div(pixel.mul(2)).add(1));
    sum.addAssign(vec4(picture.sample(spot).rgb, 1).mul(crosses));
  });
  return vec4(sum.rgb.div(sum.a), 1);
})();

// ---- Anti-aliasing ----

// three's TRAA, but it can follow what moves. To see whether a pixel was hidden a frame
// ago it works out how deep the surface was then, and takes all surfaces for still ones.
// The car then never matches, and would be the one thing without smooth edges.
function averageFrames(picture, prePass, camera) {
  const node = traa(picture, prePass.getTextureNode('depth'), prePass.getTextureNode('velocity'), camera);
  const { _reprojection: past } = node, outgrown = past.needsHistoryReset.bind(past), look = past.getHistoryUV.bind(past);
  let nearer = null, forget = false;
  past.getHistoryUV = (at, texel) => {
    nearer = prePass.getTextureNode().load(texel).a.sub(0.5).mul(DEPTHWAYS);
    return look(at, texel);
  };
  past.getPreviousDepth = (at, { x: near, y: far }) =>
    viewZToPerspectiveDepth(perspectiveDepthToViewZ(past.previousDepthNode.sample(at).r, near, far).add(nearer), near, far);
  past.needsHistoryReset = () => {
    const asked = forget;
    forget = false;
    return outgrown() || asked;
  };
  node.depthThreshold = 0.001;
  return Object.assign(node, { forget() { forget = true; } });
}

// ---- The chain ----

// `sky` is the result of createSky(), and its sun has to have its shadow already. Returns
//
//   rebuild(settings)  takes the settings from createEffects(). Call it once before
//                      drawing, and again after any change.
//   render(seconds)    draws a frame; seconds is the time since the last, which is how far things
//                      have moved
//   setNight(share)    0 by day, 1 once the lamps are on
//   cut()              the next frame has nothing to do with the last: the car has been
//                      put elsewhere, or the camera has jumped
//   resize()           after the renderer has a new size
//   depth              the pre-pass's depth, as a texture node
//   dispose()          frees everything
export function createPost(renderer, scene, camera, sky) {
  const { sun, uniforms: { direction: towards, light } } = sky;
  const steady = uniform(1), turn = uniform(0), exposure = uniform(1), samples = uniform(8, 'int');
  const graded = uniform(1); // how much of the grade there is
  let cutting = true, frames = 0, night = 0;

  const blank = Object.assign(new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1), { needsUpdate: true });
  const cube = Object.assign(new Data3DTexture(gradeCube(CUBE), CUBE, CUBE, CUBE), {
    minFilter: LinearFilter, magFilter: LinearFilter, needsUpdate: true,
  });
  // Every material reads this. With occlusion off it is a single white texel, because
  // taking it out would compile every material in the scene again.
  const shade = texture(blank);
  const prePass = new PrePass(scene, camera, steady);
  const scenePass = new ScenePass(scene, camera, prePass, shade.sample(screenUV).r);
  const depth = prePass.getTextureNode('depth'), motion = prePass.getTextureNode('velocity');

  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  let chain = [], parts = null, shape = null; // what the chain is made of, and for which effects

  function build({ aoSamples, shaftSteps, motionBlur, grade }) {
    for (const node of chain) node.dispose();
    chain = [];
    parts = {};
    const add = (name, node) => {
      chain.push(node);
      parts[name] = node;
      return node;
    };

    scenePass.needs = [];
    shade.value = blank;
    if (aoSamples) {
      const normals = sample(at => unpackRGBToNormal(prePass.getTextureNode().sample(at).rgb));
      const node = add('ao', ao(depth, normals, camera));
      node.resolutionScale = 0.5;
      node.useTemporalFiltering = true;
      node.radius.value = OCCLUSION.radius;
      node.thickness.value = OCCLUSION.thickness;
      node.scale.value = OCCLUSION.scale;
      const soft = add('softAo', rtt(soften(node.getTextureNode(), depth), null, null, {
        type: UnsignedByteType, format: RedFormat, depthBuffer: false, resolutionScale: 0.5,
      }));
      scenePass.needs = [soft];
      shade.value = soft.value;
    }

    let picture = scenePass.getTextureNode();
    if (shaftSteps) {
      const node = add('shafts', shafts(depth, camera, sun, turn, towards));
      const { near, far } = camera;
      const away = perspectiveDepthToViewZ(depth.sample(uv()).r, uniform(near).onFrameUpdate(() => camera.near), uniform(far)).negate();
      picture = add('lit', rtt(vec4(picture.rgb.add(light.mul(spreadShafts(node, away))), 1), null, null, { depthBuffer: false }));
    }

    picture = add('traa', averageFrames(picture, prePass, camera)).getTextureNode();

    if (motionBlur) picture = add('blur', rtt(blurAlong(picture, motion, { samples, exposure, turn }), null, null, { depthBuffer: false }));
    const glow = add('bloom', bloom(vec4(picture.rgb.min(BLOOM.most), 1), BLOOM.strength, BLOOM.radius, BLOOM.threshold));
    glow.smoothWidth.value = 2;
    setNight(night);

    let shown = renderOutput(vec4(picture.rgb.add(glow.getTextureNode().rgb), 1), AgXToneMapping, SRGBColorSpace);
    if (grade) {
      shown = lut3D(shown.clamp(), texture3D(cube), CUBE, graded);
      const off = uv().sub(0.5).length();
      shown = shown.rgb.mul(smoothstep(0.38, 0.75, off).mul(VIGNETTE).oneMinus());
    }
    // A step of 8-bit colour, broken up, or the sky would show bands.
    const grain = interleavedGradientNoise(screenCoordinate.xy).sub(0.5).div(255);
    pipeline.outputNode = vec4(shown.rgb.add(grain), 1);
    pipeline.needsUpdate = true;
  }

  function rebuild(settings) {
    const { aoSamples, shaftSteps, blurSamples, motionBlur, grade } = settings;
    const wanted = [aoSamples > 0, shaftSteps > 0, motionBlur, grade].join();
    if (wanted !== shape) {
      build(settings);
      shape = wanted;
      cutting = true;
    }
    if (parts.ao) parts.ao.samples.value = aoSamples;
    if (parts.shafts) parts.shafts.raymarchSteps.value = shaftSteps;
    samples.value = blurSamples;
  }

  function render(seconds) {
    steady.value = cutting ? 0 : 1;
    if (cutting) parts.traa.forget();
    turn.value = (frames++ * 0.618034) % 1;
    applySoftShadow(sun, { turn: turn.value });
    exposure.value = Math.min(1, SHUTTER / Math.max(seconds, 1e-3));
    pipeline.render();
    cutting = false;
  }

  // Lamps in the dark glow from less light than the sun by day, and the grade, which was
  // made for daylight, would take what detail the shadows have left.
  function setNight(share) {
    night = share;
    graded.value = 1 - 0.2 * share;
    parts.bloom.threshold.value = BLOOM.threshold + (BLOOM.nightly - BLOOM.threshold) * share;
  }

  const cut = () => { cutting = true; };
  return {
    rebuild, render, setNight, cut, depth,
    resize: cut,
    get parts() { return { prePass, scenePass, ...parts }; }, // for tests
    dispose() {
      for (const node of [...chain, prePass, scenePass, pipeline, blank, cube]) node.dispose();
    },
  };
}
