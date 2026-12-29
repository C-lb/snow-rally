// Every material in the game.
//
// Bumps are kept as slopes: a world space vector pointing uphill with the rise per
// metre as its length. Slopes from several textures simply add up, whatever
// direction each was projected from, and applySlope turns the total into a normal.

import {
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshSSSNodeMaterial,
  MeshStandardNodeMaterial,
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  DoubleSide,
  EqualDepth,
  LessEqualDepth,
  LinearFilter,
  LinearMipmapLinearFilter,
  Vector2,
} from 'three/webgpu';
import {
  BRDF_GGX, BRDF_Lambert, Fn, If, attribute, cameraPosition, cameraViewMatrix, cameraWorldMatrix, color, cos, diffuseColor, exp2,
  float, floor, fract, frontFacing, int, interleavedGradientNoise, ivec2, lightShadowMatrix, lightTargetDirection, log2,
  materialColor, max, min, mix, normalView, normalWorldGeometry, positionGeometry, positionLocal, positionPrevious,
  positionView, positionViewDirection, positionWorld, reference, referenceAttribute, screenCoordinate, sign, sin, smoothstep,
  step, texture, uint, uniform, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { createHeadlights } from './headlights.js';
import { shadowEdge } from './softShadow.js';
import { hashCell, hashPair } from './tslNoise.js';
import { TILE } from './textures.js';
import { bakeTreeShade } from './treeShade.js';

// Live switches, 0 or 1. Off means a flat value; no shader is rebuilt.
export const materialFlags = {
  noise: uniform(1), normal: uniform(1), roughness: uniform(1), ao: uniform(1), sss: uniform(1),
};
const flag = materialFlags;

// ---- Reading maps ----

// With noise off the colour comes from the smallest mipmap: the map's own average.
const colorAt = (set, at) => texture(set.color, at).bias(flag.noise.oneMinus().mul(15));
// The same with explicit derivatives, for coordinates that jump between pixels.
const gradAt = (map, at, dx, dy) => texture(map, at).grad(dx, dy);
const colorGradAt = (set, at, dx, dy) => {
  const spread = mix(4096, 1, flag.noise);
  return gradAt(set.color, at, dx.mul(spread), dy.mul(spread));
};
// Rise per metre along the map's u and v, and the height mask, from a normal map's texel.
function relief(texel) {
  const n = texel.toVar();
  const facing = n.xyz.mul(2).sub(1);
  return { u: facing.x.negate().div(facing.z.max(0.2)), v: facing.y.negate().div(facing.z.max(0.2)), height: n.w };
}
const reliefAt = (set, at) => relief(texture(set.normal, at));
// A height mask, or its middle value with noise off.
const blotch = (set, at) => mix(0.5, texture(set.normal, at).w, flag.noise);

const aoOf = value => mix(1, value.pow(1.6), flag.ao);
const FLAT_ROUGHNESS = 0.6; // the one value everything takes with roughness off
const roughnessOf = value => mix(FLAT_ROUGHNESS, value, flag.roughness);

// ---- Slopes ----

function applySlope(slope, normal = normalView) {
  const along = cameraViewMatrix.mul(vec4(slope, 0)).xyz.toVar();
  return normal.sub(along.sub(normal.mul(normal.dot(along))).mul(flag.normal)).normalize();
}

// The same for slopes along uv, on surfaces whose uvs are in metres.
// Mikkelsen, "Bump mapping unparametrized surfaces on the GPU".
function applyUvSlope(u, v, at, worldSlope) {
  const px = positionView.dFdx().toVar(), py = positionView.dFdy().toVar();
  const rx = py.cross(normalView).toVar(), ry = normalView.cross(px).toVar();
  const det = px.dot(rx).toVar();
  const dx = u.mul(at.x.dFdx()).add(v.mul(at.y.dFdx())), dy = u.mul(at.x.dFdy()).add(v.mul(at.y.dFdy()));
  const tangent = rx.mul(dx).add(ry.mul(dy)).mul(det.sign()).div(det.abs().max(1e-12));
  const along = cameraViewMatrix.mul(vec4(worldSlope, 0)).xyz.toVar();
  const extra = along.sub(normalView.mul(normalView.dot(along)));
  return normalView.sub(tangent.add(extra).mul(flag.normal)).normalize();
}

// A projection takes a position to map coordinates (p.U, p.V), so a map rising by u
// and v per metre rises by U u + V v in the world.
const project = (U, V, p) => vec2(p.dot(U), p.dot(V));
const unproject = (U, V, { u, v }) => U.mul(u).add(V.mul(v));

// Ground is textured from straight above, in world metres. A 40 degree face
// stretches the map by 1.3, and none in the stage is much steeper. Each layer is
// turned by its own angle so that the tiles of different layers never line up.
export function layer(tile, degrees, shift = 0, p = positionWorld) {
  const c = Math.cos(degrees * Math.PI / 180), s = Math.sin(degrees * Math.PI / 180);
  const U = vec3(c, 0, s), V = vec3(-s, 0, c);
  return { at: project(U, V, p).div(tile).add(shift), slope: rise => unproject(U, V, rise) };
}

// Things with sides are textured along the world axes they face most: the nearest
// axis, or the nearest two blended. `tall` stretches the map up the sides.
export function facing(tile, { axes = 1, tall = 1, p = positionWorld, normal = normalWorldGeometry } = {}) {
  const n = normal.abs().toVar();
  const most = max(n.x, max(n.y, n.z)).toVar(), least = min(n.x, min(n.y, n.z)).toVar();
  const x = step(most, n.x).toVar(), y = step(most, n.y).mul(x.oneMinus()).toVar();
  const nearest = vec3(x, y, x.add(y).oneMinus()).toVar();
  const dx = p.dFdx().toVar(), dy = p.dFdy().toVar();
  const side = axis => {
    const U = mix(vec3(1, 0, 0), vec3(0, 0, 1), axis.x).toVar();
    const V = mix(vec3(0, 1 / tall, 0), vec3(0, 0, 1), axis.y).toVar();
    return {
      at: project(U, V, p).div(tile).toVar(),
      dx: project(U, V, dx).div(tile).toVar(),
      dy: project(U, V, dy).div(tile).toVar(),
      slope: rise => unproject(U, V, rise),
    };
  };
  const sides = [side(nearest)];
  let share = float(1);
  if (axes === 2) {
    // The farthest axis, never the nearest one again.
    const fx = step(n.x, least).mul(nearest.x.oneMinus()).toVar();
    const fy = step(n.y, least).mul(nearest.y.oneMinus()).mul(fx.oneMinus()).toVar();
    sides.push(side(vec3(1).sub(nearest).sub(vec3(fx, fy, fx.add(fy).oneMinus())).toVar()));
    // An axis fades out before a third could take its place.
    const weight = value => value.sub(0.5774).div(0.4226).max(0);
    const first = weight(most).add(1e-4);
    share = first.div(first.add(weight(n.x.add(n.y).add(n.z).sub(most).sub(least)))).toVar();
  }
  const blend = values => values.length === 1 ? values[0] : mix(values[1], values[0], share);
  return {
    sides,
    read: map => blend(sides.map(({ at, dx, dy }) => gradAt(map, at, dx, dy))),
    color: set => blend(sides.map(({ at, dx, dy }) => colorGradAt(set, at, dx, dy))),
    relief(set) {
      const found = sides.map(({ at, dx, dy, slope }) => {
        const rise = relief(gradAt(set.normal, at, dx, dy));
        return { slope: slope(rise), height: rise.height };
      });
      return { slope: blend(found.map(f => f.slope)), height: blend(found.map(f => f.height)) };
    },
  };
}

// ---- Light worked out beforehand ----

// The texture from treeShade.js as nodes, empty until bake() is called.
function createGroundLight(sun) {
  const blank = Object.assign(new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1), { needsUpdate: true });
  const map = texture(blank);
  const corner = uniform(new Vector2()), size = uniform(new Vector2(1, 1));
  const read = xz => map.sample(xz.sub(corner).div(size));
  return {
    read,
    // How dark the shadow of the trees is, of the light that is out: the sun or the moon.
    shadow: here => mix(here.r, here.a, sun.moonlit),
    // Trees and lamps as bakeTreeShade takes them.
    bake(trees, lamps, moon) {
      const { data, width, height, x0, z0, texel } = bakeTreeShade(trees, lamps, sun.direction.value, moon);
      const baked = new DataTexture(data, width, height);
      Object.assign(baked, {
        name: 'ground light', magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, generateMipmaps: true,
        wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, needsUpdate: true,
      });
      map.value.dispose();
      map.value = baked;
      corner.value.set(x0, z0);
      size.value.set(width * texel, height * texel);
    },
  };
}

