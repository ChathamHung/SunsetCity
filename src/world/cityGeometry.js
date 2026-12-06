// SUNSET CITY — procedural city geometry.
//
// CityGeo owns every static MeshBuilder bucket plus the collision / map data
// that is derived while building. city.js creates the textures + materials and
// hands them over; the landmark builders in cityLandmarks.js push their
// signature structures through the helper methods on this class.
//
// Bucket -> draw call map (all meshes are merged):
//   stucco  art-deco / stucco facades (window map + emissive map)
//   glass   curtain-wall towers (glass map + emissive map)
//   shop    ground floor storefronts (shop map + emissive map)
//   detail  roofs, ledges, props, palms, containers, railings (vertex colours)
//   neon    emissive neon tubes / lamp heads / coloured bulbs (unlit basic)
//   signs   readable sign atlas quads (unlit alpha-tested)
//   hero1/2 two hero rooftop signs (high-res unlit)
//   bill1/2 roadside billboards (high-res unlit)
//   glow    additive light halos + lamp pools (one shared material)
//   terrain island ground + block lots
//   road    asphalt
//   pave    sidewalks / boardwalks / plazas / pier deck
//   marks   lane paint, crosswalks, pier plank seams
import * as THREE from 'three';
import {
  MeshBuilder, buildMesh, rgb, addBox, addQuad, addTri, addGroundQuad, addPrism,
  chamferPts, addCylinder, addDisc, addRing, addVerticalRing, addGableRoof,
  addFlatPolyFan, starPoints,
} from './meshBuilder.js';
import {
  GRID_LINES, ROAD_HALF, ROAD_WIDTH, SIDEWALK_W, CURB_EDGE, BUILD_INSET,
  LAND_EDGE, BEACH_EDGE, PARK, PIER, PIER_RECT, PAL, LANDMARKS,
  PLAYER_SPAWN, VEHICLE_SPAWN, COLLECTIBLE_SPOTS,
  makeBlocks, zoneAt, isParkland, isBeach, rectOverlapsCircle,
} from './cityData.js';
import { TAU, clamp } from '../core/utils.js';
import { isBreakablePropAt } from '../data/breakableProps.js';

// Sign atlas layout (city.js paints the canvas using the same 4x6 grid).
// Visual pier deck height. PIER.y (0.18) stays the gameplay heightAt value;
// the visible boardwalk sits at 0.08 so the (always y=0) player model does not
// sink ankle-deep into the planks.
export const PIER_DECK_Y = 0.08;

export const SIGN_ATLAS_COLS = 4;
export const SIGN_ATLAS_ROWS = 6;
export const SIGN_CELL = {
  HOTEL: 0, MOTEL: 1, LIQUOR: 2, PAWN: 3,
  VICE: 4, GUNS: 5, PARK: 6, BEACH: 7,
  PIER: 8, DINER: 9, CASINO: 10, TATTOO: 11,
  ARENA: 12, REPO: 13, ARCADE: 14, BUS: 15,
  GARAGE: 16, HOSPITAL: 17, POLICE: 18, SAFEHOUSE: 19,
  ARROW: 20, CHEVRON: 21, OPEN: 22, DOCKS: 23,
};
export const SIGN_CELL_LABELS = [
  'HOTEL', 'MOTEL', 'LIQUOR', 'PAWN',
  'VICE', 'GUNS', 'PARK', 'BEACH',
  'PIER', 'DINER', 'CASINO', 'TATTOO',
  'ARENA', 'REPO', 'ARCADE', 'BUS',
  'GARAGE', 'HOSPITAL', 'POLICE', 'SAFEHOUSE',
  'ARROW', 'CHEVRON', 'OPEN', 'DOCKS',
];

export function signCellUV(index) {
  const col = index % SIGN_ATLAS_COLS;
  const row = Math.floor(index / SIGN_ATLAS_COLS);
  const cw = 1 / SIGN_ATLAS_COLS;
  const ch = 1 / SIGN_ATLAS_ROWS;
  const pad = 0.004;
  return {
    u0: col * cw + pad,
    u1: (col + 1) * cw - pad,
    v0: 1 - (row + 1) * ch + pad, // bottom
    v1: 1 - row * ch - pad,       // top
  };
}

// Corners for a wall-mounted quad. facing: 'px'|'nx'|'pz'|'nz'.
// Returns [bottomLeft, bottomRight, topRight, topLeft] as seen from outside.
export function faceCorners(facing, x, y, z, w, h) {
  const hw = w / 2, hh = h / 2;
  switch (facing) {
    case 'px': return [[x, y - hh, z + hw], [x, y - hh, z - hw], [x, y + hh, z - hw], [x, y + hh, z + hw]];
    case 'nx': return [[x, y - hh, z - hw], [x, y - hh, z + hw], [x, y + hh, z + hw], [x, y + hh, z - hw]];
    case 'pz': return [[x - hw, y - hh, z], [x + hw, y - hh, z], [x + hw, y + hh, z], [x - hw, y + hh, z]];
    default: return [[x + hw, y - hh, z], [x - hw, y - hh, z], [x - hw, y + hh, z], [x + hw, y + hh, z]];
  }
}

function faceNormalOffset(facing) {
  switch (facing) {
    case 'px': return [1, 0, 0];
    case 'nx': return [-1, 0, 0];
    case 'pz': return [0, 0, 1];
    default: return [0, 0, -1];
  }
}

function shade(c, f) {
  return [clamp(c[0] * f, 0, 1), clamp(c[1] * f, 0, 1), clamp(c[2] * f, 0, 1)];
}

const _tmpCol = new Map();
function tint(hex, f = 1) {
  const key = hex * 1000 + Math.round(f * 100);
  let c = _tmpCol.get(key);
  if (!c) { c = shade(rgb(hex), f); _tmpCol.set(key, c); }
  return c;
}

const ROOFS = PAL.roof;
const CONCRETE = PAL.concrete;
const ACCENTS = PAL.accents;

// ---------------------------------------------------------------------------
export class CityGeo {
  constructor(rng, mats, reserved) {
    this.rng = rng;
    this.mats = mats;
    this.reserved = reserved; // [{x,z,r}]
    this.root = new THREE.Group();
    this.root.name = 'SUNSET CITY';

    const mb = (n) => new MeshBuilder(n);
    this.b = {
      stucco: mb('stucco'), glass: mb('glass'), shop: mb('shop'),
      detail: mb('detail'), neon: mb('neon'),
      signs: mb('signs'), hero1: mb('hero1'), hero2: mb('hero2'),
      bill1: mb('bill1'), bill2: mb('bill2'), glow: mb('glow'),
      terrain: mb('terrain'), road: mb('road'), pave: mb('pave'), marks: mb('marks'),
      ferrisFrame: mb('ferrisFrame'), ferrisLights: mb('ferrisLights'),
    };

    this.colliders = [];
    this.circles = [];
    this.buildings = [];
    this.mapBlocks = [];
    this.animated = [];
    this.triangles = 0;

    // material keys created by city.js
    this._staticKeys = [
      ['terrain', false, true], ['road', false, true], ['pave', false, true],
      ['marks', false, true], ['detail', true, true], ['stucco', true, true],
      ['glass', true, true], ['shop', true, true], ['neon', false, false],
      ['signs', false, false], ['hero1', false, false], ['hero2', false, false],
      ['bill1', false, false], ['bill2', false, false], ['glow', false, false],
    ];
  }

  // --- random helpers ------------------------------------------------------
  r(a = 0, b = 1) { return a + (b - a) * this.rng.next(); }
  i(a, b) { return Math.floor(a + (b - a + 1) * this.rng.next()); }
  chance(p) { return this.rng.next() < p; }
  pick(arr) { return arr[Math.floor(this.rng.next() * arr.length)]; }
  shadeColor(c, f) { return shade(c, f); }

  // --- data helpers --------------------------------------------------------
  addCollider(minX, maxX, minZ, maxZ, height, kind) {
    this.colliders.push({
      minX: Math.round(minX * 100) / 100, maxX: Math.round(maxX * 100) / 100,
      minZ: Math.round(minZ * 100) / 100, maxZ: Math.round(maxZ * 100) / 100,
      height: Math.round(height * 100) / 100, kind: kind || 'building',
    });
  }

  addBoxCollider(cx, cz, w, d, height, kind) {
    this.addCollider(cx - w / 2, cx + w / 2, cz - d / 2, cz + d / 2, height, kind);
  }

  addCircle(x, z, r) {
    this.circles.push({ x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, r: Math.round(r * 100) / 100 });
  }

  addBuildingRecord(cx, cz, w, d, h) {
    this.buildings.push({
      x: Math.round(cx * 10) / 10, z: Math.round(cz * 10) / 10,
      w: Math.round(w * 10) / 10, d: Math.round(d * 10) / 10, h: Math.round(h * 10) / 10,
    });
  }

  addMapBlock(cx, cz, w, d) {
    this.mapBlocks.push({ x: Math.round(cx * 10) / 10, z: Math.round(cz * 10) / 10, w: Math.round(w * 10) / 10, d: Math.round(d * 10) / 10 });
  }

  // True when an axis-aligned rect is clear of every landmark reserved circle.
  isReservedClear(cx, cz, w, d, extra = 0) {
    for (let i = 0; i < this.reserved.length; i++) {
      const c = this.reserved[i];
      if (rectOverlapsCircle(cx, cz, w, d, c.x, c.z, c.r + extra)) return false;
    }
    return true;
  }

  // --- drawing primitives bound to buckets --------------------------------
  dBox(cx, y0, cz, w, h, d, colorHex, opts = {}) {
    addBox(this.b.detail, cx, y0, cz, w, h, d, tint(colorHex, opts.shade || 1), opts);
  }

  nBox(cx, y0, cz, w, h, d, colorHex) {
    addBox(this.b.neon, cx, y0, cz, w, h, d, rgb(colorHex));
  }

  glassBox(cx, y0, cz, w, h, d, colorHex) {
    addBox(this.b.glass, cx, y0, cz, w, h, d, tint(colorHex, 1));
  }

  // Ground quad into the terrain bucket (used for lots, lawns, sandbars).
  tQuad(x0, z0, x1, z1, y, colorHex, f = 1, tile = 6) {
    addGroundQuad(this.b.terrain, x0, z0, x1, z1, y, tint(colorHex, f),
      { tile, uOffset: this.r(0, 20), vOffset: this.r(0, 20) });
  }

  pQuad(x0, z0, x1, z1, y, colorHex, f = 1, tile = 3.2) {
    addGroundQuad(this.b.pave, x0, z0, x1, z1, y, tint(colorHex, f),
      { tile, uOffset: this.r(0, 20), vOffset: this.r(0, 20) });
  }

  lQuad(x0, z0, x1, z1, y, colorHex, f = 1) {
    addGroundQuad(this.b.road, x0, z0, x1, z1, y, tint(colorHex, f),
      { tile: 8, uOffset: this.r(0, 20), vOffset: this.r(0, 20) });
  }

  // Flat paint marking quad
  markQuad(x0, z0, x1, z1, y, colorHex, f = 1) {
    addGroundQuad(this.b.marks, x0, z0, x1, z1, y, tint(colorHex, f), { tile: 4 });
  }

  // --- signs / glowing things ---------------------------------------------
  signQuad(cell, x, y, z, w, h, facing) {
    const uv = signCellUV(cell);
    const [a, b, c, d] = faceCorners(facing, x, y, z, w, h);
    addQuad(this.b.signs, a, b, c, d, [1, 1, 1],
      [[uv.u0, uv.v0], [uv.u1, uv.v0], [uv.u1, uv.v1], [uv.u0, uv.v1]]);
  }

  heroSign(which, x, y, z, w, h, facing) {
    const [a, b, c, d] = faceCorners(facing, x, y, z, w, h);
    const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const bucket = which === 'city' ? this.b.hero1 : this.b.hero2;
    addQuad(bucket, a, b, c, d, [1, 1, 1], uvs);
  }

  billboardQuad(which, x, y, z, w, h, facing) {
    const [a, b, c, d] = faceCorners(facing, x, y, z, w, h);
    const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const bucket = which === 0 ? this.b.bill1 : this.b.bill2;
    addQuad(bucket, a, b, c, d, [1, 1, 1], uvs);
  }

  // Additive halo quad. The caller gives the outer size; it is pushed 0.2 m
  // off the wall so it never z-fights with the sign.
  glowQuad(x, y, z, w, h, facing, colorHex, off = 0.22) {
    const n = faceNormalOffset(facing);
    const [a, b, c, d] = faceCorners(facing, x + n[0] * off, y + n[1] * off, z + n[2] * off, w, h);
    addQuad(this.b.glow, a, b, c, d, rgb(colorHex),
      [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }

  groundGlow(x, y, z, r, colorHex) {
    // explicit 0..1 UVs: the radial glow texture is clamp-to-edge and must not
    // be tiled by world-unit UVs like the ground textures are.
    addQuad(this.b.glow,
      [x - r, y, z - r], [x - r, y, z + r], [x + r, y, z + r], [x + r, y, z - r],
      rgb(colorHex), [[0, 0], [0, 1], [1, 1], [1, 0]]);
  }

  // Neon tube frame around a wall sign.
  signFrame(x, y, z, w, h, facing, colorHex, t = 0.16) {
    const n = faceNormalOffset(facing);
    const ox = n[0] * 0.32, oz = n[2] * 0.32;
    // top & bottom
    if (facing === 'px' || facing === 'nx') {
      this.nBox(x + ox, y + h / 2 - t / 2, z, 0.12, t, w, colorHex);
      this.nBox(x + ox, y - h / 2 - t / 2, z, 0.12, t, w, colorHex);
      this.nBox(x + ox, y - h / 2, z + w / 2 - t / 2, 0.12, h, t, colorHex);
      this.nBox(x + ox, y - h / 2, z - w / 2 + t / 2, 0.12, h, t, colorHex);
    } else {
      this.nBox(x, y + h / 2 - t / 2, z + oz, w, t, 0.12, colorHex);
      this.nBox(x, y - h / 2 - t / 2, z + oz, w, t, 0.12, colorHex);
      this.nBox(x + w / 2 - t / 2, y - h / 2, z + oz, t, h, 0.12, colorHex);
      this.nBox(x - w / 2 + t / 2, y - h / 2, z + oz, t, h, 0.12, colorHex);
    }
  }

  // --- building shell helpers ---------------------------------------------
  // Facade-textured walls (stucco or glass) for an arbitrary footprint.
  walls(pts, y0, y1, colorHex, kind, uOffset, vOffset) {
    const bucket = kind === 'glass' ? this.b.glass : this.b.stucco;
    addPrism(bucket, pts, y0, y1, tint(colorHex, 1), {
      tileW: 10.8, tileH: 10.8, uOffset: uOffset || 0, vOffset: vOffset || 0,
      top: false,
    });
  }

  // Storefront band (ground floor) around a footprint.
  shopWalls(pts, y0, y1, colorHex, uOffset) {
    addPrism(this.b.shop, pts, y0, y1, tint(colorHex, 1), {
      tileW: 7.2, tileH: 3.6, uOffset: uOffset || 0, vOffset: 0, top: false,
    });
  }

  roofSlab(cx, y, cz, w, d, colorHex, f = 1) {
    addBox(this.b.detail, cx, y - 0.18, cz, w + 0.5, 0.36, d + 0.5, tint(colorHex || ROOFS[0], f), { top: true });
  }

  // Rooftop parapet (4 thin walls around the roof edge).
  parapet(cx, y, cz, w, d, colorHex, t = 0.45, h = 0.9) {
    const c = tint(colorHex || CONCRETE[0], 1);
    addBox(this.b.detail, cx, y, cz + d / 2 - t / 2, w, h, t, c);
    addBox(this.b.detail, cx, y, cz - d / 2 + t / 2, w, h, t, c);
    addBox(this.b.detail, cx - w / 2 + t / 2, y, cz, t, h, d - t * 2, c);
    addBox(this.b.detail, cx + w / 2 - t / 2, y, cz, t, h, d - t * 2, c);
  }

  roofProps(cx, y, cz, w, d, rng) {
    const n = this.i(1, 3);
    for (let k = 0; k < n; k++) {
      const bw = this.r(1.2, 3.2), bd = this.r(1.2, 2.8), bh = this.r(0.7, 1.5);
      const px = cx + this.r(-w / 2 + 2, w / 2 - 2);
      const pz = cz + this.r(-d / 2 + 2, d / 2 - 2);
      this.dBox(px, y, pz, bw, bh, bd, PAL.concrete[this.i(0, 2)], { topColor: tint(0x9fa3a7, 1) });
      // small fan / vent
      if (this.chance(0.4)) this.dBox(px, y + bh, pz, 0.5, 0.25, 0.5, 0x6d7378);
    }
  }

  waterTower(cx, y, cz, radius = 1.9, colorHex = 0x8a6a4f) {
    const legs = tint(0x5c5148, 1);
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * TAU + Math.PI / 4;
      addBox(this.b.detail, cx + Math.cos(a) * radius * 0.7, y, cz + Math.sin(a) * radius * 0.7,
        0.22, 2.6, 0.22, legs);
    }
    addCylinder(this.b.detail, cx, cz, y + 2.6, y + 5.4, radius, radius, 10, tint(colorHex, 1));
    addCylinder(this.b.detail, cx, cz, y + 5.4, y + 6.6, radius, 0.2, 10, tint(colorHex, 0.8), { top: false });
    this.addCircle(cx, cz, radius * 0.9);
  }

  antenna(cx, y, cz, h, colorHex = 0xb8bcc0) {
    this.dBox(cx - 0.15, y, cz, 0.3, h, 0.3, colorHex);
    this.nBox(cx - 0.2, y + h, cz, 0.4, 0.4, 0.4, 0xff2d95);
    this.glowQuad(cx, y + h + 0.2, cz + 0.5, 1.6, 1.6, 'pz', 0xff2d95, 0.1);
  }

  // Striped / plain awning over a shopfront.
  awning(cx, y, cz, w, facing, colA, colB, depth = 1.4) {
    const n = faceNormalOffset(facing);
    const steps = Math.max(2, Math.round(w / 2.4));
    const sw = w / steps;
    const ca = tint(colA, 1), cb = tint(colB || colA, 0.82);
    for (let i = 0; i < steps; i++) {
      const c = i % 2 === 0 ? ca : cb;
      const off = -w / 2 + sw * (i + 0.5);
      let a, b, d, e;
      if (facing === 'pz' || facing === 'nz') {
        const s = facing === 'pz' ? 1 : -1;
        const x0 = cx + off - sw / 2, x1 = cx + off + sw / 2;
        a = [x0, y, cz]; b = [x1, y, cz];
        d = [x0, y - 0.45, cz + n[2] * depth]; e = [x1, y - 0.45, cz + n[2] * depth];
        addQuad(this.b.detail, a, b, e, d, c);
        // front skirt
        addQuad(this.b.detail, d, e, [e[0], e[1] - 0.28, e[2]], [d[0], d[1] - 0.28, d[2]], tint(colB || colA, 0.7));
      } else {
        const s = facing === 'px' ? 1 : -1;
        const z0 = cz + off - sw / 2, z1 = cz + off + sw / 2;
        a = [cx, y, z1]; b = [cx, y, z0];
        d = [cx + n[0] * depth, y - 0.45, z1]; e = [cx + n[0] * depth, y - 0.45, z0];
        addQuad(this.b.detail, a, d, e, b, c);
        addQuad(this.b.detail, d, e, [e[0], e[1] - 0.28, e[2]], [d[0], d[1] - 0.28, d[2]], tint(colB || colA, 0.7));
      }
    }
  }

  // Vertical neon fins across a facade (the signature art-deco look).
  neonFins(cx, cz, w, y0, y1, facing, count, colorHex, depth = 0.35) {
    const n = faceNormalOffset(facing);
    const t = Math.max(0.12, w / (count * 7));
    for (let i = 0; i < count; i++) {
      const off = -w / 2 + (w / (count + 1)) * (i + 1);
      if (facing === 'pz' || facing === 'nz') {
        this.nBox(cx + off, y0, cz + n[2] * depth, t, y1 - y0, 0.18, colorHex);
      } else {
        this.nBox(cx + n[0] * depth, y0, cz + off, 0.18, y1 - y0, t, colorHex);
      }
    }
  }

  // Neon outline following the vertical corners of the top tier.
  neonCrown(cx, cz, w, d, y, colorHex, t = 0.22) {
    const hw = w / 2, hd = d / 2;
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      this.nBox(cx + sx * hw, y, cz + sz * hd, t, 0.9, t, colorHex);
    }
    this.nBox(cx, y + 0.9, cz - hd, w, t, t, colorHex);
    this.nBox(cx, y + 0.9, cz + hd, w, t, t, colorHex);
    this.nBox(cx - hw, y + 0.9, cz, t, t, d, colorHex);
    this.nBox(cx + hw, y + 0.9, cz, t, t, d, colorHex);
  }

