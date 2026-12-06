// SUNSET CITY — game orchestrator: session flow, systems, input, HUD, save/load, debug API.
import * as THREE from 'three';
import { Engine } from './core/engine.js';
import { Input } from './core/input.js';
import { AudioSystem } from './core/audio.js';
import { SaveSystem, DEFAULT_SETTINGS } from './core/save.js';
import { World } from './world/world.js';
import { CollisionWorld } from './gameplay/collision.js';
import { Effects } from './gameplay/effects.js';
import { ThirdPersonCamera } from './gameplay/camera.js';
import { Combat } from './gameplay/combat.js';
import { Player } from './entities/player.js';
import { PedSystem } from './entities/peds.js';
import { TrafficSystem } from './entities/traffic.js';
import { WantedSystem } from './entities/wanted.js';
import { Pickups } from './gameplay/pickups.js';
import { ProjectileSystem } from './gameplay/projectiles.js';
import { InteractionMarkers } from './gameplay/interactionMarkers.js';
import { StreetProps } from './gameplay/streetProps.js';
import { MissionSystem } from './gameplay/missions.js';
import { UI } from './ui/ui.js';
import { WEAPONS, WEAPON_ORDER, GUN_SHOP } from './data/weapons.js';
import { MISSIONS, MISSION_BY_ID, LOADING_TIPS } from './data/missions.js';
import { formatMoney, clamp, damp, formatTime, RNG, createEventBus } from './core/utils.js';
import { GAME_VERSION, GAME_VERSION_LABEL } from './data/version.js';
import { Vehicle } from './entities/vehicle.js';

const SETTINGS_DEFAULTS = DEFAULT_SETTINGS;
const PARKED_MODELS = ['cruiser', 'stallion', 'comet', 'vice', 'taxi', 'van', 'pickup', 'cruiser'];

