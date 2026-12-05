// Transient visual effects: tracers, sparks, smoke, explosions, flashes — pooled and cheap.
import * as THREE from 'three';

const MAX_TRACERS = 40;
const MAX_SPARKS = 420;
const MAX_SMOKE = 220;

function makeSoftCircleTexture(size = 64, inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.45, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'effects';
    scene.add(this.group);
    this.softTex = makeSoftCircleTexture();
    this._initTracers();
    this._initSparks();
    this._initSmoke();
    this._initExplosionFlash();
    this.flashes = [];
    this.shakeCallbacks = [];
  }

  _initTracers() {
    const positions = new Float32Array(MAX_TRACERS * 2 * 3);
    const colors = new Float32Array(MAX_TRACERS * 2 * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    this.tracers = new THREE.LineSegments(geo, mat);
    this.tracers.frustumCulled = false;
    this.tracerData = [];
    for (let i = 0; i < MAX_TRACERS; i++) this.tracerData.push({ life: 0, x1: 0, y1: 0, z1: 0, x2: 0, y2: 0, z2: 0 });
    this.tracerNext = 0;
    this.group.add(this.tracers);
  }

  _initSparks() {
    const positions = new Float32Array(MAX_SPARKS * 3);
    const colors = new Float32Array(MAX_SPARKS * 3);
    const sizes = new Float32Array(MAX_SPARKS);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    const mat = new THREE.PointsMaterial({
      size: 0.14, vertexColors: true, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
    });
    this.sparks = new THREE.Points(geo, mat);
    this.sparks.frustumCulled = false;
    this.sparkData = [];
    for (let i = 0; i < MAX_SPARKS; i++) this.sparkData.push({ life: 0, maxLife: 1, vx: 0, vy: 0, vz: 0, gravity: 12 });
    this.sparkNext = 0;
    this.group.add(this.sparks);
  }

  _initSmoke() {
    const positions = new Float32Array(MAX_SMOKE * 3);
    const colors = new Float32Array(MAX_SMOKE * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 1.4, map: this.softTex, vertexColors: true, transparent: true,
      opacity: 0.25, depthWrite: false, sizeAttenuation: true, blending: THREE.NormalBlending,
    });
    this.smoke = new THREE.Points(geo, mat);
    this.smoke.frustumCulled = false;
    this.smokeData = [];
    for (let i = 0; i < MAX_SMOKE; i++) this.smokeData.push({ life: 0, maxLife: 1, vx: 0, vy: 0, vz: 0, growth: 1, shade: 1 });
    this.smokeNext = 0;
    this.group.add(this.smoke);
  }

  _initExplosionFlash() {
    this.flashMeshes = [];
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.SpriteMaterial({ map: this.softTex, color: 0xffb35c, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
      const s = new THREE.Sprite(mat);
      s.scale.set(1, 1, 1);
      s.userData = { life: 0, maxLife: 0.5, size: 1 };
      s.visible = false;
      this.group.add(s);
      this.flashMeshes.push(s);
    }
  }

  spawnTracer(x1, y1, z1, x2, y2, z2, color = 0xffe6a8) {
    const d = this.tracerData[this.tracerNext];
    d.life = 0.075; d.maxLife = 0.075;
    d.x1 = x1; d.y1 = y1; d.z1 = z1;
    d.x2 = x2; d.y2 = y2; d.z2 = z2;
    d.color = color;
    this.tracerNext = (this.tracerNext + 1) % MAX_TRACERS;
  }

  spawnImpact(x, y, z, normal = null, count = 7, color = 0xffcb7a) {
    const dirX = normal?.x ?? 0, dirY = normal?.y ?? 1, dirZ = normal?.z ?? 0;
    for (let i = 0; i < count; i++) {
      const d = this.sparkData[this.sparkNext];
      d.life = 0.18 + Math.random() * 0.35; d.maxLife = d.life;
      d.x = x; d.y = y; d.z = z;
      const spread = 3.4;
      d.vx = dirX * 3 + (Math.random() - 0.5) * spread;
      d.vy = dirY * 2.5 + Math.random() * 2.4;
      d.vz = dirZ * 3 + (Math.random() - 0.5) * spread;
      d.gravity = 11;
      d.r = ((color >> 16) & 255) / 255;
      d.g = ((color >> 8) & 255) / 255;
      d.b = (color & 255) / 255;
      this.sparkNext = (this.sparkNext + 1) % MAX_SPARKS;
    }
  }

  spawnBlood(x, y, z) {
    this.spawnImpact(x, y, z, { x: 0, y: 0.6, z: 0 }, 5, 0x9c1d36);
  }

  spawnMuzzleFlash(x, y, z, dirX, dirY, dirZ) {
    const mesh = this.flashMeshes.find((m) => !m.visible);
    if (!mesh) return;
    mesh.visible = true;
    mesh.position.set(x + dirX * 0.65, y + dirY * 0.65, z + dirZ * 0.65);
    mesh.userData.life = 0.06;
    mesh.userData.maxLife = 0.06;
    mesh.userData.size = 0.9 + Math.random() * 0.5;
    mesh.material.color.setHex(0xffd9a0);
    mesh.scale.setScalar(mesh.userData.size);
  }

  spawnSmoke(x, y, z, count = 1, { color = 0x8a8290, size = 1.4, life = 3.5, spread = 1.2, rise = 1.5 } = {}) {
    for (let i = 0; i < count; i++) {
      const s = this.smokeData[this.smokeNext];
      s.life = life * (0.6 + Math.random() * 0.7); s.maxLife = s.life;
      s.x = x + (Math.random() - 0.5) * spread;
      s.y = y + Math.random() * spread * 0.6;
      s.z = z + (Math.random() - 0.5) * spread;
      s.vx = (Math.random() - 0.5) * 1.2;
      s.vy = rise * (0.5 + Math.random());
      s.vz = (Math.random() - 0.5) * 1.2;
      s.growth = 0.55 + Math.random() * 0.8;
      s.shade = 0.6 + Math.random() * 0.4;
      s.size = size;
      s.r = ((color >> 16) & 255) / 255;
      s.g = ((color >> 8) & 255) / 255;
      s.b = (color & 255) / 255;
      this.smokeNext = (this.smokeNext + 1) % MAX_SMOKE;
    }
  }

  spawnExplosion(x, y, z, { size = 3.2, damageRadius = 7 } = {}) {
    // flash sprites
    for (let i = 0; i < 3; i++) {
      const mesh = this.flashMeshes.find((m) => !m.visible) || this.flashMeshes[i];
      mesh.visible = true;
      mesh.position.set(x + (Math.random() - 0.5) * 1.6, y + 0.8 + Math.random() * 1.5, z + (Math.random() - 0.5) * 1.6);
      mesh.userData.life = 0.5 + i * 0.12;
      mesh.userData.maxLife = 0.5 + i * 0.12;
      mesh.userData.size = size * (1.6 + Math.random() * 0.9);
      mesh.material.color.setHex(i === 0 ? 0xfff2cc : 0xff9a3d);
      mesh.scale.setScalar(mesh.userData.size * 0.4);
      mesh.material.opacity = 0.95;
    }
    this.spawnImpact(x, y + 0.8, z, { x: 0, y: 1, z: 0 }, 36, 0xffb15c);
    this.spawnSmoke(x, y + 1.3, z, Math.round(size * 4), { color: 0x2c2630, size: 2.6, life: 4.5, spread: 2.4, rise: 2.2 });
    this.spawnSmoke(x, y + 0.7, z, Math.round(size * 3), { color: 0xff8b3d, size: 2.0, life: 1.1, spread: 2.2, rise: 3.2 });
    return { damageRadius };
  }

  shake(strength = 0.4, duration = 0.4) {
    for (const cb of this.shakeCallbacks) cb(strength, duration);
  }

  update(dt) {
    // tracers
    const tpos = this.tracers.geometry.attributes.position.array;
    const tcol = this.tracers.geometry.attributes.color.array;
    for (let i = 0; i < MAX_TRACERS; i++) {
      const d = this.tracerData[i];
      const idx = i * 6;
      if (d.life > 0) {
        d.life = Math.max(0, d.life - dt);
        const a = d.life / d.maxLife;
        tpos[idx] = d.x1; tpos[idx + 1] = d.y1; tpos[idx + 2] = d.z1;
        tpos[idx + 3] = d.x2; tpos[idx + 4] = d.y2; tpos[idx + 5] = d.z2;
        const r = ((d.color >> 16) & 255) / 255, g = ((d.color >> 8) & 255) / 255, b = (d.color & 255) / 255;
        tcol[idx] = r * a; tcol[idx + 1] = g * a; tcol[idx + 2] = b * a;
        tcol[idx + 3] = r * a * 0.6; tcol[idx + 4] = g * a * 0.6; tcol[idx + 5] = b * a * 0.6;
      } else {
        tpos[idx] = tpos[idx + 3] = 0;
        tpos[idx + 1] = tpos[idx + 4] = -100;
        tcol[idx] = tcol[idx + 1] = tcol[idx + 2] = 0;
        tcol[idx + 3] = tcol[idx + 4] = tcol[idx + 5] = 0;
      }
    }
    this.tracers.geometry.attributes.position.needsUpdate = true;
    this.tracers.geometry.attributes.color.needsUpdate = true;

    // sparks
    const spos = this.sparks.geometry.attributes.position.array;
    const scol = this.sparks.geometry.attributes.color.array;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const d = this.sparkData[i];
      const idx = i * 3;
      if (d.life > 0) {
        d.life = Math.max(0, d.life - dt);
        d.vy -= d.gravity * dt;
        d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
        if (d.y < 0.03) { d.y = 0.03; d.vy *= -0.35; d.vx *= 0.7; d.vz *= 0.7; }
        const a = d.life / d.maxLife;
        spos[idx] = d.x; spos[idx + 1] = d.y; spos[idx + 2] = d.z;
        scol[idx] = d.r * a; scol[idx + 1] = d.g * a; scol[idx + 2] = d.b * a;
      } else {
        spos[idx + 1] = -100; scol[idx] = scol[idx + 1] = scol[idx + 2] = 0;
      }
    }
    this.sparks.geometry.attributes.position.needsUpdate = true;
    this.sparks.geometry.attributes.color.needsUpdate = true;

    // smoke
    const mpos = this.smoke.geometry.attributes.position.array;
    const mcol = this.smoke.geometry.attributes.color.array;
    for (let i = 0; i < MAX_SMOKE; i++) {
      const d = this.smokeData[i];
      const idx = i * 3;
      if (d.life > 0) {
        d.life = Math.max(0, d.life - dt);
        d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
        d.vy *= 1 - 0.35 * dt;
        const a = (d.life / d.maxLife) * 0.42;
        mpos[idx] = d.x; mpos[idx + 1] = d.y; mpos[idx + 2] = d.z;
        mcol[idx] = d.r * d.shade * a; mcol[idx + 1] = d.g * d.shade * a; mcol[idx + 2] = d.b * d.shade * a;
      } else {
        mpos[idx + 1] = -100; mcol[idx] = mcol[idx + 1] = mcol[idx + 2] = 0;
      }
    }
    this.smoke.geometry.attributes.position.needsUpdate = true;
    this.smoke.geometry.attributes.color.needsUpdate = true;

    // explosion flash sprites
    for (const m of this.flashMeshes) {
      if (!m.visible) continue;
      m.userData.life -= dt;
      const t = 1 - m.userData.life / m.userData.maxLife;
      m.material.opacity = Math.max(0, 0.95 * (1 - t));
      m.scale.setScalar(m.userData.size * (0.5 + t * 1.4));
      if (m.userData.life <= 0) { m.visible = false; m.material.opacity = 0; }
    }
  }

  clear() {
    for (const d of this.tracerData) d.life = 0;
    for (const d of this.sparkData) d.life = 0;
    for (const d of this.smokeData) d.life = 0;
    for (const m of this.flashMeshes) { m.visible = false; m.material.opacity = 0; }
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose?.();
      if (o.material) { o.material.map?.dispose?.(); o.material.dispose?.(); }
    });
    this.scene.remove(this.group);
  }
}