  // Rooftop sign board + readable sign + neon border + halo.
  rooftopSign(cx, roofY, cz, w, h, facing, cell, accentHex, opts = {}) {
    const n = faceNormalOffset(facing);
    const boardY = roofY + (opts.stand || 0) + h / 2 + 0.3;
    // support legs
    const legY = roofY;
    if (facing === 'px' || facing === 'nx') {
      addBox(this.b.detail, cx + n[0] * 0.45, legY, cz - w * 0.3, 0.3, boardY - h / 2 - legY, 0.3, tint(0x4a4a4e, 1));
      addBox(this.b.detail, cx + n[0] * 0.45, legY, cz + w * 0.3, 0.3, boardY - h / 2 - legY, 0.3, tint(0x4a4a4e, 1));
      addBox(this.b.detail, cx + n[0] * 0.2, boardY - h / 2, cz, 0.5, h, w + 0.6, tint(0x2a2730, 1));
      this.signQuad(cell, cx + n[0] * 0.48, boardY, cz, w, h, facing);
      this.signFrame(cx + n[0] * 0.3, boardY, cz, w, h, facing, accentHex);
      this.glowQuad(cx + n[0] * 0.6, boardY, cz, w * 1.35, h * 1.8, facing, accentHex, 0.3);
    } else {
      addBox(this.b.detail, cx - w * 0.3, legY, cz + n[2] * 0.45, 0.3, boardY - h / 2 - legY, 0.3, tint(0x4a4a4e, 1));
      addBox(this.b.detail, cx + w * 0.3, legY, cz + n[2] * 0.45, 0.3, boardY - h / 2 - legY, 0.3, tint(0x4a4a4e, 1));
      addBox(this.b.detail, cx, boardY - h / 2, cz + n[2] * 0.2, w + 0.6, h, 0.5, tint(0x2a2730, 1));
      this.signQuad(cell, cx, boardY, cz + n[2] * 0.48, w, h, facing);
      this.signFrame(cx, boardY, cz + n[2] * 0.3, w, h, facing, accentHex);
      this.glowQuad(cx, boardY, cz + n[2] * 0.6, w * 1.35, h * 1.8, facing, accentHex, 0.3);
    }
    return boardY;
  }