// Puts a ground surface under the trees: their shadow far off, less sky close by, and
// lamplight on the snow.
const LAMPLIGHT = vec3(1, 0.5, 0.17).mul(1.5);
function underTrees(material, light) {
  const here = light.read(positionWorld.xz).toVar();
  material.distantShadeNode = light.shadow(here).oneMinus();
  material.aoNode = (material.aoNode ?? float(1)).mul(mix(1, here.g.mul(0.62).oneMinus(), flag.ao));
  material.emissiveNode = LAMPLIGHT.mul(here.b).mul(here.b);
  return material;
}

// ---- Snow ----

// Snow scatters light sideways under its surface. On top of three's lighting this
// adds wrapNode, which carries light past the edge of the sunlit side, and
// glintNode, the brightness of ice facets that catch the sun, and those that catch the
// headlights. The lamps of headlights.js light it too, once they are on.
//
// Light inside the snow can enter where the surface itself is in its own shade.
// With scatterReachNode set, scattering and wrap read the shadow 3m towards the sun
// where it is 1, and at the surface where it is 0. The rest of the lighting always
// uses the shadow at the surface.
class SnowMaterial extends MeshSSSNodeMaterial {
  static get type() { return 'SnowMaterial'; }

  constructor(parameters) {
    super(parameters);
    this.wrapNode = null;
    this.glintNode = null;
    this.shineNode = null; // stands in for three's highlight, in the same units as glintNode
    this.scatterReachNode = null;
    this.distantShadeNode = null; // how lit it is where the shadow map ends, 0 to 1
    this.mirrorNode = null; // what is mirrored here, and in alpha how far it replaces the sky's light
    this.quickShade = false; // a cheaper soft shadow, for things drawn over what already has one
    this.lamps = null; // from createHeadlights()
    this.matte = false; // leaves out all shine, for things drawn over and over
  }

  setupLightingModel(builder) {
    const model = super.setupLightingModel(builder);
    const { wrapNode, glintNode, shineNode, scatterReachNode, lamps } = this;
    const scatters = model.useSSS;
    // three lights its scattering with the surface's shadow, so that term is added below.
    model.useSSS = false;
    const direct = model.direct;
    if (this.matte) model.indirectSpecular = () => {};
    if (this.mirrorNode) {
      const shine = model.indirectSpecular, { mirrorNode } = this;
      model.indirectSpecular = function (b) {
        const { radiance } = b.context, seen = mirrorNode.toVar();
        radiance.assign(mix(radiance, seen.rgb, seen.a));
        shine.call(this, b);
      };
    }
    model.direct = function (input, b) {
      const { lightDirection, lightColor, lightNode, reflectedLight } = input;
      if (b.material.matte) {
        reflectedLight.directDiffuse.addAssign(
          normalView.dot(lightDirection).max(0).mul(lightColor).mul(BRDF_Lambert({ diffuseColor })));
      } else if (shineNode) {
        const { directSpecular } = reflectedLight, others = directSpecular.toVar();
        direct.call(this, input, b);
        directSpecular.assign(others.add(lightColor.mul(shineNode)));
      } else direct.call(this, input, b);
      const inside = scatterReachNode
        ? innerLight(lightNode, lightColor, scatterReachNode, b.material.distantShadeNode).toVar() : lightColor;
      if (scatters) reflectedLight.directDiffuse.addAssign(scattering(b.material, lightDirection).mul(inside));
      if (wrapNode) {
        const lean = normalView.dot(lightDirection);
        const wrapped = lean.add(WRAP).div(1 + WRAP).max(0).div(1 + WRAP);
        reflectedLight.directDiffuse.addAssign(
          wrapped.sub(lean.max(0)).max(0).mul(wrapNode).mul(inside).mul(BRDF_Lambert({ diffuseColor })));
      }
      if (glintNode) {
        reflectedLight.directSpecular.addAssign(
          lightColor.mul(glintNode.x).mul(smoothstep(-0.05, 0.1, normalView.dot(lightDirection))));
      }
      if (lamps) {
        reflectedLight.directDiffuse.addAssign(lamplight(lamps).mul(BRDF_Lambert({ diffuseColor })));
        if (glintNode) reflectedLight.directSpecular.addAssign(lamps.white(positionWorld).mul(glintNode.y).mul(LAMP_GLINT));
      }
    };
    return model;
  }
}
const LAMP_GLINT = 0.6;
const WRAP = 0.4;

// What reaches a surface from the car's lamps and the gantry's.
const lamplight = lamps => Fn(() => {
  const sum = vec3(0).toVar();
  If(lamps.power.greaterThan(0), () => {
    const facing = (way, wrap) => normalView.dot(cameraViewMatrix.mul(vec4(way, 0)).xyz).add(wrap).div(1 + wrap).max(0);
    sum.assign(lamps.white(positionWorld).mul(facing(lamps.whiteFrom(positionWorld), 0.12)));
    sum.addAssign(lamps.red(positionWorld));
    sum.addAssign(lamps.warm(positionWorld).mul(facing(lamps.warmFrom(positionWorld), 0.1)));
  });
  return sum;
})();
const WRAP_TINT = vec3(0.88, 0.95, 1); // red light is absorbed first

// The term from three's SSSLightingModel.
function scattering(material, lightDirection) {
  const half = lightDirection.add(normalView.mul(material.thicknessDistortionNode)).normalize();
  const through = positionViewDirection.dot(half.negate()).saturate()
    .pow(material.thicknessPowerNode).mul(material.thicknessScaleNode);
  return through.add(material.thicknessAmbientNode).mul(material.thicknessColorNode).mul(material.thicknessAttenuationNode);
}

// The light that gets inside the snow: where `reach` is 1 it is read further on, from
// the map that the light's own shadow has already drawn, in a single filtered tap.
const REACH = 3; // metres, enough to come out on the sunny side of a bank
function innerLight(lightNode, lightColor, reach, distant) {
  const { light, shadowNode, baseColorNode } = lightNode;
  if (!shadowNode || !baseColorNode || lightColor === baseColorNode) return lightColor; // no shadow here
  return Fn(() => {
    const { shadow, shadowMap } = shadowNode;
    if (!shadowMap) return lightColor;
    const towards = cameraWorldMatrix.mul(vec4(lightTargetDirection(light), 0)).xyz;
    const at = lightShadowMatrix(light).mul(vec4(positionWorld.add(towards.mul(REACH)), 1)).toVar();
    const spot = vec3(at.x, at.y.oneMinus(), at.z.add(reference('bias', 'float', shadow))).toVar();
    const lit = mix(texture(shadowMap.depthTexture, spot.xy).compare(spot.z), distant ?? 1, shadowEdge(spot.xy));
    return mix(lightColor, baseColorNode.mul(mix(1, lit, reference('intensity', 'float', shadow))), reach);
  })();
}

