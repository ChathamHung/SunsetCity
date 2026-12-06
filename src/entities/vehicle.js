// Arcade car physics + visuals integration. Cars face +Z in model space.
import * as THREE from 'three';
import { CAR_MODELS, buildCarMesh } from './carModels.js';
import { clamp, damp, angleDelta } from '../core/utils.js';

const FALLBACK_META = {
  label: 'Cruiser', length: 4.6, width: 1.9, height: 1.4,
  wheelBase: 2.8, wheelRadius: 0.36, maxSpeed: 48, accel: 14, handling: 2.1, mass: 1400,
  colors: ['#d8d2c6', '#9b4a62', '#2e6b74', '#caa85c'],
};

const MODEL_DEFAULTS = {
  stallion: { maxSpeed: 55, accel: 16, handling: 2.0 },
  comet: { maxSpeed: 62, accel: 19, handling: 2.4 },
  vice: { maxSpeed: 52, accel: 15, handling: 2.2 },
  cruiser: { maxSpeed: 46, accel: 13, handling: 2.1 },
  taxi: { maxSpeed: 45, accel: 13, handling: 2.0 },
  van: { maxSpeed: 38, accel: 10, handling: 1.6 },
  police: { maxSpeed: 58, accel: 17, handling: 2.25 },
  armored: { maxSpeed: 36, accel: 9, handling: 1.4 },
  pickup: { maxSpeed: 44, accel: 12, handling: 1.75 },
};

export function getModelMeta(name) {
  const src = CAR_MODELS?.[name] || {};
  const extra = MODEL_DEFAULTS[name] || {};
  return { ...FALLBACK_META, ...src, ...extra, name };
}

let nextVehicleId = 1;

export class Vehicle {
  constructor(game, {
    model = 'cruiser', x = 0, z = 0, heading = 0, color = null,
    police = false, mission = false, isPlayerCar = false, ai = false, health = null,
  } = {}) {
    this.id = nextVehicleId++;
    this.game = game;
    this.model = CAR_MODELS?.[model] ? model : 'cruiser';
    this.meta = getModelMeta(this.model);
    this.police = police;
    this.mission = mission;
    this.isPlayerCar = isPlayerCar;
    this.ai = ai;

    const palette = this.meta.colors || FALLBACK_META.colors;
    this.color = color || palette[Math.floor(Math.random() * palette.length)];

    this.pos = new THREE.Vector3(x, 0, z);
    this.heading = heading;
    this.vel = { x: 0, z: 0 };
    this.vf = 0; // forward speed cache (signed)
    this.speed = 0;
    this.steer = 0;
    this.wheelSpin = 0;
    this.throttleSmooth = 0;
    this.steerSmooth = 0;
    this.braking = false;
    this.boosting = false;
    // Road cars are deliberately tough: a handful of pistol rounds should not turn your
    // ride into a deathtrap. Armoured/mission vehicles are tougher still.
    this.health = health ?? (this.model === 'armored' ? 460 : this.police ? 300 : 240);
    this.maxHealth = this.health;
    this.destroyed = false;
    this.driver = null; // {kind:'player'|'cop'|'traffic'|'gang', entity}
    this.passenger = null;
    this.sirenOn = false;
    this.headlightsOn = false;
    this._policeFlashT = 0;
    this._explodeTimer = -1;
    this.collisionCooldown = 0;
    this.onExploded = null;
    this.hitFlash = 0;
    this.spawnProtect = 0.5;

    this.radius = Math.max(this.meta.width * 0.6, this.meta.length * 0.42);
    this.mass = this.meta.mass || 1400;
    this.maxSpeed = this.meta.maxSpeed || 48;
    this.accelRate = this.meta.accel || 14;
    this.handling = this.meta.handling || 2.1;

    this._buildVisuals();
  }

