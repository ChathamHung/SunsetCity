// World facade: owns the city and atmosphere, advances the day/night cycle.
import * as THREE from 'three';
import { buildCity } from './city.js';
import { createAtmosphere } from './atmosphere.js';

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

export class World {
  constructor(engine) {
    this.engine = engine;
    this.scene = engine.scene;
    this.city = null;
    this.atmosphere = null;
    this.time = 0;
    this.hours = 18.25;
    this.nightFactor = 0;
    this.ready = false;
  }

  async build({ quality = 'high', seed = 20260607, dayLength = 600 } = {}, onProgress = () => {}) {
    onProgress('PAVING THE BOULEVARDS', 0.06);
    await nextFrame();
    this.city = buildCity(this.scene, { quality, seed });
    // Normalise landmark access to a name-keyed map (city.js exposes an array).
    if (Array.isArray(this.city.landmarks)) {
      const list = this.city.landmarks;
      const map = {};
      for (const lm of list) map[lm.name] = lm;
      this.city.landmarkList = list;
      this.city.landmarks = map;
    }
    onProgress('RAISING THE SKYLINE', 0.12);
    await nextFrame();
    onProgress('LIGHTING THE NEON', 0.16);
    this.atmosphere = createAtmosphere(this.scene, this.engine.renderer, { quality, dayLength });
    onProgress('HANGING THE SUN', 0.19);
    await nextFrame();
    this.atmosphere.setQuality?.(quality);
    // Extra readability fill so shadowed streets aren't crushed to black at dusk.
    this.fillAmbient = new THREE.AmbientLight(0xb9a4d6, 0.32);
    this.fillAmbient.name = 'GameplayFill';
    this.scene.add(this.fillAmbient);
    this.fillDir = new THREE.DirectionalLight(0x92a8ff, 0.26);
    this.fillDir.position.set(160, 120, -220);
    this.fillDir.name = 'GameplayFillDir';
    this.scene.add(this.fillDir);
    // Keep sun shadow quality in sync when the player changes settings.
    this.engine.applyShadowSettings = () => this.atmosphere?.setQuality?.(this.engine.qualityName);
    this.ready = true;
    this.hours = this.atmosphere?.hours ?? 18.25;
    this.nightFactor = this.atmosphere?.nightFactor ?? 0;
    return this;
  }

  update(dt, camera, focus) {
    this.time += dt;
    if (this.atmosphere) {
      const focusPos = focus || { x: 0, y: 0, z: 0 };
      this.atmosphere.update(dt, camera, focusPos, this.engine.qualityName);
      this.hours = this.atmosphere.hours ?? this.hours;
      this.nightFactor = this.atmosphere.nightFactor ?? 0;
    }
    if (this.city) {
      this.city.update?.(dt, this.time);
      this.city.updateNight?.(this.nightFactor);
    }
    if (this.fillAmbient && this.fillDir) {
      const nf = this.nightFactor || 0;
      this.fillAmbient.intensity = 0.3 - nf * 0.1;
      this.fillDir.intensity = 0.24 - nf * 0.08;
    }
  }

  setQuality(quality) {
    this.atmosphere?.setQuality?.(quality);
    this.city?.setQuality?.(quality);
  }

  setTimeOfDay(hour) {
    this.atmosphere?.setHour?.(hour);
  }

  districtAt(x, z) {
    return this.city?.districtAt?.(x, z) || 'SUNSET BAY';
  }

  get landmarks() { return this.city?.landmarks || {}; }
  get bounds() { return this.city?.bounds || { minX: -500, maxX: 500, minZ: -500, maxZ: 500 }; }

  dispose() {
    this.city?.dispose?.();
    this.atmosphere?.dispose?.();
    this.scene.remove(this.fillAmbient);
    this.scene.remove(this.fillDir);
    this.ready = false;
  }
}
