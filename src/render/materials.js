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
  DoubleSide,
} from 'three/webgpu';
import {
  BRDF_Lambert, Fn, If, attribute, cameraPosition, cameraViewMatrix, cameraWorldMatrix, color, cos, diffuseColor, exp2,
  float, floor, fract, int, ivec2, lightShadowMatrix, lightTargetDirection, log2, materialColor, max, min, mix,
  normalView, normalWorldGeometry, positionGeometry, positionView, positionViewDirection, positionWorld, reference,
  sin, smoothstep, step, texture, uint, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { hashCell, hashPair } from './tslNoise.js';
import { TILE } from './textures.js';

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

function applySlope(slope) {
  const along = cameraViewMatrix.mul(vec4(slope, 0)).xyz.toVar();
  return normalView.sub(along.sub(normalView.mul(normalView.dot(along))).mul(flag.normal)).normalize();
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

// ---- Snow ----

// Snow scatters light sideways under its surface. On top of three's lighting this
// adds wrapNode, which carries light past the edge of the sunlit side, and
// glintNode, the brightness of ice facets that catch the sun.
//
// Light inside the snow can enter where the surface itself is in its own shade.
// With scatterReachNode set, scattering and wrap read the shadow 1.2m towards the sun
// where it is 1, and just behind the surface where it is 0. The rest of the lighting
// always uses the shadow at the surface.
class SnowMaterial extends MeshSSSNodeMaterial {
  static get type() { return 'SnowMaterial'; }

  constructor(parameters) {
    super(parameters);
    this.wrapNode = null;
    this.glintNode = null;
    this.scatterReachNode = null;
  }

  setupLightingModel(builder) {
    const model = super.setupLightingModel(builder);
    const { wrapNode, glintNode, scatterReachNode } = this;
    const scatters = model.useSSS;
    // three lights its scattering with the surface's shadow, so that term is added below.
    model.useSSS = false;
    const direct = model.direct;
    model.direct = function (input, b) {
      direct.call(this, input, b);
      const { lightDirection, lightColor, lightNode, reflectedLight } = input;
      const inside = scatterReachNode ? innerLight(lightNode, lightColor, scatterReachNode).toVar() : lightColor;
      if (scatters) reflectedLight.directDiffuse.addAssign(scattering(b.material, lightDirection).mul(inside));
      if (wrapNode) {
        const lean = normalView.dot(lightDirection);
        const wrapped = lean.add(WRAP).div(1 + WRAP).max(0).div(1 + WRAP);
        reflectedLight.directDiffuse.addAssign(
          wrapped.sub(lean.max(0)).max(0).mul(wrapNode).mul(inside).mul(BRDF_Lambert({ diffuseColor })));
      }
      if (glintNode) {
        reflectedLight.directSpecular.addAssign(
          lightColor.mul(glintNode).mul(smoothstep(-0.05, 0.1, normalView.dot(lightDirection))));
      }
    };
    return model;
  }
}
const WRAP = 0.4;
const WRAP_TINT = vec3(0.88, 0.95, 1); // red light is absorbed first

// The term from three's SSSLightingModel.
function scattering(material, lightDirection) {
  const half = lightDirection.add(normalView.mul(material.thicknessDistortionNode)).normalize();
  const through = positionViewDirection.dot(half.negate()).saturate()
    .pow(material.thicknessPowerNode).mul(material.thicknessScaleNode);
  return through.add(material.thicknessAmbientNode).mul(material.thicknessColorNode).mul(material.thicknessAttenuationNode);
}

// The light that gets inside the snow. It reads the map that the light's own shadow
// has already drawn, a single filtered tap at each place.
//
// Neither tap is at the surface, where a slope facing away from the sun would shade
// itself in bands. Shadow maps hold the faces turned away from the light, so moving
// back from the sun leaves a sunlit slope lit. That tap stays level, so as not to
// sink into the ground.
const REACH = 1.2, BEHIND = 0.3; // metres
function innerLight(lightNode, lightColor, reach) {
  const { light, shadowNode, baseColorNode } = lightNode;
  if (!shadowNode || !baseColorNode || lightColor === baseColorNode) return lightColor; // no shadow here
  return Fn(() => {
    const { shadow, shadowMap } = shadowNode;
    if (!shadowMap) return lightColor;
    const towards = cameraWorldMatrix.mul(vec4(lightTargetDirection(light), 0)).xyz.toVar();
    const bias = reference('bias', 'float', shadow);
    const lit = shift => {
      const at = lightShadowMatrix(light).mul(vec4(positionWorld.add(shift), 1)).toVar();
      const spot = vec3(at.x, at.y.oneMinus(), at.z.add(bias)).toVar();
      const off = spot.xy.sub(0.5).abs().toVar();
      return max(off.x, off.y).greaterThan(0.5).or(spot.z.greaterThan(1))
        .select(1, texture(shadowMap.depthTexture, spot.xy).compare(spot.z));
    };
    const inside = mix(lit(towards.mul(vec3(-BEHIND, 0, -BEHIND))), lit(towards.mul(REACH)), reach);
    return baseColorNode.mul(mix(1, inside, reference('intensity', 'float', shadow)));
  })();
}

// Sparse ice facets. Each cell of a grid on the ground holds one, facing a random
// way. A facet is drawn as a soft dot of fixed size on screen, and cells are always
// several pixels across their short side, so that dots neither fall between pixels
// nor get cut off. Two cell sizes fade into each other with distance.
const GLINT_FADE = [12, 45]; // metres
function glints(sun, amount) {
  const p = positionWorld.xz;
  // Out here because derivatives can't be taken inside a branch.
  const dx = p.dFdx().toVar(), dy = p.dFdy().toVar();
  const towards = cameraPosition.sub(positionWorld).toVar();
  const away = towards.length().toVar();

  return Fn(() => {
    const total = float(0).toVar();
    If(away.lessThan(GLINT_FADE[1]).and(flag.noise.greaterThan(0)), () => {
      const half = towards.div(away).add(sun.direction).normalize().toVar();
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
          const facet = vec3(cos(turn).mul(r), y, sin(turn).mul(r));
          // A bigger cell stands for more facets, so it is likelier to flash.
          const sharp = away.mul(0.0075).max(0.008).div(size).mul(260).clamp(40, 260);
          total.addAssign(facet.dot(half).abs().pow(sharp).mul(apart.mul(-1.4).exp()).mul(weight));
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

function setSnow(material, snow, sun) {
  material.colorNode = snow.color;
  material.normalNode = applySlope(snow.slope);
  material.roughnessNode = roughnessOf(snow.roughness);
  material.aoNode = aoOf(snow.ao);
  material.wrapNode = WRAP_TINT.mul(material.aoNode).mul(flag.sss);
  material.glintNode = glints(sun, 1);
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
  material.scatterReachNode = reach;
  return material;
}

// ---- Road ----

export const RUT = { half: 0.78, width: 0.22, depth: 0.034 };

// Packed snow with polished wheel ruts. Takes the road's own uvs (metres across,
// metres along) and its `line` attribute: the driving line's offset, then the
// cosine and sine of the heading.
function createRoad(textures, sun) {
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
  material.glintNode = glints(sun, ice.oneMinus().mul(0.5));
  return material;
}

// ---- Lake ----

// Clear dark ice under patches of blown snow. `layers` holds the nodes the lake's
// reflection needs: the snow cover (0 to 1), the ice's slope and its cracks.
function createIce(textures, sun) {
  const shallow = layer(TILE.ice, 12), broad = layer(TILE.ice * 4.7, 58, 0.4);
  const drift = layer(31, 24, 0.2), dust = layer(TILE.snow, 0);
  const surface = colorAt(textures.ice, shallow.at), wide = colorAt(textures.ice, broad.at);
  const orm = texture(textures.ice.orm, shallow.at);
  const swell = reliefAt(textures.ice, shallow.at);
  const snowRelief = reliefAt(textures.snow, dust.at);

  // A second set of cracks 25cm down, seen through the surface: shifted by the
  // view ray after it bends at the ice.
  const view = positionWorld.sub(cameraPosition).normalize().toVar();
  const shift = view.xz.mul(0.25 / 1.31).div(view.y.negate().max(0.2)).div(TILE.ice * 1.3);
  const deep = layer(TILE.ice * 1.3, -33, 0.55);
  const turned = vec2(
    shift.x.mul(Math.cos(-33 * Math.PI / 180)).add(shift.y.mul(Math.sin(-33 * Math.PI / 180))),
    shift.y.mul(Math.cos(-33 * Math.PI / 180)).sub(shift.x.mul(Math.sin(-33 * Math.PI / 180))));
  const buried = colorAt(textures.ice, deep.at.add(turned)).a.mul(flag.noise);

  const blown = blotch(textures.snow, drift.at).add(snowRelief.height.sub(0.5).mul(0.3).mul(flag.noise));
  const snow = smoothstep(0.52, 0.68, blown).toVar();
  const cracks = surface.a.mul(flag.noise).toVar();
  const slope = shallow.slope(swell).mul(0.7).toVar();

  const material = new SnowMaterial({ name: 'ice' });
  const water = mix(
    surface.rgb.mul(0.6).add(wide.rgb.mul(0.4)).add(vec3(0.07, 0.13, 0.16).mul(buried)), vec3(0.6, 0.76, 0.84), cracks.mul(0.75));
  material.colorNode = mix(water, vec3(0.84, 0.9, 0.95), snow.mul(0.92));
  material.roughnessNode = roughnessOf(mix(orm.g, 0.88, snow));
  material.aoNode = aoOf(orm.r);
  material.normalNode = applySlope(mix(slope, dust.slope(snowRelief).mul(0.7), snow));
  material.wrapNode = WRAP_TINT.mul(snow).mul(flag.sss);
  material.glintNode = glints(sun, snow);
  material.layers = { snow, slope, cracks };
  return material;
}

// ---- Structures ----

// A built surface with uvs in metres, and snow lying on whatever faces up.
function createStructure(textures, name, { tint = null } = {}) {
  const set = textures[name];
  const at = uv();
  const base = colorAt(set, at.div(TILE[name]));
  const rise = reliefAt(set, at.div(TILE[name]));
  const orm = texture(set.orm, at.div(TILE[name]));
  const grime = mix(1, orm.r.mul(0.25).add(0.75), flag.ao); // gathers in the joints
  const lying = layer(TILE.snow * 0.6, 0);
  const snowRelief = reliefAt(textures.snow, lying.at);
  const cover = settled(textures);
  const bare = cover.oneMinus();

  const material = new SnowMaterial({ name });
  // Alpha is where the tint applies. material.color works as usual, so a clone can
  // be another colour.
  material.colorNode = mix(
    (tint === null ? base.rgb.mul(grime) : base.rgb.mul(mix(vec3(1), materialColor.rgb, base.a))), vec3(0.87, 0.92, 0.97), cover);
  if (tint !== null) material.color.set(tint);
  material.roughnessNode = roughnessOf(mix(orm.g, 0.86, cover));
  material.metalnessNode = orm.b.mul(bare);
  material.aoNode = aoOf(mix(orm.r, 1, cover));
  material.normalNode = applyUvSlope(
    rise.u.mul(bare), rise.v.mul(bare), at, lying.slope(snowRelief).mul(cover).mul(0.8));
  material.wrapNode = WRAP_TINT.mul(cover).mul(flag.sss);
  return material;
}

// Needles: dark, streaked, letting a little light through, white on top.
function createFoliage(textures) {
  const material = new SnowMaterial({ name: 'foliage', side: DoubleSide });
  const streaks = facing(0.45, { tall: 2 });
  const needles = streaks.relief(textures.bark);
  const stand = blotch(textures.snow, positionWorld.xz.div(29)); // varies from tree to tree
  const tuft = mix(0.5, needles.height, flag.noise).toVar();
  const cover = settled(textures, 0.55, 0.75);
  const green = mix(color(0x14261d), color(0x35503a), tuft.mul(0.7).add(stand.sub(0.5).mul(0.9)).clamp());
  material.colorNode = mix(green, vec3(0.85, 0.91, 0.97), cover);
  material.roughnessNode = roughnessOf(mix(0.72, 0.88, cover));
  material.aoNode = aoOf(streaks.read(textures.bark.orm).r);
  material.normalNode = applySlope(needles.slope.mul(mix(1.1, 0.2, cover)));
  material.wrapNode = mix(vec3(0.5, 0.8, 0.3), WRAP_TINT, cover).mul(flag.sss);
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

function createCarPaint(textures, name, tint) {
  const material = new MeshPhysicalNodeMaterial({ name, color: tint });
  const dirt = carDirt(textures, 0.42, 0.4);
  material.colorNode = mix(materialColor.rgb, SPRAYED, dirt);
  material.roughnessNode = roughnessOf(mix(0.38, 0.9, dirt));
  material.metalnessNode = dirt.oneMinus().mul(0.25);
  material.clearcoatNode = dirt.oneMinus();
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
function createGhost() {
  const tint = value => new MeshBasicNodeMaterial(
    { name: 'ghost', color: value, transparent: true, opacity: 0.45, depthWrite: false });
  return {
    haze: tint(0x9fd4ff),
    shade: tint(0x2b5c8f),
    depth: new MeshBasicNodeMaterial({ transparent: true, colorWrite: false }),
  };
}

// `sun` is {direction, color}, both uniforms; direction points towards the sun.
// Only direction is read here: the colour reaches materials through the light.
export function createMaterials(textures, sun) {
  const named = (name, options) => Object.assign(new SnowMaterial(options), { name });
  const loose = looseSnow(textures); // shared, so that banks run into the ground without a seam
  const crest = attribute('crest', 'float');
  const thickness = mix(0.5, loose.height, flag.noise);

  return {
    ground: setSnow(named('ground'), loose, sun),
    road: createRoad(textures, sun),
    // `crest` is 1 along the top of a bank and 0 at its edges.
    bank: setGlow(setSnow(named('bank'), loose, sun), sun,
      crest.pow(2).mul(mix(0.6, 1.4, thickness)), smoothstep(0, 0.7, crest)),
    snowCap: setGlow(setSnow(named('snowCap'), cappedSnow(textures), sun), sun, float(0.5)),
    ice: createIce(textures, sun),

    timber: createStructure(textures, 'timber'),
    bark: createStructure(textures, 'bark'),
    stone: createStructure(textures, 'stone'),
    roofing: createStructure(textures, 'roofing'),
    paintedMetal: createStructure(textures, 'paintedMetal', { tint: 0xb3271e }),
    foliage: createFoliage(textures),

    carPaint: createCarPaint(textures, 'paint', 0xd63c12),
    carAccent: createCarPaint(textures, 'accent', 0x14213a),
    glass: createGlass(),
    trim: createCarPart(textures, { name: 'trim', color: 0x17191c, roughness: 0.72 }, 0.28, 0.5),
    rim: createCarPart(textures, { name: 'rim', color: 0xe6e2d6, roughness: 0.4, metalness: 0.3 }, -0.12),
    tyre: createTyre(textures),
    lights: createLamp({ name: 'lights', color: 0xfff4dc, emissive: 0xffe9c0, emissiveIntensity: 1.2 }, 0.2),
    tail: createLamp({ name: 'tail', color: 0x7a0d0d, emissive: 0xff1a10, emissiveIntensity: 0.5 }, 0.3),
    ghost: createGhost(),
  };
}
