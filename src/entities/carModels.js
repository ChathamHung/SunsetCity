// SUNSET CITY — procedural low-poly vehicles & pedestrians.
//
// Everything in this module is generated at runtime from three.js primitives:
// no external assets, no textures except a generated CanvasTexture for the taxi
// roof sign and the soft underglow falloff. Geometry and materials are cached and
// shared wherever possible. Nothing in here animates: gameplay owns root
// transforms and spins the wheel pivots.
//
// ---------------------------------------------------------------------------
// CONVENTIONS
//   * Y is up.
//   * Cars: origin at ground level, centre of the footprint. Nose faces +Z,
//     length along Z, width along X. root.rotation.y = 0 means "driving to +Z".
//   * Peds: origin at the feet, centred, facing +Z, about 1.78 m tall (×scale).
//     Gameplay sets root.rotation.y only (and root.position).
//
// CAR USERDATA CONTRACT (group.userData):
//   model, meta, color
//   size            : { width, length, height }
//   wheelRadius     : number
//   wheels          : [4 Object3D]  spin pivots  -> set .rotation.x = spin angle
//   spinPivots      : alias of wheels
//   wheelPivots     : [4 Object3D]  corner pivots, order [FL, FR, RL, RR]
//   steerPivots     : [2 Object3D]  front steer pivots (FL, FR) -> .rotation.y = steer
//   frontWheels     : same array as steerPivots (kept for compatibility)
//   rearWheels      : [2 Object3D]  rear corner pivots
//   headlights      : [Mesh]        raycast/toggle helper (lamps are merged into 1 mesh)
//   headlightAnchors: [2 Object3D]  lamp positions (use for spot light origins)
//   brakeLights     : [Mesh]        tail/brake lenses (merged into 1 mesh)
//   taillights      : alias of brakeLights
//   headlightMaterial, brakeMaterial, bodyMaterial
//   policeLights    : null | { red: Material, blue: Material, redMesh, blueMesh }
//                     set material.emissiveIntensity to flash them.
//   taxiSign        : null | Mesh
//   underglow       : null | Mesh (additive ground glow)
//   interior        : null
//
// Front-of-car = +Z. Wheel spin sign: positive .rotation.x rolls the car towards
// +Z (i.e. spin += forwardSpeed / wheelRadius * dt). Each spin group also exposes
// .userData.steer (its steer parent) and each steer group .userData.spin.
//
// PED USERDATA CONTRACT (group.userData):
//   limbs   : { leftArm, rightArm, leftLeg, rightLeg, torso, head } (Object3D/Group)
//             arms & legs are hip/shoulder pivots: .rotation.x swings walk.
//             torso is a pivot at hip height (twist/lean), head pivots at the neck.
//   bodyMaterial, materials, colors, height, cop, female, vest, hat, rig
// ---------------------------------------------------------------------------

import * as THREE from 'three';

const TAU = Math.PI * 2;
const HALF_PI = Math.PI * 0.5;

// ===========================================================================
// CAR METADATA — gameplay physics tuning lives here.
// ===========================================================================
export const CAR_MODELS = {
  stallion: {
    label: 'Stallion', style: 'muscle',
    length: 4.95, width: 2.04, height: 1.32, wheelBase: 2.86, wheelRadius: 0.37,
    maxSpeed: 55, accel: 16, handling: 2.0, mass: 1560,
    colors: ['#ff7a3d', '#c8302f', '#f2e4c4', '#43223f', '#15141a', '#2f6f74'],
  },
  comet: {
    label: 'Comet', style: 'sports',
    length: 4.50, width: 1.96, height: 1.10, wheelBase: 2.62, wheelRadius: 0.34,
    maxSpeed: 62, accel: 19, handling: 2.4, mass: 1120,
    colors: ['#ff5fa2', '#31e0c8', '#f6f2ff', '#ff2e4d', '#17141c', '#ffb03a'],
  },
  vice: {
    label: 'Vice', style: 'convertible',
    length: 4.65, width: 1.98, height: 1.34, wheelBase: 2.75, wheelRadius: 0.35,
    maxSpeed: 52, accel: 15, handling: 2.2, mass: 1330,
    colors: ['#ffc2dd', '#a9f0e2', '#fbf3e2', '#ff8bb0', '#8fd0ff', '#f7e1a8'],
  },
  cruiser: {
    label: 'Cruiser', style: 'sedan',
    length: 4.80, width: 1.90, height: 1.44, wheelBase: 2.90, wheelRadius: 0.36,
    maxSpeed: 46, accel: 13, handling: 2.1, mass: 1440,
    colors: ['#e8dfc8', '#8fb9c9', '#b26b5e', '#c9a86a', '#6f8f76', '#d6d6da'],
  },
  taxi: {
    label: 'Taxi', style: 'sedan',
    length: 4.80, width: 1.90, height: 1.70, wheelBase: 2.90, wheelRadius: 0.36,
    maxSpeed: 45, accel: 13, handling: 2.0, mass: 1460,
    colors: ['#f5c518', '#f2b705', '#efd04a'],
  },
  van: {
    label: 'Van', style: 'van',
    length: 5.15, width: 2.06, height: 2.14, wheelBase: 3.20, wheelRadius: 0.39,
    maxSpeed: 38, accel: 10, handling: 1.6, mass: 1950,
    colors: ['#e8e2d2', '#8fb37a', '#c26a4a', '#5c7d9c', '#d9c07a', '#b9b4ac'],
  },
  police: {
    label: 'Police Cruiser', style: 'sedan',
    length: 4.86, width: 1.94, height: 1.58, wheelBase: 2.90, wheelRadius: 0.37,
    maxSpeed: 58, accel: 17, handling: 2.25, mass: 1560,
    colors: ['#f4f6f8', '#e7ecf2', '#dfe6ee'],
  },
  armored: {
    label: 'Armored Carrier', style: 'truck',
    length: 5.40, width: 2.26, height: 2.36, wheelBase: 3.42, wheelRadius: 0.43,
    maxSpeed: 36, accel: 9, handling: 1.4, mass: 3200,
    colors: ['#5f6b6e', '#46555a', '#77694f', '#3c4a52', '#d8d4c8'],
  },
  pickup: {
    label: 'Pickup', style: 'truck',
    length: 5.20, width: 2.02, height: 1.72, wheelBase: 3.16, wheelRadius: 0.40,
    maxSpeed: 44, accel: 12, handling: 1.75, mass: 1880,
    colors: ['#c7683a', '#4f6b57', '#e8e0cc', '#7a2f2f', '#3b5a78', '#d8b04a'],
  },
};

// ===========================================================================
// Colour utilities. Vertex colours are stored in linear space (THREE.Color
// converts sRGB hex for us), so they compose correctly with material colours.
// ===========================================================================
const HEX_RGB = new Map();
function rgbOf(hex) {
  let c = HEX_RGB.get(hex);
  if (c === undefined) {
    const col = new THREE.Color(hex);
    c = [col.r, col.g, col.b];
    HEX_RGB.set(hex, c);
  }
  return c;
}
const WHITE = [1, 1, 1];
const BLACK = rgbOf('#0a0b0e');
const TRIM_DARK = rgbOf('#17181d');
const TRIM_UNDER = rgbOf('#0d0e11');
const TRIM_MID = rgbOf('#3a3c43');
const TRIM_CHROME = rgbOf('#b8bcc4');
const TRIM_SILVER = rgbOf('#9aa0a8');
const TRIM_WHITE = rgbOf('#eceae2');
const TRIM_SEAT = rgbOf('#d6c9ae');
const TRIM_AMBER = rgbOf('#ffb347');
const HEADLIGHT_HEX = 0xfff2cc;
const BRAKELIGHT_HEX = 0xff1a22;

// ===========================================================================
// Shared materials (one instance each, reused by every mesh).
// ===========================================================================
const SHARED = {
  glass: new THREE.MeshStandardMaterial({
    color: 0x18242f, metalness: 0.6, roughness: 0.12,
    transparent: true, opacity: 0.86, side: THREE.DoubleSide,
    flatShading: true, emissive: 0x0a1420, emissiveIntensity: 0.4,
  }),
  trim: new THREE.MeshStandardMaterial({
    color: 0xffffff, vertexColors: true,
    metalness: 0.42, roughness: 0.38, flatShading: true,
  }),
  wheel: new THREE.MeshStandardMaterial({
    color: 0xffffff, vertexColors: true,
    metalness: 0.32, roughness: 0.55, flatShading: true,
  }),
  ped: new THREE.MeshStandardMaterial({
    color: 0xffffff, vertexColors: true,
    metalness: 0.04, roughness: 0.82, flatShading: true,
  }),
};

