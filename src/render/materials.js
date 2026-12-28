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
  BRDF_Lambert, attribute, cameraPosition, cameraViewMatrix, color, cos, diffuseColor, float, floor, fract, ivec2, log2,
  materialColor, max, mix, normalView, normalWorldGeometry, positionGeometry, positionView, positionViewDirection,
  positionWorld, sin, smoothstep, texture, uint, uniform, uv, vec2, vec3, vec4,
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
// Rise per metre along the map's u and v, and the height mask.
function reliefAt(set, at) {
  const n = texture(set.normal, at).toVar();
  const facing = n.xyz.mul(2).sub(1);
  return { u: facing.x.negate().div(facing.z.max(0.2)), v: facing.y.negate().div(facing.z.max(0.2)), height: n.w };
}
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

// Ground is textured from above, in world metres. Each layer is turned by its own
// angle so that the tiles of different layers never line up.
function layer(tile, degrees, shift = 0) {
  const c = Math.cos(degrees * Math.PI / 180), s = Math.sin(degrees * Math.PI / 180);
  // Leaning on height as well keeps steep faces from smearing.
  const p = positionWorld.xz.add(positionWorld.y.mul(vec2(0.45, 0.7)));
  return {
    at: vec2(p.x.mul(c).add(p.y.mul(s)), p.y.mul(c).sub(p.x.mul(s))).div(tile).add(shift),
    // Slopes along the layer's axes, as a world vector.
    slope: ({ u, v }) => vec3(u.mul(c).sub(v.mul(s)), 0, u.mul(s).add(v.mul(c))),
  };
}

// ---- Snow ----

// Snow scatters light sideways under its surface. On top of three's lighting this
// adds wrapNode, which carries light past the edge of the sunlit side, and
// glintNode: a facet's normal in view space, with its brightness in w. Both use
// the light after shadowing, so neither shows in shade.
class SnowMaterial extends MeshSSSNodeMaterial {
  static get type() { return 'SnowMaterial'; }

  constructor(parameters) {
    super(parameters);
    this.wrapNode = null;
    this.glintNode = null;
  }

  setupLightingModel(builder) {
    const model = super.setupLightingModel(builder);
    const { wrapNode, glintNode } = this;
    const direct = model.direct;
    model.direct = function (input, b) {
      direct.call(this, input, b);
      const { lightDirection, lightColor, reflectedLight } = input;
      if (wrapNode) {
        const facing = normalView.dot(lightDirection);
        const wrapped = facing.add(WRAP).div(1 + WRAP).max(0).div(1 + WRAP);
        reflectedLight.directDiffuse.addAssign(
          wrapped.sub(facing.max(0)).max(0).mul(wrapNode).mul(lightColor).mul(BRDF_Lambert({ diffuseColor })));
      }
      if (glintNode) {
        const half = lightDirection.add(positionViewDirection).normalize();
        const flash = glintNode.xyz.dot(half).abs().pow(260).mul(glintNode.w)
          .mul(smoothstep(-0.05, 0.1, normalView.dot(lightDirection)));
        reflectedLight.directSpecular.addAssign(lightColor.mul(flash));
      }
    };
    return model;
  }
}
const WRAP = 0.4;
const WRAP_TINT = vec3(0.88, 0.95, 1); // red light is absorbed first

// Sparse ice facets. Each cell of a grid on the ground holds one, facing a random
// way. Cells double in size with distance to stay a few pixels wide.
function glints(amount) {
  const away = cameraPosition.sub(positionWorld).length().toVar();
  const size = log2(away.mul(0.0055).max(0.008)).ceil().exp2();
  const p = positionWorld.xz.div(size).toVar();
  const cell = ivec2(floor(p));
  const bits = hashCell(cell, uint(77)).toVar();
  const spot = hashPair(bits), aim = hashPair(hashCell(cell, uint(78))).toVar();
  const y = aim.x.mul(2).sub(1), turn = aim.y.mul(Math.PI * 2), r = y.mul(y).oneMinus().max(0).sqrt();
  const facet = cameraViewMatrix.mul(vec4(cos(turn).mul(r), y, sin(turn).mul(r), 0)).xyz;
  const dot = smoothstep(0.15, 0.06, fract(p).sub(spot.mul(0.6).add(0.2)).length());
  return vec4(facet, dot.mul(smoothstep(45, 12, away)).mul(amount).mul(flag.noise));
}

