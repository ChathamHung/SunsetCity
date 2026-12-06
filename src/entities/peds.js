// Ambient city pedestrians: sidewalk loops, reactions, damage, drops.
import * as THREE from 'three';
import { buildPedMesh } from './carModels.js';
import { clamp, damp, angleLerp, RNG } from '../core/utils.js';

const SHIRTS = ['#e8d5b5', '#d05c6a', '#4a9ba0', '#e0b84f', '#8b5ca8', '#d8e0ea', '#ff8a5c', '#5c7fb8', '#f2c9d8', '#a8d8a0', '#332f3d'];
const PANTS = ['#2d3550', '#4a463f', '#1e1e26', '#6b5a44', '#3d4d5c', '#d8c8a8', '#552e3a'];
const SKINS = ['#b97c5d', '#8a5a3c', '#e0ac86', '#6f4630', '#c99a74', '#4e3223'];
const HAIR = ['#17120f', '#3a2418', '#6b4a2f', '#c9b28a', '#8f8f9a', '#211a2c'];

export class Ped {
  constructor(game, { x, z, heading = 0, loop = null, loopT = 0, kind = 'civ', scale = 1 } = {}) {
    this.game = game;
    this.kind = kind;
    this.isPed = true;
    this.pos = new THREE.Vector3(x, 0, z);
    this.heading = heading;
    this.loop = loop;
    this.loopIndex = loop ? Math.floor(loopT * loop.points.length) % loop.points.length : 0;
    this.walkPhase = Math.random() * 10;
    this.speed = 1.25 + Math.random() * 0.7;
    this.state = 'walk';
    this.stateTimer = 0;
    this.health = 42;
    this.maxHealth = 42;
    this.alive = true;
    this.height = 1.75 * scale;
    this._rng = new RNG(Math.floor(Math.random() * 1e9));
    this.deadTimer = 0;
    this.hitFlash = 0;
    this.walkBob = 0;

    const rng = this._rng;
    let mesh;
    try {
      mesh = buildPedMesh({
        shirt: rng.pick(SHIRTS),
        pants: rng.pick(PANTS),
        skin: rng.pick(SKINS),
        hair: rng.pick(HAIR),
        shoes: rng.pick(['#f0ece2', '#2a2a30', '#6b4433']),
        female: rng.chance(0.42),
        hat: rng.chance(0.16),
        scale,
      });
    } catch (err) {
      console.error('ped mesh failed', err);
      mesh = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.9, 4, 6), new THREE.MeshStandardMaterial({ color: 0xd05c6a }));
      body.position.y = 0.9;
      mesh.add(body);
    }
    this.mesh = mesh;
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.y = heading;
    this.limbs = mesh.userData?.limbs || {};
    this.height = mesh.userData?.height || this.height;
    game.entitiesGroup.add(this.mesh);
  }

  update(dt) {
    this.hitFlash = Math.max(0, this.hitFlash - dt * 3);
    if (!this.alive) {
      this.deadTimer += dt;
      // settle into a flat, limp corpse pose (rotation was set immediately on death)
      this.mesh.rotation.z = damp(this.mesh.rotation.z, this._deathTilt ?? Math.PI / 2, 8, dt);
      this.mesh.position.y = damp(this.mesh.position.y, this._deathGroundY ?? 0.15, 8, dt);
      return;
    }

    // flee timer
    if (this.state === 'flee') {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) this.state = 'walk';
    }

    let moving = false;
    if (this.state === 'flee') {
      const tx = this.fleeTarget?.x ?? this.pos.x + 1;
      const tz = this.fleeTarget?.z ?? this.pos.z;
      this._moveToward(tx, tz, 5.4, dt);
      moving = true;
    } else if (this.loop && this.loop.points?.length) {
      const pts = this.loop.points;
      let target = pts[this.loopIndex];
      let dx = target.x - this.pos.x, dz = target.z - this.pos.z;
      if (dx * dx + dz * dz < 2.2) {
        this.loopIndex = (this.loopIndex + 1) % pts.length;
        target = pts[this.loopIndex];
        dx = target.x - this.pos.x; dz = target.z - this.pos.z;
      }
      this._moveToward(target.x, target.z, this.speed, dt);
      moving = true;
    } else {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) this.stateTimer = 2 + Math.random() * 4;
    }

    this.game.collision.resolveCircle(this.pos, 0.34);
    this._animate(dt, moving, this.state === 'flee' ? 1.6 : 1);
  }

  _moveToward(tx, tz, speed, dt) {
    const dx = tx - this.pos.x, dz = tz - this.pos.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.01) return;
    const want = Math.atan2(dx, dz);
    this.heading = angleLerp(this.heading, want, clamp(dt * 6, 0, 1));
    const step = Math.min(len, speed * dt);
    this.pos.x += Math.sin(this.heading) * step;
    this.pos.z += Math.cos(this.heading) * step;
    this.lastMoveSpeed = speed;
  }

  _animate(dt, moving, mul = 1) {
    const L = this.limbs;
    this.walkPhase += dt * (moving ? 7.2 * mul : 0);
    const swing = moving ? Math.sin(this.walkPhase) * 0.5 * Math.min(1.2, mul) : 0;
    if (L.leftLeg) L.leftLeg.rotation.x = swing;
    if (L.rightLeg) L.rightLeg.rotation.x = -swing;
    if (L.leftArm) L.leftArm.rotation.x = -swing * 0.75;
    if (L.rightArm) L.rightArm.rotation.x = swing * 0.75;
    if (L.torso) L.torso.rotation.y = Math.sin(this.walkPhase) * 0.03;
    this.mesh.position.x = this.pos.x;
    this.mesh.position.z = this.pos.z;
    this.mesh.position.y = moving ? Math.abs(Math.sin(this.walkPhase * 2)) * 0.035 : 0;
    this.mesh.rotation.y = this.heading;
    if (this.hitFlash > 0) {
      this.mesh.position.x += (Math.random() - 0.5) * this.hitFlash * 0.08;
    }
  }

  fleeFrom(x, z, duration = 5) {
    if (!this.alive) return;
    this.state = 'flee';
    this.stateTimer = duration;
    const dx = this.pos.x - x, dz = this.pos.z - z;
    const len = Math.hypot(dx, dz) || 1;
    // run along the sidewalk-ish direction away, with a little sideways offset
    const perpX = -dz / len, perpZ = dx / len;
    const side = Math.random() < 0.5 ? -1 : 1;
    this.fleeTarget = {
      x: this.pos.x + (dx / len) * 34 + perpX * side * 12,
      z: this.pos.z + (dz / len) * 34 + perpZ * side * 12,
    };
  }

  takeDamage(amount, source = {}) {
    if (!this.alive) return false;
    this.health -= amount;
    this.hitFlash = 1;
    if (source.fromPlayer) this.fleeFrom(this.game.player.pos.x, this.game.player.pos.z, 8);
    if (this.health <= 0) {
      this.die(source);
      return true;
    }
    return false;
  }

  die(source = {}) {
    if (!this.alive) return;
    this.alive = false;
    this.state = 'dead';
    this.deadTimer = 0;
    this._deathTilt = (Math.random() < 0.5 ? -1 : 1) * Math.PI / 2;
    // Instant, readable ragdoll-ish collapse: flat on the ground, limbs slack instead of
    // keeping the walking pose. The old code eased a standing rig onto its side, which
    // could look upright for several frames (and wrong forever for stopped animations).
    this.mesh.rotation.set((Math.random() - 0.5) * 0.16, this.heading, this._deathTilt);
    this.mesh.position.y = 0.15;
    this._deathGroundY = 0.15;
    const limbs = this.limbs || {};
    const slack = () => (Math.random() - 0.5) * 0.7;
    if (limbs.leftArm) { limbs.leftArm.rotation.x = -1.1 + slack(); limbs.leftArm.rotation.z = -0.35; }
    if (limbs.rightArm) { limbs.rightArm.rotation.x = -1.0 + slack(); limbs.rightArm.rotation.z = 0.4; }
    if (limbs.leftLeg) { limbs.leftLeg.rotation.x = 0.22 + slack() * 0.4; limbs.leftLeg.rotation.z = -0.08; }
    if (limbs.rightLeg) { limbs.rightLeg.rotation.x = -0.18 + slack() * 0.4; limbs.rightLeg.rotation.z = 0.06; }
    if (limbs.torso) limbs.torso.rotation.x = 0;
    // Drop the rotated corpse until its lowest point sits just above the pavement.
    try {
      this.mesh.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(this.mesh);
      if (Number.isFinite(box.min.y)) this._deathGroundY = this.mesh.position.y + (0.045 - box.min.y);
      this.mesh.position.y = this._deathGroundY;
    } catch { /* fallback to the nominal height */ }
    // cash drop (peds carry a little)
    if (source.byPlayer) {
      this.game.pickups?.spawnCash(this.pos.x, this.pos.z, 22 + Math.floor(Math.random() * 55));
    }
    this.game.onPedKilled?.(this, source);
    // leave the corpse for a while then fade out
    this.game.schedule?.(16 + Math.random() * 8, () => this.dispose());
  }

  /** Silently remove without death effects (recycling). */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.game.entitiesGroup?.remove(this.mesh);
    if (this.game.peds) {
      const i = this.game.peds.list.indexOf(this);
      if (i >= 0) this.game.peds.list.splice(i, 1);
    }
  }
}

