// PBR texture sets, drawn on the GPU at startup.
//
// Each set starts as a height field in metres plus three masks. A second pass
// reads that back to make the colour, normal and occlusion maps, so all of them
// line up. Every noise frequency is a whole number per tile, so every map tiles.

import {
  FloatType,
  LinearMipmapLinearFilter,
  NearestFilter,
  NoBlending,
  NoColorSpace,
  NodeMaterial,
  QuadMesh,
  RenderTarget,
  RepeatWrapping,
  SRGBColorSpace,
} from 'three/webgpu';
import {
  color, float, floor, fract, ivec2, max, min, mix, mrt, screenCoordinate, smoothstep, textureLoad, uint, vec2, vec3, vec4,
} from 'three/tsl';
import { fbm, hashCell, hashPair, ridged, voronoi, wrapCell } from './tslNoise.js';

export const TEXTURE_SIZE = 1024;

// Metres across one tile of each set. Structure uvs are in metres.
export const TILE = {
  snow: 3, packedSnow: 3, ice: 9, timber: 1.5, bark: 1, stone: 2, roofing: 2, paintedMetal: 1.5,
};

// Noise with fx by fy cells per tile. p runs from 0 to 1 across the tile.
const clouds = (p, fx, fy, seed, octaves) => fbm(p.mul(vec2(fx, fy)), ivec2(fx, fy), seed, octaves);
const crests = (p, fx, fy, seed, octaves) => ridged(p.mul(vec2(fx, fy)), ivec2(fx, fy), seed, octaves);
const cells = (p, fx, fy, seed, jitter = 1) => voronoi(p.mul(vec2(fx, fy)), ivec2(fx, fy), uint(seed), float(jitter));
// Two random numbers for cell (x, y), repeating every nx, ny cells.
const pick = (x, y, nx, ny, seed) => hashPair(hashCell(wrapCell(ivec2(x, y), ivec2(nx, ny)), uint(seed)));

