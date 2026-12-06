// Wanted level + police response: heat, patrol cars, foot officers, helicopter, sirens, evasion.
import * as THREE from 'three';
import { Vehicle } from '../entities/vehicle.js';
import { Hostile } from '../entities/enemies.js';
import { clamp, angleDelta, damp } from '../core/utils.js';

const CRIME_POINTS = {
  gunfire: 0.25,
  assault: 1.8,
  murder: 2.6,
  cop_assault: 1.8,
  cop_kill: 4.2,
  car_jack: 2.0,
  vehicular_assault: 2.2,
  explosion: 2.8,
  vandalism: 1.4,
  mission_heat: 2.5,
};

const STAR_THRESHOLDS = [0, 1.5, 4.0, 7.5, 12.0, 17.0];

const RESPONSE = {
  1: { cars: 1, foot: 0, heli: false },
  2: { cars: 2, foot: 1, heli: false },
  3: { cars: 3, foot: 3, heli: false },
  4: { cars: 4, foot: 4, heli: true },
  5: { cars: 5, foot: 6, heli: true },
};

// Losing the cops is deliberately hard: you must genuinely break away and stay hidden.
const EVADE_DISTANCE = 92;       // must be this far from every officer/cruiser
const EVADE_HOLD_TIME = 9;       // seconds continuously hidden before stars begin to cool
const EVADE_DECAY_RATE = 0.55;   // heat per second while evading
const STAR_SEARCH_WINDOW = 5;    // minimum seconds between each star drop (see update())
const MAX_HEAT = 26;

export class WantedSystem {
  constructor(game) {
    this.game = game;
    this.heat = 0;
    this.level = 0;
    this.crimeTimer = 99;
    this.cops = [];
    this.copCars = [];
    this.heli = null;
    this.spawnTimer = 1.5;
    this.evadeTimer = 0;
    this.hiddenTime = 0;
    this.evading = false;
    this.starDropCooldown = 0;
    this.crimeCooldowns = new Map();
    this._t = 0;
    this._carShootCooldown = new Map();
    this._clearTimer = -1;
    this._lastUiLevel = -1;
    this._lastUiEvading = false;
    this._heliNoticeShown = false;
  }

  get starLevel() {
    let lvl = 0;
    for (let i = STAR_THRESHOLDS.length - 1; i >= 0; i--) {
      if (this.heat >= STAR_THRESHOLDS[i]) { lvl = i; break; }
    }
    return clamp(lvl, 0, 5);
  }

  setWanted(stars, { silent = false } = {}) {
    const s = clamp(Math.round(stars), 0, 5);
    this.heat = STAR_THRESHOLDS[s] + (s > 0 ? 0.1 : 0);
    this.crimeTimer = 0;
    this.hiddenTime = 0;
    this.evading = false;
    this.starDropCooldown = 0;
    this._refresh({ silent, force: true });
  }

  reportCrime(type, opts = {}) {
    const pts = opts.points ?? CRIME_POINTS[type] ?? 1;
    if (type === 'gunfire' && this.level === 0) {
      // gunshots only alert police if a cop is nearby; otherwise ignored until a real crime
      const nearCop = this._nearestCopDistance() < 50;
      if (!nearCop) return;
    }
    const now = this.game.time;
    const cd = this.crimeCooldowns.get(type) || 0;
    if (now < cd) {
      this.crimeTimer = 0;
      return;
    }
    this.crimeCooldowns.set(type, now + ({ gunfire: 0.9, assault: 0.6, vehicular_assault: 0.8 }[type] || 0.25));
    const before = this.level;
    this.heat = Math.min(MAX_HEAT, this.heat + pts);
    this.crimeTimer = 0;
    this.hiddenTime = 0;
    this.evading = false;
    this.starDropCooldown = 0;
    this._refresh({});
    if (this.level > before && !opts.quiet) {
      this.game.audio?.play('star_gain', { volume: 0.6 });
      this.game.ui?.wantedFlash();
    }
  }