// ===========================================================================
// Tiny triangle-soup builder. Everything is non-indexed; normals are computed
// once at build time (flat shading gives faceted low-poly surfaces).
// ===========================================================================
class GeoBuilder {
  constructor() {
    this.pos = [];
    this.col = [];
  }
  get triangles() { return this.pos.length / 9; }
  get isEmpty() { return this.pos.length === 0; }
  vert(x, y, z, c) {
    this.pos.push(x, y, z);
    this.col.push(c[0], c[1], c[2]);
  }
  tri(a, b, c, color) {
    this.vert(a[0], a[1], a[2], color);
    this.vert(b[0], b[1], b[2], color);
    this.vert(c[0], c[1], c[2], color);
  }
  quad(a, b, c, d, color) {
    this.tri(a, b, c, color);
    this.tri(a, c, d, color);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

// ---- primitive helpers ----------------------------------------------------
const CUBE_CORNERS = [
  [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
];
// Outward-wound quads for the cube above.
const CUBE_FACES = [
  [1, 2, 6, 5], [4, 7, 3, 0], [3, 7, 6, 2],
  [4, 0, 1, 5], [4, 5, 6, 7], [1, 0, 3, 2],
];
const UP_Y = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _tmpV = new THREE.Vector3();
const _cornerPts = new Array(8);

function addBoxQuat(b, cx, cy, cz, sx, sy, sz, color, quat) {
  if (!b) return;
  const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
  for (let i = 0; i < 8; i++) {
    const c = CUBE_CORNERS[i];
    _tmpV.set(c[0] * hx, c[1] * hy, c[2] * hz);
    if (quat) _tmpV.applyQuaternion(quat);
    _cornerPts[i] = [_tmpV.x + cx, _tmpV.y + cy, _tmpV.z + cz];
  }
  for (let f = 0; f < 6; f++) {
    const F = CUBE_FACES[f];
    b.quad(_cornerPts[F[0]], _cornerPts[F[1]], _cornerPts[F[2]], _cornerPts[F[3]], color);
  }
}

function addBox(b, cx, cy, cz, sx, sy, sz, color, rx = 0, ry = 0, rz = 0) {
  if (!b) return;
  if (rx || ry || rz) {
    _euler.set(rx, ry, rz, 'XYZ');
    _quat.setFromEuler(_euler);
    addBoxQuat(b, cx, cy, cz, sx, sy, sz, color, _quat);
  } else {
    addBoxQuat(b, cx, cy, cz, sx, sy, sz, color, null);
  }
}

// A rectangular beam between two points (pillars, spoiler struts, frames).
function addBeam(b, p0, p1, thickness, color, depth) {
  if (!b) return;
  _tmpV.set(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
  const len = _tmpV.length();
  if (len < 1e-4) return;
  _tmpV.divideScalar(len);
  _quat.setFromUnitVectors(UP_Y, _tmpV);
  addBoxQuat(
    b,
    (p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5, (p0[2] + p1[2]) * 0.5,
    thickness, len, depth || thickness, color, _quat,
  );
}

function addCap(b, ring, z, color, front) {
  if (!b || !ring.length) return;
  let cx = 0, cy = 0;
  for (const p of ring) { cx += p[0]; cy += p[1]; }
  cx /= ring.length; cy /= ring.length;
  const c = [cx, cy, z];
  for (let j = 0; j < ring.length; j++) {
    const a = ring[j], d = ring[(j + 1) % ring.length];
    const A = [a[0], a[1], z], D = [d[0], d[1], z];
    if (front) b.tri(c, A, D, color);
    else b.tri(c, D, A, color);
  }
}

// Loft between cross-sections ordered rear -> front. Rings must be CCW when
// viewed from +Z. edgeRoute(edgeIndex, spanIndex) -> { builder, color } | null.
function addLoft(sections, edgeRoute, capFront, capRear) {
  const n = sections.length;
  for (let i = 0; i < n - 1; i++) {
    const rear = sections[i], front = sections[i + 1];
    const m = front.ring.length;
    for (let j = 0; j < m; j++) {
      const j2 = (j + 1) % m;
      const r = edgeRoute(j, i);
      if (!r || !r.builder) continue;
      const color = r.color || WHITE;
      const A = front.ring[j], A2 = front.ring[j2];
      const B = rear.ring[j], B2 = rear.ring[j2];
      // Outward winding for a CCW ring with the front section at +Z.
      r.builder.quad(
        [A[0], A[1], front.z], [B[0], B[1], rear.z],
        [B2[0], B2[1], rear.z], [A2[0], A2[1], front.z],
        color,
      );
    }
  }
  if (capFront && capFront.builder) {
    const s = sections[n - 1];
    addCap(capFront.builder, s.ring, s.z, capFront.color || WHITE, true);
  }
  if (capRear && capRear.builder) {
    const s = sections[0];
    addCap(capRear.builder, s.ring, s.z, capRear.color || WHITE, false);
  }
}

// Piecewise linear lookup over [[z, value], ...] sorted by z (ascending).
function lerpPiece(z, pts) {
  if (z <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (z <= pts[i][0]) {
      const a = pts[i - 1], b = pts[i];
      const span = b[0] - a[0];
      const t = span > 1e-6 ? (z - a[0]) / span : 0;
      return a[1] + (b[1] - a[1]) * t;
    }
  }
  return pts[pts.length - 1][1];
}

// ===========================================================================
// Lower-body hull: a loft of 8-point cross-sections with real wheel arch
// cut-outs (the bottom edge of the side rises over each axle) and fender bulge.
// ===========================================================================
function archProfile(t) {
  const a = Math.abs(t);
  if (a >= 1) return 0;
  return Math.cos(a * HALF_PI); // 1 at the axle, 0 one arch-half away
}

function makeHullShape(meta, st) {
  const halfL = meta.length * 0.5;
  const halfW = meta.width * 0.5;
  const R = meta.wheelRadius;
  const clearance = st.clearance;
  const archHalf = st.archHalf != null ? st.archHalf : Math.min(0.64, meta.wheelBase * 0.21);
  const archLift = st.archLift != null ? st.archLift : Math.max(0.05, R * 2 + 0.05 - clearance);
  const bulge = st.bulge || 0;
  const deckZ = st.deckZ != null ? st.deckZ : -meta.wheelBase * 0.5;
  const cowlZ = st.cowlZ != null ? st.cowlZ : meta.wheelBase * 0.5;
  const noseWidth = st.noseWidth != null ? st.noseWidth : 0.86;
  const tailWidth = st.tailWidth != null ? st.tailWidth : 0.9;
  const beltY = st.beltY;
  const noseY = st.noseY != null ? st.noseY : beltY - 0.14;
  const tailY = st.tailY != null ? st.tailY : beltY - 0.06;

  // widthAt() returns FULL width (metres); callers halve it where needed.
  const widthPts = [
    [-halfL, meta.width * tailWidth],
    [-halfL + 0.42, meta.width],
    [halfL - 0.60, meta.width],
    [halfL - 0.16, meta.width * (noseWidth + 1) * 0.5],
    [halfL, meta.width * noseWidth],
  ];
  const topPts = [
    [-halfL, tailY],
    [Math.min(-halfL + 0.02, deckZ), beltY],
    [Math.min(halfL - 0.02, cowlZ), beltY],
    [halfL - 0.34, noseY + (beltY - noseY) * 0.22],
    [halfL, noseY],
  ];
  // Guarantee monotonic z order even for odd configs.
  topPts.sort((a, b) => a[0] - b[0]);
  widthPts.sort((a, b) => a[0] - b[0]);

  const shape = {
    meta, halfL, halfW, R, clearance, beltY, noseY, tailY,
    deckZ, cowlZ, noseWidth, tailWidth, archHalf, archLift, bulge,
    midFrac: st.midFrac != null ? st.midFrac : 0.995,
    bottomFrac: st.bottomFrac != null ? st.bottomFrac : 0.88,
    hoodDip: st.hoodDip != null ? st.hoodDip : 0.02,
  };
  shape.archAt = (z) => {
    const wb = meta.wheelBase * 0.5;
    return Math.max(archProfile((z + wb) / archHalf), archProfile((z - wb) / archHalf));
  };
  shape.widthAt = (z) => lerpPiece(z, widthPts) * (1 + bulge * shape.archAt(z));
  shape.topYAt = (z) => lerpPiece(z, topPts);
  return shape;
}

function hullRing(shape, z) {
  const topY = shape.topYAt(z);
  const lift = shape.archLift * shape.archAt(z);
  const yEdge = Math.min(topY - 0.055, shape.clearance + lift);
  const yMid = yEdge + (topY - yEdge) * 0.45;
  const yUnder = Math.max(0.035, Math.min(yEdge - 0.02, shape.clearance * 0.62));
  const hwT = shape.widthAt(z) * 0.5;
  const hwM = hwT * shape.midFrac;
  const hwB = hwT * shape.bottomFrac;
  const dip = shape.hoodDip;
  // CCW when viewed from +Z (x right, y up).
  return [
    [0, yUnder],
    [hwB, yEdge],
    [hwM, yMid],
    [hwT, topY],
    [0, topY - dip],
    [-hwT, topY],
    [-hwM, yMid],
    [-hwB, yEdge],
  ];
}

function makeHullStations(shape) {
  const meta = shape.meta;
  const halfL = shape.halfL;
  const wb = meta.wheelBase * 0.5;
  const ah = shape.archHalf;
  const zs = [];
  const put = (z) => {
    z = Math.max(-halfL + 0.03, Math.min(halfL - 0.03, z));
    for (const q of zs) if (Math.abs(q - z) < 0.085) return;
    zs.push(z);
  };
  put(-halfL + 0.03);
  put(-halfL + 0.30);
  put(shape.deckZ);
  put(-wb - ah); put(-wb - ah * 0.45); put(-wb); put(-wb + ah * 0.45); put(-wb + ah);
  put((shape.deckZ + shape.cowlZ) * 0.5);
  put(wb - ah); put(wb - ah * 0.45); put(wb); put(wb + ah * 0.45); put(wb + ah);
  put(shape.cowlZ);
  put(halfL - 0.55); put(halfL - 0.22); put(halfL - 0.03);
  zs.sort((a, b) => a - b);
  return zs.map((z) => ({ z, ring: hullRing(shape, z) }));
}

// colourFn(edgeIndex, spanIndex, zMid) -> rgb | null (null = body paint).
// It is also called with 'front' / 'rear' for the end caps.
function buildHull(shape, paint, trim, colourFn) {
  const sections = makeHullStations(shape);
  const route = (edge, i) => {
    if (edge === 0 || edge === 7) return { builder: trim, color: TRIM_UNDER };
    const zMid = (sections[i].z + sections[i + 1].z) * 0.5;
    const c = colourFn ? colourFn(edge, i, zMid) : null;
    return { builder: paint, color: c || WHITE };
  };
  const capFor = (which) => ({ builder: paint, color: (colourFn && colourFn(which)) || WHITE });
  addLoft(sections, route, capFor('front'), capFor('rear'));
  return sections;
}

// ===========================================================================
// Greenhouse / cabin: glass loft with painted roof, plus A/B/C pillar frames.
// ===========================================================================
function buildCabin(shape, st, paint, trim, glass) {
  const cab = st.cabin;
  if (!cab) return;
  const halfW = shape.halfW;
  const beltY = shape.beltY;
  const roofY = cab.roofY;
  const hwBot = halfW * (cab.hwBotFrac != null ? cab.hwBotFrac : 0.83);
  const hwTop = halfW * (cab.hwTopFrac != null ? cab.hwTopFrac : 0.67);
  const yBase = beltY - 0.05;
  const frontZ = cab.frontZ;
  const rearZ = cab.rearZ;
  const frontRake = cab.frontRake != null ? cab.frontRake : 0.55;
  const rearRake = cab.rearRake != null ? cab.rearRake : 0.55;
  const roofTopY = roofY;
  const roofColor = cab.roofColor || WHITE;

  const stations = [
    { z: frontZ, hwBot: hwBot * 0.99, hwTop: hwBot * 0.94, yTop: beltY + 0.03, roof: false },
    { z: frontZ - frontRake, hwBot, hwTop, yTop: roofTopY, roof: true },
    { z: rearZ + rearRake, hwBot, hwTop, yTop: roofTopY, roof: true },
    { z: rearZ, hwBot: hwBot * 0.97, hwTop: hwBot * 0.93, yTop: beltY + 0.03, roof: false },
  ];
  stations.sort((a, b) => a.z - b.z);
  const sections = stations.map((s) => ({
    z: s.z,
    ring: [[s.hwBot, yBase], [s.hwTop, s.yTop], [-s.hwTop, s.yTop], [-s.hwBot, yBase]],
  }));

  const route = (edge, i) => {
    if (edge === 0 || edge === 2) return { builder: glass, color: WHITE };
    if (edge === 1) {
      const bothRoof = stations[i].roof && stations[i + 1].roof;
      return bothRoof ? { builder: paint, color: roofColor } : { builder: glass, color: WHITE };
    }
    return null; // underside is hidden inside the hull
  };
  addLoft(
    sections,
    route,
    { builder: glass, color: WHITE },
    { builder: glass, color: WHITE },
  );

  // Pillars (thin dark frames on top of the glass, slightly proud of it).
  const pillars = (st.pillars || 'abc');
  if (pillars === 'none') return;
  const s0 = stations[0], s1 = stations[1], s2 = stations[2], s3 = stations[3];
  const t = 0.05;
  for (const side of [-1, 1]) {
    const x0 = side * s0.hwBot * 1.002;
    const x1 = side * s1.hwTop * 1.005;
    const x2 = side * s2.hwTop * 1.005;
    const x3 = side * s3.hwBot * 1.002;
    // A-pillar (windshield frame)
    addBeam(trim, [x0, s0.yTop - 0.02, s0.z], [x1, s1.yTop + 0.005, s1.z], t, TRIM_DARK);
    // C-pillar (rear window frame)
    addBeam(trim, [x3, s3.yTop - 0.02, s3.z], [x2, s2.yTop + 0.005, s2.z], t, TRIM_DARK);
    if (pillars === 'abc') {
      const zB = (s1.z + s2.z) * 0.5;
      const xB = side * ((s1.hwTop + s2.hwTop) * 0.5) * 1.005;
      addBeam(trim, [xB, yBase + 0.01, zB], [xB, roofTopY + 0.004, zB], 0.045, TRIM_DARK);
    }
  }
}

// ===========================================================================
// Wheels. Each wheel is one cached geometry (tyre + low-poly rim/hubcap on the
// outboard face), merged with vertex colours. Two variants (left/right) per
// size so the hubcap faces outward; spinning about local X rolls the car.
// ===========================================================================
const WHEEL_SEG = 12;
const WHEEL_GEO_CACHE = new Map();

function buildWheelGeometry(radius, width, side) {
  const b = new GeoBuilder();
  const hw = width * 0.5;
  const ring = [];
  for (let i = 0; i < WHEEL_SEG; i++) {
    const a = (i / WHEEL_SEG) * TAU;
    ring.push([Math.cos(a), Math.sin(a)]);
  }
  const tyreCol = rgbOf('#15151a');
  const sidewallCol = rgbOf('#202027');
  const hubCol = rgbOf('#7f858d');
  const hubDark = rgbOf('#2a2c33');

  const pAt = (i, x) => [x, ring[i][0] * radius, ring[i][1] * radius];

  // Tread.
  for (let i = 0; i < WHEEL_SEG; i++) {
    const i2 = (i + 1) % WHEEL_SEG;
    b.quad(pAt(i, -hw), pAt(i2, -hw), pAt(i2, hw), pAt(i, hw), tyreCol);
  }
  // Sidewalls (outward facing discs, slightly smaller radius for a shoulder).
  const sideR = radius * 0.94;
  const pSide = (i, x) => [x, ring[i][0] * sideR, ring[i][1] * sideR];
  for (const xSide of [-hw, hw]) {
    const c = [xSide, 0, 0];
    for (let i = 0; i < WHEEL_SEG; i++) {
      const i2 = (i + 1) % WHEEL_SEG;
      if (xSide > 0) b.tri(c, pSide(i, xSide), pSide(i2, xSide), sidewallCol);
      else b.tri(c, pSide(i2, xSide), pSide(i, xSide), sidewallCol);
    }
  }
  // Hubcap + rim spokes on the outboard face only.
  const xHub = side > 0 ? hw + 0.004 : -hw - 0.004;
  const hubR = radius * 0.52;
  const c = [xHub, 0, 0];
  const pHub = (i) => [xHub, ring[i][0] * hubR, ring[i][1] * hubR];
  for (let i = 0; i < WHEEL_SEG; i++) {
    const i2 = (i + 1) % WHEEL_SEG;
    if (side > 0) b.tri(c, pHub(i), pHub(i2), hubCol);
    else b.tri(c, pHub(i2), pHub(i), hubCol);
  }
  // Dark centre so the rim reads as a wheel and not a coin.
  const xCap = side > 0 ? hw + 0.012 : -hw - 0.012;
  const capR = radius * 0.2;
  const cCap = [xCap, 0, 0];
  const pCap = (i) => [xCap, ring[i][0] * capR, ring[i][1] * capR];
  for (let i = 0; i < WHEEL_SEG; i++) {
    const i2 = (i + 1) % WHEEL_SEG;
    if (side > 0) b.tri(cCap, pCap(i), pCap(i2), hubDark);
    else b.tri(cCap, pCap(i2), pCap(i), hubDark);
  }
  // Five spokes.
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * TAU;
    addBox(
      b,
      xHub + side * 0.012,
      Math.cos(a) * radius * 0.4,
      Math.sin(a) * radius * 0.4,
      0.022, radius * 0.34, radius * 0.1,
      hubCol, a, 0, 0,
    );
  }
  const g = b.build();
  g.computeBoundingSphere();
  return g;
}

function getWheelGeometry(radius, width) {
  const key = radius.toFixed(3) + ':' + width.toFixed(3);
  let entry = WHEEL_GEO_CACHE.get(key);
  if (!entry) {
    const left = buildWheelGeometry(radius, width, -1);
    const right = buildWheelGeometry(radius, width, 1);
    entry = {
      radius, width,
      left,
      right,
      triangles: left.attributes.position.count / 3,
    };
    WHEEL_GEO_CACHE.set(key, entry);
  }
  return entry;
}

// ===========================================================================
// Canvas textures (guarded so the module also imports under node for tests).
// ===========================================================================
let _taxiSignMaterial = null;
function getTaxiSignMaterial() {
  if (_taxiSignMaterial) return _taxiSignMaterial;
  let tex = null;
  if (typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 64;
      const g = canvas.getContext('2d');
      if (g) {
        g.fillStyle = '#f6e7b4';
        g.fillRect(0, 0, 128, 64);
        g.strokeStyle = '#1a1510';
        g.lineWidth = 7;
        g.strokeRect(5, 5, 118, 54);
        g.fillStyle = '#16100c';
        g.font = 'bold 38px Arial, Helvetica, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('TAXI', 64, 35);
        tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
      }
    } catch (err) {
      tex = null;
    }
  }
  _taxiSignMaterial = new THREE.MeshStandardMaterial({
    color: tex ? 0xffffff : 0xf6e7b4,
    map: tex,
    emissive: tex ? 0xffffff : 0x000000,
    emissiveMap: tex,
    emissiveIntensity: tex ? 0.45 : 0,
    roughness: 0.55,
    metalness: 0.05,
    flatShading: true,
  });
  return _taxiSignMaterial;
}

// Two quads (front/back) so the sign reads from both sides.
let _taxiSignGeometry = null;
function getTaxiSignGeometry() {
  if (_taxiSignGeometry) return _taxiSignGeometry;
  const w = 0.7, h = 0.24, d = 0.055;
  const b = new GeoBuilder();
  const front = [
    [-w / 2, -h / 2, d], [w / 2, -h / 2, d], [w / 2, h / 2, d], [-w / 2, h / 2, d],
  ];
  const back = [
    [w / 2, -h / 2, -d], [-w / 2, -h / 2, -d], [-w / 2, h / 2, -d], [w / 2, h / 2, -d],
  ];
  const g = new THREE.BufferGeometry();
  const pos = [];
  const uv = [];
  const pushQuad = (pts, uvs) => {
    const order = [0, 1, 2, 0, 2, 3];
    for (const i of order) {
      pos.push(pts[i][0], pts[i][1], pts[i][2]);
      uv.push(uvs[i][0], uvs[i][1]);
    }
  };
  pushQuad(front, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  pushQuad(back, [[1, 0], [0, 0], [0, 1], [1, 1]]);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  _taxiSignGeometry = g;
  return g;
}

// Soft radial gradient used by the neon underglow.
let _glowTexture = null;
function getGlowTexture() {
  if (_glowTexture) return _glowTexture;
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const g = canvas.getContext('2d');
    if (!g) return null;
    const grad = g.createRadialGradient(64, 64, 4, 64, 64, 63);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.45)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    _glowTexture = new THREE.CanvasTexture(canvas);
    _glowTexture.colorSpace = THREE.SRGBColorSpace;
    _glowTexture.needsUpdate = true;
  } catch (err) {
    _glowTexture = null;
  }
  return _glowTexture;
}

let _glowPlaneGeometry = null;
function getGlowPlaneGeometry() {
  if (!_glowPlaneGeometry) {
    _glowPlaneGeometry = new THREE.PlaneGeometry(1, 1);
    _glowPlaneGeometry.rotateX(-HALF_PI);
    _glowPlaneGeometry.computeBoundingSphere();
  }
  return _glowPlaneGeometry;
}

const GLOW_MAT_CACHE = new Map();
function getGlowMaterial(colorHex) {
  const key = typeof colorHex === 'number' ? '#' + colorHex.toString(16).padStart(6, '0') : String(colorHex);
  let mat = GLOW_MAT_CACHE.get(key);
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(key),
      map: getGlowTexture(),
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      side: THREE.FrontSide,
    });
    GLOW_MAT_CACHE.set(key, mat);
  }
  return mat;
}

