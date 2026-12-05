// Mission flow: markers, objectives, mission vehicles, enemies, heat, rewards, finales.
import * as THREE from 'three';
import { MISSIONS } from '../data/missions.js';
import { Vehicle } from '../entities/vehicle.js';
import { Hostile } from '../entities/enemies.js';
import { clamp, dist, formatTime } from '../core/utils.js';

function makeIconTexture(symbol = '!', color = '#ffd34d') {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  ctx.save();
  ctx.translate(64, 64);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = 'rgba(8,5,14,0.82)';
  ctx.strokeStyle = color;
  ctx.lineWidth = 5;
  const s = 34;
  ctx.beginPath();
  ctx.roundRect ? ctx.roundRect(-s, -s, s * 2, s * 2, 8) : ctx.rect(-s, -s, s * 2, s * 2);
  ctx.fill(); ctx.stroke();
  ctx.restore();
  ctx.fillStyle = color;
  ctx.font = 'bold 72px "Arial Black", Arial';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(symbol, 64, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

class ObjectiveMarker {
  constructor(game, { color = 0xffd34d, icon = '!', iconColor = '#ffd34d' } = {}) {
    this.game = game;
    this.group = new THREE.Group();
    this.group.visible = false;
    game.scene.add(this.group);

    const ringMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(1.8, 2.35, 40), ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.06;
    this.group.add(this.ring);

    const innerMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    this.inner = new THREE.Mesh(new THREE.CircleGeometry(1.8, 32), innerMat);
    this.inner.rotation.x = -Math.PI / 2;
    this.inner.position.y = 0.05;
    this.group.add(this.inner);

    const beamMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.09, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.6, 18, 16, 1, true), beamMat);
    this.beam.position.y = 9;
    this.group.add(this.beam);

    this.icon = new THREE.Sprite(new THREE.SpriteMaterial({
      map: makeIconTexture(icon, iconColor), transparent: true, depthWrite: false,
    }));
    this.icon.scale.set(1.7, 1.7, 1);
    this.icon.position.y = 3.6;
    this.group.add(this.icon);
    this._t = Math.random() * 5;
    this.mat = ringMat;
  }

  setPosition(x, z, y = 0) { this.group.position.set(x, y, z); }
  show(x, z) { this.setPosition(x, z); this.group.visible = true; }
  hide() { this.group.visible = false; }

  update(dt) {
    if (!this.group.visible) return;
    this._t += dt;
    this.ring.scale.setScalar(1 + Math.sin(this._t * 2.5) * 0.06);
    this.mat.opacity = 0.6 + Math.sin(this._t * 3) * 0.25;
    this.beam.material.opacity = 0.055 + Math.sin(this._t * 2) * 0.025;
    this.icon.position.y = 3.6 + Math.sin(this._t * 2.2) * 0.18;
    this.ring.rotation.z += dt * 0.35;
  }

  dispose() {
    this.game.scene.remove(this.group);
    this.group.traverse((o) => {
      o.geometry?.dispose?.();
      if (o.material) { o.material.map?.dispose?.(); o.material.dispose?.(); }
    });
  }
}

export class MissionSystem {
  constructor(game) {
    this.game = game;
    this.active = null;
    this.completed = [];
    this.startMarker = new ObjectiveMarker(game, { color: 0xffd34d, icon: '!', iconColor: '#ffd34d' });
    this.targetMarker = new ObjectiveMarker(game, { color: 0x39f5d5, icon: 'â—†', iconColor: '#39f5d5' });
    this.startCooldown = 0;
    this.enemies = [];
    this.missionVehicle = null;
    this.packageObj = null;
    this._lastObjectiveText = '';
    this._lastTarget = null;
    this._startUiShown = false;
    this._markerTarget = null;
    this._refreshStartMarker();
  }

  setProgress(completedIds = []) {
    this.completed = [...completedIds];
    this._refreshStartMarker();
  }

  nextMission() {
    for (const m of MISSIONS) if (!this.completed.includes(m.id)) return m;
    return null;
  }

  get nextIndex() {
    const m = this.nextMission();
    return m ? MISSIONS.indexOf(m) : MISSIONS.length;
  }

  getHudInfo() {
    if (!this.active) return null;
    const { def, step, stepIndex } = this.active;
    const target = this.getTargetPosition();
    const p = this.game.player;
    let distance = null;
    if (target && p) distance = Math.hypot(target.x - p.pos.x, target.z - p.pos.z);
    return {
      title: def.title,
      objective: this._objectiveText(),
      distance,
      timer: this.active.stepTimer > 0 ? this.active.stepTimer : null,
      stepIndex,
      totalSteps: def.steps.length,
      contact: def.contact,
    };
  }

