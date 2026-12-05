// Pickups: cash, health, armor, ammo and hidden mixtapes with floating icons.
import * as THREE from 'three';
import { WEAPONS } from '../data/weapons.js';

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(48, 48, 2, 48, 48, 46);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.35)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 96, 96);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const CASH_COLORS = [0xffd54a, 0x8affc1, 0xff9a3d];

export class Pickups {
  constructor(game) {
    this.game = game;
    this.group = new THREE.Group();
    this.group.name = 'pickups';
    game.scene.add(this.group);
    this.list = [];
    this.glowTex = makeGlowTexture();
    this._t = 0;
  }

  _makeIcon(type, amount = 0) {
    const g = new THREE.Group();
    const mat = (color, emissive = color) => new THREE.MeshStandardMaterial({
      color, emissive, emissiveIntensity: 0.85, roughness: 0.4, metalness: 0.25,
    });
    if (type === 'cash') {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.3), mat(0x7fe3a0, 0x2e9e63));
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.32), mat(0xf2e6c8, 0xb8a878));
      g.add(m, band);
      g.userData.color = 0x7fe3a0;
    } else if (type === 'health') {
      const a = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.13, 0.14), mat(0xff5470, 0xa00f2a));
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.42, 0.14), mat(0xff5470, 0xa00f2a));
      g.add(a, b);
      g.userData.color = 0xff5470;
    } else if (type === 'armor') {
      const s = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.32, 0.12, 6), mat(0x5ec1ff, 0x1d6fa8));
      s.rotation.x = Math.PI / 2;
      s.scale.y = 1.2;
      g.add(s);
      g.userData.color = 0x5ec1ff;
    } else if (type === 'ammo') {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.24, 0.26), mat(0x4a4438, 0x1f1c16));
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.28), mat(0xffc94a, 0x9e7410));
      stripe.position.y = 0.07;
      g.add(box, stripe);
      g.userData.color = 0xffc94a;
    } else if (type === 'tape') {
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.3, 0.1), mat(0x2b2233, 0x120d18));
      body.rotation.x = -0.3;
      const label = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.012), mat(0xece3d0, 0x8a6f4a));
      label.position.set(0, 0.02, 0.056);
      label.rotation.x = -0.3;
      const spool1 = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.108, 10), mat(0x8a7fa0));
      const spool2 = spool1.clone();
      spool1.position.set(-0.12, 0, 0.055); spool2.position.set(0.12, 0, 0.055);
      spool1.rotation.x = Math.PI / 2; spool2.rotation.x = Math.PI / 2;
      g.add(body, label, spool1, spool2);
      g.userData.color = 0xffd54a;
    }
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex, color: g.userData.color || 0xffffff, transparent: true,
      opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glow.scale.setScalar(type === 'tape' ? 2.1 : 1.6);
    g.add(glow);
    g.userData.glow = glow;
    g.userData.type = type;
    g.userData.amount = amount;
    return g;
  }

  spawn(type, x, z, amount = 0, opts = {}) {
    if (this.list.length > 60) {
      const old = this.list.shift();
      this.group.remove(old.mesh);
    }
    const mesh = this._makeIcon(type, amount);
    const y = opts.y ?? 0.75;
    mesh.position.set(x, y, z);
    mesh.rotation.y = Math.random() * Math.PI * 2;
    this.group.add(mesh);
    const pickup = {
      type, amount, x, z, mesh, baseY: y,
      radius: type === 'tape' ? 1.8 : 1.5,
      phase: Math.random() * Math.PI * 2,
      persistent: !!opts.persistent,
      label: opts.label || null,
      lifetime: opts.lifetime ?? (type === 'cash' ? 45 : 90),
    };
    this.list.push(pickup);
    return pickup;
  }

  spawnCash(x, z, amount) {
    const a = Math.max(5, Math.round(amount / 5) * 5);
    return this.spawn('cash', x, z, a, { lifetime: 60 });
  }
  spawnHealth(x, z, amount = 35, opts = {}) { return this.spawn('health', x, z, amount, opts); }
  spawnArmor(x, z, amount = 50, opts = {}) { return this.spawn('armor', x, z, amount, opts); }
  spawnAmmo(x, z, amount = 24) { return this.spawn('ammo', x, z, amount, { lifetime: 60 }); }
  spawnTape(x, z, label = 'MIXTAPE') { return this.spawn('tape', x, z, 1, { persistent: true, label, lifetime: Infinity }); }

  update(dt) {
    this._t += dt;
    const player = this.game.player;
    if (!player || player.dead) return;
    for (const p of [...this.list]) {
      p.mesh.rotation.y += dt * 1.8;
      p.mesh.position.y = p.baseY + Math.sin(this._t * 2.2 + p.phase) * 0.12;
      if (p.mesh.userData.glow) p.mesh.userData.glow.position.y = Math.sin(this._t * 3 + p.phase) * 0.05;
      p.lifetime -= dt;
      if (p.lifetime <= 0) {
        this._remove(p);
        continue;
      }
      if (player.inVehicle) continue;
      const dx = player.pos.x - p.x, dz = player.pos.z - p.z;
      if (dx * dx + dz * dz < p.radius * p.radius) this._collect(p);
    }
  }

  _collect(p) {
    const game = this.game;
    if (p.type === 'cash') {
      game.addMoney(p.amount, 'pickup');
      game.audio?.play('cash', { volume: 0.5 });
      game.ui?.notify(`+$${p.amount}`, 'money');
    } else if (p.type === 'health') {
      if (game.player.health >= game.player.maxHealth) return;
      game.player.heal(p.amount);
      game.audio?.play('health', { volume: 0.5 });
      game.ui?.notify('HEALTH RESTORED', 'good');
    } else if (p.type === 'armor') {
      game.player.addArmor(p.amount);
      game.audio?.play('armor', { volume: 0.5 });
      game.ui?.notify('ARMOR ACQUIRED', 'good');
    } else if (p.type === 'ammo') {
      const w = game.player.weaponId;
      const def = WEAPONS[w];
      const st = game.player.weapons[w];
      st.reserve = Math.min(def.reserveMax, st.reserve + p.amount);
      game.audio?.play('pickup', { volume: 0.5 });
      game.ui?.notify(`+${p.amount} ${def.name} AMMO`, 'good');
      game.events.emit('weaponChanged', w);
    } else if (p.type === 'tape') {
      game.collectTape?.(p, p.label);
      game.audio?.play('tape', { volume: 0.6 });
    }
    this._remove(p);
    game.effects.shake(0.06, 0.1);
  }

  _remove(p) {
    const i = this.list.indexOf(p);
    if (i >= 0) this.list.splice(i, 1);
    if (p.mesh.parent) p.mesh.parent.remove(p.mesh);
  }

  clear() {
    for (const p of [...this.list]) this._remove(p);
  }

  dispose() {
    this.clear();
    this.game.scene.remove(this.group);
    this.glowTex.dispose();
  }
}
