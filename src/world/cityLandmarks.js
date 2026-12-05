// SUNSET CITY — landmark signature structures.
//
// Every landmark in cityData.LANDMARKS gets a distinctive, hand-authored
// structure "behind" its interaction point so the returned x,z is always open,
// flat, walkable ground (driveway / forecourt / plaza / beach / deck).
// All geometry is pushed through CityGeo helpers into the shared merged buckets.
import * as THREE from 'three';
import {
  MeshBuilder, addBox, addQuad, addTri, addPrism, chamferPts, addCylinder,
  addDisc, addRing, addVerticalRing, addFlatPolyFan, addGroundQuad, starPoints,
  regularPolygon, rgb,
} from './meshBuilder.js';
import { SIGN_CELL } from './cityGeometry.js';
import { LANDMARKS, PAL, PIER } from './cityData.js';
import { TAU } from '../core/utils.js';

const MAP = {};
for (const l of LANDMARKS) MAP[l.name] = l;

// ---------------------------------------------------------------------------
// Small shared builders
// ---------------------------------------------------------------------------
function wallSign(geo, x, y, z, w, h, facing, cell, accentHex) {
  geo.signQuad(cell, x, y, z, w, h, facing);
  geo.signFrame(x, y, z, w, h, facing, accentHex);
  geo.glowQuad(x, y, z, w * 1.35, h * 2.1, facing, accentHex, 0.32);
}

function wallLine(geo, x0, z0, x1, z1, h = 1.3, t = 0.4, colorHex = 0xb3a794) {
  const w = Math.max(t, Math.abs(x1 - x0));
  const d = Math.max(t, Math.abs(z1 - z0));
  addBox(geo.b.detail, (x0 + x1) / 2, 0.04, (z0 + z1) / 2, w, h, d, rgb(colorHex));
  geo.addCollider(Math.min(x0, x1) - t / 2, Math.max(x0, x1) + t / 2,
    Math.min(z0, z1) - t / 2, Math.max(z0, z1) + t / 2, h, 'wall');
}

function barrel(geo, x, z, colorHex = 0x2e86c1) {
  addCylinder(geo.b.detail, x, z, 0.04, 0.92, 0.3, 0.3, 7, rgb(colorHex));
  addCylinder(geo.b.detail, x, z, 0.92, 0.98, 0.32, 0.32, 7, rgb(0x6d7378));
  geo.addCircle(x, z, 0.45);
}

function tyreStack(geo, x, z, n = 3) {
  for (let i = 0; i < n; i++) {
    addCylinder(geo.b.detail, x, z, 0.04 + i * 0.24, 0.28 + i * 0.24, 0.52, 0.52, 8, rgb(0x2b2d30));
  }
  geo.addCircle(x, z, 0.62);
}

function crate(geo, x, z, s = 1.4) {
  addBox(geo.b.detail, x, 0.04, z, s, s * 0.9, s, rgb(0x9c7a55));
  addBox(geo.b.detail, x, 0.04 + s * 0.9, z, s * 0.84, 0.08, s * 0.84, rgb(0x7a5f42));
  geo.addCircle(x, z, s * 0.7);
}

function pallet(geo, x, z) {
  addBox(geo.b.detail, x, 0.04, z, 1.4, 0.16, 1.2, rgb(0x8a6a4f));
  addBox(geo.b.detail, x, 0.2, z, 1.2, 0.5, 1.0, rgb(0x9c7a55));
}

function floodMast(geo, x, z, h = 15) {
  addCylinder(geo.b.detail, x, z, 0.02, h, 0.22, 0.13, 6, rgb(0x5a5f64));
  addBox(geo.b.detail, x, h - 0.3, z, 2.1, 0.55, 1.2, rgb(0x33373b));
  addBox(geo.b.neon, x, h - 0.22, z, 1.8, 0.26, 1.0, rgb(0xfff2cc));
  geo.groundGlow(x, 0.17, z, 7.5, 0xdfe8ff);
  geo.addCircle(x, z, 0.4);
}

function neonPalm(geo, x, y, z, scale, colorHex) {
  const c = rgb(colorHex);
  const drift = 0.5 * scale;
  for (let i = 0; i < 4; i++) {
    addBox(geo.b.neon, x + i * drift, y + i * 1.05 * scale, z, 0.26 * scale, 1.1 * scale, 0.26 * scale, c);
  }
  const topX = x + 4 * drift;
  const topY = y + 4.2 * scale;
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU;
    const dx = Math.cos(a) * 2.6 * scale, dz = Math.sin(a) * 2.6 * scale;
    const px = -dz * 0.2, pz = dx * 0.2;
    addTri(geo.b.neon,
      [topX - px, topY, z - pz], [topX + px, topY, z + pz],
      [topX + dx, topY - 1.5 * scale, z + dz], c);
  }
  geo.glowQuad(topX, topY - 0.4, z, 6.5 * scale, 6.5 * scale, 'pz', colorHex, 0.6);
}

// Slanted horizontal beam between two points (used for gate lintels / braces).
function beamBetween(geo, ax, ay, az, bx, by, bz, depth, height, colorHex) {
  const dx = bx - ax, dz = bz - az;
  const len = Math.hypot(dx, dz) || 1;
  const px = (-dz / len) * depth / 2, pz = (dx / len) * depth / 2;
  const c = rgb(colorHex);
  const mb = geo.b.detail;
  const A0 = [ax - px, ay, az - pz], A1 = [ax + px, ay, az + pz];
  const B0 = [bx - px, by, bz - pz], B1 = [bx + px, by, bz + pz];
  const A0t = [A0[0], A0[1] + height, A0[2]], A1t = [A1[0], A1[1] + height, A1[2]];
  const B0t = [B0[0], B0[1] + height, B0[2]], B1t = [B1[0], B1[1] + height, B1[2]];
  addQuad(mb, A0, B0, B0t, A0t, c);   // side 1
  addQuad(mb, B1, A1, A1t, B1t, c);   // side 2
  addQuad(mb, A0t, B0t, B1t, A1t, c); // top
  addQuad(mb, A1, B1, B0, A0, c);     // bottom
  addQuad(mb, A0, A0t, A1t, A1, c);   // end A
  addQuad(mb, B1, B1t, B0t, B0, c);   // end B
}

// ---------------------------------------------------------------------------
// SAFEHOUSE — little walled stucco compound on the west shore strip.
// ---------------------------------------------------------------------------
function buildSafehouse(geo, L) {
  const { x, z } = L;
  // driveway / forecourt the mission marker sits on
  geo.pQuad(x - 22, z - 14, x + 15, z + 14, 0.05, 0xb0a894, 0.97, 3.2);
  // main two storey house
  geo.house(x - 32, z, 20, 22, 7.4, { facing: 'px', color: 0xe8d9c0, roof: 'gable' });
  // attached garage
  addBox(geo.b.detail, x - 32, 0.05, z + 17, 15, 3.6, 11, rgb(0xd8c8ae));
  addBox(geo.b.detail, x - 24.6, 0.08, z + 17, 0.25, 3.1, 8.2, rgb(0x4a4e52));
  geo.roofSlab(x - 32, 3.65, z + 17, 15, 11, 0x6d6a66);
  geo.addBoxCollider(x - 32, z + 17, 15, 11, 3.8, 'garage');
  // compound wall with a gated driveway
  wallLine(geo, x - 48, z - 22, x - 48, z + 22, 1.4, 0.4, 0xc9bfae);
  wallLine(geo, x - 48, z - 22, x + 15, z - 22, 1.4, 0.4, 0xc9bfae);
  wallLine(geo, x - 48, z + 22, x + 15, z + 22, 1.4, 0.4, 0xc9bfae);
  wallLine(geo, x + 15, z - 22, x + 15, z - 7, 1.4, 0.4, 0xc9bfae);
  wallLine(geo, x + 15, z + 7, x + 15, z + 22, 1.4, 0.4, 0xc9bfae);
  // gate pillars + SAFEHOUSE sign facing the street
  for (const s of [-1, 1]) {
    addBox(geo.b.detail, x + 15, 0.05, z + s * 7, 0.8, 2.6, 0.8, rgb(0xd4c9b6));
    geo.addCircle(x + 15, z + s * 7, 0.55);
  }
  addBox(geo.b.detail, x + 15, 2.5, z, 0.7, 0.5, 15.0, rgb(0xd4c9b6));
  wallSign(geo, x + 15.45, 3.35, z, 9.0, 1.25, 'px', SIGN_CELL.SAFEHOUSE, 0xff2d95);
  // porch light + palms
  geo.palm(x - 17, z + 12, 9);
  geo.palm(x - 16, z - 12, 8);
  geo.palm(x + 6, z - 18, 7);
  geo.trashBin(x + 12, z + 19);
  addBox(geo.b.detail, x + 9, 0.05, z - 20, 2.6, 0.5, 1.2, rgb(0x8a6a4f));
  // small neon palm out front to make the house findable at night
  neonPalm(geo, x + 11, 0.1, z + 18, 0.7, 0xff2d95);
}