  _objectiveText() {
    const a = this.active;
    if (!a) return '';
    const step = a.step;
    if (!step) return '';
    let text = step.text || '';
    if (step.type === 'kill') {
      const total = step.count || a.enemiesTotal || 0;
      const left = this.enemies.filter((e) => e.alive).length;
      text += ` (${Math.max(0, total - left)}/${total})`;
    }
    return text;
  }

  _refreshStartMarker() {
    if (this.active) { this.startMarker.hide(); return; }
    const mission = this.nextMission();
    if (!mission) { this.startMarker.hide(); return; }
    const lm = this.game.world.city.landmarks?.[mission.startAt];
    if (!lm) { this.startMarker.hide(); return; }
    this.startMarker.show(lm.x, lm.z);
  }

  update(dt) {
    this.startCooldown = Math.max(0, this.startCooldown - dt);
    this.startMarker.update(dt);
    this.targetMarker.update(dt);

    if (this.active) {
      this._updateActive(dt);
      return;
    }
    this._refreshStartMarker();
    const mission = this.nextMission();
    if (!mission || this.startCooldown > 0) return;
    if (this.game.state !== 'playing' || this.game.player.dead) return;
    const lm = this.game.world.city.landmarks?.[mission.startAt];
    if (!lm) return;
    const p = this.game.player;
    const d = Math.hypot(p.pos.x - lm.x, p.pos.z - lm.z);
    if (d < 4.2) {
      this.startMission(mission);
    } else if (d < 22 && !this._startUiShown) {
      this._startUiShown = true;
      this.game.ui?.notify(`${mission.contact}: "${mission.summary}"`, 'warn');
    } else if (d > 30) {
      this._startUiShown = false;
    }
  }

  startMission(mission) {
    if (this.active) return;
    this.active = {
      def: mission,
      stepIndex: -1,
      step: null,
      stepTimer: 0,
      stepDuration: 0,
      enemies: [],
      enemiesTotal: 0,
      dialogueDone: false,
      packageTaken: false,
      startedAt: this.game.time,
      heatApplied: false,
    };
    this.enemies = [];
    this.missionVehicle = null;
    this.packageObj = null;
    this.startMarker.hide();
    this._startUiShown = true;
    this.game.audio?.play('mission_start', { volume: 0.6 });
    this.game.setMusicMood?.('chase');
    this.game.cinematicBars?.(true);
    this.game.ui?.setMission(this.getHudInfo());
    this.game.ui?.showDialogue(mission.intro || [], () => {});
    this._nextStep();
  }

  _nextStep() {
    const a = this.active;
    if (!a) return;
    a.stepIndex++;
    const def = a.def;
    if (a.stepIndex >= def.steps.length) {
      this.completeMission();
      return;
    }
    const step = def.steps[a.stepIndex];
    a.step = step;
    a.stepTimer = 0;
    a.stepDuration = 0;
    a.dialogueDone = false;

    const lm = this.game.world.city.landmarks?.[step.target];
    switch (step.type) {
      case 'dialogue': {
        this.targetMarker.hide();
        this.game.ui?.showDialogue(step.lines || [], () => { a.dialogueDone = true; });
        break;
      }
      case 'goto': {
        if (lm) this.targetMarker.show(lm.x, lm.z);
        if (step.timeLimit) { a.stepTimer = step.timeLimit; a.stepDuration = step.timeLimit; }
        break;
      }
      case 'steal': {
        this._spawnMissionVehicle(step, lm);
        if (this.missionVehicle) this.targetMarker.show(this.missionVehicle.pos.x, this.missionVehicle.pos.z);
        else this.targetMarker.hide();
        break;
      }
      case 'collect': {
        this._spawnPackage(lm);
        if (this.packageObj) this.targetMarker.show(this.packageObj.x, this.packageObj.z);
        break;
      }
      case 'kill': {
        this._spawnEnemies(step, lm);
        a.enemiesTotal = step.count || 0;
        if (lm) this.targetMarker.show(lm.x, lm.z);
        if (step.heat) this.game.wanted?.setWanted(step.heat);
        break;
      }
      case 'escape': {
        this.targetMarker.hide();
        if (step.heat) this.game.wanted?.setWanted(step.heat);
        break;
      }
      case 'survive': {
        a.stepTimer = step.duration || 60;
        a.stepDuration = a.stepTimer;
        a.waveTimer = 1.5;
        a.wavesSpawned = 0;
        a.waveCount = step.waves || Math.ceil((step.duration || 60) / 9);
        if (lm) this.targetMarker.show(lm.x, lm.z);
        if (step.heat) this.game.wanted?.setWanted(step.heat);
        break;
      }
      default: {
        a.stepTimer = step.duration || 1;
        a.stepDuration = a.stepTimer;
        break;
      }
    }
    this._lastObjectiveText = '';
    this.game.ui?.setMission(this.getHudInfo());
    this.game.ui?.notify(step.text || 'OBJECTIVE UPDATED', 'good');
    this.game.events.emit('missionStepStarted', { mission: a.def.id, step, index: a.stepIndex });
  }

