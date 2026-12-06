// Dynamic, knockable traffic lights and street lamps. Selected light positions are
// skipped by the merged city geometry (see breakableProps.js) and rebuilt here so each
// prop can take bullet/vehicle/player hits, fall over and stop colliding.
import * as THREE from 'three';
import { clamp } from '../core/utils.js';
import { BREAKABLE_PROPS } from '../data/breakableProps.js';

let shared = null;
function getShared() {
  if (shared) return shared;
  shared = {
    steel: new THREE.MeshStandardMaterial({ color: 0x343a41, roughness: 0.62, metalness: 0.55 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x24272b, roughness: 0.7, metalness: 0.35 }),
    lamp: new THREE.MeshBasicMaterial({ color: 0xffd28a }),
    signalTex: makeSignalTexture(),
  };
  shared.signal = new THREE.MeshBasicMaterial({ map: shared.signalTex, transparent: true, side: THREE.DoubleSide, depthWrite: false });
  shared.signalGeo = new THREE.PlaneGeometry(0.82, 1.26);
  return shared;
}

function makeSignalTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 96; canvas.height = 168;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#111417';
  ctx.fillRect(0, 0, 96, 168);
  ctx.strokeStyle = '#050607';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 90, 162);
  const colors = ['#ff2d2d', '#ffa61e', '#38e07a'];
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(48, 32 + i * 52, 19, 0, Math.PI * 2);
    ctx.fillStyle = colors[i];
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const GEO = {
  pole: new THREE.CylinderGeometry(0.15, 0.15, 5.7, 6),
  poleBase: new THREE.BoxGeometry(0.55, 0.18, 0.55),
  armLong: new THREE.BoxGeometry(4.1, 0.16, 0.26),
  armShort: new THREE.BoxGeometry(0.26, 0.16, 4.1),
  head: new THREE.BoxGeometry(0.42, 1.4, 0.42),
  cap: new THREE.BoxGeometry(0.5, 0.2, 0.5),
  bracket: new THREE.BoxGeometry(0.12, 0.8, 0.12),
  streetPole: new THREE.CylinderGeometry(0.14, 0.17, 7.4, 6),
  streetBase: new THREE.BoxGeometry(0.55, 0.18, 0.55),
  streetArmLong: new THREE.BoxGeometry(2.06, 0.16, 0.26),
  streetArmShort: new THREE.BoxGeometry(0.26, 0.16, 2.06),
  streetHead: new THREE.BoxGeometry(1.0, 0.26, 1.0),
  streetGlow: new THREE.BoxGeometry(0.72, 0.14, 0.72),
};

export class StreetProps {
  constructor(game) {
    this.game = game;
    this.group = new THREE.Group();
    this.group.name = 'breakable-street-props';
    game.entitiesGroup.add(this.group);
    this.props = [];
    for (const spec of BREAKABLE_PROPS) this._createProp(spec);
    this._t = 0;
  }

  _createProp(spec) {
    const mats = getShared();
    const root = new THREE.Group();
    root.position.set(spec.x, 0, spec.z);
    root.name = `${spec.type}-${this.props.length}`;
    const prop = {
      type: spec.type, x: spec.x, z: spec.z, dirX: spec.dirX, dirZ: spec.dirZ,
      pos: new THREE.Vector3(spec.x, 0, spec.z),
      group: root, alive: true, falling: false, fallT: 0,
      height: spec.type === 'trafficLight' ? 5.7 : 7.4,
      _fallQuat: new THREE.Quaternion(),
      _baseQuat: new THREE.Quaternion(),
    };
    if (spec.type === 'trafficLight') {
      const long = Math.abs(spec.dirZ) > 0.5;
      const armGeo = long ? GEO.armShort : GEO.armLong;
      const headX = spec.x + spec.dirX * 3.9;
      const headZ = spec.z + spec.dirZ * 3.9;
      // Build geometry in local/world-relative coordinates around the base.
      const pole = new THREE.Mesh(GEO.pole, mats.steel); pole.position.y = 2.85;
      const base = new THREE.Mesh(GEO.poleBase, mats.steel); base.position.y = 0.09;
      const arm = new THREE.Mesh(armGeo, mats.steel);
      arm.position.set(spec.dirX * 1.95, 5.45, spec.dirZ * 1.95);
      const head = new THREE.Mesh(GEO.head, mats.dark);
      head.position.set(spec.dirX * 3.9, 4.05, spec.dirZ * 3.9);
      const bracket = new THREE.Mesh(GEO.bracket, mats.steel);
      bracket.position.set(spec.dirX * 3.9, 5.0, spec.dirZ * 3.9);
      const cap = new THREE.Mesh(GEO.cap, mats.steel);
      cap.position.set(spec.dirX * 3.9, 5.48, spec.dirZ * 3.9);
      const face = new THREE.Mesh(mats.signalGeo, mats.signal);
      const fx = -spec.dirZ, fz = spec.dirX;
      face.position.set(spec.dirX * 3.9 + fx * 0.23, 4.05, spec.dirZ * 3.9 + fz * 0.23);
      face.rotation.y = Math.atan2(fx, fz);
      root.add(pole, base, arm, head, bracket, cap, face);
      prop.face = face;
    } else {
      const long = Math.abs(spec.dirZ) > 0.5;
      const armGeo = long ? GEO.streetArmShort : GEO.streetArmLong;
      const pole = new THREE.Mesh(GEO.streetPole, mats.steel); pole.position.y = 3.7;
      const base = new THREE.Mesh(GEO.streetBase, mats.steel); base.position.y = 0.09;
      const arm = new THREE.Mesh(armGeo, mats.steel);
      arm.position.set(spec.dirX * 0.9, 7.18, spec.dirZ * 0.9);
      const head = new THREE.Mesh(GEO.streetHead, mats.dark);
      head.position.set(spec.dirX * 1.8, 7.0, spec.dirZ * 1.8);
      const glow = new THREE.Mesh(GEO.streetGlow, mats.lamp);
      glow.position.set(spec.dirX * 1.8, 6.86, spec.dirZ * 1.8);
      root.add(pole, base, arm, head, glow);
      prop.lamp = glow;
    }
    this.group.add(root);
    prop.collider = this.game.collision?.addCircle?.({
      x: spec.x, z: spec.z, r: spec.type === 'trafficLight' ? 0.42 : 0.3, kind: 'streetProp',
    }) || null;
    this.props.push(prop);
    return prop;
  }