// ---------------------------------------------------------------------------
// NEON PALMS — the hero art-deco nightclub.
// ---------------------------------------------------------------------------
function buildClub(geo, L) {
  const { x, z } = L;
  const cz = 26, bw = 52, bd = 24, bh = 22;
  geo.hotel(x, cz, bw, bd, bh, {
    facing: 'pz', color: 0x2f2a3f, color2: 0x4a2a4e, accent: 0xff2d95,
    sign: false, awnings: true, fins: true,
  });
  // hero NEON PALMS rooftop sign
  const zFront = cz + bd / 2;
  addBox(geo.b.detail, x, bh + 0.35, zFront - 1.4, 33, 8.4, 0.8, rgb(0x1d1826));
  geo.heroSign('palms', x, bh + 4.55, zFront - 0.95, 31, 7.4, 'pz');
  geo.signFrame(x, bh + 4.55, zFront - 0.75, 31, 7.4, 'pz', 0xff2d95, 0.22);
  geo.glowQuad(x, bh + 4.55, zFront - 0.4, 44, 18, 'pz', 0xff2d95, 0.55);
  // sign support legs
  for (const s of [-1, 1]) {
    addBox(geo.b.detail, x + s * 12, bh + 0.35, zFront - 1.4, 0.7, 1.6, 0.7, rgb(0x2a2438));
  }
  neonPalm(geo, x - 20, bh + 0.4, zFront - 2.5, 0.9, 0x00f0ff);
  neonPalm(geo, x + 18, bh + 0.4, zFront - 2.5, 0.8, 0xff2d95);
  // forecourt: red carpet + velvet ropes + valet sign
  geo.pQuad(x - 24, z - 18, x + 24, z + 20, 0.05, 0x6a4a5a, 0.95, 4);
  addGroundQuad(geo.b.pave, x - 2.2, z - 18, x + 2.2, z + 26, 0.055, rgb(0x7a1f2f), { tile: 4 });
  for (let zz = z - 14; zz <= z + 22; zz += 7) {
    for (const s of [-1, 1]) {
      addCylinder(geo.b.detail, x + s * 3.4, zz, 0.08, 1.05, 0.09, 0.07, 6, rgb(0xd8c040));
      geo.addCircle(x + s * 3.4, zz, 0.2);
    }
    addBox(geo.b.neon, x, 0.82, zz, 6.6, 0.08, 0.08, 0xff2d95);
  }
  // queue barriers at the entrance
  geo.addBoxCollider(x - 3.6, cz + bd / 2 + 3, 7.6, 0.4, 1.1, 'barrier');
  wallSign(geo, x, 5.2, zFront + 0.3, 12, 2.0, 'pz', SIGN_CELL.VICE, 0x00f0ff);
  // valet arrow sign at the street
  const arrowX = x + 26;
  for (const s of [-1, 1]) {
    addCylinder(geo.b.detail, arrowX, z + s * 3.6, 0.05, 3.0, 0.1, 0.08, 6, rgb(0x4a4e52));
    geo.addCircle(arrowX, z + s * 3.6, 0.2);
  }
  wallSign(geo, arrowX, 3.1, z, 3.4, 1.2, 'px', SIGN_CELL.ARROW, 0xffa61e);
  geo.palm(x - 28, z + 18, 10);
  geo.palm(x + 28, z + 18, 10);
  geo.bench(x - 12, z + 21, 0);
  geo.bench(x + 12, z + 21, 0);
}

// ---------------------------------------------------------------------------
// GARAGE — roll-up doors, concrete forecourt, tyre stacks.
// ---------------------------------------------------------------------------
function buildGarage(geo, L) {
  const { x, z } = L;
  const bz = z - 33, bw = 42, bd = 30, bh = 8.6;
  const pts = chamferPts(x, bz, bw, bd, 0.8);
  geo.shopWalls(pts, 0, 3.6, 0x35323a, geo.i(0, 7));
  geo.walls(pts, 3.6, bh, 0x9fa3a7, 'stucco', geo.i(0, 7), geo.i(0, 5));
  geo.roofSlab(x, bh, bz, bw, bd, 0x6d6a66);
  geo.parapet(x, bh + 0.15, bz, bw, bd, 0x8d8b86, 0.4, 0.8);
  geo.roofProps(x, bh + 0.2, bz, bw * 0.7, bd * 0.7);
  // three roll-up doors on the south facade
  const frontZ = bz + bd / 2;
  for (let i = 0; i < 3; i++) {
    const dx = x - 12 + i * 12;
    addBox(geo.b.detail, dx, 0.06, frontZ + 0.08, 8.4, 4.4, 0.22, rgb(0x3f464c));
    for (let k = 0; k < 9; k++) {
      addBox(geo.b.detail, dx, 0.4 + k * 0.46, frontZ + 0.22, 8.0, 0.08, 0.06, rgb(0x5b646c));
    }
    addBox(geo.b.detail, dx, 4.5, frontZ + 0.1, 8.8, 0.45, 0.4, rgb(0x2b2f33));
  }
  wallSign(geo, x, 6.3, frontZ + 0.35, 12, 1.8, 'pz', SIGN_CELL.GARAGE, 0xffa61e);
  geo.rooftopSign(x, bh + 0.3, bz, 11.5, 3.6, 'pz', SIGN_CELL.REPO, 0xffa61e);
  geo.addBoxCollider(x, bz, bw, bd, bh, 'building');
  geo.addBuildingRecord(x, bz, bw, bd, bh);
  // forecourt
  geo.lQuad(x - 22, z - 16, x + 22, z + 26, 0.045, 0x6c6f74, 0.95);
  for (let i = 0; i < 4; i++) {
    tyreStack(geo, x - 16 + i * 3.2, z - 12);
    tyreStack(geo, x + 16, z - 6 + i * 3.4, 2);
  }
  for (let i = 0; i < 4; i++) barrel(geo, x - 17 + i * 2.2, z + 2, [0xc0392b, 0x2e86c1, 0xd4ac0d][i % 3]);
  // oil stains
  addDisc(geo.b.detail, x + 2, z - 2, 0.06, 2.2, 8, rgb(0x2a2724));
  addDisc(geo.b.detail, x - 8, z + 8, 0.06, 1.4, 8, rgb(0x2f2b27));
  // repair lift frame
  addBox(geo.b.detail, x + 8, 0.05, z + 6, 5.2, 0.35, 2.2, rgb(0x4a4e52));
  addBox(geo.b.detail, x + 8, 2.2, z + 6, 5.2, 0.3, 2.2, rgb(0x6d7378));
  for (const s of [-1, 1]) {
    addBox(geo.b.detail, x + 8 + s * 2.3, 0.05, z + 6, 0.35, 2.2, 2.0, rgb(0x3a3e42));
    geo.addCircle(x + 8 + s * 2.3, z + 6, 0.5);
  }
  geo.palm(x - 20, z + 22, 8);
  geo.palm(x + 20, z + 22, 8);
  geo.streetLight(x + 20, z - 20, -1, 0);
}