  _spawnMissionVehicle(step, lm) {
    const spot = this._findOpenSpot(lm, 10, 2.6);
    const model = step.model || 'stallion';
    const vehicle = new Vehicle(this.game, {
      model,
      x: spot.x, z: spot.z,
      heading: lm?.heading ?? Math.random() * Math.PI * 2,
      color: step.color || null,
      mission: true,
    });
    vehicle.missionLabel = step.label || 'MISSION VEHICLE';
    this.missionVehicle = vehicle;
    this.game.vehicles.push(vehicle);
    this.game.events.emit('missionVehicleSpawned', vehicle);
    return vehicle;
  }

  _spawnPackage(lm) {
    // Offset the package a few metres from the destination marker so the pickup is a
    // deliberate second objective rather than instantly collected on arrival.
    const spot = this._findOpenSpot(lm || { x: this.game.player.pos.x, z: this.game.player.pos.z }, 7, 0.7);
    const x = spot.x ?? lm?.x ?? this.game.player.pos.x;
    const z = spot.z ?? lm?.z ?? this.game.player.pos.z;
    const group = new THREE.Group();
    const boxMat = new THREE.MeshStandardMaterial({ color: 0xe8b45a, emissive: 0x8a5a12, emissiveIntensity: 0.7, roughness: 0.5, metalness: 0.2 });
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.55, 0.5), boxMat);
    box.position.y = 0.6;
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.12, 0.54), new THREE.MeshBasicMaterial({ color: 0xffd34d }));
    band.position.y = 0.6;
    group.add(box, band);
    const glowTex = makeIconTexture('â—†', '#ffd34d');
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, opacity: 0.9, depthWrite: false }));
    sprite.scale.set(1.4, 1.4, 1);
    sprite.position.y = 1.6;
    group.add(sprite);
    group.position.set(x, 0, z);
    this.game.scene.add(group);
    this.packageObj = { group, x, z, taken: false, sprite };
  }

  _spawnEnemies(step, lm) {
    const count = step.count || 4;
    const center = lm || { x: this.game.player.pos.x, z: this.game.player.pos.z };
    for (let i = 0; i < count; i++) {
      const spot = this._findOpenSpot(center, 24, 0.8);
      const enemy = new Hostile(this.game, {
        x: spot.x, z: spot.z,
        heading: Math.atan2(center.x - spot.x, center.z - spot.z),
        kind: 'gang',
        health: 65 + i * 4,
        accuracy: 0.32 + i * 0.02,
        damage: 8,
        weaponRange: 45,
      });
      enemy.missionEnemy = true;
      this.enemies.push(enemy);
      this.game.gangsters.push(enemy);
    }
  }

  _findOpenSpot(center, radius, clearance = 1.5) {
    const c = center || { x: 0, z: 0 };
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 2 + Math.random() * radius;
      const x = c.x + Math.cos(a) * r;
      const z = c.z + Math.sin(a) * r;
      const b = this.game.world.city.bounds;
      if (x < b.minX + 6 || x > b.maxX - 6 || z < b.minZ + 6 || z > b.maxZ - 6) continue;
      if (this.game.world.city.isWater(x, z) && !this.game.world.city.isOnPier(x, z)) continue;
      if (this.game.collision.isBlockedAt(x, z, clearance)) continue;
      return { x, z };
    }
    return { x: c.x + (Math.random() - 0.5) * 4, z: c.z + 4 };
  }

  _updateActive(dt) {
    const a = this.active;
    if (!a) return;
    const game = this.game;
    const p = game.player;
    const step = a.step;
    if (!step) return;

    // Timed steps that FAIL when the clock runs out (deliveries, escapes with a limit).
    // Survival timers are handled in their own case and represent success when they hit 0.
    const timedFailStep = step.type === 'goto' || step.type === 'steal';
    if (timedFailStep && a.stepTimer > 0) {
      a.stepTimer = Math.max(0, a.stepTimer - dt);
      if (a.stepTimer <= 0) {
        const failText = a.def.failTimeText || 'You ran out of time.';
        this.failMission(failText);
        return;
      }
    }

    // mission vehicle destroyed?
    if (this.missionVehicle && this.missionVehicle.destroyed) {
      if (['steal', 'goto'].includes(step.type) && (step.requireMissionVehicle || step.type === 'steal' || stepIndexNeedsVehicle(a))) {
        this.failMission(a.def.failVehicleText || 'The mission vehicle was destroyed.');
        return;
      }
    }

    // update marker positions
    const tpos = this.getTargetPosition();
    if (tpos) {
      if (!this.targetMarker.group.visible && step.type !== 'escape' && step.type !== 'dialogue') this.targetMarker.show(tpos.x, tpos.z);
      else this.targetMarker.setPosition(tpos.x, tpos.z);
    }

    let done = false;
    switch (step.type) {
      case 'dialogue': {
        if (a.dialogueDone) done = true;
        break;
      }
      case 'goto': {
        if (!tpos) break;
        const d = Math.hypot(p.pos.x - tpos.x, p.pos.z - tpos.z);
        const inVeh = !!p.inVehicle;
        const inMissionVeh = p.inVehicle && p.inVehicle === this.missionVehicle;
        if (d < (step.radius || 4.5)) {
          if (step.requireMissionVehicle) done = !!inMissionVeh;
          else if (step.requireVehicle) done = inVeh;
          else done = true;
        }
        break;
      }
      case 'steal': {
        if (p.inVehicle === this.missionVehicle) {
          done = true;
          if (step.heat) game.wanted?.setWanted(step.heat);
          if (step.timeLimit) { a.stepTimer = step.timeLimit; a.stepDuration = step.timeLimit; }
          if (step.label) game.ui?.notify(`STOLEN: ${step.label}`, 'warn');
        }
        break;
      }
      case 'collect': {
        if (this.packageObj && !this.packageObj.taken) {
          const d = Math.hypot(p.pos.x - this.packageObj.x, p.pos.z - this.packageObj.z);
          if (d < 2.0) {
            this.packageObj.taken = true;
            game.scene.remove(this.packageObj.group);
            this.packageObj = null;
            game.audio?.play('pickup', { volume: 0.6 });
            game.ui?.notify('PACKAGE ACQUIRED', 'good');
            done = true;
          }
        } else if (!this.packageObj) done = true;
        break;
      }
      case 'kill': {
        const alive = this.enemies.filter((e) => e.alive);
        if (alive.length === 0) done = true;
        break;
      }
      case 'escape': {
        if (game.wanted && game.wanted.level === 0) done = true;
        break;
      }
      case 'survive': {
        a.stepTimer = Math.max(0, a.stepTimer - dt);
        this._updateSurvive(a, dt);
        if (a.stepTimer <= 0) done = true;
        break;
      }
      case 'wait': {
        a.stepTimer -= dt;
        if (a.stepTimer <= 0) done = true;
        break;
      }
      default:
        done = true;
    }

    // update HUD objective text if changed
    const hud = this.getHudInfo();
    game.ui?.setMission(hud);

    if (done) {
      if (this.packageObj) {
        game.scene.remove(this.packageObj.group);
        this.packageObj = null;
      }
      this._nextStep();
    }
  }

  _updateSurvive(a, dt) {
    a.waveTimer -= dt;
    const step = a.step;
    const alive = this.enemies.filter((e) => e.alive).length;
    if (a.waveTimer <= 0 && a.wavesSpawned < a.waveCount) {
      a.waveTimer = (step.duration / a.waveCount) * (0.8 + Math.random() * 0.4);
      a.wavesSpawned++;
      const p = this.game.player;
      const count = 2 + Math.floor(Math.random() * 2);
      for (let i = 0; i < count; i++) {
        if (alive + i >= 9) break;
        const spot = this._findOpenSpot({ x: p.pos.x, z: p.pos.z }, 32, 0.9);
        const enemy = new Hostile(this.game, {
          x: spot.x, z: spot.z,
          heading: Math.atan2(p.pos.x - spot.x, p.pos.z - spot.z),
          kind: 'gang',
          health: 60 + Math.random() * 25,
          accuracy: 0.3 + Math.random() * 0.16,
          damage: 7,
          weaponRange: 55,
        });
        enemy.missionEnemy = true;
        this.enemies.push(enemy);
        this.game.gangsters.push(enemy);
      }
      this.game.ui?.notify('HOSTILES INBOUND', 'bad');
    }
  }

  onGangKilled(enemy) {
    // counts are derived from the enemies array; this hook exists for stats/FX extensions
  }

  onPlayerEnteredVehicle(vehicle) {
    // used by mission step checks through player.inVehicle, nothing to do
  }

  getTargetPosition() {
    const a = this.active;
    if (!a) return null;
    const step = a.step;
    if (!step) return null;
    const city = this.game.world.city;
    if (step.type === 'steal' && this.missionVehicle) {
      return { x: this.missionVehicle.pos.x, z: this.missionVehicle.pos.z };
    }
    if (step.type === 'collect' && this.packageObj) return { x: this.packageObj.x, z: this.packageObj.z };
    if (step.type === 'kill') {
      const alive = this.enemies.find((e) => e.alive);
      if (alive) return { x: alive.pos.x, z: alive.pos.z };
      return null;
    }
    if (step.type === 'escape' || step.type === 'dialogue') return null;
    if (step.type === 'survive') {
      const lm = city.landmarks?.[step.target];
      return lm ? { x: lm.x, z: lm.z } : null;
    }
    if (step.type === 'goto') {
      const lm = city.landmarks?.[step.target];
      return lm ? { x: lm.x, z: lm.z } : null;
    }
    const lm = city.landmarks?.[step.target];
    return lm ? { x: lm.x, z: lm.z } : null;
  }

  _cleanupActors({ keepMissionVehicle = false } = {}) {
    for (const e of this.enemies) {
      if (e.alive) e.dispose();
    }
    this.enemies = [];
    if (this.packageObj) {
      this.game.scene.remove(this.packageObj.group);
      this.packageObj = null;
    }
    if (this.missionVehicle && !keepMissionVehicle) {
      const i = this.game.vehicles.indexOf(this.missionVehicle);
      if (i >= 0) this.game.vehicles.splice(i, 1);
      this.missionVehicle.dispose();
      this.missionVehicle = null;
    } else if (keepMissionVehicle) {
      this.missionVehicle = null;
    }
    this.targetMarker.hide();
  }

  completeMission() {
    const a = this.active;
    if (!a) return;
    const def = a.def;
    this.active = null;
    this._cleanupActors({ keepMissionVehicle: true });
    if (!this.completed.includes(def.id)) this.completed.push(def.id);
    this.game.stats.missionsCompleted = this.completed.length;
    this.game.addMoney(def.reward, 'mission');
    this.game.stats.lastMission = def.id;
    this.game.ui?.setMission(null);
    this.game.ui?.banner('MISSION PASSED', def.title, `+$${def.reward.toLocaleString()}`, 'pass');
    this.game.ui?.notify(def.successText || 'MISSION PASSED', 'good');
    this.game.audio?.play('mission_pass', { volume: 0.7 });
    this.game.setMusicMood?.('street');
    this.game.cinematicBars?.(false);
    this.game.saveGame?.('mission');
    this.startCooldown = 6;
    this.game.events.emit('missionCompleted', { id: def.id, reward: def.reward });
    if (def.finale) this.game.onFinale?.();
    this.game.schedule?.(3.5, () => this._refreshStartMarker(), 'mission-marker');
  }

  failMission(reason, opts = {}) {
    const a = this.active;
    if (!a) return;
    const def = a.def;
    this.active = null;
    this._cleanupActors();
    this.game.ui?.setMission(null);
    this.game.cinematicBars?.(false);
    this.startCooldown = 4;
    this.game.setMusicMood?.(this.game.wanted?.level > 0 ? 'chase' : 'street');
    this.game.audio?.play('mission_fail', { volume: 0.7 });
    if (!opts.silent) {
      this.game.ui?.banner('MISSION FAILED', def.title, reason || 'The city won this round.', 'fail');
      this.game.ui?.notify('MISSION FAILED â€” RETURN TO THE MARKER TO RETRY', 'bad');
    }
    this.game.events.emit('missionFailed', { id: def.id, reason });
    this.game.schedule?.(3.5, () => this._refreshStartMarker(), 'mission-marker');
  }
}

function stepIndexNeedsVehicle(a) {
  const step = a.step;
  if (!step) return false;
  if (step.requireMissionVehicle) return true;
  const next = a.def.steps[a.stepIndex + 1];
  return !!(next && next.requireMissionVehicle);
}
