// SUNSET CITY — static layout data.
//
// Pure data / pure functions (no THREE dependency) so it can be validated in
// isolation. Coordinate convention used everywhere in the city module:
//
//   +X = east, +Z = south, +Y = up, ground at y = 0, units are metres.
//   heading (radians) is a Y rotation where forward = (sin h, 0, cos h):
//     0      -> faces +Z (south)
//     PI/2   -> faces +X (east)
//     PI     -> faces -Z (north)
//    -PI/2   -> faces -X (west)
//
// Road grid runs on x,z in {-360,-240,-120,0,120,240,360}; roads are 16 m wide
// with a 3.2 m sidewalk each side, so building lots start 12 m off a road
// centreline. Land is a 940 x 940 m island ([-470,470] on both axes) with sand
// beaches along the east (x > 380) and south (z > 380) shores.
import { TAU } from '../core/utils.js';

// --- core metrics ----------------------------------------------------------
export const WORLD_SEED = 20260607;
export const GRID_LINES = [-360, -240, -120, 0, 120, 240, 360];
export const ROAD_WIDTH = 16;
export const ROAD_HALF = 8;
export const SIDEWALK_W = 3.2;
export const CURB_EDGE = ROAD_HALF + SIDEWALK_W; // 11.2 m from road centreline
export const BUILD_INSET = 12;                   // ordinary buildings start here
export const BLOCK_SPAN = 120;
export const LAND_EDGE = 470;
export const BEACH_EDGE = 380;
export const SEA_LEVEL = 0;
export const PARK = { x0: -240, x1: 240, z0: -470, z1: -360 };

export const PIER = Object.freeze({
  x0: 394, x1: 600, z: 120, halfW: 10, y: 0.18,
});
export const PIER_RECT = Object.freeze({
  x: (PIER.x0 + PIER.x1) / 2, z: PIER.z, w: PIER.x1 - PIER.x0, d: PIER.halfW * 2,
});

export const BOUNDS = Object.freeze({ minX: -LAND_EDGE, maxX: LAND_EDGE, minZ: -LAND_EDGE, maxZ: LAND_EDGE });

// --- landmarks -------------------------------------------------------------
// heading = direction the player faces when standing on the landmark point and
// looking at that landmark's signature structure.
export const LANDMARKS = [
  { name: 'safehouse', x: -392, z: -300, heading: -Math.PI / 2, label: 'SAFEHOUSE', radius: 16 },
  { name: 'club', x: -300, z: 60, heading: Math.PI, label: 'NEON PALMS', radius: 20 },
  { name: 'garage', x: -60, z: 300, heading: Math.PI, label: 'GARAGE', radius: 16 },
  { name: 'hospital', x: 300, z: 60, heading: Math.PI, label: 'HOSPITAL', radius: 18 },
  { name: 'police', x: 60, z: -300, heading: Math.PI, label: 'POLICE', radius: 16 },
  { name: 'downtown', x: -10, z: -130, heading: -Math.PI * 0.75, label: 'DOWNTOWN PLAZA', radius: 16 },
  // (420,120) would sit on the pier deck, so the beach marker is nudged 16 m
  // south onto the open sand beside the lifeguard tower.
  { name: 'beach', x: 420, z: 136, heading: Math.PI / 4, label: 'SUNSET BEACH', radius: 18 },
  { name: 'pier', x: 540, z: 120, heading: Math.PI / 2, label: 'SUNSET PIER', radius: 16 },
  { name: 'docks', x: 240, z: 300, heading: -Math.PI / 2, label: 'THE DOCKS', radius: 16 },
  { name: 'stadium', x: 0, z: 360, heading: Math.PI * 0.75, label: 'SUNSET ARENA', radius: 16 },
  { name: 'gunshop', x: -180, z: -60, heading: Math.PI, label: 'GUN SHOP', radius: 15 },
  { name: 'repo_lot', x: -180, z: 180, heading: Math.PI, label: 'REPO LOT', radius: 16 },
  { name: 'alley', x: -300, z: 180, heading: Math.PI, label: 'THE ALLEY', radius: 14 },
  { name: 'parking', x: 180, z: -60, heading: Math.PI, label: 'PARKING', radius: 16 },
];

export const LANDMARK_BY_NAME = {};
for (const l of LANDMARKS) LANDMARK_BY_NAME[l.name] = l;