// ---------------------------------------------------------------------------
// HOSPITAL — white art-deco slab, red cross, rooftop helipad.
// ---------------------------------------------------------------------------
function buildHospital(geo, L) {
  const { x, z } = L;
  const bz = z - 31, bw = 64, bd = 34, bh = 26;
  const pts = chamferPts(x, bz, bw, bd, 2.6);
  geo.shopWalls(pts, 0, 3.6, 0x2f3a44, geo.i(0, 7));
  geo.walls(pts, 3.6, bh, 0xe8e4dc, 'stucco', geo.i(0, 7), geo.i(0, 5));
  geo.roofSlab(x, bh, bz, bw, bd, 0x7b7670);
  geo.parapet(x, bh + 0.15, bz, bw, bd, 0xd0cbc2, 0.45, 0.9);
  geo.addBoxCollider(x, bz, bw, bd, bh, 'building');
  geo.addBuildingRecord(x, bz, bw, bd, bh);
  const frontZ = bz + bd / 2;
  // entrance canopy
  addBox(geo.b.detail, x, 4.5, frontZ + 2.2, 22, 0.4, 4.6, rgb(0xe8e4dc));
  for (const s of [-1, 1]) {
    addCylinder(geo.b.detail, x + s * 10, frontZ + 4.2, 0.05, 4.4, 0.16, 0.12, 6, rgb(0xc6c2ba));
    geo.addCircle(x + s * 10, frontZ + 4.2, 0.25);
  }
  wallSign(geo, x, 6.4, frontZ + 0.3, 15, 2.2, 'pz', SIGN_CELL.HOSPITAL, 0x00f0ff);
  // red cross neon on the roof edge
  geo.nBox(x, bh + 2.0, frontZ - 0.6, 1.6, 8, 0.45, 0xff2d2d);
  geo.nBox(x - 3.2, bh + 4.4, frontZ - 0.6, 8, 1.6, 0.45, 0xff2d2d);
  geo.glowQuad(x, bh + 4.4, frontZ - 0.1, 14, 14, 'pz', 0xff2d2d, 0.5);
  // helipad on the roof
  addDisc(geo.b.detail, x, bz, bh + 0.35, 9.5, 20, rgb(0x3e4448), true);
  addRing(geo.b.detail, x, bz, bh + 0.38, 8.4, 9.4, 20, rgb(0xf0efe8));
  addRing(geo.b.neon, x, bz, bh + 0.42, 8.9, 9.15, 20, rgb(0x38e07a));
  // H marking
  for (const s of [-1, 1]) addBox(geo.b.detail, x + s * 2.4, bh + 0.4, bz, 0.9, 0.1, 6.4, rgb(0xf0efe8));
  addBox(geo.b.detail, x, bh + 0.4, bz, 4.8, 0.1, 0.9, rgb(0xf0efe8));
  // rooftop lights around the pad
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    geo.nBox(x + Math.cos(a) * 10.2, bh + 0.3, bz + Math.sin(a) * 10.2, 0.35, 0.3, 0.35, 0x9fe8ff);
  }
  geo.antenna(x + bw / 2 - 5, bh + 0.3, bz - bd / 2 + 5, 9);
  // forecourt: drop-off lane, ambulance bays, red cross pylon
  geo.pQuad(x - 30, z - 16, x + 30, z + 28, 0.05, 0xb4b2ac, 0.98, 3.2);
  for (const s of [-1, 1]) {
    geo.markQuad(x + s * 18 - 3, z + 8, x + s * 18 + 3, z + 24, 0.09, 0xf0efe8);
  }
  // ambulance bay canopy
  addBox(geo.b.detail, x + 18, 3.6, z + 15, 12, 0.3, 6.5, rgb(0xdcd8d0));
  for (const [px, pz] of [[x + 13, z + 12], [x + 23, z + 12], [x + 13, z + 18], [x + 23, z + 18]]) {
    addCylinder(geo.b.detail, px, pz, 0.05, 3.6, 0.14, 0.1, 6, rgb(0xc6c2ba));
    geo.addCircle(px, pz, 0.22);
  }
  neonPalm(geo, x - 28, 0.1, z + 20, 0.8, 0x00f0ff);
  geo.palm(x + 30, z + 24, 9);
  geo.bench(x - 12, z + 24, 0);
  geo.bench(x + 2, z + 24, 0);
}

// ---------------------------------------------------------------------------
// POLICE — badge star, beacons, forecourt with stalls.
// ---------------------------------------------------------------------------
function buildPolice(geo, L) {
  const { x, z } = L;
  const bz = z - 33, bw = 56, bd = 30, bh = 15.5;
  const pts = chamferPts(x, bz, bw, bd, 1.4);
  geo.shopWalls(pts, 0, 3.6, 0x28323c, geo.i(0, 7));
  geo.walls(pts, 3.6, bh, 0x6a7080, 'stucco', geo.i(0, 7), geo.i(0, 5));
  geo.roofSlab(x, bh, bz, bw, bd, 0x5d5a57);
  geo.parapet(x, bh + 0.15, bz, bw, bd, 0x8d8b86, 0.45, 0.9);
  geo.addBoxCollider(x, bz, bw, bd, bh, 'building');
  geo.addBuildingRecord(x, bz, bw, bd, bh);
  const frontZ = bz + bd / 2;
  // neon badge star on the facade
  const O = [x, 10.5, frontZ + 0.35];
  addFlatPolyFan(geo.b.neon, [0, 0], starPoints(3.5, 1.55, 5), O, [1, 0, 0], [0, 1, 0], rgb(0xffd24a));
  geo.glowQuad(x, 10.5, frontZ + 0.5, 12, 12, 'pz', 0xffd24a, 0.5);
  wallSign(geo, x, 5.9, frontZ + 0.3, 16, 2.2, 'pz', SIGN_CELL.POLICE, 0x00f0ff);
  // roof beacons
  for (const s of [-1, 1]) {
    geo.nBox(x + s * 6, bh + 1.2, frontZ - 1.2, 0.9, 0.7, 0.9, s < 0 ? 0xff2d2d : 0x2d7bff);
    geo.glowQuad(x + s * 6, bh + 1.6, frontZ - 1.2, 4.5, 4.5, 'pz', s < 0 ? 0xff2d2d : 0x2d7bff, 0.4);
  }
  geo.rooftopSign(x, bh + 0.3, bz, 12.5, 3.9, 'pz', SIGN_CELL.POLICE, 0x00f0ff);
  geo.antenna(x - bw / 2 + 5, bh + 0.3, bz - bd / 2 + 5, 8);
  // forecourt + parking stalls + flag
  geo.pQuad(x - 26, z - 14, x + 26, z + 28, 0.05, 0xa8a6a2, 0.98, 3.2);
  geo.parkingStalls(x - 22, z + 4, x + 22, z + 22);
  addCylinder(geo.b.detail, x + 22, z + 24, 0.05, 9.5, 0.12, 0.08, 6, rgb(0xd8d4cc));
  addQuad(geo.b.detail,
    [x + 22, 9.4, z + 24], [x + 24.4, 9.2, z + 24],
    [x + 24.4, 8.4, z + 24], [x + 22, 8.6, z + 24], rgb(0x2d5fa8));
  geo.addCircle(x + 22, z + 24, 0.3);
  for (const s of [-1, 1]) {
    addBox(geo.b.detail, x + s * 12, 0.05, z + 26, 6, 0.9, 0.45, rgb(0xb8b4ac));
    geo.addBoxCollider(x + s * 12, z + 26, 6, 0.45, 0.9, 'barrier');
  }
  geo.palm(x - 28, z + 26, 9);
  geo.palm(x + 8, z + 26, 8);
  geo.streetLight(x - 24, z + 16, 1, 0);
  geo.trashBin(x - 18, z + 24);
}

// ---------------------------------------------------------------------------
// GUN SHOP — storefront with a neon revolver.
// ---------------------------------------------------------------------------
function buildGunshop(geo, L) {
  const { x, z } = L;
  const bz = z - 33, bw = 34, bd = 22, bh = 9.5;
  const pts = chamferPts(x, bz, bw, bd, 0.8);
  geo.shopWalls(pts, 0, 3.6, 0x2e2a28, geo.i(0, 7));
  geo.walls(pts, 3.6, bh, 0x8f8890, 'stucco', geo.i(0, 7), geo.i(0, 5));
  geo.roofSlab(x, bh, bz, bw, bd, 0x6d6a66);
  geo.parapet(x, bh + 0.15, bz, bw, bd, 0x8d8b86, 0.35, 0.7);
  geo.roofProps(x, bh + 0.2, bz, bw * 0.7, bd * 0.7);
  geo.addBoxCollider(x, bz, bw, bd, bh, 'building');
  geo.addBuildingRecord(x, bz, bw, bd, bh);
  const frontZ = bz + bd / 2;
  // bullet proof glass + door
  geo.glassBox(x, 0.9, frontZ + 0.05, 20, 2.6, 0.18, 0x2a4a5a);
  addBox(geo.b.detail, x + 8.5, 0.05, frontZ + 0.1, 1.8, 2.9, 0.25, rgb(0x3a3430));
  addBox(geo.b.neon, x + 8.5, 2.4, frontZ + 0.2, 1.4, 0.3, 0.1, 0x8affc1);
  // big GUNS sign + neon revolver silhouette
  wallSign(geo, x - 4, 6.4, frontZ + 0.3, 12, 2.0, 'pz', SIGN_CELL.GUNS, 0xffe14d);
  const gx = x - 4, gy = 8.1;
  // barrel
  geo.nBox(gx + 1.4, gy, frontZ + 0.3, 4.2, 0.34, 0.18, 0xffe14d);
  // frame / cylinder
  geo.nBox(gx - 0.9, gy - 0.5, frontZ + 0.3, 2.2, 1.4, 0.18, 0xffe14d);
  // grip (stepped)
  geo.nBox(gx - 1.7, gy - 1.5, frontZ + 0.3, 1.0, 1.5, 0.18, 0xffe14d);
  geo.nBox(gx - 2.2, gy - 2.4, frontZ + 0.3, 0.8, 1.0, 0.18, 0xffe14d);
  // trigger guard
  geo.nBox(gx - 1.2, gy - 1.5, frontZ + 0.3, 1.3, 0.3, 0.18, 0xffe14d);
  geo.glowQuad(gx, gy - 0.6, frontZ + 0.55, 13, 8, 'pz', 0xffe14d, 0.5);
  // forecourt: barred window, crates, camera, OPEN sign
  geo.pQuad(x - 20, z - 14, x + 20, z + 24, 0.05, 0xa8a6a2, 0.98, 3.2);
  wallSign(geo, x + 8.5, 3.6, frontZ + 0.3, 4.0, 1.1, 'pz', SIGN_CELL.OPEN, 0x8affc1);
  for (let i = 0; i < 3; i++) {
    addBox(geo.b.detail, x + 12, 0.05 + i * 1.1, z + 12, 1.6, 1.1, 1.3, rgb(0x6f5a44));
  }
  geo.addCircle(x + 12, z + 12, 1.2);
  addCylinder(geo.b.detail, x - 15, z + 20, 0.05, 4.2, 0.12, 0.09, 6, rgb(0x4a4e52));
  addBox(geo.b.detail, x - 15, 4.1, z + 20, 0.8, 0.5, 0.8, rgb(0x33373b));
  geo.nBox(x - 15, 4.25, z + 19.6, 0.2, 0.2, 0.2, 0xff2d2d);
  geo.addCircle(x - 15, z + 20, 0.3);
  geo.palm(x - 18, z + 24, 8);
  geo.bench(x + 16, z + 22, Math.PI);
}

