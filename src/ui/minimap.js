// Canvas minimap + full city map, drawn from the city's mapData.
import { formatMoney } from '../core/utils.js';

const LANDMARK_LABELS = {
  safehouse: 'SAFEHOUSE',
  club: 'NEON PALMS',
  garage: 'GARAGE',
  hospital: 'HOSPITAL',
  police: 'PRECINCT',
  downtown: 'DOWNTOWN',
  beach: 'BEACH',
  pier: 'PIER',
  docks: 'DOCKS',
  stadium: 'STADIUM',
  gunshop: 'GUN SHOP',
  repo_lot: 'REPO LOT',
  alley: 'ALLEY',
  parking: 'PARKING',
};

const LANDMARK_COLORS = {
  safehouse: '#39f5d5',
  club: '#ff2f7e',
  garage: '#ffd34d',
  hospital: '#ff6b81',
  police: '#5ec1ff',
  downtown: '#a7b7c9',
  beach: '#ffb35c',
  pier: '#ff9a3d',
  docks: '#9aa7b4',
  stadium: '#8b5cff',
  gunshop: '#ffd34d',
  repo_lot: '#ffd34d',
  alley: '#ff7a8a',
  parking: '#7fd0e0',
};

export class Minimap {
  constructor(game) {
    this.game = game;
    this.canvas = document.getElementById('minimap');
    this.ctx = this.canvas?.getContext('2d');
    this.fullCanvas = document.getElementById('map-canvas');
    this.fullCtx = this.fullCanvas?.getContext('2d');
    this.MS = 1.0; // pixels per metre for the static map
    this.PAD = 34;
    const b = game.world?.city?.bounds || { minX: -500, maxX: 500, minZ: -500, maxZ: 500 };
    this.bounds = b;
    this.static = document.createElement('canvas');
    this.static.width = Math.ceil((b.maxX - b.minX) * this.MS + this.PAD * 2);
    this.static.height = Math.ceil((b.maxZ - b.minZ) * this.MS + this.PAD * 2);
    this._buildStatic();
    this._t = 0;
    this._mapOpen = false;
    this._fullT = 0;
  }

  worldToPx(x, z) {
    return {
      x: (x - this.bounds.minX) * this.MS + this.PAD,
      y: (z - this.bounds.minZ) * this.MS + this.PAD,
    };
  }

