// SUNSET CITY — low level procedural mesh accumulation.
//
// All static city geometry is pushed into MeshBuilder "buckets". A builder only
// stores flat-shaded triangles (position / normal / uv / vertex-colour / index)
// and the whole bucket is uploaded as one BufferGeometry, so the entire city
// renders in roughly twenty draw calls. Geometry helpers are intentionally
// primitive: quads, boxes, extruded polygons (art-deco chamfered corners,
// towers, stadium rings), cylinders/cones, rings/discs, gable roofs and
// square-section tori (ferris wheel rims).
//
// No addons, no external assets — everything is generated here.
import * as THREE from 'three';

const _colorCache = new Map();

// Hex -> linear RGB triple (works with THREE.ColorManagement, which is enabled
// by default in r160: Color.setHex converts sRGB -> linear working space).
export function rgb(hex) {
  let c = _colorCache.get(hex);
  if (!c) {
    const t = new THREE.Color(hex);
    c = [t.r, t.g, t.b];
    _colorCache.set(hex, c);
  }
  return c;
}

export const WHITE_C = [1, 1, 1];

// ---------------------------------------------------------------------------
// Accumulator
// ---------------------------------------------------------------------------
export class MeshBuilder {
  constructor(name = '') {
    this.name = name;
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.col = [];
    this.idx = [];
    this.count = 0;
  }

  get empty() { return this.count === 0; }
  get triangles() { return this.idx.length / 3; }

  vert(x, y, z, nx, ny, nz, u, v, c) {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.uv.push(u, v);
    this.col.push(c[0], c[1], c[2]);
    return this.count++;
  }

  tri(a, b, c) {
    this.idx.push(a, b, c);
  }

  toGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(this.col), 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

// Create a renderable mesh from a finished bucket.
export function buildMesh(builder, material, name = 'city', castShadow = false, receiveShadow = false) {
  const mesh = new THREE.Mesh(builder.toGeometry(), material);
  mesh.name = name;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  mesh.matrixAutoUpdate = false;
  return mesh;
}

// ---------------------------------------------------------------------------
// Triangle / quad primitives
// ---------------------------------------------------------------------------
export function addTri(mb, a, b, c, color, uvs) {
  const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
  const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
  let nx = e1y * e2z - e1z * e2y;
  let ny = e1z * e2x - e1x * e2z;
  let nz = e1x * e2y - e1y * e2x;
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-9) return;
  nx /= len; ny /= len; nz /= len;
  const ia = mb.vert(a[0], a[1], a[2], nx, ny, nz, uvs ? uvs[0][0] : 0, uvs ? uvs[0][1] : 0, color);
  const ib = mb.vert(b[0], b[1], b[2], nx, ny, nz, uvs ? uvs[1][0] : 0, uvs ? uvs[1][1] : 0, color);
  const ic = mb.vert(c[0], c[1], c[2], nx, ny, nz, uvs ? uvs[2][0] : 0, uvs ? uvs[2][1] : 0, color);
  mb.tri(ia, ib, ic);
}

export function addQuad(mb, a, b, c, d, color, uvs) {
  const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
  const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
  let nx = e1y * e2z - e1z * e2y;
  let ny = e1z * e2x - e1x * e2z;
  let nz = e1x * e2y - e1y * e2x;
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-9) return;
  nx /= len; ny /= len; nz /= len;
  const ia = mb.vert(a[0], a[1], a[2], nx, ny, nz, uvs ? uvs[0][0] : 0, uvs ? uvs[0][1] : 0, color);
  const ib = mb.vert(b[0], b[1], b[2], nx, ny, nz, uvs ? uvs[1][0] : 0, uvs ? uvs[1][1] : 0, color);
  const ic = mb.vert(c[0], c[1], c[2], nx, ny, nz, uvs ? uvs[2][0] : 0, uvs ? uvs[2][1] : 0, color);
  const id = mb.vert(d[0], d[1], d[2], nx, ny, nz, uvs ? uvs[3][0] : 0, uvs ? uvs[3][1] : 0, color);
  mb.tri(ia, ib, ic);
  mb.tri(ia, ic, id);
}

// Axis aligned box. y0 is the bottom. UVs default to 0 (buckets without maps).
export function addBox(mb, cx, y0, cz, w, h, d, color, opts = {}) {
  const x0 = cx - w / 2, x1 = cx + w / 2;
  const z0 = cz - d / 2, z1 = cz + d / 2;
  const y1 = y0 + h;
  const uvs = opts.uvWorld ? null : null;
  // +X
  addQuad(mb, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], color, uvs);
  // -X
  addQuad(mb, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color, uvs);
  // +Z
  addQuad(mb, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color, uvs);
  // -Z
  addQuad(mb, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], color, uvs);
  if (opts.top !== false) {
    const tc = opts.topColor || color;
    addQuad(mb, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], tc, uvs);
  }
  if (opts.bottom) {
    addQuad(mb, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], color, uvs);
  }
}

