// Static collision world: buildings (AABBs) and props (circles) with a spatial hash.
import { clamp, rayRect2D, rayCircle2D } from '../core/utils.js';

const INF = 1e9;

export class CollisionWorld {
  constructor(city) {
    this.city = city;
    this.cellSize = 36;
    this.boxes = [];
    this.circles = [];
    this.grid = new Map();
    this.circleGrid = new Map();
    this.bounds = city?.bounds || { minX: -500, maxX: 500, minZ: -500, maxZ: 500 };
    for (const b of city?.colliders || []) this.addBox(b);
    for (const c of city?.circles || []) this.addCircle(c);
  }

  _key(cx, cz) { return cx * 100003 + cz; }

  addBox(b) {
    if (!b) return null;
    const vals = [b.minX, b.maxX, b.minZ, b.maxZ, b.minY ?? 0, b.maxY ?? b.height ?? 20];
    if (!vals.every(Number.isFinite)) {
      if (!this._warnedBadCollider) {
        this._warnedBadCollider = true;
        console.warn('SUNSET CITY: ignoring malformed city collider', b);
      }
      return null;
    }
    const box = {
      minX: b.minX, maxX: b.maxX,
      minZ: b.minZ, maxZ: b.maxZ,
      minY: b.minY ?? 0, maxY: b.maxY ?? (b.height ?? 20),
      height: b.height ?? (b.maxY ?? 20),
      kind: b.kind || 'building',
      circle: null,
    };
    if (box.minX > box.maxX) [box.minX, box.maxX] = [box.maxX, box.minX];
    if (box.minY > box.maxY) [box.minY, box.maxY] = [box.maxY, box.minY];
    this.boxes.push(box);
    const cs = this.cellSize;
    for (let cx = Math.floor(box.minX / cs); cx <= Math.floor(box.maxX / cs); cx++) {
      for (let cz = Math.floor(box.minZ / cs); cz <= Math.floor(box.maxZ / cs); cz++) {
        const k = this._key(cx, cz);
        let arr = this.grid.get(k);
        if (!arr) { arr = []; this.grid.set(k, arr); }
        arr.push(box);
      }
    }
    return box;
  }

