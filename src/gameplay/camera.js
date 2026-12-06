// Third-person orbit camera with collision, aim shoulder cam, vehicle follow, shake and title flyover.
import * as THREE from 'three';
import { clamp, damp, angleDelta, dampAngle } from '../core/utils.js';

export class ThirdPersonCamera {
  constructor(game, engine) {
    this.game = game;
    this.engine = engine;
    this.camera = engine.camera;
    this.yaw = Math.PI;
    this.pitch = 0.17;
    this.distance = 5.0;
    this.aimBlend = 0;
    this.currentPos = new THREE.Vector3(0, 8, 12);
    this.lookTarget = new THREE.Vector3();
    this._desired = new THREE.Vector3();
    this._desiredTarget = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    this.shakeAmt = 0;
    this.shakeTime = 0;
    this.shakeDuration = 0;
    this.recoil = 0;
    this.lastMouseInput = 0;
    this.vehicleMode = false;
    this._initialized = false;
    this._titleT = 0;
    this._tempTarget = new THREE.Vector3();
    this._aimPoint = new THREE.Vector3();
    this._fov = 76;
    this._vehicleYaw = 0;
  }

  setYaw(yaw) { this.yaw = yaw; }

  addRecoil(amount) {
    this.recoil = Math.min(0.14, this.recoil + amount * 6);
  }

  shake(strength = 0.3, duration = 0.35) {
    if (this.game.settings && this.game.settings.shake === false) return;
    this.shakeAmt = Math.max(this.shakeAmt, strength);
    this.shakeDuration = Math.max(this.shakeDuration, duration);
    this.shakeTime = this.shakeDuration;
  }