  // -------------------------------------------------------------------------
  // Terrain: island ground grid + shore skirt + sandbars
  // -------------------------------------------------------------------------
  buildTerrain() {
    const n = 79;
    const cell = (LAND_EDGE * 2) / n;
    const sandC = rgb(0xe8cf9e);
    for (let gx = 0; gx < n; gx++) {
      const x0 = -LAND_EDGE + gx * cell;
      const x1 = x0 + cell;
      for (let gz = 0; gz < n; gz++) {
        const z0 = -LAND_EDGE + gz * cell;
        const z1 = z0 + cell;
        const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
        let c;
        if (isBeach(mx, mz)) {
          // wet sand near the waterline, dry sand inland
          const edgeDist = Math.min(LAND_EDGE - Math.abs(mx), LAND_EDGE - Math.abs(mz));
          const f = 1 - clamp((edgeDist - 5) / 40, 0, 1) * 0.28;
          c = shade(rgb(this.pick(PAL.sand)), f * this.r(0.96, 1.04));
        } else if (isParkland(mx, mz)) {
          c = shade(rgb(this.pick(PAL.grass)), this.r(0.94, 1.06));
        } else {
          const urban = this.pick([0x8f8a80, 0x968f83, 0x8a857b, 0xa0988a]);
          c = shade(rgb(urban), this.r(0.93, 1.05));
        }
        addGroundQuad(this.b.terrain, x0, z0, x1, z1, 0, c,
          { tile: 5, uOffset: this.r(0, 12), vOffset: this.r(0, 12) });
      }
    }

    // Shore skirt: irregular quads stepping from the land edge down below the
    // waterline. Purely visual — isWater() is authoritative for gameplay.
    const wet = rgb(0xb9a072);
    const sand = rgb(0xdfc48c);
    const edge = (ax, az, bx, bz, ox, oz) => {
      const len = Math.hypot(bx - ax, bz - az);
      const steps = Math.max(3, Math.round(len / 22));
      for (let i = 0; i < steps; i++) {
        const t0 = i / steps, t1 = (i + 1) / steps;
        const ax0 = ax + (bx - ax) * t0, az0 = az + (bz - az) * t0;
        const ax1 = ax + (bx - ax) * t1, az1 = az + (bz - az) * t1;
        const w0 = 4 + 3 * Math.sin(t0 * 41 + 1.7) + 2.4 * Math.sin(t0 * 13 + 0.4);
        const w1 = 4 + 3 * Math.sin(t1 * 41 + 1.7) + 2.4 * Math.sin(t1 * 13 + 0.4);
        const p0 = [ax0, 0.02, az0];
        const p1 = [ax1, 0.02, az1];
        const p2 = [ax1 + ox * (1.8 + w1 * 0.4), -1.7, az1 + oz * (1.8 + w1 * 0.4)];
        const p3 = [ax0 + ox * (1.8 + w0 * 0.4), -1.7, az0 + oz * (1.8 + w0 * 0.4)];
        const c = i < 2 ? shade(wet, 0.9) : wet;
        addQuad(this.b.detail, p3, p2, p1, p0, c);
        // dry lip strip
        addQuad(this.b.detail,
          [ax0 + ox * 2, 0.015, az0 + oz * 2], [ax1 + ox * 2, 0.015, az1 + oz * 2],
          [ax1, 0.03, az1], [ax0, 0.03, az0], sand);
      }
    };
    const E = LAND_EDGE;
    edge(-E, E, E, E, 0, 1);   // south shore
    edge(E, E, E, -E, 1, 0);   // east shore
    edge(E, -E, -E, -E, 0, -1); // north shore
    edge(-E, -E, -E, E, -1, 0); // west shore

    // A few sandbars / rocks out in the water to break the straight coastline.
    // Tops sit just above the ocean surface (OCEAN_Y = -0.35 in atmosphere.js)
    // so they read as pale shallows along the horizon.
    for (let i = 0; i < 8; i++) {
      const side = i % 4;
      let cx, cz;
      if (side === 0) { cx = this.r(496, 600); cz = this.r(-400, 400); }
      else if (side === 1) { cx = this.r(-400, 400); cz = this.r(496, 600); }
      else if (side === 2) { cx = this.r(-600, -496); cz = this.r(-400, 400); }
      else { cx = this.r(-400, 400); cz = this.r(-600, -496); }
      const r = this.r(9, 26);
      const pts = [];
      const sides = 7;
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * TAU;
        const rr = r * this.r(0.6, 1.3);
        pts.push([cx + Math.cos(a) * rr, cz + Math.sin(a) * rr]);
      }
      addPrism(this.b.detail, pts, -0.9, -0.18, shade(rgb(0xbfa877), 0.9), { topColor: rgb(0xd6bf8c) });
    }
  }

  // -------------------------------------------------------------------------
  // Roads + lane markings
  // -------------------------------------------------------------------------
  buildRoads() {
    const L = GRID_LINES;
    const at = 0.02;
    // vertical road segments (between intersections)
    for (let xi = 0; xi < L.length; xi++) {
      const x = L[xi];
      for (let zi = 0; zi < L.length - 1; zi++) {
        const z0 = L[zi] + ROAD_HALF, z1 = L[zi + 1] - ROAD_HALF;
        if (z1 <= z0) continue;
        this.lQuad(x - ROAD_HALF, z0, x + ROAD_HALF, z1, at, this.pick(PAL.asphaltTint), this.r(0.95, 1.03));
      }
    }
    // horizontal road segments
    for (let zi = 0; zi < L.length; zi++) {
      const z = L[zi];
      for (let xi = 0; xi < L.length - 1; xi++) {
        const x0 = L[xi] + ROAD_HALF, x1 = L[xi + 1] - ROAD_HALF;
        if (x1 <= x0) continue;
        this.lQuad(x0, z - ROAD_HALF, x1, z + ROAD_HALF, at, this.pick(PAL.asphaltTint), this.r(0.95, 1.03));
      }
    }
    // intersections
    for (let xi = 0; xi < L.length; xi++) {
      for (let zi = 0; zi < L.length; zi++) {
        this.lQuad(L[xi] - ROAD_HALF, L[zi] - ROAD_HALF, L[xi] + ROAD_HALF, L[zi] + ROAD_HALF,
          at, this.pick(PAL.asphaltTint), this.r(0.95, 1.03));
      }
    }
    this.buildLaneMarks();
  }

  buildLaneMarks() {
    const L = GRID_LINES;
    const y = 0.035;
    const yellow = PAL.paintYellow;
    const white = PAL.paintWhite;
    // centre double yellow + edge lines per segment
    for (let xi = 0; xi < L.length; xi++) {
      const x = L[xi];
      for (let zi = 0; zi < L.length - 1; zi++) {
        const z0 = L[zi] + ROAD_HALF, z1 = L[zi + 1] - ROAD_HALF;
        if (z1 <= z0) continue;
        this.markQuad(x - 0.3, z0, x - 0.16, z1, y, yellow);
        this.markQuad(x + 0.16, z0, x + 0.3, z1, y, yellow);
        this.markQuad(x - 7.72, z0, x - 7.58, z1, y, white);
        this.markQuad(x + 7.58, z0, x + 7.72, z1, y, white);
      }
    }
    for (let zi = 0; zi < L.length; zi++) {
      const z = L[zi];
      for (let xi = 0; xi < L.length - 1; xi++) {
        const x0 = L[xi] + ROAD_HALF, x1 = L[xi + 1] - ROAD_HALF;
        if (x1 <= x0) continue;
        this.markQuad(x0, z - 0.3, x1, z - 0.16, y, yellow);
        this.markQuad(x0, z + 0.16, x1, z + 0.3, y, yellow);
        this.markQuad(x0, z - 7.72, x1, z - 7.58, y, white);
        this.markQuad(x0, z + 7.58, x1, z + 7.72, y, white);
      }
    }
    // crosswalks — continental bars on all four approaches of every junction
    for (let xi = 0; xi < L.length; xi++) {
      for (let zi = 0; zi < L.length; zi++) {
        const cx = L[xi], cz = L[zi];
        const bars = 10;
        const span = 15.0;
        const bw = span / (bars * 1.75);
        // north / south bands cross the vertical road: bars long along Z
        for (const s of [-1, 1]) {
          const zc = cz + s * 10.1;
          for (let b = 0; b < bars; b++) {
            const bx = cx - span / 2 + (span / bars) * (b + 0.5);
            this.markQuad(bx - bw / 2, zc - 1.4, bx + bw / 2, zc + 1.4, y, white);
          }
        }
        // east / west bands cross the horizontal road: bars long along X
        for (const s of [-1, 1]) {
          const xc = cx + s * 10.1;
          for (let b = 0; b < bars; b++) {
            const bz = cz - span / 2 + (span / bars) * (b + 0.5);
            this.markQuad(xc - 1.4, bz - bw / 2, xc + 1.4, bz + bw / 2, y, white);
          }
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Sidewalks, kerbs and block lots
  // -------------------------------------------------------------------------
  buildSidewalks() {
    const blocks = makeBlocks();
    const paveY = 0.07;
    for (const block of blocks) {
      const { x0, x1, z0, z1 } = block;
      const px0 = x0 + ROAD_HALF, px1 = x1 - ROAD_HALF;
      const pz0 = z0 + ROAD_HALF, pz1 = z1 - ROAD_HALF;
      const strips = [
        [px0, pz0, px1, pz0 + SIDEWALK_W],       // north
        [px0, pz1 - SIDEWALK_W, px1, pz1],       // south
        [px0, pz0 + SIDEWALK_W, px0 + SIDEWALK_W, pz1 - SIDEWALK_W], // west
        [px1 - SIDEWALK_W, pz0 + SIDEWALK_W, px1, pz1 - SIDEWALK_W], // east
      ];
      for (const [sx0, sz0, sx1, sz1] of strips) {
        const c = this.pick(PAL.sidewalkTint);
        this.pQuad(sx0, sz0, sx1, sz1, paveY, c, this.r(0.94, 1.03));
        // kerb body (sides visible above the asphalt)
        addBox(this.b.detail, (sx0 + sx1) / 2, 0.02, (sz0 + sz1) / 2, sx1 - sx0, paveY - 0.01, sz1 - sz0,
          tint(CONCRETE[this.i(0, 2)], 0.95), { top: false });
      }
      // block lot ground: plaza / lawn / concrete depending on the district
      const zone = block.zone;
      let lotHex = 0x8f8b82, lotF = 1;
      if (zone === 'DOWNTOWN') { lotHex = 0x9a958c; lotF = this.r(0.96, 1.03); }
      else if (zone === 'NEON STRIP') { lotHex = 0xc4a99a; lotF = this.r(0.94, 1.02); }
      else if (zone === 'WESTSIDE') { lotHex = 0x6f915c; lotF = this.r(0.92, 1.04); }
      else if (zone === 'DOCKS') { lotHex = 0x8a8c8f; lotF = this.r(0.94, 1.02); }
      else { lotHex = this.pick([0x8f8b82, 0x7d8a6e, 0xa39a8c]); }
      this.tQuad(block.bx0, block.bz0, block.bx1, block.bz1, 0.04, lotHex, lotF, 7);
      this.addMapBlock(block.cx, block.cz, x1 - x0 - ROAD_WIDTH, z1 - z0 - ROAD_WIDTH);
    }

    // Sidewalks along the OUTER edge of the ring roads so the whole city (and
    // the safehouse spawn on the west shore) stands on proper pavement.
    const outerStrips = [
      [-371.2, -371.2, -368, 368],   // west of x = -360
      [-368, -371.2, 371.2, -368],   // north of z = -360
      [368, -368, 371.2, 371.2],     // east of x = 360 (beach boardwalk edge)
      [-371.2, 368, 368, 371.2],     // south of z = 360
    ];
    for (const [sx0, sz0, sx1, sz1] of outerStrips) {
      const c = this.pick(PAL.sidewalkTint);
      this.pQuad(sx0, sz0, sx1, sz1, paveY, c, this.r(0.94, 1.03));
      addBox(this.b.detail, (sx0 + sx1) / 2, 0.02, (sz0 + sz1) / 2,
        sx1 - sx0, paveY - 0.01, sz1 - sz0, tint(CONCRETE[this.i(0, 2)], 0.95), { top: false });
    }
  }

  // -------------------------------------------------------------------------
  // Create the merged static meshes.
  // -------------------------------------------------------------------------
  finalizeStaticMesh() {
    for (const [key, cast, receive] of this._staticKeys) {
      const builder = this.b[key];
      if (!builder || builder.empty) continue;
      const mesh = buildMesh(builder, this.mats[key], 'city_' + key, cast, receive);
      this.root.add(mesh);
      this.triangles += builder.triangles;
    }
    // animated extras
    for (const m of this.animated) this.root.add(m.object);
  }

  // -------------------------------------------------------------------------
  // Lot bookkeeping (per block) — keeps palms / props out of new buildings.
  // -------------------------------------------------------------------------
  resetLots() { this._rects = []; }

  rectFree(cx, cz, w, d, extra = 0) {
    if (!this.isReservedClear(cx, cz, w, d, extra)) return false;
    for (const r of this._rects) {
      if (Math.abs(cx - r.x) < (w + r.w) / 2 + 1.2 && Math.abs(cz - r.z) < (d + r.d) / 2 + 1.2) return false;
    }
    return true;
  }

  markRect(cx, cz, w, d) { this._rects.push({ x: cx, z: cz, w, d }); }

  shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng.next() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  // Vertical neon strips on the four corners of a tier.
  cornerNeon(cx, cz, w, d, y0, y1, colorHex) {
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      this.nBox(cx + sx * (w / 2 - 0.1), y0, cz + sz * (d / 2 - 0.1), 0.2, y1 - y0, 0.2, colorHex);
    }
  }

  // Neon fins on a chosen facade. w/d are the tier footprint dimensions.
  faceFins(cx, cz, w, d, face, y0, y1, count, colorHex) {
    const n = faceNormalOffset(face);
    if (face === 'pz' || face === 'nz') {
      this.neonFins(cx, cz + n[2] * (d / 2 + 0.15), w, y0, y1, face, count, colorHex, 0.35);
    } else {
      this.neonFins(cx + n[0] * (w / 2 + 0.15), cz, d, y0, y1, face, count, colorHex, 0.35);
    }
  }

  // Ground-floor shop canopy on a facade.
  faceAwning(cx, cz, w, d, face, y, span, colA, colB) {
    const n = faceNormalOffset(face);
    if (face === 'pz' || face === 'nz') {
      this.awning(cx, y, cz + n[2] * (d / 2 + 0.02), span, face, colA, colB);
    } else {
      this.awning(cx + n[0] * (w / 2 + 0.02), y, cz, span, face, colA, colB);
    }
  }

  // Balcony slab + railing on a facade at height y.
  balcony(cx, cz, w, d, face, y, widthFrac = 0.76) {
    const n = faceNormalOffset(face);
    const c = tint(0xe6e0d6, 1);
    if (face === 'pz' || face === 'nz') {
      const bw = w * widthFrac;
      addBox(this.b.detail, cx, y, cz + n[2] * (d / 2 - 0.25), bw, 0.18, 1.15, c);
      addBox(this.b.detail, cx, y + 0.18, cz + n[2] * (d / 2 + 0.28), bw, 0.52, 0.07, tint(0xdad4c8, 1));
    } else {
      const bd = d * widthFrac;
      addBox(this.b.detail, cx + n[0] * (w / 2 - 0.25), y, cz, 1.15, 0.18, bd, c);
      addBox(this.b.detail, cx + n[0] * (w / 2 + 0.28), y + 0.18, cz, 0.07, 0.52, bd, tint(0xdad4c8, 1));
    }
  }

  // -------------------------------------------------------------------------
  // Downtown towers (glass curtain wall + art-deco stone, stepped setbacks).
  // -------------------------------------------------------------------------
  tower(cx, cz, w, d, h, opts = {}) {
    const glass = opts.glass !== false;
    const glassHex = opts.glassColor || this.pick(PAL.downtownGlass);
    const stoneHex = opts.stoneColor || this.pick(PAL.downtownStone);
    const accent = opts.accent || this.pick(ACCENTS);
    const uOff = this.i(0, 7), vOff = this.i(0, 5);
    const cham = opts.chamfer != null ? opts.chamfer : this.r(0.8, 3.2);
    const face = opts.face || this.pick(['px', 'nx', 'pz', 'nz']);
    const podH = Math.min(h * 0.24, this.r(7, 13));
    const kind = glass ? 'glass' : 'stucco';
    const shopTint = this.pick([0x3c3944, 0x33363f, 0x423a3a]);

    // podium
    const podPts = chamferPts(cx, cz, w, d, cham);
    this.shopWalls(podPts, 0, 3.6, shopTint, uOff);
    this.walls(podPts, 3.6, podH, stoneHex, 'stucco', uOff, vOff);
    this.roofSlab(cx, podH, cz, w, d, ROOFS[this.i(0, 2)]);
    this.faceAwning(cx, cz, w, d, face, 4.2, Math.min(w, d) * 0.55, accent, stoneHex);

    // main shaft
    const inset = this.r(2.5, 6);
    const sw = Math.max(17, w - inset * 2);
    const sd = Math.max(17, d - inset * 2);
    const shaftTop = Math.min(h - 4, Math.max(podH + 14, h * this.r(0.58, 0.78)));
    const shaftPts = chamferPts(cx, cz, sw, sd, Math.max(0.8, cham * 0.8));
    this.walls(shaftPts, podH, shaftTop, glassHex, kind, uOff + 3, vOff + 2);

    // art-deco horizontal bands
    const bands = this.i(1, 3);
    for (let i = 1; i <= bands; i++) {
      const y = podH + ((shaftTop - podH) * i) / (bands + 1);
      addBox(this.b.detail, cx, y - 0.2, cz, sw + 1.4, 0.4, sd + 1.4, tint(stoneHex, 0.9));
    }
    // vertical neon fins on the chosen facade
    this.faceFins(cx, cz, sw, sd, face, podH + 1.5, shaftTop - 1.2, this.i(4, 7), accent);

    // upper setbacks — always finish at exactly h so the collider height matches
    // the visible silhouette.
    let topW = sw, topD = sd;
    const remaining = h - shaftTop;
    if (remaining > 9) {
      const tInset = this.r(2.4, 5);
      const w2 = Math.max(13, sw - tInset * 2), d2 = Math.max(13, sd - tInset * 2);
      const midY = shaftTop + (h - shaftTop) * this.r(0.42, 0.62);
      this.roofSlab(cx, shaftTop, cz, sw, sd, ROOFS[1]);
      this.walls(chamferPts(cx, cz, w2, d2, Math.max(0.6, cham * 0.6)), shaftTop, midY,
        glassHex, kind, uOff + 5, vOff + 4);
      this.roofSlab(cx, midY, cz, w2, d2, ROOFS[2]);
      const tInset2 = this.r(1.2, 3);
      topW = Math.max(9, w2 - tInset2 * 2);
      topD = Math.max(9, d2 - tInset2 * 2);
      this.walls(chamferPts(cx, cz, topW, topD, Math.max(0.5, cham * 0.5)), midY, h,
        glassHex, kind, uOff + 8, vOff + 6);
      this.faceFins(cx, cz, w2, d2, face, midY + 1, h - 1, this.i(3, 5), accent);
    } else {
      const crownInset = Math.min(1.6, sw * 0.1);
      topW = Math.max(9, sw - crownInset * 2);
      topD = Math.max(9, sd - crownInset * 2);
      this.walls(chamferPts(cx, cz, topW, topD, Math.max(0.4, cham * 0.5)), shaftTop, h,
        glassHex, kind, uOff + 5, vOff + 4);
    }
    this.roofSlab(cx, h, cz, topW, topD, ROOFS[0]);
    this.parapet(cx, h + 0.18, cz, topW, topD, CONCRETE[0], 0.42, 0.85);
    if (opts.neon !== false) this.neonCrown(cx, cz, topW, topD, h + 0.45, accent);
    this.roofProps(cx, h + 0.3, cz, topW, topD);
    if (h > 58 && this.chance(0.72)) this.antenna(cx, h + 0.3, cz, this.r(8, 20));
    if (this.chance(0.3)) this.waterTower(cx + this.r(-topW / 4, topW / 4), h + 0.3, cz + this.r(-topD / 4, topD / 4));
    if (this.chance(0.3)) {
      const cell = this.pick([SIGN_CELL.CASINO, SIGN_CELL.VICE, SIGN_CELL.HOTEL, SIGN_CELL.ARCADE]);
      const tw = Math.min(topW * 0.7, 16);
      this.rooftopSign(cx, h + 0.3, cz, tw, Math.max(2.4, Math.min(4.8, tw / 3.2)), face, cell, accent);
    }
    // skyline signature: a giant neon SUNSET CITY board on the tallest towers
    if (h > 96) {
      const sf = this.pick(['px', 'nx', 'pz', 'nz']);
      const sn = faceNormalOffset(sf);
      const bw = Math.min(Math.min(topW, topD) * 0.92, 24);
      const bh = Math.max(2.8, bw / 4);
      const sy = h + 1.8 + bh / 2;
      if (sf === 'pz' || sf === 'nz') {
        const zFace = cz + sn[2] * (topD / 2);
        addBox(this.b.detail, cx, h + 1.6, zFace + sn[2] * 0.45, bw + 0.8, bh + 0.8, 0.6, tint(0x1a1420, 1));
        for (const s of [-1, 1]) {
          addBox(this.b.detail, cx + s * bw * 0.3, h + 0.2, zFace + sn[2] * 0.3, 0.45, 2.2, 0.45, tint(0x2a2434, 1));
        }
        this.heroSign('city', cx, sy, zFace + sn[2] * 0.85, bw, bh, sf);
        this.signFrame(cx, sy, zFace + sn[2] * 0.85, bw, bh, sf, 0x00f0ff, 0.18);
        this.glowQuad(cx, sy, zFace + sn[2] * 1.1, bw * 1.32, bh * 2.0, sf, 0x00f0ff, 0.3);
      } else {
        const xFace = cx + sn[0] * (topW / 2);
        addBox(this.b.detail, xFace + sn[0] * 0.45, h + 1.6, cz, 0.6, bh + 0.8, bw + 0.8, tint(0x1a1420, 1));
        for (const s of [-1, 1]) {
          addBox(this.b.detail, xFace + sn[0] * 0.3, h + 0.2, cz + s * bw * 0.3, 0.45, 2.2, 0.45, tint(0x2a2434, 1));
        }
        this.heroSign('city', xFace + sn[0] * 0.85, sy, cz, bw, bh, sf);
        this.signFrame(xFace + sn[0] * 0.85, sy, cz, bw, bh, sf, 0x00f0ff, 0.18);
        this.glowQuad(xFace + sn[0] * 1.1, sy, cz, bw * 1.32, bh * 2.0, sf, 0x00f0ff, 0.3);
      }
    }
    this.addBoxCollider(cx, cz, w, d, h, glass ? 'tower' : 'building');
    this.addBuildingRecord(cx, cz, w, d, h);
    this.markRect(cx, cz, w, d);
  }

  // -------------------------------------------------------------------------
  // Neon Strip art-deco hotels / clubs: stepped pastel tiers, vertical neon
  // fins, balconies, awnings and a big readable rooftop sign.
  // -------------------------------------------------------------------------
  hotel(cx, cz, w, d, h, opts = {}) {
    const color = opts.color || this.pick(PAL.neonPastels);
    const color2 = opts.color2 || this.pick(PAL.neonPastels);
    const accent = opts.accent || this.pick(ACCENTS);
    const face = opts.facing || 'pz';
    const uOff = this.i(0, 7), vOff = this.i(0, 5);
    const cham = opts.chamfer != null ? opts.chamfer : this.r(1.8, 3.6);
    const shopTint = this.pick([0x3a3340, 0x463a3a, 0x333f45]);

    const podPts = chamferPts(cx, cz, w, d, cham);
    this.shopWalls(podPts, 0, 3.6, shopTint, uOff);
    const t1 = Math.max(7.2, h * this.r(0.42, 0.58));
    this.walls(podPts, 3.6, t1, color, 'stucco', uOff, vOff);
    this.roofSlab(cx, t1, cz, w, d, ROOFS[0]);
    if (opts.fins !== false) this.faceFins(cx, cz, w, d, face, 4.2, t1 - 0.8, this.i(4, 6), accent);
    if (opts.awnings !== false) this.faceAwning(cx, cz, w, d, face, 3.85, Math.min(w, d) * 0.72, accent, color2);
    this.cornerNeon(cx, cz, w, d, 3.8, t1 - 0.4, accent);

    // balconies on the frontage
    const floors = Math.min(3, Math.floor((t1 - 4.4) / 3.6));
    for (let f = 0; f < floors; f++) this.balcony(cx, cz, w, d, face, 3.6 + 3.6 * (f + 0.85), 0.72);

    // tier 2 (stepped back)
    const tIn = this.r(3, 6);
    const w2 = Math.max(13, w - tIn * 2), d2 = Math.max(11, d - tIn * 2);
    const t2y0 = t1, t2y1 = t1 + (h - t1) * this.r(0.45, 0.62);
    this.walls(chamferPts(cx, cz, w2, d2, Math.max(1, cham * 0.7)), t2y0, t2y1, color2, 'stucco', uOff + 3, vOff + 2);
    this.roofSlab(cx, t2y0, cz, w2, d2, ROOFS[1]);
    this.faceFins(cx, cz, w2, d2, face, t2y0 + 1, t2y1 - 0.8, this.i(3, 5), accent);

    // tier 3 / crown
    let topW = w2, topD = d2;
    if (h - t2y1 > 4.5) {
      const tIn2 = this.r(1.4, 3.2);
      topW = Math.max(9, w2 - tIn2 * 2);
      topD = Math.max(9, d2 - tIn2 * 2);
      this.walls(chamferPts(cx, cz, topW, topD, Math.max(0.8, cham * 0.5)), t2y1, h, color, 'stucco', uOff + 6, vOff + 4);
      this.roofSlab(cx, t2y1, cz, w2, d2, ROOFS[2]);
    } else {
      this.walls(chamferPts(cx, cz, w2, d2, Math.max(0.8, cham * 0.6)), t2y1, h, color2, 'stucco', uOff + 6, vOff + 4);
    }
    this.roofSlab(cx, h, cz, topW, topD, ROOFS[0]);
    this.parapet(cx, h + 0.18, cz, topW, topD, CONCRETE[0], 0.34, 0.72);
    this.neonCrown(cx, cz, topW, topD, h + 0.45, accent);

    // signature rooftop sign
    if (opts.sign !== false) {
      const faceW = (face === 'pz' || face === 'nz') ? topW : topD;
      const signCell = opts.signCell != null
        ? opts.signCell
        : this.pick([SIGN_CELL.HOTEL, SIGN_CELL.MOTEL, SIGN_CELL.LIQUOR, SIGN_CELL.VICE,
          SIGN_CELL.CASINO, SIGN_CELL.DINER, SIGN_CELL.TATTOO, SIGN_CELL.ARCADE]);
      const hw = Math.min(faceW * 0.94, this.r(13, 24));
      this.rooftopSign(cx, h + 0.3, cz, hw, Math.max(2.8, Math.min(6.2, hw / 3.2)),
        face, signCell, accent);
    }
    if (this.chance(0.55)) this.waterTower(cx + topW * 0.22, h + 0.3, cz - topD * 0.2);
    this.roofProps(cx, h + 0.3, cz, topW * 0.8, topD * 0.8);
    // street name blade sign on the facade
    if (opts.sign !== false && this.chance(0.65)) {
      const bladeCell = this.pick([SIGN_CELL.HOTEL, SIGN_CELL.LIQUOR, SIGN_CELL.PAWN, SIGN_CELL.TATTOO]);
      const n = faceNormalOffset(face);
      const bw = 3.2, bh = 1.1;
      const by = 5.4;
      if (face === 'px') {
        this.rooftopSign(cx + w / 2 + 0.4, 0, cz, 5.5, 1.5, 'px', bladeCell, accent, { stand: by });
      } else if (face === 'nx') {
        this.rooftopSign(cx - w / 2 - 0.4, 0, cz, 5.5, 1.5, 'nx', bladeCell, accent, { stand: by });
      } else if (face === 'pz') {
        this.rooftopSign(cx, 0, cz + d / 2 + 0.4, 5.5, 1.5, 'pz', bladeCell, accent, { stand: by });
      } else {
        this.rooftopSign(cx, 0, cz - d / 2 - 0.4, 5.5, 1.5, 'nz', bladeCell, accent, { stand: by });
      }
    }
    this.addBoxCollider(cx, cz, w, d, h, 'building');
    this.addBuildingRecord(cx, cz, w, d, h);
    this.markRect(cx, cz, w, d);
  }

  // -------------------------------------------------------------------------
  // Westside houses: 1-2 storeys, balconies, gable roofs, water tanks.
  // -------------------------------------------------------------------------
  house(cx, cz, w, d, h, opts = {}) {
    const color = opts.color || this.pick(PAL.westPastels);
    const face = opts.facing || this.pick(['px', 'nx', 'pz', 'nz']);
    const uOff = this.i(0, 7), vOff = this.i(0, 4);
    const pts = chamferPts(cx, cz, w, d, 0.5);
    this.walls(pts, 0, h, color, 'stucco', uOff, vOff);
    // door + porch canopy + warm porch light
    const n = faceNormalOffset(face);
    let dx = cx, dz = cz, px = cx, pz = cz;
    if (face === 'pz' || face === 'nz') { dz = cz + n[2] * (d / 2 + 0.02); px = cx + w * 0.18; pz = dz; }
    else { dx = cx + n[0] * (w / 2 + 0.02); dz = cz + d * 0.16; px = dx; pz = cz - d * 0.12; }
    if (face === 'pz' || face === 'nz') {
      addBox(this.b.detail, cx - w * 0.14, 0, dz + n[2] * 0.08, 1.1, 2.1, 0.16, tint(0x4a3a33, 1));
      this.faceAwning(cx, cz, w, d, face, 2.5, 4.2, this.pick(PAL.accents), color);
    } else {
      addBox(this.b.detail, dx + n[0] * 0.08, 0, cz - d * 0.14, 0.16, 2.1, 1.1, tint(0x4a3a33, 1));
      this.faceAwning(cx, cz, w, d, face, 2.5, 4.2, this.pick(PAL.accents), color);
    }
    this.nBox(px + n[0] * 0.1, 2.5, pz + n[2] * 0.1, 0.28, 0.28, 0.28, 0xffc46b);
    this.glowQuad(px, 2.5, pz, 1.6, 1.6, face, 0xffb347, 0.4);
    // roof
    if (opts.roof === 'gable' || (opts.roof !== 'flat' && this.chance(0.55))) {
      addGableRoof(this.b.detail, cx, cz, w, d, h, this.r(1.3, 2.9),
        tint(this.pick([0xa9603f, 0x8e4f38, 0x7d5a45, 0x9c6b4a, 0x6f5a4c]), 1),
        this.chance(0.5) ? 'x' : 'z', 0.55);
    } else {
      this.roofSlab(cx, h, cz, w, d, ROOFS[0]);
      this.parapet(cx, h + 0.15, cz, w, d, CONCRETE[0], 0.28, 0.55);
      if (this.chance(0.5)) this.waterTower(cx + this.r(-w / 4, w / 4), h + 0.2, cz + this.r(-d / 4, d / 4), 1.3, 0x8a6a4f);
    }
    // upper balcony for 2 storey homes
    if (h > 5.6) this.balcony(cx, cz, w, d, face, h * 0.52, 0.66);
    if (this.chance(0.5)) this.roofProps(cx, h + 0.15, cz, w * 0.7, d * 0.7);
    this.addBoxCollider(cx, cz, w, d, h, 'house');
    this.addBuildingRecord(cx, cz, w, d, h);
    this.markRect(cx, cz, w, d);
  }

  // -------------------------------------------------------------------------
  // Apartments / mixed-use mid-rises (Westside + Sunset Bay fallback).
  // -------------------------------------------------------------------------
  apartment(cx, cz, w, d, h, opts = {}) {
    const color = opts.color || this.pick(PAL.fallback);
    const face = opts.facing || this.pick(['px', 'nx', 'pz', 'nz']);
    const uOff = this.i(0, 7), vOff = this.i(0, 5);
    const cham = this.r(0.8, 2.2);
    const pts = chamferPts(cx, cz, w, d, cham);
    const hasShops = opts.shops !== false;
    if (hasShops) this.shopWalls(pts, 0, 3.6, this.pick([0x3a3340, 0x403a34]), uOff);
    this.walls(pts, hasShops ? 3.6 : 0, h, color, 'stucco', uOff, vOff);
    const accent = this.pick(ACCENTS);
    if (hasShops) this.faceAwning(cx, cz, w, d, face, 3.8, Math.min(w, d) * 0.6, accent, color);
    // balconies every floor on the front
    const floors = Math.min(4, Math.floor((h - 4) / 3.6));
    for (let f = 0; f < floors; f++) this.balcony(cx, cz, w, d, face, 3.6 + 3.6 * (f + 0.9), 0.68);
    this.roofSlab(cx, h, cz, w, d, ROOFS[this.i(0, 2)]);
    this.parapet(cx, h + 0.15, cz, w, d, CONCRETE[0], 0.35, 0.7);
    if (opts.neon !== false && this.chance(0.4)) {
      this.neonCrown(cx, cz, w, d, h + 0.4, accent);
    }
    if (opts.signCell != null) {
      const aw = Math.min(w, d) * 0.72;
      this.rooftopSign(cx, h + 0.2, cz, aw, Math.max(2.2, Math.min(4.2, aw / 3.2)), face, opts.signCell, accent);
    }
    if (this.chance(0.5)) this.waterTower(cx + this.r(-w / 4, w / 4), h + 0.2, cz + this.r(-d / 4, d / 4), 1.4);
    this.roofProps(cx, h + 0.2, cz, w * 0.75, d * 0.75);
    if (this.chance(0.35)) this.faceFins(cx, cz, w, d, face, h * 0.35, h - 1, this.i(2, 4), accent);
    this.addBoxCollider(cx, cz, w, d, h, 'building');
    this.addBuildingRecord(cx, cz, w, d, h);
    this.markRect(cx, cz, w, d);
  }

  // -------------------------------------------------------------------------
  // Warehouses (docks / industrial): wide low shells, roller doors, skylights.
  // -------------------------------------------------------------------------
  warehouse(cx, cz, w, d, h, opts = {}) {
    const color = opts.color || this.pick(PAL.warehouse);
    const face = opts.facing || this.pick(['px', 'nx', 'pz', 'nz']);
    const uOff = this.i(0, 7), vOff = this.i(0, 4);
    const pts = chamferPts(cx, cz, w, d, 0.5);
    this.walls(pts, 0, h, color, 'stucco', uOff, vOff);
    this.roofSlab(cx, h, cz, w, d, ROOFS[this.i(0, 2)]);
    this.parapet(cx, h + 0.12, cz, w, d, tint(0x8a8d90, 1), 0.35, 0.7);
    // roof skylights (glowing strips)
    const sk = this.i(2, 4);
    for (let i = 0; i < sk; i++) {
      const sx = cx - w / 2 + (w / (sk + 1)) * (i + 1);
      this.nBox(sx, h + 0.2, cz, Math.min(3.5, w / sk * 0.5), 0.35, d * 0.5, 0xdfe8ee);
    }
    // roller doors on the facade
    const n = faceNormalOffset(face);
    const faceW = (face === 'pz' || face === 'nz') ? w : d;
    const doors = this.i(2, 3);
    for (let i = 0; i < doors; i++) {
      const off = -faceW / 2 + (faceW / (doors + 0.2)) * (i + 1);
      const dw = 5.2, dh = Math.min(5.4, h - 1.4);
      if (face === 'pz' || face === 'nz') {
        addBox(this.b.detail, cx + off, 0.05, cz + n[2] * (d / 2 + 0.06), dw, dh, 0.18, tint(0x4c5055, 1));
        addBox(this.b.detail, cx + off, dh, cz + n[2] * (d / 2 + 0.1), dw + 0.5, 0.4, 0.3, tint(0x3b3e42, 1));
      } else {
        addBox(this.b.detail, cx + n[0] * (w / 2 + 0.06), 0.05, cz + off, 0.18, dh, dw, tint(0x4c5055, 1));
        addBox(this.b.detail, cx + n[0] * (w / 2 + 0.1), dh, cz + off, 0.3, 0.4, dw + 0.5, tint(0x3b3e42, 1));
      }
    }
    // small neon unit sign
    if (opts.signCell != null) {
      const ww = Math.min(faceW * 0.55, 12);
      this.rooftopSign(cx, h + 0.2, cz, ww, Math.max(2.0, Math.min(3.8, ww / 3.2)), face, opts.signCell, this.pick(ACCENTS));
    }
    if (this.chance(0.6)) {
      // external silo / tank
      addCylinder(this.b.detail, cx + w / 2 - 4, cz - d / 2 - 3, 0, 4.5, 1.6, 1.6, 8, tint(0xa8adb2, 1));
      this.addCircle(cx + w / 2 - 4, cz - d / 2 - 3, 1.8);
    }
    this.addBoxCollider(cx, cz, w, d, h, 'warehouse');
    this.addBuildingRecord(cx, cz, w, d, h);
    this.markRect(cx, cz, w, d);
  }

  // Stack of shipping containers (axis aligned, max 3 high).
  containerStack(cx, cz, opts = {}) {
    const cols = opts.cols || this.i(1, 2);
    const rows = opts.rows || this.i(1, 2);
    const cw = 12.2, cd = 2.45, ch = 2.6, gap = 1.4;
    const baseY = 0.05;
    for (let i = 0; i < cols; i++) {
      for (let k = 0; k < rows; k++) {
        const alongX = this.chance(0.5);
        const px = cx + (alongX ? (i - (cols - 1) / 2) * (cw + gap) : (i - (cols - 1) / 2) * (cd + gap));
        const pz = cz + (alongX ? (k - (rows - 1) / 2) * (cd + gap) : (k - (rows - 1) / 2) * (cw + gap));
        const levels = this.i(1, 3);
        const color = this.pick(PAL.containers);
        const body = tint(color, 1);
        const edge = tint(color, 0.72);
        for (let l = 0; l < levels; l++) {
          const y = baseY + l * (ch + 0.06);
          const lx = alongX ? cw : cd;
          const lz = alongX ? cd : cw;
          addBox(this.b.detail, px, y, pz, lx, ch, lz, body);
          // corner posts encourage the eye to read it as a container
          const sx = lx / 2 - 0.1, sz = lz / 2 - 0.1;
          for (const [ax, az] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            addBox(this.b.detail, px + ax * sx, y, pz + az * sz, 0.2, ch, 0.2, edge);
          }
          if (l === 0) {
            addBox(this.b.detail, px, y + ch + 0.02, pz, lx + 0.1, 0.1, lz + 0.1, tint(color, 0.6));
            this.addBoxCollider(px, pz, lx, lz, ch * levels, 'container');
            this.addCircle(px, pz, Math.min(lx, lz) * 0.55);
          }
        }
      }
    }
  }

  // Gantry crane: four legs + top beams + trolley + hook. Low poly steel.
  crane(cx, cz, opts = {}) {
    const span = opts.span || this.r(18, 26);
    const height = opts.height || this.r(13, 18);
    const steel = this.pick([0xc46a2a, 0x2f6f8f, 0xd0a52a, 0x8a8f94]);
    const col = tint(steel, 1);
    const legT = 0.7;
    const xs = [-span / 2, span / 2];
    const zs = [-span / 2, span / 2];
    for (const lx of xs) {
      for (const lz of zs) {
        addBox(this.b.detail, cx + lx, 0, cz + lz, legT, height, legT, col);
        this.addBoxCollider(cx + lx, cz + lz, legT + 0.5, legT + 0.5, height, 'crane');
      }
    }
    // top beams
    for (const lz of zs) addBox(this.b.detail, cx, height - 0.8, cz + lz, span + 2, 0.8, 0.9, col);
    addBox(this.b.detail, cx, height - 0.8, cz, span + 2, 0.7, 2.0, tint(steel, 0.9));
    // diagonal bracing
    for (const side of [-1, 1]) {
      addBox(this.b.detail, cx, height * 0.45, cz + side * span / 2, span, 0.35, 0.25, tint(steel, 0.8));
    }
    // trolley + cable + hook
    const tx = cx + this.r(-span * 0.25, span * 0.25);
    addBox(this.b.detail, tx, height - 1.8, cz, 2.4, 1.2, 2.0, tint(0x4a4f54, 1));
    const drop = this.r(4, height - 4);
    addBox(this.b.detail, tx, height - 2.4 - drop, cz, 0.18, drop, 0.18, tint(0x33373b, 1));
    addBox(this.b.detail, tx, height - 2.8 - drop, cz, 1.0, 0.9, 1.0, tint(0xd0a52a, 1));
    // hazard light
    this.nBox(tx, height + 0.2, cz, 0.5, 0.4, 0.5, 0xff2d2d);
    this.addCircle(cx, cz, span * 0.5);
  }

  // -------------------------------------------------------------------------
  // Block filling
  // -------------------------------------------------------------------------
  fillBlock(block) {
    this.resetLots();
    switch (block.zone) {
      case 'DOWNTOWN': this.fillDowntownBlock(block); break;
      case 'NEON STRIP': this.fillNeonBlock(block); break;
      case 'WESTSIDE': this.fillWestBlock(block); break;
      case 'DOCKS': this.fillDocksBlock(block); break;
      case 'SUNSET BAY': this.fillMidBlock(block); break;
      default: break;
    }
  }

  // Palms + benches + planters in whatever space is left over in a block.
  parklet(block, count) {
    let placed = 0;
    for (let k = 0; k < count * 4 && placed < count; k++) {
      const x = this.r(block.bx0 + 5, block.bx1 - 5);
      const z = this.r(block.bz0 + 5, block.bz1 - 5);
      if (!this.rectFree(x, z, 3, 3, 0.5)) continue;
      if (this.chance(0.75)) this.palm(x, z, this.r(6.5, 12.5));
      else this.bench(x, z, this.pick([0, Math.PI / 2, Math.PI, -Math.PI / 2]));
      placed++;
    }
    // a couple of low planters to break up empty plazas
    for (let k = 0; k < 2; k++) {
      const x = this.r(block.bx0 + 6, block.bx1 - 6);
      const z = this.r(block.bz0 + 6, block.bz1 - 6);
      if (!this.rectFree(x, z, 4, 4, 0)) continue;
      addBox(this.b.detail, x, 0.06, z, 2.4, 0.55, 2.4, tint(0x9a9186, 1));
      addBox(this.b.detail, x, 0.61, z, 2.0, 0.14, 2.0, tint(0x5f8f4e, 0.9));
      this.addCircle(x, z, 1.5);
    }
  }

  fillDowntownBlock(block) {
    const W = block.bx1 - block.bx0, D = block.bz1 - block.bz0;
    const candidates = [];
    if (this.chance(0.58)) {
      candidates.push({
        x: block.cx + this.r(-3, 3), z: block.cz + this.r(-3, 3),
        w: Math.min(this.r(42, 58), W - 8), d: Math.min(this.r(38, 52), D - 8),
        hero: true,
      });
    }
    const quads = this.shuffle([[0, 0], [1, 0], [0, 1], [1, 1]]);
    for (const [qx, qz] of quads) {
      candidates.push({
        x: block.bx0 + W * (0.27 + qx * 0.46) + this.r(-5, 5),
        z: block.bz0 + D * (0.27 + qz * 0.46) + this.r(-5, 5),
        w: Math.min(this.r(30, 46), W * 0.44), d: Math.min(this.r(28, 44), D * 0.44), hero: false,
      });
    }
    let placed = 0;
    const max = this.chance(0.3) ? 1 : 2;
    for (const c of candidates) {
      if (placed >= max) break;
      if (!this.rectFree(c.x, c.z, c.w, c.d, 2)) continue;
      const lift = c.hero ? this.r(8, 20) : 0;
      const h = Math.min(120, this.r(c.hero ? 78 : 36, c.hero ? 118 : 104) + lift);
      this.tower(c.x, c.z, c.w, c.d, Math.max(32, h),
        { glass: this.chance(c.hero ? 0.78 : 0.66), face: this.pick(['px', 'nx', 'pz', 'nz']) });
      placed++;
    }
    this.parklet(block, placed > 0 ? 3 : 6);
  }

  fillNeonBlock(block) {
    const W = block.bx1 - block.bx0, D = block.bz1 - block.bz0;
    // These blocks front the ocean-side strip road to the east.
    const face = 'px';
    const hotels = 2;
    const zSpan = D / hotels;
    for (let i = 0; i < hotels; i++) {
      const zhalf = Math.min(this.r(16, 21), zSpan / 2 - 2);
      const wd = Math.min(this.r(24, 33), W * 0.44);
      const cz = block.bz0 + zSpan * (i + 0.5) + this.r(-2.5, 2.5);
      const cx = block.bx1 - wd / 2 - this.r(2, 6);
      if (!this.rectFree(cx, cz, wd, zhalf * 2, 2)) continue;
      this.hotel(cx, cz, wd, zhalf * 2, this.r(12, 33), {
        facing: face,
        color: this.pick(PAL.neonPastels),
        color2: this.pick(PAL.neonPastels),
        accent: this.pick(ACCENTS),
      });
    }
    // pool patio behind the hotels
    const px0 = block.bx0 + 3, px1 = block.bx0 + W * 0.44;
    this.pQuad(px0, block.bz0 + 3, px1, block.bz1 - 3, 0.055, 0xbfa294, 0.96);
    if (this.chance(0.8)) {
      const pw = Math.min((px1 - px0) * 0.55, 20), pd = Math.min(D * 0.34, 20);
      const pcx = (px0 + px1) / 2, pcz = block.cz + this.r(-6, 6);
      addGroundQuad(this.b.detail, pcx - pw / 2, pcz - pd / 2, pcx + pw / 2, pcz + pd / 2, 0.07,
        rgb(0x2f93a8), { tile: 4 });
      this.poolRim(pcx, pcz, pw, pd);
      for (let k = 0; k < 3; k++) {
        const ux = pcx + this.r(-pw / 2 - 3, pw / 2 + 3);
        const uz = pcz + this.r(-pd / 2 - 3, pd / 2 + 3);
        if (Math.abs(ux - pcx) < pw / 2 + 0.5 && Math.abs(uz - pcz) < pd / 2 + 0.5) continue;
        this.umbrella(ux, uz, this.pick(PAL.neonPastels), this.pick(PAL.neonPastels));
      }
    }
    // back wall / service building
    if (this.chance(0.7)) {
      const bx = block.bx0 + this.r(6, 14), bz = block.bz0 + this.r(10, D - 10);
      if (this.rectFree(bx, bz, 14, 16, 1)) {
        this.apartment(bx, bz, 14, 16, this.r(8, 14), { shops: false, neon: false, face: 'px' });
      }
    }
    this.parklet(block, 3);
  }

  poolRim(cx, cz, w, d) {
    const t = 0.55, h = 0.32;
    const c = tint(0xd8cfc2, 1);
    addBox(this.b.detail, cx, 0.06, cz + d / 2, w + t * 2, h, t, c);
    addBox(this.b.detail, cx, 0.06, cz - d / 2, w + t * 2, h, t, c);
    addBox(this.b.detail, cx - w / 2, 0.06, cz, t, h, d, c);
    addBox(this.b.detail, cx + w / 2, 0.06, cz, t, h, d, c);
    // neon strip inside the coping for the night look
    this.nBox(cx, 0.2, cz + d / 2 - 0.1, w, 0.09, 0.12, 0x00f0ff);
    this.nBox(cx, 0.2, cz - d / 2 + 0.1, w, 0.09, 0.12, 0x00f0ff);
    this.addCircle(cx, cz, Math.max(w, d) * 0.5);
  }

  fillWestBlock(block) {
    const W = block.bx1 - block.bx0, D = block.bz1 - block.bz0;
    const quads = [[0, 0], [1, 0], [0, 1], [1, 1]];
    for (const [qx, qz] of quads) {
      const cx = block.bx0 + W * (0.26 + qx * 0.48) + this.r(-4, 4);
      const cz = block.bz0 + D * (0.26 + qz * 0.48) + this.r(-4, 4);
      const w = this.r(13, 22), d = this.r(11, 18);
      if (!this.rectFree(cx, cz, w + 4, d + 4, 1)) continue;
      const face = this.pick(['px', 'nx', 'pz', 'nz']);
      if (this.chance(0.62)) {
        this.house(cx, cz, w, d, this.r(4.2, 8.6), { facing: face });
      } else {
        this.apartment(cx, cz, this.r(18, 26), this.r(14, 20), this.r(9, 22),
          { shops: this.chance(0.4), facing: face });
      }
      // small front yard with a palm
      if (this.chance(0.6)) {
        const px = cx + this.r(-w / 2 - 3, w / 2 + 3);
        const pz = cz + this.r(-d / 2 - 3, d / 2 + 3);
        if (this.rectFree(px, pz, 2, 2, 0.5)) this.palm(px, pz, this.r(5.5, 10));
      }
    }
    for (let k = 0; k < 5; k++) {
      const x = this.r(block.bx0 + 5, block.bx1 - 5);
      const z = this.r(block.bz0 + 5, block.bz1 - 5);
      if (!this.rectFree(x, z, 3, 3, 0.5)) continue;
      this.palm(x, z, this.r(6, 11));
    }
  }

  fillDocksBlock(block) {
    const W = block.bx1 - block.bx0, D = block.bz1 - block.bz0;
    this.lQuad(block.bx0, block.bz0, block.bx1, block.bz1, 0.04, 0x74777b, 0.97);
    const whw = Math.min(66, W - 14), whd = Math.min(40, D - 22);
    const wcx = block.cx + this.r(-4, 4), wcz = block.bz0 + whd / 2 + 6;
    if (this.rectFree(wcx, wcz, whw, whd, 1)) {
      this.warehouse(wcx, wcz, whw, whd, this.r(7.5, 11), { facing: 'pz', signCell: SIGN_CELL.BUS });
    }
    for (let k = 0; k < 3; k++) {
      const x = block.bx0 + this.r(18, W - 24);
      const z = block.bz0 + this.r(20, D - 20);
      if (!this.rectFree(x, z, 20, 16, 2)) continue;
      this.containerStack(x, z);
      this.markRect(x, z, 22, 18);
    }
    // crates / pallets
    for (let k = 0; k < 6; k++) {
      const x = this.r(block.bx0 + 10, block.bx1 - 10), z = this.r(block.bz0 + 10, block.bz1 - 10);
      if (!this.rectFree(x, z, 2, 2, 0)) continue;
      addBox(this.b.detail, x, 0.05, z, this.r(0.8, 1.8), this.r(0.6, 1.2), this.r(0.8, 1.6),
        tint(this.pick([0x8a6a4f, 0x9c7a55, 0x6f7276]), 1));
      this.addCircle(x, z, 1.0);
    }
    if (this.rectFree(block.bx1 - 16, block.bz1 - 16, 26, 26, 1)) {
      this.crane(block.bx1 - 16, block.bz1 - 16, { span: 20, height: 15 });
    }
  }

  fillMidBlock(block) {
    const W = block.bx1 - block.bx0, D = block.bz1 - block.bz0;
    const industrial = block.cz > 235;
    if (industrial) {
      this.lQuad(block.bx0, block.bz0, block.bx1, block.bz1, 0.04, 0x76797d, 0.97);
      const whw = Math.min(64, W - 16), whd = Math.min(38, D - 22);
      const cx = block.cx + this.r(-4, 4), cz = block.bz0 + whd / 2 + 6;
      if (this.rectFree(cx, cz, whw, whd, 1)) {
        this.warehouse(cx, cz, whw, whd, this.r(6.5, 10.5), { facing: this.pick(['pz', 'px']), signCell: this.pick([SIGN_CELL.BUS, SIGN_CELL.REPO]) });
      }
      for (let k = 0; k < 3; k++) {
        const x = block.bx0 + this.r(18, W - 24), z = block.bz0 + this.r(20, D - 20);
        if (!this.rectFree(x, z, 20, 16, 2)) continue;
        this.containerStack(x, z);
        this.markRect(x, z, 22, 18);
      }
      if (this.chance(0.5) && this.rectFree(block.bx0 + 18, block.bz1 - 18, 24, 24, 1)) {
        this.crane(block.bx0 + 18, block.bz1 - 18, { span: 18, height: 13 });
      }
      return;
    }
    // Sunset Bay midtown: mixed condos, motels, shops and a bit of parking.
    const quads = this.shuffle([[0, 0], [1, 0], [0, 1], [1, 1]]);
    let placed = 0;
    for (const [qx, qz] of quads) {
      if (placed >= 2) break;
      const cx = block.bx0 + W * (0.27 + qx * 0.46) + this.r(-4, 4);
      const cz = block.bz0 + D * (0.27 + qz * 0.46) + this.r(-4, 4);
      const w = this.r(22, 32), d = this.r(18, 26);
      if (!this.rectFree(cx, cz, w + 2, d + 2, 2)) continue;
      const face = this.pick(['px', 'nx', 'pz', 'nz']);
      const h = this.r(10, 34);
      if (this.chance(0.3) && h < 20) {
        this.hotel(cx, cz, w, d, h, {
          facing: face, color: this.pick(PAL.fallback), sign: this.chance(0.5),
          signCell: this.pick([SIGN_CELL.MOTEL, SIGN_CELL.DINER, SIGN_CELL.LIQUOR, SIGN_CELL.TATTOO]),
        });
      } else {
        this.apartment(cx, cz, w, d, h, {
          shops: this.chance(0.7), face,
          signCell: this.chance(0.3) ? this.pick([SIGN_CELL.MOTEL, SIGN_CELL.DINER, SIGN_CELL.LIQUOR]) : null,
        });
      }
      placed++;
    }
    // open parking area for the rest of the lot
    const lotX = block.bx0 + W * 0.72, lotZ = block.bz0 + D * 0.6;
    if (this.rectFree(lotX, lotZ, W * 0.4, D * 0.4, 1)) {
      const lw = W * 0.38, ld = D * 0.36;
      this.lQuad(lotX - lw / 2, lotZ - ld / 2, lotX + lw / 2, lotZ + ld / 2, 0.045, 0x6c6f74, 0.95);
      this.parkingStalls(lotX - lw / 2 + 2, lotZ - ld / 2 + 2, lotX + lw / 2 - 2, lotZ + ld / 2 - 2);
      this.markRect(lotX, lotZ, lw, ld);
    }
    if (this.chance(0.45)) this.roadsideBillboard(block);
    this.parklet(block, 2);
  }

  // Painted parking stalls for a small lot.
  parkingStalls(x0, z0, x1, z1) {
    const y = 0.06;
    const n = Math.max(3, Math.floor((x1 - x0) / 5));
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n;
      this.markQuad(x - 0.06, z0, x + 0.06, z0 + 5.2, y, PAL.paintWhite);
      this.markQuad(x - 0.06, z1 - 5.2, x + 0.06, z1, y, PAL.paintWhite);
    }
  }

  roadsideBillboard(block) {
    const sides = this.shuffle(['px', 'nx', 'pz', 'nz']);
    for (const face of sides) {
      let x = block.cx, z = block.cz;
      if (face === 'px') x = block.bx1 - 6;
      else if (face === 'nx') x = block.bx0 + 6;
      else if (face === 'pz') z = block.bz1 - 6;
      else z = block.bz0 + 6;
      if (!this.rectFree(x, z, 18, 12, 3)) continue;
      this.billboard(face === 'px' ? 0 : 1, x, z, 17, 7.5, face);
      this.markRect(x, z, 18, 10);
      return;
    }
  }

  // -------------------------------------------------------------------------
  // Outer strips: low rise buildings between the grid ring road and the coast.
  // -------------------------------------------------------------------------
  buildOuterStrips() {
    // West strip: x in [-470, -372]
    const zStart = -468, zEnd = 369;
    const step = 44;
    for (let z = zStart; z + step <= zEnd + 1; z += step) {
      this.resetLots();
      const zc = z + step / 2;
      const zone = zoneAt(-420, zc);
      // front row (facing the x = -360 road)
      const fd = this.r(26, 32);
      const fx = -374 - fd / 2;
      const fw = Math.min(this.r(28, 38), step - 6);
      const frontOk = this.rectFree(fx, zc, fd, fw, 2) && zoneAt(fx, zc) === zone;
      if (frontOk) {
        const face = 'px';
        if (zone === 'NEON STRIP') {
          this.hotel(fx, zc, fd, fw, this.r(11, 30), { facing: face });
        } else if (zone === 'WESTSIDE') {
          if (this.chance(0.55)) this.house(fx, zc, fd, fw, this.r(4.2, 8), { facing: face });
          else this.apartment(fx, zc, fd, fw, this.r(8, 20), { shops: this.chance(0.35), facing: face });
        } else {
          if (this.chance(0.45)) this.warehouse(fx, zc, fd, fw, this.r(6, 10), { facing: face });
          else this.apartment(fx, zc, fd, fw, this.r(10, 26), { shops: this.chance(0.5), facing: face });
        }
      }
      // back row
      const bd = this.r(24, 30);
      const bx = -446 - bd / 2;
      const bw = Math.min(this.r(26, 36), step - 8);
      if (this.rectFree(bx, zc + this.r(-4, 4), bd, bw, 2)) {
        const face = this.chance(0.5) ? 'px' : this.pick(['pz', 'nz']);
        if (zone === 'WESTSIDE') {
          this.house(bx, zc, bd, bw, this.r(4.2, 8.4), { facing: face });
        } else if (zone === 'NEON STRIP') {
          this.apartment(bx, zc, bd, bw, this.r(9, 22), { shops: false, face });
        } else {
          if (this.chance(0.5)) this.warehouse(bx, zc, bd, bw, this.r(6, 9), { facing: face });
          else this.apartment(bx, zc, bd, bw, this.r(8, 20), { shops: false, face });
        }
      }
      // gap greenery
      for (let k = 0; k < 2; k++) {
        const px = this.r(-466, -376), pz = zc + this.r(-step / 2 + 2, step / 2 - 2);
        if (this.rectFree(px, pz, 2, 2, 0.5)) this.palm(px, pz, this.r(6, 11));
      }
    }

    // North strip: z in [-470, -372], x in [-354, 368] (park occupies the middle)
    const xStart = -354, xEnd = 366;
    const xstep = 46;
    for (let x = xStart; x + xstep <= xEnd + 1; x += xstep) {
      this.resetLots();
      const xc = x + xstep / 2;
      if (xc > PARK.x0 - 4 && xc < PARK.x1 + 4) continue;
      if (isBeach(xc, -430)) continue;
      const zone = zoneAt(xc, -430);
      const fd = this.r(26, 32);
      const fz = -374 - fd / 2;
      const fw = Math.min(this.r(28, 38), xstep - 6);
      if (this.rectFree(xc, fz, fw, fd, 2)) {
        const face = 'pz';
        if (zone === 'WESTSIDE') {
          if (this.chance(0.55)) this.house(xc, fz, fw, fd, this.r(4.2, 8), { facing: face });
          else this.apartment(xc, fz, fw, fd, this.r(8, 20), { shops: this.chance(0.35), facing: face });
        } else {
          if (this.chance(0.4)) this.house(xc, fz, fw, fd, this.r(4.2, 7.5), { facing: face });
          else this.apartment(xc, fz, fw, fd, this.r(9, 24), { shops: this.chance(0.5), facing: face });
        }
      }
      const bd = this.r(24, 30);
      const bz = -446 - bd / 2;
      const bw = Math.min(this.r(26, 36), xstep - 8);
      if (this.rectFree(xc + this.r(-4, 4), bz, bw, bd, 2)) {
        const face = this.chance(0.5) ? 'pz' : this.pick(['px', 'nx']);
        this.apartment(xc, bz, bw, bd, this.r(8, 20), { shops: false, face });
      }
      for (let k = 0; k < 2; k++) {
        const px = xc + this.r(-xstep / 2 + 2, xstep / 2 - 2), pz = this.r(-466, -376);
        if (this.rectFree(px, pz, 2, 2, 0.5)) this.palm(px, pz, this.r(6, 11));
      }
    }
  }

  buildDistrictBlocks() {
    const blocks = makeBlocks();
    for (const block of blocks) {
      if (block.custom) continue;
      this.fillBlock(block);
    }
    this.buildOuterStrips();
  }

  // -------------------------------------------------------------------------
  // Beach kit
  // -------------------------------------------------------------------------
  umbrella(x, z, caHex, cbHex) {
    addCylinder(this.b.detail, x, z, 0.02, 2.35, 0.055, 0.05, 5, tint(0xd8d4cc, 1));
    const apex = [x, 2.62, z];
    const rimY = 2.08, r = 1.75;
    const n = 8;
    const ca = tint(caHex, 1), cb = tint(cbHex || caHex, 0.85);
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * TAU, a1 = ((i + 1) / n) * TAU;
      const p0 = [x + Math.cos(a0) * r, rimY, z + Math.sin(a0) * r];
      const p1 = [x + Math.cos(a1) * r, rimY, z + Math.sin(a1) * r];
      addTri(this.b.detail, apex, p0, p1, i % 2 === 0 ? ca : cb);
    }
    addBox(this.b.detail, x, 2.6, z, 0.16, 0.22, 0.16, tint(0xe8e2d6, 1));
    // beach towel
    if (this.chance(0.65)) {
      const tx = x + this.r(-2.4, 2.4), tz = z + this.r(-2.4, 2.4);
      const c = tint(this.pick(PAL.accents), 1);
      addQuad(this.b.detail,
        [tx - 0.55, 0.045, tz - 0.95], [tx + 0.55, 0.045, tz - 0.95],
        [tx + 0.55, 0.045, tz + 0.95], [tx - 0.55, 0.045, tz + 0.95], c);
    }
    this.addCircle(x, z, 0.3);
  }

  beachChair(x, z, heading, colorHex) {
    const [rx, rz] = this.rotPoint(heading, 1, 0);
    const [fx, fz] = this.rotPoint(heading, 0, 1);
    const c = tint(colorHex, 1);
    const w = Math.abs(rx) * 0.62 + Math.abs(fx) * 0.6;
    const d = Math.abs(rz) * 0.62 + Math.abs(fz) * 0.6;
    addBox(this.b.detail, x, 0.3, z, w, 0.07, d, c);
    addBox(this.b.detail, x - fx * 0.32, 0.34, z - fz * 0.32,
      Math.abs(rx) * 0.62 + Math.abs(fx) * 0.08, 0.58,
      Math.abs(rz) * 0.62 + Math.abs(fz) * 0.08, c);
    addBox(this.b.detail, x, 0.12, z, Math.abs(rx) * 0.5 + Math.abs(fx) * 0.5, 0.2,
      Math.abs(rz) * 0.5 + Math.abs(fz) * 0.5, tint(0xd8d4cc, 1));
  }

  volleyballNet(cx, cz, alongX) {
    const half = 3.2;
    const postCol = tint(0xbfc4c8, 1);
    for (const s of [-1, 1]) {
      const px = cx + (alongX ? half * s : 0);
      const pz = cz + (alongX ? 0 : half * s);
      addCylinder(this.b.detail, px, pz, 0.02, 2.6, 0.09, 0.07, 5, postCol);
      this.addCircle(px, pz, 0.25);
    }
    const netCol = tint(0xf0efe8, 1);
    for (let i = 0; i < 5; i++) {
      const y = 1.45 + i * 0.26;
      addBox(this.b.detail, cx, y, cz, alongX ? half * 2 : 0.03, 0.03, alongX ? 0.03 : half * 2, netCol);
    }
    for (let i = 0; i <= 6; i++) {
      const t = -half + (i * (half * 2)) / 6;
      addBox(this.b.detail, cx + (alongX ? t : 0), 1.45, cz + (alongX ? 0 : t),
        0.03, 1.15, 0.03, netCol);
    }
  }

  lifeguardTower(x, z, heading, accentHex) {
    const accent = tint(accentHex || 0xe0483a, 1);
    const white = tint(0xf0ece2, 1);
    const [rx, rz] = this.rotPoint(heading, 1, 0);
    const [fx, fz] = this.rotPoint(heading, 0, 1);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const lx = x + rx * sx * 1.25 + fx * sz * 1.05;
        const lz = z + rz * sx * 1.25 + fz * sz * 1.05;
        addBox(this.b.detail, lx, 0.02, lz, 0.17, 2.75, 0.17, tint(0x6d5a48, 1));
        this.addCircle(lx, lz, 0.25);
      }
    }
    addBox(this.b.detail, x, 2.7, z,
      Math.abs(rx) * 3.3 + Math.abs(fx) * 2.8, 0.18, Math.abs(rz) * 3.3 + Math.abs(fz) * 2.8, white);
    addBox(this.b.detail, x, 2.88, z,
      Math.abs(rx) * 2.4 + Math.abs(fx) * 2.2, 2.0, Math.abs(rz) * 2.4 + Math.abs(fz) * 2.2, white);
    addBox(this.b.detail, x, 3.3, z,
      Math.abs(rx) * 2.45 + Math.abs(fx) * 2.25, 0.42, Math.abs(rz) * 2.45 + Math.abs(fz) * 2.25, accent);
    // window
    addBox(this.b.detail, x + fx * 1.14, 3.55, z + fz * 1.14,
      Math.abs(rx) * 1.3 + Math.abs(fx) * 0.08, 0.72, Math.abs(rz) * 1.3 + Math.abs(fz) * 0.08,
      tint(0x24323c, 1));
    // roof
    addBox(this.b.detail, x, 4.88, z,
      Math.abs(rx) * 3.5 + Math.abs(fx) * 3.0, 0.16, Math.abs(rz) * 3.5 + Math.abs(fz) * 3.0, accent);
    addBox(this.b.detail, x, 5.04, z,
      Math.abs(rx) * 3.1 + Math.abs(fx) * 2.6, 0.5, Math.abs(rz) * 3.1 + Math.abs(fz) * 2.6, white);
    // access ramp
    const r0x = x - rx * 1.4, r0z = z - rz * 1.4;
    const r1x = x - rx * 1.4 + fx * 3.2, r1z = z - rz * 1.4 + fz * 3.2;
    addQuad(this.b.detail,
      [r0x - rx * 0.55, 2.75, r0z - rz * 0.55], [r0x + rx * 0.55, 2.75, r0z + rz * 0.55],
      [r1x + rx * 0.55, 0.06, r1z + rz * 0.55], [r1x - rx * 0.55, 0.06, r1z - rz * 0.55],
      tint(0xc9c2b4, 1));
    // flag pole + flags
    addBox(this.b.detail, x + fx * 1.3, 5.5, z + fz * 1.3, 0.07, 3.2, 0.07, tint(0xd8d4cc, 1));
    addQuad(this.b.detail,
      [x + fx * 1.3, 8.4, z + fz * 1.3], [x + fx * 1.3 + rx * 1.1, 8.1, z + fz * 1.3 + rz * 1.1],
      [x + fx * 1.3 + rx * 1.1, 7.5, z + fz * 1.3 + rz * 1.1], [x + fx * 1.3, 7.8, z + fz * 1.3],
      accent);
    // small sign
    const face = Math.abs(fx) > Math.abs(fz) ? (fx > 0 ? 'px' : 'nx') : (fz > 0 ? 'pz' : 'nz');
    this.signQuad(SIGN_CELL.BEACH, x, 4.35, z + fz * 1.15, 2.2, 0.62, face);
    this.addCircle(x, z, 1.9);
  }

  firePit(x, z) {
    const n = 7;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      addBox(this.b.detail, x + Math.cos(a) * 1.2, 0.04, z + Math.sin(a) * 1.2,
        0.55, 0.32, 0.55, tint(this.pick([0x8a8378, 0x6f6a62, 0x9a9186]), 1));
    }
    this.nBox(x, 0.1, z, 0.7, 0.16, 0.7, 0xff7a1e);
    this.groundGlow(x, 0.13, z, 2.6, 0xff8a2e);
    this.addCircle(x, z, 1.5);
  }

  rowBoat(x, z, heading) {
    const pts = [];
    const L = 3.4, W = 1.15;
    const sides = 8;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * TAU;
      pts.push([x + Math.cos(a) * L * 0.5, z + Math.sin(a) * W * 0.5]);
    }
    addPrism(this.b.detail, pts, 0.03, 0.55, tint(0xd9d2c4, 1), { topColor: tint(0xd9d2c4, 1) });
    const inner = pts.map((p) => [x + (p[0] - x) * 0.72, z + (p[1] - z) * 0.72]);
    addPrism(this.b.detail, inner, 0.3, 0.56, tint(0x3a332c, 1), { topColor: tint(0x2f4b5a, 1) });
    addBox(this.b.detail, x, 0.0, z, 0.9, 0.1, 0.5, tint(0x8a4f2f, 1));
    this.addCircle(x, z, 2.0);
  }

  // -------------------------------------------------------------------------
  // Palm Park
  // -------------------------------------------------------------------------
  fountain(cx, cz) {
    const stone = tint(0xbfb6a8, 1);
    const stone2 = tint(0xd4cbbb, 1);
    this.pQuad(cx - 17, cz - 17, cx + 17, cz + 17, 0.05, 0xb9b0a2, 0.98);
    // outer basin
    addCylinder(this.b.detail, cx, cz, 0.05, 0.9, 7.2, 7.2, 20, stone, { capTop: false });
    addRing(this.b.detail, cx, cz, 0.9, 6.2, 7.2, 20, stone2);
    addDisc(this.b.detail, cx, cz, 0.62, 6.2, 20, rgb(0x2f8fa8), true);
    // tiered centre
    addCylinder(this.b.detail, cx, cz, 0.05, 1.5, 1.5, 1.2, 12, stone);
    addCylinder(this.b.detail, cx, cz, 1.5, 1.85, 2.7, 2.7, 14, stone2, { capTop: false });
    addRing(this.b.detail, cx, cz, 1.85, 2.3, 2.7, 14, stone);
    addDisc(this.b.detail, cx, cz, 1.62, 2.3, 14, rgb(0x2f8fa8), true);
    addCylinder(this.b.detail, cx, cz, 1.85, 2.9, 0.85, 0.6, 8, stone);
    addCylinder(this.b.detail, cx, cz, 2.9, 3.25, 1.5, 1.5, 12, stone2, { capTop: false });
    addDisc(this.b.detail, cx, cz, 3.12, 1.25, 12, rgb(0x2f8fa8), true);
    addCylinder(this.b.detail, cx, cz, 3.25, 4.1, 0.3, 0.12, 6, tint(0x9a8a6a, 1));
    // neon rim + water glow
    addRing(this.b.neon, cx, cz, 0.95, 6.45, 6.9, 20, rgb(0x00f0ff));
    this.groundGlow(cx, 0.12, cz, 16, 0x1f8fbf);
    // animated jets (additive mesh, cheap scale pulse)
    const jb = new MeshBuilder('jets');
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU;
      const r0 = i % 2 === 0 ? 2.2 : 1.4;
      const ox = Math.cos(a) * r0, oz = Math.sin(a) * r0;
      const hh = i % 2 === 0 ? 6.5 : 4.6;
      const w = 0.1;
      const col = rgb(0xa8ecff);
      addQuad(jb,
        [ox - w, 1.2, oz], [ox + w, 1.2, oz], [ox * 1.4 + w, hh, oz * 1.4], [ox * 1.4 - w, hh, oz * 1.4], col);
      addQuad(jb,
        [ox, 1.2, oz - w], [ox, 1.2, oz + w], [ox * 1.4, hh, oz * 1.4 + w], [ox * 1.4, hh, oz * 1.4 - w], col);
    }
    const jets = new THREE.Mesh(jb.toGeometry(), this.mats.beam);
    jets.name = 'fountainJets';
    jets.position.set(cx, 0, cz);
    jets.frustumCulled = true;
    this.animated.push({ object: jets, type: 'pulseScale', base: 1, amp: 0.16, speed: 2.1, axis: 'y' });
    this.addCircle(cx, cz, 7.4);
  }

  gazebo(cx, cz) {
    const deck = tint(0x8a6a4a, 1);
    const pts = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + Math.PI / 8;
      pts.push([cx + Math.cos(a) * 5, cz + Math.sin(a) * 5]);
    }
    addPrism(this.b.detail, pts, 0.08, 0.42, deck);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      const px = cx + Math.cos(a) * 4.1, pz = cz + Math.sin(a) * 4.1;
      addBox(this.b.detail, px, 0.42, pz, 0.2, 3.2, 0.2, tint(0xe8e2d6, 1));
      this.addCircle(px, pz, 0.25);
    }
    addCylinder(this.b.detail, cx, cz, 3.6, 4.6, 5.3, 0.2, 8, tint(0xb04a3a, 1));
    addCylinder(this.b.detail, cx, cz, 4.6, 5.2, 0.25, 0.05, 6, tint(0x8a3a2c, 1));
    addRing(this.b.neon, cx, cz, 3.66, 5.0, 5.25, 8, rgb(0xff2d95));
    this.bench(cx, cz + 2.0, Math.PI);
    this.bench(cx, cz - 2.0, 0);
  }

  pond(cx, cz, rx, rz) {
    const pts = [];
    const sides = 12;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * TAU;
      const rr = 1 + 0.16 * Math.sin(a * 3 + 1.3);
      pts.push([cx + Math.cos(a) * rx * rr, cz + Math.sin(a) * rz * rr]);
    }
    addPrism(this.b.detail, pts, 0.02, 0.1, tint(0x6f7a52, 1), { topColor: rgb(0x357f96) });
    // reeds + lily pads
    for (let i = 0; i < 18; i++) {
      const a = this.r(0, TAU);
      const px = cx + Math.cos(a) * rx * this.r(0.9, 1.12);
      const pz = cz + Math.sin(a) * rz * this.r(0.9, 1.12);
      addBox(this.b.detail, px, 0.08, pz, 0.1, this.r(0.5, 1.1), 0.1, tint(0x5d7a3e, 1));
    }
    for (let i = 0; i < 8; i++) {
      const a = this.r(0, TAU);
      const px = cx + Math.cos(a) * rx * this.r(0.2, 0.8);
      const pz = cz + Math.sin(a) * rz * this.r(0.2, 0.8);
      addDisc(this.b.detail, px, pz, 0.11, this.r(0.5, 1.0), 6, tint(0x4f8a3e, 1));
    }
    addDisc(this.b.neon, cx, cz, 0.105, rx * 0.85, 12, rgb(0x1a4f66));
    this.addCircle(cx, cz, Math.min(rx, rz) * 0.82);
  }

  parkArch(cx, cz, textCell, labelFace) {
    const stone = tint(0xc9bfae, 1);
    for (const s of [-1, 1]) {
      addBox(this.b.detail, cx + s * 4.4, 0.06, cz, 1.5, 6.2, 1.5, stone);
      addBox(this.b.detail, cx + s * 4.4, 6.2, cz, 1.9, 0.4, 1.9, tint(0xb3a794, 1));
      this.addBoxCollider(cx + s * 4.4, cz, 1.6, 1.6, 6.6, 'sign');
      this.addCircle(cx + s * 4.4, cz, 1.1);
    }
    addBox(this.b.detail, cx, 6.1, cz, 10.4, 1.5, 1.5, stone);
    this.signQuad(textCell, cx, 6.85, cz + (labelFace === 'pz' ? 0.78 : -0.78), 7.2, 1.15, labelFace);
    this.signFrame(cx, 6.85, cz + (labelFace === 'pz' ? 0.6 : -0.6), 7.2, 1.15, labelFace, 0x00f0ff);
    this.glowQuad(cx, 6.85, cz + (labelFace === 'pz' ? 0.9 : -0.9), 10, 3.2, labelFace, 0x00f0ff, 0.35);
    // flanking palms
    this.palm(cx - 7.5, cz, 9);
    this.palm(cx + 7.5, cz, 9);
  }

  buildPark() {
    this.resetLots();
    // main east-west path and three north-south connector paths
    addGroundQuad(this.b.pave, -234, -393.5, 234, -386.5, 0.055, tint(0xb9ab94, 1), { tile: 4, uOffset: 2, vOffset: 5 });
    for (const px of [-140, 0, 140]) {
      addGroundQuad(this.b.pave, px - 3, -470, px + 3, -386.5, 0.055, tint(0xb9ab94, 1), { tile: 4 });
      this.markRect(px, -430, 7, 84);
    }
    this.markRect(0, -390, 470, 8);
    for (const px of [-140, 0, 140]) {
      addGroundQuad(this.b.pave, px - 2.2, -386.5, px + 2.2, -369, 0.055, tint(0xb9ab94, 1), { tile: 4 });
    }
    this.fountain(0, -424);
    this.markRect(0, -424, 36, 36);
    this.gazebo(138, -424);
    this.markRect(138, -424, 14, 14);
    this.pond(-150, -446, 16, 11);
    this.markRect(-150, -446, 34, 24);

    // hedges along the main path
    for (let x = -210; x <= 210; x += 46) {
      if (Math.abs(x) < 22) continue;
      addBox(this.b.detail, x, 0.03, -382.2, 12, 0.95, 1.1, tint(0x4b7a3e, 1));
      addBox(this.b.detail, x, 0.03, -397.8, 12, 0.95, 1.1, tint(0x4b7a3e, 1));
    }
    // palms
    let palms = 0;
    for (let k = 0; k < 110 && palms < 46; k++) {
      const x = this.r(-232, 232);
      const z = this.r(-466, -376);
      if (!this.rectFree(x, z, 3, 3, 1)) continue;
      this.palm(x, z, this.r(7, 13));
      palms++;
    }
    // benches + park lamps along the main path
    for (let i = 0; i < 9; i++) {
      const x = -200 + i * 50;
      this.bench(x, -399.5, 0);
      if (i % 2 === 0) this.streetLight(x + 12, -377.5, 0, -1);
    }
    // entrance arch facing the z = -360 road
    this.parkArch(0, -373.6, SIGN_CELL.PARK, 'pz');
    // low stone wall along the park edge with gaps at the entrances
    for (let x = -238; x <= 238; x += 12) {
      if (Math.abs(x) < 14 || Math.abs(Math.abs(x) - 140) < 8) continue;
      addBox(this.b.detail, x, 0.03, -370.6, 10.5, 0.55, 0.7, tint(0xb3a794, 1));
    }
  }

  // -------------------------------------------------------------------------
  // Beaches (east + south) and the pier
  // -------------------------------------------------------------------------
  buildBeach() {
    this.resetLots();
    const boardwalk = 0xb7a68d;
    // east boardwalk + south boardwalk (south is drawn full width to avoid overlap)
    addGroundQuad(this.b.pave, 371.2, -470, 380, 371.2, 0.07, tint(boardwalk, 1), { tile: 3.2 });
    addGroundQuad(this.b.pave, -470, 371.2, 470, 380, 0.07, tint(boardwalk, 1), { tile: 3.2 });
    // boardwalk kerb strips
    for (const z of [-470, 371.2]) {
      addBox(this.b.detail, 375.6, 0.02, z + 4.4, 8.8, 0.1, 0.3, tint(0x8f8474, 1));
    }
    // palms lining the beaches
    for (let z = -440; z <= 340; z += 36) {
      if (z > 96 && z < 144) continue; // pier approach
      if (this.nearReserved(392, z, 6)) continue;
      this.palm(392 + this.r(-2, 3), z + this.r(-6, 6), this.r(6, 11));
    }
    for (let x = -440; x <= 440; x += 40) {
      this.palm(x + this.r(-6, 6), 392 + this.r(-2, 3), this.r(6, 11));
    }
    // lifeguard towers
    const guards = [
      [432, -168, Math.PI / 2, 0xe0483a],
      [434, 60, Math.PI / 2, 0xf0b429],
      [436, 172, Math.PI / 2, 0xe0483a],
      [432, 298, Math.PI / 2, 0xf0b429],
      [-148, 430, 0, 0xe0483a],
      [120, 430, 0, 0xf0b429],
      [332, 430, 0, 0xe0483a],
    ];
    for (const [gx, gz, gh, gc] of guards) this.lifeguardTower(gx, gz, gh, gc);

    // umbrellas + chairs
    for (let k = 0; k < 34; k++) {
      const east = this.chance(0.66);
      const x = east ? this.r(398, 458) : this.r(-430, 430);
      const z = east ? this.r(-430, 340) : this.r(398, 458);
      if (east && z > 96 && z < 144) continue;
      if (this.nearReserved(x, z, 5)) continue;
      if (this.chance(0.5)) this.umbrella(x, z, this.pick(PAL.neonPastels), this.pick(PAL.neonPastels));
      else this.beachChair(x + this.r(-1, 1), z + this.r(-1, 1), this.r(0, TAU), this.pick(PAL.neonPastels));
      if (this.chance(0.35)) this.beachChair(x + this.r(-2, 2), z + this.r(-2, 2), this.r(0, TAU), this.pick(PAL.neonPastels));
    }
    for (const [nx, nz, ax] of [[448, 40, false], [448, 226, true], [-260, 442, true], [240, 442, false]]) {
      if (this.nearReserved(nx, nz, 8)) continue;
      this.volleyballNet(nx, nz, ax);
    }
    this.firePit(452, -70);
    this.firePit(452, 200);
    this.rowBoat(424, -240, 0.3);
    this.rowBoat(-330, 448, 1.4);
    // showers
    for (const [sx, sz] of [[396, -110], [396, 250], [-120, 396], [260, 396]]) {
      addCylinder(this.b.detail, sx, sz, 0.05, 2.6, 0.09, 0.07, 5, tint(0x8f9aa2, 1));
      addBox(this.b.detail, sx, 2.6, sz, 0.5, 0.12, 0.5, tint(0x8f9aa2, 1));
      this.addCircle(sx, sz, 0.3);
    }
    // boardwalk lamps
    for (let i = 0; i < 14; i++) {
      const z = -430 + i * 60;
      if (z > 100 && z < 140) continue;
      this.streetLight(374.4, z, 1, 0);
    }
    for (let i = 0; i < 16; i++) {
      const x = -440 + i * 58;
      this.streetLight(x, 374.4, 0, 1);
    }
    // boardwalk benches
    for (let i = 0; i < 6; i++) this.bench(374.0, -300 + i * 110, -Math.PI / 2);
    for (let i = 0; i < 6; i++) this.bench(-360 + i * 140, 374.0, Math.PI);
  }

  nearReserved(x, z, pad = 0) {
    for (const c of this.reserved) {
      const dx = x - c.x, dz = z - c.z;
      if (dx * dx + dz * dz < (c.r + pad) * (c.r + pad)) return true;
    }
    return false;
  }

  pierLamp(x, z) {
    const steel = tint(0x3f4247, 1);
    addCylinder(this.b.detail, x, z, PIER_DECK_Y, 4.3, 0.12, 0.08, 6, steel);
    addBox(this.b.detail, x, 4.1, z, 0.75, 0.2, 0.75, tint(0x2c2f33, 1));
    this.nBox(x, 4.06, z, 0.55, 0.14, 0.55, 0xffd9a0);
    this.groundGlow(x, PIER_DECK_Y + 0.02, z, 4.5, 0xffb347);
    this.addCircle(x, z, 0.3);
  }

  buildPier() {
    const deckTop = PIER_DECK_Y;
    // deck planks
    addGroundQuad(this.b.pave, PIER.x0, PIER.z - PIER.halfW, PIER.x1, PIER.z + PIER.halfW, deckTop,
      tint(0x9a7a55, 1), { tile: 3 });
    // plank seams
    for (let x = PIER.x0 + 1.4; x < PIER.x1; x += 2.6) {
      this.markQuad(x - 0.05, PIER.z - PIER.halfW + 0.3, x + 0.05, PIER.z + PIER.halfW - 0.3,
        deckTop + 0.012, 0x5b452f);
    }
    // fascia + edge beams
    const darkWood = tint(0x5c442c, 1);
    addBox(this.b.detail, (PIER.x0 + PIER.x1) / 2, deckTop - 0.75, PIER.z - PIER.halfW + 0.15,
      PIER.x1 - PIER.x0, 0.95, 0.4, darkWood);
    addBox(this.b.detail, (PIER.x0 + PIER.x1) / 2, deckTop - 0.75, PIER.z + PIER.halfW - 0.15,
      PIER.x1 - PIER.x0, 0.95, 0.4, darkWood);
    addBox(this.b.detail, PIER.x1 - 0.15, deckTop - 0.75, PIER.z, 0.4, 0.95, PIER.halfW * 2, darkWood);
    // piles
    for (let x = PIER.x0 + 6; x <= PIER.x1 - 1; x += 12) {
      for (const pz of [PIER.z - PIER.halfW + 1.6, PIER.z + PIER.halfW - 1.6]) {
        addCylinder(this.b.detail, x, pz, -2.9, deckTop, 0.38, 0.34, 6, tint(0x4a3826, 1));
      }
    }
    // railings
    for (const rz of [PIER.z - PIER.halfW + 0.35, PIER.z + PIER.halfW - 0.35]) {
      for (let x = PIER.x0 + 6; x <= PIER.x1 - 0.5; x += 4) {
        addBox(this.b.detail, x, deckTop, rz, 0.11, 1.15, 0.11, tint(0x6d5a48, 1));
      }
      addBox(this.b.detail, (PIER.x0 + 6 + PIER.x1) / 2, deckTop + 0.72, rz,
        PIER.x1 - PIER.x0 - 6, 0.09, 0.09, tint(0x7d6a55, 1));
      addBox(this.b.detail, (PIER.x0 + 6 + PIER.x1) / 2, deckTop + 1.12, rz,
        PIER.x1 - PIER.x0 - 6, 0.09, 0.09, tint(0x7d6a55, 1));
      this.addCollider(PIER.x0 + 6, PIER.x1, rz - 0.16, rz + 0.16, 1.45, 'railing');
    }
    // end railing
    for (let z = PIER.z - PIER.halfW + 1; z <= PIER.z + PIER.halfW - 1; z += 3) {
      addBox(this.b.detail, PIER.x1 - 0.6, deckTop, z, 0.11, 1.15, 0.11, tint(0x6d5a48, 1));
    }
    addBox(this.b.detail, PIER.x1 - 0.6, deckTop + 0.72, PIER.z, 0.09, 0.09, PIER.halfW * 2 - 2, tint(0x7d6a55, 1));
    this.addCollider(PIER.x1 - 0.8, PIER.x1 - 0.4, PIER.z - PIER.halfW + 1, PIER.z + PIER.halfW - 1, 1.45, 'railing');
    // entrance arch (over the boardwalk, facing back toward the beach)
    const archX = PIER.x0 + 2.2;
    for (const s of [-1, 1]) {
      addBox(this.b.detail, archX, deckTop, PIER.z + s * 8.2, 1.0, 6.0, 1.0, tint(0xd6c7ae, 1));
      this.addBoxCollider(archX, PIER.z + s * 8.2, 1.1, 1.1, 6.4, 'sign');
    }
    addBox(this.b.detail, archX, deckTop + 5.6, PIER.z, 1.2, 1.3, 17.4, tint(0xd6c7ae, 1));
    this.signQuad(SIGN_CELL.PIER, archX - 0.65, deckTop + 6.25, PIER.z, 7.4, 1.1, 'nx');
    this.signFrame(archX - 0.5, deckTop + 6.25, PIER.z, 7.4, 1.1, 'nx', 0x00f0ff);
    this.glowQuad(archX - 0.9, deckTop + 6.25, PIER.z, 11, 3.4, 'nx', 0x00f0ff, 0.4);
    // lamps, benches, bins, ticket booth
    for (let x = PIER.x0 + 10; x <= PIER.x1 - 8; x += 26) {
      this.pierLamp(x, PIER.z - 7.2);
      this.pierLamp(x + 13, PIER.z + 7.2);
    }
    for (let x = PIER.x0 + 24; x <= PIER.x1 - 20; x += 46) {
      this.bench(x, PIER.z - 8.2, 0);
      this.bench(x + 20, PIER.z + 8.2, Math.PI);
    }
    // ticket booth
    const bx = PIER.x0 + 128, bz = PIER.z - 6.2;
    addBox(this.b.detail, bx, deckTop, bz, 5.2, 2.7, 3.0, tint(0xe6dccb, 1));
    addBox(this.b.detail, bx, deckTop + 2.7, bz, 5.8, 0.24, 3.6, tint(0x8f5a4a, 1));
    addBox(this.b.detail, bx, deckTop + 1.0, bz + 1.55, 3.4, 1.1, 0.14, tint(0x2a3038, 1));
    this.nBox(bx, deckTop + 2.2, bz + 1.6, 3.0, 0.16, 0.1, 0xff2d95);
    this.signQuad(SIGN_CELL.ARCADE, bx, deckTop + 3.35, bz + 1.85, 3.4, 1.0, 'pz');
    this.addBoxCollider(bx, bz, 5.2, 3.0, 2.9, 'booth');
    // bins
    for (let x = PIER.x0 + 40; x < PIER.x1 - 20; x += 70) this.trashBin(x, PIER.z + 8.6);
  }

  // -------------------------------------------------------------------------
  // Street furniture along the road grid
  // -------------------------------------------------------------------------
  nearGrid(v, pad) {
    for (const L of GRID_LINES) if (Math.abs(v - L) < pad) return true;
    return false;
  }

  buildStreetProps() {
    this.resetLots();
    const spawns = [PLAYER_SPAWN, ...VEHICLE_SPAWN, ...COLLECTIBLE_SPOTS];
    const nearPOI = (x, z, pad) => {
      for (const p of spawns) {
        const dx = p.x - x, dz = p.z - z;
        if (dx * dx + dz * dz < pad * pad) return true;
      }
      return false;
    };
    // Street lights hug the kerb (8.8 m from the road centreline) while the
    // boulevard palms sit at the back of the sidewalk (10.8 m), leaving the
    // 9.8 m pedestrian line clear.
    for (let li = 0; li < GRID_LINES.length; li++) {
      const L = GRID_LINES[li];
      const side = li % 2 === 0 ? -1 : 1;
      for (let z = -336 + (li % 3) * 16; z <= 336; z += 56) {
        if (this.nearGrid(z, 19)) continue;
        const x = L + side * 8.8;
        if (nearPOI(x, z, 7)) continue;
        this.streetLight(x, z, -side, 0);
      }
      for (let x = -336 + (li % 3) * 16; x <= 336; x += 56) {
        if (this.nearGrid(x, 19)) continue;
        const z = L + side * 8.8;
        if (nearPOI(x, z, 7)) continue;
        this.streetLight(x, z, 0, -side);
      }
      for (let z = -324 + (li % 2) * 24; z <= 324; z += 84) {
        if (this.nearGrid(z, 21)) continue;
        const x = L - side * 10.8;
        if (nearPOI(x, z, 6)) continue;
        this.palm(x, z, this.r(6.5, 10.5), { cutout: true });
      }
      for (let x = -324 + (li % 2) * 24; x <= 324; x += 84) {
        if (this.nearGrid(x, 21)) continue;
        const z = L - side * 10.8;
        if (nearPOI(x, z, 6)) continue;
        this.palm(x, z, this.r(6.5, 10.5), { cutout: true });
      }
    }
    // hydrants: a couple per road, mid block, kerbside
    for (let li = 0; li < GRID_LINES.length; li++) {
      const L = GRID_LINES[li];
      for (const z of [-300 + (li % 4) * 40, -60 + (li % 3) * 50, 200]) {
        const x = L + (li % 2 === 0 ? 8.8 : -8.8);
        if (nearPOI(x, z, 4)) continue;
        this.hydrant(x, z);
      }
    }
    // bins at the back of sidewalk corners
    for (const [bx, bz] of [[-349.1, -349.1], [109.1, -229.1], [-229.1, 109.1], [349.1, 109.1],
      [229.1, 229.1], [-109.1, -109.1], [109.1, 109.1], [349.1, -229.1]]) {
      if (nearPOI(bx, bz, 4)) continue;
      this.trashBin(bx, bz);
    }
    // bus stops (kerbside shelters facing the road)
    const busStops = [
      [-369.6, -140, Math.PI / 2], [-369.6, 120, Math.PI / 2],
      [231.4, -60, Math.PI / 2], [-231.4, -150, -Math.PI / 2],
      [-351.4, -150, -Math.PI / 2], [100, 248.6, Math.PI],
      [-60, 8.6, Math.PI], [111.4, 60, Math.PI / 2],
    ];
    for (const [bx, bz, bh] of busStops) {
      if (nearPOI(bx, bz, 9)) continue;
      this.busStop(bx, bz, bh);
    }
    // traffic lights at the busiest junctions
    const junctions = [
      [0, -120], [120, -120], [-120, 0], [0, 0], [120, 0],
      [-240, -120], [240, -120], [-120, 240],
    ];
    for (const [jx, jz] of junctions) {
      this.trafficLight(jx + 12, jz + 9.6, 0, -1);   // arm north over the E-W road
      this.trafficLight(jx - 12, jz - 9.6, 0, 1);    // arm south over the E-W road
      this.trafficLight(jx - 9.6, jz + 12, 1, 0);    // arm east over the N-S road
      this.trafficLight(jx + 9.6, jz - 12, -1, 0);   // arm west over the N-S road
    }
    // benches on wide sidewalks near the park
    for (let i = 0; i < 8; i++) {
      const x = -300 + i * 90;
      if (nearPOI(x, -369.2, 6)) continue;
      this.bench(x, -369.2, 0);
    }
    // roadside / paseo billboards (kept off the pedestrian lines)
    this.billboard(0, -369.6, 30, 16, 7, 'px');
    this.billboard(1, 50, -374.8, 16, 7, 'pz');
    this.billboard(0, 374.4, -160, 16, 7, 'nx');
  }

  // -------------------------------------------------------------------------
  // Build everything in a deterministic order (landmarks are called after by
  // city.js, then finalizeStaticMesh()).
  // -------------------------------------------------------------------------
  buildAll() {
    this.buildTerrain();
    this.buildRoads();
    this.buildSidewalks();
    this.buildDistrictBlocks();
    this.buildPark();
    this.buildBeach();
    this.buildPier();
    this.buildStreetProps();
  }

  // -------------------------------------------------------------------------
  // Props: palms, street furniture, signs, beach kit
  // -------------------------------------------------------------------------
  // Rotate a local 2D offset (right, forward) into world space for heading h.
  rotPoint(h, lx, lz) {
    const c = Math.cos(h), s = Math.sin(h);
    return [-c * lx + s * lz, s * lx + c * lz];
  }

  palm(x, z, h = 9, opts = {}) {
    const lean = this.r(-0.9, 0.9), leanZ = this.r(-0.9, 0.9);
    const topX = x + lean, topZ = z + leanZ;
    const trunk = this.pick([0x7a5a3e, 0x8a6a4a, 0x6b4f36, 0x94765a]);
    const segs = 5;
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs, t1 = (i + 1) / segs;
      const tm = (t0 + t1) / 2;
      const r0 = 0.34 - t0 * 0.15;
      addCylinder(this.b.detail, x + (topX - x) * tm, z + (topZ - z) * tm,
        h * t0, h * t1, r0, r0 - 0.03, 5, tint(trunk, 1));
    }
    const crownY = h + 0.1;
    const fronds = 8;
    const greens = [0x3f7a3a, 0x4e8f45, 0x356b31, 0x5a9a4a, 0x2f6b34];
    for (let i = 0; i < fronds; i++) {
      const a = (i / fronds) * TAU + this.r(-0.18, 0.18);
      const len = h * this.r(0.26, 0.4);
      const dirX = Math.cos(a), dirZ = Math.sin(a);
      const perpX = -dirZ, perpZ = dirX;
      const base = [topX + dirX * 0.2, crownY, topZ + dirZ * 0.2];
      const mid = [topX + dirX * len * 0.55, crownY + len * 0.16, topZ + dirZ * len * 0.55];
      const tip = [topX + dirX * len, crownY - len * 0.32, topZ + dirZ * len];
      const w = 0.45 * (len / 3) + 0.25;
      const l = [mid[0] + perpX * w, mid[1], mid[2] + perpZ * w];
      const rr = [mid[0] - perpX * w, mid[1], mid[2] - perpZ * w];
      addTri(this.b.detail, base, l, tip, tint(this.pick(greens), this.r(0.9, 1.08)));
      addTri(this.b.detail, base, tip, rr, tint(this.pick(greens), this.r(0.85, 1.02)));
      if (this.chance(0.35)) {
        addTri(this.b.detail, base, [rr[0], rr[1] + 0.18, rr[2]], [l[0], l[1] + 0.18, l[2]],
          tint(0x2c5c2c, 1));
      }
    }
    addBox(this.b.detail, topX, crownY - 0.35, topZ, 0.55, 0.4, 0.55, tint(0x6b4f36, 1));
    if (opts.cutout) {
      addGroundQuad(this.b.pave, x - 1.0, z - 1.0, x + 1.0, z + 1.0, 0.075, rgb(0x4a4238), { tile: 2 });
    }
    this.addCircle(x, z, 0.5);
  }

  streetLight(x, z, dirX, dirZ) {
    // Selected lights are rebuilt as dynamic, knockable StreetProps.
    if (isBreakablePropAt('streetLight', x, z)) return;
    const steel = tint(0x3f4247, 1);
    addCylinder(this.b.detail, x, z, 0.14, 7.4, 0.17, 0.1, 6, steel);
    addBox(this.b.detail, x, 0.03, z, 0.55, 0.18, 0.55, steel);
    const ax = x + dirX * 1.8, az = z + dirZ * 1.8;
    addBox(this.b.detail, (x + ax) / 2, 7.18, (z + az) / 2,
      Math.abs(ax - x) + 0.26, 0.16, Math.abs(az - z) + 0.26, steel);
    addBox(this.b.detail, ax, 7.0, az, 1.0, 0.26, 1.0, tint(0x2c2f33, 1));
    this.nBox(ax, 6.94, az, 0.72, 0.14, 0.72, 0xffc46b);
    this.groundGlow(ax, 0.09, az, 5.6, 0xffb347);
    this.addCircle(x, z, 0.35);
  }

  trafficLight(x, z, dirX, dirZ) {
    // Selected traffic lights are rebuilt as dynamic, knockable StreetProps.
    if (isBreakablePropAt('trafficLight', x, z)) return;
    const steel = tint(0x33373b, 1);
    addCylinder(this.b.detail, x, z, 0.15, 5.7, 0.15, 0.1, 6, steel);
    const ax = x + dirX * 3.9, az = z + dirZ * 3.9;
    addBox(this.b.detail, (x + ax) / 2, 5.45, (z + az) / 2,
      Math.abs(ax - x) + 0.2, 0.16, Math.abs(az - z) + 0.2, steel);
    addBox(this.b.detail, ax, 4.05, az, 0.42, 1.4, 0.42, tint(0x24272b, 1));
    // signal faces point along the road (perpendicular to the arm)
    const fx = -dirZ, fz = dirX;
    const face = fx > 0.5 ? 'px' : fx < -0.5 ? 'nx' : fz > 0 ? 'pz' : 'nz';
    const n = faceNormalOffset(face);
    const cols = [0xff2d2d, 0xffa61e, 0x38e07a];
    for (let i = 0; i < 3; i++) {
      const y = 4.25 + (2 - i) * 0.4;
      this.nBox(ax + n[0] * 0.22, y, az + n[2] * 0.22, 0.08, 0.28, 0.28, cols[i]);
      this.nBox(ax - n[0] * 0.22, y, az - n[2] * 0.22, 0.08, 0.28, 0.28, cols[i]);
    }
    addBox(this.b.detail, ax, 5.5, az, 0.5, 0.2, 0.5, steel);
    this.addCircle(x, z, 0.35);
  }

  bench(x, z, heading = 0, opts = {}) {
    const wood = tint(this.pick([0x8a6a4a, 0x9c7a55, 0x6f5a44]), 1);
    const metal = tint(0x3d4145, 1);
    const [rx, rz] = this.rotPoint(heading, 1, 0); // right vector
    const [fx, fz] = this.rotPoint(heading, 0, 1); // forward
    addBox(this.b.detail, x, 0.42, z, Math.abs(rx) * 1.8 + Math.abs(fx) * 0.62, 0.1,
      Math.abs(rz) * 1.8 + Math.abs(fz) * 0.62, wood);
    addBox(this.b.detail, x - fx * 0.3, 0.5, z - fz * 0.3,
      Math.abs(rx) * 1.8 + Math.abs(fx) * 0.08, 0.52, Math.abs(rz) * 1.8 + Math.abs(fz) * 0.08, wood);
    for (const s of [-1, 1]) {
      const lx = x + rx * 0.75 * s, lz = z + rz * 0.75 * s;
      addBox(this.b.detail, lx, 0.08, lz, Math.abs(rx) * 0.1 + Math.abs(fx) * 0.5, 0.36,
        Math.abs(rz) * 0.1 + Math.abs(fz) * 0.5, metal);
    }
    if (opts.noCollider !== true) {
      this.addBoxCollider(x, z, Math.abs(rx) * 1.9 + Math.abs(fx) * 0.7,
        Math.abs(rz) * 1.9 + Math.abs(fz) * 0.7, 0.95, 'bench');
    }
  }

  hydrant(x, z) {
    addCylinder(this.b.detail, x, z, 0.05, 0.62, 0.17, 0.15, 6, tint(0xc0392b, 1));
    addCylinder(this.b.detail, x, z, 0.62, 0.74, 0.13, 0.08, 6, tint(0xe0c040, 1));
    addBox(this.b.detail, x, 0.34, z, 0.44, 0.12, 0.16, tint(0xc0392b, 0.9));
    this.addCircle(x, z, 0.3);
  }

  trashBin(x, z) {
    addCylinder(this.b.detail, x, z, 0.04, 0.9, 0.29, 0.32, 7, tint(0x35503a, 1));
    addCylinder(this.b.detail, x, z, 0.9, 1.0, 0.33, 0.2, 7, tint(0x2b3f2f, 1));
    this.addCircle(x, z, 0.4);
  }

  busStop(x, z, heading = 0) {
    const metal = tint(0x3b4045, 1);
    const [rx, rz] = this.rotPoint(heading, 1, 0);
    const [fx, fz] = this.rotPoint(heading, 0, 1);
    for (const s of [-1, 1]) {
      addBox(this.b.detail, x + rx * 2.0 * s, 0.05, z + rz * 2.0 * s, 0.14, 2.5, 0.14, metal);
    }
    addBox(this.b.detail, x + fx * 0.8, 2.5, z + fz * 0.8,
      Math.abs(rx) * 4.4 + Math.abs(fx) * 1.9, 0.14, Math.abs(rz) * 4.4 + Math.abs(fz) * 1.9,
      tint(0x2e6f8f, 1));
    addBox(this.b.detail, x - fx * 0.55, 0.05, z - fz * 0.55,
      Math.abs(rx) * 4.0 + Math.abs(fx) * 0.1, 2.2, Math.abs(rz) * 4.0 + Math.abs(fz) * 0.1, metal);
    this.bench(x, z, heading, { noCollider: true });
    addBox(this.b.detail, x + rx * 2.3, 0.05, z + rz * 2.3, 0.16, 3.0, 0.16, metal);
    this.signQuad(SIGN_CELL.BUS, x + rx * 2.3, 2.6, z + rz * 2.3,
      Math.abs(rx) * 0.05 + Math.abs(fx) * 1.8 + 0.6, 0.8,
      Math.abs(rx) > Math.abs(rz) ? 'pz' : 'px');
    this.addCircle(x + rx * 2.3, z + rz * 2.3, 0.3);
  }

  billboard(which, x, z, w, h, facing) {
    const n = faceNormalOffset(facing);
    const postH = 6.5 + h / 2;
    const tx = facing === 'px' || facing === 'nx' ? 0 : 1; // tangent axis
    for (const s of [-1, 1]) {
      const px = x + (tx ? w * 0.32 * s : 0), pz = z + (tx ? 0 : w * 0.32 * s);
      addBox(this.b.detail, px, 0.05, pz, 0.35, postH, 0.35, tint(0x4a4e52, 1));
      addBox(this.b.detail, px, postH - 0.4, pz, 0.8, 0.3, 0.8, tint(0x35393d, 1));
    }
    const boardY = postH;
    if (facing === 'px' || facing === 'nx') {
      addBox(this.b.detail, x + n[0] * 0.1, boardY - h / 2, z, 0.35, h + 0.6, w + 0.6, tint(0x23262a, 1));
      this.billboardQuad(which, x + n[0] * 0.3, boardY, z, w, h, facing);
      this.glowQuad(x + n[0] * 0.5, boardY, z, w * 1.25, h * 1.5, facing, 0xff7ab0, 0.3);
      this.nBox(x + n[0] * 0.25, boardY - h / 2 - 0.2, z, 0.2, 0.2, w, 0xff2d95);
      this.nBox(x + n[0] * 0.25, boardY + h / 2, z, 0.2, 0.2, w, 0x00f0ff);
    } else {
      addBox(this.b.detail, x, boardY - h / 2, z + n[2] * 0.1, w + 0.6, h + 0.6, 0.35, tint(0x23262a, 1));
      this.billboardQuad(which, x, boardY, z + n[2] * 0.3, w, h, facing);
      this.glowQuad(x, boardY, z + n[2] * 0.5, w * 1.25, h * 1.5, facing, 0xff7ab0, 0.3);
      this.nBox(x, boardY - h / 2 - 0.2, z + n[2] * 0.25, w, 0.2, 0.2, 0xff2d95);
      this.nBox(x, boardY + h / 2, z + n[2] * 0.25, w, 0.2, 0.2, 0x00f0ff);
    }
    // floodlights
    this.nBox(x + n[0] * 1.2, 0.05, z + n[2] * 1.2, 0.3, 0.3, 0.3, 0xffe14d);
    this.addCircle(x - n[0] * 0.3, z - n[2] * 0.3, 1.2);
  }

  // Chain link fence + posts. Axis aligned, with an optional gate gap.
  fence(x0, z0, x1, z1, height = 2.2, gateGap = 0) {
    const horizontal = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
    const len = horizontal ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
    const ax = horizontal ? Math.min(x0, x1) : x0;
    const az = horizontal ? z0 : Math.min(z0, z1);
    const steel = tint(0x5a6168, 1);
    const posts = Math.max(1, Math.round(len / 4));
    const gapStart = gateGap > 0 ? len / 2 - gateGap / 2 : Infinity;
    const gapEnd = gateGap > 0 ? len / 2 + gateGap / 2 : Infinity;
    for (let i = 0; i <= posts; i++) {
      const t = (len * i) / posts;
      if (t > gapStart - 0.4 && t < gapEnd + 0.4) continue;
      const px = horizontal ? ax + t : ax;
      const pz = horizontal ? az : az + t;
      addBox(this.b.detail, px, 0.02, pz, 0.1, height, 0.1, steel);
    }
    // rails (skip across gate)
    const segments = gateGap > 0
      ? [[0, gapStart], [gapEnd, len]]
      : [[0, len]];
    for (const [s, e] of segments) {
      if (e - s < 0.5) continue;
      const mid = (s + e) / 2;
      const px = horizontal ? ax + mid : ax;
      const pz = horizontal ? az : az + mid;
      for (const ry of [0.45, height - 0.25]) {
        addBox(this.b.detail, px, ry, pz,
          horizontal ? e - s : 0.06, 0.06, horizontal ? 0.06 : e - s, steel);
      }
      // mesh hint: faint cross bars
      const bars = Math.floor((e - s) / 3);
      for (let b = 0; b < bars; b++) {
        addBox(this.b.detail, horizontal ? ax + s + 1.5 + b * 3 : ax, 0.6, horizontal ? az : az + s + 1.5 + b * 3,
          horizontal ? 0.04 : 0.03, height - 1.0, horizontal ? 0.03 : 0.04, tint(0x767d84, 1));
      }
    }
    if (gateGap <= 0) {
      if (horizontal) this.addCollider(ax, ax + len, az - 0.2, az + 0.2, height, 'fence');
      else this.addCollider(ax - 0.2, ax + 0.2, az, az + len, height, 'fence');
    } else {
      if (horizontal) {
        this.addCollider(ax, ax + gapStart, az - 0.2, az + 0.2, height, 'fence');
        this.addCollider(ax + gapEnd, ax + len, az - 0.2, az + 0.2, height, 'fence');
      } else {
        this.addCollider(ax - 0.2, ax + 0.2, az, az + gapStart, height, 'fence');
        this.addCollider(ax - 0.2, ax + 0.2, az + gapEnd, az + len, height, 'fence');
      }
    }
  }
}