  _refresh({ silent = false, force = false } = {}) {
    const newLevel = this.starLevel;
    if (newLevel === this.level && !force) return;
    const prev = this.level;
    this.level = newLevel;
    if (this.level > 0) {
      this.evading = false;
      this.evadeTimer = 0;
      this.hiddenTime = 0;
      this.game.audio?.startSiren();
      this.game.setMusicMood?.('chase');
      if (!silent && this.level > prev) {
        this.game.ui?.notify(
          this.level >= 4 ? 'POLICE AIR SUPPORT INBOUND' : this.level >= 3 ? 'POLICE RESPONSE ESCALATING' : 'POLICE ALERTED',
          this.level >= 3 ? 'bad' : 'warn',
        );
      }
      this.spawnTimer = Math.min(this.spawnTimer, 0.8);
    } else {
      this.game.audio?.stopSiren();
      this.game.setMusicMood?.('street');
      this.evading = false;
      this.evadeTimer = 0;
      this._scheduleClear();
    }
    if (this.level !== this._lastUiLevel) {
      this._lastUiLevel = this.level;
      this.game.ui?.setWanted(this.level, { evading: this.evading });
    }
  }

  update(dt) {
    this._t += dt;
    this.crimeTimer += dt;
    for (const [type, t] of this.crimeCooldowns) if (this.game.time > t) this.crimeCooldowns.delete(type);

    this.starDropCooldown = Math.max(0, this.starDropCooldown - dt);
    if (this.level > 0) {
      // Evasion: the player must create real distance and then stay out of sight for a while.
      const near = this._nearestCopDistance();
      if (near > EVADE_DISTANCE) {
        this.hiddenTime += dt;
        if (this.hiddenTime >= EVADE_HOLD_TIME) this.evading = true;
      } else {
        this.hiddenTime = 0;
        this.evading = false;
      }
      // Stars only cool while the player is genuinely evading: far from every unit AND
      // hidden long enough. Even then each star has a minimum search window.
      if (this.evading && this.crimeTimer > EVADE_HOLD_TIME && this.starDropCooldown <= 0) {
        const prevLevel = this.level;
        this.heat = Math.max(0, this.heat - dt * EVADE_DECAY_RATE);
        this._refresh({ silent: true });
        if (this.level < prevLevel) {
          this.starDropCooldown = STAR_SEARCH_WINDOW;
          this.game.ui?.notify('POLICE STILL SEARCHING — STAY HIDDEN', 'warn', 2200);
        }
      }
      if (this.level > 0) {
        this._updateResponse(dt);
      }
      this._updateSiren();
      if (this.level !== this._lastUiLevel || this.evading !== this._lastUiEvading) {
        this._lastUiLevel = this.level;
        this._lastUiEvading = this.evading;
        this.game.ui?.setWanted(this.level, { evading: this.evading });
      }
    } else if (this._clearTimer > 0) {
      this._clearTimer -= dt;
    }
  }

  _updateResponse(dt) {
    const cfg = RESPONSE[this.level] || RESPONSE[1];
    this.spawnTimer -= dt;
    const aliveCars = this.copCars.filter((c) => !c.destroyed);
    const aliveFoot = this.cops.filter((c) => c.alive);

    // clean dead/destroyed
    for (const car of [...this.copCars]) {
      if (car.destroyed) {
        this._removeCopCar(car);
      }
    }

    if (this.spawnTimer <= 0) {
      this.spawnTimer = 1.8 + Math.random() * 1.6;
      if (aliveCars.length < cfg.cars) this._spawnCopCar(2);
      else if (aliveFoot.length < cfg.foot) this._spawnFootCops(Math.min(2, cfg.foot - aliveFoot.length));
      if (cfg.heli && !this.heli) this._spawnHeli();
    }

    // update cop cars
    for (const car of [...this.copCars]) this._updateCopCar(car, dt);

    // update foot cops
    for (const cop of [...this.cops]) {
      if (!cop.alive) {
        this.game.schedule?.(8, () => {
          const i = this.cops.indexOf(cop);
          if (i >= 0) this.cops.splice(i, 1);
          cop.dispose();
        }, `cop-cleanup-${cop.id}`);
        const i = this.cops.indexOf(cop);
        if (i >= 0) this.cops.splice(i, 1);
        continue;
      }
      const d = Math.hypot(cop.pos.x - this.game.player.pos.x, cop.pos.z - this.game.player.pos.z);
      if (d > 300) { cop.dispose(); continue; }
      cop.update(dt);
    }

    if (this.heli) {
      if (!cfg.heli) { this._removeHeli(); }
      else this._updateHeli(dt);
    }
  }