  update(dt, input) {
    const player = this.game.player;
    const vehicle = player?.inVehicle;
    const settings = this.game.settings || {};
    const m = input?.mouse || { dx: 0, dy: 0 };

    if (this.game.state === 'photo') {
      this._updatePhoto(dt, input);
      return;
    }

    const sens = (settings.sensitivity ?? 1) * 0.0023;
    if (m.dx || m.dy) {
      this.yaw -= m.dx * sens;
      const invert = settings.invertY ? -1 : 1;
      this.pitch += m.dy * sens * invert;
      this.pitch = clamp(this.pitch, -1.15, 1.18);
      this.lastMouseInput = 0;
    } else {
      this.lastMouseInput += dt;
    }
    this.recoil = damp(this.recoil, 0, 8, dt);

    // auto align behind vehicle when driving and not looking around; never fight the
    // player while they are aiming a drive-by shot upward
    if (vehicle && !player?.aiming && this.lastMouseInput > 1.0 && vehicle.speedMps > 1.5) {
      const behind = vehicle.heading + Math.PI;
      this.yaw = dampAngle(this.yaw, behind, 2.2, dt);
      this.pitch = damp(this.pitch, 0.2, 1.5, dt);
    }

    const aiming = !!(player && player.aiming && this.game.state === 'playing');
    this.aimBlend = damp(this.aimBlend, aiming ? 1 : 0, 12, dt);

    const speed = vehicle ? vehicle.speedMps : 0;
    const baseDist = vehicle ? 8.2 : 5.0;
    const aimDist = vehicle ? 6.8 : 2.75;
    this.distance = vehicle ? baseDist + clamp(speed * 0.05, 0, 2.2) : baseDist;
    const dist = this.distance + (aimDist - this.distance) * this.aimBlend;

    let target = this._desiredTarget;
    if (vehicle) {
      const roll = Number.isFinite(vehicle.mesh.rotation.z) ? vehicle.mesh.rotation.z : 0;
      target.set(vehicle.pos.x, 1.35 + Math.abs(roll) * 0.2, vehicle.pos.z);
    } else if (player) {
      const crouch = player.crouching ? 0.32 : 0;
      target.set(player.pos.x, player.pos.y + 1.44 - crouch, player.pos.z);
    } else {
      target.set(0, 2, 0);
    }

    // over-the-shoulder aim offset
    if (this.aimBlend > 0.01) {
      const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
      target.x += rx * 0.66 * this.aimBlend;
      target.z += rz * 0.66 * this.aimBlend;
      target.y += 0.06 * this.aimBlend;
    }

    const pitch = this.pitch - this.recoil;
    const horiz = Math.cos(pitch) * dist;
    let camY = target.y + Math.sin(pitch) * dist + 0.36;
    if (this.aimBlend > 0.01 && player && !vehicle) {
      // Aim cam sits lower, close to the shoulder line so the crosshair is usable.
      const aimY = target.y + 0.52 + Math.sin(Math.max(0, pitch)) * 0.5;
      camY = camY + (aimY - camY) * this.aimBlend;
    }
    const desired = this._desired.set(
      target.x + Math.sin(this.yaw) * horiz,
      camY,
      target.z + Math.cos(this.yaw) * horiz,
    );
    if (desired.y < 0.5) desired.y = 0.5;

    // Crosshair-style look target while aiming: point far ahead of the player so the
    // screen-centre reticle aims where the camera faces, not at the player's back.
    let lookGoal = target;
    if (this.aimBlend > 0.01 && player) {
      // Aim forward along the view even while in a car, so the screen-centre reticle
      // and the drive-by hitscan ray agree (including when aiming up at the helicopter).
      const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
      const baseX = vehicle ? vehicle.pos.x : player.pos.x;
      const baseZ = vehicle ? vehicle.pos.z : player.pos.z;
      const baseY = vehicle ? (vehicle.pos.y || 0) + 1.15 : player.pos.y;
      const aimOffset = vehicle ? 0.1 : 1.25;
      const aimPoint = this._tempTarget.set(
        baseX + fx * 28,
        baseY + clamp(aimOffset + (0.17 - this.pitch) * 26, -2, 45),
        baseZ + fz * 28,
      );
      lookGoal = this._aimPoint || (this._aimPoint = new THREE.Vector3());
      lookGoal.copy(target).lerp(aimPoint, this.aimBlend);
    } else {
      lookGoal = target;
    }

    // collision: ray from target to desired
    const collision = this.game.collision;
    if (collision) {
      this._dir.set(desired.x - target.x, desired.y - target.y, desired.z - target.z);
      const len = this._dir.length();
      if (len > 0.01) {
        this._dir.multiplyScalar(1 / len);
        const hit = collision.raycast3D(target.x, target.y, target.z, this._dir.x, this._dir.y, this._dir.z, len - 0.25);
        if (hit && hit.dist < len) {
          const d = Math.max(0.9, hit.dist - 0.28);
          desired.set(target.x + this._dir.x * d, Math.max(0.45, target.y + this._dir.y * d), target.z + this._dir.z * d);
        }
      }
    }

    const lambda = vehicle ? 7.5 : (this.aimBlend > 0.2 ? 15 : 11);
    const desiredBad = !Number.isFinite(desired.x) || !Number.isFinite(desired.y) || !Number.isFinite(desired.z);
    const currentBad = !Number.isFinite(this.currentPos.x) || !Number.isFinite(this.currentPos.y) || !Number.isFinite(this.currentPos.z);
    if (!this._initialized || desiredBad || currentBad) {
      this.currentPos.copy(desired);
      this.lookTarget.copy(target);
      this._initialized = true;
      this.recoil = 0;
      if (desiredBad) {
        this.yaw = 0;
        this.pitch = 0.17;
        this.currentPos.set(target.x, target.y + 2, target.z + 6);
      }
    } else {
      this.currentPos.x = damp(this.currentPos.x, desired.x, lambda, dt);
      this.currentPos.y = damp(this.currentPos.y, desired.y, lambda, dt);
      this.currentPos.z = damp(this.currentPos.z, desired.z, lambda, dt);
    }

    // look target smoothing (higher while aiming so shots feel snappy)
    const tLambda = this.aimBlend > 0.3 ? 24 : 15;
    const lookBad = !Number.isFinite(this.lookTarget.x) || !Number.isFinite(this.lookTarget.y) || !Number.isFinite(this.lookTarget.z);
    if (lookBad) {
      this.lookTarget.copy(lookGoal);
    } else {
      this.lookTarget.x = damp(this.lookTarget.x, lookGoal.x, tLambda, dt);
      this.lookTarget.y = damp(this.lookTarget.y, lookGoal.y, tLambda, dt);
      this.lookTarget.z = damp(this.lookTarget.z, lookGoal.z, tLambda, dt);
    }

    // shake
    let sx = 0, sy = 0, sr = 0;
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      const f = this.shakeAmt * (this.shakeTime / Math.max(0.001, this.shakeDuration));
      sx = (Math.random() - 0.5) * f * 0.5;
      sy = (Math.random() - 0.5) * f * 0.5;
      sr = (Math.random() - 0.5) * f * 0.03;
      if (this.shakeTime <= 0) this.shakeAmt = 0;
    }