// ===========================================================================
// Per-model visual styling. The hull/cabin generators are shared; the numbers
// here give each model its own silhouette. All lengths in metres.
// ===========================================================================
const SEDAN_BASE = {
  clearance: 0.22, beltY: 0.96, noseY: 0.80, tailY: 0.90,
  deckZ: -1.22, cowlZ: 0.92, noseWidth: 0.84, tailWidth: 0.88,
  archHalf: 0.60, bulge: 0.02, hoodDip: 0.025,
  wheelWidth: 0.26, trackFrac: 0.86,
  bumperColor: '#b7bac2', grilleColor: '#111216',
  chrome: true, beltTrim: true,
  cabin: {
    frontZ: 0.92, frontRake: 0.56, rearZ: -1.22, rearRake: 0.60,
    roofY: 1.42, hwBotFrac: 0.82, hwTopFrac: 0.66, pillars: 'abc',
  },
  headlight: { xFrac: 0.62, drop: 0.14, w: 0.34, h: 0.13, d: 0.05 },
  taillight: { xFrac: 0.62, drop: 0.15, w: 0.30, h: 0.12, d: 0.05 },
  exhaust: 'single', spoiler: null, hoodScoop: false, sideIntakes: false, garnish: true,
  underglow: null, plates: true, mirrors: true,
};

function styleVariant(base, patch) {
  const out = Object.assign({}, base, patch);
  const merge = (k) => { out[k] = Object.assign({}, base[k], patch[k]); };
  if (base.cabin || patch.cabin) {
    if (!patch.cabin) out.cabin = base.cabin;
    else if (!base.cabin) out.cabin = patch.cabin;
    else merge('cabin');
  }
  if (base.headlight || patch.headlight) merge('headlight');
  if (base.taillight || patch.taillight) merge('taillight');
  return out;
}

