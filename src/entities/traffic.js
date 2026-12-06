// Ambient traffic: cars driving right-hand lane loops around city blocks.
import * as THREE from 'three';
import { Vehicle } from './vehicle.js';
import { clamp, angleDelta, damp, angleLerp } from '../core/utils.js';

const TRAFFIC_MODELS = ['cruiser', 'cruiser', 'taxi', 'van', 'stallion', 'comet', 'pickup', 'vice'];

export class TrafficSystem {
  constructor(game, { max = 15 } = {}) {
    this.game = game;
    this.max = max;
    this.loops = game.world.city.trafficLoops || [];
    this.cars = [];
    this._loopCars = new Map();
    this.spawnInitial();
  }

  spawnInitial() {
    const n = Math.min(this.max, this.loops.length * 2);
    for (let i = 0; i < n; i++) this.spawnCar(true);
  }

  spawnCar(initial = false) {
    if (!this.loops.length) return null;
    const player = this.game.player;
    let loop = null, idx = 0, pt = null, heading = 0;
    // Try several lane points; never spawn a fresh traffic car on top of another one.
    for (let attempt = 0; attempt < 14; attempt++) {
      const loopIndex = Math.floor(Math.random() * this.loops.length);
      const candidate = this.loops[loopIndex];
      if (!candidate?.points?.length) continue;
      const ci = Math.floor(Math.random() * candidate.points.length);
      const cp = candidate.points[ci];
      const next = candidate.points[(ci + 1) % candidate.points.length];
      if (!initial && player) {
        const d = Math.hypot(cp.x - player.pos.x, cp.z - player.pos.z);
        if (d < 55 || d > 220) continue;
      }
      if (this.game.collision.isBlockedAt(cp.x, cp.z, 1.6)) continue;
      if ([...this.cars, ...this.game.vehicles].some((v) => v && !v._removed && Math.hypot(v.pos.x - cp.x, v.pos.z - cp.z) < 9)) continue;
      loop = candidate; idx = ci; pt = cp;
      heading = Math.atan2(next.x - cp.x, next.z - cp.z);
      break;
    }
    if (!loop) return null;
    const model = TRAFFIC_MODELS[Math.floor(Math.random() * TRAFFIC_MODELS.length)];
    const vehicle = new Vehicle(this.game, {
      model,
      x: pt.x, z: pt.z, heading,
      ai: true,
      color: null,
    });
    vehicle.setDriver({ kind: 'traffic' });
    vehicle.aiSpeed = 10 + Math.random() * 6;
    vehicle.traffic = {
      loop,
      index: (idx + 1) % loop.points.length,
      stuckTime: 0,
      honkT: 0,
    };
    this.cars.push(vehicle);
    this.game.vehicles.push(vehicle);
    const lc = this._loopCars.get(loop) || [];
    lc.push(vehicle);
    this._loopCars.set(loop, lc);
    return vehicle;
  }

  release(vehicle) {
    this.detach(vehicle);
    const gi = this.game.vehicles.indexOf(vehicle);
    if (gi >= 0) this.game.vehicles.splice(gi, 1);
  }

  /** Remove a car from traffic AI without removing its mesh/vehicle record (wrecks stay solid until cleaned up). */
  detach(vehicle) {
    const i = this.cars.indexOf(vehicle);
    if (i >= 0) this.cars.splice(i, 1);
    for (const [loop, arr] of this._loopCars) {
      const j = arr.indexOf(vehicle);
      if (j >= 0) arr.splice(j, 1);
    }
    vehicle.ai = false;
    vehicle.traffic = null;
  }

  update(dt) {
    const player = this.game.player;
    if (!player) return;
    for (const car of [...this.cars]) {
      if (car.destroyed) {
        this.detach(car);
        this.game.scheduleWreckCleanup?.(car, 16);
        continue;
      }
      this._drive(car, dt, player);
    }
    this._resolveTrafficOverlaps();

    // despawn / recycle far cars
    for (const car of [...this.cars]) {
      const d = Math.hypot(car.pos.x - player.pos.x, car.pos.z - player.pos.z);
      if (d > 300) {
        this.release(car);
        car.dispose();
      }
    }
    while (this.cars.length < this.max) {
      const car = this.spawnCar(false);
      if (!car) break;
    }
  }

