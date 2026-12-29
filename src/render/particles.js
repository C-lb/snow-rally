// Falling snow, what the wheels throw up, and vapour from the exhaust.
//
// Particles live on the graphics card: one compute step a frame moves them, and they
// are drawn straight from its buffers. Nothing here feeds back into the driving.
//
// There are three meshes. `flakes` and `grit` are small, and drawn as the streak each
// leaves on the screen in a short exposure. `puffs` are big soft sprites, so they are
// few. Puffs and grit share the spray pool: every fourth place is a puff.
//
// Light: each particle looks itself up once in the shadow map of the sun, or the moon, as
// it was drawn for the frame before, and follows it over a few frames. The car's lamps
// light it too, from where it is.

import {
  BufferAttribute, BufferGeometry, DataTexture, FloatType, Group, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, NearestFilter,
  NoBlending, NodeMaterial, QuadMesh, RedFormat, RenderTarget, UnsignedByteType, Vector2, Vector3, Vector4,
} from 'three/webgpu';
import {
  Fn, If, Loop, cameraFar, cameraNear, cameraProjectionMatrix, cameraViewMatrix, cos, exp, float, floor, fract, instanceIndex,
  instancedArray, int, ivec2, max, mix, perspectiveDepthToViewZ, positionGeometry, screenCoordinate, screenSize, screenUV, sin, smoothstep, texture,
  textureLoad, uint, uniform, uniformArray, varying, vec2, vec3, vec4, viewportDepthTexture,
} from 'three/tsl';
import { curlNoise } from 'three/addons/tsl/math/curlNoise.js';
import { BRIDGE } from '../game/scenery.js';
import { PRESETS } from './effects.js';
import { createHeightWindow } from './heightWindow.js';
import { BOX as SHADOW_BOX } from './shadowBox.js';
import { GRIT_LIFE, PUFF_LIFE, createDealer, emission, exhaustRate, sprayRates, treadSlide } from './spray.js';
import { fbm, hashCell, hashPair } from './tslNoise.js';

const MOST = PRESETS.high;

const BOX = 60; // metres along each side of the box of falling snow
const AHEAD = 13, RAISED = 11; // where its middle is, from the camera: most of what is behind or below is wasted
const EDGE = 6; // metres over which flakes fade in at its sides
const WIND = vec3(0.8, 0, 0.6); // the way the trees lean
const EXPOSURE = 1 / 80; // seconds that a streak lasts
const JUMP = 6; // metres in one frame: moved, not driven

const PUFF_SHARE = 4; // one place in so many
const FLOOR = { size: 96, cell: 0.5 }; // the window of ground heights

// Puffs with the sun behind them are the brightest things in view after the sun. Past
// KNEE they level off towards BRIGHTEST, so that what blooms is a glow and not a hole.
const KNEE = 2.5, BRIGHTEST = 5;
const level = colour => {
  const c = colour.toVar(), peak = max(c.r, c.g, c.b).max(1e-4).toVar();
  const over = peak.sub(KNEE).max(0).div(BRIGHTEST - KNEE);
  return c.mul(exp(over.negate()).oneMinus().mul(BRIGHTEST - KNEE).add(peak.min(KNEE)).div(peak));
};

// How strongly ice in the air throws light on towards the viewer: `c` is the cosine
// between the way one looks and the sun. Several times brighter looking into it.
const phase = c => {
  const g = 0.72;
  const forward = float(1 - g * g).div(float(1 + g * g).sub(c.mul(2 * g)).max(0.02).pow(1.5));
  return forward.min(9).mul(1.15).add(0.5);
};

const quad = () => {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
};

// Four puffs of powder in one picture: r is how thick each is, g the light and dark of
// its billows.
function bakePuffs(renderer) {
  const SIZE = 256;
  const target = new RenderTarget(SIZE, SIZE, {
    type: UnsignedByteType, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter,
  });
  const at = screenCoordinate.xy.div(SIZE / 2).toVar(), cell = floor(at).toVar();
  const p = fract(at).mul(2).sub(1).toVar(), q = p.mul(1.7).add(cell.mul(19.3)).add(40).toVar();
  const period = ivec2(4096);
  const bend = vec2(fbm(q, period, 71, 3), fbm(q.add(7.7), period, 83, 3)).toVar();
  const billow = fbm(q.mul(1.5).add(bend.mul(0.9)), period, 97, 5).toVar();
  const out = p.add(bend.mul(0.3)).length().mul(0.88).add(billow.mul(0.4));
  const thick = smoothstep(0.86, 0.05, out).mul(smoothstep(1, 0.76, p.length()));
  const material = new NodeMaterial();
  material.blending = NoBlending;
  material.depthTest = material.depthWrite = false;
  material.fragmentNode = vec4(thick, billow.mul(0.5).add(0.5), 0, 1);
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  new QuadMesh(material).render(renderer);
  renderer.setRenderTarget(previous);
  material.dispose();
  return target;
}