// --- player / vehicles -----------------------------------------------------
// On the west sidewalk of the x = -360 road, facing east into the street.
export const PLAYER_SPAWN = Object.freeze({ x: -369.6, z: -300, heading: Math.PI / 2 });

// Parallel parked on the west kerb of the x = -360 road, just south of spawn.
export const VEHICLE_SPAWN = [
  { x: -366.4, z: -293.5, heading: 0, model: 'vice' },
  { x: -366.4, z: -287.0, heading: 0, model: 'stallion' },
  { x: -366.4, z: -280.5, heading: 0, model: 'pickup' },
];

// --- mixtape collectibles (exactly 10) -------------------------------------
export const COLLECTIBLE_SPOTS = [
  { x: -398, z: -292, label: 'Safehouse Driveway' },
  { x: -292, z: 52, label: 'Neon Palms Backstage' },
  { x: 0, z: -408, label: 'Palm Park Fountain' },
  { x: 556, z: 120, label: 'Pier Arcade' },
  { x: 424, z: 140, label: 'Lifeguard Shack' },
  { x: 172, z: 306, label: 'Docks Container Alley' },
  { x: 10, z: 346, label: 'Arena Sidewalk' },
  { x: -300, z: 182, label: 'Alley Dumpster' },
  { x: -60, z: -170, label: 'Downtown Plaza' },
  { x: 186, z: -38, label: 'Downtown Parking Lot' },
];

// --- zones -----------------------------------------------------------------
export function zoneAt(x, z) {
  if (x >= PIER.x0 && x <= PIER.x1 && Math.abs(z - PIER.z) <= PIER.halfW) return 'THE PIER';
  if (z > BEACH_EDGE) return 'SOUTH BEACH';
  if (x > BEACH_EDGE) return 'SUNSET BAY';
  if (x >= PARK.x0 && x <= PARK.x1 && z >= PARK.z0 && z <= PARK.z1) return 'PALM PARK';
  if (x >= -240 && x <= 240) {
    if (z >= -360 && z < 0) return 'DOWNTOWN';
    if (z >= PARK.z0 && z < PARK.z1) return 'PALM PARK';
    if (z >= 200 && z <= 380) return 'DOCKS';
  }
  if (x >= -470 && x <= -240) {
    if (z > -200 && z <= 200) return 'NEON STRIP';
    if (z >= PARK.z0 && z <= -200) return 'WESTSIDE';
  }
  return 'SUNSET BAY';
}

export function isParkland(x, z) {
  return x >= PARK.x0 && x <= PARK.x1 && z >= PARK.z0 && z <= PARK.z1;
}

export function isBeach(x, z) {
  return x > BEACH_EDGE || z > BEACH_EDGE;
}

// Water: everything outside the island footprint. The pier deck overrides.
export function isWaterAt(x, z) {
  if (x >= PIER.x0 && x <= PIER.x1 && Math.abs(z - PIER.z) <= PIER.halfW) return false;
  return x < -LAND_EDGE || x > LAND_EDGE || z < -LAND_EDGE || z > LAND_EDGE;
}

export function isOnPierAt(x, z) {
  return x >= PIER.x0 && x <= PIER.x1 && Math.abs(z - PIER.z) <= PIER.halfW;
}

export function heightAtPoint(x, z) {
  return isOnPierAt(x, z) ? PIER.y : 0;
}

// --- blocks ----------------------------------------------------------------
// 36 city blocks between the road lines. `custom` blocks are fully occupied by
// a landmark's signature structures and are not filled with ordinary buildings.
export const CUSTOM_BLOCKS = {
  '0,3': 'club',
  '2,5': 'garage',
  '5,3': 'hospital',
  '3,0': 'police',
  '2,1': 'downtown',
  '4,5': 'docks',
  '3,5': 'stadium',
  '1,2': 'gunshop',
  '1,4': 'repo_lot',
  '0,4': 'alley',
  '4,2': 'parking',
};

export function blockKey(ix, iz) { return ix + ',' + iz; }

export function makeBlocks() {
  const blocks = [];
  const L = GRID_LINES;
  for (let ix = 0; ix < L.length - 1; ix++) {
    for (let iz = 0; iz < L.length - 1; iz++) {
      const x0 = L[ix], x1 = L[ix + 1];
      const z0 = L[iz], z1 = L[iz + 1];
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const key = blockKey(ix, iz);
      blocks.push({
        ix, iz, key,
        x0, x1, z0, z1, cx, cz,
        // buildable rectangle inside the sidewalk ring
        bx0: x0 + BUILD_INSET, bx1: x1 - BUILD_INSET,
        bz0: z0 + BUILD_INSET, bz1: z1 - BUILD_INSET,
        zone: zoneAt(cx, cz),
        custom: CUSTOM_BLOCKS[key] || null,
      });
    }
  }
  return blocks;
}

