// Ground-level interaction highlights for service landmarks (gun shop, hospital, safehouse).
// These are deliberately obvious neon pads + floating signs so players can see where the
// E prompt will appear without hunting for a doorway.
import * as THREE from 'three';

const SERVICES = [
  { key: 'gunshop', label: 'GUN SHOP', color: 0xffd34d, icon: '$' },
  { key: 'hospital', label: 'HOSPITAL', color: 0xff5d7a, icon: '+' },
  { key: 'safehouse', label: 'SAFEHOUSE', color: 0x39f5d5, icon: '⌂' },
];

function makeLabelTexture(label, icon, colorHex) {
  const w = 512, h = 160;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  const rgb = new THREE.Color(colorHex);
  const css = `#${rgb.getHexString()}`;
  ctx.font = 'bold 72px "Arial Black", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = css;
  ctx.shadowBlur = 22;
  ctx.fillStyle = 'rgba(4,10,14,0.78)';
  const text = `${icon}  ${label}`;
  const tw = ctx.measureText(text).width;
  ctx.fillRect((w - tw) / 2 - 26, 26, tw + 52, 108);
  ctx.strokeStyle = css;
  ctx.lineWidth = 4;
  ctx.strokeRect((w - tw) / 2 - 26, 26, tw + 52, 108);
  ctx.fillStyle = '#f4fbff';
  ctx.fillText(text, w / 2, h / 2 + 2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export class InteractionMarkers {
  constructor(game) {
    this.game = game;
    this.group = new THREE.Group();
    this.group.name = 'interaction-markers';
    this.markers = [];
    const landmarks = game.world?.city?.landmarks || {};
    const ringGeo = new THREE.RingGeometry(2.25, 3.05, 48);
    const padGeo = new THREE.CircleGeometry(2.25, 40);
    const beamGeo = new THREE.CylinderGeometry(0.35, 1.15, 4.4, 16, 1, true);
    for (const spec of SERVICES) {
      const lm = landmarks[spec.key];
      if (!lm) continue;
      const color = new THREE.Color(spec.color);
      const ringMat = new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0.55, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const padMat = new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0.12, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const beamMat = new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0.028, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.06;
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.rotation.x = -Math.PI / 2;
      pad.position.y = 0.04;
      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.position.y = 2.2;
      const labelTex = makeLabelTexture(spec.label, spec.icon, spec.color);
      const label = new THREE.Sprite(new THREE.SpriteMaterial({
        map: labelTex, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending,
      }));
      label.scale.set(6.6, 2.06, 1);
      label.position.y = 3.35;
      const holder = new THREE.Group();
      holder.position.set(lm.x, 0, lm.z);
      holder.add(ring, pad, beam, label);
      this.group.add(holder);
      this.markers.push({ spec, holder, ring, pad, beam, label, baseY: holder.position.y, phase: Math.random() * Math.PI * 2 });
    }
    game.entitiesGroup.add(this.group);
    this._t = 0;
  }

  update(dt) {
    this._t += dt;
    for (const m of this.markers) {
      const pulse = 0.5 + 0.5 * Math.sin(this._t * 2.1 + m.phase);
      m.ring.material.opacity = 0.34 + pulse * 0.38;
      m.ring.scale.setScalar(0.96 + pulse * 0.08);
      m.pad.material.opacity = 0.07 + pulse * 0.1;
      m.beam.material.opacity = 0.018 + pulse * 0.022;
      m.label.position.y = 3.35 + Math.sin(this._t * 1.7 + m.phase) * 0.1;
    }
  }

  dispose() {
    this.game.entitiesGroup?.remove(this.group);
    this.group.traverse((o) => {
      o.geometry?.dispose?.();
      if (o.material) {
        o.material.map?.dispose?.();
        o.material.dispose?.();
      }
    });
    this.markers.length = 0;
  }
}