// ---------------------------------------------------------------------------
// DOWNTOWN PLAZA — fountain square with the big SUNSET CITY arch.
// ---------------------------------------------------------------------------
function buildDowntown(geo, L) {
  const { x, z } = L;
  // block (2,1) interior
  const bx0 = -108, bx1 = -12, bz0 = -228, bz1 = -132;
  geo.pQuad(bx0, bz0, bx1, bz1, 0.05, 0xa9a396, 0.98, 3.6);
  geo.pQuad(-70, -228, -50, -132, 0.055, 0xc4bda9, 1, 3.2);
  geo.pQuad(-108, -172, -12, -156, 0.055, 0xc4bda9, 1, 3.2);
  geo.fountain(-60, -180);
  // palm ring + benches facing the fountain
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + 0.2;
    const px = -60 + Math.cos(a) * 15, pz = -180 + Math.sin(a) * 15;
    geo.palm(px, pz, geo.r(7, 11));
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.6;
    const px = -60 + Math.cos(a) * 21, pz = -180 + Math.sin(a) * 21;
    geo.bench(px, pz, Math.atan2(px - (-60), pz - (-180)) + Math.PI);
  }
  geo.streetLight(-88, -156, 0, -1);
  geo.streetLight(-34, -204, 0, 1);
  // hero SUNSET CITY arch at the NE corner facing the junction
  const ax = -18, az = -142;
  for (const s of [-1, 1]) {
    addBox(geo.b.detail, ax, 0.06, az + s * 8, 1.5, 7.2, 1.5, rgb(0xb3a794));
    addBox(geo.b.detail, ax, 7.26, az + s * 8, 1.9, 0.4, 1.9, rgb(0xc9bfae));
    geo.addBoxCollider(ax, az + s * 8, 1.6, 1.6, 7.6, 'sign');
    geo.addCircle(ax, az + s * 8, 1.05);
  }
  addBox(geo.b.detail, ax, 6.8, az, 2.0, 1.6, 19, rgb(0xb3a794));
  // dark backing plate so the neon lettering reads cleanly
  addBox(geo.b.detail, ax + 0.85, 5.9, az, 0.3, 3.4, 15.4, rgb(0x140f1c));
  geo.heroSign('city', ax + 1.05, 7.6, az, 15, 3.2, 'px');
  geo.signFrame(ax + 1.2, 7.6, az, 15, 3.2, 'px', 0x00f0ff, 0.2);
  geo.glowQuad(ax + 1.6, 7.6, az, 24, 10, 'px', 0x00f0ff, 0.6);
  wallSign(geo, ax - 1.1, 4.2, az, 5.0, 1.4, 'nx', SIGN_CELL.CHEVRON, 0xff2d95);
  // planters + busker stage + litter bins
  for (const [px, pz] of [[-24, -136], [-96, -136], [-96, -224], [-24, -224]]) {
    addBox(geo.b.detail, px, 0.1, pz, 3.0, 0.6, 3.0, rgb(0x9a9186));
    addBox(geo.b.detail, px, 0.7, pz, 2.5, 0.2, 2.5, rgb(0x4f7a3e));
    geo.addCircle(px, pz, 1.8);
  }
  geo.trashBin(-20, -160);
  geo.trashBin(-100, -200);
}

// ---------------------------------------------------------------------------
// SUNSET BEACH — tiki bar, dance deck, string lights, lifeguard tower.
// ---------------------------------------------------------------------------
function buildBeachSpot(geo, L) {
  const { x, z } = L;
  const barX = x - 14, barZ = z + 28;
  // dance deck
  addGroundQuad(geo.b.pave, x + 3, z + 20, x + 27, z + 40, 0.06, rgb(0x3a3140), { tile: 4 });
  geo.nBox(x + 15, 0.08, z + 20, 24, 0.12, 0.14, 0x00f0ff);
  geo.nBox(x + 15, 0.08, z + 40, 24, 0.12, 0.14, 0xff2d95);
  geo.nBox(x + 3, 0.08, z + 30, 0.14, 0.12, 20, 0x00f0ff);
  geo.nBox(x + 27, 0.08, z + 30, 0.14, 0.12, 20, 0xff2d95);
  // tiki bar
  const posts = [[-3.4, -2.2], [3.4, -2.2], [-3.4, 2.4], [3.4, 2.4]];
  for (const [px, pz] of posts) {
    addBox(geo.b.detail, barX + px, 0.05, barZ + pz, 0.28, 3.4, 0.28, rgb(0x8a6a4f));
    geo.addCircle(barX + px, barZ + pz, 0.3);
  }
  addCylinder(geo.b.detail, barX, barZ, 3.4, 4.6, 5.6, 0.15, 10, rgb(0xc9a96a));
  addCylinder(geo.b.detail, barX, barZ, 4.6, 5.2, 0.2, 0.03, 6, rgb(0x9c7a55));
  addBox(geo.b.detail, barX, 1.0, barZ + 1.7, 7.4, 1.1, 0.9, rgb(0x8a6a4f));
  addBox(geo.b.detail, barX, 2.1, barZ + 1.7, 7.4, 0.12, 1.2, rgb(0xb89a72));
  addBox(geo.b.detail, barX, 1.6, barZ - 2.0, 7.0, 2.2, 0.5, rgb(0x6f5a44));
  // bottle glow on the back bar
  for (let i = 0; i < 7; i++) {
    const c = [0x00f0ff, 0xff2d95, 0xffa61e, 0x8affc1][i % 4];
    geo.nBox(barX - 3 + i * 1.0, 2.9, barZ - 2.0, 0.22, 0.55, 0.22, c);
  }
  geo.addBoxCollider(barX, barZ + 1.7, 7.4, 1.0, 2.2, 'bar');
  geo.addBoxCollider(barX, barZ - 2.0, 7.0, 0.6, 3.8, 'bar');
  wallSign(geo, barX + 3.9, 3.0, barZ, 4.4, 1.1, 'px', SIGN_CELL.BEACH, 0xff2d95);
  // stools
  for (let i = 0; i < 4; i++) {
    addCylinder(geo.b.detail, barX - 2.4 + i * 1.6, barZ + 2.8, 0.05, 0.75, 0.24, 0.3, 7, rgb(0x6f5a44));
    geo.addCircle(barX - 2.4 + i * 1.6, barZ + 2.8, 0.35);
  }
  // string lights around the dance deck
  const corners = [[x + 3, z + 20], [x + 27, z + 20], [x + 27, z + 40], [x + 3, z + 40]];
  for (const [px, pz] of corners) {
    addCylinder(geo.b.detail, px, pz, 0.05, 4.2, 0.1, 0.07, 5, rgb(0x6f5a44));
    geo.addCircle(px, pz, 0.25);
  }
  for (let i = 0; i < 4; i++) {
    const [x0, z0] = corners[i];
    const [x1, z1] = corners[(i + 1) % 4];
    const steps = 6;
    for (let k = 0; k < steps; k++) {
      const t = (k + 0.5) / steps;
      const px = x0 + (x1 - x0) * t;
      const pz = z0 + (z1 - z0) * t;
      const y = 3.6 - Math.sin(t * Math.PI) * 0.7;
      addBox(geo.b.neon, px, y, pz, 0.16, 0.16, 0.16, k % 2 ? 0xffd9a0 : 0xff2d95);
      geo.glowQuad(px, y, pz, 1.3, 1.3, 'px', 0xffc46b, 0.1);
    }
  }
  // lifeguard tower + umbrellas + fire pit
  geo.lifeguardTower(x + 17, z + 19, Math.PI / 2, 0xe0483a);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + 0.3;
    geo.umbrella(x + Math.cos(a) * 9.5, z + Math.sin(a) * 9.5,
      PAL.neonPastels[i % PAL.neonPastels.length], PAL.neonPastels[(i + 3) % PAL.neonPastels.length]);
  }
  geo.firePit(x + 9, z + 34);
  geo.volleyballNet(x + 28, z + 4, false);
  // chevron sign pointing at the party from the boardwalk
  for (const s of [-1, 1]) {
    addCylinder(geo.b.detail, x - 22, z + 6 + s * 2.2, 0.05, 2.8, 0.1, 0.07, 5, rgb(0x4a4e52));
    geo.addCircle(x - 22, z + 6 + s * 2.2, 0.25);
  }
  wallSign(geo, x - 22, 2.9, z + 6, 4.2, 1.2, 'nx', SIGN_CELL.CHEVRON, 0xffa61e);
  geo.palm(x - 24, z + 20, 10);
  geo.palm(x + 28, z + 34, 9);
}