const STYLES = {
  cruiser: SEDAN_BASE,
  taxi: styleVariant(SEDAN_BASE, {
    cabin: { roofY: 1.44 },
  }),
  police: styleVariant(SEDAN_BASE, {
    wheelWidth: 0.27, trackFrac: 0.86, twoTone: 'police',
    cabin: { roofY: 1.44 },
  }),
  stallion: {
    clearance: 0.21, beltY: 1.00, noseY: 0.88, tailY: 0.99,
    deckZ: -1.28, cowlZ: 0.60, noseWidth: 0.88, tailWidth: 0.92,
    archHalf: 0.63, bulge: 0.07, hoodDip: 0.02,
    wheelWidth: 0.30, trackFrac: 0.88,
    bumperColor: '#c8cacf', grilleColor: '#0d0e11',
    chrome: true, beltTrim: false,
    cabin: {
      frontZ: 0.60, frontRake: 0.58, rearZ: -1.28, rearRake: 0.62,
      roofY: 1.30, hwBotFrac: 0.83, hwTopFrac: 0.64, pillars: 'ac',
    },
    headlight: { xFrac: 0.64, drop: 0.15, w: 0.30, h: 0.105, d: 0.05, double: true },
    taillight: { xFrac: 0.64, drop: 0.16, w: 0.34, h: 0.10, d: 0.05, centerBar: true },
    exhaust: 'twin', spoiler: 'duck', hoodScoop: true, sideIntakes: false,
    underglow: null,
  },
  comet: {
    clearance: 0.18, beltY: 0.88, noseY: 0.66, tailY: 0.90,
    deckZ: -1.08, cowlZ: 0.66, noseWidth: 0.88, tailWidth: 0.94,
    archHalf: 0.58, bulge: 0.06, hoodDip: 0.015,
    wheelWidth: 0.30, trackFrac: 0.88,
    bumperColor: '#202227', grilleColor: '#0b0c0f',
    chrome: false, beltTrim: false,
    cabin: {
      frontZ: 0.66, frontRake: 0.70, rearZ: -1.08, rearRake: 0.58,
      roofY: 1.06, hwBotFrac: 0.84, hwTopFrac: 0.63, pillars: 'ac',
    },
    headlight: { xFrac: 0.66, drop: 0.11, w: 0.30, h: 0.085, d: 0.05 },
    taillight: { xFrac: 0.66, drop: 0.13, w: 0.34, h: 0.09, d: 0.05, centerBar: true },
    exhaust: 'quad', spoiler: 'wing', hoodScoop: false, sideIntakes: true,
    underglow: '#28f0dc',
  },
  vice: {
    clearance: 0.22, beltY: 0.97, noseY: 0.82, tailY: 0.99,
    deckZ: -1.95, cowlZ: 0.55, noseWidth: 0.86, tailWidth: 0.90,
    archHalf: 0.60, bulge: 0.03, hoodDip: 0.02,
    wheelWidth: 0.28, trackFrac: 0.87,
    bumperColor: '#c9ccd2', grilleColor: '#101114',
    chrome: true, beltTrim: true,
    cabin: null,
    headlight: { xFrac: 0.62, drop: 0.14, w: 0.32, h: 0.11, d: 0.05 },
    taillight: { xFrac: 0.62, drop: 0.15, w: 0.30, h: 0.11, d: 0.05 },
    exhaust: 'twin', spoiler: null, hoodScoop: false, sideIntakes: false, garnish: true,
    underglow: '#ff4fa8',
    cockpit: { frontZ: 0.50, rearZ: -1.55, widthFrac: 0.78, seats: [-0.32, -0.98], windshieldY: 0.38 },
  },
  van: {
    clearance: 0.30, beltY: 1.02, noseY: 0.96, tailY: 1.02,
    deckZ: -2.52, cowlZ: 1.62, noseWidth: 0.90, tailWidth: 0.96,
    archHalf: 0.62, bulge: 0, hoodDip: 0.02,
    wheelWidth: 0.30, trackFrac: 0.86,
    bumperColor: '#2b2d32', grilleColor: '#0e0f12',
    chrome: false, beltTrim: false, mirrorScale: 1.7,
    cabin: null,
    headlight: { xFrac: 0.66, drop: 0.22, w: 0.22, h: 0.18, d: 0.05 },
    taillight: { xFrac: 0.70, drop: 0.20, w: 0.14, h: 0.34, d: 0.05 },
    exhaust: 'single', spoiler: null, hoodScoop: false, sideIntakes: false,
    underglow: null,
    cargo: {
      rearZ: -2.52, roofFrontZ: 1.15, windshieldBaseZ: 1.62, roofY: 2.08,
      hwBotFrac: 0.96, hwTopFrac: 0.94,
      windowZ: 0.72, windowLen: 0.86, windowH: 0.42, rearWindow: false,
    },
  },
  armored: {
    clearance: 0.36, beltY: 1.18, noseY: 1.12, tailY: 1.18,
    deckZ: -2.62, cowlZ: 1.98, noseWidth: 0.92, tailWidth: 0.96,
    archHalf: 0.64, bulge: 0, hoodDip: 0,
    wheelWidth: 0.36, trackFrac: 0.86,
    bumperColor: '#3a4145', grilleColor: '#0c0d10',
    chrome: false, beltTrim: false, mirrorScale: 1.6,
    cabin: null,
    headlight: { xFrac: 0.70, drop: 0.20, w: 0.17, h: 0.17, d: 0.05 },
    taillight: { xFrac: 0.76, drop: 0.18, w: 0.12, h: 0.26, d: 0.05 },
    exhaust: 'single', spoiler: null, hoodScoop: false, sideIntakes: false,
    underglow: null,
    cargo: {
      rearZ: -2.62, roofFrontZ: 1.55, windshieldBaseZ: 1.98, roofY: 2.28,
      hwBotFrac: 0.96, hwTopFrac: 0.90,
      windowZ: null, windowLen: 0, windowH: 0, rearWindow: true, armor: true,
    },
  },
  pickup: {
    clearance: 0.28, beltY: 1.02, noseY: 0.94, tailY: 1.02,
    deckZ: -0.80, cowlZ: 1.05, noseWidth: 0.90, tailWidth: 0.92,
    archHalf: 0.62, bulge: 0.03, hoodDip: 0.02,
    wheelWidth: 0.32, trackFrac: 0.88,
    bumperColor: '#b7bac2', grilleColor: '#101114',
    chrome: true, beltTrim: false, mirrorScale: 1.35,
    cabin: {
      frontZ: 1.05, frontRake: 0.55, rearZ: -0.80, rearRake: 0.30,
      roofY: 1.70, hwBotFrac: 0.82, hwTopFrac: 0.68, pillars: 'abc',
    },
    headlight: { xFrac: 0.62, drop: 0.16, w: 0.26, h: 0.15, d: 0.05 },
    taillight: { xFrac: 0.66, y: 1.16, drop: 0, w: 0.15, h: 0.26, d: 0.05 },
    exhaust: 'single', spoiler: null, hoodScoop: false, sideIntakes: false,
    underglow: null,
    bed: { frontZ: -1.00, rearZ: -2.55, floorY: 1.05, wallH: 0.32, wallT: 0.10, widthFrac: 0.94 },
  },
};

// ===========================================================================
// Shared car sub-assemblies.
// ===========================================================================

// Heavy bumpers, lower valances and the grille band.
function addBumpers(shape, st, trim) {
  const clearance = shape.clearance;
  const halfL = shape.halfL;
  const bcol = rgbOf(st.bumperColor);
  const fw = shape.widthAt(halfL) * 0.93;
  const rw = shape.widthAt(-halfL) * 0.93;
  addBox(trim, 0, clearance + 0.09, halfL - 0.02, fw, 0.17, 0.17, bcol);
  addBox(trim, 0, clearance + 0.01, halfL - 0.03, fw * 0.86, 0.09, 0.13, TRIM_DARK);
  addBox(trim, 0, clearance + 0.09, -halfL + 0.02, rw, 0.17, 0.17, bcol);
  addBox(trim, 0, clearance + 0.01, -halfL + 0.03, rw * 0.86, 0.09, 0.13, TRIM_DARK);
  if (st.chrome) {
    addBox(trim, 0, clearance + 0.178, halfL - 0.01, fw * 0.94, 0.022, 0.07, TRIM_CHROME);
    addBox(trim, 0, clearance + 0.178, -halfL + 0.01, rw * 0.94, 0.022, 0.07, TRIM_CHROME);
  }
  // Grille band sits level with the headlights.
  const gh = st.grilleH != null ? st.grilleH : 0.14;
  const gy = shape.noseY - 0.13;
  const gw = shape.widthAt(halfL) * (st.grilleWidthFrac != null ? st.grilleWidthFrac : 0.5);
  addBox(trim, 0, gy, halfL + 0.006, gw, gh, 0.05, rgbOf(st.grilleColor));
  if (st.chrome) {
    addBox(trim, 0, gy + gh * 0.5 + 0.032, halfL + 0.012, gw * 0.92, 0.024, 0.05, TRIM_CHROME);
    addBox(trim, 0, gy - gh * 0.5 - 0.028, halfL + 0.012, gw * 0.92, 0.022, 0.05, TRIM_CHROME);
  }
}

// Head lamps and tail lamps: the lenses are merged into their own meshes so
// gameplay can drive a single material for each. Positions are also exposed as
// anchors for spot lights.
function addLamps(shape, st, b) {
  const hl = st.headlight;
  const noseHalfW = shape.widthAt(shape.halfL) * 0.5;
  const hx = noseHalfW * hl.xFrac;
  const hz = shape.halfL + 0.015;
  const hy = hl.y != null ? hl.y : shape.noseY - hl.drop;
  for (const side of [-1, 1]) {
    addBox(b.trim, side * hx, hy, hz - 0.02, hl.w + 0.09, hl.h + 0.06, 0.05, TRIM_DARK);
    if (hl.double) {
      // Two lamps per side (classic muscle-car quad headlights).
      const off = hl.w * 0.25;
      const lw = hl.w * 0.42;
      for (const d of [-1, 1]) {
        addBox(b.head, side * hx + d * off, hy, hz + 0.018, lw, hl.h, 0.05, WHITE);
        b.out.headlights.push([side * hx + d * off, hy, hz + 0.055]);
      }
    } else {
      addBox(b.head, side * hx, hy, hz + 0.018, hl.w, hl.h, 0.05, WHITE);
      b.out.headlights.push([side * hx, hy, hz + 0.055]);
    }
  }
  const tl = st.taillight;
  const tailHalfW = shape.widthAt(-shape.halfL) * 0.5;
  const tx = tailHalfW * tl.xFrac;
  const tz = -shape.halfL - 0.012;
  const ty = tl.y != null ? tl.y : shape.tailY - tl.drop;
  for (const side of [-1, 1]) {
    addBox(b.trim, side * tx, ty, tz + 0.02, tl.w + 0.08, tl.h + 0.055, 0.05, TRIM_DARK);
    addBox(b.brake, side * tx, ty, tz - 0.016, tl.w, tl.h, 0.05, WHITE);
    b.out.brakes.push([side * tx, ty, tz - 0.05]);
  }
  if (st.garnish) {
    // Dark rear garnish bar between the tail lamps (with a chrome pinstripe).
    addBox(b.trim, 0, ty, tz + 0.012, tx * 1.4, 0.05, 0.05, TRIM_DARK);
    addBox(b.trim, 0, ty + 0.012, tz + 0.016, tx * 1.2, 0.018, 0.05, TRIM_SILVER);
  }
  if (tl.centerBar) {
    addBox(b.brake, 0, shape.tailY + 0.022, -shape.halfL + 0.055, shape.widthAt(-shape.halfL) * 0.5, 0.032, 0.04, WHITE);
  }
}

// Front + rear license plates (white plastic plate inside a dark frame).
function addPlates(shape, st, trim) {
  const y = shape.clearance + 0.095;
  const fz = shape.halfL + 0.075;
  addBox(trim, 0, y, fz, 0.36, 0.13, 0.025, TRIM_DARK);
  addBox(trim, 0, y, fz + 0.01, 0.31, 0.095, 0.03, TRIM_WHITE);
  const rz = -shape.halfL - 0.075;
  addBox(trim, 0, y, rz, 0.36, 0.13, 0.025, TRIM_DARK);
  addBox(trim, 0, y, rz - 0.01, 0.31, 0.095, 0.03, TRIM_WHITE);
}

// Wing mirrors: painted cap on a dark stalk.
function addMirrors(shape, st, paint, trim) {
  if (st.mirrors === false) return;
  const z = shape.cowlZ + 0.08;
  const y = shape.beltY + 0.08;
  const xw = shape.widthAt(z) * 0.5;
  const s = st.mirrorScale != null ? st.mirrorScale : 1;
  for (const side of [-1, 1]) {
    addBox(trim, side * (xw + 0.02), y - 0.025, z - 0.01, 0.10 * s, 0.04, 0.06 * s, TRIM_DARK, 0, 0, side * 0.15);
    addBox(paint, side * (xw + 0.085 * s), y + 0.005, z + 0.01, 0.14 * s, 0.09 * s, 0.07 * s, WHITE);
  }
}

// Chrome beltline, door handles, rocker skirts.
function addSideDetails(shape, st, trim) {
  const zFront = shape.cowlZ - 0.06;
  const zRear = shape.deckZ + 0.06;
  const len = Math.max(0.4, zFront - zRear);
  const zMid = (zFront + zRear) * 0.5;
  if (st.beltTrim) {
    const x = shape.widthAt(zMid) * 0.5 + 0.006;
    addBox(trim, x, shape.beltY - 0.018, zMid, 0.022, 0.028, len, TRIM_CHROME);
    addBox(trim, -x, shape.beltY - 0.018, zMid, 0.022, 0.028, len, TRIM_CHROME);
  }
  const hx = shape.widthAt(0) * 0.5 * 0.99 + 0.012;
  const hy = shape.beltY - 0.17;
  for (const side of [-1, 1]) {
    for (const dz of [-0.45, 0.36]) {
      addBox(trim, side * hx, hy, dz, 0.022, 0.036, 0.16, st.chrome ? TRIM_CHROME : TRIM_SILVER);
    }
    addBox(
      trim,
      side * (shape.widthAt(0) * 0.5 * shape.bottomFrac + 0.015),
      shape.clearance + 0.025, 0,
      0.05, 0.085, Math.max(0.8, shape.meta.wheelBase - 1.2), TRIM_UNDER,
    );
  }
}

// Exhaust tips (chrome outer, dark inner).
function addExhaust(shape, st, trim) {
  const y = Math.max(0.09, shape.clearance - 0.03);
  const z = -shape.halfL + 0.06;
  const chrome = rgbOf('#c3c6cc');
  const tip = (x, w = 0.105, h = 0.09) => {
    addBox(trim, x, y, z, w, h, 0.17, chrome);
    addBox(trim, x, y, z - 0.012, w * 0.62, h * 0.6, 0.17, TRIM_UNDER);
  };
  const mode = st.exhaust || 'single';
  if (mode === 'single') tip(0.34);
  else if (mode === 'twin') { tip(0.30); tip(-0.30); }
  else if (mode === 'quad') { tip(0.19, 0.075, 0.07); tip(0.37, 0.075, 0.07); tip(-0.19, 0.075, 0.07); tip(-0.37, 0.075, 0.07); }
  else if (mode === 'side') {
    for (const side of [-1, 1]) tip(side * (shape.widthAt(-1) * 0.5 + 0.035), 0.12, 0.07);
  }
}

