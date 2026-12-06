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
// v1.2 rebalance: challenging, but no longer a near-impossible 92 m / 9 s gauntlet.
// Break ~68 m of separation, stay hidden for 5 s, then survive a short search window
// between each star drop.
const EVADE_DISTANCE = 68;       // must be this far from every officer/cruiser
const EVADE_HOLD_TIME = 5;       // seconds continuously hidden before stars begin to cool
const EVADE_DECAY_RATE = 0.8;    // heat per second while evading
const STAR_SEARCH_WINDOW = 2.2;  // minimum seconds between each star drop (see update())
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
    this.evadeDistance = EVADE_DISTANCE;
    this.evadeHoldTime = EVADE_HOLD_TIME;
    this.evadeDecayRate = EVADE_DECAY_RATE;
    this.starSearchWindow = STAR_SEARCH_WINDOW;
    this.crimeCooldowns = new Map();
    this._t = 0;
    this._carShootCooldown = new Map();
    this._clearTimer = -1;
    this._lastUiLevel = -1;
    this._lastUiEvading = false;
    this._heliNoticeShown = false;
    this._heliRespawnCooldown = 0;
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
    this._heliRespawnCooldown = Math.max(0, this._heliRespawnCooldown - dt);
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
      this._updatePoliceLeaving(dt);
      if (this._clearTimer <= 0) this.clearPolice();
    } else if (this.copCars.length || this.cops.length || this.heli) {
      // Defensive cleanup in case a scheduled callback was lost (e.g. after a debug
      // fast-forward): never leave frozen police units in the world.
      this.clearPolice();
    }
  }

  /** Keep police moving/leaving while the wanted level is at zero and cleanup is pending. */
  _updatePoliceLeaving(dt) {
    const p = this.game.player;
    if (!p) return;
    for (const cop of [...this.cops]) {
      if (!cop.alive) continue;
      const dx = cop.pos.x - p.pos.x, dz = cop.pos.z - p.pos.z;
      const len = Math.hypot(dx, dz) || 1;
      cop.pos.x += (dx / len) * 6.5 * dt;
      cop.pos.z += (dz / len) * 6.5 * dt;
      cop.heading = Math.atan2(dx, dz);
      cop.mesh.position.copy(cop.pos);
      cop.mesh.rotation.y = cop.heading;
    }
    for (const car of [...this.copCars]) {
      if (car.destroyed) continue;
      const dx = car.pos.x - p.pos.x, dz = car.pos.z - p.pos.z;
      const want = Math.atan2(dx, dz);
      const err = angleDelta(car.heading, want);
      car.setControls({ throttle: 0.65, steer: clamp(err * 2.2, -1, 1), handbrake: false, boost: false });
      car.update(dt);
      car.setSiren(false);
      car.setHeadlights(false);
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
      if (cfg.heli && !this.heli && this._heliRespawnCooldown <= 0) this._spawnHeli();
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
    // Abandoned/deployed police cars must not keep driving themselves.
    if (car.deployed || !car.driver || car.driver.kind !== 'cop') {
      this._abandonCopCar(car);
      return;
    }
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

    // Stuck recovery: relocate to a clear road instead of visibly reversing back/forth.
    if (car.speedMps < 0.6) {
      car.stuckTime = (car.stuckTime || 0) + dt;
      if (car.stuckTime > 1.8) {
        const spot = this._roadSpawn(35, 95);
        if (spot) car.teleport(spot.x, spot.z, spot.heading);
        car.stuckTime = 0;
        car.reverseTime = 0;
      }
    } else {
      car.stuckTime = 0;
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
      this.game.audio?.play('car_door', { volume: 0.4 });
      this._abandonCopCar(car);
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

  /** Park an abandoned police car, detach it from the pursuit and stop all input. */
  _abandonCopCar(car) {
    if (!car) return;
    const i = this.copCars.indexOf(car);
    if (i >= 0) this.copCars.splice(i, 1);
    this._carShootCooldown.delete(car);
    car.ai = false;
    car.police = false;
    car.setSiren(false);
    car.setControls({ throttle: 0, steer: 0, handbrake: true, boost: false });
    car.throttleSmooth = 0;
    car.steerSmooth = 0;
    car.vf = 0;
    car.vel.x = 0;
    car.vel.z = 0;
    car.syncMesh(0);
  }

  _removeCopCar(car, keep = false) {
    const i = this.copCars.indexOf(car);
    if (i >= 0) this.copCars.splice(i, 1);
    this._carShootCooldown.delete(car);
    if (keep) {
      // The player is about to steal this car; leave the vehicle/mesh intact.
      this._abandonCopCar(car);
      return;
    }
    if (car.destroyed) return; // wreck cleanup is handled by the vehicle destruction path
    if (this.game.player?.inVehicle === car) {
      // The player stole it mid-pursuit; convert it into a normal car.
      this._abandonCopCar(car);
      car.setSiren(false);
      return;
    }
    car.clearDriver();
    car.ai = false;
    const gi = this.game.vehicles.indexOf(car);
    if (gi >= 0) this.game.vehicles.splice(gi, 1);
    car.dispose();
  }

  _labelTexture(text, color = '#ff2f7e') {
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 256, 64);
    ctx.font = 'bold 38px "Arial Black", Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.shadowColor = color; ctx.shadowBlur = 12;
    ctx.fillStyle = '#f4f7ff';
    ctx.fillText(text, 128, 34);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _spawnHeli() {
    // A proper police helicopter silhouette: fuselage + glazed cockpit, tapered tail boom,
    // tail fin/stabilisers, 4-blade main rotor, guarded tail rotor, skids, livery, nav lights.
    const group = new THREE.Group();
    group.name = 'police-helicopter';
    const dark = new THREE.MeshStandardMaterial({ color: 0x101826, roughness: 0.5, metalness: 0.45 });
    const blue = new THREE.MeshStandardMaterial({ color: 0x163b70, roughness: 0.42, metalness: 0.5 });
    const white = new THREE.MeshStandardMaterial({ color: 0xd9e4f2, roughness: 0.52, metalness: 0.25 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x112437, roughness: 0.08, metalness: 0.9, transparent: true, opacity: 0.72 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x313a48, roughness: 0.45, metalness: 0.75 });

    // Main body: rounded fuselage with a white upper panel and blue belly.
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.92, 2.9, 7, 16), dark);
    body.rotation.x = Math.PI / 2;
    body.position.y = 0.1;
    body.name = 'heli-fuselage';
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.28, 2.5), white);
    roof.position.set(0, 0.82, 0.1);
    const belly = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.32, 2.5), white);
    belly.position.set(0, -0.72, 0.05);
    const stripeL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.28, 2.9), blue);
    stripeL.position.set(-0.92, 0.12, 0.1);
    const stripeR = stripeL.clone(); stripeR.position.x = 0.92;

    // Glazed cockpit / nose.
    const cabin = new THREE.Mesh(new THREE.SphereGeometry(0.78, 18, 12), glass);
    cabin.scale.set(1.08, 0.92, 1.28);
    cabin.position.set(0, 0.25, 1.55);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.0, 14), blue);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, -0.08, 2.5);

    // Tail boom, fin, stabilisers.
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.34, 4.4, 10), dark);
    boom.rotation.x = Math.PI / 2;
    boom.position.set(0, 0.18, -3.2);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.45, 0.9), blue);
    fin.position.set(0, 0.8, -5.15);
    const endPlate = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.08, 0.58), dark);
    endPlate.position.set(0, 0.34, -4.55);
    const tailRotor = new THREE.Group();
    // Two full-width tail blades centred exactly on the tail-rotor shaft.
    for (let i = 0; i < 2; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.7, 0.12), metal);
      blade.rotation.x = i * Math.PI / 2;
      tailRotor.add(blade);
    }
    const tailHub = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.2, 10), metal);
    tailHub.rotation.z = Math.PI / 2;
    tailRotor.add(tailHub);
    tailRotor.position.set(0.22, 0.92, -4.98);

    // Main rotor: mast, hub, four blades and a translucent spin disc.
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 0.55, 8), metal);
    mast.position.set(0, 1.08, 0.15);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.18, 10), metal);
    hub.position.set(0, 1.42, 0.15);
    const rotor = new THREE.Group();
    rotor.position.set(0, 1.43, 0.15);
    // Two full-width blades pass through the hub at exactly (0, 0, 0), so the
    // visual cross can never be off-centre from the mast.
    for (let i = 0; i < 2; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 9.4), metal);
      blade.rotation.y = i * Math.PI / 2;
      rotor.add(blade);
    }
    const rotorHub = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.22, 12), metal);
    rotorHub.position.y = 0.02;
    rotor.add(rotorHub);
    const spinDisc = new THREE.Mesh(
      new THREE.CircleGeometry(9.4, 32),
      new THREE.MeshBasicMaterial({ color: 0x9fb8d8, transparent: true, opacity: 0.055, side: THREE.DoubleSide, depthWrite: false }),
    );
    spinDisc.rotation.x = -Math.PI / 2;
    spinDisc.position.set(0, 1.395, 0.15);

    // Skids + struts.
    const skidMat = new THREE.MeshStandardMaterial({ color: 0x4a5566, roughness: 0.5, metalness: 0.7 });
    const skid1 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 3.3), skidMat); skid1.position.set(-0.92, -1.28, 0.3);
    const skid2 = skid1.clone(); skid2.position.x = 0.92;
    const strutGeo = new THREE.BoxGeometry(0.07, 0.72, 0.07);
    for (const sx of [-0.92, 0.92]) {
      for (const sz of [-0.7, 1.2]) {
        const strut = new THREE.Mesh(strutGeo, skidMat);
        strut.position.set(sx, -0.92, sz);
        strut.rotation.x = 0.18 * Math.sign(sz);
        group.add(strut);
      }
    }

    // Side livery labels.
    const labelTex = this._labelTexture('POLICE', '#37b7ff');
    for (const side of [-1, 1]) {
      const label = new THREE.Mesh(
        new THREE.PlaneGeometry(1.35, 0.34),
        new THREE.MeshBasicMaterial({ map: labelTex, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
      );
      label.position.set(side * 0.94, 0.16, 0.1);
      label.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      group.add(label);
    }

    // Under-nose searchlight.
    const lightHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.32, 10), metal);
    lightHousing.position.set(0, -0.42, 2.25);
    const lightLens = new THREE.Mesh(new THREE.CircleGeometry(0.16, 12), new THREE.MeshBasicMaterial({ color: 0xdff5ff }));
    lightLens.rotation.x = Math.PI / 2;
    lightLens.position.set(0, -0.59, 2.25);
    group.add(lightHousing, lightLens);

    // Nav lights.
    const navR = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2a4a }));
    navR.position.set(-1.0, 0.2, 0.1);
    const navG = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), new THREE.MeshBasicMaterial({ color: 0x39ff9e }));
    navG.position.set(1.0, 0.2, 0.1);
    group.add(navR, navG, body, roof, belly, stripeL, stripeR, cabin, nose, boom, fin, endPlate, mast, hub, spinDisc, skid1, skid2);
    group.add(rotor, tailRotor);

    // Spotlight + visible shaft.
    const light = new THREE.SpotLight(0xdff0ff, 0, 150, 0.32, 0.5, 1.2);
    light.position.set(0, -0.55, 2.25);
    const lightTarget = new THREE.Object3D();
    lightTarget.position.set(0, -50, 18);
    group.add(lightTarget);
    light.target = lightTarget;
    group.add(light);
    const shaftMat = new THREE.MeshBasicMaterial({
      color: 0xbfe4ff, transparent: true, opacity: 0.05,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const shaft = new THREE.Mesh(new THREE.ConeGeometry(7.5, 40, 20, 1, true), shaftMat);
    shaft.position.set(0, -20, 8);
    group.add(shaft);

    group.position.set(this.game.player.pos.x + 40, 34, this.game.player.pos.z + 40);
    group.scale.setScalar(1.18);
    this.game.entitiesGroup.add(group);
    this.heli = {
      group, rotor, tailRotor, light, lightTarget, shaft,
      angle: Math.random() * Math.PI * 2,
      rotorSpeed: 26,
      health: 360, maxHealth: 360, destroyed: false,
      navR, navG,
    };
    this.game.audio?.play('siren_ping', { volume: 0.5 });
    this.game.ui?.notify('POLICE HELICOPTER INBOUND', 'bad');
  }

  /** Player bullets can bring down the helicopter. */
  damageHeli(amount, source = {}) {
    const h = this.heli;
    if (!h || h.destroyed || amount <= 0) return false;
    h.health -= amount;
    this.game.effects?.spawnImpact(
      h.group.position.x + (Math.random() - 0.5) * 2,
      h.group.position.y + (Math.random() - 0.5) * 1.2,
      h.group.position.z + (Math.random() - 0.5) * 2,
      { x: 0, y: 1, z: 0 }, 8, 0xffc46b,
    );
    this.game.audio?.play('hit', { volume: 0.4 });
    if (h.health <= 0) this._destroyHeli(source);
    return true;
  }

  _destroyHeli(source = {}) {
    const h = this.heli;
    if (!h) return;
    h.destroyed = true;
    const pos = h.group.position;
    this.game.effects?.spawnExplosion(pos.x, pos.y, pos.z, { size: 5 });
    this.game.audio?.play('explosion', { volume: 0.85 });
    this.game.camera?.shake(0.8, 0.6);
    this.game.ui?.banner('AIR SUPPORT DOWN', 'POLICE HELICOPTER DESTROYED', 'THE SKY IS YOURS. FOR NOW.', 'pass', 4200);
    this.game.ui?.notify('POLICE HELICOPTER DESTROYED  +$750', 'good', 3000);
    this.game.addMoney(750, 'helicopter');
    this.game.stats.helisDown = (this.game.stats.helisDown || 0) + 1;
    this._removeHeli();
    this._heliRespawnCooldown = 28;
  }

  _updateHeli(dt) {
    const h = this.heli;
    if (!h) return;
    const p = this.game.player;
    h.angle += dt * 0.3;
    const radius = 36;
    const tx = p.pos.x + Math.cos(h.angle) * radius;
    const tz = p.pos.z + Math.sin(h.angle) * radius;
    const ty = 32 + Math.sin(this._t * 0.5) * 1.8;
    const prevX = h.group.position.x, prevZ = h.group.position.z;
    h.group.position.x = damp(h.group.position.x, tx, 1.2, dt);
    h.group.position.y = damp(h.group.position.y, ty, 1.0, dt);
    h.group.position.z = damp(h.group.position.z, tz, 1.2, dt);
    h.group.rotation.y = damp(h.group.rotation.y, Math.atan2(p.pos.x - h.group.position.x, p.pos.z - h.group.position.z), 2, dt);
    // bank into the turn so it reads as a helicopter, not a floating box
    const vx = h.group.position.x - prevX, vz = h.group.position.z - prevZ;
    const turn = (vx * Math.cos(h.group.rotation.y) - vz * Math.sin(h.group.rotation.y)) * 0.8;
    h.group.rotation.z = damp(h.group.rotation.z, clamp(turn, -0.22, 0.22), 3, dt);
    h.group.rotation.x = damp(h.group.rotation.x, 0.04 + Math.sin(this._t * 0.4) * 0.02, 2, dt);
    h.rotor.rotation.y += h.rotorSpeed * dt;
    h.tailRotor.rotation.x += h.rotorSpeed * 1.6 * dt;
    h.light.intensity = 140 + Math.sin(this._t * 3) * 30;
    if (h.navR) h.navR.material.color.setHex(Math.floor(this._t * 2.5) % 2 === 0 ? 0xff2a4a : 0x5a1020);
    if (h.navG) h.navG.material.color.setHex(Math.floor(this._t * 2.5) % 2 === 1 ? 0x39ff9e : 0x0d4a30);
    h.lightTarget.position.set(0, -50, 16);
  }

  _removeHeli() {
    if (!this.heli) return;
    this.game.entitiesGroup.remove(this.heli.group);
    this.heli.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose?.();
      if (o.material) {
        o.material.map?.dispose?.();
        o.material.dispose?.();
      }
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
    this._heliRespawnCooldown = 0;
    this.clearPolice();
    this.game.ui?.setWanted(0, { evading: false });
  }

  dispose() {
    this.clearPolice();
  }
}