  _buildVisuals() {
    let mesh = null;
    try {
      mesh = buildCarMesh(this.model, { color: this.color, police: this.police });
    } catch (err) {
      console.error('buildCarMesh failed, using fallback', err);
    }
    if (!mesh) {
      mesh = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(this.meta.width, 0.7, this.meta.length),
        new THREE.MeshStandardMaterial({ color: this.color, roughness: 0.4, metalness: 0.5 }),
      );
      body.position.y = 0.6;
      mesh.add(body);
    }
    this.mesh = mesh;
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.y = this.heading;
    if (this.game?.entitiesGroup) this.game.entitiesGroup.add(this.mesh);
    else if (this.game?.scene) this.game.scene.add(this.mesh);

    const ud = mesh.userData || {};
    this.wheels = ud.wheels || [];
    this.frontWheels = ud.frontWheels || [];
    this.steerPivots = ud.steerPivots || [];
    this.headlightMaterial = ud.headlightMaterial || ud.headlights?.[0]?.material || null;
    this.tailMaterial = ud.brakeMaterial || ud.brakeLights?.[0]?.material || null;
    this.policeLights = ud.policeLights || null;
    this.size = ud.size || { width: this.meta.width, length: this.meta.length, height: this.meta.height };
    this.wheelRadius = ud.wheelRadius || this.meta.wheelRadius || 0.36;
    this.wheelSpinMeshes = ud.spinMeshes || null;

    // one real spotlight for the player's car at night (cheap, no shadows)
    this.headlightSpot = new THREE.SpotLight(0xfff0cf, 0, 42, 0.52, 0.5, 1.4);
    this.headlightSpot.position.set(0, 1.0, this.size.length * 0.45);
    this.headlightSpot.castShadow = false;
    const target = new THREE.Object3D();
    target.position.set(0, 0.1, this.size.length * 0.45 + 24);
    this.mesh.add(target);
    this.headlightSpot.target = target;
    this.mesh.add(this.headlightSpot);
    this.headlightTarget = target;