export class PedSystem {
  constructor(game, { max = 22 } = {}) {
    this.game = game;
    this.list = [];
    this.max = max;
    this.loops = game.world.city.pedLoops || [];
    this.spawnTimer = 0;
  }

  update(dt) {
    this.spawnTimer -= dt;
    for (const ped of [...this.list]) ped.update(dt);

    // despawn far peds
    const p = this.game.player;
    if (p) {
      for (const ped of [...this.list]) {
        if (ped.alive && Math.hypot(ped.pos.x - p.pos.x, ped.pos.z - p.pos.z) > 210) ped.dispose();
        else if (!ped.alive && ped.deadTimer > 0 && (ped._disposed === false)) {
          // corpses handled by timer
        }
      }
    }

    if (this.spawnTimer <= 0 && this.list.length < this.max && this.loops.length) {
      this.spawnTimer = 0.35;
      this._trySpawn();
    }
  }

  _trySpawn() {
    const p = this.game.player;
    if (!p) return;
    for (let attempt = 0; attempt < 6; attempt++) {
      const loop = this.loops[Math.floor(Math.random() * this.loops.length)];
      if (!loop?.points?.length) continue;
      const idx = Math.floor(Math.random() * loop.points.length);
      const pt = loop.points[idx];
      const d = Math.hypot(pt.x - p.pos.x, pt.z - p.pos.z);
      if (d < 42 || d > 175) continue;
      if (this.game.collision.isBlockedAt(pt.x, pt.z, 0.4)) continue;
      const next = loop.points[(idx + 1) % loop.points.length];
      const heading = Math.atan2(next.x - pt.x, next.z - pt.z);
      const ped = new Ped(this.game, { x: pt.x, z: pt.z, heading, loop, loopT: Math.random(), scale: 0.94 + Math.random() * 0.12 });
      this.list.push(ped);
      return ped;
    }
    return null;
  }

