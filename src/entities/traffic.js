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
    const loopIndex = Math.floor(Math.random() * this.loops.length);
    const loop = this.loops[loopIndex];
    if (!loop?.points?.length) return null;
    const idx = Math.floor(Math.random() * loop.points.length);
    const pt = loop.points[idx];
    const next = loop.points[(idx + 1) % loop.points.length];
    const heading = Math.atan2(next.x - pt.x, next.z - pt.z);
    const player = this.game.player;
    if (!initial && player) {
      const d = Math.hypot(pt.x - player.pos.x, pt.z - player.pos.z);
      if (d < 55 || d > 220) return null;
    }
    if (this.game.collision.isBlockedAt(pt.x, pt.z, 1.6)) return null;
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
    if (car.speedMps > targetSpeed) throttle = -0.25;

    // obstacle ahead: player vehicle, peds, other cars
    const fwd = car.forward();
    const obstacle = this._aheadObstacle(car, fwd);
    if (obstacle) {
      throttle = -0.6;
      if (obstacle.dist < 4.5) { throttle = -1; handbrake = true; }
      t.honkT -= dt;
      if (t.honkT <= 0 && obstacle.dist < 9) {
        t.honkT = 2.5 + Math.random() * 3;
        this.game.audio?.play('horn', { volume: 0.15 });
      }
    }

    // keep spacing from car ahead in same loop
    const sameLoop = this._loopCars.get(t.loop) || [];
    for (const other of sameLoop) {
      if (other === car) continue;
      const ox = other.pos.x - car.pos.x, oz = other.pos.z - car.pos.z;
      const d = Math.hypot(ox, oz);
      if (d < 8 && (ox * fwd.x + oz * fwd.z) > 0) { throttle = Math.min(throttle, -0.2); }
    }

    // stuck recovery
    if (car.speedMps < 0.4) {
      t.stuckTime += dt;
      if (t.stuckTime > 3) {
        throttle = -1;
        steer = -steer;
        if (t.stuckTime > 5.5) {
          // teleport to next point to avoid permanent traffic jams
          const p = pts[t.index];
          car.teleport(p.x, p.z, car.heading);
          t.stuckTime = 0;
        }
      }
    } else {
      t.stuckTime = 0;
    }

    car.setControls({ throttle, steer, handbrake, boost: false });
    car.update(dt);
    car.setHeadlights(this.game.world?.nightFactor > 0.45);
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
    return best;
  }

  clear() {
    for (const car of [...this.cars]) {
      this.release(car);
      car.dispose();
    }
  }
}
