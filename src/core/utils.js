// Generic math / data helpers for SUNSET CITY.
export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => (b === a ? 0 : (v - a) / (b - a));
export const randRange = (rng, a, b) => a + (b - a) * rng();
export const randInt = (rng, a, b) => Math.floor(a + (b - a + 1) * rng());
export const chance = (rng, p) => rng() < p;
export const smoothstep = (a, b, x) => {
  const t = clamp01(invLerp(a, b, x));
  return t * t * (3 - 2 * t);
};
// Frame-rate independent exponential smoothing.
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const dampAngle = (a, b, lambda, dt) => a + angleDelta(a, b) * (1 - Math.exp(-lambda * dt));
export const moveTowards = (a, b, maxDelta) => (Math.abs(b - a) <= maxDelta ? b : a + Math.sign(b - a) * maxDelta);

// Shortest signed angular difference b-a in (-PI, PI].
export function angleDelta(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d <= -Math.PI) d += TAU;
  return d;
}
export const angleLerp = (a, b, t) => a + angleDelta(a, b) * clamp01(t);

export const dist2 = (x1, z1, x2, z2) => {
  const dx = x2 - x1, dz = z2 - z1;
  return dx * dx + dz * dz;
};
export const dist = (x1, z1, x2, z2) => Math.sqrt(dist2(x1, z1, x2, z2));

// Smooth hermite between two scalar ranges (used for UI / cameras).
export const pulse = (t, speed = 1) => 0.5 + 0.5 * Math.sin(t * speed);

export function randomPointInRing(rng, cx, cz, rMin, rMax) {
  const a = rng() * TAU;
  const r = rMin + (rMax - rMin) * rng();
  return { x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r, angle: a };
}

// Deterministic 32-bit PRNG (mulberry32). Same seed = same city, same spawns.
export class RNG {
  constructor(seed = 0x5eed) { this.s = seed >>> 0; }
  next() {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a, b) { return a + (b - a) * this.next(); }
  int(a, b) { return Math.floor(a + (b - a + 1) * this.next()); }
  chance(p) { return this.next() < p; }
  pick(arr) { return arr[Math.floor(this.next() * arr.length)]; }
  sign() { return this.next() < 0.5 ? -1 : 1; }
}

export const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
export const shuffle = (rng, arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// Money: $1,250 style (no cents).
export function formatMoney(n) {
  const v = Math.max(0, Math.round(n));
  return '$' + v.toLocaleString('en-US');
}
export function formatMoneyShort(n) {
  if (n >= 1_000_000) return '$' + (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 10_000) return '$' + Math.round(n / 1000) + 'K';
  return formatMoney(n);
}
export function formatClock(hours) {
  let h = Math.floor(hours) % 24;
  const m = Math.floor((hours - Math.floor(hours)) * 60);
  const ampm = h >= 12 ? 'PM' : 'AM';
  let hh = h % 12;
  if (hh === 0) hh = 12;
  return `${hh}:${String(m).padStart(2, '0')} ${ampm}`;
}
export function formatClock24(hours) {
  let h = Math.floor(hours) % 24;
  const m = Math.floor((hours - Math.floor(hours)) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
export function formatTime(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
export function titleCase(s) {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

export function chanceWeighted(rng, entries) {
  // entries: [[value, weight], ...]
  let total = 0;
  for (const e of entries) total += e[1];
  let r = rng() * total;
  for (const e of entries) {
    r -= e[1];
    if (r <= 0) return e[0];
  }
  return entries[entries.length - 1][0];
}

// Axis aligned 2D overlap test.
export function rectOverlap(ax, az, ahw, ahd, bx, bz, bhw, bhd) {
  return Math.abs(ax - bx) < ahw + bhw && Math.abs(az - bz) < ahd + bhd;
}

// Ray vs circle intersection in 2D. Returns distance along ray or -1.
export function rayCircle2D(ox, oz, dx, dz, cx, cz, r) {
  const lx = cx - ox, lz = cz - oz;
  const tca = lx * dx + lz * dz;
  const d2 = lx * lx + lz * lz - tca * tca;
  if (d2 > r * r) return -1;
  const thc = Math.sqrt(r * r - d2);
  const t0 = tca - thc, t1 = tca + thc;
  if (t0 >= 0) return t0;
  if (t1 >= 0) return t1;
  return -1;
}

// Ray vs AABB slab test (infinite Z? no: 2D rect with x/z bounds). Returns entry distance or -1.
export function rayRect2D(ox, oz, dx, dz, minX, minZ, maxX, maxZ) {
  let tmin = 0, tmax = Infinity;
  if (Math.abs(dx) < 1e-8) {
    if (ox < minX || ox > maxX) return -1;
  } else {
    let t1 = (minX - ox) / dx, t2 = (maxX - ox) / dx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    if (tmin > tmax) return -1;
  }
  if (Math.abs(dz) < 1e-8) {
    if (oz < minZ || oz > maxZ) return -1;
  } else {
    let t1 = (minZ - oz) / dz, t2 = (maxZ - oz) / dz;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    if (tmin > tmax) return -1;
  }
  return tmin;
}

export function nowSeconds() {
  return (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
}

export function createEventBus() {
  const map = new Map();
  return {
    on(name, fn) {
      if (!map.has(name)) map.set(name, new Set());
      map.get(name).add(fn);
      return () => this.off(name, fn);
    },
    off(name, fn) { map.get(name)?.delete(fn); },
    emit(name, ...args) { const set = map.get(name); if (set) for (const fn of [...set]) fn(...args); },
    clear() { map.clear(); },
  };
}

// Simple ring buffer for frame timings.
export class Averager {
  constructor(size = 30) { this.size = size; this.values = []; }
  push(v) {
    this.values.push(v);
    if (this.values.length > this.size) this.values.shift();
  }
  get average() {
    if (!this.values.length) return 0;
    return this.values.reduce((a, b) => a + b, 0) / this.values.length;
  }
  get min() { return Math.min(...this.values); }
  get max() { return Math.max(...this.values); }
}
