// Soft shadows that sharpen towards whatever casts them (PCSS).
//
// Each pixel looks around itself in the shadow map for things in the way, and the
// further off they are, the wider it then blurs. Taps are turned by a different
// angle at every pixel, which trades banding for fine grain.

import { DoubleSide } from 'three/webgpu';
import {
  Fn, If, Loop, bool, cos, float, int, interleavedGradientNoise, ivec2, max, mix, normalWorldGeometry, screenCoordinate, sin,
  smoothstep, sqrt, texture, textureLoad, uniform, vec2,
} from 'three/tsl';
import { BOX, RANGE, snapToTexels } from './shadowBox.js';

// How fast a shadow's edge widens: metres of blur radius per metre of distance.
// The real sun gives 0.0047. This is a sun behind thin haze.
const SPREAD = 0.011;
const WIDEST = 1.3; // blur radius in metres
const NARROWEST = vec2(0.05, 0.012); // the same across and up the light, about a texel
const TEXEL = 0.08; // metres, a little over the wide side of one
const BIAS = 0.05; // metres along the light; nothing closer than this casts a shadow
const QUICK_TAPS = 4, QUICK_BLUR = vec2(0.12, 0.06); // for leaves and tracks, in metres across and up the light
const BESIDE = [0.35, 1]; // metres to either side to look for a wall
const SLOPE = 8; // metres along the light for each metre up it, on ground that a light 9 degrees up falls on
const SEARCH_TAPS = { 8: 8, 16: 8, 32: 16 };

const PER_METRE = vec2(1 / (2 * BOX.half), 1 / (BOX.above + BOX.below));

// Objects on this layer alone are drawn into the shadow map and nowhere else.
export const SHADOW_LAYER = 1;

const rigs = new WeakMap(); // light -> its settings, as uniforms

// Fades shadows out before the edge of the map: 0 inside, 1 at the border.
export const shadowEdge = at => {
  const off = at.sub(0.5).abs();
  return smoothstep(0.4, 0.495, max(off.x, off.y));
};

// Turns a direction by the golden angle, which spreads taps evenly over a disk.
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const turned = v => vec2(v.dot(vec2(Math.cos(GOLDEN), -Math.sin(GOLDEN))), v.dot(vec2(Math.sin(GOLDEN), Math.cos(GOLDEN))));

const softFilter = ({ towards, slope, taps, search, soft, turn }) => Fn(({ depthTexture, shadowCoord }, { material }) => {
  const at = shadowCoord.xy.toVar(), depth = shadowCoord.z.toVar();
  const lit = float(1).toVar(), edge = shadowEdge(at).toVar();

  // What faces away from the sun is in shade whatever the map says. The bias looks it
  // up from in front of its own surface, which can be out in the light. Leaves are
  // thin enough for light to come through, so they go by the map alone.
  const leaves = material.side === DoubleSide;
  const quick = leaves || material.quickShade === true;
  const facing = leaves ? float(1) : normalWorldGeometry.dot(towards).toVar();
  const quickLight = () => {
    const angle = interleavedGradientNoise(screenCoordinate.xy).add(turn).mul(Math.PI * 2);
    const spoke = vec2(cos(angle), sin(angle)).toVar();
    let sum = float(0);
    for (let k = 0; k < QUICK_TAPS; k++) {
      const off = vec2(...[[1, 0], [0, 1], [-1, 0], [0, -1]][k]);
      const out = vec2(spoke.x.mul(off.x).sub(spoke.y.mul(off.y)), spoke.y.mul(off.x).add(spoke.x.mul(off.y)));
      sum = sum.add(texture(depthTexture, at.add(out.mul(QUICK_BLUR).mul(Math.sqrt((k + 0.5) / QUICK_TAPS)).mul(PER_METRE))).compare(depth));
    }
    return sum.div(QUICK_TAPS);
  };

  If(edge.greaterThanEqual(1), () => {
    // Past the map, which is much of the view.
  }).ElseIf(facing.lessThan(0), () => {
    lit.assign(0);
  }).ElseIf(soft.equal(0), () => {
    lit.assign(texture(depthTexture, at).compare(depth));
  }).ElseIf(bool(quick), () => {
    // Boughs are too busy to show how soft a shadow is, and there are a lot of them.
    // Tyre tracks lie on ground that has already paid for the full one.
    lit.assign(quickLight());
  }).Else(() => {
    if (quick) return;
    const angle = interleavedGradientNoise(screenCoordinate.xy).add(turn).mul(Math.PI * 2).toVar();
    const spoke = vec2(cos(angle), sin(angle)).toVar();
    const found = float(0).toVar(), nearness = float(0).toVar();

    // The taps crowd towards the middle: only things straight ahead can be close.
    Loop({ start: int(0), end: search, type: 'int', condition: '<', name: 'b' }, ({ b }) => {
      const out = float(b).div(float(search)).toVar();
      const reach = out.mul(out).mul(WIDEST).toVar();
      const texel = ivec2(at.add(spoke.mul(reach).mul(PER_METRE)).clamp(0, 0.9999).mul(BOX.size));
      const gap = depth.sub(textureLoad(depthTexture, texel).x).mul(RANGE).toVar();
      // Something this far to the side only covers part of the sun from a distance. The
      // first texel or so is let off, or edges would come out in steps of the map.
      If(gap.greaterThan(reach.sub(TEXEL).max(0).div(SPREAD).add(reach.mul(slope))), () => {
        found.addAssign(1);
        nearness.addAssign(gap.max(0.1).reciprocal());
      });
      spoke.assign(turned(spoke));
    });

    // Every tap blocked is no proof of full shade: they crowd the middle, and the
    // wider look below may still find light.
    If(found.greaterThan(0), () => {
      // The harmonic mean, which near things dominate. With a plain one, a hill behind
      // a snowbank would blur the bank's own shadow until light showed through.
      const away = found.div(nearness).toVar();
      // The map only knows what is nearest the sun. In the shade of a wall, wherever a
      // tree far beyond is in line with it, only the tree is seen, and its wide blur
      // would let light in round it. A wall is there on both sides of the tree, so look.
      If(away.greaterThan(4), () => {
        const aside = vec2(mix(BESIDE[0], BESIDE[1], angle.div(Math.PI * 2).fract()).mul(PER_METRE.x), 0).toVar();
        const gapAt = p => depth.sub(textureLoad(depthTexture, ivec2(p.clamp(0, 0.9999).mul(BOX.size))).x).mul(RANGE);
        const left = gapAt(at.sub(aside)).toVar(), right = gapAt(at.add(aside)).toVar();
        If(left.min(right).greaterThan(BIAS * 3), () => { away.assign(away.min(left.max(right))); });
      });
      const radius = max(NARROWEST, away.mul(SPREAD).min(WIDEST)).toVar();
      const sum = float(0).toVar();
      Loop({ start: int(0), end: taps, type: 'int', condition: '<', name: 'k' }, ({ k }) => {
        const off = spoke.mul(sqrt(float(k).add(0.5).div(float(taps)))).mul(radius).toVar();
        // Low light runs nearly along the ground, so the ground under a tap further up
        // is much nearer the sun. The allowance keeps it from shading itself, but never
        // hides the thing that was found, or shadows would start short of its foot.
        const allow = off.abs().dot(vec2(3, slope)).min(away.mul(0.5)).div(RANGE);
        sum.addAssign(texture(depthTexture, at.add(off.mul(PER_METRE))).compare(depth.sub(allow)));
        spoke.assign(turned(spoke));
      });
      lit.assign(sum.div(float(taps)));
    });
  });

  // Bumps on a slope that is just turning away still catch light, so it goes gently.
  // Past the map, a material can say for itself how much light it is in.
  return mix(lit.mul(smoothstep(0, 0.08, facing)), material.distantShadeNode ?? 1, edge);
});