  spawnAt(x, z, heading = 0, opts = {}) {
    const ped = new Ped(this.game, { x, z, heading, ...opts });
    this.list.push(ped);
    return ped;
  }

  scareAt(x, z, radius = 30, except = null) {
    const r2 = radius * radius;
    for (const ped of this.list) {
      if (!ped.alive || ped === except) continue;
      const dx = ped.pos.x - x, dz = ped.pos.z - z;
      if (dx * dx + dz * dz < r2) ped.fleeFrom(x, z, 4 + Math.random() * 4);
    }
  }

  /** Check vehicles vs peds; call from game after vehicles update. */
  handleVehicleCollisions(dt) {
    const vehicles = this.game.vehicles || [];
    for (const v of vehicles) {
      if (v.destroyed || v.speedMps < 2.5) continue;
      for (const ped of this.list) {
        if (!ped.alive) continue;
        const dx = ped.pos.x - v.pos.x, dz = ped.pos.z - v.pos.z;
        const r = 1.9 + (v.size?.length || 4) * 0.22;
        if (dx * dx + dz * dz > r * r) continue;
        const byPlayer = v.driver?.kind === 'player';
        const dmg = Math.min(150, v.speedMps * 6);
        ped.takeDamage(dmg, { source: 'vehicle', byPlayer, vehicle: v });
        ped.mesh.position.y = 1.1;
        this.game.audio?.play('crash_hard', { volume: 0.5 });
        this.game.effects.spawnBlood(ped.pos.x, 1.0, ped.pos.z);
        if (byPlayer) this.game.wanted?.reportCrime('vehicular_assault');
      }
    }
  }

  clear() {
    for (const ped of [...this.list]) ped.dispose();
  }
}