// Sparse ice facets. Each cell of a grid on the ground holds one, facing a random
// way. A facet is drawn as a soft dot of fixed size on screen, and cells are always
// several pixels across their short side, so that dots neither fall between pixels
// nor get cut off. Two cell sizes fade into each other with distance. Resolves to what
// catches the sun and what catches the headlights.
const GLINT_FADE = [12, 45]; // metres
function glints(sun, amount, lamps) {
  const p = positionWorld.xz;
  // Out here because derivatives can't be taken inside a branch.
  const dx = p.dFdx().toVar(), dy = p.dFdy().toVar();
  const towards = cameraPosition.sub(positionWorld).toVar();
  const away = towards.length().toVar();

  return Fn(() => {
    const total = vec2(0).toVar();
    If(away.lessThan(GLINT_FADE[1]).and(flag.noise.greaterThan(0)), () => {
      const half = towards.div(away).add(sun.direction).normalize().toVar();
      const byLamp = towards.div(away).add(lamps.whiteFrom(positionWorld)).normalize().toVar();
      const area = dx.x.mul(dy.y).sub(dx.y.mul(dy.x)).toVar();
      const perArea = area.abs().max(1e-10).reciprocal().mul(area.lessThan(0).select(-1, 1)).toVar();
      const level = log2(dx.dot(dx).add(dy.dot(dy)).sqrt().mul(8).max(0.008)).toVar();
      const base = floor(level).toVar(), blend = fract(level).toVar();
      for (const [power, weight] of [[base, blend.oneMinus()], [base.add(1), blend]]) {
        const size = exp2(power).toVar();
        const q = p.div(size).toVar();
        const cell = ivec2(floor(q)).toVar(), seed = uint(int(power).add(64)).mul(uint(2)).toVar();
        const off = hashPair(hashCell(cell, seed)).mul(0.5).add(0.25).sub(fract(q)).mul(size).toVar();
        const pixels = vec2(
          off.x.mul(dy.y).sub(off.y.mul(dy.x)), off.y.mul(dx.x).sub(off.x.mul(dx.y))).mul(perArea).toVar();
        const apart = pixels.dot(pixels).toVar();
        If(apart.lessThan(5), () => { // beyond that a dot is under 0.1%
          const aim = hashPair(hashCell(cell, seed.add(uint(1)))).toVar();
          const y = aim.x.mul(2).sub(1), turn = aim.y.mul(Math.PI * 2), r = y.mul(y).oneMinus().max(0).sqrt();
          const facet = vec3(cos(turn).mul(r), y, sin(turn).mul(r)).toVar();
          // A bigger cell stands for more facets, so it is likelier to flash.
          const sharp = away.mul(0.0075).max(0.008).div(size).mul(260).clamp(40, 260);
          total.addAssign(vec2(facet.dot(half), facet.dot(byLamp)).abs().pow(vec2(sharp)).mul(apart.mul(-1.4).exp()).mul(weight));
        });
      }
    });
    return total.mul(0.5).mul(smoothstep(GLINT_FADE[1], GLINT_FADE[0], away)).mul(amount).mul(flag.noise);
  })();
}

// Loose snow seen from above: grain, drifts and broad patches, each on its own
// scale and angle, which also hides the tiling.
function looseSnow(textures) {
  const fine = layer(TILE.snow, 0), drift = layer(TILE.snow * 6.7, 37, 0.31), patch = layer(TILE.snow * 43, 71, 0.67);
  const fineRelief = reliefAt(textures.snow, fine.at);
  const driftRelief = reliefAt(textures.snow, drift.at), patchRelief = reliefAt(textures.snow, patch.at);
  return snowLook({
    base: colorAt(textures.snow, fine.at),
    orm: texture(textures.snow.orm, fine.at),
    height: fineRelief.height,
    cover: driftRelief.height.mul(0.6).add(patchRelief.height.mul(0.4)),
    slope: fine.slope(fineRelief).add(drift.slope(driftRelief)).add(patch.slope(patchRelief)),
  });
}

// Snow lying on things, which can face any way.
function cappedSnow(textures) {
  const fine = facing(1.6, { axes: 2 }), drift = facing(10.7, { axes: 2 });
  const fineRelief = fine.relief(textures.snow), driftRelief = drift.relief(textures.snow);
  return snowLook({
    base: fine.color(textures.snow),
    orm: fine.read(textures.snow.orm),
    height: fineRelief.height,
    cover: driftRelief.height,
    slope: fineRelief.slope.mul(0.8).add(driftRelief.slope.mul(0.5)),
  });
}

function snowLook({ base, orm, height, cover, slope }) {
  // 0 in scoured hollows, 1 on fresh drifts.
  const fresh = mix(0.5, cover, flag.noise).toVar();
  return {
    color: base.rgb.mul(mix(vec3(0.84, 0.91, 0.98), vec3(1.03, 1.02, 1), smoothstep(0.25, 0.7, fresh))),
    slope: slope.toVar(),
    roughness: orm.g.sub(smoothstep(0.55, 0.3, fresh).mul(0.18)),
    ao: orm.r.mul(smoothstep(0.1, 0.62, fresh).mul(0.35).add(0.65)), // drifts shade their hollows
    height,
  };
}

// How much a surface faces up out of the snow line, with a ragged edge. Uses the
// world normal, so it holds for any rotation. 1 is covered.
function settled(textures, from = 0.6, ragged = 0.3) {
  const edge = blotch(textures.snow, positionWorld.xz.div(1.7)).sub(0.5);
  return smoothstep(-0.05, 0.05, normalWorldGeometry.y.add(edge.mul(ragged)).sub(from)).toVar();
}

function setSnow(material, snow, sun, lamps) {
  material.colorNode = snow.color;
  material.normalNode = applySlope(snow.slope);
  material.roughnessNode = roughnessOf(snow.roughness);
  material.aoNode = aoOf(snow.ao);
  material.wrapNode = WRAP_TINT.mul(material.aoNode).mul(flag.sss);
  material.glintNode = glints(sun, 1, lamps);
  return material;
}

// Light coming through from behind, for banks and caps. `thin` is how little snow
// the light has to cross, 0 to 1. `reach` is how much of that light arrives at all:
// none at a bank's foot, which has to match the shaded ground it meets.
function setGlow(material, sun, thin, reach = float(1)) {
  // Only the side facing away from the sun has light arriving from within.
  const behind = smoothstep(0.1, -0.3, normalWorldGeometry.dot(sun.direction));
  material.thicknessColorNode = vec3(0.7, 0.87, 1).mul(behind).mul(thin).mul(flag.sss);
  material.thicknessDistortionNode = float(0.35);
  material.thicknessAmbientNode = float(0.15);
  material.thicknessPowerNode = float(3);
  material.thicknessScaleNode = float(1);
  material.thicknessAttenuationNode = float(0.22);
  material.scatterReachNode = reach; // null: the surface's own shadow will do
  return material;
}

// ---- Road ----

export const RUT = { half: 0.78, width: 0.22, depth: 0.034 };