// ---------------------------------------------------------------------------
// SUNSET PIER — ferris wheel (animated), lighthouse (animated beam), arcade.
// ---------------------------------------------------------------------------
function buildPierLandmark(geo, L) {
  const { x, z } = L;
  const mm = geo.mats;
  const steel = rgb(0xb8bec4);
  const dark = rgb(0x4a4f54);
  const deck = 0.08; // visual deck height (PIER.y is the gameplay heightAt value)
  // ---- ferris wheel supports (static) -----------------------------------
  const fx = 570, fz = PIER.z;
  for (const sx of [-1.9, 1.9]) {
    for (const sz of [-5.4, 5.4]) {
      addBox(geo.b.detail, fx + sx, deck, fz + sz, 0.5, 10.6, 0.5, steel);
      geo.addBoxCollider(fx + sx, fz + sz, 0.7, 0.7, 10.6, 'ferris');
    }
  }
  addBox(geo.b.detail, fx, 8.6, fz - 5.4, 3.8, 0.4, 0.4, steel);
  addBox(geo.b.detail, fx, 8.6, fz + 5.4, 3.8, 0.4, 0.4, steel);
  addBox(geo.b.detail, fx, 10.4, fz, 1.6, 1.4, 11.2, dark);
  addBox(geo.b.detail, fx, 10.9, fz, 4.2, 0.5, 0.8, steel);
  // ---- rotating wheel ---------------------------------------------------
  const frame = new MeshBuilder('ferrisFrame');
  const lights = new MeshBuilder('ferrisLights');
  const R = 8.6;
  addVerticalRing(frame, -0.6, 0, 0, R, 0.14, 24, steel, 'x');
  addVerticalRing(frame, 0.6, 0, 0, R, 0.14, 24, steel, 'x');
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    const ca = Math.cos(a), sa = Math.sin(a);
    const px = -sa * 0.09, pz = ca * 0.09;
    for (const hx of [-0.6, 0.6]) {
      addQuad(frame,
        [hx, ca * 0.9 - px, sa * 0.9 - pz], [hx, ca * 0.9 + px, sa * 0.9 + pz],
        [hx, ca * R + px, sa * R + pz], [hx, ca * R - px, sa * R - pz], steel);
    }
    addBox(frame, 0, ca * R, sa * R, 1.25, 0.18, 0.18, steel);
  }
  // lights around both hoops
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * TAU;
    for (const hx of [-0.75, 0.75]) {
      addBox(lights, hx, Math.cos(a) * (R + 0.14), Math.sin(a) * (R + 0.14), 0.22, 0.22, 0.22,
        i % 2 === 0 ? rgb(0xff2d95) : rgb(0x00f0ff));
    }
  }
  // gondolas
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU + 0.26;
    const ca = Math.cos(a), sa = Math.sin(a);
    const gx = ca * (R - 1.3), gz = sa * (R - 1.3);
    addBox(lights, 0, ca * R - 0.45, sa * R, 0.1, 0.7, 0.1, steel);
    addBox(lights, 0, gx - 0.6, gz, 1.5, 1.1, 1.2, i % 3 === 0 ? rgb(0xffa61e) : i % 3 === 1 ? rgb(0xff2d95) : rgb(0x00f0ff));
  }
  addBox(lights, 0, 0, 0, 1.2, 1.2, 1.2, rgb(0xffd24a));
  const frameMesh = new THREE.Mesh(frame.toGeometry(), mm.detail);
  frameMesh.name = 'ferrisWheelFrame';
  frameMesh.castShadow = true;
  const lightMesh = new THREE.Mesh(lights.toGeometry(), mm.neon);
  lightMesh.name = 'ferrisWheelLights';
  const wheel = new THREE.Group();
  wheel.name = 'ferrisWheel';
  wheel.position.set(fx, 11.0, fz);
  wheel.add(frameMesh);
  wheel.add(lightMesh);
  geo.animated.push({ object: wheel, type: 'spinX', speed: 0.16 });
  geo.groundGlow(fx, deck + 0.05, fz, 16, 0xff7ab0);
  geo.glowQuad(fx, 11, fz + 2, 26, 26, 'pz', 0xff2d95, 1.2);
  geo.glowQuad(fx, 11, fz - 2, 26, 26, 'nz', 0xff2d95, 1.2);
  geo.glowQuad(fx - 2, 11, fz, 24, 24, 'nx', 0xff7ab0, 1.2);
  geo.glowQuad(fx + 2, 11, fz, 24, 24, 'px', 0xff7ab0, 1.2);
  // ---- lighthouse -------------------------------------------------------
  const lx = 592, lz = PIER.z;
  addBox(geo.b.detail, lx, deck, lz, 7.2, 0.5, 7.2, rgb(0x9a9186));
  geo.addBoxCollider(lx, lz, 7.2, 7.2, 0.7, 'lighthouse');
  const red = rgb(0xc0392b), white = rgb(0xf0ece2);
  let ly = deck + 0.5;
  for (let i = 0; i < 5; i++) {
    const r0 = 2.2 - i * 0.12, r1 = r0 - 0.08;
    addCylinder(geo.b.detail, lx, lz, ly, ly + 2.0, r0, r1, 14, i % 2 === 0 ? white : red);
    ly += 2.0;
  }
  addRing(geo.b.detail, lx, lz, ly, 1.55, 2.65, 16, rgb(0x3e4448));
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    addBox(geo.b.detail, lx + Math.cos(a) * 2.5, ly, lz + Math.sin(a) * 2.5, 0.09, 1.0, 0.09, rgb(0x3e4448));
  }
  addRing(geo.b.detail, lx, lz, ly + 1.0, 2.45, 2.6, 16, rgb(0x3e4448));
  addCylinder(geo.b.detail, lx, lz, ly, ly + 2.0, 1.3, 1.3, 10, rgb(0x2a3038), { capTop: false });
  addCylinder(geo.b.neon, lx, lz, ly + 0.2, ly + 1.8, 0.95, 0.95, 10, rgb(0xffd9a0));
  geo.glowQuad(lx, ly + 1.0, lz + 2.3, 8, 8, 'pz', 0xffd9a0, 0.6);
  geo.glowQuad(lx, ly + 1.0, lz - 2.3, 8, 8, 'nz', 0xffd9a0, 0.6);
  geo.glowQuad(lx + 2.3, ly + 1.0, lz, 8, 8, 'px', 0xffd9a0, 0.6);
  addCylinder(geo.b.detail, lx, lz, ly + 2.0, ly + 3.6, 1.6, 0.1, 10, red);
  addCylinder(geo.b.detail, lx, lz, ly + 3.6, ly + 4.2, 0.15, 0.02, 6, rgb(0x9a9186));
  geo.addCircle(lx, lz, 2.7);
  geo.groundGlow(lx, deck + 0.06, lz, 10, 0xffe6b0);
  // rotating beam
  const beamB = new MeshBuilder('beam');
  for (const dir of [1, -1]) {
    addTri(beamB, [0, 0, 0], [dir * 26, 1.2, 2.8], [dir * 26, 3.6, -2.8], [1, 1, 1]);
    addTri(beamB, [0, 0, 0], [dir * 26, -0.5, -2.4], [dir * 26, 1.9, 2.4], [1, 1, 1]);
  }
  const beamMesh = new THREE.Mesh(beamB.toGeometry(), mm.beam);
  beamMesh.name = 'lighthouseBeam';
  const beamGroup = new THREE.Group();
  beamGroup.name = 'lighthouseBeamGroup';
  beamGroup.position.set(lx, ly + 1.0, lz);
  beamGroup.add(beamMesh);
  geo.animated.push({ object: beamGroup, type: 'spinY', speed: 0.5 });
  // ---- arcade nook + deck signage --------------------------------------
  const arcX = x + 14, arcZ = z - 7.4;
  addBox(geo.b.detail, arcX, deck, arcZ, 7.0, 2.8, 3.2, rgb(0x2a2730));
  addBox(geo.b.detail, arcX, deck + 2.8, arcZ, 7.6, 0.25, 3.8, rgb(0xff2d95));
  for (let i = 0; i < 3; i++) {
    addBox(geo.b.neon, arcX - 2.2 + i * 2.2, deck + 1.0, arcZ + 1.65, 1.2, 1.1, 0.1,
      [0x00f0ff, 0xff2d95, 0xffa61e][i]);
  }
  geo.addBoxCollider(arcX, arcZ, 7.0, 3.2, 3.0, 'arcade');
  wallSign(geo, arcX, deck + 3.5, arcZ + 1.5, 5.0, 1.0, 'pz', SIGN_CELL.ARCADE, 0x00f0ff);
  // arrow signs either side of the walkway
  for (const s of [-1, 1]) {
    addCylinder(geo.b.detail, x + 2, z + s * 6.5, deck, 2.8, 0.1, 0.07, 5, rgb(0x4a4e52));
    geo.addCircle(x + 2, z + s * 6.5, 0.25);
    wallSign(geo, x + 2, 2.9, z + s * 6.5, 3.6, 1.0, 'px', SIGN_CELL.CHEVRON, 0xffa61e);
  }
  // painted chevrons pointing down the pier to the wheel
  for (let i = 0; i < 3; i++) {
    const dx = x + 8 + i * 5;
    geo.markQuad(dx, z - 1.6, dx + 2.4, z - 0.8, 0.2, 0xff2d95);
    geo.markQuad(dx, z + 0.8, dx + 2.4, z + 1.6, 0.2, 0xff2d95);
  }
  geo.bench(x + 22, z + 7.6, Math.PI);
  geo.bench(x + 26, z - 7.6, 0);
}