    this._setHeadlightVisuals(false);
    this._setBrakeVisuals(false);
  }

  get group() { return this.mesh; }
  get isOccupied() { return !!this.driver; }

  setDriver(driver) { this.driver = driver; }
  clearDriver() { this.driver = null; }

  forward() { return { x: Math.sin(this.heading), z: Math.cos(this.heading) }; }
  right() { return { x: Math.cos(this.heading), z: -Math.sin(this.heading) }; }

  place(x, z, heading = this.heading) {
    this.pos.set(x, 0, z);
    this.heading = heading;
    this.vel.x = this.vel.z = 0;
    this.vf = 0;
    this.syncMesh(0);
  }

  setControls({ throttle = 0, steer = 0, handbrake = false, boost = false } = {}) {
    this.controls = { throttle, steer, handbrake, boost };
  }

  update(dt) {
    if (dt <= 0) return;
    this.spawnProtect = Math.max(0, this.spawnProtect - dt);
    this.collisionCooldown = Math.max(0, this.collisionCooldown - dt);
    this.hitFlash = Math.max(0, this.hitFlash - dt * 4);

    if (!this.destroyed) {
      this._physics(dt);
    } else {
      // wreck decays a little, still collides visually
      this.vel.x *= Math.max(0, 1 - 4 * dt);
      this.vel.z *= Math.max(0, 1 - 4 * dt);
      this.pos.x += this.vel.x * dt;
      this.pos.z += this.vel.z * dt;
    }

    this._syncVisuals(dt);
    this._updatePoliceLights(dt);
  }

  _physics(dt) {
    if (this.driver && this.driver.kind === 'player') {
      // controls already set by game from input
    }
    const c = this.controls || { throttle: 0, steer: 0, handbrake: false, boost: false };
    const throttle = clamp(c.throttle ?? 0, -1, 1);
    const steerInput = clamp(c.steer ?? 0, -1, 1);
    this.throttleSmooth = damp(this.throttleSmooth, throttle, 7, dt);
    this.steerSmooth = damp(this.steerSmooth, steerInput, 9, dt);
    this.braking = false;
    this.boosting = !!c.boost && Math.abs(this.vf) > 1;

    const fwd = this.forward();
    const right = this.right();
    let vf = this.vel.x * fwd.x + this.vel.z * fwd.z;
    let vs = this.vel.x * right.x + this.vel.z * right.z;

    const maxFwd = this.maxSpeed * (this.boosting ? 1.14 : 1);
    const maxRev = this.maxSpeed * 0.34;
    const boostAccel = this.boosting ? 1.45 : 1;
    const throttleSmoothed = this.throttleSmooth;

    if (throttleSmoothed > 0.02) {
      if (vf < -0.4) {
        // braking out of reverse
        vf += 26 * throttleSmoothed * dt;
        this.braking = true;
      } else {
        const power = this.accelRate * boostAccel * Math.max(0.08, 1 - Math.max(0, vf) / (maxFwd * 1.06));
        vf += power * throttleSmoothed * dt;
      }
    } else if (throttleSmoothed < -0.02) {
      if (vf > 0.4) {
        vf += 30 * throttleSmoothed * dt;
        this.braking = true;
      } else {
        vf += this.accelRate * 0.55 * throttleSmoothed * dt;
      }
    } else {
      // engine braking / rolling resistance
      vf -= vf * 1.15 * dt;
    }

    if (c.handbrake) {
      vf -= vf * 2.4 * dt;
      this.braking = true;
    }

    // Drag + grip
    const speedFactor = clamp(Math.abs(vf) / this.maxSpeed, 0, 1);
    vf -= vf * Math.abs(vf) * 0.00042 * dt * 60;
    vf = clamp(vf, -maxRev, maxFwd);
    const grip = c.handbrake ? 2.4 : 8.5 - speedFactor * 2.2;
    vs *= Math.exp(-grip * dt);

    // Steering (bicycle-ish)
    const speedRatio = clamp(Math.abs(vf) / this.maxSpeed, 0, 1);
    const maxSteer = (0.62 - speedRatio * 0.36) / Math.max(0.9, this.handling * 0.55);
    const steerAngle = this.steerSmooth * maxSteer;
    const yawRate = (vf / Math.max(1.6, this.meta.wheelBase || 2.8)) * Math.tan(steerAngle) * 1.15;
    this.heading += yawRate * dt;
    this.steer = steerAngle;

    this.vel.x = fwd.x * vf + right.x * vs;
    this.vel.z = fwd.z * vf + right.z * vs;

    // Integrate
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;

    // Static collisions
    const normals = [];
    const hit = this.game?.collision?.resolveCircle(this.pos, this.radius, {
      bounce: (nx, nz) => normals.push({ nx, nz }),
    });
    if (hit && normals.length) {
      let maxImpact = 0;
      for (const { nx, nz } of normals) {
        const vn = this.vel.x * nx + this.vel.z * nz;
        if (vn < 0) {
          maxImpact = Math.max(maxImpact, -vn);
          this.vel.x -= nx * vn * 1.32;
          this.vel.z -= nz * vn * 1.32;
        }
      }
      if (maxImpact > 3.2 && this.collisionCooldown <= 0) {
        this.collisionCooldown = 0.45;
        const dmg = clamp((maxImpact - 3) * 1.05, 1, 30);
        this.damage(dmg, { collision: true });
        this.game?.onVehicleCollision?.(this, maxImpact);
      } else if (maxImpact > 1) {
        this.vel.x *= 0.86;
        this.vel.z *= 0.86;
      }
    }

    // World bounds — soft barrier at the map edge
    const b = this.game?.world?.city?.bounds;
    if (b) {
      const pad = 8;
      if (this.pos.x < b.minX + pad) { this.pos.x = b.minX + pad; this.vel.x = Math.abs(this.vel.x) * 0.2; }
      if (this.pos.x > b.maxX - pad) { this.pos.x = b.maxX - pad; this.vel.x = -Math.abs(this.vel.x) * 0.2; }
      if (this.pos.z < b.minZ + pad) { this.pos.z = b.minZ + pad; this.vel.z = Math.abs(this.vel.z) * 0.2; }
      if (this.pos.z > b.maxZ - pad) { this.pos.z = b.maxZ - pad; this.vel.z = -Math.abs(this.vel.z) * 0.2; }
    }

    const fwd2 = this.forward();
    this.vf = this.vel.x * fwd2.x + this.vel.z * fwd2.z;
    this.speed = Math.abs(this.vf);

    // fuel? no. Auto-explode from health.
    if (this.health <= 0 && !this.destroyed) this.explode();
  }

  _syncVisuals(dt) {
    const speed = Number.isFinite(this.speed) ? this.speed : (Number.isFinite(this.vf) ? Math.abs(this.vf) : 0);
    this.mesh.position.set(this.pos.x, 0, this.pos.z);
    this.mesh.rotation.y = this.heading;
    // body roll / pitch (sanitised against any NaN state)
    const roll = Number.isFinite(this.mesh.rotation.z) ? this.mesh.rotation.z : 0;
    const pitch = Number.isFinite(this.mesh.rotation.x) ? this.mesh.rotation.x : 0;
    const steer = Number.isFinite(this.steerSmooth) ? this.steerSmooth : 0;
    let targetRoll = clamp(-steer * clamp(speed / 30, 0, 1) * 0.09, -0.1, 0.1);
    if (!Number.isFinite(targetRoll)) targetRoll = 0;
    const targetPitch = clamp((this.braking ? 1 : 0) * 0.03, 0, 0.05);
    this.mesh.rotation.z = damp(roll, targetRoll, 6, dt || 0.016);
    this.mesh.rotation.x = damp(pitch, targetPitch, 5, dt || 0.016);
    if (this.destroyed) {
      this.mesh.rotation.z = damp(this.mesh.rotation.z, 0.06, 2, dt || 0.016);
      this.mesh.rotation.x = damp(this.mesh.rotation.x, -0.03, 2, dt || 0.016);
    }

    this.wheelSpin += (this.vf / Math.max(0.2, this.wheelRadius)) * (dt || 0);
    for (const w of this.wheels) {
      if (!w) continue;
      w.rotation.x = this.wheelSpin;
    }
    if (this.wheelSpinMeshes) {
      for (const w of this.wheelSpinMeshes) if (w) w.rotation.x = this.wheelSpin;
    }
    for (const p of this.steerPivots) {
      if (p) p.rotation.y = this.steer * 0.9;
    }
    for (const p of this.frontWheels) {
      if (p && !this.steerPivots.includes(p)) p.rotation.y = this.steer * 0.9;
    }

    this._setBrakeVisuals(this.braking || this.destroyed);
    if (this.headlightSpot) {
      const night = this.game?.world?.nightFactor ?? 0;
      const want = this.headlightsOn ? 55 + night * 45 : 0;
      this.headlightSpot.intensity = damp(this.headlightSpot.intensity, want, 6, dt || 0.016);
    }
    this._setHeadlightVisuals(this.headlightsOn);

    if (this.hitFlash > 0) {
      const f = this.hitFlash * 0.1;
      this.mesh.position.x += (Math.random() - 0.5) * f;
      this.mesh.position.y += (Math.random() - 0.5) * f;
    }
  }

  _setHeadlightVisuals(on) {
    if (this.headlightMaterial) {
      this.headlightMaterial.emissiveIntensity = on ? 2.4 : 0.5;
      if (this.headlightMaterial.emissive) this.headlightMaterial.emissive.setHex(on ? 0xfff1c9 : 0x332a18);
    }
    if (this.mesh.userData?.headlights) {
      for (const h of this.mesh.userData.headlights) {
        if (h?.material && h.material !== this.headlightMaterial) {
          h.material.emissiveIntensity = on ? 2.4 : 0.5;
        }
      }
    }
  }

  _setBrakeVisuals(on) {
    if (!this.tailMaterial) return;
    this.tailMaterial.emissiveIntensity = on ? 2.6 : 0.8;
    if (this.tailMaterial.emissive) this.tailMaterial.emissive.setHex(on ? 0xff2200 : 0x62130c);
    const lists = [this.mesh.userData?.brakeLights, this.mesh.userData?.taillights];
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const b of list) {
        if (b?.material && b.material !== this.tailMaterial) {
          b.material.emissiveIntensity = on ? 2.6 : 0.8;
          if (b.material.emissive) b.material.emissive.setHex(on ? 0xff2200 : 0x62130c);
        }
      }
    }
  }

  setHeadlights(on) {
    this.headlightsOn = !!on;
    this._setHeadlightVisuals(this.headlightsOn);
  }

  setSiren(on) {
    this.sirenOn = !!on;
    this._updatePoliceLights(0);
  }

  _updatePoliceLights(dt) {
    if (!this.policeLights) return;
    if (!this.sirenOn) {
      this._applyPoliceLight(0.1, 0.1);
      return;
    }
    this._policeFlashT += dt;
    const phase = Math.floor(this._policeFlashT * 6) % 2;
    this._applyPoliceLight(phase === 0 ? 3.2 : 0.06, phase === 0 ? 0.06 : 3.2);
  }

  _applyPoliceLight(red, blue) {
    const pl = this.policeLights;
    const reds = pl.red ? (Array.isArray(pl.red) ? pl.red : [pl.red]) : [];
    const blues = pl.blue ? (Array.isArray(pl.blue) ? pl.blue : [pl.blue]) : [];
    for (const m of reds) {
      const mat = m.material || m;
      if (mat) {
        if (mat.emissiveIntensity !== undefined) mat.emissiveIntensity = red;
        if (mat.color && mat.emissive === undefined) mat.color.setHSL(0.0, 1, 0.12 + Math.min(0.5, red * 0.15));
      }
    }
    for (const m of blues) {
      const mat = m.material || m;
      if (mat) {
        if (mat.emissiveIntensity !== undefined) mat.emissiveIntensity = blue;
        if (mat.color && mat.emissive === undefined) mat.color.setHSL(0.62, 1, 0.12 + Math.min(0.5, blue * 0.15));
      }
    }
  }

  damage(amount, source = {}) {
    if (this.destroyed || amount <= 0) return;
    const mult = this.model === 'armored' ? 0.55 : 1;
    this.health -= amount * mult;
    this.hitFlash = 1;
    if (this.health <= 0) this.explode(source);
  }

  explode(source = {}) {
    if (this.destroyed) return;
    this.destroyed = true;
    this.health = 0;
    this.vel.x = this.vel.z = 0;
    this.icon = null;
    this.game?.onVehicleExploded?.(this, source);
  }

  /** Move the car to a location (used for traffic recycling). */
  teleport(x, z, heading) {
    this.pos.set(x, 0, z);
    this.heading = heading;
    this.vel.x = this.vel.z = 0;
    this.vf = 0;
    this.syncMesh(0);
  }

  syncMesh() {
    this._syncVisuals(0.016);
  }

  get speedMps() { return Math.abs(this.vf || 0); }
  get speedMph() { return Math.abs(this.vf || 0) * 2.23694; }

  dispose() {
    if (this._removed) return;
    this._removed = true;
    this.game?.entitiesGroup?.remove(this.mesh);
    this.mesh.traverse?.((o) => {
      // shared geometries/materials are cached by carModels; don't dispose blindly except local lights
    });
    if (this.headlightSpot) this.headlightSpot.dispose?.();
  }
}

export { angleDelta };