// Loose snow seen from above: grain, drifts and broad patches, each on its own
// scale and angle, which also hides the tiling.
function looseSnow(textures, { tile = TILE.snow, near = 1, far = 1, broad = 1 } = {}) {
  const fine = layer(tile, 0), drift = layer(tile * 6.7, 37, 0.31), patch = layer(tile * 43, 71, 0.67);
  const fineRelief = reliefAt(textures.snow, fine.at);
  const driftRelief = reliefAt(textures.snow, drift.at), patchRelief = reliefAt(textures.snow, patch.at);
  const orm = texture(textures.snow.orm, fine.at);
  // 0 in scoured hollows, 1 on fresh drifts.
  const fresh = mix(0.5, driftRelief.height.mul(0.6).add(patchRelief.height.mul(0.4)), flag.noise).toVar();
  const slope = fine.slope(fineRelief).mul(near)
    .add(drift.slope(driftRelief).mul(far)).add(patch.slope(patchRelief).mul(broad)).toVar();
  return {
    color: colorAt(textures.snow, fine.at).rgb.mul(mix(vec3(0.84, 0.91, 0.98), vec3(1.03, 1.02, 1), smoothstep(0.25, 0.7, fresh))),
    slope,
    roughness: orm.g.sub(smoothstep(0.55, 0.3, fresh).mul(0.18)),
    ao: orm.r.mul(smoothstep(0.1, 0.62, fresh).mul(0.35).add(0.65)), // drifts shade their hollows
    height: fineRelief.height,
    fresh,
  };
}

// How much a surface faces up out of the snow line, with a ragged edge. Uses the
// world normal, so it holds for any rotation. 1 is covered.
function settled(textures, from = 0.6, ragged = 0.3) {
  const p = positionWorld;
  const edge = blotch(textures.snow, p.xz.add(vec2(p.y.mul(0.7), p.y.mul(0.4))).div(1.7)).sub(0.5);
  return smoothstep(-0.05, 0.05, normalWorldGeometry.y.add(edge.mul(ragged)).sub(from)).toVar();
}

function setSnow(material, snow) {
  material.colorNode = snow.color;
  material.normalNode = applySlope(snow.slope);
  material.roughnessNode = roughnessOf(snow.roughness);
  material.aoNode = aoOf(snow.ao);
  material.wrapNode = WRAP_TINT.mul(material.aoNode).mul(flag.sss);
  material.glintNode = glints(1);
  return material;
}

// Light coming through from behind, for banks and caps. `sun` looks up the shadow
// nearer the sun, so a bank doesn't shade its own glow. `thin` is how little snow
// the light has to cross, 0 to 1.
function setGlow(material, sun, thin) {
  // Only the side facing away from the sun has light arriving from within.
  const behind = smoothstep(0.1, -0.3, normalWorldGeometry.dot(sun.direction));
  material.thicknessColorNode = vec3(0.7, 0.87, 1).mul(behind).mul(thin).mul(flag.sss);
  material.thicknessDistortionNode = float(0.35);
  material.thicknessAmbientNode = float(0.15);
  material.thicknessPowerNode = float(3);
  material.thicknessScaleNode = float(1);
  material.thicknessAttenuationNode = float(0.22);
  material.receivedShadowPositionNode = positionWorld.add(sun.direction.mul(1.2));
  return material;
}

// ---- Road ----

export const RUT = { half: 0.78, width: 0.22, depth: 0.034 };

// Packed snow with polished wheel ruts. Takes the road's own uvs (metres across,
// metres along) and its `line` attribute: the driving line's offset, then the
// cosine and sine of the heading.
function createRoad(textures) {
  const line = attribute('line', 'vec3');
  const at = uv();
  const across = at.x, along = at.y;
  const near = vec2(across, along).div(TILE.packedSnow);
  const wide = vec2(across.mul(0.8).add(along.mul(0.6)), along.mul(0.8).sub(across.mul(0.6))).div(TILE.packedSnow * 4.3);
  const relief = reliefAt(textures.packedSnow, near), broad = reliefAt(textures.packedSnow, wide);
  const packed = colorAt(textures.packedSnow, near), orm = texture(textures.packedSnow.orm, near);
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
  const u = relief.u.mul(calm).add(broad.u.mul(0.8).add(broad.v.mul(-0.6)).mul(0.6))
    .add(slopeAcross.mul(RUT.depth / RUT.width));
  const v = relief.v.mul(calm).add(broad.u.mul(0.6).add(broad.v.mul(0.8)).mul(0.6));
  // Across the road is (cos, 0, -sin) in the world, along it is (sin, 0, cos).
  material.normalNode = applySlope(vec3(
    u.mul(line.y).add(v.mul(line.z)), 0, v.mul(line.y).sub(u.mul(line.z))));
  material.wrapNode = WRAP_TINT.mul(ice.mul(0.6).oneMinus()).mul(flag.sss);
  material.glintNode = glints(ice.oneMinus().mul(0.5));
  return material;
}

// ---- Lake ----