// Horizontal quad with world projected UVs (used by road / pavement / ground
// buckets). u,v scale is in metres-per-tile; offsets shift the texture.
export function addGroundQuad(mb, x0, z0, x1, z1, y, color, opts = {}) {
  if (x1 < x0) { const t = x0; x0 = x1; x1 = t; }
  if (z1 < z0) { const t = z0; z0 = z1; z1 = t; }
  const tile = opts.tile || 4;
  const ou = opts.uOffset || 0, ov = opts.vOffset || 0;
  const u0 = x0 / tile + ou, u1 = x1 / tile + ou;
  const v0 = z0 / tile + ov, v1 = z1 / tile + ov;
  addQuad(
    mb,
    [x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0],
    color,
    [[u0, v0], [u0, v1], [u1, v1], [u1, v0]],
  );
}

// Wall quad helper used by facade-textured buildings. Corners are bottom-left,
// bottom-right, top-right, top-left as seen from OUTSIDE the building. UVs are
// in world units divided by the tile size so windows never stretch.
export function facadeWall(mb, ax, az, bx, bz, y0, y1, color, opts) {
  const tileW = opts.tileW || 10.8;
  const tileH = opts.tileH || 10.8;
  const uOff = opts.uOffset || 0, vOff = opts.vOffset || 0;
  const len = Math.hypot(bx - ax, bz - az);
  // wound so that the outward normal points away from the wall's left->right
  addQuad(
    mb,
    [ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az],
    color,
    [
      [uOff, y0 / tileH + vOff],
      [uOff + len / tileW, y0 / tileH + vOff],
      [uOff + len / tileW, y1 / tileH + vOff],
      [uOff, y1 / tileH + vOff],
    ],
  );
}

// ---------------------------------------------------------------------------
// Extruded footprint (the workhorse for buildings / art-deco tiers / stadium)
// ---------------------------------------------------------------------------
// pts: array of [x,z] footprint vertices. Winding does not matter; faces are
// wound outward using the polygon centroid. opts:
//   tileW, tileH, uOffset, vOffset -> facade UVs (world units)
//   top (default true), topColor, bottom
//   capOnly (only the top cap, no walls)
export function addPrism(mb, pts, y0, y1, color, opts = {}) {
  const n = pts.length;
  if (n < 3) return;
  let cx = 0, cz = 0;
  for (let i = 0; i < n; i++) { cx += pts[i][0]; cz += pts[i][1]; }
  cx /= n; cz /= n;

  const tileW = opts.tileW || 0, tileH = opts.tileH || 1;
  const uOff = opts.uOffset || 0, vOff = opts.vOffset || 0;
  let cum = 0;

  if (!opts.capOnly) {
    for (let i = 0; i < n; i++) {
      const A = pts[i], B = pts[(i + 1) % n];
      const dx = B[0] - A[0], dz = B[1] - A[1];
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      // normal of the wall when ordered A-bottom,B-bottom,B-top,A-top is (-dz, dx)
      const mx = (A[0] + B[0]) * 0.5, mz = (A[1] + B[1]) * 0.5;
      const out = (mx - cx) * -dz + (mz - cz) * dx;
      const uA = tileW ? cum / tileW + uOff : 0;
      const uB = tileW ? (cum + len) / tileW + uOff : 0;
      const v0 = tileH ? y0 / tileH + vOff : 0;
      const v1 = tileH ? y1 / tileH + vOff : 0;
      if (out >= 0) {
        addQuad(
          mb,
          [A[0], y0, A[1]], [B[0], y0, B[1]], [B[0], y1, B[1]], [A[0], y1, A[1]],
          color,
          tileW ? [[uA, v0], [uB, v0], [uB, v1], [uA, v1]] : null,
        );
      } else {
        addQuad(
          mb,
          [B[0], y0, B[1]], [A[0], y0, A[1]], [A[0], y1, A[1]], [B[0], y1, B[1]],
          color,
          tileW ? [[uB, v0], [uA, v0], [uA, v1], [uB, v1]] : null,
        );
      }
      cum += len;
    }
  }

  if (opts.top !== false) {
    const tc = opts.topColor || color;
    // fan from centroid
    const ci = mb.vert(cx, y1, cz, 0, 1, 0, 0, 0, tc);
    for (let i = 0; i < n; i++) {
      const A = pts[i], B = pts[(i + 1) % n];
      const ax = A[0] - cx, az = A[1] - cz;
      const bx = B[0] - cx, bz = B[1] - cz;
      // y component of cross(A-C, B-C)
      const cy = az * bx - ax * bz;
      const ia = mb.vert(A[0], y1, A[1], 0, 1, 0, 0, 0, tc);
      const ib = mb.vert(B[0], y1, B[1], 0, 1, 0, 0, 0, tc);
      if (cy >= 0) mb.tri(ci, ia, ib); else mb.tri(ci, ib, ia);
    }
  }

  if (opts.bottom) {
    const ci = mb.vert(cx, y0, cz, 0, -1, 0, 0, 0, color);
    for (let i = 0; i < n; i++) {
      const A = pts[i], B = pts[(i + 1) % n];
      const ia = mb.vert(A[0], y0, A[1], 0, -1, 0, 0, 0, color);
      const ib = mb.vert(B[0], y0, B[1], 0, -1, 0, 0, 0, color);
      const cy = (A[1] - cz) * (B[0] - cx) - (A[0] - cx) * (B[1] - cz);
      if (cy >= 0) mb.tri(ci, ib, ia); else mb.tri(ci, ia, ib);
    }
  }
}