// Packed snow with polished wheel ruts. Takes the road's own uvs (metres across,
// metres along) and its `line` attribute: the driving line's offset, then the
// cosine and sine of the heading.
function createRoad(textures, sun, lamps) {
  const line = attribute('line', 'vec3');
  const at = uv();
  const across = at.x, along = at.y;
  // The near map is read twice, from places that change every few metres, or its
  // repeats would show.
  const place = blotch(textures.snow, vec2(across, along).div(23)).mul(14).toVar();
  const near = vec2(across, along).div(TILE.packedSnow).toVar();
  const dx = near.dFdx().toVar(), dy = near.dFdy().toVar();
  const spots = [floor(place), floor(place).add(1)].map(i => near.add(fract(vec2(0.7549, 0.5698).mul(i))).toVar());
  const turn = smoothstep(0.25, 0.75, fract(place)).toVar();
  const both = read => mix(read(spots[0]), read(spots[1]), turn);
  const fine = relief(both(at => gradAt(textures.packedSnow.normal, at, dx, dy)));
  const packed = both(at => colorGradAt(textures.packedSnow, at, dx, dy)).toVar();
  const orm = gradAt(textures.packedSnow.orm, mix(spots[0], spots[1], step(0.5, turn)), dx, dy);
  const wide = vec2(across.mul(0.8).add(along.mul(0.6)), along.mul(0.8).sub(across.mul(0.6))).div(TILE.packedSnow * 4.3);
  const broad = reliefAt(textures.packedSnow, wide);
  // Long uneven patches, stretched along the road.
  const wear = blotch(textures.snow, vec2(across.div(7), along.div(41))).toVar();

  // Two pairs of ruts: the line everybody takes, and a fainter one that strays.
  const stray = line.x.mul(0.35).add(wear.sub(0.5).mul(0.9)).add(0.32);
  let polish = float(0), slopeAcross = float(0);
  for (const [centre, weight] of [[line.x, 1], [stray, smoothstep(0.4, 0.7, wear).mul(0.65)]]) {
    for (const side of [-RUT.half, RUT.half]) {
      const t = across.sub(centre.add(side)).div(RUT.width).toVar();
      const bell = t.mul(t).negate().exp().mul(weight).toVar();
      polish = polish.add(bell);
      // The derivative of -(1 - 0.6 t²) exp(-t²): a groove with raised shoulders.
      slopeAcross = slopeAcross.add(t.mul(3.2).sub(t.mul(t).mul(t).mul(1.2)).mul(bell));
    }
  }
  // Polish wears through in patches rather than running in a clean stripe.
  const patchy = wear.mul(0.7).add(broad.height.sub(0.5).mul(flag.noise).mul(0.7)).add(0.15);
  const ice = smoothstep(0.28, 0.72, polish.min(1).mul(patchy.add(0.5))).toVar();
  // Loose snow thrown to the sides and left between the wheels.
  const shoulder = smoothstep(2.35, 3.3, across.abs().add(wear.sub(0.5).mul(1.3))).toVar();

  const material = new SnowMaterial({ name: 'road' });
  const tone = mix(packed.rgb.mul(mix(0.74, 0.96, wear)), vec3(0.8, 0.88, 0.95), shoulder.mul(0.85));
  material.colorNode = mix(tone, vec3(0.3, 0.45, 0.6).mul(packed.r.add(0.45)), ice.mul(0.8));
  material.roughnessNode = roughnessOf(
    mix(mix(orm.g, 0.88, shoulder), orm.g.mul(0.22).add(0.06), ice));
  material.aoNode = aoOf(orm.r.mul(polish.min(1).mul(0.12).oneMinus()));
  // Ice fills the small dents; the grooves themselves stay.
  const calm = mix(1, 0.3, ice);
  const u = fine.u.mul(calm).add(broad.u.mul(0.8).add(broad.v.mul(-0.6)).mul(0.6))
    .add(slopeAcross.mul(RUT.depth / RUT.width));
  const v = fine.v.mul(calm).add(broad.u.mul(0.6).add(broad.v.mul(0.8)).mul(0.6));
  // Across the road is (cos, 0, -sin) in the world, along it is (sin, 0, cos).
  material.normalNode = applySlope(vec3(
    u.mul(line.y).add(v.mul(line.z)), 0, v.mul(line.y).sub(u.mul(line.z))));
  material.wrapNode = WRAP_TINT.mul(ice.mul(0.6).oneMinus()).mul(flag.sss);
  material.glintNode = glints(sun, ice.oneMinus().mul(0.5), lamps);
  return material;
}