  _buildStatic() {
    const c = this.static;
    const ctx = c.getContext('2d');
    const data = this.game.world?.city?.mapData || {};
    const b = this.bounds;
    const w = c.width, h = c.height;
    // ocean base
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#0b2237');
    g.addColorStop(1, '#071827');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // subtle water grid
    ctx.strokeStyle = 'rgba(80,180,210,0.05)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 26) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = 0; y < h; y += 26) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

    // Rect helpers. Per the city contract: land/beach/pier rects are top-left anchored,
    // block/building rects are centre-anchored.
    const fillRectTopLeft = (r, color) => {
      if (!r) return;
      ctx.fillStyle = color;
      const p = this.worldToPx(r.x, r.z);
      ctx.fillRect(p.x, p.y, (r.w || 0) * this.MS, (r.d || 0) * this.MS);
    };
    const fillRectCentre = (r, color) => {
      if (!r) return;
      ctx.fillStyle = color;
      const p = this.worldToPx(r.x - (r.w || 0) / 2, r.z - (r.d || 0) / 2);
      ctx.fillRect(p.x, p.y, (r.w || 0) * this.MS, (r.d || 0) * this.MS);
    };
    // land
    const landRects = data.landRects || [{ x: b.minX, z: b.minZ, w: b.maxX - b.minX, d: b.maxZ - b.minZ }];
    for (const r of landRects) fillRectTopLeft(r, '#2c3a45');
    // beach
    for (const r of data.beachRects || []) fillRectTopLeft(r, '#c8a979');
    // pier
    fillRectTopLeft(data.pierRect, '#75624b');
    // blocks
    for (const bl of data.blocks || []) fillRectCentre(bl, '#21303c');
    // building footprints for texture
    ctx.fillStyle = '#33434f';
    for (const bld of data.buildings || []) {
      const p = this.worldToPx(bld.x - (bld.w || 0) / 2, bld.z - (bld.d || 0) / 2);
      ctx.fillRect(p.x, p.y, (bld.w || 0) * this.MS, (bld.d || 0) * this.MS);
    }
    // roads
    ctx.lineCap = 'round';
    const roads = data.roads || [];
    for (const pass of [0, 1]) {
      ctx.strokeStyle = pass === 0 ? '#556876' : '#71899b';
      for (const r of roads) {
        if (pass === 1 && !r.major) continue;
        const a = this.worldToPx(r.x1, r.z1);
        const bb = this.worldToPx(r.x2, r.z2);
        ctx.lineWidth = Math.max(1.5, (r.width || 16) * this.MS * (pass ? 0.6 : 1));
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(bb.x, bb.y); ctx.stroke();
      }
    }
    // roads centre dashes
    ctx.strokeStyle = 'rgba(210,190,120,0.35)';
    ctx.lineWidth = 1;
    for (const r of roads) {
      const a = this.worldToPx(r.x1, r.z1);
      const bb = this.worldToPx(r.x2, r.z2);
      ctx.setLineDash([5, 12]);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(bb.x, bb.y); ctx.stroke();
    }
    ctx.setLineDash([]);
    // landmark icons
    const landmarks = this.game.world?.city?.landmarks || {};
    for (const [key, lm] of Object.entries(landmarks)) {
      const p = this.worldToPx(lm.x, lm.z);
      ctx.fillStyle = LANDMARK_COLORS[key] || '#ffffff';
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      if (key === 'club' || key === 'stadium') {
        ctx.arc(p.x, p.y, 4.2, 0, Math.PI * 2);
      } else {
        ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.globalAlpha = 0.35;
      ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    }
    // coastline glow
    ctx.strokeStyle = 'rgba(80,200,220,0.3)';
    ctx.lineWidth = 2;
    for (const r of landRects) {
      const p = this.worldToPx(r.x, r.z);
      ctx.strokeRect(p.x, p.y, (r.w || 0) * this.MS, (r.d || 0) * this.MS);
    }
  }

  draw() {
    if (!this.ctx) return;
    const game = this.game;
    const p = game.player;
    if (!p) return;
    const ctx = this.ctx;
    const cw = this.canvas.width, ch = this.canvas.height;
    const cx = cw / 2, cy = ch / 2;
    const radius = cw / 2 - 8;
    this._t += 1 / 60;
    ctx.clearRect(0, 0, cw, ch);
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2); ctx.closePath();
    ctx.fillStyle = '#071522'; ctx.fill();
    ctx.clip();
    const viewYaw = game.camera?.yaw ?? 0;
    const scale = 2.6; // px per metre (canvas is 320 for ~123m diameter)
    const pPx = this.worldToPx(p.pos.x, p.pos.z);
    ctx.translate(cx, cy);
    ctx.rotate(viewYaw);
    ctx.scale(scale / this.MS, scale / this.MS);
    ctx.translate(-pPx.x, -pPx.y);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.static, 0, 0);
    ctx.restore();