// Chamfered (soft-cornered) rectangular footprint — the art-deco silhouette.
export function chamferPts(cx, cz, w, d, chamfer) {
  const hw = Math.max(0.2, w / 2), hd = Math.max(0.2, d / 2);
  const c = Math.min(chamfer || 0, hw * 0.7, hd * 0.7);
  if (c <= 0.05) {
    return [[cx - hw, cz - hd], [cx + hw, cz - hd], [cx + hw, cz + hd], [cx - hw, cz + hd]];
  }
  return [
    [cx - hw + c, cz - hd],
    [cx + hw - c, cz - hd],
    [cx + hw, cz - hd + c],
    [cx + hw, cz + hd - c],
    [cx + hw - c, cz + hd],
    [cx - hw + c, cz + hd],
    [cx - hw, cz + hd - c],
    [cx - hw, cz - hd + c],
  ];
}

// ---------------------------------------------------------------------------
// Cylinders / cones / discs / rings
// ---------------------------------------------------------------------------
export function addCylinder(mb, cx, cz, y0, y1, r0, r1, segs, color, opts = {}) {
  const n = Math.max(3, segs | 0);
  const yTopColor = opts.topColor || color;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const bx0 = cx + c0 * r0, bz0 = cz + s0 * r0;
    const bx1 = cx + c1 * r0, bz1 = cz + s1 * r0;
    const tx0 = cx + c0 * r1, tz0 = cz + s0 * r1;
    const tx1 = cx + c1 * r1, tz1 = cz + s1 * r1;
    if (r1 < 0.0001) {
      addTri(mb, [bx0, y0, bz0], [tx0, y1, tz0], [bx1, y0, bz1], color);
    } else {
      addQuad(mb, [bx0, y0, bz0], [tx0, y1, tz0], [tx1, y1, tz1], [bx1, y0, bz1], color);
    }
  }
  if (opts.capTop !== false && r1 > 0.001) addDisc(mb, cx, cz, y1, r1, n, yTopColor, true);
  if (opts.capBottom) addDisc(mb, cx, cz, y0, r0, n, color, false);
}

export function addDisc(mb, cx, cz, y, r, segs, color, up = true) {
  const n = Math.max(3, segs | 0);
  const ny = up ? 1 : -1;
  const ci = mb.vert(cx, y, cz, 0, ny, 0, 0.5, 0.5, color);
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    const p0 = [cx + Math.cos(a0) * r, y, cz + Math.sin(a0) * r];
    const p1 = [cx + Math.cos(a1) * r, y, cz + Math.sin(a1) * r];
    const i0 = mb.vert(p0[0], p0[1], p0[2], 0, ny, 0, 0.5 + Math.cos(a0) * 0.5, 0.5 + Math.sin(a0) * 0.5, color);
    const i1 = mb.vert(p1[0], p1[1], p1[2], 0, ny, 0, 0.5 + Math.cos(a1) * 0.5, 0.5 + Math.sin(a1) * 0.5, color);
    if (up) mb.tri(ci, i0, i1); else mb.tri(ci, i1, i0);
  }
}

// Horizontal annulus (fountain rims, stadium walkways, helipads).
export function addRing(mb, cx, cz, y, r0, r1, segs, color) {
  const n = Math.max(3, segs | 0);
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    addQuad(
      mb,
      [cx + c0 * r0, y, cz + s0 * r0],
      [cx + c1 * r0, y, cz + s1 * r0],
      [cx + c1 * r1, y, cz + s1 * r1],
      [cx + c0 * r1, y, cz + s0 * r1],
      color,
    );
  }
}