// The road where it runs out onto the lake, laid over the ice. `fade` is 1 at the shore
// and 0 where nothing is left of it.
function createRoadEnd(textures, sun, lamps) {
  const material = createRoad(textures, sun, lamps);
  const worn = blotch(textures.snow, vec2(uv().x.div(5), uv().y.div(17)));
  const kept = attribute('fade', 'float').sub(smoothstep(2, 3.6, uv().x.abs()).mul(0.12));
  material.opacityNode = smoothstep(0, 0.35, kept.sub(worn.mul(0.8)).add(smoothstep(0.75, 1, kept)));
  return Object.assign(material, {
    name: 'road end', transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
}

// ---- Tyre tracks ----

// Snow that a tyre has pressed, laid over the ground as in tracks.js, which says what
// `mark` and `born` hold. Tracks fade as the last ones that the ring has room for go by:
// `newest` is the count of segments laid.
const RING_FADE = [3300, 3900];
function createTrack(textures) {
  const mark = attribute('mark', 'vec4'), at = uv();
  const newest = uniform(0);
  const slide = mark.z, ice = mark.w;
  const crumbs = blotch(textures.packedSnow, layer(0.9, 21).at).sub(0.5).toVar();
  const clods = blotch(textures.snow, layer(0.6, 53).at).sub(0.5).toVar();
  // A rolling tyre leaves a clean edge, and a sliding one tears it.
  const out = mark.x.abs().add(crumbs.mul(mix(0.12, 0.42, slide))).toVar();
  const bed = smoothstep(0.62, 0.46, out).toVar();
  const lip = smoothstep(0.46, 0.66, out).mul(smoothstep(1, 0.72, out)).mul(clods.mul(1.4).add(0.85).clamp()).toVar();

  // Lugs press bars into the bed, which a slide wipes into streaks along the way.
  const bar = at.y.div(0.075).add(at.x.abs().mul(9)).mul(Math.PI * 2);
  const near = smoothstep(26, 9, positionView.z.negate()).mul(slide.oneMinus().max(0)).mul(bed).mul(flag.normal);
  const streak = blotch(textures.packedSnow, vec2(at.x.div(0.8), at.y.div(9))).sub(0.5).toVar();

  const material = new SnowMaterial({ name: 'track' });
  const pressed = vec3(0.33, 0.43, 0.56).mul(crumbs.mul(0.35).add(streak.mul(mix(0.2, 0.7, slide))).add(1));
  const pushed = vec3(0.86, 0.92, 0.98).mul(clods.mul(0.35).add(1));
  const scratched = vec3(0.62, 0.72, 0.8);
  material.colorNode = mix(mix(pushed, pressed, bed), scratched, ice);
  material.roughnessNode = roughnessOf(mix(mix(0.9, 0.46, bed), 0.6, ice));
  // Uphill towards the lip on its inside, and down again beyond it.
  const wall = smoothstep(0.4, 0.55, out).mul(smoothstep(0.76, 0.6, out)).sub(smoothstep(0.7, 0.84, out).mul(0.6).mul(smoothstep(1, 0.9, out)));
  const u = sign(at.x).mul(wall).mul(0.75).add(clods.mul(slide).mul(0.8));
  const v = cos(bar).mul(near).mul(crumbs.add(0.6)).mul(0.16).add(crumbs.mul(0.4));
  material.normalNode = applyUvSlope(u.mul(ice.oneMinus()), v.mul(ice.oneMinus()), at, vec3(0));
  material.wrapNode = WRAP_TINT.mul(bed.mul(0.4).oneMinus()).mul(ice.oneMinus()).mul(flag.sss);

  const kept = smoothstep(RING_FADE[1], RING_FADE[0], newest.sub(attribute('born', 'float')));
  const scratches = bed.mul(smoothstep(0.02, 0.2, streak.add(crumbs.mul(0.5)))).mul(1.4);
  material.opacityNode = mix(max(bed.mul(0.8), lip.mul(mix(0.55, 0.85, slide))), scratches, ice)
    .mul(mark.y).mul(kept).clamp(0, 0.92);
  return Object.assign(material, {
    newest, quickShade: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -300,
  });
}

// ---- Lake ----

// How snow lies across the ploughed road over the ice: scraped nearly bare, with a
// low broken ridge along either side.
const LANE = { half: 3.3, ridge: 4.4, width: 0.75 };
const NEAR_ICE = [18, 30]; // metres: beyond this the inside of the ice is only a colour

// Metres from and to, and how white a crack is there. For each metre of depth the white
// falls by a third to a half from one slab to the next: bigger steps show as lines.
const SLABS = [[0, 0.02, 0.8], [0.02, 0.045, 0.68], [0.045, 0.08, 0.63], [0.08, 0.125, 0.5], [0.125, 0.185, 0.36], [0.185, 0.255, 0.2]];

// What can be seen inside the ice, close by: x is how white the cracks are, y the
// bubbles. `bend` is how the line of sight runs on under the surface, in metres
// sideways for each metre down.
//
// Cracks are upright sheets, so the line of sight is cut into slabs, and each slab reads
// the pattern once, smeared along the whole of its stretch. Read at single depths, a
// crack that runs across the view would come apart into a line for each.
//
// Bubbles froze in as they rose: flat pockets of gas in loose columns.
function insideIce(textures, bend, away, cover) {
  const at = depth => positionWorld.add(vec3(bend.x, 0, bend.y).mul(depth));
  const field = blotch(textures.snow, positionWorld.xz.div(29).add(0.37));
  return Fn(() => {
    const dx = positionWorld.dFdx().xz.toVar(), dy = positionWorld.dFdy().xz.toVar();
    const run = bend.length().max(1e-3).toVar(), along = bend.add(vec2(1e-4, 0)).normalize().toVar(), aside = vec2(along.y.negate(), along.x);
    // What a pixel covers of the ice, in metres down the view and across it.
    const long = max(dx.dot(along).abs(), dy.dot(along).abs()).toVar(), wide = max(dx.dot(aside).abs(), dy.dot(aside).abs()).toVar();
    // Further down, the light has scattered more and edges are softer.
    const read = (tile, degrees, shift, top, bottom) => {
      const depth = (top + bottom) / 2, inUv = way => layer(tile, degrees, 0, vec3(way.x, 0, way.y)).at;
      const stretch = long.add(run.mul(bottom - top)).toVar();
      // No thinner than two fifths of its length, which also softens where slabs meet.
      const breadth = max(wide.add(depth * 0.12), stretch.mul(0.4));
      return gradAt(textures.ice.color, layer(tile, degrees, shift, at(depth)).at, inUv(along.mul(stretch)), inUv(aside.mul(breadth))).a;
    };
    const cracks = float(0).toVar(), bubbles = float(0).toVar();
    If(away.lessThan(NEAR_ICE[1]).and(cover.lessThan(0.95)).and(flag.noise.greaterThan(0)), () => {
      for (const [top, bottom, weight] of SLABS) {
        cracks.addAssign(read(TILE.ice, 12, 0, top, bottom).mul(weight));
      }
      cracks.addAssign(read(TILE.ice * 1.7, -33, 0.55, 0.28, 0.42));
      const gathered = smoothstep(0.52, 0.72, field).toVar();
      If(gathered.greaterThan(0.01), () => {
        const cell = 0.42;
        for (const [depth, weight] of [[0.09, 1], [0.17, 0.7], [0.28, 0.45]]) {
          const q = at(depth).xz.div(cell).toVar(), home = ivec2(floor(q)).toVar();
          // `column` is the same all the way down, and `own` is each bubble's.
          const column = hashPair(hashCell(home, uint(611))).toVar(), own = hashPair(hashCell(home, uint(Math.round(700 + depth * 100)))).toVar();
          const radius = own.x.mul(own.x).mul(0.17).add(0.03).mul(smoothstep(0, 0.15, gathered.mul(0.8).sub(column.x))).toVar();
          const from = fract(q).sub(column.mul(0.36).add(0.32)).sub(own.sub(0.5).mul(0.2)).toVar();
          // Squashed one way or another, by up to 1.8 times.
          const squash = own.yx.sub(0.5).add(vec2(1e-3, 0)).normalize();
          const off = from.add(squash.mul(from.dot(squash)).mul(column.y.mul(0.8))).length().toVar();
          // Light catches the edge. The middle is clear.
          const soft = away.mul(0.012).add(0.012).toVar(), rim = max(radius.mul(0.16), soft).toVar();
          const disc = smoothstep(radius, radius.sub(soft), off).mul(smoothstep(radius.sub(rim.mul(2.5)), radius.sub(rim.mul(0.6)), off).mul(0.85).add(0.15));
          bubbles.assign(max(bubbles, disc.mul(weight).mul(radius.greaterThan(0).select(1, 0))));
        }
      });
    });
    return vec2(cracks, bubbles).mul(smoothstep(NEAR_ICE[1], NEAR_ICE[0], away));
  })();
}

// Clear dark ice under blown snow. Its geometry carries `lake`: metres in from the
// shore, metres left of the road's middle, and metres along it. `loose` is the snow on
// the ground, which the lake's own snow has to run into.
//
// `layers` is for lake.js, which adds what the ice mirrors: the snow cover (0 to 1), the
// slope of the ice (world, uphill) and its roughness.
function createIce(textures, sun, loose, lamps) {
  const lake = attribute('lake', 'vec3');
  const inland = lake.x, across = lake.y.abs(), p = positionWorld.xz;
  const towards = cameraPosition.sub(positionWorld).toVar();
  const away = towards.length().toVar(), view = towards.div(away).toVar();

  // Snow gathers along the shore, lies in long drifts down the wind, and is scraped off
  // the road into a ridge on either side.
  const broad = blotch(textures.snow, layer(61, 24, 0.2).at);
  const downwind = p.dot(vec2(...WIND)), crosswind = p.dot(vec2(-WIND[1], WIND[0]));
  const drift = blotch(textures.snow, vec2(crosswind.div(17), downwind.div(53))).toVar();
  const grain = loose.height.sub(0.5).mul(flag.noise).toVar();
  const uneven = drift.sub(0.5).mul(flag.noise).toVar();
  const ridge = across.sub(LANE.ridge).sub(uneven.mul(1.1)).div(LANE.width).toVar();
  const lane = smoothstep(LANE.half + 0.9, LANE.half - 0.5, across.add(uneven)).toVar();
  const shore = smoothstep(19, 1, inland.add(uneven.mul(30))).toVar();
  const lying = broad.mul(0.5).add(drift.mul(0.5)).add(grain.mul(0.12))
    .add(shore.mul(0.6)).sub(lane.mul(0.2)).add(ridge.mul(ridge).negate().exp().mul(0.2)).toVar();
  const snow = max(smoothstep(0.6, 0.72, lying), smoothstep(2.2, 0.3, inland.add(grain.mul(2)))).toVar();
  const crumbs = blotch(textures.packedSnow, layer(1.7, 63).at).sub(0.5).toVar();
  const dust = smoothstep(0.5, 0.63, lying.add(grain.mul(0.45)).add(crumbs.mul(0.5))).mul(0.5).toVar();

  // The surface: tyres and blown grit have scratched it, along the road and every way.
  const scored = blotch(textures.packedSnow, vec2(lake.y.div(1.9), lake.z.div(23))).toVar();
  const scratch = blotch(textures.packedSnow, layer(2.3, 41).at.mul(vec2(1, 0.3))).toVar();
  const frost = smoothstep(0.45, 0.8, broad.mul(0.4).add(scratch.mul(0.45)).add(grain.mul(0.3)).add(lane.mul(scored).mul(0.25))).toVar();
  const shallow = layer(TILE.ice, 12);
  const surface = colorAt(textures.ice, shallow.at).toVar(), swell = reliefAt(textures.ice, shallow.at);
  const cloudy = colorAt(textures.ice, layer(TILE.ice * 4.7, 58, 0.4).at).r.mul(2).clamp().toVar();
  const cracks = surface.a.pow(1.7).mul(flag.noise).toVar();

  // Light bends down as it goes in: this is metres sideways for each metre of depth.
  const flat = view.xz.negate().div(1.31).toVar();
  const bend = flat.div(flat.dot(flat).oneMinus().sqrt()).toVar();
  const cover = max(snow, dust).toVar();
  const inside = insideIce(textures, bend, away, cover).toVar();
  const depths = mix(vec3(0.003, 0.021, 0.028), vec3(0.022, 0.085, 0.098), cloudy);
  const white = cracks.mul(0.75).add(inside.x.mul(0.42)).clamp();
  const ice = mix(mix(mix(depths, vec3(0.3, 0.5, 0.56), inside.y.mul(0.6)), vec3(0.5, 0.67, 0.73), white), vec3(0.5, 0.6, 0.67), frost.mul(0.08));

  const material = new SnowMaterial({ name: 'ice' });
  const slope = shallow.slope(swell).mul(0.16).toVar();
  const roughness = roughnessOf(float(0.055).add(frost.mul(0.12)).add(cracks.mul(0.15)).add(dust.mul(0.35))).toVar();
  material.colorNode = mix(ice, loose.color, cover);
  material.roughnessNode = mix(roughness, roughnessOf(loose.roughness), snow);
  material.aoNode = mix(1, aoOf(loose.ao), snow);
  const level = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz;
  // The shoreline's own normals lean with the bank, which only its snow should show.
  material.normalNode = applySlope(mix(slope, loose.slope, snow), mix(level, normalView, snow).normalize());
  material.wrapNode = WRAP_TINT.mul(mix(1, aoOf(loose.ao), snow)).mul(cover).mul(flag.sss);

  // The sun on the ice. A mirror would show a blinding spot, and a rough sheet a dull
  // glow. Driven ice has all grades between, which together make a long streak. Its
  // middle is held back so that the gold isn't lost in white.
  const low = cameraViewMatrix.mul(vec4(sun.direction, 0)).xyz;
  const lobe = rough => BRDF_GGX({ lightDirection: low, f0: vec3(0.02), f90: 1, roughness: float(rough) }).x;
  const streak = lobe(0.12).mul(0.05).add(lobe(0.21).mul(0.16)).add(lobe(0.34).mul(0.5)).mul(scratch.mul(1.5).add(0.25))
    .mul(normalView.dot(low).max(0)).toVar();
  material.shineNode = streak.div(streak.mul(1.1).add(1)).mul(cover.mul(0.85).oneMinus());
  // Scratches and cracks catch the headlights.
  material.glintNode = glints(sun, snow, lamps).add(vec2(0, scratch.mul(0.12).add(white.mul(0.1))));
  material.layers = { snow: cover, slope: slope.mul(flag.normal), roughness, view, away };
  return material;
}

// ---- Structures ----

// A built surface with uvs in metres, and snow lying on whatever faces up, or where
// `lying` says. `sky` is how much of the sky reaches it, and `packed` fills its joints
// with mortar and blown snow.
function createStructure(textures, name, { tint = null, lying: where = null, sky = null, packed = false } = {}) {
  const set = textures[name];
  const at = uv();
  const base = colorAt(set, at.div(TILE[name]));
  const rise = reliefAt(set, at.div(TILE[name]));
  const orm = texture(set.orm, at.div(TILE[name]));
  const grime = mix(1, orm.r.mul(0.25).add(0.75), flag.ao); // gathers in the joints
  const lying = layer(TILE.snow * 0.6, 0);
  const snowRelief = reliefAt(textures.snow, lying.at);
  const cover = where ?? settled(textures);
  const bare = cover.oneMinus();
  let face = base.rgb.mul(grime), shade = orm.r;
  if (packed) {
    const blown = blotch(textures.snow, at.div(2.3)).toVar();
    const joint = smoothstep(0.1, 0.045, base.g).toVar(); // the darkest parts of the map
    face = mix(face.mul(blown.mul(0.7).add(0.65)), mix(vec3(0.11, 0.105, 0.1), vec3(0.66, 0.71, 0.77), smoothstep(0.45, 0.6, blown)), joint);
    shade = mix(shade, 1, joint.mul(0.6));
  }

  const material = new SnowMaterial({ name });
  // Alpha is where the tint applies. material.color works as usual, so a clone can
  // be another colour.
  material.colorNode = mix(
    (tint === null ? face : base.rgb.mul(mix(vec3(1), materialColor.rgb, base.a))), vec3(0.87, 0.92, 0.97), cover);
  if (tint !== null) material.color.set(tint);
  material.roughnessNode = roughnessOf(mix(orm.g, 0.86, cover));
  material.metalnessNode = orm.b.mul(bare);
  material.aoNode = aoOf(mix(shade, 1, cover));
  if (sky) material.aoNode = material.aoNode.mul(sky);
  material.normalNode = applyUvSlope(
    rise.u.mul(bare), rise.v.mul(bare), at, lying.slope(snowRelief).mul(cover).mul(0.8));
  material.wrapNode = WRAP_TINT.mul(cover).mul(flag.sss);
  return material;
}

// Timber with a roof over it, which little of the sky reaches.
function createIndoors(textures, lying, lamps) {
  const material = createStructure(textures, 'timber', { lying, sky: attribute('sky', 'float') });
  material.emissiveNode = material.colorNode.mul(lamps.indoors(positionWorld));
  return material;
}

// The bridge's planks. Snow is carried in on wheels and thins out from either end;
// where it lies thick the planks are left out, which shows the road's own snow below.
function createDeck(textures, lamps) {
  const lying = smoothstep(0.42, 0.75, attribute('snowy', 'float').add(blotch(textures.snow, uv().div(vec2(1.1, 3.7))).sub(0.5)));
  const material = createIndoors(textures, lying, lamps);
  return Object.assign(material, { name: 'deck', maskNode: lying.lessThan(0.9) });
}

// ---- Plants ----

// What moving plants need to know, set once a frame by scatter.js: where the viewer
// is, and the time in seconds now and at the frame before.
const createAir = () => ({ eye: uniform(new Vector2()), now: uniform(0), before: uniform(0) });

// Every instance carries `root`: where it stands, and a random number from 0 to 1.
const root = /*@__PURE__*/ referenceAttribute('root', 'vec4');

export const FADE = { detail: [72, 88], end: [560, 600], small: [66, 80] }; // metres from the viewer

// Moves an instance by `bend(height, time)`, and tells the velocity output how it
// stood a frame ago. Its own matrix never moves, so the place in the list it had then
// doesn't matter. `shrink` lets it sink into the snow as it goes out of range.
const swaying = (air, bend, { shrink = false } = {}) => Fn((_, builder) => {
  const rest = positionLocal.toVar();
  if (shrink) {
    const away = root.xz.distance(air.eye);
    rest.assign(root.xyz.add(rest.sub(root.xyz).mul(smoothstep(FADE.small[1], FADE.small[0], away))));
  }
  const height = rest.y.sub(root.y).max(0).toVar();
  if (builder.needsPreviousData()) positionPrevious.assign(bend ? rest.add(bend(height, air.before)) : rest);
  return bend ? rest.add(bend(height, air.now)) : rest;
})();

// A trunk leans with the gusts, a tree at a time, and its boughs bob.
const WIND = [0.8, 0.6];
const treeBend = boughs => (height, time) => {
  const t = time.add(root.w.mul(40)).toVar();
  const gust = sin(t.mul(0.37).add(root.x.mul(0.02))).mul(0.5).add(0.6);
  const lean = sin(t.mul(1.25)).mul(0.6).add(sin(t.mul(2.1)).mul(0.25)).add(0.5).mul(gust).mul(height.mul(height)).mul(0.00085);
  const out = positionGeometry.xz.length();
  const bob = boughs ? sin(t.mul(2.3).add(positionGeometry.y.mul(1.7)).add(positionGeometry.x.mul(1.3))).mul(gust).mul(out.mul(out)).mul(0.0065) : 0;
  return vec3(lean.mul(WIND[0]), bob, lean.mul(WIND[1]));
};

// Needles, wood and the snow on them, in one material: see plants.js for `look`.
// `fade` is 'full' for the detailed trees, 'near' for the same where they are giving way
// to the simple ones, 'far' for simple ones that are coming or going, or null. While
// they change over, the two share out the pixels between them.
function createTree(textures, sun, air, light, fade = null) {
  const material = new SnowMaterial({ name: 'tree', side: DoubleSide });
  material.matte = true;
  const look = attribute('look', 'vec4');
  const chance = varying(root.w), base = root.xz, up = varying(positionLocal.y.sub(root.y));
  const above = float(frontFacing).toVar();

  // Needles sweep outwards and forwards from the middle of the bough, on both sides.
  const at = uv();
  const across = at.x.abs().toVar();
  const strand = vec2(at.y.sub(across).mul(2.6), at.y.add(across).mul(0.55)).add(chance.mul(3)).toVar();
  // Single needles are too fine to see on the simple trees, and cost a texture read.
  const close = fade === 'near' || fade === 'full';
  const needles = close ? reliefAt(textures.bark, strand) : null;
  const tuft = close ? mix(0.5, needles.height, flag.noise).toVar() : float(0.5);
  const clump = blotch(textures.snow, vec2(at.x, at.y).mul(0.42).add(chance.mul(7))).toVar();

  const wood = look.z.toVar(), open = look.y.toVar();
  const load = look.x.mul(above).add(chance.sub(0.5).mul(0.22)).toVar();
  const cover = smoothstep(0.42, 0.6, load.add(clump.sub(0.5).mul(0.75)).add(tuft.sub(0.5).mul(0.22))).toVar();
  // Tips are lighter than the old needles inside, and no two trees are quite alike.
  const old = mix(vec3(0.008, 0.02, 0.016), vec3(0.014, 0.022, 0.014), chance);
  const young = mix(vec3(0.02, 0.068, 0.055), vec3(0.042, 0.075, 0.045), fract(chance.mul(7.3)));
  const green = mix(old, young, tuft.mul(0.85).add(open.mul(0.55)).sub(0.42).clamp());
  const brown = mix(vec3(0.026, 0.021, 0.018), vec3(0.135, 0.115, 0.1), tuft);
  const bare = mix(green, brown, wood);
  material.colorNode = mix(bare, vec3(0.84, 0.905, 0.97), cover).mul(mix(0.7, 1, open));
  material.roughnessNode = roughnessOf(mix(0.78, 0.88, cover));
  material.aoNode = mix(1, open.mul(mix(0.6, 1, tuft)).mul(above.mul(0.45).add(0.55)), flag.ao);
  if (close) material.normalNode = applyUvSlope(needles.u.mul(cover.oneMinus()).mul(0.9), needles.v.mul(cover.oneMinus()).mul(0.4), at, vec3(0));
  // Low sun shines through the needle tips and the snow on them.
  material.wrapNode = mix(vec3(0.3, 0.42, 0.22).mul(wood.oneMinus()), WRAP_TINT, cover).mul(open).mul(flag.sss);
  setGlow(material, sun, mix(0.12, 0.6, cover).mul(open).mul(wood.oneMinus()), null);

  material.positionNode = swaying(air, treeBend(true));
  // Past the shadow map the trees between it and the sun shade its lower part.
  const upwind = base.add(sun.direction.xz.normalize().mul(6));
  material.distantShadeNode = mix(varying(light.shadow(light.read(upwind).level(0))).oneMinus(), 1, smoothstep(1, 11, up));
  const away = varying(root.xz.distance(air.eye)).toVar();
  const grain = interleavedGradientNoise(screenCoordinate.xy);
  const simple = smoothstep(...FADE.detail, away);
  if (close) {
    // Cuts each bough into twigs that sweep outwards and forwards. They are ragged with
    // needles, no two alike, and where snow lies thick it bridges the gaps. They close
    // up with distance, before they get too fine for the screen.
    const row = at.y.sub(across.mul(0.8)).mul(8.5).add(chance.mul(5)).add(clump.mul(1.6)).toVar();
    const lone = fract(sin(floor(row).mul(12.99).add(sign(at.x).mul(3.1))).mul(437.5));
    const twig = fract(row).sub(0.5).abs().mul(2);
    const width = lone.mul(0.55).add(1.42).sub(look.w.mul(1.75)).add(tuft.sub(0.5).mul(0.9)).add(cover.mul(0.3));
    const kept = twig.lessThan(mix(width, float(1.15).sub(look.w.mul(0.3)), smoothstep(38, 74, away)))
      .or(wood.greaterThan(0.5)).or(open.lessThan(0.2));
    return cutOut(material, fade === 'near' ? kept.and(grain.greaterThanEqual(simple)) : kept);
  } else if (fade === 'far') {
    return cutOut(material, grain.lessThan(simple).and(grain.greaterThanEqual(smoothstep(...FADE.end, away))));
  }
  return material;
}

// Shapes that are cut out pixel by pixel hide nothing until their shader has run, and
// boughs lie many deep. So only the pre-pass in post.js cuts, by `cutNode`, and then
// what it left in front is shaded, once. Without that pass these don't show at all.
const cutOut = (material, cutNode) => Object.assign(material, { cutNode, depthFunc: EqualDepth, depthWrite: false });

// Lets them cut themselves, for a scene that is drawn without post.js. Call it before
// anything is drawn.
export function drawWithoutPrePass(materials) {
  for (const material of Object.values(materials)) {
    if (material?.cutNode) Object.assign(material, { maskNode: material.cutNode, depthFunc: LessEqualDepth, depthWrite: true });
  }
}

// Solids cast shadows from their far sides, and nothing within 5cm behind a caster
// counts as shaded, which would leave a lit gap along the foot of a wall. This moves
// casters that much nearer the sun, and no further, or thin things would shade their
// own sunny side.
function throwFromBehind(material, sun) {
  material.castShadowPositionNode = (material.positionNode ?? positionLocal).add(sun.direction.mul(0.05));
}

// Only ever drawn into the shadow map. It stands a little behind the tree it is for,
// seen from the sun, so that the tree doesn't shade itself in stripes.
function createTreeShadow(sun, air) {
  const material = new MeshBasicNodeMaterial({ name: 'tree shadow', side: DoubleSide });
  const lean = treeBend(false);
  material.positionNode = swaying(air, (height, time) =>
    lean(height, time).sub(sun.direction.mul(smoothstep(0.3, 1.6, height).mul(0.32))));
  return material;
}

// Weathered boulders, with snow on top.
function createRock(textures, air) {
  const material = new SnowMaterial({ name: 'rock' });
  const near = facing(1.5, { axes: 2 });
  const grain = near.relief(textures.snow);
  const broad = blotch(textures.snow, positionWorld.xz.add(positionWorld.y).div(3.1));
  const cover = settled(textures, 0.52, 0.55);
  const stone = mix(vec3(0.07, 0.075, 0.085), vec3(0.27, 0.265, 0.26), mix(0.5, grain.height, flag.noise).mul(0.75).add(broad.sub(0.5).mul(0.9)).add(0.1).clamp());
  const low = varying(positionLocal.y.sub(root.y));
  material.colorNode = mix(stone, vec3(0.87, 0.92, 0.97), cover);
  material.roughnessNode = roughnessOf(mix(0.82, 0.86, cover));
  material.aoNode = mix(1, smoothstep(-0.1, 0.5, low).mul(0.5).add(0.5), flag.ao);
  material.normalNode = applySlope(grain.slope.mul(mix(3.2, 0.7, cover)));
  material.wrapNode = WRAP_TINT.mul(cover).mul(flag.sss);
  material.positionNode = swaying(air, null, { shrink: true });
  return material;
}

function createGrass(air) {
  const material = new SnowMaterial({ name: 'grass', side: DoubleSide });
  const chance = varying(root.w), look = attribute('look', 'vec4'), along = uv().y;
  const straw = mix(vec3(0.25, 0.17, 0.08), vec3(0.42, 0.33, 0.19), chance);
  material.colorNode = mix(straw.mul(0.55), straw, along);
  material.roughnessNode = roughnessOf(0.8);
  material.aoNode = mix(1, look.y, flag.ao);
  material.wrapNode = vec3(1, 0.8, 0.45).mul(flag.sss);
  material.positionNode = swaying(air, (height, time) => {
    const t = time.mul(2.4).add(root.x.mul(0.5)).add(root.w.mul(5));
    const push = sin(t).mul(0.5).add(sin(t.mul(2.7)).mul(0.25)).add(0.35).mul(height.mul(height)).mul(0.35);
    return vec3(push.mul(WIND[0]), 0, push.mul(WIND[1]));
  }, { shrink: true });
  return material;
}

// Orange snow poles with a reflecting band near the top.
const POLE_GLOW = vec3(0.12, 0.019, 0.0023), BAND_GLOW = 1.6;
function createPole(air, lamps) {
  const material = new MeshStandardNodeMaterial({ name: 'pole' });
  const y = positionGeometry.y;
  const band = smoothstep(1.3, 1.31, y).mul(smoothstep(1.5, 1.49, y));
  material.colorNode = mix(vec3(0.62, 0.1, 0.012), vec3(0.85, 0.87, 0.9), band);
  material.roughnessNode = roughnessOf(mix(0.55, 0.3, band));
  // The band throws the headlights straight back.
  material.emissiveNode = lamps.white(positionWorld).mul(mix(POLE_GLOW, vec3(BAND_GLOW), band));
  material.positionNode = swaying(air, null, { shrink: true });
  return material;
}

// ---- Car ----

// Snow and dirt caked on low down and dusted along upward faces, in the car's own
// space so it stays put as the car moves. `low` is the height it reaches.
function carDirt(textures, low, dusting) {
  const p = positionGeometry;
  const at = vec2(p.z.add(p.x.mul(0.8)), p.y.add(p.x.mul(0.3)));
  const spatter = blotch(textures.snow, at.div(0.9)).add(blotch(textures.packedSnow, at.div(1.3)).mul(0.6)).sub(0.8).toVar();
  const tail = smoothstep(-1.3, -1.9, p.z).mul(0.16); // the wake throws more at the back
  const caked = smoothstep(0, 0.06, tail.add(low).sub(p.y).add(spatter.mul(0.55)));
  const dust = smoothstep(0.9, 1, normalWorldGeometry.y).mul(smoothstep(0.02, 0.3, spatter)).mul(dusting);
  return max(caked.mul(0.92), dust).toVar();
}
const SPRAYED = vec3(0.68, 0.73, 0.78);

// The snow round the car throws a little of the lamps' light back at it.
const BOUNCE = vec3(0.075, 0.062, 0.052);

function createCarPaint(textures, name, tint, lamps) {
  const material = new MeshPhysicalNodeMaterial({ name, color: tint });
  const dirt = carDirt(textures, 0.42, 0.4);
  material.colorNode = mix(materialColor.rgb, SPRAYED, dirt);
  material.roughnessNode = roughnessOf(mix(0.38, 0.9, dirt));
  material.emissiveNode = material.colorNode.mul(BOUNCE).mul(lamps.power);
  // Half a coat of lacquer and no metal: more of either mirrors enough blue sky to turn
  // the red to maroon in the shade.
  material.clearcoatNode = dirt.oneMinus().mul(0.5);
  material.clearcoatRoughnessNode = roughnessOf(mix(0.05, 0.5, dirt));
  return material;
}

function createCarPart(textures, look, low, dusting = 0) {
  const material = new MeshStandardNodeMaterial(look);
  const dirt = carDirt(textures, low, dusting);
  material.colorNode = mix(materialColor.rgb, SPRAYED, dirt);
  material.roughnessNode = roughnessOf(mix(look.roughness, 0.92, dirt));
  return material;
}

// Snow pressed into the tread, less on the sidewall. Wheels turn about x.
function createTyre(textures) {
  const material = new MeshStandardNodeMaterial({ name: 'tyre', color: 0x141517 });
  const p = positionGeometry;
  const radius = p.yz.length();
  const around = p.y.atan(p.z).mul(6 / (2 * Math.PI)); // whole tiles, so no seam
  const packed = blotch(textures.packedSnow, vec2(p.x.mul(3), around));
  const snow = smoothstep(0.42, 0.7, packed.add(smoothstep(0.27, 0.33, radius).mul(0.22)).sub(0.08)).mul(0.75).toVar();
  material.colorNode = mix(materialColor.rgb, SPRAYED, snow);
  material.roughnessNode = roughnessOf(mix(0.82, 0.92, snow));
  return material;
}

function createGlass() {
  const material = new MeshPhysicalNodeMaterial({ name: 'glass', color: 0x0a1016, clearcoat: 1 });
  material.roughnessNode = roughnessOf(0.06);
  material.clearcoatRoughnessNode = roughnessOf(0.03);
  return material;
}

const createLamp = (look, roughness) =>
  Object.assign(new MeshStandardNodeMaterial(look), { roughnessNode: roughnessOf(roughness) });

// The rival: flat tints, the darker one for windows, trim and tyres. `depth` is
// drawn first and writes only depth, so that just the ghost's nearest surface shows
// and not every part inside it.
const GHOST_OPACITY = 0.45, GHOST_AT_NIGHT = new Color(0x1f8dff);
function createGhost() {
  const tint = value => new MeshBasicNodeMaterial(
    { name: 'ghost', color: value, transparent: true, opacity: GHOST_OPACITY, depthWrite: false });
  return {
    haze: tint(0x9fd4ff),
    shade: tint(0x2b5c8f),
    // It can be seen through, but the pre-pass still has to know how it moves.
    depth: Object.assign(new MeshBasicNodeMaterial({ transparent: true, colorWrite: false }), { moves: true }),
  };
}

// `sun` is the uniforms of createSky(): `direction` points towards the light, be it the sun
// or the moon. Its colour is not read here, since it reaches materials through the light.
// `lamps` is from createHeadlights().
export function createMaterials(textures, sun, lamps = createHeadlights()) {
  const named = (name, options) => Object.assign(new SnowMaterial(options), { name });
  const loose = looseSnow(textures); // shared, so that banks run into the ground without a seam
  const crest = attribute('crest', 'float');
  const thickness = mix(0.5, loose.height, flag.noise);
  const light = createGroundLight(sun), air = createAir();

  // Ground is a sheet, so both its sides have to be in the shadow map. With only the
  // far side, a bank's foot casts its shadow from the foot itself and light gets by.
  const sheet = material => Object.assign(material, { shadowSide: DoubleSide });

  const made = {
    ground: sheet(underTrees(setSnow(named('ground'), loose, sun, lamps), light)),
    road: underTrees(createRoad(textures, sun, lamps), light),
    roadEnd: underTrees(createRoadEnd(textures, sun, lamps), light),
    track: underTrees(createTrack(textures), light),
    // `crest` is 1 along the top of a bank and 0 at its edges.
    bank: sheet(underTrees(setGlow(setSnow(named('bank'), loose, sun, lamps), sun,
      crest.pow(2).mul(mix(0.6, 1.4, thickness)), smoothstep(0, 0.7, crest)), light)),
    snowCap: setGlow(setSnow(named('snowCap'), cappedSnow(textures), sun, lamps), sun, float(0.5)),
    ice: underTrees(createIce(textures, sun, loose, lamps), light),

    timber: createStructure(textures, 'timber'),
    bark: createStructure(textures, 'bark'),
    stone: createStructure(textures, 'stone', { packed: true }),
    roofing: createStructure(textures, 'roofing'),
    paintedMetal: createStructure(textures, 'paintedMetal', { tint: 0x8f1d16 }),
    paintedWhite: createStructure(textures, 'paintedMetal', { tint: 0xd9d9d2 }),
    paintedDark: createStructure(textures, 'paintedMetal', { tint: 0x11151b }),
    cladding: createStructure(textures, 'timber', { tint: 0xb04a34 }), // boards painted red long ago
    // Indoors, or as good as: no snow lies there, and little of the sky reaches in.
    indoors: createIndoors(textures, float(0), lamps),
    deck: createDeck(textures, lamps),
    window: createLamp({ name: 'window', color: 0x20130a, emissive: 0xff8428, emissiveIntensity: 1.5 }, 0.25),

    tree: createTree(textures, sun, air, light),
    treeFull: createTree(textures, sun, air, light, 'full'),
    treeNear: createTree(textures, sun, air, light, 'near'),
    treeFar: createTree(textures, sun, air, light, 'far'),
    treeShadow: createTreeShadow(sun, air),
    rock: createRock(textures, air),
    grass: createGrass(air),
    pole: createPole(air, lamps),
    post: Object.assign(createStructure(textures, 'timber'), { name: 'post', positionNode: swaying(air, null, { shrink: true }) }),
    air, groundLight: light,

    carPaint: createCarPaint(textures, 'paint', 0xa81408, lamps),
    carAccent: createCarPaint(textures, 'accent', 0x14213a, lamps),
    glass: createGlass(),
    trim: createCarPart(textures, { name: 'trim', color: 0x17191c, roughness: 0.72 }, 0.28, 0.5),
    rim: createCarPart(textures, { name: 'rim', color: 0xe6e2d6, roughness: 0.4, metalness: 0.3 }, -0.12),
    tyre: createTyre(textures),
    lights: createLamp({ name: 'lights', color: 0xd9d6c8, emissive: 0xffe9c0, emissiveIntensity: 0.35 }, 0.2),
    tail: createLamp({ name: 'tail', color: 0x7a0d0d, emissive: 0xff200e, emissiveIntensity: 1.4 }, 0.3),
    floodlight: createLamp({ name: 'floodlight', color: 0xd8d2c0, emissive: 0xffc07a, emissiveIntensity: 0 }, 0.3),
    ghost: createGhost(),
  };
  // How far the lamps are on. By day only the tail lights and the windows show.
  const glow = [[made.lights, 0.35, 7], [made.tail, 1.4, 2.2], [made.window, 1.5, 1.5], [made.floodlight, 0, 8]];
  // The ghost is as pale as snow under the headlights, so it gets bluer and more solid.
  const { haze, shade } = made.ghost, pale = haze.color.clone();
  made.setLamps = on => {
    for (const [material, day, night] of glow) material.emissiveIntensity = day + (night - day) * on;
    haze.color.copy(pale).lerp(GHOST_AT_NIGHT, on);
    haze.opacity = shade.opacity = GHOST_OPACITY + 0.25 * on;
  };
  for (const material of Object.values(made)) if (material.isMaterial && 'lamps' in material) material.lamps = lamps;
  for (const name of ['stone', 'timber', 'cladding', 'rock', 'pole', 'post']) throwFromBehind(made[name], sun);
  return made;
}