function addDucktail(shape, paint) {
  const z = -shape.halfL + 0.22;
  const y = shape.topYAt(z);
  addBox(paint, 0, y + 0.035, z, shape.widthAt(z) * 0.8, 0.075, 0.24, WHITE, -0.16, 0, 0);
}

function addWing(shape, trim) {
  const tailY = shape.topYAt(-shape.halfL + 0.15);
  const hw = shape.widthAt(-shape.halfL + 0.2) * 0.5;
  for (const side of [-1, 1]) {
    addBeam(trim, [side * hw * 0.62, tailY + 0.01, -shape.halfL + 0.32], [side * hw * 0.66, tailY + 0.15, -shape.halfL + 0.16], 0.05, TRIM_DARK);
    addBox(trim, side * hw * 0.8, tailY + 0.165, -shape.halfL + 0.13, 0.022, 0.13, 0.30, TRIM_DARK);
  }
  addBox(trim, 0, tailY + 0.165, -shape.halfL + 0.13, shape.widthAt(-shape.halfL) * 0.78, 0.055, 0.30, TRIM_DARK, -0.08, 0, 0);
}

function addHoodScoop(shape, st, paint, trim) {
  const z = shape.cowlZ + (shape.halfL - shape.cowlZ) * 0.42;
  const y = shape.topYAt(z) + 0.015;
  addBox(paint, 0, y + 0.035, z, 0.44, 0.07, 0.82, WHITE);
  addBox(trim, 0, y + 0.075, z + 0.18, 0.30, 0.05, 0.34, TRIM_DARK);
}

function addSideIntakes(shape, trim) {
  const z = shape.deckZ + 0.45;
  const x = shape.widthAt(z) * 0.5 + 0.004;
  const y = shape.beltY - 0.22;
  for (const side of [-1, 1]) {
    addBox(trim, side * x, y, z, 0.035, 0.11, 0.42, TRIM_DARK);
    addBox(trim, side * (x + 0.002), y - 0.005, z + 0.05, 0.022, 0.07, 0.30, TRIM_MID);
  }
}

// ---------------------------------------------------------------------------
// Taxi: checker band + roof sign.
// ---------------------------------------------------------------------------
function addTaxiKit(shape, st, trim, out) {
  const z0 = -1.15, z1 = 0.85;
  const n = 10;
  const step = (z1 - z0) / n;
  const x = shape.widthAt(0) * 0.5 * 0.997 + 0.008;
  const y = shape.beltY - 0.13;
  for (let i = 0; i < n; i++) {
    const z = z0 + step * (i + 0.5);
    const col = i % 2 ? TRIM_DARK : TRIM_WHITE;
    for (const side of [-1, 1]) addBox(trim, side * x, y, z, 0.018, 0.075, step * 0.92, col);
  }
  const roofY = st.cabin.roofY;
  addBox(trim, 0, roofY + 0.035, -0.06, 0.74, 0.07, 0.18, TRIM_DARK);
  out.taxiSign = { y: roofY + 0.14, z: -0.06 };
}

// ---------------------------------------------------------------------------
// Police: black & white livery, roof light bar, push bar, antenna, spotlight.
// ---------------------------------------------------------------------------
function policeColourFn(st) {
  const cab = st.cabin;
  return (edge, i, zMid) => {
    if (edge === 'front' || edge === 'rear') return BLACK;
    if (edge === 1 || edge === 6) return BLACK; // rockers / fenders
    if (edge === 2 || edge === 5) {
      return (zMid > cab.rearZ && zMid < cab.frontZ) ? WHITE : BLACK; // door panels
    }
    if (edge === 3 || edge === 4) {
      return (zMid > cab.frontZ || zMid < cab.rearZ) ? BLACK : WHITE; // hood / trunk
    }
    return WHITE;
  };
}

function addPoliceKit(shape, st, trim, out) {
  const roofY = st.cabin.roofY;
  const halfL = shape.halfL;
  const clearance = shape.clearance;
  // Light bar base; the red/blue lenses are separate meshes created per car.
  addBox(trim, 0, roofY + 0.04, -0.12, 1.20, 0.07, 0.22, TRIM_DARK);
  out.policeBar = { y: roofY + 0.108, z: -0.12, gap: 0.31, w: 0.46, h: 0.095, d: 0.18 };
  // Push bar.
  const zf = halfL + 0.10;
  const yTop = clearance + 0.44;
  const barW = shape.widthAt(halfL) * 0.62;
  addBox(trim, 0, yTop, zf, barW, 0.055, 0.055, TRIM_DARK);
  addBox(trim, 0, clearance + 0.21, zf, barW, 0.055, 0.055, TRIM_DARK);
  for (const side of [-1, 1]) {
    addBeam(trim, [side * barW * 0.44, clearance + 0.02, halfL + 0.02], [side * barW * 0.44, yTop, zf], 0.05, TRIM_DARK);
  }
  // Spotlight by the A-pillar (mounted off the cowl, outside the glass).
  const spX = -shape.halfW * 0.86;
  const spY = shape.beltY + 0.085;
  const spZ = shape.cowlZ + 0.05;
  addBox(trim, spX, spY, spZ, 0.09, 0.11, 0.13, TRIM_DARK);
  addBeam(trim, [spX, shape.beltY + 0.005, spZ], [spX, spY - 0.02, spZ], 0.035, TRIM_DARK);
  // Trunk antenna.
  const az = -halfL + 0.5;
  const ay = shape.topYAt(az);
  addBeam(trim, [0.62, ay + 0.01, az], [0.62, ay + 0.55, az - 0.08], 0.018, TRIM_DARK);
}

// ---------------------------------------------------------------------------
// Vice: open cockpit with seats, dash, steering wheel, chrome windscreen and
// a chrome roll hoop.
// ---------------------------------------------------------------------------
function addViceCockpit(meta, st, b, shape) {
  const cp = st.cockpit;
  const beltY = shape.beltY;
  const halfW = shape.halfW;
  const fz = cp.frontZ;
  const rz = cp.rearZ;
  const tubW = halfW * 2 * cp.widthFrac;
  addBox(b.trim, 0, beltY + 0.012, (fz + rz) * 0.5, tubW, 0.035, fz - rz, TRIM_UNDER);
  addBox(b.trim, 0, beltY + 0.10, fz - 0.10, tubW * 0.94, 0.16, 0.26, TRIM_DARK);
  // Seats.
  for (const sx of [-0.34, 0.34]) {
    for (const sz of cp.seats) {
      addBox(b.trim, sx, beltY + 0.035, sz, 0.40, 0.12, 0.42, TRIM_SEAT);
      addBox(b.trim, sx, beltY + 0.165, sz - 0.20, 0.40, 0.26, 0.12, TRIM_SEAT);
      addBox(b.trim, sx, beltY + 0.30, sz - 0.22, 0.28, 0.07, 0.10, TRIM_SEAT);
    }
  }
  // Steering wheel (left-hand drive).
  const wx = -0.34, wy = beltY + 0.22, wz = fz - 0.30;
  const rimR = 0.14;
  const seg = 8;
  const pts = [];
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * TAU;
    pts.push([wx + Math.cos(a) * rimR, wy + Math.sin(a) * rimR, wz]);
  }
  for (let i = 0; i < seg; i++) addBeam(b.trim, pts[i], pts[(i + 1) % seg], 0.032, TRIM_DARK);
  addBox(b.trim, wx, wy, wz - 0.02, 0.09, 0.09, 0.06, TRIM_DARK);
  // Windscreen.
  const wBaseZ = fz + 0.02;
  const wTopZ = fz - 0.28;
  const wTopY = beltY + (cp.windshieldY || 0.34);
  const wWidth = halfW * 1.66;
  const dy = wTopY - (beltY + 0.01);
  const dz = wTopZ - wBaseZ;
  const slope = Math.sqrt(dy * dy + dz * dz);
  addBox(b.glass, 0, beltY + 0.01 + dy * 0.5, wBaseZ + dz * 0.5, wWidth, slope, 0.03, WHITE, Math.atan2(dz, dy), 0, 0);
  addBeam(b.trim, [-wWidth * 0.5, wTopY, wTopZ], [wWidth * 0.5, wTopY, wTopZ], 0.045, TRIM_CHROME);
  for (const side of [-1, 1]) {
    addBeam(b.trim, [side * wWidth * 0.5, beltY + 0.01, wBaseZ], [side * wWidth * 0.5, wTopY, wTopZ], 0.045, TRIM_CHROME);
  }
  // Boot cover behind the cockpit.
  addBox(b.paint, 0, beltY + 0.035, rz - 0.30, halfW * 1.7, 0.06, 0.60, WHITE);
  // Chrome roll hoop.
  const rbZ = rz + 0.22;
  const rbH = beltY + 0.36;
  const rbW = halfW * 0.62;
  addBeam(b.trim, [-rbW, beltY + 0.02, rbZ], [-rbW, rbH, rbZ + 0.03], 0.045, TRIM_CHROME);
  addBeam(b.trim, [rbW, beltY + 0.02, rbZ], [rbW, rbH, rbZ + 0.03], 0.045, TRIM_CHROME);
  addBeam(b.trim, [-rbW, rbH, rbZ + 0.03], [rbW, rbH, rbZ + 0.03], 0.045, TRIM_CHROME);
}