  _drive(car, dt, player) {
    const t = car.traffic;
    if (!t || !t.loop) return;
    const pts = t.loop.points;
    let target = pts[t.index];
    const dx = target.x - car.pos.x;
    const dz = target.z - car.pos.z;
    if (dx * dx + dz * dz < 36) {
      t.index = (t.index + 1) % pts.length;
      target = pts[t.index];
    }
    const want = Math.atan2(target.x - car.pos.x, target.z - car.pos.z);
    const err = angleDelta(car.heading, want);
    let steer = clamp(err * 2.2, -1, 1);
    let throttle = 0.55;
    let handbrake = false;

    if (Math.abs(err) > 1.1) { throttle = 0.18; }
    else if (Math.abs(err) > 0.55) { throttle = 0.35; }

    // speed control
    const targetSpeed = car.aiSpeed || 12;
    if (car.speedMps > targetSpeed) throttle = -0.12;

    // Obstacle ahead: stop and wait. Traffic never deliberately reverses; the old
    // reverse-and-retry recovery made cars visibly shuffle forward/back forever.
    const fwd = car.forward();
    const obstacle = this._aheadObstacle(car, fwd);
    if (obstacle) {
      throttle = 0;
      if (obstacle.dist < 5) handbrake = true;
      t.honkT -= dt;
      if (t.honkT <= 0 && obstacle.dist < 10) {
        t.honkT = 2.8 + Math.random() * 3.5;
        this.game.audio?.play('horn', { volume: 0.15 });
      }
    }

    // keep spacing from any car ahead, not just same-loop neighbours (intersections are
    // where two loops meet and where cars used to drive through each other)
    for (const other of this.cars) {
      if (other === car) continue;
      const ox = other.pos.x - car.pos.x, oz = other.pos.z - car.pos.z;
      const d = Math.hypot(ox, oz);
      if (d < 11 && (ox * fwd.x + oz * fwd.z) > 0) {
        throttle = 0;
        if (d < 7) handbrake = true;
      }
    }

    // Stuck recovery: advance to a clear point further along the loop. No reverse, no
    // back-and-forth jitter.
    if (car.speedMps < 0.35) {
      t.stuckTime += dt;
      if (t.stuckTime > 2.8) {
        this._recycleStuckCar(car);
        t.stuckTime = 0;
      }
    } else {
      t.stuckTime = 0;
    }

    car.setControls({ throttle, steer, handbrake, boost: false });
    car.update(dt);
    car.setHeadlights(this.game.world?.nightFactor > 0.45);
  }

  /** Move a jammed traffic car forward to the next free loop point (never backwards). */
  _recycleStuckCar(car) {
    const t = car.traffic;
    if (!t || !t.loop) return;
    const pts = t.loop.points;
    for (let skip = 1; skip <= Math.min(5, pts.length - 1); skip++) {
      const index = (t.index + skip) % pts.length;
      const p = pts[index];
      const next = pts[(index + 1) % pts.length];
      if (!p) continue;
      if (this.game.collision.isBlockedAt(p.x, p.z, 2.1)) continue;
      const player = this.game.player;
      if (player && !player.inVehicle && Math.hypot(player.pos.x - p.x, player.pos.z - p.z) < 10) continue;
      if ([...this.cars, ...this.game.vehicles].some((v) => v && !v._removed && v !== car && Math.hypot(v.pos.x - p.x, v.pos.z - p.z) < 8)) continue;
      const heading = Math.atan2(next.x - p.x, next.z - p.z);
      car.teleport(p.x, p.z, heading);
      t.index = (index + 1) % pts.length;
      return;
    }
    // Last resort: stop and let the next frame try again; never reverse.
    car.vf = 0;
    car.vel.x = 0; car.vel.z = 0;
  }

  /** Push apart any traffic cars that end up sharing the same patch of road. */
  _resolveTrafficOverlaps() {
    for (let i = 0; i < this.cars.length; i++) {
      const a = this.cars[i];
      if (!a || a._removed) continue;
      for (let j = i + 1; j < this.cars.length; j++) {
        const b = this.cars[j];
        if (!b || b._removed) continue;
        let dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
        let d = Math.hypot(dx, dz);
        const radiusSum = (a.radius || 2.2) + (b.radius || 2.2);
        const lengthSum = ((a.size?.length || 4.6) + (b.size?.length || 4.6)) * 0.5 * 0.95;
        const minD = Math.max(radiusSum, Math.min(5.6, lengthSum));
        if (d > minD || d < 1e-5) continue;
        if (d < 1e-3) { dx = 0.01; dz = 0; d = 0.01; }
        const nx = dx / d, nz = dz / d;
        const overlap = minD - d;
        a.pos.x -= nx * overlap * 0.5; a.pos.z -= nz * overlap * 0.5;
        b.pos.x += nx * overlap * 0.5; b.pos.z += nz * overlap * 0.5;
        // Kill some of the closing velocity so they don't instantly re-merge next frame.
        a.vf *= 0.55; b.vf *= 0.55;
        a.syncMesh(0); b.syncMesh(0);
      }
    }
  }

  _aheadObstacle(car, fwd) {
    let best = null;
    const check = (x, z, radius) => {
      const dx = x - car.pos.x, dz = z - car.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > radius + 9) return;
      if (d < 0.01) return;
      const dot = (dx * fwd.x + dz * fwd.z) / d;
      if (dot > 0.75) {
        if (!best || d < best.dist) best = { dist: d };
      }
    };
    const player = this.game.player;
    if (player.inVehicle) check(player.inVehicle.pos.x, player.inVehicle.pos.z, 2.2);
    else check(player.pos.x, player.pos.z, 0.7);
    for (const ped of this.game.peds?.list || []) {
      if (!ped.alive) continue;
      check(ped.pos.x, ped.pos.z, 0.5);
    }
    for (const copCar of this.game.wanted?.copCars || []) check(copCar.pos.x, copCar.pos.z, 2.2);
    for (const other of this.cars) {
      if (other === car || other._removed) continue;
      check(other.pos.x, other.pos.z, 2.2);
    }
    return best;
  }

  clear() {
    for (const car of [...this.cars]) {
      this.release(car);
      car.dispose();
    }
  }
}
