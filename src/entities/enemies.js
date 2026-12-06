// Hostile NPCs: gangsters for missions and police officers on foot. Simple chase + shoot AI.
import * as THREE from 'three';
import { buildPedMesh } from './carModels.js';
import { clamp, damp, angleLerp } from '../core/utils.js';

let nextHostileId = 1;

export class Hostile {
  constructor(game, {
    x = 0, z = 0, heading = 0, kind = 'gang',
    health = 70, accuracy = 0.35, damage = 9, weaponRange = 55,
    shirt = null, pants = null,
  } = {}) {
    this.id = nextHostileId++;
    this.game = game;
    this.kind = kind;
    this.isHostile = true;
    this.pos = new THREE.Vector3(x, 0, z);
    this.heading = heading;
    this.health = health;
    this.maxHealth = health;
    this.alive = true;
    this.height = 1.8;
    this.accuracy = accuracy;
    this.damage = damage;
    this.weaponRange = weaponRange;
    this.state = 'idle';
    this.shootTimer = 0.6 + Math.random() * 1.2;
    this.shootInterval = kind === 'cop' ? 1.15 : 1.5;
    this.deadTimer = 0;
    this.hitFlash = 0;
    this.walkPhase = Math.random() * 8;
    this.strafeDir = Math.random() < 0.5 ? -1 : 1;
    this.strafeTimer = 1 + Math.random() * 2;
    this.lastKnown = { x, z };
    this.aimPose = false;

    let mesh;
    try {
      mesh = buildPedMesh(kind === 'cop'
        ? { shirt: '#25355a', pants: '#162036', skin: '#b97c5d', hair: '#20242c', shoes: '#0e0f14', vest: true, cop: true }
        : {
            shirt: shirt || (Math.random() < 0.5 ? '#2a1c24' : '#3a1f30'),
            pants: pants || '#1a1a22',
            skin: ['#8a5a3c', '#b97c5d', '#6f4630'][Math.floor(Math.random() * 3)],
            hair: '#17120f',
            shoes: '#141418',
            vest: true,
          });
    } catch (err) {
      console.error('hostile mesh failed', err);
      mesh = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 0.9, 4, 6), new THREE.MeshStandardMaterial({ color: 0x2a1c24 }));
      body.position.y = 0.9;
      mesh.add(body);
    }
    this.mesh = mesh;
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.y = heading;
    this.limbs = mesh.userData?.limbs || {};
    game.entitiesGroup.add(this.mesh);
    this._addWeaponProp();
  }

  _addWeaponProp() {
    const mat = new THREE.MeshStandardMaterial({ color: 0x15151a, roughness: 0.4, metalness: 0.5 });
    const gun = new THREE.Group();
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.34), mat);
    barrel.position.z = 0.14;
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.08), mat);
    grip.position.set(0, -0.08, 0);
    gun.add(barrel, grip);
    gun.position.set(0.22, 1.28, 0.28);
    this.mesh.add(gun);
    this.gunProp = gun;
    this._weaponMat = mat;
  }

  update(dt) {
    this.hitFlash = Math.max(0, this.hitFlash - dt * 3);
    if (!this.alive) {
      this.deadTimer += dt;
      this.mesh.rotation.z = damp(this.mesh.rotation.z, this._deathTilt ?? Math.PI / 2, 8, dt);
      this.mesh.position.y = damp(this.mesh.position.y, this._deathGroundY ?? 0.15, 8, dt);
      return;
    }
    const player = this.game.player;
    if (!player || player.dead) return;
    const dx = player.pos.x - this.pos.x;
    const dz = player.pos.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    this.lastKnown.x = player.pos.x;
    this.lastKnown.z = player.pos.z;
    this.shootTimer -= dt;
    this.strafeTimer -= dt;
    if (this.strafeTimer <= 0) {
      this.strafeTimer = 1.2 + Math.random() * 2;
      this.strafeDir = Math.random() < 0.5 ? -1 : 1;
    }

    const los = this.game.collision.lineOfSight(
      this.pos.x, 1.5, this.pos.z,
      player.pos.x, 1.2, player.pos.z,
    );
    const attackRange = this.weaponRange;
    const preferred = this.kind === 'cop' ? 16 : 13;
    const wantAim = dist < attackRange && los;

    let moveX = 0, moveZ = 0;
    if (dist > preferred + 3 || !los) {
      // chase (or circle last known position when no LOS and close)
      const nx = dx / (dist || 1), nz = dz / (dist || 1);
      moveX = nx; moveZ = nz;
    } else if (dist < preferred - 4) {
      const nx = dx / (dist || 1), nz = dz / (dist || 1);
      moveX = -nx; moveZ = -nz;
    } else {
      moveX = (-dz / (dist || 1)) * this.strafeDir;
      moveZ = (dx / (dist || 1)) * this.strafeDir;
    }

    const speed = this.kind === 'cop' ? 3.6 : 3.9;
    if (moveX || moveZ) {
      const ml = Math.hypot(moveX, moveZ);
      if (ml > 0.01) {
        moveX /= ml; moveZ /= ml;
        this.pos.x += moveX * speed * dt;
        this.pos.z += moveZ * speed * dt;
      }
    }
    this.game.collision.resolveCircle(this.pos, 0.38);
    const b = this.game.world.city.bounds;
    this.pos.x = clamp(this.pos.x, b.minX + 4, b.maxX - 4);
    this.pos.z = clamp(this.pos.z, b.minZ + 4, b.maxZ - 4);

    // face the player
    const aimYaw = Math.atan2(dx, dz);
    this.heading = angleLerp(this.heading, aimYaw, clamp(dt * (wantAim ? 9 : 5), 0, 1));
    this.aimPose = wantAim;

    // fire
    if (wantAim && this.shootTimer <= 0) {
      this.shootTimer = this.shootInterval * (0.75 + Math.random() * 0.5);
      this.game.combat.enemyShoot(this, {
        damage: this.damage,
        accuracy: this.accuracy,
        range: attackRange,
        sound: 'pistol',
      });
    }

    this._animate(dt, moveX !== 0 || moveZ !== 0);
  }

  _animate(dt, moving) {
    const L = this.limbs;
    this.walkPhase += dt * (moving ? 8.5 : 0);
    const swing = moving ? Math.sin(this.walkPhase) * 0.55 : 0;
    if (L.leftLeg) L.leftLeg.rotation.x = swing;
    if (L.rightLeg) L.rightLeg.rotation.x = -swing;
    if (this.aimPose) {
      if (L.rightArm) { L.rightArm.rotation.x = damp(L.rightArm.rotation.x, -1.4, 12, dt); L.rightArm.rotation.z = 0; }
      if (L.leftArm) { L.leftArm.rotation.x = damp(L.leftArm.rotation.x, -1.25, 12, dt); L.leftArm.rotation.z = -0.25; }
      if (this.gunProp) this.gunProp.visible = true;
    } else {
      if (L.leftArm) L.leftArm.rotation.x = -swing * 0.7;
      if (L.rightArm) L.rightArm.rotation.x = swing * 0.7;
      if (this.gunProp) this.gunProp.visible = false;
    }
    this.mesh.position.set(this.pos.x, 0, this.pos.z);
    this.mesh.rotation.y = this.heading;
    if (this.hitFlash > 0) this.mesh.position.x += (Math.random() - 0.5) * this.hitFlash * 0.08;
  }

  takeDamage(amount, source = {}) {
    if (!this.alive) return false;
    this.health -= amount;
    this.hitFlash = 1;
    if (!source.fromPlayer && Math.random() < 0.2) {
      this.state = 'hit';
    }
    if (this.health <= 0) {
      this.die(source);
      return true;
    }
    return false;
  }

  die(source = {}) {
    if (!this.alive) return;
    this.alive = false;
    this.deadTimer = 0;
    this._deathTilt = (Math.random() < 0.5 ? -1 : 1) * Math.PI / 2;
    this.mesh.rotation.set((Math.random() - 0.5) * 0.16, this.heading, this._deathTilt);
    this.mesh.position.y = 0.15;
    this._deathGroundY = 0.15;
    const limbs = this.limbs || {};
    const slack = () => (Math.random() - 0.5) * 0.7;
    if (limbs.leftArm) { limbs.leftArm.rotation.x = -1.15 + slack(); limbs.leftArm.rotation.z = -0.4; }
    if (limbs.rightArm) { limbs.rightArm.rotation.x = -1.0 + slack(); limbs.rightArm.rotation.z = 0.45; }
    if (limbs.leftLeg) { limbs.leftLeg.rotation.x = 0.25 + slack() * 0.4; limbs.leftLeg.rotation.z = -0.07; }
    if (limbs.rightLeg) { limbs.rightLeg.rotation.x = -0.2 + slack() * 0.4; limbs.rightLeg.rotation.z = 0.07; }
    if (this.gunProp) this.gunProp.visible = false;
    try {
      this.mesh.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(this.mesh);
      if (Number.isFinite(box.min.y)) this._deathGroundY = this.mesh.position.y + (0.045 - box.min.y);
      this.mesh.position.y = this._deathGroundY;
    } catch { /* fallback to the nominal height */ }
    if (source.fromPlayer) {
      this.game.pickups?.spawnCash(this.pos.x, this.pos.z, this.kind === 'cop' ? 45 : 60);
      if (Math.random() < 0.5) this.game.pickups?.spawnAmmo(this.pos.x + 0.6, this.pos.z, 12);
    }
    this.game.onHostileKilled?.(this, source);
    this.game.schedule?.(18, () => this.dispose());
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.game.entitiesGroup.remove(this.mesh);
    const lists = [this.game.gangsters, this.game.wanted?.cops];
    for (const list of lists) {
      if (!list) continue;
      const i = list.indexOf(this);
      if (i >= 0) list.splice(i, 1);
    }
  }
}