// --- traffic / pedestrian loops -------------------------------------------
// Right-hand traffic. A counter-clockwise (on a map where +Z is south) loop
// around a block keeps that block on the driver's right:
//   east along the north road (lane z0 + lane), south down the east road
//   (lane x1 - lane), west along the south road, north up the west road.
function blockLoop(block, offset, step) {
  const x0 = block.x0 + offset, x1 = block.x1 - offset;
  const z0 = block.z0 + offset, z1 = block.z1 - offset;
  const pts = [];
  const edge = (ax, az, bx, bz) => {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(2, Math.round(len / step));
    for (let i = 0; i < n; i++) {
      const t = i / n;
      pts.push({
        x: Math.round((ax + (bx - ax) * t) * 100) / 100,
        z: Math.round((az + (bz - az) * t) * 100) / 100,
      });
    }
  };
  edge(x0, z0, x1, z0);
  edge(x1, z0, x1, z1);
  edge(x1, z1, x0, z1);
  edge(x0, z1, x0, z0);
  return { points: pts, closed: true };
}

export const TRAFFIC_LANE = 4.3;
export const PED_OFFSET = 9.8;

const TRAFFIC_BLOCK_IDS = [
  [1, 1], [2, 1], [3, 1], [4, 1],
  [1, 2], [2, 2], [3, 2], [4, 2],
  [1, 3], [2, 3], [3, 3], [4, 3],
  [0, 1], [0, 2], [1, 4], [4, 4],
];

const PED_BLOCK_IDS = [
  [0, 0], [1, 0], [2, 0], [3, 0],
  [0, 1], [3, 1], [0, 2], [4, 2],
  [0, 3], [3, 3], [1, 4], [2, 4],
];

export function makeTrafficLoops() {
  const byKey = {};
  for (const b of makeBlocks()) byKey[b.key] = b;
  const loops = [];
  for (const [ix, iz] of TRAFFIC_BLOCK_IDS) {
    const b = byKey[blockKey(ix, iz)];
    if (b) loops.push(blockLoop(b, TRAFFIC_LANE, 24));
  }
  return loops;
}

export function makePedLoops() {
  const byKey = {};
  for (const b of makeBlocks()) byKey[b.key] = b;
  const loops = [];
  for (const [ix, iz] of PED_BLOCK_IDS) {
    const b = byKey[blockKey(ix, iz)];
    if (b) loops.push(blockLoop(b, PED_OFFSET, 20));
  }
  return loops;
}

// --- parked car spots ------------------------------------------------------
// Kerbside stalls + purpose built lots. headings align with the adjacent lane.
export const PARKING_SPOTS = [
  // west kerb of the x = -360 road (safehouse / westside)
  { x: -366.4, z: -272, heading: 0 }, { x: -366.4, z: -265, heading: 0 },
  { x: -366.4, z: -258, heading: 0 }, { x: -366.4, z: -251, heading: 0 },
  // east kerb of the x = -240 road (Neon Strip frontage)
  { x: -233.6, z: 28, heading: Math.PI }, { x: -233.6, z: 36, heading: Math.PI },
  { x: -233.6, z: 44, heading: Math.PI }, { x: -233.6, z: 86, heading: Math.PI },
  // south kerb of the z = -120 road (downtown)
  { x: 18, z: -113.6, heading: Math.PI / 2 }, { x: 26, z: -113.6, heading: Math.PI / 2 },
  { x: 74, z: -113.6, heading: Math.PI / 2 }, { x: 132, z: -113.6, heading: Math.PI / 2 },
  // north kerb of the z = 0 road (midtown)
  { x: -150, z: -6.4, heading: -Math.PI / 2 }, { x: -142, z: -6.4, heading: -Math.PI / 2 },
  { x: 42, z: -6.4, heading: -Math.PI / 2 }, { x: 86, z: -6.4, heading: -Math.PI / 2 },
  // east kerb of the x = 0 road (downtown / docks)
  { x: 6.4, z: -222, heading: Math.PI }, { x: 6.4, z: -214, heading: Math.PI },
  { x: 6.4, z: 196, heading: Math.PI }, { x: 6.4, z: 204, heading: Math.PI },
  // downtown parking lot (landmark) — two rows of stalls
  { x: 140, z: -42, heading: Math.PI }, { x: 148, z: -42, heading: Math.PI },
  { x: 156, z: -42, heading: Math.PI }, { x: 164, z: -42, heading: Math.PI },
  { x: 172, z: -42, heading: Math.PI }, { x: 180, z: -42, heading: Math.PI },
  { x: 188, z: -42, heading: Math.PI }, { x: 196, z: -42, heading: Math.PI },
  { x: 140, z: -76, heading: 0 }, { x: 148, z: -76, heading: 0 },
  { x: 156, z: -76, heading: 0 }, { x: 164, z: -76, heading: 0 },
  { x: 172, z: -76, heading: 0 }, { x: 180, z: -76, heading: 0 },
  // repo lot (landmark)
  { x: -202, z: 196, heading: Math.PI }, { x: -192, z: 196, heading: Math.PI },
  { x: -182, z: 196, heading: Math.PI }, { x: -172, z: 196, heading: Math.PI },
  // south kerb of the z = 240 road (docks)
  { x: -168, z: 246.4, heading: Math.PI / 2 }, { x: -160, z: 246.4, heading: Math.PI / 2 },
  { x: -100, z: 246.4, heading: Math.PI / 2 }, { x: -92, z: 246.4, heading: Math.PI / 2 },
];