    this.camera.position.set(this.currentPos.x + sx, this.currentPos.y + sy, this.currentPos.z);
    const recoilTilt = -this.recoil * 0.28;
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.lookTarget);
    if (sr || recoilTilt) this.camera.rotateZ(sr + recoilTilt);

    // fov: base + speed boost, aim zoom / sniper scope
    const fovBase = settings.fov ?? 76;
    const speedZoom = vehicle ? clamp(speed / 55, 0, 1) * 5 : 0;
    let aimZoom = vehicle ? 6 : 15;
    if (!vehicle && player?.weapon?.scope && player.aiming) aimZoom = player.weapon.scopeZoom || 44;
    const fovWant = Math.max(20, fovBase + speedZoom - this.aimBlend * aimZoom);
    this._fov = damp(this._fov, fovWant, 8, dt);
    this.engine.setFov(this._fov);
  }

  _updatePhoto(dt, input) {
    const m = input?.mouse || { dx: 0, dy: 0 };
    const sens = (this.game.settings?.sensitivity ?? 1) * 0.002;
    this.yaw -= m.dx * sens;
    this.pitch = clamp(this.pitch + m.dy * sens, -0.9, 1.3);
    if (input?.mouse?.wheel) this.distance = clamp(this.distance + input.mouse.wheel * 1.2, 2, 30);
    const player = this.game.player;
    const target = this._desiredTarget.set(player.pos.x, player.pos.y + 1.5, player.pos.z);
    const horiz = Math.cos(this.pitch) * this.distance;
    this.camera.position.set(
      target.x + Math.sin(this.yaw) * horiz,
      Math.max(0.4, target.y + Math.sin(this.pitch) * this.distance),
      target.z + Math.cos(this.yaw) * horiz,
    );
    this.camera.lookAt(target);
    this.engine.setFov(this.game.settings?.fov ?? 76);
  }

  /** Cinematic camera used behind the title screen; slow orbit over the skyline. */
  updateTitle(dt) {
    this._titleT += dt;
    const t = this._titleT * 0.045;
    const target = this._desiredTarget.set(0, 24, -80);
    const radius = 260;
    const x = Math.sin(t) * radius;
    const z = -80 + Math.cos(t) * radius;
    const y = 92 + Math.sin(t * 1.7) * 16;
    const desired = this._desired.set(x, y, z);
    if (!this._initialized) { this.currentPos.copy(desired); this._initialized = true; this.camera.position.copy(desired); }
    else {
      this.currentPos.x = damp(this.currentPos.x, desired.x, 0.6, dt);
      this.currentPos.y = damp(this.currentPos.y, desired.y, 0.6, dt);
      this.currentPos.z = damp(this.currentPos.z, desired.z, 0.6, dt);
    }
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(target);
    this.engine.setFov(58);
    this.yaw = Math.PI + t;
    this.pitch = 0.1;
  }

  /** Snap instantly behind the target (used after respawn / vehicle entry). */
  snapBehind(heading = null) {
    const h = heading ?? this.game.player.heading;
    this.yaw = h + Math.PI;
    this.pitch = 0.19;
    this._initialized = false;
    this.lastMouseInput = 0;
  }

  dispose() {}
}
