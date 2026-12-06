// Hitscan combat: player bullets, enemy fire, tracers, impacts, damage routing.
import * as THREE from 'three';
import { clamp } from '../core/utils.js';

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();

function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
  const lx = cx - ox, ly = cy - oy, lz = cz - oz;
  const tca = lx * dx + ly * dy + lz * dz;
  const d2 = lx * lx + ly * ly + lz * lz - tca * tca;
  if (d2 > r * r) return -1;
  const thc = Math.sqrt(r * r - d2);
  const t0 = tca - thc, t1 = tca + thc;
  if (t0 >= 0) return t0;
  if (t1 >= 0) return t1;
  return -1;
}

/** Apply random spread to a direction vector (in place on a clone). */
export function spreadDirection(dir, spread, rng = Math.random) {
  if (spread <= 0) return dir.clone();
  const yaw = (rng() * 2 - 1) * spread;
  const pitch = (rng() * 2 - 1) * spread;
  const out = dir.clone();
  // build basis
  const up = Math.abs(out.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(out, up).normalize();
  const realUp = new THREE.Vector3().crossVectors(right, out).normalize();
  out.addScaledVector(right, Math.tan(yaw)).addScaledVector(realUp, Math.tan(pitch));
  return out.normalize();
}

export class Combat {
  constructor(game) {
    this.game = game;
  }

  get cameraOrigin() {
    return this.game.camera.camera.position.clone();
  }

  get cameraDirection() {
    return this.game.camera.camera.getWorldDirection(new THREE.Vector3());
  }

  playerShoot(player, weaponDef) {
    const cam = this.game.camera.camera;
    const muzzle = this.playerMuzzle(player, null);
    const isAiming = !!player.aiming;
    let traceOrigin;
    let baseDir;
    if (isAiming) {
      // ADS: hitscan along the camera ray through the reticle (accurate at any range).
      traceOrigin = cam.position.clone();
      baseDir = cam.getWorldDirection(new THREE.Vector3());
    } else {
      // Hip fire: horizontal from the player's chest, following the camera heading.
      const camYaw = this.game.camera.yaw;
      baseDir = new THREE.Vector3(-Math.sin(camYaw), 0, -Math.cos(camYaw));
      if (!Number.isFinite(baseDir.x) || !Number.isFinite(baseDir.z) || (baseDir.x === 0 && baseDir.z === 0)) {
        baseDir = new THREE.Vector3(Math.sin(player.heading), 0, Math.cos(player.heading));
      }
      baseDir.normalize();
      traceOrigin = new THREE.Vector3(
        player.pos.x + baseDir.x * 0.35,
        player.pos.y + (player.crouching ? 0.85 : 1.1),
        player.pos.z + baseDir.z * 0.35,
      );
    }

    for (let p = 0; p < (weaponDef.pellets || 1); p++) {
      const pelletDir = spreadDirection(baseDir, weaponDef.spread * (isAiming ? 1 : 1.5));
      const result = this.trace(traceOrigin, pelletDir, weaponDef.range, (t) => this.isPlayerFriendlyTarget(t, player));
      const end = result.point;
      this.game.effects.spawnTracer(muzzle.x, muzzle.y, muzzle.z, end.x, end.y, end.z, weaponDef.tracerColor || 0xffe0a0);
      if (p === 0) this.game.effects.spawnMuzzleFlash(muzzle.x, muzzle.y, muzzle.z, pelletDir.x, pelletDir.y, pelletDir.z);
      this._applyHit(result, weaponDef, player);
    }
    this.game.audio?.play(weaponDef.sound || 'pistol', { volume: 0.55 });
    this.game.peds?.scareAt(player.pos.x, player.pos.z, 32, player);
    this.game.wanted?.reportCrime('gunfire', { quiet: true });
    this.game.camera.shake(0.12, 0.12);
  }

  playerMuzzle(player, dir = null) {
    const h = player.heading;
    const fx = Math.sin(h), fz = Math.cos(h);
    return new THREE.Vector3(
      player.pos.x + fx * 0.55 + Math.cos(h) * 0.16,
      player.pos.y + (player.crouching ? 1.05 : 1.32),
      player.pos.z + fz * 0.55 - Math.sin(h) * 0.16,
    );
  }

  driveByMuzzle(vehicle) {
    return new THREE.Vector3(
      vehicle.pos.x + Math.sin(vehicle.heading) * 0.3 + Math.cos(vehicle.heading) * 0.7,
      vehicle.pos.y + 1.15,
      vehicle.pos.z + Math.cos(vehicle.heading) * 0.3 - Math.sin(vehicle.heading) * 0.7,
    );
  }

  playerDriveByShoot(player, weaponDef) {
    const vehicle = player.inVehicle;
    if (!vehicle) return;
    const cam = this.game.camera.camera;
    const camYaw = this.game.camera.yaw;
    let origin;
    let baseDir;
    if (player.aiming) {
      // Aiming from inside the car fires exactly down the centre-screen reticle ray
      // (camera origin + camera direction), so the crosshair and impact point agree.
      origin = cam.position.clone();
      baseDir = cam.getWorldDirection(new THREE.Vector3());
    } else {
      // Hip drive-by: level shot from the car body following the camera heading.
      origin = new THREE.Vector3(vehicle.pos.x, (vehicle.pos.y || 0) + 1.15, vehicle.pos.z);
      baseDir = new THREE.Vector3(-Math.sin(camYaw), 0, -Math.cos(camYaw)).normalize();
    }
    const dir = spreadDirection(baseDir, weaponDef.spread * (player.aiming ? 1.9 : 2.4));
    const muzzle = this.driveByMuzzle(vehicle);
    const result = this.trace(origin, dir, weaponDef.range, (t) => this.isPlayerFriendlyTarget(t, player, vehicle));
    const end = result.point;
    this.game.effects.spawnTracer(muzzle.x, muzzle.y, muzzle.z, end.x, end.y, end.z, weaponDef.tracerColor || 0xffe0a0);
    this.game.effects.spawnMuzzleFlash(muzzle.x, muzzle.y, muzzle.z, dir.x, dir.y, dir.z);
    this._applyHit(result, weaponDef, player, true);
    this.game.peds?.scareAt(vehicle.pos.x, vehicle.pos.z, 26, player);
    this.game.wanted?.reportCrime('gunfire', { quiet: true });
  }

  /** All shootable entities, from game systems. */
  targetsFor(shooter) {
    const game = this.game;
    const list = [];
    if (game.peds) for (const p of game.peds.list) if (p !== shooter && p.alive) list.push({ kind: 'ped', entity: p, radius: 0.5, height: p.height || 1.8, display: 'ped' });
    if (game.wanted) {
      for (const cop of game.wanted.cops) if (cop !== shooter && cop.alive) list.push({ kind: 'cop', entity: cop, radius: 0.5, height: 1.8, display: 'cop' });
    }
    if (game.gangsters) {
      for (const g of game.gangsters) if (g !== shooter && g.alive) list.push({ kind: 'gang', entity: g, radius: 0.5, height: 1.8, display: 'gang' });
    }
    if (game.vehicles) {
      for (const v of game.vehicles) {
        if (v === shooter) continue;
        if (v.destroyed) continue;
        if (game.player?.inVehicle === v) continue; // don't hit own ride with own gun
        list.push({ kind: 'vehicle', entity: v, radius: Math.max(1.1, (v.size?.width || 1.9) * 0.62), height: (v.size?.height || 1.5) * 1.2, display: 'vehicle' });
      }
    }
    const heli = game.wanted?.heli;
    if (heli && !heli.destroyed) {
      list.push({ kind: 'heli', entity: heli, radius: 3.3, height: 4.2, display: 'helicopter' });
    }
    for (const prop of game.streetProps?.props || []) {
      if (!prop.alive) continue;
      list.push({
        kind: 'prop', entity: prop,
        radius: prop.type === 'trafficLight' ? 0.58 : 0.42,
        height: prop.height || 5.7, display: 'street prop',
      });
    }
    return list;
  }

  isPlayerFriendlyTarget(target, player, vehicle = null) {
    if (!target) return true;
    if (target.kind === 'vehicle') {
      if (target.entity === vehicle) return true;
      // allow shooting police cars, traffic cars, but not own car
      return target.entity.isPlayerCar;
    }
    return false;
  }

  /** Raycast against world + dynamic targets. Returns {type, entity, point, dist, part}. */
  trace(origin, dir, range = 150, isIgnored = () => false) {
    let best = null;
    const staticHit = this.game.collision.raycast3D(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, range);
    if (staticHit) best = { type: 'world', point: new THREE.Vector3(staticHit.x, staticHit.y, staticHit.z), dist: staticHit.dist, box: staticHit.box };

    const targets = this.targetsFor(null);
    for (const t of targets) {
      if (isIgnored(t)) continue;
      const entity = t.entity;
      let px, pz, baseY, bodyY, headY;
      if (t.kind === 'heli') {
        const hp = entity.group.position;
        px = hp.x; pz = hp.z; baseY = hp.y;
        bodyY = hp.y; headY = hp.y;
      } else {
        px = entity.pos.x; pz = entity.pos.z;
        baseY = entity.pos.y || 0;
        bodyY = baseY + t.height * 0.52;
        headY = baseY + t.height * 0.92;
      }
      let hitT = -1;
      let part = 'body';
      if (t.kind === 'prop') {
        // Street poles are tall thin targets; use two forgiving spheres along the pole
        // so a centre-screen shot at street level connects.
        const mid = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, px, 1.15, pz, 0.78);
        const upper = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, px, (entity.height || 5.7) * 0.58, pz, 0.5);
        const d = mid >= 0 && (upper < 0 || mid <= upper) ? mid : upper;
        if (d >= 0) { hitT = d; part = 'body'; }
      } else if (t.kind === 'heli') {
        const d = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, px, bodyY, pz, t.radius);
        if (d >= 0) { hitT = d; part = 'body'; }
      } else if (t.kind === 'vehicle') {
        const d = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, px, baseY + 0.72, pz, t.radius);
        if (d >= 0) { hitT = d; part = 'vehicle'; }
      } else {
        const bodyHit = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, px, bodyY, pz, t.radius);
        const headHit = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, px, headY, pz, 0.24);
        if (headHit >= 0) { hitT = headHit; part = 'head'; }
        else if (bodyHit >= 0) { hitT = bodyHit; part = 'body'; }
      }
      if (hitT >= 0 && hitT <= range && (!best || hitT < best.dist)) {
        const point = origin.clone().addScaledVector(dir, hitT);
        best = { type: t.kind, target: t, entity, point, dist: hitT, part };
      }
    }
    if (!best) {
      return { type: 'none', point: origin.clone().addScaledVector(dir, range), dist: range };
    }
    return best;
  }

  _applyHit(result, weaponDef, shooterPlayer, driveBy = false) {
    if (!result || result.type === 'none') return;
    if (result.type === 'world') {
      this.game.effects.spawnImpact(result.point.x, result.point.y, result.point.z, null, 5);
      return;
    }
    const { entity, part } = result;
    const cam = this.game.camera;
    if (result.type === 'prop') {
      const player = this.game.player;
      const dx = entity.pos.x - (player?.pos.x ?? 0);
      const dz = entity.pos.z - (player?.pos.z ?? 0);
      this.game.streetProps?.destroyProp(entity, { x: dx, z: dz }, { player: true });
      this.game.effects.spawnImpact(result.point.x, result.point.y, result.point.z, null, 8, 0xffc46b);
      this.game.ui?.hitmarker(false);
      this.game.audio?.play('hit', { volume: 0.35 });
      return;
    }
    if (result.type === 'heli') {
      const dmg = weaponDef.damage * (weaponDef.pellets || 1) * (weaponDef.id === 'sniper' ? 1.35 : 0.9);
      this.game.wanted?.damageHeli(dmg, { player: true, weapon: weaponDef.id });
      this.game.effects.spawnImpact(result.point.x, result.point.y, result.point.z, null, 8, 0xffd28a);
      this.game.audio?.play('hit', { volume: 0.4 });
      this.game.ui?.hitmarker(false);
      this.game.wanted?.reportCrime('cop_assault');
      cam?.addRecoil(weaponDef.recoil * 0.5);
      return;
    }
    if (result.type === 'vehicle') {
      const dmg = weaponDef.damage * (weaponDef.pellets || 1) * 0.4;
      entity.damage(dmg, { source: 'player', weapon: weaponDef.id, byPlayer: true, fromPlayer: true });
      this.game.effects.spawnImpact(result.point.x, result.point.y, result.point.z, null, 6, 0xffd28a);
      this.game.audio?.play('hit', { volume: 0.3 });
      cam?.addRecoil(weaponDef.recoil * 0.5);
      if (entity.driver?.kind === 'cop' || entity.police) this.game.wanted?.reportCrime('cop_assault');
      return;
    }
    const isHead = part === 'head';
    const dmg = weaponDef.damage * (isHead ? (weaponDef.headshot || 1.5) : 1);
    this.game.effects.spawnBlood(result.point.x, result.point.y, result.point.z);
    this.game.audio?.play(isHead ? 'headshot' : 'hit', { volume: 0.35 });
    this.game.ui?.hitmarker(isHead);
    this.game.effects.shake(0.1, 0.1);
    const killed = entity.takeDamage(dmg, { source: 'player', weapon: weaponDef.id, headshot: isHead, byPlayer: true, fromPlayer: true });
    if (result.type === 'ped') {
      this.game.wanted?.reportCrime(killed ? 'murder' : 'assault');
      if (killed) this.game.stats.pedsKilled++;
    } else if (result.type === 'cop') {
      this.game.wanted?.reportCrime(killed ? 'cop_kill' : 'cop_assault');
      if (killed) this.game.stats.copsKilled++;
    } else if (result.type === 'gang') {
      this.game.missions?.onGangKilled(entity);
    }
    if (!killed) this.game.effects.spawnImpact(result.point.x, result.point.y, result.point.z, { x: 0, y: 1, z: 0 }, 3, 0x8c2338);
  }

  /** NPC (cop or gangster) fires at the player. */
  enemyShoot(shooter, opts = {}) {
    const game = this.game;
    const player = game.player;
    if (!player || player.dead) return false;
    const damage = opts.damage ?? 11;
    const accuracy = opts.accuracy ?? 0.55;
    const range = opts.range ?? 80;
    const from = opts.from || new THREE.Vector3(shooter.pos.x, (shooter.pos.y || 0) + 1.35, shooter.pos.z);
    const targetVehicle = player.inVehicle;
    const targetPoint = targetVehicle
      ? new THREE.Vector3(targetVehicle.pos.x, 0.9, targetVehicle.pos.z)
      : new THREE.Vector3(player.pos.x, player.pos.y + 1.1, player.pos.z);
    const dir = targetPoint.clone().sub(from).normalize();
    const spread = (1 - accuracy) * 0.09 + 0.012;
    const shotDir = spreadDirection(dir, spread);
    const endPoint = from.clone().addScaledVector(shotDir, range);

    // static occlusion
    const wall = game.collision.raycast3D(from.x, from.y, from.z, shotDir.x, shotDir.y, shotDir.z, range);
    let impact = endPoint;
    let hasLosToPlayer = true;
    if (wall) {
      impact = new THREE.Vector3(wall.x, wall.y, wall.z);
      if (wall.dist < from.distanceTo(targetPoint) - 0.5) hasLosToPlayer = false;
    }

    game.effects.spawnTracer(from.x, from.y, from.z, impact.x, impact.y, impact.z, 0xffc66d);
    game.effects.spawnMuzzleFlash(from.x, from.y, from.z, shotDir.x, shotDir.y, shotDir.z);
    game.audio?.play(opts.sound || 'pistol', { volume: clamp(0.5 - from.distanceTo(player.pos) / 280, 0.08, 0.45) });

    // Hit resolution
    let hit = false;
    if (hasLosToPlayer) {
      const chest = new THREE.Vector3(player.pos.x, player.pos.y + 1.1, player.pos.z);
      const head = new THREE.Vector3(player.pos.x, player.pos.y + 1.62, player.pos.z);
      const tChest = raySphere(from.x, from.y, from.z, shotDir.x, shotDir.y, shotDir.z, chest.x, chest.y, chest.z, 0.42);
      const tHead = raySphere(from.x, from.y, from.z, shotDir.x, shotDir.y, shotDir.z, head.x, head.y, head.z, 0.2);
      let hitT = tChest;
      let headshot = false;
      if (tHead >= 0 && (hitT < 0 || tHead < hitT)) { hitT = tHead; headshot = true; }
      if (targetVehicle) {
        const tCar = raySphere(from.x, from.y, from.z, shotDir.x, shotDir.y, shotDir.z, targetVehicle.pos.x, 0.85, targetVehicle.pos.z, 1.5);
        if (tCar >= 0 && (hitT < 0 || tCar < hitT)) {
          hitT = tCar;
          hit = true;
          targetVehicle.damage(damage * 1.2, { source: 'cop' });
          game.effects.spawnImpact(from.x + shotDir.x * tCar, from.y + shotDir.y * tCar, from.z + shotDir.z * tCar, null, 4);
          if (Math.random() < 0.3) player.takeDamage(damage * 0.4, { attacker: shooter });
        }
      }
      if (!hit && hitT >= 0) {
        hit = true;
        player.takeDamage(damage * (headshot ? 1.9 : 1), { attacker: shooter });
      }
      if (hit) {
        impact = from.clone().addScaledVector(shotDir, Math.min(hitT, range));
        game.effects.spawnImpact(impact.x, impact.y, impact.z, null, 3);
      }
    }
    return hit;
  }

  /** Explosion damage to nearby entities (vehicles, peds, player). */
  explosionDamage(x, y, z, radius = 7, maxDamage = 90, source = {}) {
    const game = this.game;
    const player = game.player;
    if (!player) return;
    // The vehicle explosion path ejects the driver first and applies its own controlled
    // damage; skip the generic player blast so a blown-up car is survivable.
    if (!source.skipPlayer) {
      if (player.inVehicle) {
        const v = player.inVehicle;
        const d = Math.hypot(v.pos.x - x, v.pos.z - z);
        if (d < radius) v.damage(maxDamage * (1 - d / radius) * 1.2, source);
      } else {
        const d = Math.hypot(player.pos.x - x, player.pos.z - z);
        if (d < radius) player.takeDamage(maxDamage * (1 - d / radius), { explosion: true });
      }
    }
    for (const ped of game.peds?.list || []) {
      if (!ped.alive) continue;
      const d = Math.hypot(ped.pos.x - x, ped.pos.z - z);
      if (d < radius) ped.takeDamage(maxDamage * (1 - d / radius) * 1.4, source);
    }
    for (const prop of game.streetProps?.props || []) {
      if (!prop.alive) continue;
      const d = Math.hypot(prop.x - x, prop.z - z);
      if (d < radius) game.streetProps.destroyProp(prop, { x: prop.x - x, z: prop.z - z }, { player: source.player === true });
    }
    for (const cop of game.wanted?.cops || []) {
      if (!cop.alive) continue;
      const d = Math.hypot(cop.pos.x - x, cop.pos.z - z);
      if (d < radius) cop.takeDamage(maxDamage * (1 - d / radius) * 1.4, source);
    }
    for (const g of game.gangsters || []) {
      if (!g.alive) continue;
      const d = Math.hypot(g.pos.x - x, g.pos.z - z);
      if (d < radius) g.takeDamage(maxDamage * (1 - d / radius) * 1.4, source);
    }
    for (const v of game.vehicles || []) {
      if (v === source.vehicle) continue;
      if (v.destroyed) continue;
      const d = Math.hypot(v.pos.x - x, v.pos.z - z);
      if (d < radius && d > 0.01) v.damage(maxDamage * (1 - d / radius) * 1.1, source);
    }
    game.camera.shake(0.9, 0.7);
  }
}