// --- palettes --------------------------------------------------------------
export const PAL = {
  downtownGlass: [0x8fb8c9, 0x6d93ad, 0xa7c4d4, 0x54708a, 0x9fb6c0, 0x7c9aa8, 0xb9d0d8],
  downtownStone: [0xe8e1d4, 0xd9cfc0, 0xcfc8bb, 0xbdb6a9, 0xe4d8c4, 0xcfc3ae],
  neonPastels: [0xff9ec4, 0x7ee0d0, 0xfff0b8, 0xffb38a, 0xa8d8ff, 0xffc7de,
    0xc7f0e2, 0xf6e3ff, 0xffd9a8, 0xf9b7c8],
  westPastels: [0xe8d9c0, 0xd6e0cf, 0xe6c7b3, 0xcfe2ea, 0xf0e2d0, 0xbfd6c6,
    0xe4c9a8, 0xd9d2ea],
  fallback: [0xd8d0c4, 0xc9b9a6, 0xb8c8cc, 0xe4d2c0, 0xd0c8d8, 0xc2c8b8],
  warehouse: [0xa9adb2, 0x8e9aa2, 0xb7a691, 0x94a3a0, 0x9b8f84, 0x7f8a8f],
  roof: [0x6d6a66, 0x7b7670, 0x5d5a57, 0x8a837a, 0x69615a],
  accents: [0xff2d95, 0x00f0ff, 0xffa61e, 0xff3860, 0x8affc1, 0xb15cff, 0xffe14d],
  containers: [0xc0392b, 0x2e86c1, 0x27ae60, 0xd4ac0d, 0x8e44ad, 0xe67e22, 0x16a085, 0x95a5a6],
  sand: [0xe8cf9e, 0xe3c894, 0xdfc489],
  grass: [0x5f8f4e, 0x6b9a55, 0x568547],
  asphaltTint: [0xb8bdc6, 0xc1c6cf, 0xafb4bd],
  sidewalkTint: [0x9c9a94, 0xa6a39b, 0x93918c],
  concrete: [0x8d8b86, 0x98958f, 0x7e7c78],
  paintWhite: 0xf2f0e6,
  paintYellow: 0xd8b23a,
  warm: 0xffc46b,
};

// --- misc helpers ----------------------------------------------------------
export function roundTo(v, p) { return Math.round(v * p) / p; }

export function rectOverlapsCircle(x, z, w, d, cx, cz, r) {
  const hw = w / 2, hd = d / 2;
  const nx = Math.max(x - hw, Math.min(cx, x + hw));
  const nz = Math.max(z - hd, Math.min(cz, z + hd));
  const dx = cx - nx, dz = cz - nz;
  return dx * dx + dz * dz < r * r;
}

export function pointInRect(x, z, x0, z0, x1, z1) {
  return x >= x0 && x <= x1 && z >= z0 && z <= z1;
}

export function clampAngle(a) {
  let r = a % TAU;
  if (r > Math.PI) r -= TAU;
  if (r <= -Math.PI) r += TAU;
  return r;
}
