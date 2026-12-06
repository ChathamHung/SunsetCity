// Third-person player: on-foot locomotion, jump, crouch, swimming, weapons, animation, vehicles.
import * as THREE from 'three';
import { buildPedMesh } from './carModels.js';
import { WEAPONS, WEAPON_ORDER } from '../data/weapons.js';
import { clamp, damp, angleLerp, TAU } from '../core/utils.js';

const WALK_SPEED = 4.2;
const SPRINT_SPEED = 7.6;
const CROUCH_SPEED = 2.1;
const SWIM_SPEED = 2.6;
const GRAVITY = 22;
const JUMP_VEL = 8.2;

export class Player {
  constructor(game, { x = 0, z = 0, heading = 0 } = {}) {
    this.game = game;
    this.pos = new THREE.Vector3(x, 0, z);
    this.heading = heading;
    this.vy = 0;
    this.onGround = true;
    this.crouching = false;
    this.sprinting = false;
    this.aiming = false;
    this.swimming = false;
    this.dead = false;
    this.inVehicle = null;
    this.health = 100;
    this.armor = 0;
    this.maxHealth = 100;
    this.lastDamageTime = -99;
    this.sinceDamage = 99;
    this.walkPhase = 0;
    this.moveSpeed = 0;
    this.weaponId = 'pistol';
    this.weapons = {};
    for (const id of WEAPON_ORDER) {
      const def = WEAPONS[id];
      this.weapons[id] = id === 'pistol'
        ? { owned: true, mag: def.magSize, reserve: def.startReserve }
        : { owned: false, mag: 0, reserve: 0 };
    }
    this.shootCooldown = 0;
    this.reloadTimer = 0;
    this.reloadDuration = 1.0;
    this.recoilKick = 0;
    this.knockX = 0;
    this.knockZ = 0;
    this.interaction = null;
    this._footstepT = 0;
    this._lastGrounded = true;
    this.standingOnVehicle = null;
    this._createMesh();
  }