// height(p) gives vec4(height in metres, and three masks to pass on to shade).
// shade(s, p, ao) gives {color, roughness, metalness, alpha}; alpha is a spare
// channel in the colour map.
const SETS = {
  // Wind-worked powder: soft lumps, thin crust ridges, grains.
  snow: {
    height(p) {
      const warp = vec2(clouds(p, 3, 3, 11, 2), clouds(p, 3, 3, 21, 2)).mul(0.09).toVar();
      const q = p.add(warp);
      const lumps = clouds(q, 4, 4, 31, 4).toVar();
      const crust = crests(q, 3, 8, 41, 3).toVar();
      const grain = clouds(p, 128, 128, 51, 2).toVar();
      return vec4(lumps.mul(0.034).add(crust.mul(0.02)).add(grain.mul(0.0011)), lumps, crust, grain);
    },
    shade(s) {
      const hollow = smoothstep(-0.5, 0.35, s.y);
      return {
        color: mix(color(0xd3e0ee), color(0xf4f6f8), hollow).mul(s.w.mul(0.05).add(0.98)),
        roughness: mix(0.92, 0.66, s.z.mul(0.7)).add(s.w.mul(0.08)),
      };
    },
  },

  // Snow driven flat: scrapes along v, broken lumps, pressed-in grit.
  packedSnow: {
    height(p) {
      const warp = vec2(clouds(p, 4, 5, 111, 3), clouds(p, 4, 5, 116, 2)).mul(0.035).toVar();
      const scrape = clouds(p.add(warp), 38, 7, 121, 4).toVar();
      const pressed = clouds(p.add(warp), 5, 4, 131, 5).toVar();
      // Lumps gather in drifts rather than lying evenly.
      const lump = smoothstep(0.26, 0.5, clouds(p, 26, 26, 141, 4).add(pressed.mul(0.35)))
        .mul(smoothstep(-0.1, 0.35, clouds(p, 5, 5, 146, 2))).toVar();
      return vec4(
        pressed.mul(0.02).add(scrape.mul(0.0055)).add(lump.mul(0.01)).add(clouds(p, 150, 150, 151, 1).mul(0.0007)),
        pressed, scrape, lump);
    },
    shade(s) {
      const worn = smoothstep(-0.45, 0.45, s.y.add(s.z.mul(0.5)));
      return {
        color: mix(color(0xa9bed4), color(0xe4ebf2), worn).mul(mix(1, 1.06, s.w)),
        roughness: mix(0.44, 0.74, worn).add(s.w.mul(0.15)),
      };
    },
  },

  // Dark lake ice with clouded patches. Alpha is the crack pattern, left out of the
  // colour so that the material can place it at any depth.
  ice: {
    height(p) {
      const bend = vec2(clouds(p, 5, 5, 211, 3), clouds(p, 5, 5, 221, 3)).toVar();
      const wide = cells(p.add(bend.mul(0.05)), 4, 4, 231).toVar();
      const fine = cells(p.add(bend.mul(0.03)), 13, 13, 241).toVar();
      // Cracks fade in and out along their length.
      const alive = smoothstep(-0.25, 0.3, clouds(p, 7, 7, 251, 2));
      const line = (cell, width) => smoothstep(width, 0, cell.y.sub(cell.x));
      const crack = max(line(wide, 0.016).mul(alive.mul(0.7).add(0.3)), line(fine, 0.03).mul(alive.pow(3)).mul(0.6)).toVar();
      const cloud = smoothstep(-0.25, 0.6, clouds(p.add(bend.mul(0.04)), 4, 4, 261, 5)).toVar();
      const swell = clouds(p, 6, 6, 271, 3);
      return vec4(swell.mul(0.01).sub(crack.mul(0.004)), crack, cloud, swell);
    },
    shade(s) {
      return {
        color: mix(color(0x0f3448), color(0x5f94ab), s.z.mul(0.75)),
        roughness: float(0.07).add(s.z.mul(0.16)).add(s.y.mul(0.3)),
        alpha: s.y,
      };
    },
  },

  // Weathered boards running along u, six to a tile.
  timber: {
    height(p) {
      const rows = 6;
      const v = p.y.mul(rows).toVar();
      const row = floor(v);
      const board = pick(row, 0, rows, 1, 311).toVar();
      const edge = min(fract(v), fract(v).oneMinus()).toVar(); // 0 at a board's edge
      const butt = fract(p.x.sub(board.x)).toVar(); // one joint per board
      const end = min(butt, butt.oneMinus()).mul(rows).toVar();
      const knot = cells(p, 5, rows, 321, 0.7).toVar();
      const eye = smoothstep(0.42, 0.05, knot.x).mul(knot.z.greaterThan(0.86).select(1, 0)).toVar();
      const g = vec2(p.x.add(board.y), p.y.add(clouds(p, 3, 6, 331, 2).mul(0.014)).add(eye.mul(0.02))).toVar();
      const grain = clouds(g, 5, 84, 341, 3).toVar();
      const split = smoothstep(0.83, 1, crests(g, 4, 36, 351, 1)).toVar();
      const groove = smoothstep(0.045, 0.015, min(edge, end)).toVar();
      const rounded = smoothstep(0, 0.12, edge);
      return vec4(
        rounded.mul(0.0035).add(board.y.mul(0.003)).add(grain.mul(0.0011)).sub(split.mul(0.0022)).sub(groove.mul(0.012)),
        grain, max(groove, split.mul(0.7)), board.y.mul(0.5).add(eye.mul(0.5)));
    },
    shade(s, p, ao) {
      const eye = smoothstep(0.55, 0.9, s.w);
      const wood = mix(color(0x51402f), color(0x937a5d), s.y.mul(0.75).add(0.5).clamp())
        .mul(s.w.min(0.5).mul(0.9).add(0.72));
      const weathered = mix(wood, color(0x84827f), smoothstep(-0.2, 0.7, clouds(p, 3, 4, 361, 3)).mul(0.4).add(0.45));
      return {
        color: mix(weathered, color(0x2a1c13), max(s.z.mul(0.85), eye.mul(0.7))).mul(ao.mul(0.25).add(0.75)),
        roughness: mix(0.74, 0.9, s.y.mul(0.5).add(0.5)).add(s.z.mul(0.06)),
      };
    },
  },

  // Pine bark: scaly plates split by furrows that run up the trunk (v).
  bark: {
    height(p) {
      const q = p.add(vec2(clouds(p, 6, 4, 411, 4).mul(0.045), clouds(p, 4, 4, 416, 2).mul(0.03))).toVar();
      const furrow = smoothstep(0.62, 0.95, crests(q, 8, 2, 421, 2)).toVar();
      const crossing = smoothstep(0.86, 1, crests(q, 5, 9, 426, 1)).mul(0.55);
      const ridge = max(furrow, crossing).oneMinus().toVar();
      const flake = clouds(q, 22, 9, 431, 5).toVar();
      return vec4(ridge.mul(0.013).add(flake.mul(0.005)), ridge, flake, clouds(q, 9, 5, 441, 3));
    },
    shade(s, p, ao) {
      const plate = mix(color(0x4d4037), color(0x857465), s.w.mul(0.7).add(s.z.mul(0.7)).add(0.45).clamp());
      return {
        color: mix(color(0x2a201a), plate, s.y).mul(ao.mul(0.25).add(0.75)),
        roughness: mix(0.95, 0.82, s.y),
      };
    },
  },

  // Dry stone wall: courses of uneven blocks, hand laid.
  stone: {
    height(p) {
      const rows = 9, across = 5;
      const q = p.add(vec2(clouds(p, 6, 6, 521, 3), clouds(p, 5, 6, 531, 3)).mul(vec2(0.03, 0.022))).toVar();
      const v = q.y.mul(rows).toVar();
      const row = floor(v).toVar();
      const u = q.x.mul(across).add(pick(row, 0, rows, 1, 511).x.mul(4)).toVar();
      const block = floor(u).toVar();
      const joint = x => pick(x, row, across, rows, 541).x.sub(0.5).mul(0.55).toVar();
      // Each joint is moved a little, so blocks come out long or short.
      const f = fract(u);
      const start = joint(block), stop = joint(block.add(1)).add(1);
      const left = f.lessThan(start), right = f.greaterThan(stop);
      const own = block.sub(left.select(1, 0)).add(right.select(1, 0)).toVar();
      const from = joint(own).add(own), to = joint(own.add(1)).add(own).add(1);
      const side = min(u.sub(from), to.sub(u)).mul(rows / across).toVar();
      const bed = min(fract(v), fract(v).oneMinus()).toVar();
      const tone = pick(own, row, across, rows, 551).toVar();
      // Rounded corners: the two edges close in on each other.
      const inside = float(0.2).sub(vec2(float(0.2).sub(side).max(0), float(0.2).sub(bed).max(0)).length()).toVar();
      const face = smoothstep(0.015, 0.16, inside).toVar();
      const rough = clouds(p, 9, 9, 561, 6).toVar();
      return vec4(face.mul(tone.y.mul(0.018).add(0.026)).add(rough.mul(face.mul(0.011).add(0.003))), face, tone.x, rough);
    },
    shade(s, p, ao) {
      const tone = mix(color(0x5b6068), color(0x96928a), s.z.mul(0.8).add(s.w.mul(0.5)).clamp());
      const lichen = smoothstep(0.25, 0.6, clouds(p, 9, 9, 571, 4));
      return {
        color: mix(color(0x2f3236), mix(tone, color(0x8d9080), lichen.mul(0.5)), s.y).mul(ao.mul(0.25).add(0.75)),
        roughness: mix(0.96, 0.8, s.y).add(s.w.mul(0.1)),
      };
    },
  },

  // Slates in overlapping rows. v runs up the roof.
  roofing: {
    height(p) {
      const rows = 8, across = 8;
      const v = p.y.mul(rows).toVar();
      const row = floor(v);
      const up = fract(v).toVar(); // 0 at a slate's lower edge
      const shift = pick(row, 0, rows, 1, 611).x.mul(0.3).add(row.mod(2).mul(0.5));
      const u = p.x.mul(across).add(shift).toVar();
      const slate = pick(floor(u), row, across, rows, 621).toVar();
      const side = min(fract(u), fract(u).oneMinus());
      const lower = up.sub(slate.y.mul(0.05)).toVar();
      const gap = max(smoothstep(0.03, 0.008, side), smoothstep(0.03, 0, lower)).toVar();
      const layers = clouds(p.add(slate.mul(vec2(0, 1))), 10, 14, 631, 4).toVar();
      return vec4(
        lower.oneMinus().mul(0.016).add(slate.x.mul(0.004)).add(layers.mul(0.0024)).sub(gap.mul(0.012)),
        slate.x, gap, layers);
    },
    shade(s, p, ao) {
      const slate = mix(color(0x363d48), color(0x69696d), s.y).mul(s.w.mul(0.3).add(1));
      return {
        color: mix(slate, color(0x14171b), s.z.mul(0.9)).mul(ao.mul(0.25).add(0.75)),
        roughness: mix(0.52, 0.72, s.w.mul(0.5).add(0.5)).add(s.z.mul(0.2)),
      };
    },
  },

  // Pale paint, tinted by the material. Alpha is where paint is left; below it
  // are bare steel and rust.
  paintedMetal: {
    height(p) {
      const wear = clouds(p, 5, 5, 711, 6).toVar();
      const paint = smoothstep(0.5, 0.44, wear).toVar();
      const peel = clouds(p, 110, 110, 721, 1).toVar();
      const scratch = smoothstep(0.93, 1, crests(p.add(clouds(p, 2, 2, 731, 2).mul(0.05)), 3, 26, 741, 1))
        .mul(smoothstep(0.1, 0.5, clouds(p, 6, 6, 751, 2))).toVar();
      return vec4(paint.mul(0.0009).add(peel.mul(0.00012)).sub(scratch.mul(0.0004)), paint, scratch, wear);
    },
    shade(s, p) {
      const rust = smoothstep(-0.35, 0.3, clouds(p, 14, 14, 761, 4)).toVar();
      const bare = mix(color(0x8d9095), color(0x6b3a1f), rust);
      const paint = s.y.mul(s.z.mul(0.8).oneMinus()).toVar();
      const streak = clouds(p, 24, 2, 771, 3);
      return {
        color: mix(bare, vec3(streak.mul(0.09).add(0.86)), paint),
        roughness: mix(mix(0.38, 0.9, rust), streak.mul(0.12).add(0.36), paint),
        metalness: paint.oneMinus().mul(rust.oneMinus()),
        alpha: paint,
      };
    },
  },
};