// ---------------------------------------------------------------------------
// THE DOCKS — fenced container yard, cranes, gate sign.
// ---------------------------------------------------------------------------
function buildDocks(geo, L) {
  const { x, z } = L;
  // block (4,5) interior x 132..228, z 252..348
  geo.lQuad(132, 252, 228, 348, 0.045, 0x74777b, 0.97);
  // perimeter fence with a gate facing the road (east side)
  geo.fence(132, 252, 228, 252, 2.4);
  geo.fence(132, 348, 228, 348, 2.4);
  geo.fence(132, 252, 132, 348, 2.4);
  geo.fence(228, 252, 228, 291, 2.4);
  geo.fence(228, 309, 228, 348, 2.4);
  // warehouse
  geo.warehouse(158, 272, 50, 30, 10, { facing: 'pz', signCell: SIGN_CELL.DOCKS });
  // container stacks (clear of the collectible at 172,306)
  geo.containerStack(204, 336);
  geo.containerStack(152, 332);
  geo.containerStack(206, 264);
  geo.containerStack(146, 300, { cols: 2, rows: 1 });
  // crane
  geo.crane(196, 306, { span: 20, height: 15 });
  // gate: posts + gantry sign
  for (const s of [-1, 1]) {
    addBox(geo.b.detail, 228, 0.04, 300 + s * 9, 1.0, 7.0, 1.0, rgb(0xc4b8a4));
    geo.addBoxCollider(228, 300 + s * 9, 1.1, 1.1, 7.2, 'sign');
    geo.addCircle(228, 300 + s * 9, 0.7);
  }
  addBox(geo.b.detail, 228, 6.4, 300, 1.2, 1.6, 20, rgb(0xc4b8a4));
  wallSign(geo, 228.7, 7.3, 300, 12, 1.5, 'px', SIGN_CELL.DOCKS, 0xffa61e);
  wallSign(geo, 228.7, 4.6, 300, 4.6, 1.2, 'px', SIGN_CELL.ARROW, 0x00f0ff);
  // barrier arm
  addCylinder(geo.b.detail, 226, 288, 0.05, 1.4, 0.16, 0.12, 6, rgb(0xd8c040));
  addBox(geo.b.detail, 222, 1.15, 288, 8.0, 0.16, 0.16, rgb(0xd8c040));
  geo.nBox(222, 1.3, 288, 8.0, 0.1, 0.1, 0xff2d2d);
  // gatehouse kiosk
  addBox(geo.b.detail, 222, 0.05, 320, 6.0, 2.8, 5.0, rgb(0xc4b8a4));
  addBox(geo.b.detail, 222, 2.85, 320, 6.6, 0.24, 5.6, rgb(0x6d7378));
  addBox(geo.b.detail, 220, 1.2, 317.4, 3.2, 1.0, 0.12, rgb(0x2a3038));
  geo.addBoxCollider(222, 320, 6.0, 5.0, 3.0, 'booth');
  wallSign(geo, 222, 3.5, 317.4, 3.6, 0.9, 'pz', SIGN_CELL.OPEN, 0x8affc1);
  // flood masts + pallets / barrels
  floodMast(geo, 138, 258, 16);
  floodMast(geo, 138, 342, 16);
  floodMast(geo, 224, 342, 16);
  pallet(geo, 170, 262);
  pallet(geo, 176, 264);
  barrel(geo, 148, 290, 0xc0392b);
  barrel(geo, 150, 292, 0x2e86c1);
  tyreStack(geo, 214, 320, 2);
  // puddles + oil stains
  addDisc(geo.b.neon, 168, 300, 0.055, 2.4, 10, rgb(0x123a4a));
  addDisc(geo.b.neon, 186, 330, 0.055, 1.7, 8, rgb(0x3a1230));
}

