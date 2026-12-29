// The sky and all the light that comes from it, from an hour before sunset to a moonlit
// night.
//
// The colours of the air, the clouds, the sun, the moon and the stars are worked out for
// each pixel from a palette, which update() sets for the hour. The shapes of the clouds
// take far longer and never change, so they are drawn once into a texture.
//
// The light from every direction but the sun's is a blurred copy of the whole sky. Making
// one takes too long to do in a run. So there is one for each key of the palette, made
// while loading, and `environment` is a mix of the two for the hour.

import {
  AgXToneMapping, BackSide, BoxGeometry, Color, CubeCamera, DirectionalLight, EquirectangularReflectionMapping, HalfFloatType,
  LinearFilter, Mesh, NoBlending, NodeMaterial, PMREMGenerator, QuadMesh, RenderTarget, RepeatWrapping, Vector3,
} from 'three/webgpu';
import {
  Fn, If, cameraPosition, cubeTexture, equirectDirection, equirectUV, exp, float, floor, fog, fract, ivec2, mix, normalWorldGeometry,
  positionWorld, positionWorldDirection, renderGroup, screenCoordinate, smoothstep, texture, uint, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { daylightAt } from '../game/daylight.js';
import { KEYS, between, paletteAt } from './skyPalette.js';
import { moonDirection, sunDirection } from './sunPath.js';
import { ENDLESS, fbm, hashCell, hashPair } from './tslNoise.js';

const WIDTH = 2048, HEIGHT = 1024; // of the clouds
const BLURRED_FROM = 1024; // width of the picture that the blurred copies are made from
const EXPOSURE = 0.95;
const DISC_SIZE = 0.0066; // radians, fading so that the edge stays round
const GLARE = 320; // brighter than anything in the sky

// Square on, in the sunlight's units. It is far brighter beside the day than in life, and
// bluer, as films have it.
const MOONLIGHT = [0.5, 0.8, 1.32];
const MOON = { size: 0.02, face: vec3(2.7, 2.85, 2.9), glow: vec3(0.021, 0.034, 0.057), clouds: vec3(0.08, 0.115, 0.17) };
// Shadows lengthen as the sun sinks, until the light comes from this low. Any lower and the
// woods would shade the whole road before the light has turned red.
const LOWEST = 6.5 * Math.PI / 180;
const STARS = 62; // cells from overhead to the horizon
const horizon = new Color(...KEYS[0].colours.away);

// What a palette and the hour are kept in for the shaders. A whole frame draws with the
// same ones, so three sends them once and not for every object.
const shared = value => uniform(value).setGroup(renderGroup);
function createPaint() {
  const colours = Object.fromEntries(Object.keys(KEYS[0].colours).map(name => [name, shared(new Vector3())]));
  return { ...colours, sunAt: shared(new Vector3()), moonAt: shared(new Vector3()), moon: shared(0), stars: shared(0) };
}

// Clear air in a direction, clouds left out. Below the horizon it stays the same.
function air(direction, paint) {
  const { sunAt, moonAt } = paint;
  const up = direction.y.max(0).toVar();
  const level = direction.xz.div(direction.xz.length().max(1e-4)).dot(sunAt.xz.normalize());
  const facing = level.mul(0.5).add(0.5).toVar();
  const low = mix(paint.away, paint.towards, facing.mul(facing).mul(facing));
  const clear = mix(paint.zenith, paint.middle, exp(up.mul(-3.4)));
  const off = direction.dot(sunAt).oneMinus().toVar();
  const glow = exp(off.mul(-5)).mul(0.5).add(exp(off.mul(-45)).mul(0.9)).add(exp(off.mul(-600)).mul(2.2));
  const byMoon = direction.dot(moonAt).oneMinus().toVar();
  const halo = exp(byMoon.mul(-6)).mul(0.55).add(exp(byMoon.mul(-70)).mul(1.1)).add(exp(byMoon.mul(-900)).mul(2.4));
  return mix(clear, low, exp(up.mul(-9))).add(paint.glow.mul(glow)).add(MOON.glow.mul(halo).mul(paint.moon));
}

// The shapes of broken high cloud on a flat sheet overhead: its cover, how much of the
// side that is seen faces the sun, the same for the moon, and the milky way.
const cloudShapes = Fn(([direction, sun, moon]) => {
  const sheet = way => vec2(way.x.mul(0.8).add(way.y.mul(0.6)), way.y.mul(0.8).sub(way.x.mul(0.6)).mul(1.9));
  const stretched = sheet(direction.xz.div(direction.y.max(0).add(0.16))).toVar();
  const bend = vec2(
    fbm(stretched.mul(1.1), ENDLESS, 911, 3), fbm(stretched.mul(1.1).add(37), ENDLESS, 921, 3)).mul(0.55).toVar();
  const thick = q => fbm(q.add(bend).mul(1.7), ENDLESS, 931, 7);
  const banks = fbm(stretched.mul(0.55), ENDLESS, 941, 2).mul(0.8).toVar();
  const here = thick(stretched).add(banks).toVar();
  const lit = light => here.sub(thick(stretched.add(sheet(light.xz.normalize()).mul(0.09))).add(banks)).mul(1.9).add(0.55).clamp();

  // A band of stars too faint to tell apart, on the darker side of the sky.
  const pole = vec3(sun.x.sign().mul(-0.72), 0.6, 0.35).normalize();
  const across = direction.dot(pole).toVar();
  const dust = fbm(direction.xz.mul(5).add(direction.y.mul(4)).add(60), ENDLESS, 951, 5).toVar();
  const band = exp(across.div(0.17).pow(2).negate()).mul(dust.add(0.62).clamp());
  const rift = smoothstep(0.075, 0, across.add(dust.mul(0.09)).abs()).mul(0.65).oneMinus();
  return vec4(smoothstep(-0.02, 0.5, here), lit(sun), lit(moon), band.mul(rift));
});

// The sky in a direction with its clouds, from their shapes.
function clouded(direction, shapes, paint) {
  const cover = shapes.x, off = direction.dot(paint.sunAt).oneMinus().toVar(), near = exp(off.mul(-3.5)).toVar();
  // The side towards the sun is lit; thin cloud in front of it glows.
  const bright = mix(paint.bright, paint.nearBright, near), shade = mix(paint.shade, paint.nearShade, near);
  const rim = paint.glow.mul(exp(off.mul(-22))).mul(cover.oneMinus()).mul(2.6);
  const byMoon = direction.dot(paint.moonAt).oneMinus().toVar();
  const moonlit = MOON.clouds.mul(exp(byMoon.mul(-9)).mul(2).add(0.22)).mul(shapes.z.mul(0.85).add(cover.oneMinus().mul(0.5))).mul(paint.moon);
  // The haze swallows them low down, and the sun and the moon shine through a gap.
  const solid = cover.mul(0.86).mul(smoothstep(0.015, 0.2, direction.y)).mul(smoothstep(0.0002, 0.006, off))
    .mul(mix(1, smoothstep(0.0002, 0.012, byMoon), paint.moon)).toVar();
  return { colour: mix(air(direction, paint), mix(shade, bright, shapes.y).add(rim).add(moonlit), solid), solid };
}

// Stars, each a soft dot somewhere in its own cell of a sheet that the sky is laid out on
// without changing its shape. A dot is never less than a pixel, or stars would flicker.
const starlight = Fn(([direction]) => {
  const p = direction.xz.div(direction.y.max(0).add(1)).mul(STARS).toVar(), cell = ivec2(floor(p)).toVar();
  const pixel = p.fwidth().length().mul(0.5).toVar();
  const spot = hashPair(hashCell(cell, uint(71))).mul(0.6).add(0.2), kind = hashPair(hashCell(cell, uint(72))).toVar();
  const away = fract(p).sub(spot).length();
  // Few are bright, and most are barely there.
  const bright = kind.x.pow(14).mul(2.6).add(0.016).mul(kind.x.greaterThan(0.6).select(1, 0));
  const size = pixel.max(kind.x.pow(9).mul(0.028).add(0.03)).toVar();
  const tint = mix(vec3(1, 0.82, 0.66), vec3(0.72, 0.85, 1), smoothstep(0.1, 0.6, kind.y));
  return tint.mul(bright).mul(exp(away.div(size).pow(2).negate())).mul(float(0.04).div(size).pow(2).min(1));
}, { direction: 'vec3', return: 'vec3' });

// The moon's face, a day or two past full, with its seas.
const moonFace = Fn(([direction, moonAt]) => {
  const side = moonAt.cross(vec3(0, 1, 0)).normalize().toVar(), top = side.cross(moonAt);
  const at = vec2(direction.dot(side), direction.dot(top)).div(MOON.size).toVar(), r = at.length().toVar();
  const edge = r.fwidth().max(0.02);
  const seas = smoothstep(-0.1, 0.3, fbm(at.mul(1.35).add(vec2(5.3, 2.8)), ENDLESS, 961, 3)).mul(0.42).oneMinus();
  const terminator = smoothstep(0.12, -0.3, at.x.mul(0.94).add(at.y.mul(0.34)).sub(at.y.mul(at.y).mul(-0.42).add(0.86)));
  return vec4(MOON.face.mul(seas).mul(terminator.mul(0.94).add(0.06)), smoothstep(edge, edge.negate(), r.sub(1)));
}, { direction: 'vec3', moonAt: 'vec3', return: 'vec4' });

// Draws `node` over a texture that wraps round the sky, once for each call.
function painter(node, width, height) {
  const target = new RenderTarget(width, height, {
    type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter, wrapS: RepeatWrapping,
  });
  target.texture.mapping = EquirectangularReflectionMapping;
  const material = new NodeMaterial(), quad = new QuadMesh(material);
  material.blending = NoBlending;
  material.depthTest = material.depthWrite = false;
  material.fragmentNode = node;
  return {
    target,
    draw(renderer) {
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      quad.render(renderer);
      renderer.setRenderTarget(previous);
    },
    done: () => material.dispose(),
  };
}

// Mixes two blurred copies into a third, or fills it with one colour. A sharpness at a
// time: together they come to 36 small pictures.
function createMixer(renderer, keys, live) {
  const first = cubeTexture(keys[0].texture), second = cubeTexture(keys[1].texture);
  const share = uniform(0), level = uniform(0), flat = uniform(0), plain = uniform(new Vector3());
  const read = map => map.sample(positionWorldDirection).level(level).rgb;
  const material = new NodeMaterial();
  Object.assign(material, { side: BackSide, blending: NoBlending, depthTest: false, depthWrite: false });
  material.fragmentNode = vec4(mix(mix(read(first), read(second), share), plain, flat), 1);
  const box = new Mesh(new BoxGeometry(5, 5, 5), material), camera = new CubeCamera(1, 10, live);
  const levels = live.texture.mipmaps.length, stale = new Set();
  let next = 0;

  const draw = lod => {
    level.value = lod;
    camera.activeMipmapLevel = lod;
    camera.update(renderer, box);
    stale.delete(lod);
  };
  return {
    // Say what to mix. `flatly` is a colour to use instead, or null.
    set({ from, to, share: much }, flatly) {
      first.value = keys[from].texture;
      second.value = keys[to].texture;
      share.value = much;
      flat.value = flatly ? 1 : 0;
      if (flatly) plain.value.set(...flatly);
      for (let lod = 0; lod < levels; lod++) stale.add(lod);
    },
    // Draws one sharpness that is out of date, or all of them.
    step(all) {
      if (all) for (const lod of [...stale]) draw(lod);
      if (!stale.size) return;
      while (!stale.has(next)) next = (next + 1) % levels;
      draw(next);
      next = (next + 1) % levels;
    },
    dispose() {
      box.geometry.dispose();
      material.dispose();
    },
  };
}

const JUMP = 0.01; // radians of the sun's height in one frame: the hour was set, and didn't pass

// Lights the scene: sky, haze, environment, sun and exposure. `bearing` is the
// sun's, in degrees from +Z towards +X. Returns
//
//   environment   the blurred sky that rough and shiny surfaces are lit by
//   sunDirection  a unit Vector3 towards the sun by day
//   moonDirection the same for the moon
//   sun           the DirectionalLight, without a shadow until applySoftShadow(). Once the
//                 sun is down it is the moon.
//   uniforms      {direction, light, skylight, moonlit}: towards the light, its colour times its
//                 strength, what reaches snow in the air from all round, and 1 once the
//                 light is the moon
//   horizon       Color of the sky low down, away from the sun, by day
//   haze          a node: the haze's colour towards a world direction node
//   glare         a uniform: the background is drawn no brighter than this
//   update(daylight)  sets the hour, from daylightAt(). Call it once a frame.
//   setPanorama(on)   off swaps the sky for one plain colour, both as light and as
//                     background. The sun and the haze stay.
//   dispose       frees what it holds, once nothing draws with it
export async function createSky(renderer, scene, { bearing = -50 } = {}) {
  const byDay = new Vector3().copy(sunDirection(bearing)), byNight = new Vector3().copy(moonDirection(bearing));
  const paint = createPaint();
  paint.moonAt.value.copy(byNight);
  const setPaint = (palette, elevation, moon, stars) => {
    for (const name in palette) paint[name].value.set(...palette[name]);
    paint.sunAt.value.copy(sunDirection(bearing, elevation));
    paint.moon.value = moon;
    paint.stars.value = stars;
  };

  const around = (width, height) => equirectDirection(screenCoordinate.xy.div(vec2(width, height))).toVar();
  const shaping = painter(cloudShapes(around(WIDTH, HEIGHT), vec3(...byDay), vec3(...byNight)), WIDTH, HEIGHT);
  shaping.target.texture.name = 'clouds';
  shaping.draw(renderer);
  shaping.done();

  // Reflections get the sun and the moon from the light, or they would count twice, and
  // see snow below the horizon.
  const way = around(BLURRED_FROM, BLURRED_FROM / 2);
  const whole = clouded(way, texture(shaping.target.texture, equirectUV(way)).level(0).toVar(), paint).colour;
  const blurring = painter(vec4(mix(whole, paint.snowfield, smoothstep(0.02, -0.06, way.y)), 1), BLURRED_FROM, BLURRED_FROM / 2);
  const generator = new PMREMGenerator(renderer);
  const blurred = () => {
    blurring.draw(renderer);
    return generator.fromEquirectangular(blurring.target.texture);
  };
  const keys = KEYS.map(({ elevation, colours }) => {
    const height = elevation * Math.PI / 180;
    setPaint(colours, height, elevation < -10 ? 1 : elevation < -6 ? 0.2 : 0, 0);
    return blurred();
  });
  const live = blurred();
  generator.dispose();
  blurring.done();
  blurring.target.dispose();
  const environment = live.texture;
  const mixer = createMixer(renderer, keys, live);

  const sun = new DirectionalLight();
  sun.name = 'sun';
  sun.position.copy(byDay);
  scene.add(sun, sun.target);

  const haze = way => air(way, paint);
  const view = positionWorld.sub(cameraPosition).toVar();
  const away = view.length().toVar();
  // 9% at 250m, half by 850m.
  const thickness = exp(away.div(1080).pow(1.6).negate()).oneMinus();
  scene.fogNode = fog(haze(view.div(away)), thickness);
  scene.environmentNode = texture(environment);
  const glare = uniform(GLARE), panorama = shared(1), plain = shared(new Vector3());
  scene.backgroundNode = Fn(() => {
    const out = vec3(plain).toVar();
    If(panorama.greaterThan(0), () => {
      const direction = normalWorldGeometry.normalize().toVar();
      const shapes = texture(shaping.target.texture, equirectUV(direction)).toVar();
      const { colour, solid } = clouded(direction, shapes, paint);
      out.assign(colour);
      const disc = exp(direction.distance(paint.sunAt).div(DISC_SIZE).pow(2).negate());
      out.addAssign(paint.disc.mul(disc).mul(smoothstep(-0.004, 0.004, direction.y)));
      const stars = starlight(direction).add(vec3(0.016, 0.02, 0.031).mul(shapes.w));
      const face = moonFace(direction, paint.moonAt).toVar();
      face.w.mulAssign(paint.moon.mul(direction.dot(paint.moonAt).greaterThan(0.9).select(1, 0)));
      out.addAssign(stars.mul(paint.stars).mul(solid.oneMinus()).mul(smoothstep(0.02, 0.22, direction.y)).mul(face.w.oneMinus()));
      out.assign(mix(out, face.rgb.add(out), face.w));
    });
    return out.min(glare);
  })();
  renderer.toneMapping = AgXToneMapping;
  renderer.toneMappingExposure = EXPOSURE;

  const direction = shared(byDay.clone()), light = shared(new Vector3()), skylight = shared(new Vector3()), moonlit = shared(0);
  let shown = null, on = true;

  function update({ sun: sunshine, moon, stars, elevation }) {
    const now = [sunshine, moon, stars, elevation, on].join();
    if (now !== shown?.now) {
      const palette = paletteAt(elevation);
      setPaint(palette, elevation, moon, stars);
      // It turns from the sun to the moon while it gives no light.
      const night = sunshine === 0;
      const power = night ? MOONLIGHT.map(c => c * moon) : palette.sunlight.map(c => c * sunshine);
      sun.intensity = Math.max(...power);
      if (sun.intensity > 0) sun.color.setRGB(...power.map(c => c / sun.intensity));
      light.value.set(...power);
      skylight.value.set(...palette.skylight);
      direction.value.copy(night ? byNight : sunDirection(bearing, Math.max(elevation, LOWEST)));
      moonlit.value = night ? 1 : 0;
      panorama.value = on ? 1 : 0;
      // About the mean of the sky.
      plain.value.set(...palette.middle.map((c, i) => (c + palette.away[i]) / 2)).multiply(PLAIN_TINT);
      mixer.set(between(elevation), on ? null : plain.value.toArray());
      shown = { now, elevation, on, jumped: !shown || shown.on !== on || Math.abs(shown.elevation - elevation) > JUMP };
    } else shown.jumped = false;
    mixer.step(shown.jumped);
  }
  update(daylightAt(0));

  return {
    environment, sunDirection: byDay, moonDirection: byNight, sun,
    uniforms: { direction, light, skylight, moonlit },
    horizon,
    haze,
    glare,
    update,
    setPanorama(shown) { on = shown; },
    dispose() {
      mixer.dispose();
      for (const target of [shaping.target, live, ...keys]) target.dispose();
    },
  };
}
const PLAIN_TINT = new Vector3(1.25, 1.11, 1); // brings the day's to a clear pale blue
