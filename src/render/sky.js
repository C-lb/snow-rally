// A winter sky an hour before sunset, baked once into a half-float panorama. It is
// the background, the light from every direction but the sun's, what shiny things
// reflect, and the colour of the haze.

import {
  AgXToneMapping,
  Color,
  DirectionalLight,
  EquirectangularReflectionMapping,
  HalfFloatType,
  LinearFilter,
  NoBlending,
  NodeMaterial,
  PMREMGenerator,
  QuadMesh,
  RenderTarget,
  RepeatWrapping,
  Vector3,
} from 'three/webgpu';
import {
  Fn, equirectDirection, equirectUV, exp, fog, mix, normalWorldGeometry, positionWorld, cameraPosition,
  screenCoordinate, smoothstep, texture, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { sunDirection } from './sunPath.js';
import { ENDLESS, fbm } from './tslNoise.js';

const WIDTH = 2048, HEIGHT = 1024;
const SUNLIGHT = { color: 0xffbe74, intensity: 14 };
const EXPOSURE = 0.95;

// Radiance, in the units the sunlight is in.
const ZENITH = vec3(0.045, 0.14, 0.42), MIDDLE = vec3(0.17, 0.34, 0.68);
const horizon = new Color(0.5, 0.56, 0.76); // away from the sun
const PLAIN = vec3(0.42, 0.5, 0.72); // about the panorama's mean
const HORIZON_AWAY = vec3(horizon.r, horizon.g, horizon.b), HORIZON_SUN = vec3(1.6, 0.98, 0.48);
const GOLD = vec3(1, 0.6, 0.24);
const SNOWFIELD = vec3(0.52, 0.54, 0.62); // the ground, as seen by things above it
const DISC = 160; // at the middle, fading over a few texels so that its edge stays round
const DISC_SIZE = 0.0066; // radians

// Clear air in a direction, clouds left out. Below the horizon it stays the same.
const air = /*@__PURE__*/ Fn(([direction, sun]) => {
  const up = direction.y.max(0).toVar();
  const level = direction.xz.div(direction.xz.length().max(1e-4)).dot(sun.xz.normalize());
  const facing = level.mul(0.5).add(0.5).toVar();
  const low = mix(HORIZON_AWAY, HORIZON_SUN, facing.mul(facing).mul(facing));
  const clear = mix(ZENITH, MIDDLE, exp(up.mul(-3.4)));
  const off = direction.dot(sun).oneMinus().toVar();
  const glow = exp(off.mul(-5)).mul(0.5).add(exp(off.mul(-45)).mul(0.9)).add(exp(off.mul(-600)).mul(2.2));
  return mix(clear, low, exp(up.mul(-9))).add(GOLD.mul(glow));
}, { direction: 'vec3', sun: 'vec3', return: 'vec3' });

// Broken high cloud on a flat sheet overhead. Resolves to colour and cover.
const clouds = Fn(([direction, sun]) => {
  const p = direction.xz.div(direction.y.max(0).add(0.16)).toVar();
  const stretched = vec2(p.x.mul(0.8).add(p.y.mul(0.6)), p.y.mul(0.8).sub(p.x.mul(0.6)).mul(1.9)).toVar();
  const bend = vec2(
    fbm(stretched.mul(1.1), ENDLESS, 911, 3), fbm(stretched.mul(1.1).add(37), ENDLESS, 921, 3)).mul(0.55).toVar();
  const thick = q => fbm(q.add(bend).mul(1.7), ENDLESS, 931, 7);
  const banks = fbm(stretched.mul(0.55), ENDLESS, 941, 2).mul(0.8);
  const here = thick(stretched).add(banks).toVar();
  const cover = smoothstep(-0.02, 0.5, here).toVar();

  // The side towards the sun is lit; thin cloud in front of it glows.
  const s = sun.xz.normalize();
  const step = vec2(s.x.mul(0.8).add(s.y.mul(0.6)), s.y.mul(0.8).sub(s.x.mul(0.6)).mul(1.9)).mul(0.09);
  const lit = here.sub(thick(stretched.add(step)).add(banks)).mul(1.9).add(0.55).clamp().toVar();
  const off = direction.dot(sun).oneMinus().toVar();
  const near = exp(off.mul(-3.5)).toVar();
  const bright = mix(vec3(0.95, 0.78, 0.68), vec3(2.5, 1.62, 0.9), near);
  const shade = mix(vec3(0.33, 0.4, 0.56), vec3(0.72, 0.6, 0.56), near);
  const rim = GOLD.mul(exp(off.mul(-22))).mul(cover.oneMinus()).mul(2.6);
  const colour = mix(shade, bright, lit).add(rim);
  // The haze swallows them low down, and the sun shines through a gap.
  const seen = smoothstep(0.015, 0.2, direction.y).mul(smoothstep(0.0002, 0.006, off));
  return vec4(colour, cover.mul(0.86).mul(seen));
}, { direction: 'vec3', sun: 'vec3', return: 'vec4' });

function panorama(sun, { disc }) {
  const direction = equirectDirection(screenCoordinate.xy.div(vec2(WIDTH, HEIGHT))).toVar();
  const cloud = clouds(direction, sun).toVar();
  const sky = mix(air(direction, sun), cloud.rgb, cloud.a).toVar();
  // The background shows the sun. Reflections get theirs from the light instead, or
  // it would count twice, and see snow below the horizon.
  if (disc) return sky.add(vec3(1, 0.8, 0.52).mul(exp(direction.distance(sun).div(DISC_SIZE).pow(2).negate())).mul(DISC));
  return mix(sky, SNOWFIELD, smoothstep(0.02, -0.06, direction.y));
}

function bake(renderer, node, width = WIDTH, height = HEIGHT) {
  const target = new RenderTarget(width, height, {
    type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter, wrapS: RepeatWrapping,
  });
  target.texture.mapping = EquirectangularReflectionMapping;
  const material = new NodeMaterial();
  material.blending = NoBlending;
  material.depthTest = material.depthWrite = false;
  material.fragmentNode = vec4(node, 1);
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  new QuadMesh(material).render(renderer);
  renderer.setRenderTarget(previous);
  material.dispose();
  return target;
}

// Lights the scene: sky, haze, environment, sun and exposure. `bearing` is the
// sun's, in degrees from +Z towards +X. Returns
//
//   environment   the blurred copies that rough and shiny surfaces are lit by
//   background    the panorama, with the sun in it
//   sunDirection  a unit Vector3 towards the sun
//   sun           the DirectionalLight, without a shadow until applySoftShadow()
//   uniforms      {direction, color}, what createMaterials() takes
//   horizon       Color of the sky low down, away from the sun
//   haze          a node: the haze's colour towards a world direction node
//   glare         a uniform: the background is drawn no brighter than this
//   setPanorama(on)  off swaps the panorama for one plain colour, both as light and as
//                 background. The sun and the haze stay.
//   dispose       frees environment and background, once nothing draws with them
export async function createSky(renderer, scene, { bearing = -50 } = {}) {
  const towards = new Vector3().copy(sunDirection(bearing));
  const direction = uniform(towards);

  const plain = bake(renderer, panorama(direction, { disc: false }));
  const generator = new PMREMGenerator(renderer);
  const lighting = generator.fromEquirectangular(plain.texture);
  const environment = lighting.texture;
  plain.dispose();
  const blank = bake(renderer, PLAIN, 64, 32);
  const evenly = generator.fromEquirectangular(blank.texture);
  generator.dispose();
  const picture = bake(renderer, panorama(direction, { disc: true }));
  const background = picture.texture;
  background.name = 'sky';

  const sun = new DirectionalLight(SUNLIGHT.color, SUNLIGHT.intensity);
  sun.name = 'sun';
  sun.position.copy(towards);
  scene.add(sun, sun.target);

  const haze = way => air(way, direction);
  const view = positionWorld.sub(cameraPosition).toVar();
  const away = view.length().toVar();
  // 9% at 250m, half by 850m.
  const thickness = exp(away.div(1080).pow(1.6).negate()).oneMinus();
  scene.fogNode = fog(haze(view.div(away)), thickness);
  const ambient = scene.environmentNode = texture(environment);
  const glare = uniform(DISC * 2);
  const backdrop = texture(background, equirectUV(normalWorldGeometry));
  scene.backgroundNode = backdrop.rgb.min(glare);
  renderer.toneMapping = AgXToneMapping;
  renderer.toneMappingExposure = EXPOSURE;

  return {
    environment, background, sunDirection: towards, sun,
    uniforms: { direction, color: uniform(sun.color) },
    horizon,
    haze,
    glare,
    setPanorama(on) {
      ambient.value = on ? environment : evenly.texture;
      backdrop.value = on ? background : blank.texture;
    },
    dispose() {
      for (const target of [lighting, picture, evenly, blank]) target.dispose();
    },
  };
}