// ---------------------------------------------------------------------------
// SUNSET ARENA — concrete bowl, floodlights, gate on the west side.
// ---------------------------------------------------------------------------
function buildStadium(geo, L) {
  const cx = 60, cz = 300;
  const wallH = 12;
  // The arena fills its block: walls sit 1 m inside the buildable rectangle so
  // the south-west wall is ~18 m from the landmark interaction point.
  const wall = (x0, z0, x1, z1) => {
    addPrism(geo.b.stucco, [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], 0.02, wallH, rgb(0x9aa0a6), {
      tileW: 10.8, tileH: 10.8, uOffset: geo.i(0, 7), vOffset: geo.i(0, 5),
      top: true, topColor: rgb(0x7b7f84),
    });
    geo.addCollider(Math.min(x0, x1), Math.max(x0, x1), Math.min(z0, z1), Math.max(z0, z1), wallH, 'stadium');
  };
  wall(13, 253, 107, 256);    // north stand wall
  wall(13, 344, 107, 347);    // south stand wall
  wall(104, 256, 107, 344);   // east stand wall
  wall(13, 256, 16, 292);     // west wall (north of gate)
  wall(13, 308, 16, 344);     // west wall (south of gate)
  // seating terraces (rise outward from the field)
  const seatCols = [0x2e4a6a, 0x2e4a6a, 0x6a3038, 0x6a3038];
  for (let k = 0; k < 4; k++) {
    const out0 = 30 + k * 3.5;
    const out1 = out0 + 3.5;
    const y0 = 0.6 + k * 1.3;
    const y1 = 0.6 + (k + 1) * 1.3;
    const c = rgb(seatCols[k]);
    // north
    addQuad(geo.b.detail,
      [cx - out1, y1, cz - out1], [cx + out1, y1, cz - out1],
      [cx + out0, y0, cz - out0], [cx - out0, y0, cz - out0], c);
    // south
    addQuad(geo.b.detail,
      [cx + out1, y1, cz + out1], [cx - out1, y1, cz + out1],
      [cx - out0, y0, cz + out0], [cx + out0, y0, cz + out0], c);
    // east
    addQuad(geo.b.detail,
      [cx + out1, y1, cz + out1], [cx + out1, y1, cz - out1],
      [cx + out0, y0, cz - out0], [cx + out0, y0, cz + out0], c);
    // west
    addQuad(geo.b.detail,
      [cx - out1, y1, cz - out1], [cx - out1, y1, cz + out1],
      [cx - out0, y0, cz + out0], [cx - out0, y0, cz - out0], c);
    // risers at the back of each terrace
    if (k < 3) {
      addBox(geo.b.detail, cx, y1, cz - out1, out1 * 2, 0.3, 0.3, rgb(0x8d918f));
      addBox(geo.b.detail, cx, y1, cz + out1, out1 * 2, 0.3, 0.3, rgb(0x8d918f));
      addBox(geo.b.detail, cx - out1, y1, cz, 0.3, 0.3, out1 * 2, rgb(0x8d918f));
      addBox(geo.b.detail, cx + out1, y1, cz, 0.3, 0.3, out1 * 2, rgb(0x8d918f));
    }
  }
  // pitch
  addGroundQuad(geo.b.detail, 32, 272, 88, 328, 0.06, rgb(0x3f7a3a), { tile: 4 });
  addRing(geo.b.detail, cx, cz, 0.075, 8.6, 9.0, 20, rgb(0xf0efe8));
  addBox(geo.b.detail, cx, 0.075, cz, 56, 0.06, 0.4, rgb(0xf0efe8));
  // roof canopy ring + neon rim
  const canopy = (x0, z0, x1, z1) => {
    addQuad(geo.b.detail,
      [x0, wallH + 0.4, z0], [x1, wallH + 0.4, z0],
      [x1 - 7, wallH + 0.4, z0 + 7], [x0 + 7, wallH + 0.4, z0 + 7], rgb(0x6d7378));
  };
  canopy(cx - 46, cz - 46, cx + 46, cz + 46);
  addQuad(geo.b.detail,
    [cx - 46, wallH + 0.4, cz - 46], [cx - 46, wallH + 0.4, cz + 46],
    [cx - 39, wallH + 0.4, cz + 39], [cx - 39, wallH + 0.4, cz - 39], rgb(0x6d7378));
  addQuad(geo.b.detail,
    [cx + 46, wallH + 0.4, cz + 46], [cx + 46, wallH + 0.4, cz - 46],
    [cx + 39, wallH + 0.4, cz - 39], [cx + 39, wallH + 0.4, cz + 39], rgb(0x6d7378));
  addQuad(geo.b.detail,
    [cx - 46, wallH + 0.4, cz + 46], [cx + 46, wallH + 0.4, cz + 46],
    [cx + 39, wallH + 0.4, cz + 39], [cx - 39, wallH + 0.4, cz + 39], rgb(0x6d7378));
  geo.nBox(cx, wallH + 0.3, cz - 45.4, 91.0, 0.14, 0.14, 0x00f0ff);
  geo.nBox(cx, wallH + 0.3, cz + 45.4, 91.0, 0.14, 0.14, 0x00f0ff);
  geo.nBox(cx - 45.4, wallH + 0.3, cz, 0.14, 0.14, 91.0, 0x00f0ff);
  geo.nBox(cx + 45.4, wallH + 0.3, cz, 0.14, 0.14, 91.0, 0x00f0ff);
  // west gate: two towers + lintel + readable ARENA sign facing the road
  for (const gz of [290, 310]) {
    addBox(geo.b.detail, 14.5, 0.02, gz, 3.2, 14, 3.2, rgb(0xc9bfae));
    addBox(geo.b.detail, 14.5, 14.0, gz, 3.8, 0.5, 3.8, rgb(0x9aa0a6));
    geo.addBoxCollider(14.5, gz, 3.4, 3.4, 14, 'gate');
    geo.addCircle(14.5, gz, 1.7);
  }
  addBox(geo.b.detail, 14.5, 12.2, 300, 3.4, 1.9, 23.0, rgb(0xc9bfae));
  wallSign(geo, 12.6, 13.2, 300, 14, 1.7, 'nx', SIGN_CELL.ARENA, 0x00f0ff);
  geo.glowQuad(12.3, 13.2, 300, 20, 6, 'nx', 0x00f0ff, 0.5);
  // gate forecourt / turnstile plaza
  geo.pQuad(11.0, 288, 13.4, 312, 0.05, 0xb4b2ac, 0.98, 3.2);
  // floodlights inside the block corners
  floodMast(geo, 22, 264, 22);
  floodMast(geo, 98, 264, 22);
  floodMast(geo, 22, 336, 22);
  floodMast(geo, 98, 336, 22);
  // neon strips on the outside of the stands
  for (let i = 0; i < 6; i++) {
    const x = cx - 36 + i * 14.4;
    geo.nBox(x, 1.0, 347.15, 0.5, 9.0, 0.35, i % 2 ? 0xff2d95 : 0x00f0ff);
    geo.nBox(x, 1.0, 252.85, 0.5, 9.0, 0.35, i % 2 ? 0x00f0ff : 0xff2d95);
  }
  geo.nBox(107.15, 1.0, 300, 0.35, 9.0, 3.0, 0x00f0ff);
  geo.palm(10, 268, 9);
  geo.palm(10, 332, 9);
  geo.palm(110, 268, 9);
  geo.palm(110, 332, 9);
}

// ---------------------------------------------------------------------------
// REPO LOT — fenced impound yard with an office shed.
// ---------------------------------------------------------------------------
function buildRepoLot(geo, L) {
  const { x, z } = L;
  geo.lQuad(-226, 134, -134, 226, 0.045, 0x777a7e, 0.97);
  geo.fence(-226, 134, -134, 134, 2.2);
  geo.fence(-226, 226, -180, 226, 2.2);
  geo.fence(-168, 226, -134, 226, 2.2);
  geo.fence(-226, 134, -226, 226, 2.2);
  geo.fence(-134, 134, -134, 226, 2.2);
  // office shed
  addBox(geo.b.detail, -210, 0.05, 148, 16, 4.4, 12, rgb(0xbfb4a2));
  addBox(geo.b.detail, -210, 4.45, 148, 16.8, 0.3, 12.8, rgb(0x6d7378));
  addBox(geo.b.detail, -210, 2.2, 154.2, 4.6, 1.6, 0.2, rgb(0x2a3038));
  wallSign(geo, -210, 3.3, 154.4, 6.0, 1.2, 'pz', SIGN_CELL.REPO, 0xffa61e);
  geo.addBoxCollider(-210, 148, 16, 12, 4.7, 'office');
  // containers / crates
  geo.containerStack(-148, 150);
  geo.containerStack(-160, 212, { cols: 2, rows: 1 });
  geo.containerStack(-146, 190);
  crate(geo, -196, 204, 1.6);
  crate(geo, -190, 210, 1.3);
  crate(geo, -198, 214, 1.4);
  barrel(geo, -200, 190, 0xc0392b);
  barrel(geo, -196, 186, 0x2e86c1);
  tyreStack(geo, -204, 208, 2);
  // gate signage + floodlights
  for (const [px, pz] of [[-180, 226], [-168, 226]]) {
    addBox(geo.b.detail, px, 0.04, pz, 0.9, 5.4, 0.9, rgb(0xb8b4ac));
    geo.addCircle(px, pz, 0.6);
  }
  addBox(geo.b.detail, -174, 5.0, 226, 13.4, 1.4, 0.9, rgb(0xb8b4ac));
  wallSign(geo, -174, 6.0, 226.6, 10, 1.2, 'pz', SIGN_CELL.REPO, 0xffa61e);
  wallSign(geo, -174, 3.6, 226.6, 4.2, 1.0, 'pz', SIGN_CELL.ARROW, 0x00f0ff);
  floodMast(geo, -222, 220, 13);
  floodMast(geo, -138, 140, 13);
  // puddles
  addDisc(geo.b.neon, -180, 180, 0.055, 2.6, 10, rgb(0x123a4a));
  geo.palm(-224, 142, 8);
  geo.palm(-140, 222, 8);
}

