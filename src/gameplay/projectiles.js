// Explosive projectiles (currently the grenade launcher). Lightweight physics + blast.
import * as THREE from 'three';

export class ProjectileSystem {
  constructor(game) {
    this.game = game;
    this.group = new THREE.Group();
    this.group.name = 'projectiles';
    game.scene.add(this.group);
    this.list = [];
    this.spawned = 0;
    this.maxProjectiles = 6;
    this.geometry = new THREE.SphereGeometry(0.16, 10, 8);
    this.material = new THREE.MeshStandardMaterial({
      color: 0x364a3a, emissive: 0x38e07a, emissiveIntensity: 0.45,
      metalness: 0.55, roughness: 0.35,
    });
    this._t = 0;
  }

  spawnGrenade(player) {
    if (this.list.length >= this.maxProjectiles) return null;
    const h = player.heading;
    const fx = Math.sin(h), fz = Math.cos(h);
    const mesh = new THREE.Mesh(this.geometry, this.material);
    const pos = new THREE.Vector3(
      player.pos.x + fx * 0.8,
      player.pos.y + (player.crouching ? 1.0 : 1.25),
      player.pos.z + fz * 0.8,
    );
    mesh.position.copy(pos);
    this.group.add(mesh);
    const forward = { x: -Math.sin(this.game.camera.yaw), z: -Math.cos(this.game.camera.yaw) };
    const projectile = {
      mesh, pos, age: 0, fuse: 2.8,
      vel: new THREE.Vector3(forward.x * 24, 4.2, forward.z * 24),
    };
    this.list.push(projectile);
    this.spawned++;
    this.game.effects?.spawnImpact(pos.x, pos.y, pos.z, { x: 0, y: 1, z: 0 }, 3, 0x8fffba);
    return projectile;
  }

  update(dt) {
    if (!this.list.length) return;
    const game = this.game;
    this._t += dt;
    for (const p of [...this.list]) {
      p.age += dt;
      p.vel.y -= 19 * dt;
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      p.pos.z += p.vel.z * dt;
      p.mesh.position.copy(p.pos);
      p.mesh.rotation.x += dt * 10;
      p.mesh.rotation.z += dt * 7;
      if (this._t % 0.12 < dt) {
        game.effects?.spawnSmoke(p.pos.x, p.pos.y, p.pos.z, 1, { color: 0x93a99a, size: 0.6, life: 0.8, spread: 0.4, rise: 0.3 });
      }
      let detonate = false;
      if (p.pos.y <= 0.16) {
        p.pos.y = 0.16;
        detonate = true;
      }
      if (p.age >= p.fuse) detonate = true;
      if (!detonate) {
        if (game.collision?.isBlockedAt(p.pos.x, p.pos.z, 0.2, 0.2)) detonate = true;
        if (!detonate) {
          for (const v of game.vehicles) {
            if (!v || v._removed) continue;
            const dx = v.pos.x - p.pos.x, dz = v.pos.z - p.pos.z;
            const r = Math.max(1.8, (v.size?.width || 1.9) / 2 + 0.6);
            if (dx * dx + dz * dz < r * r) { detonate = true; break; }
          }
        }
      }
      if (detonate) this._explode(p);
    }
  }

  _explode(p) {
    const i = this.list.indexOf(p);
    if (i < 0) return;
    this.list.splice(i, 1);
    this.group.remove(p.mesh);
    const { x, y, z } = p.pos;
    const game = this.game;
    game.effects?.spawnExplosion(x, Math.max(0.4, y), z, { size: 2.8 });
    game.audio?.play('explosion', { volume: 0.8 });
    game.camera?.shake(0.8, 0.6);
    game.combat?.explosionDamage(x, Math.max(0.4, y), z, 7.5, 115, { player: true, projectile: 'grenade' });
    game.wanted?.reportCrime('explosion');
  }

  clear() {
    for (const p of this.list) this.group.remove(p.mesh);
    this.list.length = 0;
  }

  dispose() {
    this.clear();
    this.geometry.dispose();
    this.material.dispose();
    this.game.scene.remove(this.group);
  }
}