// ---------------------------------------------------------------------------
// Van / armored: tall box body lofted on top of the lower hull, with windshield
// as the sloped front face and painted cargo sides.
// ---------------------------------------------------------------------------
function addCargoBox(meta, st, b, shape) {
  const cargo = st.cargo;
  const halfW = shape.halfW;
  const yBase = shape.beltY - 0.06;
  const hwBot = halfW * cargo.hwBotFrac;
  const hwTop = halfW * cargo.hwTopFrac;
  const roofY = cargo.roofY;
  const rearZ = cargo.rearZ;
  const roofFrontZ = cargo.roofFrontZ;
  const baseZ = cargo.windshieldBaseZ;

  const stations = [
    { z: rearZ, hwBot, hwTop, yTop: roofY - 0.06, roof: true },
    { z: rearZ + 0.55, hwBot, hwTop, yTop: roofY, roof: true },
    { z: roofFrontZ, hwBot, hwTop, yTop: roofY, roof: true },
    { z: baseZ, hwBot: hwBot * 0.98, hwTop: hwTop * 0.98, yTop: shape.beltY + 0.03, roof: false },
  ];
  const sections = stations.map((s) => ({
    z: s.z,
    ring: [[s.hwBot, yBase], [s.hwTop, s.yTop], [-s.hwTop, s.yTop], [-s.hwBot, yBase]],
  }));
  const route = (edge, i) => {
    if (edge === 0 || edge === 2) return { builder: b.paint, color: WHITE };
    if (edge === 1) {
      return (stations[i].roof && stations[i + 1].roof)
        ? { builder: b.paint, color: WHITE }
        : { builder: b.glass, color: WHITE };
    }
    return null;
  };
  addLoft(sections, route, { builder: b.glass, color: WHITE }, { builder: b.paint, color: WHITE });

  // Cab side windows (van) / armoured vision slits.
  if (cargo.windowZ != null) {
    const wx = halfW * (cargo.hwBotFrac + cargo.hwTopFrac) * 0.5;
    const wy = shape.beltY + (roofY - shape.beltY) * 0.52;
    for (const side of [-1, 1]) {
      addBox(b.glass, side * wx, wy, cargo.windowZ, 0.03, cargo.windowH, cargo.windowLen, WHITE);
      addBox(b.trim, side * (wx + 0.004), wy + cargo.windowH * 0.5 + 0.035, cargo.windowZ, 0.04, 0.045, cargo.windowLen + 0.10, TRIM_DARK);
      addBox(b.trim, side * (wx + 0.004), wy - cargo.windowH * 0.5 - 0.03, cargo.windowZ, 0.04, 0.04, cargo.windowLen + 0.10, TRIM_DARK);
      // B-pillar.
      addBox(b.trim, side * (wx + 0.004), wy, cargo.windowZ + cargo.windowLen * 0.5 + 0.04, 0.04, cargo.windowH + 0.12, 0.05, TRIM_DARK);
    }
  }
  // A-pillars along the windscreen edges (all cargo bodies).
  for (const side of [-1, 1]) {
    addBeam(b.trim, [side * hwTop * 0.985, shape.beltY + 0.02, baseZ], [side * hwTop * 0.985, roofY, roofFrontZ], 0.055, TRIM_DARK);
  }

  if (cargo.armor) {
    const plate = rgbOf('#5a6266');
    const plateDark = rgbOf('#464d51');
    const lowY = shape.beltY + 0.20;
    for (const side of [-1, 1]) {
      // Side armour plates.
      addBox(b.trim, side * (hwBot + 0.02), 1.62, -0.75, 0.06, 0.60, 1.85, plate);
      addBox(b.trim, side * (hwBot + 0.02), 1.62, -2.20, 0.06, 0.60, 0.60, plateDark);
      addBox(b.trim, side * (hwBot + 0.03), lowY - 0.10, 0.85, 0.06, 0.30, 1.15, plateDark);
      // Armoured window slits.
      addBox(b.trim, side * (hwBot + 0.048), 1.90, 0.60, 0.02, 0.19, 0.60, TRIM_DARK);
      addBox(b.glass, side * (hwBot + 0.056), 1.90, 0.60, 0.02, 0.13, 0.50, WHITE);
      // Steps under the doors.
      addBox(b.trim, side * (hwBot - 0.10), 0.52, 0.75, 0.24, 0.07, 1.10, TRIM_DARK);
    }
    // Roof hatch.
    addBox(b.trim, 0, roofY + 0.045, -0.55, 0.86, 0.09, 0.86, plateDark);
    addBox(b.trim, 0, roofY + 0.05, -0.55, 0.50, 0.10, 0.50, plate);
    // Heavy ram bumper.
    const fw = shape.widthAt(shape.halfL);
    addBox(b.trim, 0, shape.clearance + 0.12, shape.halfL + 0.18, fw * 0.98, 0.32, 0.34, plateDark);
    addBox(b.trim, 0, shape.clearance + 0.40, shape.halfL + 0.09, fw * 0.86, 0.16, 0.20, plate, -0.45, 0, 0);
    // Rear door seams + handle.
    addBox(b.trim, 0, 1.55, rearZ - 0.014, 0.07, 1.40, 0.04, TRIM_DARK);
    addBox(b.trim, 0, 1.05, rearZ - 0.03, 0.42, 0.07, 0.05, TRIM_SILVER);
    // Small rear vision slit.
    if (cargo.rearWindow) {
      addBox(b.glass, 0, roofY - 0.22, rearZ - 0.02, 0.66, 0.16, 0.03, WHITE);
      addBox(b.trim, 0, roofY - 0.22, rearZ - 0.012, 0.76, 0.22, 0.03, TRIM_DARK);
    }
  } else {
    // Van trim: roof marker lights, rear door split, cargo door seam.
    for (const x of [-0.55, 0, 0.55]) {
      addBox(b.trim, x, roofY + 0.018, baseZ - 0.18, 0.12, 0.05, 0.10, TRIM_AMBER);
    }
    addBox(b.trim, 0, 1.55, rearZ - 0.014, 0.06, 1.10, 0.04, TRIM_DARK);
    addBox(b.trim, 0, 1.05, rearZ - 0.03, 0.34, 0.065, 0.05, TRIM_SILVER);
    if (hwBot - hwTop < 0.035) {
      for (const side of [-1, 1]) {
        addBox(b.trim, side * (hwTop + 0.006), (shape.beltY + roofY) * 0.5, rearZ + 0.95, 0.018, roofY - shape.beltY - 0.18, 0.03, TRIM_MID);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Pickup: open cargo bed with walls, floor, tailgate and bed rails.
// ---------------------------------------------------------------------------
function addPickupBed(meta, st, b, shape) {
  const bed = st.bed;
  const halfW = shape.halfW;
  const wallX = halfW * bed.widthFrac;
  const midZ = (bed.frontZ + bed.rearZ) * 0.5;
  const len = bed.frontZ - bed.rearZ;
  const floorY = bed.floorY;
  // Bed floor (dark liner).
  addBox(b.trim, 0, floorY, midZ, wallX * 2 - bed.wallT * 2, 0.04, len - 0.04, TRIM_UNDER);
  for (const side of [-1, 1]) {
    addBox(b.paint, side * (wallX - bed.wallT * 0.5), floorY + bed.wallH * 0.5, midZ, bed.wallT, bed.wallH, len, WHITE);
    addBox(b.trim, side * (wallX - bed.wallT * 0.5), floorY + bed.wallH + 0.018, midZ, bed.wallT + 0.025, 0.035, len, TRIM_SILVER);
  }
  // Front wall (behind the cab).
  addBox(b.paint, 0, floorY + bed.wallH * 0.5, bed.frontZ + 0.03, wallX * 1.9, bed.wallH, 0.10, WHITE);
  // Tailgate.
  addBox(b.paint, 0, floorY + bed.wallH * 0.5, bed.rearZ - 0.02, wallX * 1.9, bed.wallH, 0.10, WHITE);
  addBox(b.trim, 0, floorY + bed.wallH * 0.42, bed.rearZ - 0.08, 0.30, 0.05, 0.04, TRIM_SILVER);
  // Side steps under the doors.
  for (const side of [-1, 1]) {
    addBox(b.trim, side * (shape.widthAt(0) * 0.5 * shape.bottomFrac + 0.10), 0.48, 0.35, 0.18, 0.06, 1.10, TRIM_DARK);
  }
}

// ===========================================================================
// Geometry assembly per model. Returns cached BufferGeometries + extra anchors.
// ===========================================================================
function buildCarShell(meta, st, b, colourFn) {
  const shape = makeHullShape(meta, st);
  buildHull(shape, b.paint, b.trim, colourFn);
  if (st.cabin) buildCabin(shape, st, b.paint, b.trim, b.glass);
  addBumpers(shape, st, b.trim);
  addLamps(shape, st, b);
  if (st.plates !== false) addPlates(shape, st, b.trim);
  if (st.mirrors !== false) addMirrors(shape, st, b.paint, b.trim);
  addSideDetails(shape, st, b.trim);
  addExhaust(shape, st, b.trim);
  if (st.spoiler === 'duck') addDucktail(shape, b.paint);
  else if (st.spoiler === 'wing') addWing(shape, b.trim);
  if (st.hoodScoop) addHoodScoop(shape, st, b.paint, b.trim);
  if (st.sideIntakes) addSideIntakes(shape, b.trim);
  return shape;
}

const CAR_BUILDERS = {
  cruiser(meta, st, b) {
    buildCarShell(meta, st, b, null);
  },
  taxi(meta, st, b) {
    const shape = buildCarShell(meta, st, b, null);
    addTaxiKit(shape, st, b.trim, b.out);
    // A little extra mid-century cab chrome.
    addBox(b.trim, 0, shape.beltY - 0.02, shape.cowlZ + 0.10, shape.widthAt(0) * 0.9, 0.03, 0.05, TRIM_CHROME);
  },
  police(meta, st, b) {
    const shape = buildCarShell(meta, st, b, policeColourFn(st));
    addPoliceKit(shape, st, b.trim, b.out);
  },
  stallion(meta, st, b) {
    buildCarShell(meta, st, b, null);
  },
  comet(meta, st, b) {
    const shape = buildCarShell(meta, st, b, null);
    // Rear diffuser + front splitter.
    addBox(b.trim, 0, shape.clearance + 0.02, -shape.halfL + 0.04, shape.widthAt(-shape.halfL) * 0.7, 0.10, 0.16, TRIM_DARK);
    addBox(b.trim, 0, shape.clearance + 0.008, shape.halfL + 0.055, shape.widthAt(shape.halfL) * 0.94, 0.045, 0.14, TRIM_DARK);
  },
  vice(meta, st, b) {
    const shape = buildCarShell(meta, st, b, null);
    addViceCockpit(meta, st, b, shape);
  },
  van(meta, st, b) {
    const shape = buildCarShell(meta, st, b, null);
    addCargoBox(meta, st, b, shape);
    // Big van mirrors / front intake.
    addBox(b.trim, 0, shape.clearance + 0.02, shape.halfL + 0.03, shape.widthAt(shape.halfL) * 0.7, 0.12, 0.08, TRIM_UNDER);
  },
  armored(meta, st, b) {
    const shape = buildCarShell(meta, st, b, null);
    addCargoBox(meta, st, b, shape);
  },
  pickup(meta, st, b) {
    const shape = buildCarShell(meta, st, b, null);
    addPickupBed(meta, st, b, shape);
  },
};

const CAR_GEO_CACHE = new Map();

function getCarGeometry(model) {
  let entry = CAR_GEO_CACHE.get(model);
  if (entry) return entry;
  const meta = CAR_MODELS[model];
  const st = STYLES[model];
  const b = {
    paint: new GeoBuilder(),
    trim: new GeoBuilder(),
    glass: new GeoBuilder(),
    head: new GeoBuilder(),
    brake: new GeoBuilder(),
    out: { headlights: [], brakes: [], policeBar: null, taxiSign: null },
  };
  (CAR_BUILDERS[model] || CAR_BUILDERS.cruiser)(meta, st, b);
  entry = {
    body: b.paint.build(),
    trim: b.trim.build(),
    glass: b.glass.isEmpty ? null : b.glass.build(),
    headlight: b.head.isEmpty ? null : b.head.build(),
    brake: b.brake.isEmpty ? null : b.brake.build(),
    headlightAnchors: b.out.headlights,
    policeBar: b.out.policeBar,
    policeLensGeo: null,
    taxiSign: b.out.taxiSign,
    underglowColor: st.underglow || null,
    wheelWidth: st.wheelWidth,
    trackFrac: st.trackFrac,
    triangles: b.paint.triangles + b.trim.triangles + b.glass.triangles + b.head.triangles + b.brake.triangles,
  };
  if (entry.policeBar) {
    const pb = entry.policeBar;
    entry.policeLensGeo = new THREE.BoxGeometry(pb.w, pb.h, pb.d);
    entry.policeLensGeo.computeBoundingSphere();
  }
  CAR_GEO_CACHE.set(model, entry);
  return entry;
}

// ===========================================================================
// Public: build a car.
// ===========================================================================
let carColourCursor = 0;

/**
 * Build a fully assembled car group.
 * @param {string} modelName key of CAR_MODELS (unknown names fall back to 'cruiser')
 * @param {object} [options] { color, wheelRadius, underglow, underglowColor, castShadow }
 * @returns {THREE.Group}
 */
export function buildCarMesh(modelName, options = {}) {
  const opts = options || {};
  const model = (typeof modelName === 'string' && Object.prototype.hasOwnProperty.call(CAR_MODELS, modelName))
    ? modelName
    : 'cruiser';
  const meta = CAR_MODELS[model];
  const st = STYLES[model];
  const entry = getCarGeometry(model);
  const castShadows = opts.castShadow !== false;

  const group = new THREE.Group();
  group.name = 'car_' + model;

  // ---- paint ------------------------------------------------------------
  const palette = meta.colors && meta.colors.length ? meta.colors : ['#d8d2c6'];
  let paintHex = opts.color;
  if (paintHex == null) paintHex = palette[carColourCursor++ % palette.length];
  let paintColor;
  try {
    paintColor = new THREE.Color(paintHex);
  } catch (err) {
    paintHex = palette[0];
    paintColor = new THREE.Color(paintHex);
  }
  const bodyMaterial = new THREE.MeshStandardMaterial({
    color: paintColor,
    vertexColors: true,
    metalness: 0.16,
    roughness: 0.34,
    flatShading: true,
  });

  const addMesh = (geo, mat, name, cast, receive) => {
    if (!geo) return null;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.castShadow = !!cast && castShadows;
    mesh.receiveShadow = !!receive && castShadows;
    group.add(mesh);
    return mesh;
  };

  addMesh(entry.body, bodyMaterial, 'body', true, true);
  addMesh(entry.trim, SHARED.trim, 'trim', true, true);
  addMesh(entry.glass, SHARED.glass, 'glass', false, false);

  // ---- lights -----------------------------------------------------------
  const headlightMaterial = new THREE.MeshStandardMaterial({
    color: 0xfff4d2, emissive: 0xffe9b0, emissiveIntensity: 1.2,
    roughness: 0.25, metalness: 0.1, flatShading: true,
  });
  const brakeMaterial = new THREE.MeshStandardMaterial({
    color: 0x52090f, emissive: 0xff1a22, emissiveIntensity: 0.8,
    roughness: 0.32, metalness: 0.12, flatShading: true,
  });
  const headlightMesh = addMesh(entry.headlight, headlightMaterial, 'headlights', false, false);
  const brakeMesh = addMesh(entry.brake, brakeMaterial, 'brakeLights', false, false);
  const headlightAnchors = [];
  for (let i = 0; i < entry.headlightAnchors.length; i++) {
    const p = entry.headlightAnchors[i];
    const anchor = new THREE.Object3D();
    anchor.name = 'headlightAnchor' + i;
    anchor.position.set(p[0], p[1], p[2]);
    group.add(anchor);
    headlightAnchors.push(anchor);
  }

  // ---- wheels -----------------------------------------------------------
  const wheelRadius = opts.wheelRadius != null ? opts.wheelRadius : meta.wheelRadius;
  const wheelWidth = entry.wheelWidth;
  const wheelGeo = getWheelGeometry(wheelRadius, wheelWidth);
  const track = meta.width * entry.trackFrac;
  const halfWheelBase = meta.wheelBase * 0.5;
  const wheels = [];
  const wheelPivots = [];
  const steerPivots = [];
  const rearPivots = [];
  const corners = [
    { front: true, side: -1 },
    { front: true, side: 1 },
    { front: false, side: -1 },
    { front: false, side: 1 },
  ];
  for (const corner of corners) {
    const pivot = new THREE.Group();
    pivot.name = (corner.front ? 'front' : 'rear') + (corner.side < 0 ? 'Left' : 'Right') + 'WheelPivot';
    pivot.position.set(corner.side * track * 0.5, wheelRadius, corner.front ? halfWheelBase : -halfWheelBase);
    const spin = new THREE.Group();
    spin.name = 'wheelSpin';
    const wheelMesh = new THREE.Mesh(corner.side < 0 ? wheelGeo.left : wheelGeo.right, SHARED.wheel);
    wheelMesh.name = 'wheel';
    wheelMesh.castShadow = castShadows;
    spin.add(wheelMesh);
    pivot.add(spin);
    group.add(pivot);
    pivot.userData.spin = spin;
    spin.userData.steer = pivot;
    spin.userData.wheelPivot = pivot;
    wheels.push(spin);
    wheelPivots.push(pivot);
    if (corner.front) steerPivots.push(pivot);
    else rearPivots.push(pivot);
  }

  // ---- police light bar -------------------------------------------------
  let policeLights = null;
  if (entry.policeBar && model === 'police') {
    const bar = entry.policeBar;
    const redMat = new THREE.MeshStandardMaterial({
      color: 0x2a0004, emissive: 0xff0a1e, emissiveIntensity: 1,
      roughness: 0.22, metalness: 0.05, flatShading: true,
    });
    const blueMat = new THREE.MeshStandardMaterial({
      color: 0x00062a, emissive: 0x1a4bff, emissiveIntensity: 1,
      roughness: 0.22, metalness: 0.05, flatShading: true,
    });
    const redMesh = new THREE.Mesh(entry.policeLensGeo, redMat);
    const blueMesh = new THREE.Mesh(entry.policeLensGeo, blueMat);
    redMesh.name = 'policeLightRed';
    blueMesh.name = 'policeLightBlue';
    redMesh.position.set(-bar.gap, bar.y, bar.z);
    blueMesh.position.set(bar.gap, bar.y, bar.z);
    group.add(redMesh, blueMesh);
    redMat.userData.barMesh = redMesh;
    blueMat.userData.barMesh = blueMesh;
    policeLights = { red: redMat, blue: blueMat, redMesh, blueMesh, materials: [redMat, blueMat] };
  }

  // ---- taxi sign --------------------------------------------------------
  let taxiSign = null;
  if (entry.taxiSign) {
    taxiSign = new THREE.Mesh(getTaxiSignGeometry(), getTaxiSignMaterial());
    taxiSign.name = 'taxiSign';
    taxiSign.position.set(0, entry.taxiSign.y, entry.taxiSign.z);
    taxiSign.castShadow = false;
    group.add(taxiSign);
  }

  // ---- optional neon underglow -----------------------------------------
  let underglow = null;
  const underglowColor = opts.underglowColor || entry.underglowColor;
  const wantsGlow = opts.underglow != null ? !!opts.underglow : !!entry.underglowColor;
  if (wantsGlow && underglowColor) {
    underglow = new THREE.Mesh(getGlowPlaneGeometry(), getGlowMaterial(underglowColor));
    underglow.name = 'underglow';
    underglow.position.set(0, 0.028, 0);
    underglow.scale.set(meta.width * 1.45, 1, meta.length * 0.95);
    underglow.renderOrder = 2;
    underglow.castShadow = false;
    underglow.receiveShadow = false;
    group.add(underglow);
  }

  // ---- contract ---------------------------------------------------------
  group.userData = {
    type: 'vehicle',
    model,
    meta,
    color: typeof paintHex === 'string' && paintHex[0] === '#' ? paintHex : '#' + paintColor.getHexString(),
    size: { width: meta.width, length: meta.length, height: meta.height },
    wheelRadius,
    wheels,
    spinPivots: wheels,
    wheelPivots,
    steerPivots,
    frontWheels: steerPivots,
    rearWheels: rearPivots,
    headlights: headlightMesh ? [headlightMesh] : [],
    headlightAnchors,
    brakeLights: brakeMesh ? [brakeMesh] : [],
    taillights: brakeMesh ? [brakeMesh] : [],
    headlightMaterial,
    brakeMaterial,
    bodyMaterial,
    policeLights,
    taxiSign,
    underglow,
    interior: null,
    triangles: entry.triangles + wheelGeo.triangles,
  };

  return group;
}

// ===========================================================================
// PEDESTRIANS — low-poly humans with a simple limb rig.
//
// Hierarchy: root -> torsoPivot (hips) -> headPivot (neck), arm pivots
// (shoulders); root -> leg pivots (hips). Gameplay animates .rotation.x on the
// arms/legs and may twist/lean the torso or turn the head.
// Limits: 6 meshes (torso, head, 2 arms, 2 legs), one shared vertex-coloured
// material, geometry cached per option combination.
// ===========================================================================
const SKIN_TONES = ['#f2c6a0', '#e0a878', '#c99368', '#a06a48', '#7a4a30', '#573422', '#d9a97e'];
const SHIRT_COLORS = ['#e8d5b5', '#d05c6a', '#4a9ba0', '#e0b84f', '#8b5ca8', '#d8e0ea', '#ff8a5c', '#5c7fb8', '#f2c9d8', '#a8d8a0', '#2f3340', '#7a9a6a'];
const PANTS_COLORS = ['#2d3550', '#4a463f', '#1e1e26', '#6b5a44', '#3d4d5c', '#d8c8a8', '#552e3a', '#4a6a8a', '#c9bda6'];
const HAIR_COLORS = ['#17120f', '#3a2418', '#6b4a2f', '#c9b28a', '#8f8f9a', '#211a2c', '#6a2c22'];
const SHOE_COLORS = ['#f0ece2', '#2a2a30', '#6b4433', '#d8d8dc', '#3a2a22'];
const HAT_COLORS = ['#f0e6cc', '#2f3340', '#8a4a3a', '#c9bda6', '#3d5a6a'];
const COP_COLORS = {
  shirt: '#22314f', pants: '#141b2e', shoes: '#0b0b10',
  hat: '#1a2540', vest: '#1d2738', hair: '#20242c',
};

const PED = {
  hipY: 0.94,
  shoulderY: 1.42,
  headPivotY: 1.50,
  armX: 0.265,
  hipX: 0.105,
  height: 1.78,
  heightHat: 1.84,
};

let pedSerial = 0;
const PED_GEO_CACHE = new Map();

function goldenPick(arr, seed, offset) {
  const f = (seed * 0.6180339887 + offset * 0.3819660113) % 1;
  return arr[Math.min(arr.length - 1, Math.floor(f * arr.length))];
}

// Stable hash so option-derived defaults do not depend on spawn order; this
// keeps the pedestrian geometry cache hot for repeated looks (cop patrols etc).
function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function normalizePedOptions(options) {
  const o = options || {};
  const cop = !!o.cop;
  const female = !!o.female;
  const seed = ++pedSerial;
  if (cop) {
    const shirt = o.shirt || COP_COLORS.shirt;
    return {
      cop, female,
      shirt,
      pants: o.pants || COP_COLORS.pants,
      skin: o.skin || goldenPick(SKIN_TONES, seed, 3),
      hair: o.hair || COP_COLORS.hair,
      shoes: o.shoes || COP_COLORS.shoes,
      hat: true,
      hatColor: o.hatColor || COP_COLORS.hat,
      vest: !!o.vest,
      vestColor: o.vestColor || COP_COLORS.vest,
      scale: o.scale != null ? Math.max(0.5, Math.min(1.8, +o.scale)) : 1,
    };
  }
  const shirt = o.shirt || goldenPick(SHIRT_COLORS, seed, 1);
  const pants = o.pants || goldenPick(PANTS_COLORS, seed, 2);
  return {
    cop,
    female,
    shirt,
    pants,
    skin: o.skin || goldenPick(SKIN_TONES, seed, 3),
    hair: o.hair || goldenPick(HAIR_COLORS, seed, 4),
    shoes: o.shoes || goldenPick(SHOE_COLORS, seed, 5),
    hat: o.hat != null ? !!o.hat : false,
    hatColor: o.hatColor || HAT_COLORS[hashString(shirt + pants) % HAT_COLORS.length],
    vest: !!o.vest,
    vestColor: o.vestColor || ['#38413a', '#2f3a34', '#3b3a44', '#4a4034'][hashString(shirt) % 4],
    scale: o.scale != null ? Math.max(0.5, Math.min(1.8, +o.scale)) : (0.97 + ((seed * 0.6180339887) % 1) * 0.07),
  };
}

function buildPedGeometries(o) {
  const female = o.female;
  const cop = o.cop;
  const skin = rgbOf(o.skin);
  const shirt = rgbOf(o.shirt);
  const pants = rgbOf(o.pants);
  const hair = rgbOf(o.hair);
  const shoes = rgbOf(o.shoes);
  const hatCol = rgbOf(o.hatColor);
  const sockCol = rgbOf('#24242a');
  const soleCol = cop ? TRIM_DARK : rgbOf('#1b1b20');

  const chestW = female ? 0.36 : 0.42;
  const shoulderW = female ? 0.40 : 0.46;
  const hipW = female ? 0.35 : 0.33;
  const torsoD = female ? 0.20 : 0.22;
  const armX = shoulderW * 0.5 + (female ? 0.045 : 0.055);
  const hipX = female ? 0.10 : 0.105;

  // ---- torso (built in absolute body space, then re-based onto the hip pivot)
  const t = new GeoBuilder();
  addBox(t, 0, 0.965, 0, hipW, 0.20, torsoD + 0.02, pants);
  addBox(t, 0, 1.115, 0, female ? 0.285 : 0.325, 0.21, torsoD, shirt);
  addBox(t, 0, 1.285, 0, chestW, 0.20, torsoD + 0.015, shirt);
  addBox(t, 0, 1.385, 0, shoulderW, 0.09, torsoD + 0.01, shirt);
  addBox(t, 0, 1.455, 0, 0.115, 0.13, 0.115, skin); // neck
  addBox(t, 0, 1.44, 0, 0.17, 0.035, 0.21, shirt); // collar
  if (o.vest) {
    const vestCol = rgbOf(o.vestColor);
    addBox(t, 0, 1.275, 0, chestW + 0.055, 0.28, torsoD + 0.06, vestCol);
    addBox(t, 0, 1.13, 0, (female ? 0.30 : 0.345), 0.13, torsoD + 0.045, vestCol);
    addBox(t, -0.10, 1.24, torsoD * 0.5 + 0.045, 0.10, 0.13, 0.05, rgbOf('#232925'));
    addBox(t, 0.10, 1.24, torsoD * 0.5 + 0.045, 0.10, 0.13, 0.05, rgbOf('#232925'));
    addBox(t, 0, 1.36, torsoD * 0.5 + 0.04, 0.14, 0.05, 0.045, rgbOf('#232925'));
  }
  if (cop) {
    addBox(t, 0, 1.035, 0, hipW + 0.03, 0.075, torsoD + 0.06, rgbOf('#0c0f16')); // duty belt
    addBox(t, 0, 1.035, torsoD * 0.5 + 0.035, 0.07, 0.05, 0.02, TRIM_SILVER); // buckle
    addBox(t, -0.13, 1.35, torsoD * 0.5 + 0.012, 0.055, 0.07, 0.022, rgbOf('#e8c04a')); // badge
    addBox(t, 0.15, 1.30, torsoD * 0.5 + 0.02, 0.05, 0.10, 0.045, TRIM_DARK); // radio
    addBox(t, 0.15, 1.375, torsoD * 0.5 + 0.02, 0.022, 0.05, 0.03, TRIM_SILVER);
    addBox(t, -0.185, 1.40, 0, 0.07, 0.045, 0.2, rgbOf('#e8c04a')); // shoulder patch
  }
  const torso = t.build();
  torso.translate(0, -PED.hipY, 0);

  // ---- head (absolute space around y=1.50 pivot, re-based onto the neck pivot)
  const h = new GeoBuilder();
  const hy = 1.635;
  addBox(h, 0, hy, 0, 0.20, 0.235, 0.225, skin);
  addBox(h, 0, hy - 0.13, 0.012, 0.17, 0.07, 0.20, skin); // jaw
  addBox(h, 0, hy - 0.005, 0.118, 0.045, 0.05, 0.038, skin); // nose
  addBox(h, -0.105, hy, 0, 0.02, 0.06, 0.05, skin); // ears
  addBox(h, 0.105, hy, 0, 0.02, 0.06, 0.05, skin);
  const eyeCol = rgbOf('#1a1620');
  addBox(h, -0.048, hy + 0.035, 0.108, 0.036, 0.02, 0.016, eyeCol);
  addBox(h, 0.048, hy + 0.035, 0.108, 0.036, 0.02, 0.016, eyeCol);
  addBox(h, -0.048, hy + 0.062, 0.107, 0.05, 0.013, 0.015, hair); // brows
  addBox(h, 0.048, hy + 0.062, 0.107, 0.05, 0.013, 0.015, hair);
  // hair
  addBox(h, 0, hy + 0.108, -0.008, 0.212, 0.075, 0.24, hair);
  addBox(h, 0, hy + 0.005, -0.108, 0.21, 0.23, 0.05, hair);
  addBox(h, -0.102, hy + 0.03, -0.02, 0.02, 0.17, 0.19, hair);
  addBox(h, 0.102, hy + 0.03, -0.02, 0.02, 0.17, 0.19, hair);
  if (female) {
    addBox(h, 0, hy - 0.14, -0.128, 0.20, 0.34, 0.07, hair);
    addBox(h, -0.095, hy - 0.10, -0.02, 0.025, 0.26, 0.17, hair);
    addBox(h, 0.095, hy - 0.10, -0.02, 0.025, 0.26, 0.17, hair);
  }
  if (o.hat) {
    addBox(h, 0, hy + 0.157, -0.005, 0.228, 0.10, 0.238, hatCol);
    addBox(h, 0, hy + 0.105, 0.028, 0.272, 0.026, 0.30, cop ? TRIM_DARK : hatCol);
    if (cop) addBox(h, 0, hy + 0.145, 0.118, 0.05, 0.03, 0.02, rgbOf('#e8c04a'));
  }
  const head = h.build();
  head.translate(0, -PED.headPivotY, 0);

  // ---- arm (local space: origin at shoulder, hangs down, faces +Z)
  const a = new GeoBuilder();
  const armW = female ? 0.10 : 0.115;
  const armD = female ? 0.11 : 0.13;
  addBox(a, 0, 0.0, 0, armW + 0.045, 0.11, armD + 0.04, shirt); // shoulder cap
  addBox(a, 0, -0.105, 0, armW + 0.02, 0.15, armD + 0.02, shirt); // sleeve
  if (cop) {
    addBox(a, 0, -0.235, 0, armW, 0.21, armD, shirt); // long sleeve
  } else {
    addBox(a, 0, -0.205, 0, armW * 0.88, 0.16, armD * 0.88, skin);
  }
  addBox(a, 0, -0.44, 0.006, armW * 0.8, 0.28, armD * 0.8, skin); // forearm
  addBox(a, 0, -0.605, 0.012, armW * 0.82, 0.10, armD * 0.92, skin); // hand
  const arm = a.build();

  // ---- leg (local space: origin at hip, hangs down)
  const l = new GeoBuilder();
  const legW = female ? 0.145 : 0.16;
  const legD = female ? 0.15 : 0.17;
  addBox(l, 0, -0.205, 0, legW, 0.42, legD, pants); // thigh
  addBox(l, 0, -0.42, 0.006, legW * 0.92, 0.06, legD * 0.92, pants); // knee
  addBox(l, 0, -0.61, 0.004, legW * 0.84, 0.34, legD * 0.84, pants); // shin
  addBox(l, 0, -0.80, 0.005, legW * 0.8, 0.06, legD * 0.8, sockCol); // cuff
  addBox(l, 0, -0.867, 0.045, legW * 0.94, 0.105, 0.28, shoes); // shoe
  addBox(l, 0, -0.917, 0.045, legW * 0.96, 0.04, 0.29, soleCol); // sole
  const leg = l.build();

  return { torso, head, arm, leg, armX, hipX };
}

/**
 * Build a pedestrian mesh with a simple animation rig.
 * @param {object} [options] { shirt, pants, skin, hair, shoes, cop, female, hat,
 *                             vest, vestColor, hatColor, scale, castShadow }
 * @returns {THREE.Group}
 */
export function buildPedMesh(options = {}) {
  const o = normalizePedOptions(options);
  const cacheKey = [
    o.cop ? 'c' : '-', o.female ? 'f' : '-', o.vest ? 'v' : '-', o.hat ? 'h' : '-',
    o.shirt, o.pants, o.skin, o.hair, o.shoes, o.hatColor, o.vestColor,
  ].join('|');
  let geos = PED_GEO_CACHE.get(cacheKey);
  if (!geos) {
    geos = buildPedGeometries(o);
    PED_GEO_CACHE.set(cacheKey, geos);
    if (PED_GEO_CACHE.size > 64) {
      const oldest = PED_GEO_CACHE.keys().next().value;
      PED_GEO_CACHE.delete(oldest);
    }
  }

  const scale = o.scale;
  const castShadows = options.castShadow !== false;
  const group = new THREE.Group();
  group.name = o.cop ? 'cop' : 'ped';
  group.scale.setScalar(scale);

  const makePart = (geo, parent) => {
    const mesh = new THREE.Mesh(geo, SHARED.ped);
    mesh.castShadow = castShadows;
    mesh.receiveShadow = castShadows;
    parent.add(mesh);
    return mesh;
  };

  // Torso pivot sits at hip height so torso lean/twist looks natural.
  const torso = new THREE.Group();
  torso.name = 'torso';
  torso.position.set(0, PED.hipY, 0);
  group.add(torso);
  makePart(geos.torso, torso);

  // Head pivot at the neck.
  const head = new THREE.Group();
  head.name = 'head';
  head.position.set(0, PED.headPivotY - PED.hipY, 0);
  torso.add(head);
  makePart(geos.head, head);

  // Arms: pivot at the shoulder.
  const leftArm = new THREE.Group();
  leftArm.name = 'leftArm';
  leftArm.position.set(-geos.armX, PED.shoulderY - PED.hipY, 0);
  torso.add(leftArm);
  makePart(geos.arm, leftArm);

  const rightArm = new THREE.Group();
  rightArm.name = 'rightArm';
  rightArm.position.set(geos.armX, PED.shoulderY - PED.hipY, 0);
  torso.add(rightArm);
  makePart(geos.arm, rightArm);

  // Legs: pivot at the hip.
  const leftLeg = new THREE.Group();
  leftLeg.name = 'leftLeg';
  leftLeg.position.set(-geos.hipX, PED.hipY, 0);
  group.add(leftLeg);
  makePart(geos.leg, leftLeg);

  const rightLeg = new THREE.Group();
  rightLeg.name = 'rightLeg';
  rightLeg.position.set(geos.hipX, PED.hipY, 0);
  group.add(rightLeg);
  makePart(geos.leg, rightLeg);

  const height = (o.hat ? PED.heightHat : PED.height) * scale;
  group.userData = {
    type: 'ped',
    height,
    limbs: { leftArm, rightArm, leftLeg, rightLeg, torso, head },
    bodyMaterial: SHARED.ped,
    materials: [SHARED.ped],
    colors: {
      shirt: o.shirt, pants: o.pants, skin: o.skin,
      hair: o.hair, shoes: o.shoes, hat: o.hatColor,
    },
    cop: o.cop, female: o.female, vest: o.vest, hat: o.hat,
    rig: {
      hipY: PED.hipY * scale,
      shoulderY: PED.shoulderY * scale,
      armLength: 0.66 * scale,
      legLength: PED.hipY * scale,
    },
  };
  return group;
}

// ===========================================================================
// Optional cache cleanup. Only call when no cars/peds built from this module
// are still in the scene (shared geometries would otherwise disappear).
// ===========================================================================
export function disposeCarModelCache() {
  for (const e of CAR_GEO_CACHE.values()) {
    if (e.body) e.body.dispose();
    if (e.trim) e.trim.dispose();
    if (e.glass) e.glass.dispose();
    if (e.headlight) e.headlight.dispose();
    if (e.brake) e.brake.dispose();
    if (e.policeLensGeo) e.policeLensGeo.dispose();
  }
  CAR_GEO_CACHE.clear();
  for (const w of WHEEL_GEO_CACHE.values()) {
    if (w.left) w.left.dispose();
    if (w.right) w.right.dispose();
  }
  WHEEL_GEO_CACHE.clear();
  for (const g of PED_GEO_CACHE.values()) {
    if (g.torso) g.torso.dispose();
    if (g.head) g.head.dispose();
    if (g.arm) g.arm.dispose();
    if (g.leg) g.leg.dispose();
  }
  PED_GEO_CACHE.clear();
  if (_taxiSignGeometry) { _taxiSignGeometry.dispose(); _taxiSignGeometry = null; }
  if (_taxiSignMaterial) { _taxiSignMaterial.dispose(); _taxiSignMaterial = null; }
  if (_glowTexture) { _glowTexture.dispose(); _glowTexture = null; }
  if (_glowPlaneGeometry) { _glowPlaneGeometry.dispose(); _glowPlaneGeometry = null; }
  for (const m of GLOW_MAT_CACHE.values()) m.dispose();
  GLOW_MAT_CACHE.clear();
}


