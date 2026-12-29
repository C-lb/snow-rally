// Light shafts: sunlight on the haze between the pines, with gaps where trees are in its way.
//
// three's GodraysNode does the bookkeeping, and this is a march of its own. That one
// walks to the edge of the shadow map and stops, which shows as a step in the air. Here
// the light fades out well before the edge, and depends on which way one looks: haze
// throws light on towards the viewer, so shafts stand out against the sun and are all
// but gone with it behind.

import { HalfFloatType, NearestFilter, RGFormat } from 'three/webgpu';
import {
  Fn, Loop, context, exp, float, fract, getViewPosition, int, interleavedGradientNoise, lightShadowMatrix,
  max, min, screenCoordinate, smoothstep, texture, uv, vec2, vec4,
} from 'three/tsl';
import GodraysNode from 'three/addons/tsl/display/GodraysNode.js';
import { shadowEdge } from './softShadow.js';

const REACH = 88; // metres; the shadow map goes no further to the sides
const HALF = 34; // metres over which the light falls to a third
const DENSITY = 0.00026;
const CONTRAST = 3;
const FORWARD = 0.42; // how strongly haze throws light onwards

// `depth` is a depth texture's node, `turn` a uniform that varies the grain by frame, and
// `towards` one with the direction to the light, which the sun and the moon share.
class ShaftsNode extends GodraysNode {
  static get type() { return 'ShaftsNode'; }

  constructor(depth, camera, sun, turn, towards) {
    super(depth, camera, sun);
    this.towards = towards;
    this.turn = turn;
    const { texture: target } = this._godraysRenderTarget;
    Object.assign(target, { type: HalfFloatType, format: RGFormat, minFilter: NearestFilter, magFilter: NearestFilter });
  }

  // Leaves how much light there is in x, and how far off the surface behind it is in y.
  setup(builder) {
    const { _light: sun, _camera: camera, towards } = this;
    const eye = this._cameraPosition;

    const march = Fn(() => {
      const view = getViewPosition(uv(), this.depthNode.sample(uv()).r, this._cameraProjectionMatrixInverse).toVar();
      const run = this._cameraMatrixWorld.mul(vec4(view, 0)).xyz.toVar();
      const whole = run.length().toVar(), way = run.div(whole).toVar(), far = min(whole, REACH).toVar();
      const g = FORWARD, c = way.dot(towards);
      const phase = float(1 - g * g).div(float(1 + g * g).sub(c.mul(2 * g)).pow(1.5)).toVar();

      const steps = float(this.raymarchSteps).toVar(), sum = float(0).toVar(), open = float(0).toVar();
      const noise = fract(interleavedGradientNoise(screenCoordinate.xy).add(this.turn)).toVar();
      Loop({ start: int(0), end: int(this.raymarchSteps), type: 'int', condition: '<' }, ({ i }) => {
        // Steps are shorter close by, where shafts are thinnest on the screen.
        const t = float(i).add(noise).div(steps).toVar(), s = t.mul(t.add(1)).mul(0.5).mul(far).toVar();
        const at = lightShadowMatrix(sun).mul(vec4(eye.add(way.mul(s)), 1)).xyz.toVar();
        const spot = vec2(at.x, at.y.oneMinus()).toVar();
        const lit = texture(sun.shadow.map.depthTexture, spot).compare(at.z.sub(0.0002));
        const most = shadowEdge(spot).oneMinus().mul(exp(s.div(-HALF))).mul(smoothstep(REACH, REACH * 0.55, s)).mul(t.add(0.5)).toVar();
        open.addAssign(most);
        sum.addAssign(most.mul(lit));
      });
      // A line of sight that is half in shade gets much less than half the light. It isn't
      // so in life, but in haze this thin nobody would see the shafts.
      const share = sum.div(open.max(1e-4));
      return vec4(open.mul(share.pow(CONTRAST)).div(steps).mul(far).mul(phase).mul(DENSITY), whole, 0, 1);
    });

    this._material.contextNode = context(builder.getSharedContext());
    this._material.fragmentNode = march();
    this._material.needsUpdate = true;
    return this._textureNode;
  }
}

export const shafts = (depth, camera, sun, turn, towards) => new ShaftsNode(depth, camera, sun, turn, towards);

// The shafts at the picture's own size. They are drawn at half of it, and each pixel
// takes from those of its four neighbours that are about as far off as it is, or light
// would leak round the trunks.
export const spreadShafts = (node, away) => Fn(() => {
  const map = node.getTextureNode(), size = vec2(map.size());
  const p = uv().mul(size).sub(0.5).toVar(), base = p.floor().toVar(), f = p.sub(base).toVar();
  const sum = float(0).toVar(), total = float(0).toVar();
  for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const there = map.sample(base.add(vec2(x + 0.5, y + 0.5)).div(size)).toVar();
    const share = (x ? f.x : f.x.oneMinus()).mul(y ? f.y : f.y.oneMinus()).add(0.02);
    const weight = share.div(there.y.sub(away).abs().div(max(away, 1)).mul(12).add(0.05)).toVar();
    sum.addAssign(there.x.mul(weight));
    total.addAssign(weight);
  }
  return sum.div(total);
})();