// Vertical ring / annulus band (lighthouse gallery rail, ferris wheel).
export function addVerticalRing(mb, cx, cy, cz, r, tube, segs, color, axis = 'x') {
  const n = Math.max(6, segs | 0);
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    let p0, p1, p2, p3;
    if (axis === 'x') {
      p0 = [cx - tube, cy + Math.cos(a0) * (r + tube), cz + Math.sin(a0) * (r + tube)];
      p1 = [cx - tube, cy + Math.cos(a1) * (r + tube), cz + Math.sin(a1) * (r + tube)];
      p2 = [cx + tube, cy + Math.cos(a1) * (r + tube), cz + Math.sin(a1) * (r + tube)];
      p3 = [cx + tube, cy + Math.cos(a0) * (r + tube), cz + Math.sin(a0) * (r + tube)];
    } else {
      p0 = [cx + Math.cos(a0) * (r + tube), cy - tube, cz + Math.sin(a0) * (r + tube)];
      p1 = [cx + Math.cos(a1) * (r + tube), cy - tube, cz + Math.sin(a1) * (r + tube)];
      p2 = [cx + Math.cos(a1) * (r + tube), cy + tube, cz + Math.sin(a1) * (r + tube)];
      p3 = [cx + Math.cos(a0) * (r + tube), cy + tube, cz + Math.sin(a0) * (r + tube)];
    }
    addQuad(mb, p0, p1, p2, p3, color);
  }
}

// ---------------------------------------------------------------------------
// Gable roof (westside houses)
// ---------------------------------------------------------------------------
// ridge along X for axis 'x', along Z for axis 'z'.
export function addGableRoof(mb, cx, cz, w, d, y0, rise, color, axis = 'x', overhang = 0.4) {
  const hw = w / 2 + overhang, hd = d / 2 + overhang;
  if (axis === 'x') {
    const ry = y0 + rise;
    // south slope (z = cz + hd)
    addQuad(mb, [cx - hw, y0, cz + hd], [cx + hw, y0, cz + hd], [cx + hw, ry, cz], [cx - hw, ry, cz], color);
    // north slope
    addQuad(mb, [cx + hw, y0, cz - hd], [cx - hw, y0, cz - hd], [cx - hw, ry, cz], [cx + hw, ry, cz], color);
    // end caps
    addTri(mb, [cx - hw, y0, cz - hd], [cx - hw, y0, cz + hd], [cx - hw, ry, cz], color);
    addTri(mb, [cx + hw, y0, cz + hd], [cx + hw, y0, cz - hd], [cx + hw, ry, cz], color);
  } else {
    const ry = y0 + rise;
    addQuad(mb, [cx - hw, y0, cz - hd], [cx - hw, y0, cz + hd], [cx, ry, cz + hd], [cx, ry, cz - hd], color);
    addQuad(mb, [cx + hw, y0, cz + hd], [cx + hw, y0, cz - hd], [cx, ry, cz - hd], [cx, ry, cz + hd], color);
    addTri(mb, [cx - hw, y0, cz - hd], [cx + hw, y0, cz - hd], [cx, ry, cz - hd], color);
    addTri(mb, [cx + hw, y0, cz + hd], [cx - hw, y0, cz + hd], [cx, ry, cz + hd], color);
  }
}

// ---------------------------------------------------------------------------
// Flat polygons in an arbitrary plane (badges, painted stars, painted circles)
// basis: origin O, right R, up U (all world-space); normal = R x U.
// ---------------------------------------------------------------------------
export function addFlatPolyFan(mb, centre2D, rim2D, O, R, U, color) {
  const p3 = (p) => [O[0] + R[0] * p[0] + U[0] * p[1], O[1] + R[1] * p[0] + U[1] * p[1], O[2] + R[2] * p[0] + U[2] * p[1]];
  const c = p3(centre2D);
  const n = rim2D.length;
  for (let i = 0; i < n; i++) {
    const a = p3(rim2D[i]);
    const b = p3(rim2D[(i + 1) % n]);
    addTri(mb, c, a, b, color);
  }
}

// 10 point star outline (badge / neon star)
export function starPoints(outerR, innerR, points = 5, rot = Math.PI / 2) {
  const out = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = rot + (i / (points * 2)) * Math.PI * 2;
    out.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return out;
}

// Simple regular polygon rim
export function regularPolygon(cx, cz, r, sides, rot = 0) {
  const pts = [];
  for (let i = 0; i < sides; i++) {
    const a = rot + (i / sides) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
  }
  return pts;
}