// Clear dark ice under patches of blown snow. `layers` holds the nodes the lake's
// reflection needs: the snow cover (0 to 1), the ice's slope and its cracks.
function createIce(textures) {
  const shallow = layer(TILE.ice, 12), broad = layer(TILE.ice * 4.7, 58, 0.4);
  const drift = layer(31, 24, 0.2), dust = layer(TILE.snow, 0);
  const surface = colorAt(textures.ice, shallow.at), wide = colorAt(textures.ice, broad.at);
  const orm = texture(textures.ice.orm, shallow.at);
  const relief = reliefAt(textures.ice, shallow.at);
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
  const slope = shallow.slope(relief).mul(0.7).toVar();

  const material = new SnowMaterial({ name: 'ice' });
  const water = mix(
    surface.rgb.mul(0.6).add(wide.rgb.mul(0.4)).add(vec3(0.07, 0.13, 0.16).mul(buried)), vec3(0.6, 0.76, 0.84), cracks.mul(0.75));
  material.colorNode = mix(water, vec3(0.84, 0.9, 0.95), snow.mul(0.92));
  material.roughnessNode = roughnessOf(mix(orm.g, 0.88, snow));
  material.aoNode = aoOf(orm.r);
  material.normalNode = applySlope(mix(slope, dust.slope(snowRelief).mul(0.7), snow));
  material.wrapNode = WRAP_TINT.mul(snow).mul(flag.sss);
  material.glintNode = glints(snow);
  material.layers = { snow, slope, cracks };
  return material;
}

// ---- Structures ----

// A built surface with uvs in metres, and snow lying on whatever faces up.
function createStructure(textures, name, { tint = null } = {}) {
  const set = textures[name];
  const at = uv();
  const base = colorAt(set, at.div(TILE[name]));
  const relief = reliefAt(set, at.div(TILE[name]));
  const orm = texture(set.orm, at.div(TILE[name]));
  const lying = layer(TILE.snow * 0.6, 0);
  const snowRelief = reliefAt(textures.snow, lying.at);
  const cover = settled(textures);
  const bare = cover.oneMinus();

  const material = new SnowMaterial({ name });
  // Alpha is where the tint applies. material.color works as usual, so a clone can
  // be another colour.
  material.colorNode = mix(
    tint === null ? base.rgb : base.rgb.mul(mix(vec3(1), materialColor.rgb, base.a)), vec3(0.87, 0.92, 0.97), cover);
  if (tint !== null) material.color.set(tint);
  material.roughnessNode = roughnessOf(mix(orm.g, 0.86, cover));
  material.metalnessNode = orm.b.mul(bare);
  material.aoNode = aoOf(mix(orm.r, 1, cover));
  material.normalNode = applyUvSlope(
    relief.u.mul(bare), relief.v.mul(bare), at, lying.slope(snowRelief).mul(cover).mul(0.8));
  material.wrapNode = WRAP_TINT.mul(cover).mul(flag.sss);
  return material;
}

// Needles: dark, streaked, letting a little light through, white on top.
function createFoliage(textures) {
  const material = new SnowMaterial({ name: 'foliage', side: DoubleSide });
  const p = positionWorld;
  const at = vec2(p.x.add(p.z.mul(0.6)), p.y.mul(0.5).add(p.z.mul(0.3)));
  const relief = reliefAt(textures.bark, at.div(0.45));
  const needles = texture(textures.bark.orm, at.div(0.45));
  const stand = blotch(textures.snow, p.xz.div(29)); // varies from tree to tree
  const tuft = mix(0.5, relief.height, flag.noise).toVar();
  const cover = settled(textures, 0.55, 0.75);
  const green = mix(color(0x14261d), color(0x35503a), tuft.mul(0.7).add(stand.sub(0.5).mul(0.9)).clamp());
  material.colorNode = mix(green, vec3(0.85, 0.91, 0.97), cover);
  material.roughnessNode = roughnessOf(mix(0.72, 0.88, cover));
  material.aoNode = aoOf(needles.r);
  material.normalNode = applySlope(vec3(relief.u, relief.v, relief.u.mul(0.6)).mul(mix(1.1, 0.35, cover)));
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
  const capSnow = looseSnow(textures, { tile: 1.6, near: 0.8, far: 0.5, broad: 0 });

  return {
    ground: setSnow(named('ground'), loose),
    road: createRoad(textures),
    // `crest` is 1 along the top of a bank and 0 at its edges.
    bank: setGlow(setSnow(named('bank'), loose), sun,
      crest.pow(2).mul(mix(0.6, 1.4, loose.height))),
    snowCap: setGlow(setSnow(named('snowCap'), capSnow), sun, float(0.5)),
    ice: createIce(textures),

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
    lights: new MeshStandardNodeMaterial(
      { name: 'lights', color: 0xfff4dc, roughness: 0.2, emissive: 0xffe9c0, emissiveIntensity: 1.2 }),
    tail: new MeshStandardNodeMaterial(
      { name: 'tail', color: 0x7a0d0d, roughness: 0.3, emissive: 0xff1a10, emissiveIntensity: 0.5 }),
    ghost: createGhost(),
  };
}