function drawSet(renderer, { height, shade }, tile) {
  const texel = tile / TEXTURE_SIZE; // metres
  const p = screenCoordinate.xy.div(TEXTURE_SIZE);
  const quad = new QuadMesh();
  const draw = (target, node) => {
    const material = new NodeMaterial();
    material.blending = NoBlending;
    material.depthTest = material.depthWrite = false;
    material.fragmentNode = node;
    quad.material = material;
    renderer.setRenderTarget(target);
    quad.render(renderer);
    material.dispose();
  };

  const field = new RenderTarget(TEXTURE_SIZE, TEXTURE_SIZE, {
    type: FloatType, colorSpace: NoColorSpace, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false,
  });
  draw(field, height(p));

  const at = ivec2(screenCoordinate.xy);
  const load = (x, y) => textureLoad(field.texture, at.add(ivec2(x, y)).bitAnd(TEXTURE_SIZE - 1));
  const here = load(0, 0).toVar();
  const slope = vec2(load(1, 0).x.sub(load(-1, 0).x), load(0, 1).x.sub(load(0, -1).x)).div(2 * texel);

  // Occlusion: how far the surroundings rise above this point, at three distances.
  let rise = float(0);
  const reach = [3, 9, 24];
  for (const [ring, r] of reach.entries()) {
    for (let k = 0; k < 8; k++) {
      const angle = (k + ring / 3) * Math.PI / 4;
      const x = Math.round(Math.cos(angle) * r), y = Math.round(Math.sin(angle) * r);
      const climb = load(x, y).x.sub(here.x).div(Math.hypot(x, y) * texel).max(0).toVar();
      rise = rise.add(climb.div(climb.mul(climb).add(1).sqrt()));
    }
  }
  const ao = rise.div(8 * reach.length).mul(1.7).oneMinus().clamp(0.15, 1).toVar();

  const { color: rgb, roughness, metalness = float(0), alpha = float(1) } = shade(here, p, ao);
  const maps = new RenderTarget(TEXTURE_SIZE, TEXTURE_SIZE, {
    count: 3, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter,
    wrapS: RepeatWrapping, wrapT: RepeatWrapping,
  });
  const names = ['color', 'normal', 'orm'];
  maps.textures.forEach((map, i) => {
    map.name = names[i];
    map.colorSpace = i === 0 ? SRGBColorSpace : NoColorSpace;
    // Ground is mostly seen edge-on. Its normals need the sharpness, the rest doesn't.
    map.anisotropy = names[i] === 'normal' ? 4 : 2;
  });
  draw(maps, mrt({
    color: vec4(rgb.clamp(), alpha),
    // Alpha is the first mask, which is -1 to 1 in most sets.
    normal: vec4(vec3(slope.negate(), 1).normalize().mul(0.5).add(0.5), here.y.mul(0.5).add(0.5).clamp()),
    orm: vec4(ao, roughness.clamp(0.03, 1), metalness, 1),
  }));

  field.dispose();
  return Object.fromEntries(maps.textures.map(map => [map.name, map]));
}

// Resolves to {snow, packedSnow, ice, timber, bark, stone, roofing, paintedMetal},
// each {color, normal, orm}: orm holds occlusion, roughness and metalness.
//
// +x and +y in the normal maps are +u and +v. The normal map's alpha is the set's
// first mask, for snow and packedSnow a height from 0 to 1.
export async function generateTextures(renderer) {
  const sets = {};
  const previous = renderer.getRenderTarget();
  for (const [name, set] of Object.entries(SETS)) {
    try {
      sets[name] = drawSet(renderer, set, TILE[name]);
    } finally {
      renderer.setRenderTarget(previous);
    }
    for (const [kind, map] of Object.entries(sets[name])) map.name = `${name} ${kind}`;
    // Lets the page breathe between sets, so it can still show a way out.
    await new Promise(resolve => setTimeout(resolve));
  }
  return sets;
}