// ---------------------------------------------------------------------------
// THE ALLEY — narrow neon canyon with cover, dumpsters and fire escapes.
// ---------------------------------------------------------------------------
function buildAlley(geo, L) {
  const { x, z } = L;
  // two tall buildings leaving a 16 m alley centred on x
  const sides = [
    { bx: -328, w: 40, h: 24, neonX: -307.7, face: 'px', sign: SIGN_CELL.TATTOO, accent: 0xff2d95 },
    { bx: -272, w: 40, h: 20, neonX: -292.3, face: 'nx', sign: SIGN_CELL.LIQUOR, accent: 0x00f0ff },
  ];
  for (const s of sides) {
    const pts = chamferPts(s.bx, 180, s.w, 88, 1.2);
    geo.shopWalls(pts, 0, 3.6, 0x2e2b33, geo.i(0, 7));
    geo.walls(pts, 3.6, s.h, 0x6a5f63, 'stucco', geo.i(0, 7), geo.i(0, 5));
    geo.roofSlab(s.bx, s.h, 180, s.w, 88, 0x5d5a57);
    geo.parapet(s.bx, s.h + 0.15, 180, s.w, 88, 0x8d8b86, 0.4, 0.8);
    geo.addBoxCollider(s.bx, 180, s.w, 88, s.h, 'building');
    geo.addBuildingRecord(s.bx, 180, s.w, 88, s.h);
    // fire escape ledges on the alley face
    for (let f = 0; f < 4; f++) {
      const lx = s.neonX + (s.face === 'px' ? 0.80 : -0.80);
      addBox(geo.b.detail, lx, 5.0 + f * 4.2, 180, 1.5, 0.16, 84, rgb(0x3a3e42));
      addBox(geo.b.detail, lx + (s.face === 'px' ? -0.9 : 0.9), 5.0 + f * 4.2, 148, 0.08, 1.0, 0.08, rgb(0x4a4e52));
      addBox(geo.b.detail, lx + (s.face === 'px' ? -0.9 : 0.9), 5.0 + f * 4.2, 212, 0.08, 1.0, 0.08, rgb(0x4a4e52));
    }
    // vertical ladder
    addBox(geo.b.detail, s.neonX + (s.face === 'px' ? 0.55 : -0.55), 3.8, 190, 0.08, 18, 0.08, rgb(0x4a4e52));
    // alley neon
    wallSign(geo, s.neonX, 9.0, 160, 6.5, 2.0, s.face, s.sign, s.accent);
    geo.faceFins(s.bx, 180, s.w, 88, s.face, 4.5, s.h - 2, 4, s.accent);
    geo.rooftopSign(s.bx, s.h + 0.2, 180, 12, 3.8, s.face, SIGN_CELL.CASINO, s.accent);
  }
  // alley floor, puddles, pipes, cover
  geo.lQuad(-308, 134, -292, 226, 0.05, 0x3a3a3e, 1);
  addDisc(geo.b.neon, -306, 168, 0.06, 1.8, 8, rgb(0x123a4a));
  addDisc(geo.b.neon, -294, 200, 0.06, 1.4, 8, rgb(0x3a1230));
  for (const px of [-307.6, -292.4]) {
    addBox(geo.b.detail, px, 0.04, 210, 0.18, 2.4, 2.6, rgb(0x3f464c));
  }
  // dumpsters
  for (const [dx, dz] of [[-305.4, 150], [-294.6, 208]]) {
    addBox(geo.b.detail, dx, 0.05, dz, 2.4, 1.5, 1.4, rgb(0x2e5a3a));
    addBox(geo.b.detail, dx, 1.55, dz, 2.5, 0.14, 1.5, rgb(0x24462e));
    geo.addBoxCollider(dx, dz, 2.4, 1.4, 1.6, 'dumpster');
  }
  crate(geo, -306, 130 + 80);
  crate(geo, -294, 152);
  barrel(geo, -306.5, 190);
  barrel(geo, -293.5, 176);
  // overhead pipes
  addBox(geo.b.detail, -300, 7.4, 170, 16.4, 0.35, 0.35, rgb(0x4a4e52));
  addBox(geo.b.detail, -300, 8.0, 206, 16.4, 0.3, 0.3, rgb(0x3a3e42));
  // chevron pylon at the south entrance
  for (const s of [-1, 1]) {
    addCylinder(geo.b.detail, -300 + s * 2.2, 224, 0.05, 2.8, 0.1, 0.07, 5, rgb(0x4a4e52));
    geo.addCircle(-300 + s * 2.2, 224, 0.2);
  }
  wallSign(geo, -300, 2.9, 224, 4.2, 1.2, 'pz', SIGN_CELL.CHEVRON, 0xffa61e);
}

// ---------------------------------------------------------------------------
// DOWNTOWN PARKING — open lot, stalls, deck structure, kiosk.
// ---------------------------------------------------------------------------
function buildParking(geo, L) {
  const { x, z } = L;
  // block (4,2) interior x 132..228, z -108..-12
  geo.lQuad(132, -108, 228, -12, 0.045, 0x6c6f74, 0.98);
  geo.parkingStalls(136, -50, 204, -34);
  geo.parkingStalls(136, -84, 204, -68);
  geo.parkingStalls(136, -22, 204, -6);
  // parking deck structure on the north edge
  const px = 180, pz = -98, pw = 88, pd = 18;
  for (let lv = 0; lv < 3; lv++) {
    const y = 0.1 + lv * 3.2;
    addBox(geo.b.detail, px, y, pz, pw, 0.35, pd, rgb(0x8d8b86));
    addBox(geo.b.detail, px, y + 0.35, pz, pw, 0.7, 0.35, rgb(0x7b7670));
    if (lv < 2) {
      for (let i = 0; i < 10; i++) {
        addBox(geo.b.detail, px - pw / 2 + 4 + i * 8, y + 0.35, pz + pd / 2 - 0.6, 0.5, 2.85, 0.5, rgb(0x9a9a96));
        addBox(geo.b.detail, px - pw / 2 + 4 + i * 8, y + 0.35, pz - pd / 2 + 0.6, 0.5, 2.85, 0.5, rgb(0x9a9a96));
      }
    }
    // neon parking glow strips
    addBox(geo.b.neon, px, y + 3.15, pz + pd / 2 - 0.3, pw - 4, 0.1, 0.1, lv === 0 ? 0xff2d95 : 0x00f0ff);
  }
  addBox(geo.b.detail, px, 9.8, pz, pw, 0.3, pd, rgb(0x6d7378));
  geo.addBoxCollider(px, pz, pw, pd, 10.2, 'parking');
  geo.addBuildingRecord(px, pz, pw, pd, 10.2);
  // rooftop PARK sign
  geo.rooftopSign(px, 10.1, pz, 15, 4.6, 'pz', SIGN_CELL.PARK, 0x00f0ff);
  // kiosk + ticket barriers at the south entrance
  addBox(geo.b.detail, 142, 0.05, -20, 4.4, 2.9, 3.4, rgb(0xd8d2c6));
  addBox(geo.b.detail, 142, 2.95, -20, 5.0, 0.24, 4.0, rgb(0x6d7378));
  addBox(geo.b.detail, 142, 1.3, -18.2, 2.6, 0.9, 0.12, rgb(0x2a3038));
  geo.addBoxCollider(142, -20, 4.4, 3.4, 3.1, 'booth');
  wallSign(geo, 142, 3.7, -18.3, 3.6, 0.9, 'pz', SIGN_CELL.OPEN, 0x8affc1);
  for (const s of [-1, 1]) {
    addCylinder(geo.b.detail, 168 + s * 8, -16, 0.05, 1.3, 0.14, 0.1, 6, rgb(0xd8c040));
    geo.addCircle(168 + s * 8, -16, 0.3);
  }
  addBox(geo.b.detail, 168, 1.1, -16, 15.6, 0.14, 0.14, rgb(0xd8c040));
  // lot lighting
  for (const [lx, lz, dx, dz] of [[136, -30, 1, 0], [224, -30, -1, 0], [136, -100, 1, 0], [224, -100, -1, 0]]) {
    geo.streetLight(lx, lz, dx, dz);
  }
  geo.palm(226 - 2, -86, 9);
  geo.palm(136, -60, 8);
  geo.palm(224, -62, 8);
  geo.markQuad(150, -62, 208, -58, 0.06, 0xf0efe8);
}

// ---------------------------------------------------------------------------
export function buildLandmarks(geo) {
  buildSafehouse(geo, MAP.safehouse);
  buildClub(geo, MAP.club);
  buildGarage(geo, MAP.garage);
  buildHospital(geo, MAP.hospital);
  buildPolice(geo, MAP.police);
  buildGunshop(geo, MAP.gunshop);
  buildDowntown(geo, MAP.downtown);
  buildBeachSpot(geo, MAP.beach);
  buildPierLandmark(geo, MAP.pier);
  buildDocks(geo, MAP.docks);
  buildStadium(geo, MAP.stadium);
  buildRepoLot(geo, MAP.repo_lot);
  buildAlley(geo, MAP.alley);
  buildParking(geo, MAP.parking);
}