  addCircle(c) {
    if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.z) || !Number.isFinite(c.r)) {
      if (!this._warnedBadCircle) {
        this._warnedBadCircle = true;
        console.warn('SUNSET CITY: ignoring malformed city circle collider', c);
      }
      return null;
    }
    const circle = { x: c.x, z: c.z, r: c.r, kind: c.kind || 'prop', disabled: false };
    this.circles.push(circle);
    const cs = this.cellSize;
    const cx = Math.floor(circle.x / cs), cz = Math.floor(circle.z / cs);
    const k = this._key(cx, cz);
    let arr = this.circleGrid.get(k);
    if (!arr) { arr = []; this.circleGrid.set(k, arr); }
    arr.push(circle);
    return circle;
  }

  queryBoxes(x, z, r, out = []) {
    out.length = 0;
    const cs = this.cellSize;
    const seen = new Set();
    for (let cx = Math.floor((x - r) / cs); cx <= Math.floor((x + r) / cs); cx++) {
      for (let cz = Math.floor((z - r) / cs); cz <= Math.floor((z + r) / cs); cz++) {
        const arr = this.grid.get(this._key(cx, cz));
        if (!arr) continue;
        for (const b of arr) {
          if (seen.has(b)) continue;
          seen.add(b);
          if (x + r > b.minX && x - r < b.maxX && z + r > b.minZ && z - r < b.maxZ) out.push(b);
        }
      }
    }
    return out;
  }

  queryCircles(x, z, r, out = []) {
    out.length = 0;
    const cs = this.cellSize;
    for (let cx = Math.floor((x - r) / cs); cx <= Math.floor((x + r) / cs); cx++) {
      for (let cz = Math.floor((z - r) / cs); cz <= Math.floor((z + r) / cs); cz++) {
        const arr = this.circleGrid.get(this._key(cx, cz));
        if (!arr) continue;
        for (const c of arr) {
          if (c.disabled) continue;
          const dx = c.x - x, dz = c.z - z, rr = c.r + r;
          if (dx * dx + dz * dz < rr * rr) out.push(c);
        }
      }
    }
    return out;
  }

  _tempBoxes = [];
  _tempCircles = [];

  /** Resolve a circle (player/vehicle) out of static geometry. Mutates pos {x,z}. */
  resolveCircle(pos, radius, { iterations = 3, bounce = null } = {}) {
    let hit = false;
    for (let iter = 0; iter < iterations; iter++) {
      let any = false;
      const boxes = this.queryBoxes(pos.x, pos.z, radius, this._tempBoxes);
      for (const b of boxes) {
        if (b.maxY <= 0.3) continue;
        // closest point on box
        const cx = clamp(pos.x, b.minX, b.maxX);
        const cz = clamp(pos.z, b.minZ, b.maxZ);
        let dx = pos.x - cx, dz = pos.z - cz;
        let d2 = dx * dx + dz * dz;
        if (d2 >= radius * radius) continue;
        let nx, nz, depth;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          nx = dx / d; nz = dz / d;
          depth = radius - d;
        } else {
          // center inside box: push out along smallest penetration axis
          const pl = pos.x - b.minX, pr = b.maxX - pos.x;
          const pt = pos.z - b.minZ, pb = b.maxZ - pos.z;
          const m = Math.min(pl, pr, pt, pb);
          if (m === pl) { nx = -1; nz = 0; depth = pl + radius; }
          else if (m === pr) { nx = 1; nz = 0; depth = pr + radius; }
          else if (m === pt) { nx = 0; nz = -1; depth = pt + radius; }
          else { nx = 0; nz = 1; depth = pb + radius; }
        }
        pos.x += nx * (depth + 0.002);
        pos.z += nz * (depth + 0.002);
        if (bounce) bounce(nx, nz);
        any = hit = true;
      }
      const circles = this.queryCircles(pos.x, pos.z, radius, this._tempCircles);
      for (const c of circles) {
        let dx = pos.x - c.x, dz = pos.z - c.z;
        let d2 = dx * dx + dz * dz;
        const rr = radius + c.r;
        if (d2 >= rr * rr) continue;
        let d = Math.sqrt(d2);
        if (d < 1e-6) { dx = 1; dz = 0; d = 1; }
        const nx = dx / d, nz = dz / d;
        const depth = rr - d;
        pos.x += nx * (depth + 0.002);
        pos.z += nz * (depth + 0.002);
        if (bounce) bounce(nx, nz);
        any = hit = true;
      }
      if (!any) break;
    }
    return hit;
  }

  isBlockedAt(x, z, radius = 0.4, minHeight = 0.4) {
    const boxes = this.queryBoxes(x, z, radius, this._tempBoxes);
    for (const b of boxes) {
      if (b.maxY <= minHeight) continue;
      const cx = clamp(x, b.minX, b.maxX);
      const cz = clamp(z, b.minZ, b.maxZ);
      const dx = x - cx, dz = z - cz;
      if (dx * dx + dz * dz < radius * radius) return true;
    }
    const circles = this.queryCircles(x, z, radius, this._tempCircles);
    for (const c of circles) {
      const dx = x - c.x, dz = z - c.z, rr = radius + c.r;
      if (dx * dx + dz * dz < rr * rr) return true;
    }
    return false;
  }

  /** Ray vs static world in 2D (XZ) with a height filter (for bullets). Returns {dist, box, x, z, normal} or null. */
  raycastXZ(ox, oz, dx, dz, maxDist = 200, minHeight = 0.6, maxHeight = 3) {
    let best = null;
    for (const b of this.boxes) {
      if (b.maxY < minHeight) continue;
      // Broad phase: ray-AABB in 2D
      const hit = rayRect2D(ox, oz, dx, dz, b.minX, b.minZ, b.maxX, b.maxZ);
      if (hit < 0 || hit > maxDist) continue;
      if (best && hit >= best.dist) continue;
      best = { dist: hit, box: b, x: ox + dx * hit, z: oz + dz * hit, normal: null };
    }
    // Palm/pole circles for bullet blocking (thin, only if at ~chest height not relevant; skip to avoid bullets hitting invisible poles constantly)
    return best;
  }

  /** 3D ray vs AABB list. Returns nearest hit distance or null. */
  raycast3D(ox, oy, oz, dx, dy, dz, maxDist = 100) {
    let best = null;
    for (const b of this.boxes) {
      let tmin = 0, tmax = maxDist;
      // x slab
      if (Math.abs(dx) < 1e-9) {
        if (ox < b.minX || ox > b.maxX) continue;
      } else {
        let t1 = (b.minX - ox) / dx, t2 = (b.maxX - ox) / dx;
        if (t1 > t2) [t1, t2] = [t2, t1];
        tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
        if (tmin > tmax) continue;
      }
      // y slab
      if (Math.abs(dy) < 1e-9) {
        if (oy < b.minY || oy > b.maxY) continue;
      } else {
        let t1 = (b.minY - oy) / dy, t2 = (b.maxY - oy) / dy;
        if (t1 > t2) [t1, t2] = [t2, t1];
        tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
        if (tmin > tmax) continue;
      }
      // z slab
      if (Math.abs(dz) < 1e-9) {
        if (oz < b.minZ || oz > b.maxZ) continue;
      } else {
        let t1 = (b.minZ - oz) / dz, t2 = (b.maxZ - oz) / dz;
        if (t1 > t2) [t1, t2] = [t2, t1];
        tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
        if (tmin > tmax) continue;
      }
      if (tmin < 0) tmin = 0;
      if (!best || tmin < best.dist) best = { dist: tmin, box: b, x: ox + dx * tmin, y: oy + dy * tmin, z: oz + dz * tmin };
    }
    return best;
  }

  lineOfSight(ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return true;
    const hit = this.raycast3D(ax, ay, az, dx / len, dy / len, dz / len, len - 0.3);
    return !hit;
  }

  pointBlocked(x, y, z) {
    for (const b of this.boxes) {
      if (y >= b.minY && y <= b.maxY && x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ) return true;
    }
    return false;
  }
}
