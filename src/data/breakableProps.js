// Breakable street furniture. These specs replace selected merged city props with
// dynamic, collidable entities that can be shot, rammed or knocked over.
export const JUNCTIONS = [
  [0, -120], [120, -120], [-120, 0], [0, 0], [120, 0],
  [-240, -120], [240, -120], [-120, 240],
];

const TRAFFIC_SPECS = [];
for (const [jx, jz] of JUNCTIONS) {
  TRAFFIC_SPECS.push({ type: 'trafficLight', x: jx + 12, z: jz + 9.6, dirX: 0, dirZ: -1 });
  TRAFFIC_SPECS.push({ type: 'trafficLight', x: jx - 12, z: jz - 9.6, dirX: 0, dirZ: 1 });
}

const STREET_SPECS = [
  // vertical streets (lamp arm points across the road)
  { type: 'streetLight', x: -368.8, z: -280, dirX: 1, dirZ: 0 },
  { type: 'streetLight', x: -368.8, z: -168, dirX: 1, dirZ: 0 },
  { type: 'streetLight', x: -128.8, z: -280, dirX: 1, dirZ: 0 },
  { type: 'streetLight', x: -128.8, z: -168, dirX: 1, dirZ: 0 },
  { type: 'streetLight', x: 8.8, z: -280, dirX: -1, dirZ: 0 },
  { type: 'streetLight', x: 8.8, z: -168, dirX: -1, dirZ: 0 },
  { type: 'streetLight', x: 111.2, z: -280, dirX: 1, dirZ: 0 },
  { type: 'streetLight', x: 111.2, z: -168, dirX: 1, dirZ: 0 },
];

export const BREAKABLE_PROPS = [...TRAFFIC_SPECS, ...STREET_SPECS];

/**
 * Used by city geometry generation to leave the selected props out of the merged
 * static mesh (the dynamic StreetProps system builds them instead).
 */
export function isBreakablePropAt(type, x, z) {
  for (const p of BREAKABLE_PROPS) {
    if (p.type !== type) continue;
    if (Math.abs(p.x - x) < 0.05 && Math.abs(p.z - z) < 0.05) return true;
  }
  return false;
}