// `sky` is the result of createSky(), `lamps` of createHeadlights(), `heightAt(x, z)` the
// ground as drawn, `surfaceAt` terrain.surface, and `bridge` the covered bridge from
// planStructures(). Returns
//
//   group                          add it to the scene
//   update(dt, camera, carState)   once a frame, with the car as drawn, once the camera
//                                  is in place and before rendering. dt is 0 while the
//                                  game is paused, and everything hangs still.
//   setCounts(flakes, spray)       at any time, up to the high preset
//   show(on)                       off costs nothing: nothing moves and nothing is drawn
//   clear()                        takes the spray away, after a restart
//   setDepth(node)                 the texture that puffs read the depth of the scene behind
//                                  them from, such as a pass's depth. It may be any size.
//   dispose()
export function createParticles(renderer, { flakes, spray, sky, lamps, heightAt, surfaceAt, bridge }) {
  const { sun } = sky;
  const { light, skylight, direction: towardsSun } = sky.uniforms, sunlight = light.div(4 * Math.PI);
  // What the car's lamps make of snow in the air: the headlights, less the further round
  // it one looks from, and the red behind.
  const lamplit = p => lamps.white(p).mul(0.17).add(lamps.red(p).mul(0.16)).add(lamps.warm(p).mul(0.08));
  const group = new Group();
  group.name = 'particles';

  const eye = uniform(new Vector3()), body = uniform(new Vector3()); // the camera, and the middle of its windows
  const before = uniform(new Matrix4()), share = uniform(1); // the view a frame ago, and how much of that frame the exposure takes
  const time = uniform(0), step = uniform(0), lastStep = uniform(0), turn = uniform(0, 'uint');
  const shadowMatrix = uniform(sun.shadow.matrix), shadowBias = uniform(0);

  const random = (i, salt) => hashPair(hashCell(ivec2(int(i), int(turn)), uint(salt)));
  const own = (i, salt) => hashPair(hashCell(ivec2(int(i), int(0)), uint(salt)));

  // 1 in the sun, 0 in shadow, from the one texel of the map that p falls on. The map
  // appears with the first frame, so the shaders are not built before that.
  const inSun = p => {
    const at = shadowMatrix.mul(vec4(p, 1)).xyz.toVar();
    const texel = ivec2(vec2(at.x, at.y.oneMinus()).clamp(0, 0.9999).mul(SHADOW_BOX.size));
    const off = at.xy.sub(0.5).abs();
    const lit = at.z.add(shadowBias).lessThanEqual(textureLoad(sun.shadow.map.depthTexture, texel).x).select(1, 0);
    return max(off.x, off.y).greaterThan(0.495).select(1, lit);
  };

  // Under the bridge's roof, 1 or 0.
  const roofed = p => {
    const along = vec2(Math.sin(bridge.heading), Math.cos(bridge.heading));
    const off = p.xz.sub(vec2(bridge.x, bridge.z)).toVar(), up = p.y.sub(bridge.y);
    const u = off.dot(along).abs(), v = off.dot(vec2(along.y, along.x.negate())).abs().toVar();
    const span = BRIDGE.wall + BRIDGE.thick;
    return u.lessThan(bridge.half + 0.6).and(v.lessThan(span + 0.75)).and(up.greaterThan(-0.5))
      .and(up.lessThan(v.mul(-0.68).add(BRIDGE.eaves + span * 0.68 + 0.5))).select(1, 0);
  };

  // ---- Falling snow ----

  const corner = uniform(new Vector3());
  const flake = instancedArray(MOST.flakes, 'vec4'); // where it is, and how far in the sun
  const scatterFlakes = Fn(() => {
    const a = own(instanceIndex, 1), b = own(instanceIndex, 2);
    flake.element(instanceIndex).assign(vec4(vec3(a, b.x).mul(BOX), 1));
  })().compute(MOST.flakes);

  const moveFlakes = Fn(() => {
    const here = flake.element(instanceIndex), p = here.xyz.toVar();
    const heavy = own(instanceIndex, 3).x;
    const air = curlNoise(p.mul(0.055).add(vec3(0, time.mul(0.05), 0))).mul(0.32);
    p.addAssign(WIND.mul(0.9).add(air).sub(vec3(0, heavy.mul(0.7).add(0.75), 0)).mul(step));
    const off = p.sub(corner).toVar(), laps = floor(off.div(BOX)).toVar();
    p.assign(corner.add(off.sub(laps.mul(BOX))));
    const fresh = laps.dot(laps).greaterThan(0);
    here.assign(vec4(p, mix(here.w, inSun(p), fresh.select(1, exp(step.mul(-14)).oneMinus()))));
  });

  // ---- Spray ----

  const place = instancedArray(MOST.spray, 'vec4'); // where it is, and its age
  const motion = instancedArray(MOST.spray, 'vec4'); // velocity, and how long it lives: 0 for none
  const look = instancedArray(MOST.spray, 'vec4'); // size, light, thickness, and kind

  const POWDER = 0, VAPOUR = 1, CLUMP = 2, CHIP = 3;
  const SOURCES = 5; // four wheels and the tailpipe
  const vectors = () => uniformArray(Array.from({ length: SOURCES }, () => new Vector4()), 'vec4');
  const from = vectors(); // where a source was a frame ago, and puffs dealt before its own
  const to = vectors(); // where it is, and grit dealt before its own
  const thrown = vectors(); // how the tread slides in m/s, and how icy its grit is
  const carried = vectors(); // the velocity of the car, and how dense its puffs are
  const dealt = uniform(new Vector4()); // the first place and the number of new puffs, then of new grit
  const slots = uniform(new Vector2(1, 1)); // places for puffs, and for grit
  const alive = uniform(0, 'uint'); // places past this one hold nothing worth keeping

  const floorMap = new DataTexture(new Float32Array(FLOOR.size ** 2), FLOOR.size, FLOOR.size, RedFormat, FloatType);
  Object.assign(floorMap, { minFilter: NearestFilter, magFilter: NearestFilter, needsUpdate: true });
  const underfoot = createHeightWindow(FLOOR.size, FLOOR.cell, heightAt);
  floorMap.image.data = underfoot.data;
  const middle = uniform(new Vector2());
  // The ground under p, or far below where it isn't known.
  const floorAt = p => {
    const at = p.xz.div(FLOOR.cell).toVar(), cell = floor(at).toVar(), f = at.sub(cell).toVar();
    const read = (x, z) => {
      const spot = cell.add(vec2(x, z));
      return textureLoad(floorMap, ivec2(spot.sub(floor(spot.div(FLOOR.size)).mul(FLOOR.size)))).x;
    };
    const off = p.xz.sub(middle).abs();
    return max(off.x, off.y).lessThan((FLOOR.size / 2 - 2) * FLOOR.cell)
      .select(mix(mix(read(0, 0), read(1, 0), f.x), mix(read(0, 1), read(1, 1), f.x), f.y), -1e4);
  };

  const moveSpray = Fn(() => {
    const i = instanceIndex;
    const here = place.element(i), going = motion.element(i), looks = look.element(i);
    const p = here.xyz.toVar(), age = here.w.toVar(), v = going.xyz.toVar(), life = going.w.toVar();
    const isPuff = i.mod(uint(PUFF_SHARE)).equal(uint(0)).toVar();
    const slot = float(isPuff.select(i.div(uint(PUFF_SHARE)), i.sub(i.div(uint(PUFF_SHARE))).sub(uint(1)))).toVar();
    const room = isPuff.select(slots.x, slots.y).toVar();
    const first = isPuff.select(dealt.x, dealt.z), many = isPuff.select(dealt.y, dealt.w).toVar();
    const nth = slot.sub(first).toVar();
    nth.addAssign(nth.lessThan(0).select(room, 0));

    If(i.greaterThanEqual(alive), () => { life.assign(0); });
    If(nth.lessThan(many), () => {
      // Which source it belongs to, and how far along that source's list.
      const source = int(0).toVar(), start = float(0).toVar(), end = many.toVar();
      Loop({ start: int(1), end: int(SOURCES), type: 'int', condition: '<', name: 's' }, ({ s }) => {
        const begins = isPuff.select(from.element(s).w, to.element(s).w).toVar();
        If(begins.lessThanEqual(nth), () => { source.assign(s); start.assign(begins); })
          .Else(() => { end.assign(end.min(begins)); });
      });
      const a = random(i, 11).toVar(), b = random(i, 12).toVar(), c = random(i, 13).toVar(), d = random(i, 14).toVar();
      const within = nth.sub(start).add(a.x).div(end.sub(start).max(1)).toVar(); // 0 a frame ago, 1 now
      const slide = thrown.element(source).toVar(), car = carried.element(source).toVar();
      const angle = a.y.mul(Math.PI * 2);
      const round = vec3(cos(angle), 0, sin(angle)).mul(b.x.sqrt()).toVar();
      const hard = slide.xz.length().toVar();
      p.assign(mix(from.element(source).xyz, to.element(source).xyz, within));
      looks.w.assign(0);
      If(source.equal(int(SOURCES - 1)), () => {
        looks.w.assign(VAPOUR);
        life.assign(b.y.mul(0.9).add(0.8));
        looks.x.assign(c.x.mul(0.05).add(0.07));
        looks.z.assign(0.3);
        v.assign(car.xyz.add(slide.xyz).add(round.mul(0.35)).add(vec3(0, c.y.mul(0.3), 0)));
      }).ElseIf(isPuff, () => {
        // Powder rolls up off the tyre in a sheet, some of it higher. What the slide
        // throws out to the side goes furthest and highest, and keeps up with the car for
        // longest: it stands clear of the car as a plume.
        const high = b.y.mul(b.y).toVar();
        const course = car.xyz.div(car.xyz.length().max(1)).toVar();
        const onward = course.mul(slide.xyz.dot(course)).toVar(), aside = slide.xyz.sub(onward).toVar();
        const wide = smoothstep(1.5, 6, aside.length()).toVar();
        life.assign(c.x.mul(0.55).add(0.45).mul(PUFF_LIFE));
        looks.x.assign(c.y.mul(0.3).add(0.24).mul(car.w.mul(0.35).add(0.8)));
        looks.z.assign(car.w.mul(d.x.mul(0.6).add(0.9)));
        p.addAssign(round.mul(0.14).add(vec3(0, 0.08, 0)));
        v.assign(onward.mul(d.y.mul(0.25).add(0.12)).add(aside.mul(d.y.mul(0.6).add(0.4)))
          .add(car.xyz.mul(wide.mul(d.y).mul(0.55).add(0.06))).add(round.mul(hard.mul(0.11).add(0.55))));
        v.y.addAssign(high.mul(hard.min(8).mul(0.28).add(wide.mul(4.5)).add(1)).add(0.2));
      }).Else(() => {
        const chip = c.x.lessThan(slide.w).toVar();
        looks.w.assign(chip.select(CHIP, CLUMP));
        life.assign(b.y.mul(0.6).add(0.4).mul(GRIT_LIFE));
        looks.x.assign(chip.select(c.y.mul(0.004).add(0.003), c.y.mul(c.y).mul(c.y).mul(0.026).add(0.006)));
        looks.z.assign(1);
        p.addAssign(round.mul(0.1).add(vec3(0, 0.04, 0)));
        v.assign(slide.xyz.mul(d.y.mul(0.65).add(0.25)).add(car.xyz.mul(0.1)).add(round.mul(hard.mul(0.13).add(0.4))));
        v.y.addAssign(d.x.mul(d.x).mul(hard.mul(0.42).add(1.4)).add(0.4));
      });
      // Those that left early in the frame have been going for longer.
      age.assign(within.oneMinus().mul(step));
      p.addAssign(v.mul(age));
      looks.y.assign(inSun(p.add(vec3(0, 0.12, 0))));
    }).ElseIf(age.lessThan(life), () => {
      const ground = floorAt(p).toVar();
      If(isPuff, () => {
        // The air stops it almost at once, and then carries it.
        const air = curlNoise(p.mul(0.35).add(vec3(0, time.mul(0.2), 0))).mul(0.22).add(WIND.mul(0.55));
        const rise = looks.w.equal(VAPOUR).select(0.35, -0.12);
        v.assign(mix(v, air.add(vec3(0, rise, 0)), exp(step.mul(-2.6)).oneMinus()));
        p.addAssign(v.mul(step));
        p.y.assign(max(p.y, ground.add(looks.x.mul(0.4))));
      }).Else(() => {
        v.assign(v.mul(exp(step.mul(-0.7))).sub(vec3(0, step.mul(9.81), 0)));
        p.addAssign(v.mul(step));
        If(p.y.lessThan(ground), () => {
          p.y.assign(ground);
          // A last hop or two. Once it lies still it is only more snow.
          life.assign(v.y.greaterThan(-1).select(life.min(age.add(0.12)), life));
          v.assign(v.mul(vec3(0.45, -0.32, 0.45)));
        });
      });
      // A puff is part in and part out of a shadow's edge, so it looks somewhere else in
      // itself every frame.
      const about = random(i, 15).toVar(), up = random(i, 16).x.sub(0.5);
      const within = vec3(about.x.sub(0.5), up, about.y.sub(0.5)).mul(isPuff.select(looks.x.mul(5), 0));
      looks.y.assign(mix(looks.y, inSun(p.add(within).add(vec3(0, 0.12, 0))), exp(step.mul(-7)).oneMinus()));
      age.addAssign(step);
    });
    here.assign(vec4(p, age));
    going.assign(vec4(v, life));
  });

  // ---- Drawing ----

  // Stretches a quad along the path that a point at p, moving at v, takes across the
  // screen while the shutter is open. `alpha` is how solid it is, and nothing is drawn at 0.
  const HIDDEN = vec4(0, 0, 2, 1);
  const streak = ({ p, v, radius, alpha, least, most }) => {
    const spot = varying(vec3(0)).toVarying('vSpot'), solid = varying(float(0)).toVarying('vSolid');
    const vertex = Fn(() => {
      const now = cameraViewMatrix.mul(vec4(p, 1)).xyz.toVar();
      const was = before.mul(vec4(p.sub(v.mul(lastStep)), 1)).xyz;
      const then = mix(now, was, share).toVar();
      then.z.assign(then.z.min(-0.1));
      const out = HIDDEN.toVar();
      If(now.z.lessThan(-0.2).and(alpha.greaterThan(0.004)), () => {
        const scale = vec2(cameraProjectionMatrix.element(0).x, cameraProjectionMatrix.element(1).y).mul(screenSize).mul(0.5).toVar();
        const a = now.xy.div(now.z.negate()).mul(scale).toVar(), b = then.xy.div(then.z.negate()).mul(scale);
        const run = b.sub(a).toVar(), length = run.length().toVar();
        const way = length.greaterThan(0.01).select(run.div(length.max(0.01)), vec2(1, 0)).toVar();
        const size = radius.div(now.z.negate()).mul(scale.y).toVar(), r = size.clamp(least, most).toVar();
        const q = vec2(positionGeometry.x.mul(length.mul(0.5).add(r)), positionGeometry.y.mul(r)).toVar();
        const shift = run.mul(0.5).add(way.mul(q.x)).add(vec2(way.y.negate(), way.x).mul(q.y));
        const clip = cameraProjectionMatrix.mul(vec4(now, 1)).toVar();
        clip.xy.addAssign(shift.div(screenSize.mul(0.5)).mul(clip.w));
        out.assign(clip);
        spot.assign(vec3(q.div(r), length.mul(0.5).div(r)));
        // Smaller than a pixel, it is drawn as one that lets more through. A streak is
        // thinner than the thing at rest, though not by as much as it should be, or
        // nothing would be left of it.
        const small = size.div(r).min(1);
        solid.assign(alpha.mul(small.mul(small)).mul(length.div(r).mul(0.64).add(1).pow(-0.6)));
      });
      return out;
    })();
    const away = vec2(spot.x.abs().sub(spot.z).max(0), spot.y).length();
    return { vertex, opacity: solid.mul(smoothstep(1, 0, away)) };
  };

  const sprite = (name, { vertex, colour, opacity }) => Object.assign(new NodeMaterial(), {
    name, transparent: true, depthWrite: false, premultipliedAlpha: true, fog: false, lights: false,
    vertexNode: vertex, colorNode: colour, opacityNode: opacity,
  });
  const facing = p => p.sub(eye).normalize().dot(towardsSun);
  const quads = quad();
  const meshOf = (name, material, order) => {
    const mesh = new Mesh(quads, material);
    Object.assign(mesh, { name, frustumCulled: false, renderOrder: order, count: 1 });
    group.add(mesh);
    return mesh;
  };

  const flakeMaterial = () => {
    const here = flake.element(instanceIndex), p = here.xyz, chance = own(instanceIndex, 4).toVar();
    const away = p.distance(eye).toVar();
    const inside = p.sub(corner).toVar(), rim = inside.min(vec3(BOX).sub(inside)).toVar();
    const alpha = smoothstep(0, EDGE, rim.x.min(rim.y).min(rim.z)).mul(smoothstep(1, 4, away)).mul(roofed(p).oneMinus());
    // Flat crystals turning over catch the light and lose it again.
    const tumble = sin(time.mul(chance.x.mul(3).add(1.5)).add(chance.y.mul(40))).mul(0.5).add(0.5).toVar();
    const colour = sunlight.mul(phase(facing(p))).mul(here.w).mul(tumble.mul(tumble).mul(1.8).add(0.5)).add(skylight.mul(1.25)).add(lamplit(p).mul(tumble.mul(1.4).add(0.6)));
    const { vertex, opacity } = streak({
      p, v: vec3(0), alpha: alpha.mul(0.85), least: 0.85, most: 4,
      radius: chance.x.mul(chance.x).mul(0.01).add(0.008).mul(tumble.mul(0.35).add(0.75)),
    });
    return sprite('flakes', { vertex, opacity, colour: varying(colour) });
  };

  const gritMaterial = () => {
    const j = instanceIndex, i = j.add(j.div(uint(PUFF_SHARE - 1))).add(uint(1)).toVar();
    const here = place.element(i).toVar(), going = motion.element(i).toVar(), looks = look.element(i).toVar();
    const p = here.xyz, left = going.w.sub(here.w), chance = own(i, 5).toVar();
    const chip = looks.w.equal(CHIP).toVar();
    // Chips are mirrors: dark most of the time, and now and then they flash.
    const flash = sin(time.mul(chance.x.mul(26).add(14)).add(chance.y.mul(40))).max(0).pow(6).mul(5).add(0.35);
    const colour = sunlight.mul(phase(facing(p))).mul(looks.y).mul(chip.select(flash, 0.62)).add(skylight.mul(chip.select(0.9, 1.15))).add(lamplit(p));
    const { vertex, opacity } = streak({
      p, v: going.xyz, radius: looks.x, least: 0.8, most: 7,
      alpha: smoothstep(0, 0.16, left).mul(smoothstep(1.2, 4, p.distance(eye))).mul(0.95),
    });
    return sprite('grit', { vertex, opacity, colour: varying(colour) });
  };

  let behind = viewportDepthTexture();
  const puffs = bakePuffs(renderer);
  const puffMaterial = () => {
    const i = instanceIndex.mul(uint(PUFF_SHARE)).toVar();
    const here = place.element(i).toVar(), going = motion.element(i).toVar(), looks = look.element(i).toVar();
    const p = here.xyz, chance = own(i, 6).toVar();
    const lived = here.w.div(going.w.max(0.01)).clamp().toVar();
    const vapour = looks.w.equal(VAPOUR).toVar();
    // How far it is off the line from the camera to the car. Near that line it thins, so
    // that the car can be seen through it, and well to the side it swells into a plume.
    // The exhaust always starts on that line and is slight, so it thins less.
    const line = body.sub(eye).toVar(), rel = p.sub(eye).toVar();
    const off = rel.sub(line.mul(rel.dot(line).div(line.dot(line).max(0.01)).clamp())).toVar();
    const clear = smoothstep(1.3, 3.3, off.xz.length()).mul(vapour.select(0, 1)).toVar();
    // It spreads fast and then slowly, thinning as it does.
    const size = looks.x.mul(lived.sqrt().mul(vapour.select(4, 3.2)).add(1)).mul(clear.mul(1.2).add(1)).toVar();
    const sight = mix(vapour.select(0.5, 0.02), 1, smoothstep(1, 2.8, vec3(off.x, off.y.mul(off.y.lessThan(0).select(2.2, 1)), off.z).length().sub(size.mul(looks.z).mul(1.4)))).toVar();
    const view = varying(vec4(0)).toVarying('vPuff'), spot = varying(vec2(0)).toVarying('vPuffUv');
    const vertex = Fn(() => {
      const out = HIDDEN.toVar();
      const now = cameraViewMatrix.mul(vec4(p, 1)).xyz.toVar(), away = now.z.negate().toVar();
      // One that fills the view costs the most and shows the least.
      const near = smoothstep(size.mul(1.3).add(0.8), size.mul(2.6).add(2.6), away);
      const solid = smoothstep(1, 0.35, lived).mul(smoothstep(0, 0.05, lived)).mul(looks.z).mul(clear.mul(2.5).add(1)).mul(sight).mul(near).toVar();
      If(here.w.lessThan(going.w).and(solid.greaterThan(0.004)), () => {
        const angle = chance.x.mul(Math.PI * 2).add(lived.mul(chance.y.sub(0.5)).mul(1.6)).toVar();
        const c = cos(angle), s = sin(angle), q = positionGeometry.xy;
        now.xy.addAssign(vec2(q.x.mul(c).sub(q.y.mul(s)), q.x.mul(s).add(q.y.mul(c))).mul(size));
        out.assign(cameraProjectionMatrix.mul(vec4(now, 1)));
        view.assign(vec4(now.z, size, solid, lived));
        const cell = vec2(fract(chance.x.mul(7)).greaterThan(0.5).select(0.5, 0), fract(chance.y.mul(7)).greaterThan(0.5).select(0.5, 0));
        spot.assign(q.mul(0.24).add(0.25).add(cell));
      });
      return out;
    })();
    const c = facing(p).toVar();
    const bright = varying(sunlight.mul(phase(c)).mul(looks.y)), dim = varying(skylight.mul(vapour.select(0.8, 1.05)).add(lamplit(p)));
    const picture = texture(puffs.texture, spot).toVar();
    // Old puffs come apart where they were thin.
    const gone = view.w.mul(0.3), thick = smoothstep(gone, gone.add(0.75), picture.r).toVar();
    const solid = thick.mul(view.z).min(0.9).toVar();
    const gap = view.x.sub(perspectiveDepthToViewZ(behind.r, cameraNear, cameraFar));
    // Light from behind comes through the thin edges, and less through the middle.
    const colour = level(bright.mul(mix(1.5, 0.6, thick)).add(dim).mul(picture.g.mul(0.7).add(0.65)));
    return sprite('puffs', { vertex, colour, opacity: solid.mul(gap.div(view.y.mul(0.8).add(0.05)).clamp()) });
  };

  // ---- Every frame ----

  let meshes = null, kernels = null, counts = null, stale = true; // stale once the counts have changed
  const build = () => {
    renderer.compute(scatterFlakes);
    kernels = { flakes: moveFlakes().compute(counts.flakes), spray: moveSpray().compute(counts.spray) };
    meshes = {
      flakes: meshOf('flakes', flakeMaterial(), 3), puffs: meshOf('puffs', puffMaterial(), 4), grit: meshOf('grit', gritMaterial(), 5),
    };
    applyCounts();
  };
  const applyCounts = () => {
    stale = true;
    slots.value.set(Math.floor(counts.spray / PUFF_SHARE), counts.spray - Math.floor(counts.spray / PUFF_SHARE));
    if (!meshes) return;
    kernels.flakes.count = meshes.flakes.count = counts.flakes;
    kernels.spray.count = counts.spray;
    meshes.puffs.count = slots.value.x;
    meshes.grit.count = slots.value.y;
  };
  const setCounts = (flakes, spray) => {
    counts = {
      flakes: Math.max(4, Math.min(MOST.flakes, Math.round(flakes))),
      // A whole number of fours, so that puffs and grit fill the pool between them.
      spray: Math.max(PUFF_SHARE * 4, Math.min(MOST.spray, Math.floor(spray / PUFF_SHARE) * PUFF_SHARE)),
    };
    applyCounts();
  };
  setCounts(flakes, spray);

  const puffDealer = createDealer(), gritDealer = createDealer();
  const sources = Array.from({ length: SOURCES }, () => new Vector3()), pipe = new Vector3();
  const spins = [0, 0, 0, 0];
  const eyeNow = new Vector3(), ahead = new Vector3();
  let running = 0, fresh = true;

  // Works out what each wheel and the tailpipe give off over the last dt seconds.
  function emit(dt, state) {
    const { wheels } = state, sin = Math.sin(state.heading), cos = Math.cos(state.heading);
    const now = wheels.map(w => ({ x: w.x, y: w.y - 0.31, z: w.z }));
    now.push({ x: state.x - 0.5 * cos - 2.1 * sin, y: state.y + 0.3 - 2.1 * Math.sin(state.pitch), z: state.z + 0.5 * sin - 2.1 * cos });
    const jumped = fresh || pipe.set(now[4].x, now[4].y, now[4].z).distanceTo(sources[4]) > JUMP;
    running = jumped ? 0 : running + dt;
    now.forEach((at, i) => {
      if (jumped) sources[i].set(at.x, at.y, at.z);
      from.array[i].set(...sources[i].toArray(), 0);
      sources[i].set(at.x, at.y, at.z);
      to.array[i].set(at.x, at.y, at.z, 0);
    });

    const given = wheels.map(({ x, z, slip, contact }) => emission({ slip, contact, speed: state.speed, surface: surfaceAt(x, z) }));
    const vapour = exhaustRate({ rpm: state.rpm, speed: state.speed, running });
    const rates = sprayRates(given, vapour, { puffs: slots.value.x, grit: slots.value.y });
    wheels.forEach((wheel, i) => {
      const slide = treadSlide(state, i, jumped ? 0 : wheel.spin - spins[i], dt);
      spins[i] = wheel.spin;
      thrown.array[i].set(slide.x, 0, slide.z, given[i].icy);
      carried.array[i].set(state.vx, 0, state.vz, rates.density[i]);
    });
    thrown.array[4].set(-sin * 1.5, 0, -cos * 1.5, 0);
    carried.array[4].set(state.vx * 0.55, 0, state.vz * 0.55, 0);

    const puffsNow = puffDealer.deal(rates.puffs, dt, slots.value.x), gritNow = gritDealer.deal(rates.grit, dt, slots.value.y);
    let p = 0, g = 0;
    for (let i = 0; i < SOURCES; i++) {
      from.array[i].w = p;
      to.array[i].w = g;
      p += puffsNow.counts[i];
      g += gritNow.counts[i];
    }
    dealt.value.set(puffsNow.start, p, gritNow.start, g);
  }

  let last = null; // the view matrix of the frame before
  function update(dt, camera, state) {
    if (!group.visible || !sun.shadow.map) return; // the map comes with the first frame
    if (!meshes) build();
    camera.updateMatrixWorld();
    eyeNow.setFromMatrixPosition(camera.matrixWorld);
    const cut = last === null || eyeNow.distanceTo(eye.value) > JUMP;
    const still = dt === 0 && !cut && !stale && eyeNow.equals(eye.value) && alive.value > 0;
    if (still) return;

    if (cut) before.value.copy(camera.matrixWorldInverse);
    else if (dt > 0) before.value.copy(last);
    else before.value.multiply(last.invert()).multiply(camera.matrixWorldInverse); // streaks stay as they are
    if (dt > 0) {
      share.value = Math.min(1, EXPOSURE / dt);
      lastStep.value = dt;
    }
    last ??= new Matrix4();
    last.copy(camera.matrixWorldInverse);
    eye.value.copy(eyeNow);
    body.value.set(state.x, state.y + 1, state.z);
    camera.getWorldDirection(ahead).setY(0).normalize().multiplyScalar(AHEAD).add(eyeNow);
    corner.value.set(ahead.x - BOX / 2, ahead.y + RAISED - BOX / 2, ahead.z - BOX / 2);

    step.value = dt;
    time.value += dt;
    turn.value = (turn.value + 1) % 1e6;
    shadowBias.value = sun.shadow.bias * 1.5;
    if (dt > 0) {
      if (underfoot.follow(state.x, state.z)) floorMap.needsUpdate = true;
      middle.value.set(state.x, state.z);
      emit(dt, state);
      fresh = false;
    } else dealt.value.set(0, 0, 0, 0);
    renderer.compute([kernels.flakes, kernels.spray]);
    alive.value = counts.spray;
    stale = false;
  }

  function clear() {
    alive.value = 0;
    fresh = true;
  }

  return {
    group, update, setCounts,
    get counts() { return { ...counts }; },
    clear,
    show(on) {
      if (on && !group.visible) {
        clear();
        last = null;
      }
      group.visible = on;
    },
    setDepth(node) {
      behind = node.sample(screenUV); // left alone, a texture is read at the sprite's own uv
      if (!meshes) return;
      meshes.puffs.material.dispose();
      meshes.puffs.material = puffMaterial();
    },
    dispose() {
      for (const mesh of Object.values(meshes ?? {})) mesh.material.dispose();
      for (const kernel of [scatterFlakes, ...Object.values(kernels ?? {})]) kernel.dispose();
      for (const buffer of [flake, place, motion, look]) buffer.value.dispose?.();
      quads.dispose();
      floorMap.dispose();
      puffs.dispose();
    },
  };
}
