// Soft shadows that sharpen towards whatever casts them (PCSS).
//
// Each pixel looks around itself in the shadow map for things in the way, and the
// further off they are, the wider it then blurs. Taps are turned by a different
// angle at every pixel, which trades banding for fine grain.

import {
  Fn, If, Loop, cos, float, int, interleavedGradientNoise, ivec2, max, mix, screenCoordinate, sin, smoothstep, sqrt,
  texture, textureLoad, uniform, vec2,
} from 'three/tsl';
import { BOX, RANGE, snapToTexels } from './shadowBox.js';

// How fast a shadow's edge widens: metres of blur radius per metre of distance.
// The real sun gives 0.0047. This is a sun behind thin haze.
const SPREAD = 0.011;
const WIDEST = 1.3; // blur radius in metres
const NARROWEST = vec2(0.05, 0.012); // the same across and up the light, about a texel
const TEXEL = 0.08; // metres, a little over the wide side of one
const BIAS = 0.05; // metres along the light; nothing closer than this casts a shadow
const SEARCH_TAPS = { 8: 8, 16: 12, 32: 16 };

const PER_METRE = vec2(1 / (2 * BOX.half), 1 / (BOX.above + BOX.below));

const rigs = new WeakMap(); // light -> its direction and settings

// Fades shadows out before the edge of the map: 0 inside, 1 at the border.
export const shadowEdge = at => {
  const off = at.sub(0.5).abs();
  return smoothstep(0.4, 0.495, max(off.x, off.y));
};

// Turns a direction by the golden angle, which spreads taps evenly over a disk.
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const turned = v => vec2(v.dot(vec2(Math.cos(GOLDEN), -Math.sin(GOLDEN))), v.dot(vec2(Math.sin(GOLDEN), Math.cos(GOLDEN))));

const softFilter = ({ taps, search, soft }) => Fn(({ depthTexture, shadowCoord }) => {
  const at = shadowCoord.xy.toVar(), depth = shadowCoord.z.toVar();
  const lit = float(1).toVar(), edge = shadowEdge(at).toVar();

  If(edge.greaterThanEqual(1), () => {
    // Past the map, which is much of the view.
  }).ElseIf(soft.equal(0), () => {
    lit.assign(texture(depthTexture, at).compare(depth));
  }).Else(() => {
    const angle = interleavedGradientNoise(screenCoordinate.xy).mul(Math.PI * 2).toVar();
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
      If(gap.greaterThan(reach.sub(TEXEL).max(0).div(SPREAD).add(reach.mul(8))), () => {
        found.addAssign(1);
        nearness.addAssign(gap.max(0.1).reciprocal());
      });
      spoke.assign(turned(spoke));
    });

    // Only edges need the second look: with every tap blocked, none of the sun shows.
    If(found.greaterThanEqual(float(search)), () => {
      lit.assign(0);
    }).ElseIf(found.greaterThan(0), () => {
      // The harmonic mean, which near things dominate. With a plain one, a hill behind
      // a snowbank would blur the bank's own shadow until light showed through.
      const away = found.div(nearness).toVar();
      const radius = max(NARROWEST, away.mul(SPREAD).min(WIDEST)).toVar();
      const sum = float(0).toVar();
      Loop({ start: int(0), end: taps, type: 'int', condition: '<', name: 'k' }, ({ k }) => {
        const off = spoke.mul(sqrt(float(k).add(0.5).div(float(taps)))).mul(radius).toVar();
        // Low light runs nearly along the ground, so the ground under a tap further up
        // is much nearer the sun. The allowance keeps it from shading itself, but never
        // hides the thing that was found, or shadows would start short of its foot.
        const allow = off.abs().dot(vec2(3, 8)).min(away.mul(0.5)).div(RANGE);
        sum.addAssign(texture(depthTexture, at.add(off.mul(PER_METRE))).compare(depth.sub(allow)));
        spoke.assign(turned(spoke));
      });
      lit.assign(sum.div(float(taps)));
    });
  });

  return mix(lit, 1, edge);
});

// Gives a directional light its shadow. Call it again at any time to change `taps`
// (8, 16 or 32) or `soft`; off means crisp shadows, not none. Neither rebuilds a
// shader.
export function applySoftShadow(sun, { taps, soft } = {}) {
  let rig = rigs.get(sun);
  if (!rig) {
    rig = {
      direction: sun.position.clone().sub(sun.target.position).normalize(),
      taps: uniform(16, 'int'), search: uniform(SEARCH_TAPS[16], 'int'), soft: uniform(1, 'int'),
    };
    rigs.set(sun, rig);
    const { shadow } = sun;
    shadow.mapSize.set(BOX.size, BOX.size);
    Object.assign(shadow.camera, {
      left: -BOX.half, right: BOX.half, top: BOX.above, bottom: -BOX.below, near: 0, far: RANGE,
    });
    shadow.camera.updateProjectionMatrix();
    shadow.bias = -BIAS / RANGE;
    shadow.normalBias = 0.04;
    shadow.filterNode = softFilter(rig);
    sun.castShadow = true;
    followShadow(sun, sun.target.position);
  }
  if (taps !== undefined) {
    if (!SEARCH_TAPS[taps]) throw new Error(`Shadow taps must be 8, 16 or 32, not ${taps}.`);
    rig.taps.value = taps;
    rig.search.value = SEARCH_TAPS[taps];
  }
  if (soft !== undefined) rig.soft.value = soft ? 1 : 0;
}

// Centres the shadow map on a point on the ground, in whole texels. Call it once a
// frame, before rendering, with the middle of what the player sees.
export function followShadow(sun, target) {
  const { direction } = rigs.get(sun);
  const { x, y, z } = snapToTexels(target, direction);
  sun.target.position.set(x, y, z);
  sun.position.copy(direction).multiplyScalar(BOX.sunward).add(sun.target.position);
  sun.updateMatrixWorld();
  sun.target.updateMatrixWorld();
}