  _nearestCopDistance() {
    const p = this.game.player;
    if (!p) return 999;
    let best = 999;
    for (const cop of this.cops) {
      if (!cop.alive) continue;
      best = Math.min(best, Math.hypot(cop.pos.x - p.pos.x, cop.pos.z - p.pos.z));
    }
    for (const car of this.copCars) {
      if (car.destroyed) continue;
      best = Math.min(best, Math.hypot(car.pos.x - p.pos.x, car.pos.z - p.pos.z));
    }
    return best;
  }

  _roadSpawn(minDist = 65, maxDist = 150) {
    const city = this.game.world.city;
    const p = this.game.player;
    const roads = city.mapData?.roads || [];
    if (roads.length) {
      for (let i = 0; i < 30; i++) {
        const r = roads[Math.floor(Math.random() * roads.length)];
        const t = 0.1 + Math.random() * 0.8;
        const x = r.x1 + (r.x2 - r.x1) * t;
        const z = r.z1 + (r.z2 - r.z1) * t;
        const d = Math.hypot(x - p.pos.x, z - p.pos.z);
        if (d < minDist || d > maxDist) continue;
        if (this.game.collision.isBlockedAt(x, z, 2.2)) continue;
        const heading = Math.atan2(r.x2 - r.x1, r.z2 - r.z1) + (Math.random() < 0.5 ? Math.PI : 0);
        return { x, z, heading };
      }
    }
    // fallback: ring around player
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = minDist + Math.random() * (maxDist - minDist);
      const x = p.pos.x + Math.cos(a) * d;
      const z = p.pos.z + Math.sin(a) * d;
      if (!this.game.collision.isBlockedAt(x, z, 2.2)) return { x, z, heading: a };
    }
    return null;
  }

  _spawnCopCar(copsInside = 2) {
    const spot = this._roadSpawn(70, 160);
    if (!spot) return null;
    const car = new Vehicle(this.game, {
      model: 'police', x: spot.x, z: spot.z, heading: spot.heading,
      police: true, ai: true,
    });
    car.setDriver({ kind: 'cop' });
    car.aiSpeed = 30;
    car.setSiren(true);
    car.copsInside = copsInside;
    car.deployed = false;
    car.copShootTimer = 1 + Math.random();
    car.stuckTime = 0;
    car.reverseTime = 0;
    this.copCars.push(car);
    this.game.vehicles.push(car);
    return car;
  }

  _spawnFootCops(count = 2, nearCar = null) {
    const p = this.game.player;
    let base = null;
    if (nearCar) base = { x: nearCar.pos.x, z: nearCar.pos.z };
    else base = this._roadSpawn(55, 110);
    if (!base) return;
    const wantedCount = Math.max(1, Math.min(3, count));
    for (let i = 0; i < wantedCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = nearCar ? 2.2 + Math.random() * 1.5 : 2 + Math.random() * 3;
      let x = base.x + Math.cos(a) * r;
      let z = base.z + Math.sin(a) * r;
      if (this.game.collision.isBlockedAt(x, z, 0.5)) { x = base.x; z = base.z; }
      const cop = new Hostile(this.game, {
        x, z, heading: Math.atan2(p.pos.x - x, p.pos.z - z),
        kind: 'cop', health: 85, accuracy: this.level >= 3 ? 0.5 : 0.36, damage: 9, weaponRange: 60,
      });
      this.cops.push(cop);
      this.game.gangsters = this.game.gangsters || [];
      if (this.cops.length > 8) {
        const old = this.cops.shift();
        old?.dispose();
      }
    }
  }

  _updateCopCar(car, dt) {
    const player = this.game.player;
    if (!player) return;
    const dx = player.pos.x - car.pos.x;
    const dz = player.pos.z - car.pos.z;
    const dist = Math.hypot(dx, dz);
    const target = player.inVehicle ? player.inVehicle : player;
    const want = Math.atan2(target.pos.x - car.pos.x, target.pos.z - car.pos.z);
    const err = angleDelta(car.heading, want);
    let steer = clamp(err * 2.6, -1, 1);
    let throttle = 0.85;
    let handbrake = false;
    const playerOnFoot = !player.inVehicle;

    if (playerOnFoot && dist < 26) throttle = 0.1;
    else if (dist < 12) throttle = -0.2;
    if (Math.abs(err) > 1.4) throttle = 0.15;

    // stuck recovery
    if (car.speedMps < 0.6) {
      car.stuckTime = (car.stuckTime || 0) + dt;
      if (car.stuckTime > 1.6) {
        car.reverseTime = 0.9;
        car.stuckTime = 0;
      }
    }
    if (car.reverseTime > 0) {
      car.reverseTime -= dt;
      throttle = -1;
      steer = -steer;
    }

    // pedestrian avoidance / player on foot: don't run over the player
    if (dist < 6) { throttle = -0.5; handbrake = true; }

    car.setControls({ throttle, steer, handbrake, boost: false });
    car.update(dt);
    car.setSiren(true);
    car.setHeadlights((this.game.world?.nightFactor || 0) > 0.4);

    // deploy officers on foot
    if (playerOnFoot && !car.deployed && dist < 26 && car.speedMps < 4.5) {
      car.deployed = true;
      car.clearDriver();
      this._spawnFootCops(2, car);
      car.ai = false;
      this.game.audio?.play('car_door', { volume: 0.4 });
      car.setSiren(false);
    }

    // shoot from the car when close
    if (!car.deployed && dist < 34) {
      const timer = (this._carShootCooldown.get(car) || 0) - dt;
      this._carShootCooldown.set(car, timer);
      if (timer <= 0) {
        this._carShootCooldown.set(car, 1.4 + Math.random());
        this.game.combat.enemyShoot(car, {
          damage: 7, accuracy: 0.26, range: 60, from: new THREE.Vector3(car.pos.x, 1.35, car.pos.z),
        });
      }
    }
  }

  _removeCopCar(car) {
    const i = this.copCars.indexOf(car);
    if (i >= 0) this.copCars.splice(i, 1);
    if (!car.destroyed) {
      car.clearDriver();
      car.ai = false;
    }
    this._carShootCooldown.delete(car);
  }

  _spawnHeli() {
    const group = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: 0x1e2430, roughness: 0.55, metalness: 0.4 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x2c4a66, roughness: 0.15, metalness: 0.8, transparent: true, opacity: 0.8 });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(1.1, 2.6, 4, 10), dark);
    body.rotation.x = Math.PI / 2;
    body.position.y = 0;
    const cockpit = new THREE.Mesh(new THREE.SphereGeometry(1.05, 12, 8), glass);
    cockpit.scale.set(1, 0.8, 1.3);
    cockpit.position.set(0, 0.35, 1.15);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 4.2), dark);
    tail.position.set(0, 0.2, -3.1);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.2, 1.1), dark);
    fin.position.set(0, 0.9, -3.9);
    const rotor = new THREE.Group();
    const blade = new THREE.Mesh(new THREE.BoxGeometry(11, 0.07, 0.34), new THREE.MeshStandardMaterial({ color: 0x2b2f3a, roughness: 0.6 }));
    const blade2 = blade.clone();
    blade2.rotation.y = Math.PI / 2;
    rotor.add(blade, blade2);
    rotor.position.y = 1.15;
    const tailRotor = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.8, 0.18), new THREE.MeshStandardMaterial({ color: 0x2b2f3a }));
    tailRotor.position.set(0.25, 0.55, -3.9);
    const skidMat = new THREE.MeshStandardMaterial({ color: 0x3a3f4a });
    const skid1 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 2.6), skidMat); skid1.position.set(-0.9, -1.2, 0.2);
    const skid2 = skid1.clone(); skid2.position.x = 0.9;
    group.add(body, cockpit, tail, fin, rotor, tailRotor, skid1, skid2);

    // spotlight
    const light = new THREE.SpotLight(0xdff0ff, 0, 140, 0.3, 0.5, 1.2);
    light.position.set(0, -0.7, 1.2);
    const lightTarget = new THREE.Object3D();
    lightTarget.position.set(0, -60, 14);
    group.add(lightTarget);
    light.target = lightTarget;
    group.add(light);
    // visible light shaft
    const shaftMat = new THREE.MeshBasicMaterial({
      color: 0xbfe4ff, transparent: true, opacity: 0.055,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const shaft = new THREE.Mesh(new THREE.ConeGeometry(7, 34, 18, 1, true), shaftMat);
    shaft.position.set(0, -17, 6);
    group.add(shaft);

    group.position.set(this.game.player.pos.x + 40, 45, this.game.player.pos.z + 40);
    this.game.entitiesGroup.add(group);
    this.heli = {
      group, rotor, tailRotor, light, lightTarget, angle: Math.random() * Math.PI * 2,
      rotorSpeed: 26,
    };
    this.game.audio?.play('siren_ping', { volume: 0.5 });
    this.game.ui?.notify('POLICE HELICOPTER INBOUND', 'bad');
  }

  _updateHeli(dt) {
    const h = this.heli;
    if (!h) return;
    const p = this.game.player;
    h.angle += dt * 0.32;
    const radius = 42;
    const tx = p.pos.x + Math.cos(h.angle) * radius;
    const tz = p.pos.z + Math.sin(h.angle) * radius;
    const ty = 44 + Math.sin(this._t * 0.5) * 2;
    h.group.position.x = damp(h.group.position.x, tx, 1.2, dt);
    h.group.position.y = damp(h.group.position.y, ty, 1.0, dt);
    h.group.position.z = damp(h.group.position.z, tz, 1.2, dt);
    h.group.rotation.y = damp(h.group.rotation.y, Math.atan2(p.pos.x - h.group.position.x, p.pos.z - h.group.position.z), 2, dt);
    h.rotor.rotation.y += h.rotorSpeed * dt;
    h.tailRotor.rotation.x += h.rotorSpeed * 1.6 * dt;
    h.light.intensity = 140 + Math.sin(this._t * 3) * 30;
    // make the visible shaft follow tilt a bit
    h.lightTarget.position.set(0, -60, 18);
  }

  _removeHeli() {
    if (!this.heli) return;
    this.game.entitiesGroup.remove(this.heli.group);
    this.heli.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose?.();
      if (o.material) o.material.dispose?.();
    });
    this.heli = null;
  }

  _updateSiren() {
    if (this.level <= 0) return;
    const p = this.game.player;
    let nearest = null;
    let best = 999;
    for (const car of this.copCars) {
      if (car.destroyed) continue;
      const d = Math.hypot(car.pos.x - p.pos.x, car.pos.z - p.pos.z);
      if (d < best) { best = d; nearest = car; }
    }
    if (!nearest) {
      this.game.audio?.updateSiren(0, 0);
      return;
    }
    const dx = nearest.pos.x - p.pos.x;
    const dist01 = clamp(1 - best / 160, 0, 1);
    // pan based on camera-relative right vector
    const cam = this.game.camera.camera;
    const rightX = Math.cos(this.game.camera.yaw), rightZ = -Math.sin(this.game.camera.yaw);
    const len = Math.max(0.001, Math.hypot(dx, nearest.pos.z - p.pos.z));
    const pan = clamp(((dx / len) * rightX + ((nearest.pos.z - p.pos.z) / len) * rightZ) * 0.8, -1, 1);
    this.game.audio?.updateSiren(dist01, pan);
  }

  _scheduleClear() {
    if (this._clearTimer > 0) return;
    this._clearTimer = 3.5;
    const token = ++this._clearToken;
    this.game.schedule?.(3.5, () => {
      if (this._clearToken === token && this.level === 0) this.clearPolice();
    }, 'wanted-clear');
  }

  clearPolice() {
    for (const cop of [...this.cops]) {
      cop.dispose();
    }
    this.cops.length = 0;
    for (const car of [...this.copCars]) {
      const i = this.game.vehicles.indexOf(car);
      if (i >= 0) this.game.vehicles.splice(i, 1);
      car.dispose();
    }
    this.copCars.length = 0;
    this._removeHeli();
    this._carShootCooldown.clear();
    this.game.audio?.stopSiren();
  }

  clearAll() {
    this.heat = 0;
    this.level = 0;
    this.crimeTimer = 99;
    this.evadeTimer = 0;
    this.hiddenTime = 0;
    this.starDropCooldown = 0;
    this.evading = false;
    this._lastUiLevel = -1;
    this._lastUiEvading = false;
    this.clearPolice();
    this.game.ui?.setWanted(0, { evading: false });
  }

  dispose() {
    this.clearPolice();
  }
}