// Gives a directional light its shadow. Call it again at any time to change `taps`
// (8, 16 or 32) or `soft`; off means crisp shadows, not none. `turn` turns the grain,
// 1 being all the way round: vary it by frame if frames are averaged. None of them
// rebuilds a shader. Returns the settings now in force.
export function applySoftShadow(sun, { taps, soft, turn } = {}) {
  if (taps !== undefined && !SEARCH_TAPS[taps]) throw new Error(`Shadow taps must be 8, 16 or 32, not ${taps}.`);
  let rig = rigs.get(sun);
  if (!rig) {
    rig = {
      towards: uniform(sun.position.clone().sub(sun.target.position).normalize()), slope: uniform(SLOPE),
      taps: uniform(16, 'int'), search: uniform(SEARCH_TAPS[16], 'int'), soft: uniform(1, 'int'),
      turn: uniform(0),
    };
    rigs.set(sun, rig);
    const { shadow } = sun;
    shadow.mapSize.set(BOX.size, BOX.size);
    Object.assign(shadow.camera, {
      left: -BOX.half, right: BOX.half, top: BOX.above, bottom: -BOX.below, near: 0, far: RANGE,
    });
    shadow.camera.layers.enable(SHADOW_LAYER);
    shadow.camera.updateProjectionMatrix();
    shadow.bias = -BIAS / RANGE;
    shadow.normalBias = 0.04;
    shadow.filterNode = softFilter(rig);
    sun.castShadow = true;
    followShadow(sun, sun.target.position);
  }
  if (taps !== undefined) {
    rig.taps.value = taps;
    rig.search.value = SEARCH_TAPS[taps];
  }
  if (soft !== undefined) rig.soft.value = soft ? 1 : 0;
  if (turn !== undefined) rig.turn.value = turn;
  return { taps: rig.taps.value, search: rig.search.value, soft: rig.soft.value === 1, turn: rig.turn.value };
}

// Turns the light to come from somewhere else, `direction` being a unit vector towards it.
// The next followShadow() moves the map.
export function turnShadow(sun, direction) {
  const { towards, slope } = rigs.get(sun);
  towards.value.copy(direction);
  slope.value = SLOPE * STEEPNESS / (direction.y / Math.hypot(direction.x, direction.z));
}
const STEEPNESS = Math.tan(9 * Math.PI / 180); // what SLOPE is for

// Centres the shadow map on a point on the ground, in whole texels. Call it once a
// frame, before rendering, with the middle of what the player sees.
export function followShadow(sun, target) {
  const direction = rigs.get(sun).towards.value;
  const { x, y, z } = snapToTexels(target, direction);
  sun.target.position.set(x, y, z);
  sun.position.copy(direction).multiplyScalar(BOX.sunward).add(sun.target.position);
  sun.updateMatrixWorld();
  sun.target.updateMatrixWorld();
}