    // dynamic entities in screen space
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2); ctx.clip();
    const toScreen = (wx, wz) => {
      const dx = (wx - p.pos.x) * scale, dz = (wz - p.pos.z) * scale;
      const cos = Math.cos(viewYaw), sin = Math.sin(viewYaw);
      return { x: cx + dx * cos - dz * sin, y: cy + dx * sin + dz * cos };
    };
    const flash = Math.floor(performance.now() / 260) % 2 === 0;

    // traffic dots
    ctx.fillStyle = 'rgba(220,230,240,0.45)';
    for (const car of game.traffic?.cars || []) {
      if (car.destroyed) continue;
      const s = toScreen(car.pos.x, car.pos.z);
      if (Math.hypot(s.x - cx, s.y - cy) > radius) continue;
      ctx.fillRect(s.x - 1.5, s.y - 1.5, 3, 3);
    }
    // cop cars
    for (const car of game.wanted?.copCars || []) {
      const s = toScreen(car.pos.x, car.pos.z);
      if (Math.hypot(s.x - cx, s.y - cy) > radius) continue;
      ctx.fillStyle = flash ? '#ff4d6d' : '#4d8bff';
      ctx.beginPath(); ctx.arc(s.x, s.y, 5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1; ctx.stroke();
    }
    // cops on foot
    ctx.fillStyle = '#5ec1ff';
    for (const cop of game.wanted?.cops || []) {
      if (!cop.alive) continue;
      const s = toScreen(cop.pos.x, cop.pos.z);
      if (Math.hypot(s.x - cx, s.y - cy) > radius) continue;
      ctx.beginPath(); ctx.arc(s.x, s.y, 2.5, 0, Math.PI * 2); ctx.fill();
    }
    // gangsters
    ctx.fillStyle = '#ff8a5c';
    for (const g of game.gangsters || []) {
      if (!g.alive) continue;
      const s = toScreen(g.pos.x, g.pos.z);
      if (Math.hypot(s.x - cx, s.y - cy) > radius) continue;
      ctx.beginPath(); ctx.arc(s.x, s.y, 2.5, 0, Math.PI * 2); ctx.fill();
    }
    // collectibles
    for (const tape of game.tapeEntities || []) {
      if (tape.collected) continue;
      const s = toScreen(tape.x, tape.z);
      if (Math.hypot(s.x - cx, s.y - cy) > radius) continue;
      ctx.fillStyle = '#ffd34d';
      ctx.fillRect(s.x - 2, s.y - 2, 4, 4);
    }
    // objective
    const target = game.missions?.getTargetPosition?.() || null;
    if (target) {
      const s = toScreen(target.x, target.z);
      const dx = s.x - cx, dy = s.y - cy;
      const dist = Math.hypot(dx, dy);
      const maxR = radius - 14;
      ctx.fillStyle = '#39f5d5';
      ctx.strokeStyle = '#39f5d5';
      ctx.lineWidth = 2;
      if (dist > maxR) {
        const nx = dx / dist, ny = dy / dist;
        const ex = cx + nx * maxR, ey = cy + ny * maxR;
        ctx.save();
        ctx.translate(ex, ey);
        ctx.rotate(Math.atan2(ny, nx));
        ctx.beginPath(); ctx.moveTo(8, 0); ctx.lineTo(-5, -6); ctx.lineTo(-5, 6); ctx.closePath(); ctx.fill();
        ctx.restore();
      } else {
        ctx.beginPath(); ctx.arc(s.x, s.y, 6, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(s.x, s.y, 2.4, 0, Math.PI * 2); ctx.fill();
      }
    }
    // next mission marker
    const nextMission = game.missions?.nextMission?.();
    if (nextMission && !game.missions.active) {
      const lm = game.world?.city?.landmarks?.[nextMission.startAt];
      if (lm) {
        const s = toScreen(lm.x, lm.z);
        ctx.fillStyle = '#ffd34d';
        ctx.font = 'bold 15px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('!', s.x, s.y);
      }
    }

    // player arrow (fixed at centre)
    ctx.save();
    ctx.translate(cx, cy);
    const camHeading = viewYaw + Math.PI;
    ctx.rotate(p.heading - camHeading);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#0b0714';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(6.5, 7);
    ctx.lineTo(0, 3.5);
    ctx.lineTo(-6.5, 7);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
    ctx.restore();

    // north letter
    const nAng = viewYaw;
    const nx = cx + Math.sin(nAng) * (radius - 14);
    const ny = cy - Math.cos(nAng) * (radius - 14);
    ctx.fillStyle = 'rgba(220,240,255,0.8)';
    ctx.font = 'bold 12px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);
    // rim vignette
    const rim = ctx.createRadialGradient(cx, cy, radius * 0.7, cx, cy, radius);
    rim.addColorStop(0, 'rgba(0,0,0,0)');
    rim.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = rim;
    ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2); ctx.fill();
  }

  drawFull(open = true) {
    const ctx = this.fullCtx;
    if (!ctx) return;
    this._mapOpen = open;
    const w = this.fullCanvas.width, h = this.fullCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#071522';
    ctx.fillRect(0, 0, w, h);
    const sx = (w - 40) / this.static.width;
    const sy = (h - 40) / this.static.height;
    const s = Math.min(sx, sy);
    const ox = (w - this.static.width * s) / 2;
    const oy = (h - this.static.height * s) / 2;
    ctx.drawImage(this.static, ox, oy, this.static.width * s, this.static.height * s);
    const mapToCanvas = (wx, wz) => {
      const p = this.worldToPx(wx, wz);
      return { x: ox + p.x * s, y: oy + p.y * s };
    };
    const game = this.game;
    // labels
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const landmarks = game.world?.city?.landmarks || {};
    for (const [key, lm] of Object.entries(landmarks)) {
      const p = mapToCanvas(lm.x, lm.z);
      ctx.fillStyle = LANDMARK_COLORS[key] || '#fff';
      ctx.beginPath(); ctx.arc(p.x, p.y, 6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 2; ctx.stroke();
      const label = LANDMARK_LABELS[key] || key.toUpperCase();
      ctx.font = 'bold 15px Arial';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(5,3,11,0.75)';
      ctx.fillRect(p.x - tw / 2 - 6, p.y + 9, tw + 12, 20);
      ctx.fillStyle = '#e8ddf5';
      ctx.fillText(label, p.x, p.y + 19);
    }
    // tapes
    for (const tape of game.tapeEntities || []) {
      if (tape.collected) continue;
      const p = mapToCanvas(tape.x, tape.z);
      ctx.fillStyle = '#ffd34d';
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 7); ctx.lineTo(p.x + 6, p.y + 5); ctx.lineTo(p.x - 6, p.y + 5);
      ctx.closePath(); ctx.fill();
    }
    // mission target
    const target = game.missions?.getTargetPosition?.();
    if (target) {
      const p = mapToCanvas(target.x, target.z);
      ctx.strokeStyle = '#39f5d5'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(p.x, p.y, 13, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(57,245,213,0.25)';
      ctx.beginPath(); ctx.arc(p.x, p.y, 13, 0, Math.PI * 2); ctx.fill();
    } else {
      const nm = game.missions?.nextMission?.();
      if (nm) {
        const lm = landmarks[nm.startAt];
        if (lm) {
          const p = mapToCanvas(lm.x, lm.z);
          ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 3;
          ctx.beginPath(); ctx.arc(p.x, p.y, 15, 0, Math.PI * 2); ctx.stroke();
        }
      }
    }
    // cops
    ctx.fillStyle = '#5ec1ff';
    for (const car of game.wanted?.copCars || []) {
      const p = mapToCanvas(car.pos.x, car.pos.z);
      ctx.beginPath(); ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2); ctx.fill();
    }
    // player arrow
    const p = game.player;
    if (p) {
      const sp = mapToCanvas(p.pos.x, p.pos.z);
      ctx.save();
      ctx.translate(sp.x, sp.y);
      ctx.rotate(p.heading + Math.PI);
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -13); ctx.lineTo(9, 9); ctx.lineTo(0, 4); ctx.lineTo(-9, 9);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    // header line
    ctx.fillStyle = 'rgba(10,6,18,0.7)';
    ctx.fillRect(0, 0, w, 44);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#39f5d5';
    ctx.font = 'bold 20px "Arial Black", Arial';
    ctx.fillText('SUNSET CITY', 22, 28);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#a898bd';
    ctx.font = '13px Consolas, monospace';
    ctx.fillText(`CASH $${Math.round(game.money || 0).toLocaleString()}  ·  WANTED ${'★'.repeat(game.wanted?.level || 0)}${'☆'.repeat(5 - (game.wanted?.level || 0))}`, w - 22, 28);
  }
}