  destroyProp(prop, dir = null, source = {}) {
    if (!prop || !prop.alive) return false;
    prop.alive = false;
    prop.falling = true;
    prop.fallT = 0;
    if (prop.collider) prop.collider.disabled = true;
    const dx = dir?.x ?? (Math.random() - 0.5);
    const dz = dir?.z ?? (Math.random() - 0.5);
    const len = Math.hypot(dx, dz) || 1;
    prop._fallDir = { x: dx / len, z: dz / len };
    const axis = new THREE.Vector3(dz / len, 0, -dx / len).normalize();
    prop._fallQuat.setFromAxisAngle(axis, Math.PI * 0.48);
    const cx = prop.x, cz = prop.z;
    this.game.effects?.spawnImpact(cx, 0.5, cz, { x: 0, y: 1, z: 0 }, 10, 0xffc46b);
    this.game.audio?.play(source.vehicle ? 'crash_soft' : 'hit', { volume: 0.55 });
    if (source.player) this.game.camera?.shake(0.18, 0.18);
    this.game.stats.propsKnocked = (this.game.stats.propsKnocked || 0) + 1;
    return true;
  }

  _hitNearby(dt) {
    const player = this.game.player;
    for (const prop of this.props) {
      if (!prop.alive) continue;
      for (const v of this.game.vehicles) {
        if (!v || v.destroyed || v._removed) continue;
        const speed = v.speedMps || 0;
        if (speed < 4) continue;
        const reach = (v.radius || 2.2) + 1.1;
        const dx = prop.x - v.pos.x, dz = prop.z - v.pos.z;
        if (dx * dx + dz * dz < reach * reach) {
          const fx = Math.sin(v.heading), fz = Math.cos(v.heading);
          this.destroyProp(prop, { x: fx, z: fz }, { vehicle: v, player: v === player?.inVehicle });
        }
      }
      if (player) {
        const dx = prop.x - player.pos.x, dz = prop.z - player.pos.z;
        if (dx * dx + dz * dz < (prop.type === 'trafficLight' ? 1.25 : 1.0) ** 2) {
          if (!player.inVehicle && (player.moveSpeed > 3.2 || player.pos.y > 0.6)) {
            this.destroyProp(prop, { x: -dx, z: -dz }, { player: true });
          }
        }
      }
    }
  }

  update(dt) {
    this._t += dt;
    this._hitNearby(dt);
    for (const prop of this.props) {
      if (!prop.falling) continue;
      prop.fallT += dt;
      const t = clamp(prop.fallT / 0.65, 0, 1);
      // ease-out fall with a small settle bounce
      const e = 1 - Math.pow(1 - t, 3);
      prop.group.quaternion.slerpQuaternions(prop._baseQuat, prop._fallQuat, e);
      if (t >= 1) {
        prop.falling = false;
        // settle flat, keeping the base at ground level
        prop.group.quaternion.copy(prop._fallQuat);
      }
    }
  }

  reset() {
    for (const prop of this.props) {
      prop.alive = true;
      prop.falling = false;
      prop.fallT = 0;
      prop.group.quaternion.identity();
      if (prop.collider) prop.collider.disabled = false;
    }
  }
}