  _createMesh() {
    let mesh;
    try {
      mesh = buildPedMesh({
        shirt: '#e8e2d5',
        pants: '#26314a',
        skin: '#b97c5d',
        hair: '#17120f',
        shoes: '#f4f1e8',
        female: false,
        scale: 1.0,
      });
    } catch (err) {
      console.error('buildPedMesh failed', err);
      mesh = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 1.0, 4, 8), new THREE.MeshStandardMaterial({ color: 0xe8e2d5 }));
      body.position.y = 0.95;
      mesh.add(body);
    }
    this.mesh = mesh;
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.y = this.heading;
    this.game.entitiesGroup.add(this.mesh);
    const ud = mesh.userData || {};
    this.limbs = ud.limbs || {};
    this.meshHeight = ud.height || 1.8;

    // simple weapon prop attached in front of the chest, shown while aiming / shooting
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x17171c, roughness: 0.35, metalness: 0.7 });
    this.weaponProp = new THREE.Group();
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.075, 0.36), gunMat);
    barrel.position.z = 0.12;
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.16, 0.09), gunMat);
    grip.position.set(0, -0.1, -0.02);
    this.weaponProp.add(barrel, grip);
    this.weaponProp.position.set(0.36, 1.4, 0.3);
    this.weaponProp.visible = false;
    this.mesh.add(this.weaponProp);
    this.weaponMats = [gunMat];

    // glowing aim dot above the player? no.
  }

  get isInVehicle() { return !!this.inVehicle; }
  get weapon() { return WEAPONS[this.weaponId]; }
  get weaponState() { return this.weapons[this.weaponId]; }

  setPosition(x, z, heading = this.heading) {
    this.pos.set(x, 0, z);
    this.heading = heading;
    this.vy = 0;
    this.onGround = true;
    this.standingOnVehicle = null;
    this.syncMesh(0.016);
  }

  get eyePosition() { return new THREE.Vector3(this.pos.x, this.pos.y + 1.55, this.pos.z); }

  update(dt, input) {
    this.sinceDamage += dt;
    this.shootCooldown = Math.max(0, this.shootCooldown - dt);
    this.recoilKick = Math.max(0, this.recoilKick - dt * 3);
    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) this.finishReload();
    }
    this.sinceDamage += 0;
    if (this.sinceDamage > 7 && this.health < this.maxHealth * 0.55 && !this.dead) {
      this.health = Math.min(this.maxHealth * 0.55, this.health + dt * 7.5);
    }
    if (this.dead) {
      this.syncMesh(dt);
      return;
    }
    if (this.inVehicle) {
      this.knockX = 0;
      this.knockZ = 0;
      this.syncMesh(dt);
      return;
    }

    // Vehicle-impact knockback decays quickly but keeps the player from being pinned under a car.
    if (this.knockX || this.knockZ) {
      this.pos.x += this.knockX * dt;
      this.pos.z += this.knockZ * dt;
      const decay = Math.exp(-7 * dt);
      this.knockX *= decay;
      this.knockZ *= decay;
      if (Math.hypot(this.knockX, this.knockZ) < 0.1) { this.knockX = 0; this.knockZ = 0; }
    }

    const camYaw = this.game.camera.yaw;
    const axes = input.moveAxes();
    const moving = axes.x !== 0 || axes.y !== 0;

    this.aiming = input.aimHeld() && !this.swimming;
    this.sprinting = input.sprintHeld() && moving && !this.aiming && !this.crouching;
    if (input.justPressed('KeyC')) this.crouching = !this.crouching;
    this.crouching = this.crouching && !this.aiming && !this.swimming;

    // camera-relative movement basis
    const fwd = { x: -Math.sin(camYaw), z: -Math.cos(camYaw) };
    const right = { x: Math.cos(camYaw), z: -Math.sin(camYaw) };
    let mx = fwd.x * axes.y + right.x * axes.x;
    let mz = fwd.z * axes.y + right.z * axes.x;
    const mlen = Math.hypot(mx, mz);
    if (mlen > 1e-4) { mx /= mlen; mz /= mlen; }

    const water = this.game.world.city.isWater(this.pos.x, this.pos.z);
    this.swimming = water && !this.game.world.city.isOnPier(this.pos.x, this.pos.z);

    let speed = this.crouching ? CROUCH_SPEED : this.sprinting ? SPRINT_SPEED : WALK_SPEED;
    if (this.aiming) speed *= 0.62;
    if (this.swimming) speed = SWIM_SPEED;
    if (this.game.state !== 'playing') speed = 0;

    const targetSpeed = moving ? speed : 0;
    this.moveSpeed = damp(this.moveSpeed, targetSpeed, 14, dt);
    const stepX = mx * this.moveSpeed * dt;
    const stepZ = mz * this.moveSpeed * dt;

    if (stepX || stepZ) {
      this.pos.x += stepX;
      this.pos.z += stepZ;

      // Facing: aim direction while aiming/shooting, movement direction otherwise.
      let wantHeading = Math.atan2(mx, mz);
      if (this.aiming) wantHeading = camYaw + Math.PI;
      this.heading = angleLerp(this.heading, wantHeading, clamp(dt * 12, 0, 1));
    } else if (this.aiming) {
      this.heading = angleLerp(this.heading, camYaw + Math.PI, clamp(dt * 10, 0, 1));
    }

    // Jump & gravity. Vehicles are valid roof platforms: sample the car underfoot and
    // land on its roof when falling onto it.
    const support = this.game.getVehicleSupport?.(this.pos.x, this.pos.z, this.pos.y, this);
    const groundY = support ? support.y : 0;
    this.standingOnVehicle = support ? support.vehicle : null;
    if (this.swimming) {
      this.pos.y = damp(this.pos.y, -0.55, 6, dt);
      this.vy = 0;
      this.onGround = true;
      this.standingOnVehicle = null;
      if (this.game.audio) { /* swimming ambience handled elsewhere */ }
    } else {
      if (input.justPressed('Space') || input.justPressed('virtualJump')) {
        if (this.onGround) {
          this.vy = JUMP_VEL;
          this.onGround = false;
          this.game.audio?.play('jump', { volume: 0.4 });
        }
      }
      this.vy -= GRAVITY * dt;
      this.pos.y += this.vy * dt;
      if (this.pos.y <= groundY && this.vy <= 0.001) {
        if (!this._lastGrounded && this.vy < -5) this.game.audio?.play('land', { volume: 0.5 });
        this.pos.y = groundY;
        this.vy = 0;
        this.onGround = true;
      } else {
        this.onGround = false;
        if (this.pos.y < 0) { this.pos.y = 0; this.vy = 0; this.onGround = true; }
      }
    }
    this._lastGrounded = this.onGround;

    // Static collision
    this.game.collision.resolveCircle(this.pos, 0.42);

    // World bounds
    const b = this.game.world.city.bounds;
    this.pos.x = clamp(this.pos.x, b.minX + 6, b.maxX - 6);
    this.pos.z = clamp(this.pos.z, b.minZ + 6, b.maxZ - 6);

    // Animation + footsteps
    this._animate(dt);
    if (this.moveSpeed > 0.4 && this.onGround && !this.swimming) {
      this._footstepT -= dt * this.moveSpeed;
      if (this._footstepT <= 0) {
        this._footstepT = 2.1;
        this.game.audio?.play('footstep', { volume: this.sprinting ? 0.26 : 0.16 });
      }
    }

    // Weapon input (on foot only)
    this._weaponInput(dt, input);
    this.weaponProp.visible = this.aiming && this.game.state === 'playing';
    this.weaponProp.rotation.x = this.aiming ? -0.02 : 0;
    this.syncMesh(dt);
  }

  _weaponInput(dt, input) {
    if (this.game.state !== 'playing') return;
    const def = this.weapon;
    const st = this.weaponState;

    // Weapon switching (number row maps to the weapon's slot)
    for (let i = 0; i < WEAPON_ORDER.length; i++) {
      if (input.justPressed(`Digit${i + 1}`)) this.trySwitchWeapon(WEAPON_ORDER[i]);
    }
    if (input.mouse.wheel) this.cycleWeapon(input.mouse.wheel > 0 ? 1 : -1);

    if (input.justPressed('KeyR')) this.startReload();

    const canFire = this.aiming || !def.auto;
    const trigger = def.auto ? input.fireHeld() : input.firePressed();
    if (trigger && this.game.state === 'playing') {
      if (this.reloadTimer > 0) return;
      if (st.mag <= 0) { this.startReload(); return; }
      if (this.shootCooldown <= 0) {
        this.fire();
      }
    }
  }

  /** Weapon handling while inside a vehicle (drive-by fire). */
  vehicleWeaponUpdate(dt, input) {
    if (this.game.state !== 'playing') return;
    const def = this.weapon;
    const st = this.weaponState;
    for (let i = 0; i < WEAPON_ORDER.length; i++) {
      if (input.justPressed(`Digit${i + 1}`)) this.trySwitchWeapon(WEAPON_ORDER[i]);
    }
    if (input.justPressed('KeyR')) this.startReload();
    const trigger = def.auto ? input.fireHeld() : input.firePressed();
    if (!trigger) return;
    if (this.reloadTimer > 0 || this.shootCooldown > 0) return;
    if (st.mag <= 0) { this.startReload(); return; }
    if (def.projectile) {
      this.game.ui?.notify('TOO CLOSE FOR EXPLOSIVES — USE A FIREARM IN VEHICLES', 'warn', 1800);
      return;
    }
    if (!this.game.cheats?.infiniteAmmo) st.mag--;
    this.shootCooldown = 60 / def.rpm;
    this.game.audio?.play(def.sound, { volume: 0.45, rate: def.soundRate || 1 });
    this.game.events.emit('weaponFired', { id: this.weaponId, mag: st.mag });
    this.game.combat.playerDriveByShoot(this, def);
    this.game.camera?.shake(0.1, 0.1);
    if (st.mag === 0) setTimeout(() => { if (this.weaponState.mag === 0 && this.reloadTimer <= 0) this.startReload(); }, 220);
  }

  /** Cycle through owned weapons (used by mouse wheel, mobile GUN button and gamepad). */
  cycleWeapon(direction = 1) {
    const owned = WEAPON_ORDER.filter((id) => this.weapons[id]?.owned);
    if (!owned.length) return this.weaponId;
    const idx = Math.max(0, owned.indexOf(this.weaponId));
    const next = owned[(idx + (direction >= 0 ? 1 : owned.length - 1)) % owned.length];
    this.trySwitchWeapon(next);
    return this.weaponId;
  }

  trySwitchWeapon(id) {
    if (!WEAPONS[id] || !this.weapons[id] || !this.weapons[id].owned) return;
    if (this.weaponId === id) return;
    this.weaponId = id;
    this.reloadTimer = 0;
    this.shootCooldown = 0.25;
    this.game.audio?.play('reload', { volume: 0.3 });
    this.game.events.emit('weaponChanged', id);
  }

  fire() {
    const def = this.weapon;
    const st = this.weaponState;
    if (st.mag <= 0) return;
    if (!this.game.cheats?.infiniteAmmo) st.mag--;
    this.shootCooldown = 60 / def.rpm;
    this.recoilKick = 1;
    this.game.events.emit('weaponFired', { id: this.weaponId, mag: st.mag });
    if (def.projectile === 'grenade') {
      this.game.projectiles?.spawnGrenade(this);
      this.game.audio?.play(def.sound || 'whoosh', { volume: 0.6, rate: def.soundRate || 1 });
      this.game.camera?.shake(def.recoil || 0.03, 0.15);
    } else {
      this.game.combat.playerShoot(this, def);
    }
    if (st.mag === 0) setTimeout(() => { if (this.weaponState.mag === 0 && this.reloadTimer <= 0) this.startReload(); }, 220);
    this.syncMesh(0.016);
  }

  startReload() {
    const def = this.weapon;
    const st = this.weaponState;
    if (this.reloadTimer > 0) return;
    if (st.mag >= def.magSize) return;
    if (st.reserve <= 0) { this.game.audio?.play('empty', { volume: 0.4 }); return; }
    this.reloadTimer = this.reloadDuration;
    this.game.audio?.play('reload', { volume: 0.5 });
    this.game.events.emit('reloadStarted', { duration: this.reloadDuration });
  }

  finishReload() {
    const def = this.weapon;
    const st = this.weaponState;
    const need = def.magSize - st.mag;
    const take = Math.min(need, this.game.cheats?.infiniteAmmo ? need : st.reserve);
    st.mag += take;
    if (!this.game.cheats?.infiniteAmmo) st.reserve -= take;
    this.reloadTimer = 0;
    this.game.events.emit('reloadFinished', { mag: st.mag, reserve: st.reserve });
  }

  giveWeapon(id, { mag = null, reserve = null } = {}) {
    const def = WEAPONS[id];
    if (!def) return;
    const st = this.weapons[id];
    st.owned = true;
    st.mag = mag ?? def.magSize;
    st.reserve = reserve ?? def.startReserve;
    this.weaponId = id;
    this.game.events.emit('weaponChanged', id);
  }

  refillAmmo() {
    for (const id of WEAPON_ORDER) {
      const def = WEAPONS[id];
      const st = this.weapons[id];
      if (!st.owned) continue;
      st.mag = def.magSize;
      st.reserve = def.reserveMax;
    }
    this.game.events.emit('weaponChanged', this.weaponId);
  }

  addAmmoToCurrent(count) {
    const def = this.weapon;
    const st = this.weaponState;
    st.reserve = Math.min(def.reserveMax, st.reserve + count);
    this.game.events.emit('weaponChanged', this.weaponId);
  }

  /** Apply damage. Returns true if the player died. */
  takeDamage(amount, source = {}) {
    if (this.dead || this.game.state !== 'playing') return false;
    if (this.game.cheats?.godMode) {
      const now = this.game.time || 0;
      if (now - (this.game._godNoticeTime || 0) > 6) {
        this.game._godNoticeTime = now;
        this.game.ui?.notify('GOD MODE — DAMAGE IGNORED', 'good', 1500);
      }
      return false;
    }
    const armorAbsorb = Math.min(this.armor, amount * 0.62);
    this.armor = Math.max(0, this.armor - armorAbsorb);
    const healthDamage = amount - armorAbsorb;
    this.health -= healthDamage;
    this.lastDamageTime = this.game.time;
    this.sinceDamage = 0;
    this.game.events.emit('playerDamaged', { amount, health: this.health, armor: this.armor, source });
    this.game.camera?.shake(0.35 + Math.min(0.8, healthDamage / 45), 0.35);
    if (this.health <= 0) {
      this.health = 0;
      this.die(source);
      return true;
    }
    return false;
  }

  heal(amount) {
    this.health = Math.min(this.maxHealth, this.health + amount);
    this.game.events.emit('playerHealed', { health: this.health });
  }

  addArmor(amount) {
    this.armor = Math.min(100, this.armor + amount);
    this.game.events.emit('armorChanged', { armor: this.armor });
  }

  die(source = {}) {
    if (this.dead) return;
    this.dead = true;
    this.health = 0;
    this.game.onPlayerDied?.(source);
  }

  _animate(dt) {
    const L = this.limbs || {};
    const speedRatio = clamp(this.moveSpeed / SPRINT_SPEED, 0, 1.4);
    this.walkPhase += dt * (2.2 + speedRatio * 7.5) * (this.moveSpeed > 0.15 ? 1 : 0);
    const swingAmt = this.swimming ? 0.45 : clamp(this.moveSpeed / WALK_SPEED, 0, 1.7) * (this.crouching ? 0.35 : 0.62);
    const phase = this.walkPhase;
    const bob = Math.abs(Math.sin(phase * 2)) * 0.035 * speedRatio;

    if (this.aiming) {
      if (L.rightArm) L.rightArm.rotation.x = damp(L.rightArm.rotation.x, -1.35, 16, dt);
      if (L.leftArm) L.leftArm.rotation.x = damp(L.leftArm.rotation.x, -1.2, 16, dt);
      if (L.rightArm) L.rightArm.rotation.z = damp(L.rightArm.rotation.z, 0.05, 12, dt);
      if (L.leftArm) L.leftArm.rotation.z = damp(L.leftArm.rotation.z, -0.15, 12, dt);
      if (L.leftLeg) L.leftLeg.rotation.x = damp(L.leftLeg.rotation.x, 0.12, 10, dt);
      if (L.rightLeg) L.rightLeg.rotation.x = damp(L.rightLeg.rotation.x, -0.12, 10, dt);
    } else {
      const legSwing = Math.sin(phase) * swingAmt;
      const armSwing = Math.sin(phase) * swingAmt * 0.8;
      if (L.leftLeg) L.leftLeg.rotation.x = legSwing;
      if (L.rightLeg) L.rightLeg.rotation.x = -legSwing;
      if (L.leftArm) { L.leftArm.rotation.x = -armSwing - (this.swimming ? 0.8 : 0); L.leftArm.rotation.z = 0.08; }
      if (L.rightArm) { L.rightArm.rotation.x = armSwing - (this.swimming ? 0.8 : 0); L.rightArm.rotation.z = -0.08; }
    }
    if (L.torso) {
      L.torso.rotation.y = this.aiming ? 0 : Math.sin(phase) * 0.04;
      L.torso.rotation.x = this.crouching ? 0.12 : (this.aiming ? 0.02 : 0);
    }
    if (L.head) L.head.rotation.x = this.aiming ? -0.08 : 0;

    this.mesh.position.y = this.pos.y + bob;
    if (this.aiming) this.mesh.rotation.y = this.heading;
  }

  syncMesh(dt = 0.016) {
    if (!this.mesh) return;
    this.mesh.visible = !this.inVehicle && !this.game?.hidePlayerMesh;
    this.mesh.position.set(this.pos.x, this.pos.y, this.pos.z);
    this.mesh.rotation.y = this.heading;
    if (this.crouching) this.mesh.scale.y = damp(this.mesh.scale.y, 0.82, 12, dt);
    else this.mesh.scale.y = damp(this.mesh.scale.y, 1, 12, dt);
  }

  setHidden(hidden) {
    this.mesh.visible = !hidden;
  }

  enterVehicle(vehicle) {
    this.inVehicle = vehicle;
    this.standingOnVehicle = null;
    vehicle.setDriver({ kind: 'player', entity: this });
    this.pos.set(vehicle.pos.x, 0, vehicle.pos.z);
    this.mesh.visible = false;
    this.crouching = false;
    this.moveSpeed = 0;
    this.game.audio?.startEngine();
    this.game.audio?.play('car_door', { volume: 0.5 });
    this.game.events.emit('enteredVehicle', vehicle);
  }

  exitVehicle(position) {
    const v = this.inVehicle;
    if (!v) return null;
    const exitPos = position || this.game.findVehicleExit(v);
    this.inVehicle = null;
    this.standingOnVehicle = null;
    if (v.driver && v.driver.entity === this) v.clearDriver();
    this.pos.set(exitPos.x, 0, exitPos.z);
    this.heading = v.heading;
    this.mesh.visible = true;
    this.game.audio?.stopEngine();
    this.game.audio?.play('car_door', { volume: 0.5 });
    this.game.collision.resolveCircle(this.pos, 0.42);
    this.game.events.emit('exitedVehicle', v);
    return v;
  }

  dispose() {
    this.game.entitiesGroup.remove(this.mesh);
  }
}