function defaultStats() {
  return {
    missionsCompleted: 0,
    pedsKilled: 0,
    copsKilled: 0,
    timesWasted: 0,
    crashes: 0,
    distanceDriven: 0,
    playTime: 0,
    tapesFound: 0,
    vehiclesStolen: 0,
    shotsFired: 0,
  };
}

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    const isMobile = (navigator.maxTouchPoints || 0) > 0 ||
      (window.matchMedia?.('(pointer: coarse)')?.matches === true) ||
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
    this._isMobileDevice = isMobile;
    this.settings = { ...SETTINGS_DEFAULTS, ...SaveSystem.loadSettings() };
    if (isMobile) {
      // One-time safety migration: phones previously defaulted to high/ultra with
      // 2048px shadows and MSAA, which can kill the WebGL context. Users can still pick
      // a higher tier manually afterwards.
      let migrated = false;
      try { migrated = localStorage.getItem('sunsetcity.mobileSafe.v1') === '1'; } catch { /* ignore */ }
      if (!migrated) {
        if (this.settings.quality === 'high' || this.settings.quality === 'ultra') this.settings.quality = 'medium';
        try { localStorage.setItem('sunsetcity.mobileSafe.v1', '1'); } catch { /* ignore */ }
        SaveSystem.saveSettings(this.settings);
      }
      if (this.settings.quality === 'ultra') this.settings.quality = 'high';
    }
    this.engine = new Engine(canvas, { quality: this.settings.quality, fov: this.settings.fov });
    this.scene = this.engine.scene;
    this.state = 'loading';
    this.ready = false;
    this.version = GAME_VERSION;
    this.versionLabel = GAME_VERSION_LABEL;
    this.time = 0;
    this.playTime = 0;
    this.money = 500;
    this.stats = defaultStats();
    this.errors = [];
    this.loadingTips = LOADING_TIPS;
    this.pausedFrom = null;
    this.fps = 60;
    this._fpsAccum = 0;
    this._fpsFrames = 0;
    this._lastMoveSound = 0;
    this._lastCrashSound = 0;
    this._playerVehicleCooldown = 0;
    this._wrecks = new Set();
    this.waypoint = null;
    this.cheats = { godMode: false, infiniteAmmo: false };
    this._wasPointerLocked = false;
    this._allowUnlockOverlay = true;
    this._autoSaveT = 0;
    this._deathSource = null;
    this._endingShown = false;
    this._gestureSeen = false;
    this._touch = false;
    this._pendingMusic = 'title';
    this._nearLandmark = null;
    this._interaction = null;
    this._interactionPrompt = null;
    this._lastInteractKey = null;
    this._shopCycle = 0;
    this._finale = false;
    this._spawnedParked = false;
    this._hudDirty = true;

    this.entitiesGroup = new THREE.Group();
    this.entitiesGroup.name = 'entities';
    this.scene.add(this.entitiesGroup);

    // Exactly one real spotlight exists for the whole game. It follows the player's car
    // at night. Keeping the light count constant prevents Three.js from recompiling every
    // standard material as traffic/vehicles or the helicopter appear (which caused long
    // freezes and a black world on mobile GPUs).
    this.playerHeadlight = new THREE.SpotLight(0xfff0cf, 0, 48, 0.55, 0.5, 1.4);
    this.playerHeadlight.name = 'player-headlight';
    this.playerHeadlight.castShadow = false;
    // Phones get zero real spot lights (emissive headlights only), keeping the standard
    // material shader as small as possible for weaker mobile GPU drivers.
    this.playerHeadlight.visible = !this.engine.isMobile;
    this._headlightTarget = new THREE.Object3D();
    this._headlightTarget.name = 'player-headlight-target';
    this.scene.add(this.playerHeadlight, this._headlightTarget);
    this.playerHeadlight.target = this._headlightTarget;

    this.timers = [];
    this._timerSeq = 0;

    this.vehicles = [];
    this.gangsters = [];
    this.tapeEntities = [];
    this.collectedTapes = [];
    this._staticPickupSpots = [];

    this.events = createEventBus();
    this.audio = new AudioSystem();
    this.audio.setSettings({ master: this.settings.master, music: this.settings.music, sfx: this.settings.sfx });

    this.input = new Input(canvas, {
      onPointerLockChange: (locked) => this._onPointerLockChange(locked),
      onKey: (code) => this._onKey(code),
    });

    this.ui = new UI(this);
    this.engine.onContextLost = () => {
      this._graphicsLost = true;
      this.audio?.stopEngine?.();
      this.audio?.stopSiren?.();
      this.ui?.showGraphicsLost?.();
    };
    this.engine.onContextRestored = () => {
      this._graphicsLost = false;
      // Rebuild compiled programs/render targets immediately instead of hitching later.
      setTimeout(() => this.engine.warmup(this.scene, this.camera?.camera), 0);
      this.ui?.hideGraphicsLost?.();
      this.ui?.notify?.('GRAPHICS RESTORED', 'good', 2600);
    };

    // Clicking back into the game re-captures the mouse even if a previous pointer-lock
    // request was denied (e.g. immediately after closing the map with Escape).
    this.canvas.addEventListener('pointerdown', () => {
      if (this.ui?.isTouch) return;
      if (this.state === 'playing' && !this.input.locked) this.input.requestPointerLock();
    });

    window.addEventListener('error', (e) => {
      this.errors.push(String(e.message || e.error || 'error'));
      if (this.errors.length > 20) this.errors.shift();
    });
    window.addEventListener('unhandledrejection', (e) => {
      this.errors.push('unhandled: ' + String(e.reason));
      if (this.errors.length > 20) this.errors.shift();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.pauseGame();
    });

    window.__SUNSET = this;
    window.__SUNSET_GAME__ = this;
  }

  // ============================== BOOT ==============================
  async boot() {
    this.ui.setLoading(0.02, 'FORMING THE COASTLINE');
    this.ui.setLoadingTip(this.loadingTips[Math.floor(Math.random() * this.loadingTips.length)]);
    this.world = new World(this.engine);
    await this.world.build(
      { quality: this.settings.quality, seed: 20260607, dayLength: 600 },
      (label, frac) => this.ui.setLoading(0.03 + frac * 0.82, label),
    );
    // The atmosphere owns the sun shadow map; enforce the mobile-safe path after it was
    // built (otherwise its quality setup re-enables 1024–2048px shadow maps).
    if (this.engine.isMobile) this.world.atmosphere?.setShadowsEnabled(false);
    this.ui.setLoading(0.88, 'CONNECTING THE CITY');
    await new Promise((r) => requestAnimationFrame(r));

    this.collision = new CollisionWorld(this.world.city);
    this.effects = new Effects(this.scene);
    this.effects.shakeCallbacks.push((s, d) => this.camera?.shake(s, d));
    this.camera = new ThirdPersonCamera(this, this.engine);
    this.streetProps = new StreetProps(this);
    const spawn = this._getPlayerSpawn();
    this.player = new Player(this, { x: spawn.x, z: spawn.z, heading: spawn.heading });
    this.player.setHidden(true);
    this.combat = new Combat(this);
    this.projectiles = new ProjectileSystem(this);
    this.markers = new InteractionMarkers(this);
    this.pickups = new Pickups(this);
    this.peds = new PedSystem(this, { max: 22 });
    this.traffic = new TrafficSystem(this, { max: 15 });
    this.wanted = new WantedSystem(this);
    this.missions = new MissionSystem(this);
    this._bindGameEvents();

    this.ui.setLoading(0.93, 'HANGING THE NEON');
    await new Promise((r) => requestAnimationFrame(r));
    this._spawnParkedVehicles();
    this._spawnStaticPickups();
    this._resetTapes([]);
    this.ui.setLoading(0.98, 'TUNING THE RADIO');
    await new Promise((r) => requestAnimationFrame(r));
    this.ui.rebuildMap();
    this.ui.setLoading(0.995, 'WARMING UP SHADERS');
    await new Promise((r) => requestAnimationFrame(r));
    this.engine.warmup(this.scene, this.camera.camera);
    this.ui.showLoadingComplete();
    this.ready = true;
    this._enterTitle();
    return this;
  }

  _bindGameEvents() {
    this.events.on('weaponFired', () => { this.stats.shotsFired = (this.stats.shotsFired || 0) + 1; });
  }

  _getPlayerSpawn() {
    const s = this.world.city.playerSpawn || { x: -380, z: -280, heading: Math.PI / 2 };
    const p = { x: s.x, z: s.z, heading: s.heading ?? 0 };
    if (this.collision && this.collision.isBlockedAt(p.x, p.z, 0.5)) {
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const x = s.x + Math.cos(a) * (2 + i * 0.8);
        const z = s.z + Math.sin(a) * (2 + i * 0.8);
        if (!this.collision.isBlockedAt(x, z, 0.5)) { p.x = x; p.z = z; break; }
      }
    }
    return p;
  }

  _spawnParkedVehicles() {
    if (this._spawnedParked) return;
    const rng = new RNG(9182);
    const spots = [];
    const city = this.world.city;
    for (const s of city.vehicleSpawn || []) spots.push({ ...s, priority: true });
    const parking = [...(city.parkingSpots || [])];
    // shuffle deterministically
    for (let i = parking.length - 1; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      [parking[i], parking[j]] = [parking[j], parking[i]];
    }
    let count = 0;
    for (const s of parking) {
      if (count >= 14) break;
      const x = s.x, z = s.z;
      if (this.collision.isBlockedAt(x, z, 2.1)) continue;
      if (spots.some((o) => Math.hypot(o.x - x, o.z - z) < 7)) continue;
      spots.push({ x, z, heading: s.heading ?? 0, model: PARKED_MODELS[Math.floor(rng.next() * PARKED_MODELS.length)] });
      count++;
    }
    for (const s of spots) {
      const model = s.model || PARKED_MODELS[Math.floor(rng.next() * PARKED_MODELS.length)];
      const v = new Vehicle(this, { model, x: s.x, z: s.z, heading: s.heading ?? 0 });
      this.vehicles.push(v);
    }
    this._spawnedParked = true;
  }

  _spawnStaticPickups() {
    const lms = this.world.city.landmarks || {};
    const defs = [
      ['hospital', 'health', 40], ['hospital', 'armor', 50],
      ['police', 'armor', 40], ['safehouse', 'health', 35], ['gunshop', 'ammo', 30],
    ];
    for (const [key, type, amount] of defs) {
      const lm = lms[key];
      if (!lm) continue;
      const off = { x: lm.x + (Math.random() - 0.5) * 2.4, z: lm.z + 2.2 };
      if (type === 'health') this.pickups.spawnHealth(off.x, off.z, amount, { persistent: true, lifetime: Infinity });
      else if (type === 'armor') this.pickups.spawnArmor(off.x, off.z, amount, { persistent: true, lifetime: Infinity });
      else this.pickups.spawnAmmo(off.x, off.z, amount);
    }
  }

  _resetTapes(collected = []) {
    if (!this.pickups) return;
    for (const p of [...this.pickups.list]) if (p.type === 'tape') this.pickups._remove(p);
    this.tapeEntities = [];
    this.collectedTapes = [...collected];
    const spots = this.world.city.collectibleSpots || [];
    spots.forEach((s, i) => {
      const id = s.id ?? i;
      const collectedFlag = collected.includes(id);
      const entry = { id, x: s.x, z: s.z, label: s.label || `MIXTAPE ${i + 1}`, collected: collectedFlag, pickup: null };
      if (!collectedFlag) {
        entry.pickup = this.pickups.spawnTape(s.x, s.z, entry.label);
        entry.pickup.tapeId = id;
        entry.pickup.tapeEntry = entry;
      }
      this.tapeEntities.push(entry);
    });
    this.ui?.setCollectibles(this.collectedTapes.length, this.tapeEntities.length || 10);
  }

  // ============================== TITLE / SESSION FLOW ==============================
  _enterTitle() {
    this.state = 'title';
    this.ui.hideScreens?.();
    this.ui.setHudVisible(false);
    this.ui.setTouchVisible(false);
    this.ui.showTitle({ hasSave: SaveSystem.hasSave(), summary: SaveSystem.summary() });
    this.player?.setHidden(true);
    this.ui.setPrompt(null);
    this.ui.setScope?.(false);
    if (this.playerHeadlight) this.playerHeadlight.intensity = 0;
    this.camera?.snapBehind();
    this._setMusic('title');
    if (this.audio.ready) this.audio.startMusic('title');
  }

  onUserGesture() {
    this._gestureSeen = true;
    this.audio.init().then(() => {
      this.audio.setSettings({ master: this.settings.master, music: this.settings.music, sfx: this.settings.sfx });
      if (this.state === 'title') this.audio.startMusic('title');
      else if (this.state === 'playing') {
        this.audio.startMusic(this._pendingMusic || 'street');
        if (this.player?.inVehicle) this.audio.startEngine();
      }
    }).catch(() => {});
  }

  newGame() {
    this.audio.init().catch(() => {});
    this.ui.enterFullscreenIfTouch?.();
    this.input.requestPointerLock();
    this.ui.fadeOut(() => {
      this._resetSession();
      this.state = 'playing';
      this.ui.hideScreens();
      this.ui.hideTitle();
      this.ui.setHudVisible(true);
      this.ui.setTouchVisible(this.ui.isTouch);
      this.player.setHidden(false);
      this.camera.snapBehind(this.player.heading);
      this.ui.fadeIn();
      this._requestLockWithFallback();
      this._setMusic('street');
      this.audio.startMusic('street');
      this.ui.notify('WELCOME TO SUNSET CITY', 'good');
      this.schedule(3, () => this.ui.notify('WASD to move · SHIFT to sprint · F to steal a vehicle', 'info'), 'tut1');
      this.schedule(8, () => this.ui.notify('RMB to aim · LMB to fire · 1/2/3 to switch weapons', 'info'), 'tut2');
      this.schedule(13, () => this.ui.notify('Follow the yellow marker. The city gets easier. It does not get nicer.', 'warn'), 'tut3');
      this.saveGame('new');
    }, 320);
  }

  _resetSession() {
    this.money = 500;
    this.stats = defaultStats();
    this.playTime = 0;
    this._finale = false;
    this._endingShown = false;
    this.ui.clearDialogue();
    this.wanted?.clearAll();
    this.missions?.active && this.missions.failMission('Session reset', { silent: true });
    this.missions?.setProgress([]);
    this.missions.startCooldown = 2;
    this._clearHostiles();
    this._leaveVehicle(true);
    for (const v of [...this._wrecks]) this.removeVehicleWreck(v);
    this._wrecks.clear();
    this.projectiles?.clear();
    this.streetProps?.reset();
    this.ui.setScope?.(false);
    const spawn = this._getPlayerSpawn();
    this.player.dead = false;
    this.player.health = 100;
    this.player.armor = 0;
    this.player.weaponId = 'pistol';
    this.player.weapons = {};
    for (const id of WEAPON_ORDER) {
      const def = WEAPONS[id];
      this.player.weapons[id] = id === 'pistol'
        ? { owned: true, mag: def.magSize, reserve: def.startReserve }
        : { owned: false, mag: 0, reserve: 0 };
    }
    this.cheats = { godMode: false, infiniteAmmo: false };
    this.projectiles?.clear();
    this.ui.setScope?.(false);
    this.player.setPosition(spawn.x, spawn.z, spawn.heading);
    this.player.setHidden(false);
    this.world.setTimeOfDay(18.25);
    this._resetTapes([]);
    this.waypoint = null;
    this.ui.setWaypointHud?.(null);
    this.ui.setWanted(0, { evading: false });
    this.ui.setMoney(this.money);
    this.ui.setMission(null);
    this.collectedTapes = [];
  }

  continueGame() {
    this.audio.init().catch(() => {});
    this.ui.enterFullscreenIfTouch?.();
    const data = SaveSystem.load();
    if (!data) { this.newGame(); return; }
    this.input.requestPointerLock();
    this.ui.fadeOut(() => {
      try {
        this._applySave(data);
      } catch (err) {
        console.error('Continue failed, starting new session', err);
        this._resetSession();
      }
      this.state = 'playing';
      this.ui.hideScreens();
      this.ui.hideTitle();
      this.ui.setHudVisible(true);
      this.ui.setTouchVisible(this.ui.isTouch);
      this.player.setHidden(false);
      this.camera.snapBehind(this.player.heading);
      this.ui.fadeIn();
      this._requestLockWithFallback();
      this._setMusic('street');
      this.audio.startMusic('street');
      this.ui.notify('WELCOME BACK TO SUNSET CITY', 'good');
    }, 320);
  }

  _applySave(data) {
    this.money = data.money ?? 500;
    this.stats = { ...defaultStats(), ...(data.stats || {}) };
    this.playTime = data.playTime || 0;
    this._finale = !!data.finale;
    const completed = Array.isArray(data.completedMissions) ? data.completedMissions : [];
    this.missions.setProgress(completed);
    this.missions.startCooldown = 2;
    this._clearHostiles();
    this._leaveVehicle(true);
    const spawn = this._getPlayerSpawn();
    const px = data.player?.x ?? spawn.x;
    const pz = data.player?.z ?? spawn.z;
    let pos = { x: px, z: pz };
    if (this.collision.isBlockedAt(px, pz, 0.5)) pos = { x: spawn.x, z: spawn.z };
    this.player.dead = false;
    this.player.health = clamp(data.player?.health ?? 100, 1, 100);
    this.player.armor = clamp(data.player?.armor ?? 0, 0, 100);
    this.player.heading = data.player?.heading ?? spawn.heading;
    this.player.setPosition(pos.x, pos.z, this.player.heading);
    this.player.setHidden(false);
    // weapons
    const w = data.weapons || {};
    for (const id of WEAPON_ORDER) {
      const def = WEAPONS[id];
      const saved = w[id];
      if (saved && saved.owned) {
        this.player.weapons[id] = {
          owned: true,
          mag: clamp(saved.mag ?? def.magSize, 0, def.magSize),
          reserve: clamp(saved.reserve ?? def.startReserve, 0, def.reserveMax),
        };
      } else {
        this.player.weapons[id] = { owned: id === 'pistol', mag: id === 'pistol' ? def.magSize : 0, reserve: id === 'pistol' ? def.startReserve : 0 };
      }
    }
    this.player.weaponId = WEAPONS[data.currentWeapon] ? data.currentWeapon : 'pistol';
    this.wanted.clearAll();
    this.cheats = { godMode: false, infiniteAmmo: false };
    this.projectiles?.clear();
    this.streetProps?.reset();
    this.ui.setScope?.(false);
    this._resetTapes(data.tapes || []);
    this.ui.setMoney(this.money);
    this.ui.setWanted(0, { evading: false });
    this.ui.setMission(null);
    this.world.setTimeOfDay(data.hour ?? 18.25);
    this._updateHud(0.016, true);
    if (completed.length >= MISSIONS.length) this._finale = true;
  }

  saveGame(reason = 'manual') {
    if (!this.player || this.state === 'loading') return false;
    const data = {
      money: Math.round(this.money),
      stats: { ...this.stats },
      completedMissions: [...(this.missions?.completed || [])],
      tapes: [...this.collectedTapes],
      currentWeapon: this.player.weaponId,
      weapons: JSON.parse(JSON.stringify(this.player.weapons)),
      player: {
        x: this.player.pos.x,
        z: this.player.pos.z,
        heading: this.player.heading,
        health: this.player.health,
        armor: this.player.armor,
      },
      hour: this.world?.hours ?? 18.25,
      playTime: this.playTime,
      finale: this._finale,
    };
    const ok = SaveSystem.save(data);
    if (ok) {
      this._lastSave = data;
      if (reason === 'manual' || reason === 'safehouse' || reason === 'respawn') {
        const missions = this.missions?.completed?.length || 0;
        this.ui.showSaveToast?.(`${formatMoney(this.money)} · ${missions}/${MISSIONS.length} MISSIONS · ${this.collectedTapes.length}/10 MIXTAPES`);
      } else if (reason === 'manual') {
        this.ui.notify('SAVE FAILED', 'bad');
      }
    } else if (reason === 'manual') {
      this.ui.notify('SAVE FAILED', 'bad');
    }
    return ok;
  }

  quitToTitle() {
    if (this.state === 'title' || this.state === 'loading') return;
    if (this.state !== 'dead') this.saveGame('quit');
    this.ui.clearDialogue();
    this.missions?.failMission('You left the city.', { silent: true });
    this.wanted?.clearAll();
    this._clearHostiles();
    this._leaveVehicle(true);
    this.ui.hidePause();
    this.ui.hideDeath();
    this.ui.hideMap();
    this.ui.hideSettings();
    this.ui.hideControls();
    this.ui.hideScreens();
    this.state = 'title';
    this.ui.setHudVisible(false);
    this.ui.setTouchVisible(false);
    this.ui.setLockOverlay(false);
    this.input.exitPointerLock();
    this.player.setHidden(true);
    this.ui.showTitle({ hasSave: SaveSystem.hasSave(), summary: SaveSystem.summary() });
    this.camera.snapBehind();
    this._setMusic('title');
    this.audio.startMusic('title');
    this.audio.stopEngine();
  }

  pauseGame() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this._allowUnlockOverlay = false;
    this.input.exitPointerLock();
    this.ui.showPause(this._pauseStatsHtml());
    this.ui.setTouchVisible(false);
    this.ui.setPrompt(null);
    this.ui.setReticle(false);
    this.ui.setScope?.(false);
    this.audio.play('ui_click', { volume: 0.3 });
  }

  resumeGame() {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this._allowUnlockOverlay = true;
    this.ui.hidePause();
    this.ui.hideScreens();
    this._requestLockWithFallback();
    this.ui.setTouchVisible(this.ui.isTouch);
  }

  /** Ask for pointer lock, and surface a click-to-play overlay only if the browser denies it. */
  _requestLockWithFallback() {
    if (this.ui.isTouch) return;
    this.input.requestPointerLock();
    clearTimeout(this._lockFallbackTimer);
    this._lockFallbackTimer = setTimeout(() => {
      if (this.state === 'playing' && !this.input.locked) this.ui.setLockOverlay(true);
    }, 500);
  }

  _pauseStatsHtml() {
    const s = this.stats;
    const missions = this.missions?.completed.length || 0;
    return [
      `<b>${formatMoney(this.money)}</b> in your pocket`,
      `${missions}/${MISSIONS.length} story missions · ${s.tapesFound}/10 mixtapes`,
      `${Math.floor((s.playTime || 0) / 60)} min in the city · ${s.timesWasted} wasted`,
      `Wanted level: ${this.wanted?.level || 0}/5`,
      `<span class="pause-version">SUNSET CITY ${GAME_VERSION_LABEL} · v${GAME_VERSION}</span>`,
    ].join('<br/>');
  }

  // ============================== DEATH / RESPAWN ==============================
  onPlayerDied(source = {}) {
    if (this.state !== 'playing') return;
    this.stats.timesWasted++;
    this.state = 'dead';
    this._deathSource = source;
    this._allowUnlockOverlay = false;
    this.input.exitPointerLock();
    this.audio.stopEngine();
    this.audio.stopSiren();
    this.audio.play('wasted', { volume: 0.8 });
    this._setMusic('none');
    this.audio.stopMusic?.();
    // Handle the death vehicle BEFORE mission cleanup can dispose a mission car.
    const deathVehicle = this.player.inVehicle;
    if (deathVehicle) {
      this._parkVehicleAfterDeath(deathVehicle);
      this._leaveVehicle(true);
    }
    this.wanted?.clearAll();
    this.missions?.failMission('You were wasted.', { silent: true });
    if (deathVehicle?.destroyed) this.scheduleWreckCleanup(deathVehicle, 6);
    const penalty = Math.max(25, Math.round(this.money * 0.1 / 25) * 25);
    this.money = Math.max(0, this.money - penalty);
    this._deathPenalty = penalty;
    this.ui.showDeath('WASTED', 'THE CITY NEVER SLEEPS. IT JUST BILLS YOU.');
    this.ui.setHudVisible(false);
    this.ui.setTouchVisible(false);
    this.ui.setPrompt(null);
    this.ui.setReticle(false);
    this.ui.setScope?.(false);
    this.ui.clearDialogue();
    this.camera?.shake(1, 1);
  }

  respawn() {
    if (this.state !== 'dead') return;
    this.audio.init().catch(() => {});
    this.input.requestPointerLock();
    this.ui.fadeOut(() => {
      const lms = this.world.city.landmarks || {};
      const hospital = lms.hospital || { x: -100, z: 100 };
      const spawnX = hospital.x + 4;
      const spawnZ = hospital.z + 6;
      this.player.dead = false;
      this.player.health = 100;
      this.player.armor = 0;
      this.player.vy = 0;
      this.player.setPosition(spawnX, spawnZ, Math.PI);
      this.player.setHidden(false);
      this.state = 'playing';
      this.ui.hideDeath();
      this.ui.hideScreens();
      this.ui.setHudVisible(true);
      this.ui.setTouchVisible(this.ui.isTouch);
      this.camera.snapBehind(this.player.heading);
      this._allowUnlockOverlay = true;
      this.ui.fadeIn();
      this._requestLockWithFallback();
      this._setMusic('street');
      this.audio.startMusic('street');
      this.ui.notify(`HOSPITAL BILL: -$${formatMoney(this._deathPenalty || 0)}`, 'bad');
      this.saveGame('respawn');
    }, 380);
  }

  respawnAtHospital() { this.respawn(); }

  onClickOverlay() {
    this.audio.init().catch(() => {});
    if (this.state !== 'playing') return;
    this.input.requestPointerLock();
    setTimeout(() => {
      if (this.input.locked) this.ui.setLockOverlay(false);
      else if (this.state === 'playing') this.ui.setLockOverlay(true);
    }, 250);
  }

  _onPointerLockChange(locked) {
    const wasLocked = this._wasPointerLocked;
    this._wasPointerLocked = locked;
    if (locked) {
      this._everLocked = true;
      this.ui.setLockOverlay(false);
    } else if (this.state === 'playing' && this._allowUnlockOverlay && wasLocked && this._everLocked) {
      // Chrome can swallow the Escape keydown while it exits pointer lock. Auto-pausing
      // here means the very first Escape always opens the pause menu (instead of leaving
      // the user on a "Click to Play" overlay and requiring a second Escape).
      this.pauseGame();
    }
  }

  _onKey(code) {
    if (code === 'Escape') {
      if (this.state === 'playing') { this.pauseGame(); return; }
      if (this.state === 'paused') {
        const screen = this.ui.currentScreen;
        if (screen === 'settings-screen') { this.ui.hideSettings(); return; }
        if (screen === 'controls-screen') { this.ui.hideControls(); return; }
        if (screen === 'cheats-screen') { this.ui.hideCheats(); return; }
        this.resumeGame();
        return;
      }
      if (this.state === 'map') { this.closeMap(); return; }
      if (this.state === 'photo') { this.togglePhotoMode(); return; }
      if (this.state === 'title' && this.ui.currentScreen !== 'title-screen') {
        if (this.ui.currentScreen === 'settings-screen') this.ui.hideSettings();
        else if (this.ui.currentScreen === 'controls-screen') this.ui.hideControls();
        else if (this.ui.currentScreen === 'credits-screen') this.ui.hideCredits();
      }
    }
    if (this.state === 'map' && (code === 'KeyM' || code === 'Tab')) { this.closeMap(); return; }
    if (this.state === 'map' && (code === 'Equal' || code === 'NumpadAdd' || code === 'Minus' || code === 'NumpadSubtract')) {
      this.ui.zoomMap?.(code === 'Equal' || code === 'NumpadAdd' ? 0.75 : -0.75);
      return;
    }
    if (this.state === 'playing') {
      if (code === 'KeyM' || code === 'Tab') this.openMap();
      else if (code === 'KeyP') this.togglePhotoMode();
    } else if (this.state === 'photo' && code === 'KeyP') {
      this.togglePhotoMode();
    } else if (this.state === 'dead' && (code === 'Enter' || code === 'Space')) {
      this.respawn();
    }
  }

  openMap() {
    if (this.state !== 'playing') return;
    this.state = 'map';
    this._allowUnlockOverlay = false;
    this.input.resetTransient?.();
    this.input.exitPointerLock();
    this.ui.showMap();
    this.ui.setTouchVisible(false);
    this.ui.setScope?.(false);
    this.audio.play('ui_click', { volume: 0.3 });
  }

  closeMap() {
    if (this.state !== 'map') return;
    this.state = 'playing';
    this._allowUnlockOverlay = true;
    this.input.resetTransient?.();
    this.ui.hideMap();
    this._requestLockWithFallback();
    this.ui.setTouchVisible(this.ui.isTouch);
    this.ui.setTouchVehicleMode?.(!!this.player?.inVehicle);
  }

  togglePhotoMode() {
    if (this.state === 'playing') {
      this.state = 'photo';
      this.ui.photoMode(true);
      this.ui.setScope?.(false);
      this.ui.setTouchVisible(false);
      this.audio.play('ui_click', { volume: 0.3 });
    } else if (this.state === 'photo') {
      this.state = 'playing';
      this.ui.photoMode(false);
      this.ui.setTouchVisible(this.ui.isTouch);
    }
  }

  // ============================== SETTINGS / AUDIO ==============================
  updateSetting(key, value) {
    this.settings[key] = value;
    SaveSystem.saveSettings(this.settings);
    if (['master', 'music', 'sfx'].includes(key)) {
      this.audio.setSettings({ master: this.settings.master, music: this.settings.music, sfx: this.settings.sfx });
    }
    if (key === 'fov') this.engine.setFov(value);
    if (key === 'quality') {
      this.engine.applyQuality(value);
      this.world?.setQuality(value);
      if (this.engine.isMobile) this.world?.atmosphere?.setShadowsEnabled(false);
    }
    if (key === 'showFps') this.ui.el['fps'].classList.toggle('hidden', !value);
    if (key === 'subtitles' && !value) this.ui.el['subtitle'].classList.add('hidden');
  }

  applySettings() {
    this.audio.setSettings({ master: this.settings.master, music: this.settings.music, sfx: this.settings.sfx });
    this.engine.setFov(this.settings.fov);
    this.engine.applyQuality(this.settings.quality);
    this.world?.setQuality(this.settings.quality);
    if (this.engine.isMobile) this.world?.atmosphere?.setShadowsEnabled(false);
  }

  async toggleFullscreen() {
    try {
      const el = document.documentElement;
      if (document.fullscreenElement) {
        await document.exitFullscreen?.();
        return;
      }
      if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
      else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
      else throw new Error('Fullscreen API unavailable');
    } catch {
      this.ui.notify('FULLSCREEN IS NOT AVAILABLE IN THIS BROWSER', 'warn', 2600);
    }
  }

  // ============================== CHEATS ==============================
  executeCheat(name, opts = {}) {
    const p = this.player;
    if (!p) return { message: 'No active player' };
    const msg = (text, extra = {}) => ({ message: text, ...extra });
    switch (name) {
      case 'god': {
        this.cheats.godMode = !this.cheats.godMode;
        return msg(this.cheats.godMode ? 'GOD MODE ON — you cannot die' : 'GOD MODE OFF');
      }
      case 'infiniteAmmo': {
        this.cheats.infiniteAmmo = !this.cheats.infiniteAmmo;
        return msg(this.cheats.infiniteAmmo ? 'INFINITE AMMO ON' : 'INFINITE AMMO OFF');
      }
      case 'health': {
        p.health = p.maxHealth;
        p.armor = 100;
        p.dead = false;
        this.ui.setVitals?.(p.health, p.armor);
        return msg('HEALTH & ARMOR RESTORED');
      }
      case 'money': {
        this.addMoney(100000, 'cheat');
        return msg('+$100,000');
      }
      case 'clearWanted': {
        this.wanted?.clearAll();
        return msg('WANTED LEVEL CLEARED');
      }
      case 'maxWanted': {
        p.health = Math.max(p.health, 100);
        this.wanted?.setWanted(5);
        return msg('WANTED LEVEL SET TO 5 STARS — GOOD LUCK');
      }
      case 'allWeapons': {
        for (const id of WEAPON_ORDER) {
          const def = WEAPONS[id];
          p.giveWeapon(id, { mag: def.magSize, reserve: def.reserveMax });
        }
        p.weaponId = 'carbine';
        this.ui.setMoney?.(this.money);
        return msg('ARSENAL UNLOCKED — 1–6 TO SWITCH');
      }
      case 'timeSunset': {
        this.world.setTimeOfDay(18.25);
        return msg('TIME SET TO SUNSET');
      }
      case 'timeNight': {
        this.world.setTimeOfDay(22.5);
        return msg('TIME SET TO NIGHT');
      }
      case 'timeDay': {
        this.world.setTimeOfDay(12.5);
        return msg('TIME SET TO NOON');
      }
      case 'spawnVehicle': {
        const model = opts.vehicle || 'stallion';
        const spawned = this.cheatSpawnVehicle(model);
        return spawned ? msg(`SPAWNED ${(spawned.meta?.label || model).toUpperCase()}`, { resume: true }) : msg('NO ROOM TO SPAWN A VEHICLE HERE');
      }
      case 'teleport': {
        const key = opts.landmark || 'downtown';
        const lm = this.world?.city?.landmarks?.[key];
        if (!lm) return msg('UNKNOWN DESTINATION');
        if (p.inVehicle) {
          const v = p.inVehicle;
          v.teleport(lm.x, lm.z, v.heading);
          p.pos.set(lm.x, 0, lm.z);
        } else {
          p.setPosition(lm.x, lm.z, p.heading);
        }
        this.camera.snapBehind(p.heading);
        this.ui.notify(`TELEPORTED TO ${(lm.label || key).toUpperCase()}`, 'info');
        return msg(`TELEPORTED TO ${(lm.label || key).toUpperCase()}`, { resume: true });
      }
      default:
        return msg('UNKNOWN CHEAT');
    }
  }

  cheatSpawnVehicle(model = 'stallion') {
    const p = this.player;
    if (!p) return null;
    const fwd = p.inVehicle ? { x: Math.sin(p.inVehicle.heading), z: Math.cos(p.inVehicle.heading) } : { x: Math.sin(p.heading), z: Math.cos(p.heading) };
    const baseX = p.inVehicle ? p.inVehicle.pos.x : p.pos.x;
    const baseZ = p.inVehicle ? p.inVehicle.pos.z : p.pos.z;
    const city = this.world?.city;
    let spot = null;
    for (let i = 0; i < 48; i++) {
      const a = (i / 12) * Math.PI * 2;
      const dist = 6 + Math.floor(i / 12) * 3.5;
      const x = baseX + Math.cos(a) * dist + fwd.x * 2;
      const z = baseZ + Math.sin(a) * dist + fwd.z * 2;
      if (city?.isWater?.(x, z) && !city?.isOnPier?.(x, z)) continue;
      if (this.collision.isBlockedAt(x, z, 1.7)) continue;
      if (this.vehicles.some((v) => v && !v._removed && Math.hypot(v.pos.x - x, v.pos.z - z) < 3.4)) continue;
      spot = { x, z };
      break;
    }
    if (!spot) {
      // fallback: somewhere directly ahead/behind the player, even if cars are nearby
      for (const dir of [1, -1]) {
        const x = baseX + fwd.x * 9 * dir;
        const z = baseZ + fwd.z * 9 * dir;
        if (!city?.isWater?.(x, z) || city?.isOnPier?.(x, z)) { spot = { x, z }; break; }
      }
    }
    if (!spot) return null;
    const v = new Vehicle(this, { model, x: spot.x, z: spot.z, heading: p.heading, color: null });
    this.vehicles.push(v);
    this.ui.notify(`CHEAT: ${(v.meta?.label || model).toUpperCase()} SPAWNED`, 'good');
    return v;
  }

  setWaypoint(x, z) {
    const b = this.world?.city?.bounds || { minX: -470, maxX: 470, minZ: -470, maxZ: 470 };
    const wx = clamp(Number(x) || 0, b.minX + 2, b.maxX - 2);
    const wz = clamp(Number(z) || 0, b.minZ + 2, b.maxZ - 2);
    this.waypoint = { x: wx, z: wz };
    this.ui.setWaypointHud(this.player ? Math.hypot(this.player.pos.x - wx, this.player.pos.z - wz) : 0);
    this.ui.notify('WAYPOINT SET — FOLLOW THE CYAN DIAMOND', 'info');
    this.audio.play('ui_click', { volume: 0.3 });
    return this.waypoint;
  }

  clearWaypoint() {
    this.waypoint = null;
    this.ui.setWaypointHud(null);
    this.audio.play('ui_back', { volume: 0.3 });
  }

  getWaypointDistance() {
    if (!this.waypoint || !this.player) return null;
    return Math.hypot(this.player.pos.x - this.waypoint.x, this.player.pos.z - this.waypoint.z);
  }

  setMusicMood(mood) {
    this._setMusic(mood);
  }

  cinematicBars(on) {
    this.ui.cinematicBars(on);
  }

  _setMusic(mood) {
    this._pendingMusic = mood;
    if (mood === 'none') { this.audio.stopMusic?.(); return; }
    if (this.audio.ready && mood) this.audio.startMusic(mood);
  }

  // ============================== GAMEPLAY ==============================
  _bindGameEvents2() {}

  _clearHostiles() {
    for (const g of [...(this.gangsters || [])]) { try { g.dispose(); } catch { /* */ } }
    this.gangsters = [];
    this.wanted?.clearPolice?.();
  }

  _leaveVehicle(force = false) {
    if (!this.player || !this.player.inVehicle) return;
    const v = this.player.inVehicle;
    v.clearDriver();
    this.player.inVehicle = null;
    this.player.pos.set(v.pos.x, 0, v.pos.z + 2);
    this.player.mesh.visible = !this.player.dead;
    this.audio.stopEngine();
    if (force) this.player.pos.set(v.pos.x + 2, 0, v.pos.z);
    this.collision?.resolveCircle(this.player.pos, 0.42);
  }

  /** Leave a vehicle after death in a clean, idle state so it can never become a ghost. */
  _parkVehicleAfterDeath(v) {
    if (!v) return;
    try {
      v.clearDriver();
      v.vel.x = 0;
      v.vel.z = 0;
      v.vf = 0;
      v.speed = 0;
      v.setControls({ throttle: 0, steer: 0, handbrake: true, boost: false });
      v.setSiren(false);
      v.setHeadlights(false);
      v.syncMesh(0.016);
    } catch { /* ignore, vehicle may be mid-destruction */ }
  }

  /**
   * Player-on-foot vs vehicles: cars are solid, and moving cars damage once per impact
   * (instead of every frame, which could insta-kill the player near traffic).
   */
  _applyPlayerVehicleCollisions(dt) {
    const p = this.player;
    if (!p || p.dead || p.inVehicle) return;
    this._playerVehicleCooldown = Math.max(0, this._playerVehicleCooldown - dt);
    let pushed = false;
    for (const v of this.vehicles) {
      if (!v || v._removed || v === p.inVehicle) continue;
      const reach = (v.size?.length || 4.8) / 2 + 2.2;
      const dx = p.pos.x - v.pos.x;
      const dz = p.pos.z - v.pos.z;
      if (Math.abs(dx) > reach || Math.abs(dz) > reach) continue;
      const hit = this._resolvePlayerVsVehicle(p, v);
      if (!hit) continue;
      pushed = true;
      if (v.speedMps > 3.2 && this._playerVehicleCooldown <= 0) {
        this._playerVehicleCooldown = 1.6;
        const dmg = clamp(v.speedMps * 0.85, 4, 26);
        p.takeDamage(dmg, { source: 'vehicle', vehicle: v });
        p.knockX = hit.nx * Math.min(10, 2.5 + v.speedMps * 0.22);
        p.knockZ = hit.nz * Math.min(10, 2.5 + v.speedMps * 0.22);
        this.camera.shake(0.5, 0.3);
        this.effects.spawnImpact(p.pos.x, 0.9, p.pos.z, { x: -hit.nx, y: 0.3, z: -hit.nz }, 5);
        this.audio.play('crash_soft', { volume: 0.5 });
        if (p.dead) break;
      }
    }
    if (pushed && this.collision) this.collision.resolveCircle(p.pos, 0.4);
  }

  /**
   * Find a vehicle roof under the player's feet. Used by Player for stand-on-car support.
   * Only accepted when the player is at/above the roof so walking into a car's side still
   * collides normally.
   */
  getVehicleSupport(x, z, feetY, player = this.player) {
    let best = null;
    for (const v of this.vehicles) {
      if (!v || v._removed || v === player?.inVehicle) continue;
      const halfW = (v.size?.width || 1.9) / 2 + 0.18;
      const halfL = (v.size?.length || 4.6) / 2 + 0.12;
      const fwdX = Math.sin(v.heading), fwdZ = Math.cos(v.heading);
      const rightX = Math.cos(v.heading), rightZ = -Math.sin(v.heading);
      const dx = x - v.pos.x, dz = z - v.pos.z;
      const lx = dx * rightX + dz * rightZ;
      const lz = dx * fwdX + dz * fwdZ;
      if (Math.abs(lx) > halfW || Math.abs(lz) > halfL) continue;
      const roofY = Math.max(0.82, (v.size?.height || 1.4) * 0.9);
      if (feetY < roofY - 0.34) continue;
      if (!best || roofY > best.y) best = { vehicle: v, y: roofY };
    }
    return best;
  }

  /** Resolve the player circle out of a car's oriented footprint. Returns world normal/depth. */
  _resolvePlayerVsVehicle(p, v) {
    // A player standing on the roof (or falling onto it) must not be shoved sideways.
    const roofY = Math.max(0.82, (v.size?.height || 1.4) * 0.9);
    if (p.pos.y >= roofY - 0.12) return null;
    const fwdX = Math.sin(v.heading), fwdZ = Math.cos(v.heading);
    const rightX = Math.cos(v.heading), rightZ = -Math.sin(v.heading);
    const dx = p.pos.x - v.pos.x;
    const dz = p.pos.z - v.pos.z;
    const lx = dx * rightX + dz * rightZ;
    const lz = dx * fwdX + dz * fwdZ;
    const halfW = (v.size?.width || 1.9) / 2 + 0.28;
    const halfL = (v.size?.length || 4.6) / 2 + 0.28;
    const cx = clamp(lx, -halfW, halfW);
    const cz = clamp(lz, -halfL, halfL);
    const ox = lx - cx;
    const oz = lz - cz;
    const radius = 0.4;
    let nlx, nlz, depth;
    const dist = Math.hypot(ox, oz);
    if (dist > 1e-5) {
      if (dist >= radius) return null;
      nlx = ox / dist;
      nlz = oz / dist;
      depth = radius - dist;
    } else {
      const penX = halfW - Math.abs(lx);
      const penZ = halfL - Math.abs(lz);
      if (penX < penZ) {
        nlx = lx >= 0 ? 1 : -1;
        nlz = 0;
        depth = penX + radius;
      } else {
        nlx = 0;
        nlz = lz >= 0 ? 1 : -1;
        depth = penZ + radius;
      }
    }
    const nx = rightX * nlx + fwdX * nlz;
    const nz = rightZ * nlx + fwdZ * nlz;
    p.pos.x += nx * (depth + 0.02);
    p.pos.z += nz * (depth + 0.02);
    return { nx, nz, depth };
  }

  scheduleWreckCleanup(vehicle, delay = 16) {
    if (!vehicle || vehicle._wreckScheduled || vehicle._removed) return;
    vehicle._wreckScheduled = true;
    this._wrecks.add(vehicle);
    this.schedule(delay, () => this.removeVehicleWreck(vehicle), `wreck-${vehicle.id}`);
  }

  removeVehicleWreck(vehicle) {
    if (!vehicle || vehicle._removed) return;
    if (this.player.inVehicle === vehicle) this._leaveVehicle(true);
    if (this.traffic?.cars.includes(vehicle)) this.traffic.detach(vehicle);
    if (this.wanted?.copCars.includes(vehicle)) this.wanted._removeCopCar(vehicle);
    if (this.missions?.missionVehicle === vehicle) this.missions.missionVehicle = null;
    const i = this.vehicles.indexOf(vehicle);
    if (i >= 0) this.vehicles.splice(i, 1);
    this._wrecks.delete(vehicle);
    vehicle.dispose();
  }

  update(dt) {
    if (!this.ready) return;
    if (this._graphicsLost) { this.ui.refresh(dt); return; }
    this.fps = damp(this.fps, 1 / Math.max(dt, 0.0001), 3, dt);
    if (this.state === 'title') {
      this.camera.updateTitle(dt);
      this.world.update(dt, this.camera.camera, { x: 0, y: 6, z: -80 });
      this.player.setHidden(true);
      this.ui.refresh(dt);
      return;
    }
    if (this.state === 'loading') { this.ui.refresh(dt); return; }
    if (this.state === 'playing') {
      this.time += dt;
      this.playTime += dt;
      this.stats.playTime = this.playTime;
      this._updateTimers(dt);
      this._updateGameplay(dt);
    } else if (this.state === 'photo') {
      this.camera.update(dt, this.input);
      this.world.update(dt, this.camera.camera, { x: this.player.pos.x, y: 1, z: this.player.pos.z });
    } else if (this.state === 'map') {
      // frozen
    }
    this.ui.refresh(dt);
  }

  _updateGameplay(dt) {
    const input = this.input;
    const player = this.player;
    const wanted = this.wanted;

    // --- vehicle or on-foot player ---
    if (player.inVehicle) {
      const v = player.inVehicle;
      const axes = input.moveAxes();
      let throttle = 0, steer = 0;
      if (input.isDown('KeyW')) throttle += 1;
      if (input.isDown('KeyS')) throttle -= 1;
      if (input.isDown('KeyA')) steer += 1;
      if (input.isDown('KeyD')) steer -= 1;
      // Touch joystick: up/down drives, left/right steers (x is inverted to match A/D).
      throttle = clamp(throttle + axes.y, -1, 1);
      steer = clamp(steer - axes.x, -1, 1);
      const handbrake = input.isDown('Space') || input.isDown('virtualJump');
      const boost = input.sprintHeld();
      player.aiming = input.aimHeld() && !player.dead;
      player.sprinting = boost;
      v.setControls({ throttle, steer, handbrake, boost });
      v.update(dt);
      player.pos.set(v.pos.x, 0, v.pos.z);
      player.heading = v.heading;
      player.update(dt, input);
      player.vehicleWeaponUpdate(dt, input);
      if (input.justPressed('KeyH')) {
        v.setHeadlights(!v.headlightsOn);
        this.ui.notify(v.headlightsOn ? 'HEADLIGHTS ON' : 'HEADLIGHTS OFF', 'info', 1400);
      }
      if (input.justPressed('KeyV')) this.audio.play('horn', { volume: 0.5 });
      this.audio.updateEngine(clamp(v.speedMps / (v.maxSpeed || 50), 0, 1), Math.abs(throttle));
      this.stats.distanceDriven += v.speedMps * dt;
      v.setHeadlights(this.world.nightFactor > 0.42 || v.headlightsOn);
      // stay inside the world
    } else {
      player.update(dt, input);
      this.audio.stopEngine();
    }

    // --- NPC systems ---
    this.traffic.update(dt);
    this.peds.update(dt);
    this.peds.handleVehicleCollisions(dt);
    wanted.update(dt);
    for (const g of [...this.gangsters]) {
      if (g._disposed) continue;
      g.update(dt);
    }
    // remove disposed hostiles from array
    this.gangsters = this.gangsters.filter((g) => !g._disposed);
    if (!player.inVehicle) this._applyPlayerVehicleCollisions(dt);
    this._resolvePlayerCarCollisions(dt);
    this.streetProps?.update(dt);
    this.missions.update(dt);
    this.pickups.update(dt);
    this.projectiles.update(dt);
    this.markers.update(dt);
    this.effects.update(dt);
    this._updateInteractions(dt);
    this._updateLightRig(dt);
    this.camera.update(dt, input);
    const focus = player.inVehicle ? player.inVehicle.pos : player.pos;
    this.world.update(dt, this.camera.camera, { x: focus.x, y: 0.5, z: focus.z });
    this._updateHud(dt);
    this._updateAutoSave(dt);
  }

  /** Called by the main loop with the raw wall-clock delta. Repeated multi-second stalls
   *  automatically drop to the safe quality tier once, then stay there. */
  noteLongFrame(seconds) {
    if (!this.ready || this.state === 'loading' || this.engine?.qualityName === 'low') return;
    if (!Number.isFinite(seconds) || seconds < 1.2) return;
    const now = performance.now();
    this._stallTimes = (this._stallTimes || []).filter((t) => now - t < 20000);
    this._stallTimes.push(now);
    if (this._stallTimes.length >= 3 && !this._autoQualityDropped) {
      this._autoQualityDropped = true;
      this.updateSetting('quality', 'low');
      this.ui?.notify?.('FRAME STALLS DETECTED — GRAPHICS AUTO-SET TO LOW', 'warn', 5200);
    }
  }

  _updateLightRig(dt) {
    const rig = this.playerHeadlight;
    if (!rig || !rig.visible) return;
    const v = this.player?.inVehicle;
    let want = 0;
    if (v && v.headlightsOn && !v.destroyed) {
      const fx = Math.sin(v.heading), fz = Math.cos(v.heading);
      const halfLen = (v.size?.length || 4.6) * 0.45;
      rig.position.set(v.pos.x + fx * (halfLen + 0.8), 1.05, v.pos.z + fz * (halfLen + 0.8));
      this._headlightTarget.position.set(v.pos.x + fx * (halfLen + 26), 0.12, v.pos.z + fz * (halfLen + 26));
      want = 55 + (this.world?.nightFactor || 0) * 45;
    }
    rig.intensity = damp(rig.intensity, want, 6, dt);
    this._headlightTarget.updateMatrixWorld?.();
  }

  _resolvePlayerCarCollisions(dt) {
    const pv = this.player.inVehicle;
    if (!pv || pv.destroyed) return;
    for (const other of this.vehicles) {
      if (other === pv || other.destroyed) continue;
      const dx = other.pos.x - pv.pos.x, dz = other.pos.z - pv.pos.z;
      const rr = (pv.radius || 2) + (other.radius || 2);
      const d2 = dx * dx + dz * dz;
      if (d2 > rr * rr || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d, nz = dz / d;
      const overlap = rr - d;
      const pvMass = pv.mass || 1400;
      const otherMass = other.mass || 1400;
      pv.pos.x -= nx * overlap * (otherMass / (pvMass + otherMass));
      pv.pos.z -= nz * overlap * (otherMass / (pvMass + otherMass));
      other.pos.x += nx * overlap * (pvMass / (pvMass + otherMass));
      other.pos.z += nz * overlap * (pvMass / (pvMass + otherMass));
      const rel = (pv.vel.x - other.vel.x) * nx + (pv.vel.z - other.vel.z) * nz;
      pv.vel.x -= nx * rel * 0.55; pv.vel.z -= nz * rel * 0.55;
      other.vel.x = (other.vel.x || 0) + nx * rel * 0.55;
      other.vel.z = (other.vel.z || 0) + nz * rel * 0.55;
      const impact = Math.abs(rel);
      if (impact > 2.5) {
        const dmg = clamp(impact * 1.5, 1, 38);
        pv.damage(dmg * 0.55, { collision: true });
        other.damage(dmg * 0.8, { collision: true });
        this.stats.crashes++;
        if (this.time - this._lastCrashSound > 0.25) {
          this._lastCrashSound = this.time;
          this.audio.play(impact > 8 ? 'crash_hard' : 'crash_soft', { volume: 0.55 });
          this.camera.shake(clamp(impact * 0.035, 0.15, 0.7), 0.25);
          this.effects.spawnImpact(pv.pos.x + nx * 1.8, 0.6, pv.pos.z + nz * 1.8, null, 6);
        }
      }
      other.syncMesh?.(0.016);
      pv.syncMesh?.(0.016);
    }
  }

  _updateAutoSave(dt) {
    this._autoSaveT += dt;
    if (this._autoSaveT > 90 && !this.missions.active && this.state === 'playing') {
      this._autoSaveT = 0;
      this.saveGame('auto');
    }
  }

  // ============================== INTERACTIONS ==============================
  _findNearestVehicle(maxDist = 3.4) {
    const p = this.player;
    let best = null, bestD = maxDist;
    for (const v of this.vehicles) {
      if (v.destroyed) continue;
      if (v === p.inVehicle) continue;
      const d = Math.hypot(v.pos.x - p.pos.x, v.pos.z - p.pos.z);
      const reach = maxDist + Math.max(0, (v.size?.length || 4) * 0.25);
      if (d < reach && d < bestD) { best = v; bestD = d; }
    }
    return best;
  }

  findVehicleExit(v) {
    const fwd = { x: Math.sin(v.heading), z: Math.cos(v.heading) };
    const right = { x: Math.cos(v.heading), z: -Math.sin(v.heading) };
    const candidates = [
      { x: v.pos.x - right.x * 2.3, z: v.pos.z - right.z * 2.3 },
      { x: v.pos.x + right.x * 2.3, z: v.pos.z + right.z * 2.3 },
      { x: v.pos.x - fwd.x * 3.0, z: v.pos.z - fwd.z * 3.0 },
      { x: v.pos.x + fwd.x * 3.0, z: v.pos.z + fwd.z * 3.0 },
    ];
    for (const c of candidates) {
      if (!this.collision.isBlockedAt(c.x, c.z, 0.5)) return c;
    }
    return candidates[0];
  }

  enterVehicle(v) {
    if (!v || this.player.inVehicle) return false;
    if (v.destroyed) { this.ui.notify('IT WON\'T START. IT\'S ON FIRE.', 'bad'); return false; }
    const wasOccupied = !!v.driver;
    if (v.ai) {
      this.traffic.release(v);
    }
    if (this.wanted.copCars.includes(v)) {
      this.wanted._removeCopCar(v, true);
    }
    if (v.driver && v.driver.kind === 'cop') {
      this.wanted.reportCrime('car_jack');
    } else if (wasOccupied) {
      this.wanted.reportCrime('car_jack');
      this.peds.spawnAt(v.pos.x - 2.2, v.pos.z, Math.random() * Math.PI, {});
    }
    v.clearDriver();
    if (!this.vehicles.includes(v)) this.vehicles.push(v);
    this.player.enterVehicle(v);
    this.player.pos.set(v.pos.x, 0, v.pos.z);
    this.stats.vehiclesStolen++;
    if (this.world.nightFactor > 0.4) v.setHeadlights(true);
    this.ui.notify(v.mission ? `${v.missionLabel || 'MISSION VEHICLE'} ACQUIRED` : `${(v.meta?.label || 'VEHICLE').toUpperCase()} ACQUIRED`, 'good', 1800);
    if (!this._driveByTipShown) {
      this._driveByTipShown = true;
      this.schedule(2.2, () => this.ui.notify('DRIVE-BY: FIRE to shoot · AIM to aim up (incl. at the police chopper)', 'info', 4200), 'driveby-tip');
    }
    this.missions?.onPlayerEnteredVehicle?.(v);
    return true;
  }

  exitVehicle() {
    if (!this.player.inVehicle) return false;
    const v = this.player.inVehicle;
    this.player.exitVehicle(this.findVehicleExit(v));
    this.camera.snapBehind(this.player.heading);
    return true;
  }

  _interactionOptions() {
    const p = this.player;
    const opts = [];
    if (p.inVehicle) {
      opts.push({ key: 'F', text: `Exit ${p.inVehicle.mission ? 'mission vehicle' : (p.inVehicle.meta?.label || 'vehicle')}`, action: 'exit' });
      return opts;
    }
    const nearV = this._findNearestVehicle();
    if (nearV) {
      opts.push({
        key: 'F',
        text: nearV.mission ? 'Enter mission vehicle' : nearV.driver ? 'Steal vehicle' : 'Enter vehicle',
        action: 'enter', vehicle: nearV,
      });
    }
    const lms = this.world.city.landmarks || {};
    const near = (key, r = 5) => {
      const lm = lms[key];
      if (!lm) return null;
      const d = Math.hypot(p.pos.x - lm.x, p.pos.z - lm.z);
      return d <= r ? lm : null;
    };
    if (near('hospital', 6)) {
      opts.push({ key: 'E', text: `Treatment — $${GUN_SHOP.healthPrice}`, action: 'hospital' });
    }
    const gun = near('gunshop', 6);
    if (gun) {
      const offer = this._gunShopOffer();
      if (offer) opts.push({ key: 'E', text: offer.text, action: 'gunshop', offer });
    }
    if (near('safehouse', 6)) {
      opts.push({ key: 'E', text: 'Save game & rest', action: 'safehouse' });
    }
    return opts;
  }

  _gunShopOffer() {
    const p = this.player;
    const shopOrder = ['smg', 'shotgun', 'carbine', 'sniper', 'grenade'];
    for (const id of shopOrder) {
      if (p.weapons[id]?.owned) continue;
      const def = WEAPONS[id];
      const price = GUN_SHOP[`${id}Price`] || def.price;
      return { kind: 'weapon', id, price, text: `Buy ${def.name} — $${price.toLocaleString()}` };
    }
    const fullAmmo = WEAPON_ORDER.every((id) => {
      const st = p.weapons[id];
      return !st.owned || (st.mag >= WEAPONS[id].magSize && st.reserve >= WEAPONS[id].reserveMax);
    });
    if (!fullAmmo || p.armor < 100) return { kind: 'restock', price: GUN_SHOP.restockPrice, text: `Restock ammo & armor — $${GUN_SHOP.restockPrice}` };
    return { kind: 'none', price: 0, text: 'Gun shop — fully stocked' };
  }

  _updateInteractions(dt) {
    const input = this.input;
    const opts = this._interactionOptions();
    const opt = opts[0] || null;
    this._interaction = opt;
    if (opt) {
      const key = opt.key;
      this.ui.setPrompt(key, opt.text);
      const pressed = key === 'F'
        ? (input.justPressed('KeyF') || input.justPressed('virtualEnter'))
        : (input.justPressed('KeyE') || input.justPressed('virtualEnter'));
      if (pressed) this._performInteraction(opt);
    } else {
      this.ui.setPrompt(null);
    }
  }

  _performInteraction(opt) {
    const p = this.player;
    if (!opt) return;
    switch (opt.action) {
      case 'enter':
        this.enterVehicle(opt.vehicle);
        break;
      case 'exit':
        this.exitVehicle();
        break;
      case 'hospital': {
        const price = GUN_SHOP.healthPrice;
        if (this.money < price) { this.ui.notify('NOT ENOUGH CASH FOR TREATMENT', 'bad'); this.audio.play('empty'); return; }
        if (p.health >= p.maxHealth && p.armor >= 100) { this.ui.notify('YOU\'RE ALREADY IN ONE PIECE', 'info'); return; }
        this.money -= price;
        p.heal(100);
        p.addArmor(50);
        this.audio.play('health', { volume: 0.6 });
        this.ui.notify(`PATCHED UP  -$${price}`, 'good');
        this.ui.setMoney(this.money);
        this.saveGame('hospital');
        break;
      }
      case 'gunshop': {
        const offer = opt.offer;
        if (!offer || offer.kind === 'none') { this.ui.notify('"Come back when you need something louder."', 'info'); return; }
        if (this.money < offer.price) { this.ui.notify('NOT ENOUGH CASH', 'bad'); this.audio.play('empty'); return; }
        this.money -= offer.price;
        if (offer.kind === 'weapon') {
          p.giveWeapon(offer.id, { mag: WEAPONS[offer.id].magSize, reserve: WEAPONS[offer.id].startReserve });
          this.ui.notify(`${WEAPONS[offer.id].name} PURCHASED`, 'good');
        } else {
          p.refillAmmo();
          p.addArmor(100);
          this.ui.notify('AMMO & ARMOR RESTOCKED', 'good');
        }
        this.audio.play('cash', { volume: 0.6 });
        this.ui.setMoney(this.money);
        this.saveGame('gunshop');
        break;
      }
      case 'safehouse': {
        p.heal(100);
        p.addArmor(25);
        this.saveGame('safehouse');
        this.audio.play('pickup', { volume: 0.5 });
        this.ui.notify('SAVED AT THE SAFEHOUSE', 'good');
        break;
      }
      default:
        break;
    }
  }

  // ============================== HUD ==============================
  _updateHud(dt, force = false) {
    const p = this.player;
    if (!p) return;
    const ui = this.ui;
    ui.setMoney(this.money);
    ui.setVitals(p.health, p.armor, p.maxHealth);
    ui.setClock(this.world.hours);
    ui.setDistrict(this.world.districtAt(p.pos.x, p.pos.z));
    const def = p.weapon;
    const st = p.weaponState;
    ui.setWeapon(def.name, def.type, st.mag, st.reserve, p.reloadTimer > 0, !!this.cheats.infiniteAmmo);
    ui.setCollectibles(this.collectedTapes.length, this.tapeEntities.length || 10);
    ui.setMission(this.missions.active ? this.missions.getHudInfo() : null);
    ui.setSpeed(p.inVehicle && !p.inVehicle.destroyed ? p.inVehicle : null);
    ui.setTouchVehicleMode?.(!!p.inVehicle);
    ui.setReticle(!!(p.aiming && this.state === 'playing'));
    ui.setScope?.(!!(p.aiming && !p.inVehicle && p.weapon?.scope));
    ui.setWaypointHud(this.getWaypointDistance());
    const wanted = this.wanted;
    if (wanted) {
      if (wanted.level > 0) {
        if (wanted.evading) {
          const left = 1 + Math.max(0, Math.ceil((wanted.heat - 0.01) / (wanted.evadeDecayRate || 0.8)));
          ui.setWantedTimer(`SEARCHING — STAY HIDDEN ${left}s`);
        } else if (wanted.hiddenTime > 0) {
          ui.setWantedTimer(`HIDING… ${Math.ceil(Math.max(0, (wanted.evadeHoldTime || 5) - wanted.hiddenTime))}s`);
        } else {
          ui.setWantedTimer('POLICE ACTIVE');
        }
      } else {
        ui.setWantedTimer(null);
      }
    }
    ui.setTouchVisible(this.ui.isTouch && this.state === 'playing');
  }

  // ============================== TIMERS ==============================
  schedule(delay, fn, id = null) {
    if (id) this.timers = this.timers.filter((t) => t.id !== id);
    this.timers.push({ t: this.time + delay, fn, id: id || `t${++this._timerSeq}` });
    return id;
  }

  _updateTimers(dt) {
    if (!this.timers.length) return;
    const due = [];
    this.timers = this.timers.filter((t) => {
      if (t.t <= this.time) { due.push(t); return false; }
      return true;
    });
    for (const t of due) {
      try { t.fn(); } catch (err) { console.error('timer error', err); this.errors.push(String(err)); }
    }
  }

  // ============================== VEHICLE EVENTS ==============================
  onVehicleCollision(vehicle, impact) {
    if (this.time - this._lastCrashSound < 0.2) return;
    this._lastCrashSound = this.time;
    this.audio.play(impact > 8 ? 'crash_hard' : 'crash_soft', { volume: clamp(impact / 24, 0.25, 0.7) });
    if (vehicle === this.player.inVehicle) {
      this.camera.shake(clamp(impact * 0.04, 0.18, 0.7), 0.3);
      this.effects.spawnImpact(vehicle.pos.x, 0.6, vehicle.pos.z, null, 5);
    }
  }

  onVehicleExploded(vehicle, source = {}) {
    const { x, z } = vehicle.pos;
    const wasOccupied = this.player.inVehicle === vehicle;
    this.effects.spawnExplosion(x, 1.1, z, { size: 3.4 });
    this.audio.play('explosion', { volume: 0.9 });
    this.camera.shake(1.0, 0.8);
    if (wasOccupied) {
      // Eject first, then apply a survivable blast. Losing your car is expensive; it
      // should not be an automatic death sentence.
      this._parkVehicleAfterDeath(vehicle);
      this._leaveVehicle(true);
      this.player.takeDamage(18, { source: 'vehicle_explosion', vehicle });
    }
    this.combat.explosionDamage(x, 1, z, 8, 95, { vehicle, skipPlayer: wasOccupied });
    this.stats.crashes++;
    if (source.player || vehicle.isPlayerCar || wasOccupied) {
      this.wanted.reportCrime('explosion');
    }
    this.scheduleWreckCleanup(vehicle, 18);
    // burning wreck smoke for a while
    let ticks = 0;
    const burn = () => {
      if (!vehicle.mesh?.parent) return;
      this.effects.spawnSmoke(x, 1.2, z, 2, { color: 0x2b2730, size: 2.2, life: 3.5, spread: 1.4, rise: 2 });
      if (ticks++ < 10) this.schedule(0.7, burn, `burn-${vehicle.id}-${ticks}`);
    };
    burn();
    // police cars are removed from the response list
    if (this.wanted?.copCars.includes(vehicle)) this.wanted._removeCopCar(vehicle);
    // darken the wreck
    vehicle.mesh?.traverse?.((o) => {
      if (o.isMesh && o.material && o.material.color && !o.material.__wrecked) {
        o.material = o.material.clone();
        o.material.color.multiplyScalar(0.25);
        o.material.__wrecked = true;
      }
    });
  }

  onPedKilled(ped, source = {}) {
    this.effects.spawnBlood(ped.pos.x, 0.9, ped.pos.z);
    if (source.byPlayer) this.stats.pedsKilled = (this.stats.pedsKilled || 0) + 1;
  }

  onHostileKilled(hostile, source = {}) {
    this.effects.spawnBlood(hostile.pos.x, 1.0, hostile.pos.z);
    if (hostile.kind === 'cop') {
      this.wanted?.reportCrime('cop_kill');
    }
  }

  collectTape(pickup, label) {
    const entry = pickup?.tapeEntry;
    if (!entry || entry.collected) return;
    entry.collected = true;
    entry.pickup = null;
    this.collectedTapes.push(entry.id);
    this.stats.tapesFound = this.collectedTapes.length;
    this.money += 100;
    this.ui.setMoney(this.money);
    this.ui.setCollectibles(this.collectedTapes.length, this.tapeEntities.length || 10);
    this.ui.notify(`MIXTAPE FOUND — ${label}  (+$100)`, 'money');
    this.audio.play('cash', { volume: 0.4 });
    if (this.collectedTapes.length >= (this.tapeEntities.length || 10)) {
      this.money += 2000;
      this.ui.setMoney(this.money);
      this.ui.banner('SIDE JOB COMPLETE', 'NEON TAPE HUNT', '+$2,000', 'pass');
      this.ui.activity('COMPLETED', 'NEON TAPE HUNT', 'You found every mixtape in Sunset City. The DJ owes you a drink.');
      this.audio.play('mission_pass', { volume: 0.7 });
    }
    this.saveGame('tape');
  }

  addMoney(amount, reason = '') {
    this.money += amount;
    this.ui.setMoney(this.money);
    if (amount > 0) this.ui.notify(`+${formatMoney(amount)}`, 'money');
    this.events?.emit?.('moneyChanged', this.money);
  }

  onFinale() {
    if (this._finale) return;
    this._finale = true;
    this._endingShown = true;
    this.schedule(4, () => {
      this.ui.banner('STORY COMPLETE', 'THE CITY IS YOURS', 'FREE ROAM UNLOCKED', 'pass', 6000);
      this.ui.activity('SUNSET CITY', 'THE CITY IS YOURS', 'Story complete. Keep the streets warm. Try the side jobs, find every mixtape, or see how long five stars lasts.');
      this.saveGame('finale');
    }, 'finale');
  }

  // ============================== DEBUG API ==============================
  debugTeleport(x, z) {
    const px = Number(x), pz = Number(z);
    if (this.player.inVehicle) {
      const v = this.player.inVehicle;
      v.teleport(px, pz, v.heading);
      this.player.pos.set(px, 0, pz);
    } else {
      this.player.setPosition(px, pz, this.player.heading);
    }
    this.camera.snapBehind(this.player.heading);
    this.player.setHidden(false);
    return this.getState();
  }

  debugTeleportTo(key) {
    const lm = this.world?.city?.landmarks?.[key];
    if (!lm) return { error: `no landmark ${key}` };
    return this.debugTeleport(lm.x, lm.z);
  }

  debugLook(dx, dy) {
    this.camera.yaw -= dx;
    this.camera.pitch = clamp(this.camera.pitch + dy, -1.15, 1.18);
  }

  debugStartMission(id) {
    const def = MISSION_BY_ID[id] || MISSIONS.find((m) => m.id === id) || MISSIONS[0];
    this.missions.startMission(def);
    return this.missions.active?.def.id;
  }

  debugSetWanted(n) { this.wanted.setWanted(n); return this.wanted.level; }
  debugClearWanted() { this.wanted.clearAll(); return this.wanted.level; }
  debugGiveWeapon(id) { this.player.giveWeapon(id); return this.player.weaponId; }
  debugSpawnVehicle(model = 'stallion') {
    const p = this.player;
    const fwd = { x: Math.sin(p.heading), z: Math.cos(p.heading) };
    const x = p.pos.x + fwd.x * 5, z = p.pos.z + fwd.z * 5;
    const v = new Vehicle(this, { model, x, z, heading: p.heading });
    this.vehicles.push(v);
    return v.id;
  }
  debugSpawnCarNear(model = 'stallion') { return this.debugSpawnVehicle(model); }
  debugAddMoney(n) { this.addMoney(Number(n) || 0, 'debug'); return this.money; }
  debugHeal() { this.player.heal(100); this.player.addArmor(100); return this.player.health; }
  debugKillPlayer() { this.player.takeDamage(9999, { debug: true }); return this.state; }
  debugSetTime(hour) { this.world.setTimeOfDay(hour); return this.world.hours; }
  debugSetQuality(q) { this.updateSetting('quality', q); return this.engine.qualityName; }
  debugSave() { return this.saveGame('debug'); }
  debugContinue() { this.continueGame(); }
  debugNew() { this.newGame(); }
  debugCompleteMission() { if (this.missions.active) this.missions.completeMission(); return !!this.missions.active; }
  debugFailMission(reason = 'debug') { this.missions.failMission(reason); }
  debugSetPlayerPos(x, z) { return this.debugTeleport(x, z); }
  debugStepMission() { if (this.missions.active) this.missions._nextStep(); }
  debugFreeze(v) { this._debugFrozen = v; }
  debugSkipDialogue() { this.ui.finishDialogue(); return true; }
  /** Fast-forward game simulation without rendering (for automated tests). */
  debugAdvance(seconds = 1) {
    if (this.state !== 'playing') return this.getState();
    let left = Math.min(60, Math.max(0, Number(seconds) || 0));
    const step = 1 / 30;
    let guard = 0;
    while (left > 0 && guard++ < 3600) {
      const dt = Math.min(step, left);
      this.time += dt;
      this.playTime += dt;
      this.stats.playTime = this.playTime;
      this._updateTimers(dt);
      this._updateGameplay(dt);
      left -= dt;
    }
    this.ui.refresh(0.016);
    return this.getState();
  }
  debugKillMissionEnemies() {
    const enemies = this.missions?.enemies || [];
    for (const e of enemies) {
      if (e.alive) e.takeDamage(999, { byPlayer: true, fromPlayer: true, source: 'debug' });
    }
    return enemies.length;
  }
  debugEnterMissionVehicle() {
    const v = this.missions?.missionVehicle;
    if (!v) return false;
    if (this.player.inVehicle) this.exitVehicle();
    this.debugTeleport(v.pos.x + 2, v.pos.z);
    return this.enterVehicle(v);
  }
  debugAdvanceMissionTimer(seconds = 1) {
    if (this.missions?.active?.stepTimer > 0) this.missions.active.stepTimer = Math.max(0.05, this.missions.active.stepTimer - seconds);
    return this.missions?.active?.stepTimer ?? null;
  }
  debugKillGangsters() {
    for (const g of [...this.gangsters]) if (g.alive) g.takeDamage(999, { byPlayer: true, fromPlayer: true, source: 'debug' });
    return this.gangsters.length;
  }

  getState() {
    const p = this.player;
    return {
      ready: this.ready,
      version: this.version,
      state: this.state,
      money: this.money,
      health: p ? Math.round(p.health) : null,
      armor: p ? Math.round(p.armor) : null,
      dead: p ? p.dead : null,
      player: p ? { x: +p.pos.x.toFixed(2), y: +p.pos.y.toFixed(2), z: +p.pos.z.toFixed(2), heading: +p.heading.toFixed(2) } : null,
      inVehicle: p?.inVehicle ? { id: p.inVehicle.id, model: p.inVehicle.model, speed: +(p.inVehicle.speedMps || 0).toFixed(2) } : null,
      wanted: this.wanted?.level ?? 0,
      mission: this.missions?.active ? {
        id: this.missions.active.def.id,
        title: this.missions.active.def.title,
        step: this.missions.active.stepIndex,
        type: this.missions.active.step?.type,
        objective: this.missions.active.step?.text,
        timer: this.missions.active.stepTimer,
        target: this.missions.getTargetPosition(),
      } : null,
      nextMission: this.missions?.nextMission()?.id || null,
      vehicles: this.vehicles?.length || 0,
      traffic: this.traffic?.cars.length || 0,
      peds: this.peds?.list.length || 0,
      cops: (this.wanted?.cops.length || 0) + (this.wanted?.copCars.length || 0),
      gangsters: this.gangsters?.length || 0,
      tapes: this.collectedTapes.length,
      completedMissions: this.missions?.completed || [],
      fps: Math.round(this.realFps || this.fps),
      simFps: Math.round(this.fps),
      errors: this.errors.slice(-3),
      quality: this.engine.qualityName,
      hour: +(this.world?.hours || 0).toFixed(2),
      nightFactor: +(this.world?.nightFactor || 0).toFixed(2),
      drawCalls: this.engine.renderer.info.render.calls,
      triangles: this.engine.renderer.info.render.triangles,
    };
  }
}


