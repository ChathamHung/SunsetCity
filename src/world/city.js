// SUNSET CITY — city entry point.
//
// buildCity(scene, options) is the single public entry point owned by this
// module. It paints all the procedural CanvasTextures, assembles the material
// set, runs the deterministic geometry build (CityGeo + landmark builders),
// merges everything into ~22 draw calls, and returns the full gameplay API
// (landmarks, spawn points, colliders, traffic/pedestrian loops, minimap data,
// day/night updates, water / pier / ground queries and dispose()).
//
// Only THREE and ../core/utils.js are imported. Every asset is generated at
// runtime — no external files, no addons.
import * as THREE from 'three';
import { RNG, clamp01 } from '../core/utils.js';
import {
  CityGeo, SIGN_ATLAS_COLS, SIGN_ATLAS_ROWS, SIGN_CELL_LABELS,
} from './cityGeometry.js';
import { buildLandmarks } from './cityLandmarks.js';
import {
  WORLD_SEED, LANDMARKS, PLAYER_SPAWN, VEHICLE_SPAWN, COLLECTIBLE_SPOTS, PARKING_SPOTS,
  BOUNDS, SEA_LEVEL, PIER, GRID_LINES, ROAD_WIDTH, LAND_EDGE, BEACH_EDGE,
  isWaterAt, isOnPierAt, heightAtPoint, zoneAt, makeTrafficLoops, makePedLoops,
} from './cityData.js';

// ===========================================================================
// Canvas texture helpers
// ===========================================================================
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function toTexture(canvas, srgb = true, wrap = true) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (wrap) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

function noiseFill(g, rng, w, h, base, count, alpha) {
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < count; i++) {
    const a = alpha * (0.35 + rng.next() * 0.65);
    const dark = rng.next() < 0.5;
    g.fillStyle = dark ? `rgba(0,0,0,${a})` : `rgba(255,255,255,${a})`;
    const s = 1 + rng.next() * 2;
    g.fillRect(rng.next() * w, rng.next() * h, s, s);
  }
}

// Stucco / art-deco facade with punched windows. Tile = 10.8 m x 10.8 m
// (3 bays x 3 floors of 3.6 m). Returns diffuse + emissive (lit windows).
function makeStuccoFacade(rng) {
  const S = 512;
  const cell = S / 3;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  noiseFill(g, rng, S, S, '#d9d3c8', 3200, 0.10);
  // floor bands & bay pilasters
  g.fillStyle = 'rgba(78,68,58,0.20)';
  for (let i = 0; i <= 3; i++) g.fillRect(0, i * cell - 1.5, S, 3);
  for (let i = 0; i <= 3; i++) g.fillRect(i * cell - 2, 0, 4, S);
  g.fillStyle = 'rgba(255,255,255,0.14)';
  for (let i = 0; i < 3; i++) g.fillRect(i * cell + 4, 0, 3, S);

  const em = makeCanvas(S, S);
  const ge = em.getContext('2d');
  ge.fillStyle = '#000';
  ge.fillRect(0, 0, S, S);

  for (let bx = 0; bx < 3; bx++) {
    for (let by = 0; by < 3; by++) {
      const x0 = bx * cell + cell * 0.22;
      const y0 = by * cell + cell * 0.20;
      const w = cell * 0.56;
      const h = cell * 0.58;
      // reveal / frame
      g.fillStyle = 'rgba(90,82,72,0.9)';
      g.fillRect(x0 - 4, y0 - 4, w + 8, h + 8);
      const grd = g.createLinearGradient(x0, y0, x0, y0 + h);
      grd.addColorStop(0, '#4d5d69');
      grd.addColorStop(0.45, '#2c3942');
      grd.addColorStop(1, '#1f2a31');
      g.fillStyle = grd;
      g.fillRect(x0, y0, w, h);
      // mullions
      g.fillStyle = 'rgba(16,22,26,0.75)';
      g.fillRect(x0 + w / 2 - 1.5, y0, 3, h);
      g.fillRect(x0, y0 + h * 0.56, w, 3);
      // sill highlight
      g.fillStyle = 'rgba(255,255,255,0.20)';
      g.fillRect(x0 - 5, y0 + h + 4, w + 10, 3);
      // occasional blinds
      if (rng.next() < 0.4) {
        g.fillStyle = 'rgba(220,212,196,0.55)';
        const blindH = h * (0.2 + rng.next() * 0.5);
        g.fillRect(x0 + 2, y0 + 2, w - 4, blindH);
        g.fillStyle = 'rgba(0,0,0,0.13)';
        for (let b = 0; b < blindH; b += 5) g.fillRect(x0 + 2, y0 + 2 + b, w - 4, 1.5);
      }
      // lit window into the emissive map
      if (rng.next() < 0.34) {
        const warm = rng.next() < 0.72;
        const r = warm ? 255 : 130;
        const gg = warm ? 195 + rng.next() * 35 : 205;
        const bb = warm ? 120 + rng.next() * 45 : 255;
        const cg = ge.createRadialGradient(x0 + w / 2, y0 + h / 2, 2, x0 + w / 2, y0 + h / 2, Math.max(w, h) * 0.8);
        cg.addColorStop(0, `rgba(${r | 0},${gg | 0},${bb | 0},1)`);
        cg.addColorStop(0.65, `rgba(${r | 0},${gg | 0},${bb | 0},0.55)`);
        cg.addColorStop(1, 'rgba(0,0,0,0)');
        ge.fillStyle = cg;
        ge.fillRect(x0, y0, w, h);
      }
    }
  }
  return { map: toTexture(c), emissive: toTexture(em) };
}

// Glass curtain wall: 6 x 6 panes per 10.8 m tile (1.8 m modules).
function makeGlassFacade(rng) {
  const S = 512;
  const n = 6;
  const cell = S / n;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  noiseFill(g, rng, S, S, '#243440', 1400, 0.06);
  const em = makeCanvas(S, S);
  const ge = em.getContext('2d');
  ge.fillStyle = '#000';
  ge.fillRect(0, 0, S, S);
  const litFloor = rng.int(0, n - 1);
  for (let bx = 0; bx < n; bx++) {
    for (let by = 0; by < n; by++) {
      const x0 = bx * cell, y0 = by * cell;
      const grd = g.createLinearGradient(x0, y0, x0 + cell, y0 + cell);
      const tint = 0.75 + rng.next() * 0.35;
      grd.addColorStop(0, `rgba(${(90 * tint) | 0},${(120 * tint) | 0},${(140 * tint) | 0},1)`);
      grd.addColorStop(0.5, `rgba(${(58 * tint) | 0},${(82 * tint) | 0},${(100 * tint) | 0},1)`);
      grd.addColorStop(1, `rgba(${(34 * tint) | 0},${(50 * tint) | 0},${(64 * tint) | 0},1)`);
      g.fillStyle = grd;
      g.fillRect(x0 + 2, y0 + 2, cell - 4, cell - 4);
      // mullions
      g.fillStyle = 'rgba(14,20,25,0.9)';
      g.fillRect(x0, y0, 3, cell);
      g.fillRect(x0, y0, cell, 3);
      // interior floor hint
      if (by === 2 || by === 4) {
        g.fillStyle = 'rgba(255,255,255,0.07)';
        g.fillRect(x0 + 2, y0 + cell - 6, cell - 4, 4);
      }
      // lit pane
      const p = by === litFloor ? 0.85 : 0.30;
      if (rng.next() < p) {
        const warm = rng.next() < 0.55;
        const r = warm ? 255 : 140;
        const gg = warm ? 205 : 215;
        const bb = warm ? 135 : 255;
        const cg = ge.createLinearGradient(x0, y0, x0 + cell, y0 + cell);
        cg.addColorStop(0, `rgba(${r},${gg | 0},${bb | 0},0.95)`);
        cg.addColorStop(1, `rgba(${(r * 0.4) | 0},${(gg * 0.4) | 0},${(bb * 0.4) | 0},0.55)`);
        ge.fillStyle = cg;
        ge.fillRect(x0 + 2, y0 + 2, cell - 4, cell - 4);
        if (rng.next() < 0.35) {
          ge.fillStyle = 'rgba(0,0,0,0.4)';
          ge.fillRect(x0 + 2, y0 + 2 + (cell - 4) * 0.5, cell - 4, 3);
        }
      }
    }
  }
  return { map: toTexture(c), emissive: toTexture(em) };
}

// Storefront band: 7.2 m x 3.6 m tile, two shops (doors + warm interiors).
function makeShopFacade(rng) {
  const W = 512, H = 256;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const em = makeCanvas(W, H);
  const ge = em.getContext('2d');
  ge.fillStyle = '#000';
  ge.fillRect(0, 0, W, H);
  g.fillStyle = '#2a2730';
  g.fillRect(0, 0, W, H);
  const half = W / 2;
  const neon = ['#ff2d95', '#00f0ff', '#ffa61e', '#8affc1', '#b15cff'];
  for (let s = 0; s < 2; s++) {
    const x0 = s * half;
    const signCol = neon[(s + rng.int(0, 2)) % neon.length];
    // interior glass
    const gx = x0 + 26, gy = 74, gw = half - 52, gh = H - 96;
    const grd = g.createLinearGradient(gx, gy, gx, gy + gh);
    grd.addColorStop(0, '#3c2f26');
    grd.addColorStop(1, '#6b4a2e');
    g.fillStyle = grd;
    g.fillRect(gx, gy, gw, gh);
    // warm interior glow
    const eg = ge.createLinearGradient(gx, gy, gx, gy + gh);
    eg.addColorStop(0, 'rgba(255,180,90,0.85)');
    eg.addColorStop(1, 'rgba(255,120,60,0.35)');
    ge.fillStyle = eg;
    ge.fillRect(gx, gy, gw, gh);
    // shelves / interior shapes
    for (let i = 0; i < 3; i++) {
      g.fillStyle = 'rgba(30,22,18,0.55)';
      g.fillRect(gx + 6, gy + 14 + i * 34, gw - 12, 5);
    }
    // door
    const dx = gx + gw * (0.4 + rng.next() * 0.3);
    g.fillStyle = '#1d2630';
    g.fillRect(dx, H - 46, 40, 46);
    g.strokeStyle = 'rgba(190,200,210,0.5)';
    g.lineWidth = 3;
    g.strokeRect(dx + 2, H - 44, 36, 42);
    // window frame
    g.strokeStyle = '#0e1418';
    g.lineWidth = 8;
    g.strokeRect(gx, gy, gw, gh);
    // sign band above glass
    g.fillStyle = '#16121b';
    g.fillRect(x0 + 12, 14, half - 24, 48);
    g.fillStyle = signCol;
    g.shadowColor = signCol;
    g.shadowBlur = 16;
    g.fillRect(x0 + 26, 26, half - 52, 8);
    g.fillRect(x0 + 26, 40, (half - 52) * 0.7, 6);
    g.shadowBlur = 0;
    // emissive sign band
    ge.fillStyle = signCol;
    ge.shadowColor = signCol;
    ge.shadowBlur = 18;
    ge.fillRect(x0 + 26, 26, half - 52, 8);
    ge.fillRect(x0 + 26, 40, (half - 52) * 0.7, 6);
    ge.shadowBlur = 0;
    // awning stripe
    g.fillStyle = s === 0 ? '#7a1f2f' : '#1f4a5a';
    g.fillRect(x0, 0, half, 14);
  }
  return { map: toTexture(c), emissive: toTexture(em) };
}

function makeAsphalt(rng) {
  const S = 256;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  noiseFill(g, rng, S, S, '#6f757d', 5200, 0.16);
  // patchy tone variation
  for (let i = 0; i < 24; i++) {
    g.fillStyle = `rgba(${rng.next() < 0.5 ? 255 : 0},${rng.next() < 0.5 ? 255 : 0},${rng.next() < 0.5 ? 255 : 0},${0.02 + rng.next() * 0.03})`;
    g.beginPath();
    g.ellipse(rng.next() * S, rng.next() * S, 12 + rng.next() * 40, 8 + rng.next() * 24, rng.next() * 3, 0, Math.PI * 2);
    g.fill();
  }
  // hairline cracks
  g.strokeStyle = 'rgba(20,21,24,0.5)';
  g.lineWidth = 1;
  for (let i = 0; i < 14; i++) {
    let x = rng.next() * S, y = rng.next() * S;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 5; k++) {
      x += (rng.next() - 0.5) * 40;
      y += (rng.next() - 0.5) * 40;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  return toTexture(c);
}

function makePavement(rng) {
  const S = 256;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  noiseFill(g, rng, S, S, '#c2bfb7', 3800, 0.10);
  // paver grid (0.8 m pavers => 4 x 4 per 3.2 m tile)
  g.strokeStyle = 'rgba(70,68,64,0.35)';
  g.lineWidth = 2;
  for (let i = 0; i <= 4; i++) {
    g.beginPath();
    g.moveTo((i * S) / 4, 0);
    g.lineTo((i * S) / 4, S);
    g.stroke();
    g.beginPath();
    g.moveTo(0, (i * S) / 4);
    g.lineTo(S, (i * S) / 4);
    g.stroke();
  }
  // occasional stains
  for (let i = 0; i < 16; i++) {
    g.fillStyle = `rgba(40,38,34,${0.02 + rng.next() * 0.04})`;
    g.fillRect(rng.next() * S, rng.next() * S, 6 + rng.next() * 30, 4 + rng.next() * 20);
  }
  return toTexture(c);
}

function makeGroundNoise(rng) {
  const S = 256;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.fillStyle = '#b4b4b4';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 6000; i++) {
    const v = rng.next();
    const shade = v < 0.5 ? 0 : 255;
    g.fillStyle = `rgba(${shade},${shade},${shade},${0.03 + rng.next() * 0.06})`;
    g.fillRect(rng.next() * S, rng.next() * S, 1 + rng.next() * 2, 1 + rng.next() * 2);
  }
  for (let i = 0; i < 90; i++) {
    g.fillStyle = rng.next() < 0.5 ? 'rgba(120,120,120,0.16)' : 'rgba(190,190,190,0.14)';
    g.beginPath();
    g.ellipse(rng.next() * S, rng.next() * S, 6 + rng.next() * 22, 5 + rng.next() * 16, rng.next() * 3, 0, Math.PI * 2);
    g.fill();
  }
  return toTexture(c);
}

function makeGlowTexture() {
  const S = 128;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(S / 2, S / 2, 1, S / 2, S / 2, S / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.22, 'rgba(255,255,255,0.55)');
  grd.addColorStop(0.55, 'rgba(255,255,255,0.16)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  return toTexture(c, false, false);
}

// Neon sign atlas: 4 columns x 6 rows of readable signs.
function makeSignAtlas(rng) {
  // Baked at a wide 3.2:1 cell aspect so readable text is not stretched when
  // mapped onto the city's long horizontal sign boards.
  const cellW = 256, cellH = 80;
  const W = SIGN_ATLAS_COLS * cellW, H = SIGN_ATLAS_ROWS * cellH;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  const neon = ['#ff2d95', '#00f0ff', '#ffa61e', '#ffe14d', '#8affc1', '#b15cff', '#ff3860'];
  const drawText = (text, cx, cy, maxW, px, color) => {
    g.save();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    let size = px;
    g.font = `900 ${size}px "Arial Black", Impact, "Segoe UI", sans-serif`;
    const mw = g.measureText(text).width;
    if (mw > maxW) {
      size = Math.max(14, (size * maxW) / mw);
      g.font = `900 ${size}px "Arial Black", Impact, "Segoe UI", sans-serif`;
    }
    g.shadowColor = color;
    g.shadowBlur = size * 0.55;
    g.fillStyle = color;
    g.fillText(text, cx, cy);
    g.shadowBlur = size * 0.22;
    g.fillText(text, cx, cy);
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(255,250,240,0.9)';
    g.fillText(text, cx, cy);
    g.restore();
  };
  const drawArrow = (cx, cy, s, color) => {
    g.save();
    g.strokeStyle = color;
    g.shadowColor = color;
    g.shadowBlur = 22;
    g.lineWidth = s * 0.16;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(cx - s, cy);
    g.lineTo(cx + s * 0.55, cy);
    g.moveTo(cx + s * 0.1, cy - s * 0.5);
    g.lineTo(cx + s * 0.6, cy);
    g.lineTo(cx + s * 0.1, cy + s * 0.5);
    g.stroke();
    g.shadowBlur = 0;
    g.strokeStyle = 'rgba(255,250,240,0.9)';
    g.lineWidth = s * 0.07;
    g.stroke();
    g.restore();
  };
  const drawChevrons = (cx, cy, s, color) => {
    g.save();
    g.strokeStyle = color;
    g.shadowColor = color;
    g.shadowBlur = 20;
    g.lineWidth = s * 0.13;
    g.lineCap = 'round';
    for (let i = -1; i <= 1; i++) {
      const ox = i * s * 0.62;
      g.beginPath();
      g.moveTo(cx + ox - s * 0.34, cy - s * 0.55);
      g.lineTo(cx + ox + s * 0.2, cy);
      g.lineTo(cx + ox - s * 0.34, cy + s * 0.55);
      g.stroke();
    }
    g.shadowBlur = 0;
    g.restore();
  };
  for (let i = 0; i < SIGN_CELL_LABELS.length; i++) {
    const col = i % SIGN_ATLAS_COLS;
    const row = Math.floor(i / SIGN_ATLAS_COLS);
    const cx = col * cellW + cellW / 2;
    const cy = row * cellH + cellH / 2;
    const color = neon[i % neon.length];
    const label = SIGN_CELL_LABELS[i];
    if (label === 'ARROW') drawArrow(cx, cy, 30, color);
    else if (label === 'CHEVRON') drawChevrons(cx, cy, 28, color);
    else drawText(label, cx, cy, cellW - 26, 50, color);
  }
  return toTexture(c);
}

// Hero rooftop signs (high resolution, soft neon glow).
function makeHeroCitySign(rng) {
  const W = 1024, H = 256;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  // palm / skyline silhouette flourishes
  g.fillStyle = 'rgba(255,45,149,0.35)';
  for (let i = 0; i < 6; i++) {
    const x = 40 + i * 180 + rng.next() * 30;
    const h = 50 + rng.next() * 90;
    g.fillRect(x, H - 40 - h, 46, h);
  }
  const draw = (text, y, size, grad) => {
    g.save();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `900 ${size}px "Arial Black", Impact, "Segoe UI", sans-serif`;
    g.shadowColor = 'rgba(255,45,149,0.95)';
    g.shadowBlur = 42;
    g.fillStyle = grad;
    g.fillText(text, W / 2, y);
    g.shadowBlur = 22;
    g.fillText(text, W / 2, y);
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(255,252,245,0.92)';
    g.fillText(text, W / 2, y);
    g.restore();
  };
  const grad = g.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, '#ff2d95');
  grad.addColorStop(0.5, '#ffa61e');
  grad.addColorStop(1, '#ffe14d');
  draw('SUNSET CITY', H / 2 + 6, 168, grad);
  return toTexture(c, true, false);
}

function makeHeroPalmsSign(rng) {
  const W = 1024, H = 256;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  // neon palm silhouettes on both ends
  const palm = (bx, dir) => {
    g.save();
    g.strokeStyle = '#00f0ff';
    g.shadowColor = '#00f0ff';
    g.shadowBlur = 20;
    g.lineWidth = 7;
    g.beginPath();
    g.moveTo(bx, H - 16);
    g.quadraticCurveTo(bx + dir * 16, H * 0.58, bx + dir * 30, H * 0.36);
    g.stroke();
    for (let i = 0; i < 6; i++) {
      const a = -1.25 + i * 0.5;
      g.beginPath();
      g.moveTo(bx + dir * 30, H * 0.36);
      g.quadraticCurveTo(
        bx + dir * 30 + Math.cos(a) * 40, H * 0.36 - Math.sin(a) * 30,
        bx + dir * 30 + Math.cos(a) * 74, H * 0.36 + 32 + Math.sin(a) * 20,
      );
      g.stroke();
    }
    g.restore();
  };
  palm(96, 1);
  palm(W - 96, -1);
  g.save();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '900 138px "Arial Black", Impact, "Segoe UI", sans-serif';
  const grad = g.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, '#ff2d95');
  grad.addColorStop(0.45, '#ff7ab0');
  grad.addColorStop(1, '#00f0ff');
  g.shadowColor = 'rgba(255,45,149,0.95)';
  g.shadowBlur = 46;
  g.fillStyle = grad;
  g.fillText('NEON PALMS', W / 2, H / 2 + 8);
  g.shadowBlur = 24;
  g.fillText('NEON PALMS', W / 2, H / 2 + 8);
  g.shadowBlur = 0;
  g.fillStyle = 'rgba(255,252,245,0.94)';
  g.fillText('NEON PALMS', W / 2, H / 2 + 8);
  g.restore();
  return toTexture(c, true, false);
}

function makeBillboard(rng, which) {
  const W = 1024, H = 512;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  if (which === 0) {
    // VICE — sunset poster
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#1a0f33');
    sky.addColorStop(0.4, '#5c1a5e');
    sky.addColorStop(0.68, '#c93a6a');
    sky.addColorStop(0.85, '#ffa61e');
    sky.addColorStop(1, '#ff6a3d');
    g.fillStyle = sky;
    g.fillRect(0, 0, W, H);
    // sun
    g.fillStyle = '#ffe14d';
    g.beginPath();
    g.arc(W * 0.5, H * 0.7, H * 0.36, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255,106,61,0.5)';
    for (let i = 0; i < 6; i++) g.fillRect(W * 0.5 - H * 0.36, H * 0.66 + i * 12, H * 0.72, 5);
    // palms
    for (const side of [-1, 1]) {
      const bx = W * 0.5 + side * W * 0.38;
      g.strokeStyle = '#12081c';
      g.lineWidth = 16;
      g.beginPath();
      g.moveTo(bx, H);
      g.quadraticCurveTo(bx + side * 20, H * 0.55, bx + side * 46, H * 0.29);
      g.stroke();
      g.lineWidth = 11;
      for (let i = 0; i < 7; i++) {
        const a = -1.3 + i * 0.44;
        g.beginPath();
        g.moveTo(bx + side * 46, H * 0.29);
        g.quadraticCurveTo(bx + side * 46 + Math.cos(a) * 80, H * 0.29 - Math.sin(a) * 60,
          bx + side * 46 + Math.cos(a) * 150, H * 0.29 + 70 + Math.sin(a) * 40);
        g.stroke();
      }
    }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '900 190px "Arial Black", Impact, sans-serif';
    g.fillStyle = '#fff6e8';
    g.shadowColor = '#ff2d95';
    g.shadowBlur = 40;
    g.fillText('VICE', W / 2, H * 0.38);
    g.shadowBlur = 0;
    g.font = '700 54px "Segoe UI", Arial, sans-serif';
    g.fillStyle = '#ffe14d';
    g.fillText('SUNSET CITY AFTER DARK', W / 2, H * 0.9);
    g.strokeStyle = '#00f0ff';
    g.lineWidth = 10;
    g.strokeRect(14, 14, W - 28, H - 28);
  } else {
    // VISIT SUNSET CITY — tourist poster
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#0d2b45');
    sky.addColorStop(0.45, '#1f6f8f');
    sky.addColorStop(0.72, '#7fd6d0');
    sky.addColorStop(1, '#ffe6b0');
    g.fillStyle = sky;
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#ffe14d';
    g.beginPath();
    g.arc(W * 0.78, H * 0.34, 92, 0, Math.PI * 2);
    g.fill();
    // ocean
    g.fillStyle = '#0e5c78';
    g.fillRect(0, H * 0.66, W, H * 0.34);
    g.fillStyle = 'rgba(127,214,208,0.6)';
    for (let i = 0; i < 12; i++) g.fillRect(0, H * 0.68 + i * 14, W, 3);
    // city silhouette
    g.fillStyle = '#0a2233';
    for (let i = 0; i < 14; i++) {
      const bw = 30 + rng.next() * 55;
      const bh = 40 + rng.next() * 150;
      g.fillRect(60 + i * 70, H * 0.66 - bh, bw, bh);
    }
    // pier ferris wheel silhouette
    g.strokeStyle = '#0a2233';
    g.lineWidth = 10;
    g.beginPath();
    g.arc(W * 0.86, H * 0.5, 70, 0, Math.PI * 2);
    g.stroke();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '900 96px "Arial Black", Impact, sans-serif';
    g.fillStyle = '#fff6e8';
    g.shadowColor = '#ff2d95';
    g.shadowBlur = 26;
    g.fillText('VISIT SUNSET CITY', W / 2, H * 0.2);
    g.shadowBlur = 0;
    g.font = '700 46px "Segoe UI", Arial, sans-serif';
    g.fillStyle = '#ffe14d';
    g.fillText('BEACH · NEON · NO SLEEP', W / 2, H * 0.88);
    g.strokeStyle = '#ff2d95';
    g.lineWidth = 10;
    g.strokeRect(14, 14, W - 28, H - 28);
  }
  return toTexture(c, true, false);
}

// ===========================================================================
// buildCity
// ===========================================================================
export function buildCity(scene, options = {}) {
  if (!scene || typeof scene.add !== 'function') {
    throw new Error('SUNSET CITY: buildCity(scene) needs a THREE.Scene');
  }
  const seed = (options.seed != null ? options.seed : WORLD_SEED) >>> 0;
  let quality = options.quality || 'high';
  const texRng = new RNG(seed ^ 0x51ed270b);
  const geoRng = new RNG(seed);

  // ---- textures ----------------------------------------------------------
  const stuccoTex = makeStuccoFacade(texRng);
  const glassTex = makeGlassFacade(texRng);
  const shopTex = makeShopFacade(texRng);
  const asphaltTex = makeAsphalt(texRng);
  const pavementTex = makePavement(texRng);
  const groundTex = makeGroundNoise(texRng);
  const glowTex = makeGlowTexture();
  const signAtlas = makeSignAtlas(texRng);
  const heroCity = makeHeroCitySign(texRng);
  const heroPalms = makeHeroPalmsSign(texRng);
  const bill1 = makeBillboard(texRng, 0);
  const bill2 = makeBillboard(texRng, 1);

  // ---- materials ---------------------------------------------------------
  const mats = {
    stucco: new THREE.MeshLambertMaterial({
      map: stuccoTex.map, emissiveMap: stuccoTex.emissive, emissive: 0xffffff,
      emissiveIntensity: 0.03, vertexColors: true,
    }),
    glass: new THREE.MeshPhongMaterial({
      map: glassTex.map, emissiveMap: glassTex.emissive, emissive: 0xffffff,
      emissiveIntensity: 0.03, vertexColors: true, shininess: 90,
      specular: new THREE.Color(0x7fa6c4),
    }),
    shop: new THREE.MeshLambertMaterial({
      map: shopTex.map, emissiveMap: shopTex.emissive, emissive: 0xffffff,
      emissiveIntensity: 0.5, vertexColors: true,
    }),
    detail: new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
    neon: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide }),
    signs: new THREE.MeshBasicMaterial({
      map: signAtlas, transparent: true, alphaTest: 0.02, depthWrite: false,
      side: THREE.DoubleSide, toneMapped: false,
    }),
    hero1: new THREE.MeshBasicMaterial({
      map: heroCity, transparent: true, alphaTest: 0.02, depthWrite: false,
      side: THREE.DoubleSide, toneMapped: false,
    }),
    hero2: new THREE.MeshBasicMaterial({
      map: heroPalms, transparent: true, alphaTest: 0.02, depthWrite: false,
      side: THREE.DoubleSide, toneMapped: false,
    }),
    bill1: new THREE.MeshBasicMaterial({ map: bill1, toneMapped: false }),
    bill2: new THREE.MeshBasicMaterial({ map: bill2, toneMapped: false }),
    glow: new THREE.MeshBasicMaterial({
      map: glowTex, transparent: true, blending: THREE.AdditiveBlending,
      depthWrite: false, vertexColors: true, toneMapped: false, opacity: 0.3,
    }),
    terrain: new THREE.MeshLambertMaterial({ map: groundTex, vertexColors: true }),
    road: new THREE.MeshLambertMaterial({ map: asphaltTex, vertexColors: true }),
    pave: new THREE.MeshLambertMaterial({ map: pavementTex, vertexColors: true }),
    marks: new THREE.MeshLambertMaterial({
      vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }),
    beam: new THREE.MeshBasicMaterial({
      color: 0xfff2cc, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    }),
  };

  // ---- geometry ----------------------------------------------------------
  const reserved = LANDMARKS.map((l) => ({ x: l.x, z: l.z, r: l.radius }));
  const geo = new CityGeo(geoRng, mats, reserved);
  geo.buildAll();
  buildLandmarks(geo);
  geo.finalizeStaticMesh();
  scene.add(geo.root);

  // ---- gameplay API data -------------------------------------------------
  const landmarks = LANDMARKS.map((l) => ({
    name: l.name, x: l.x, z: l.z, heading: l.heading, label: l.label, radius: l.radius,
  }));
  const playerSpawn = { x: PLAYER_SPAWN.x, z: PLAYER_SPAWN.z, heading: PLAYER_SPAWN.heading };
  const vehicleSpawn = VEHICLE_SPAWN.map((v) => ({ ...v }));
  const collectibleSpots = COLLECTIBLE_SPOTS.map((c) => ({ ...c }));
  const parkingSpots = PARKING_SPOTS.map((p) => ({ ...p }));
  const trafficLoops = makeTrafficLoops();
  const pedLoops = makePedLoops();

  // minimap / map-screen data
  const roads = [];
  for (const L of GRID_LINES) {
    roads.push({ x1: L, z1: -360, x2: L, z2: 360, width: ROAD_WIDTH, major: L === 0 });
    roads.push({ x1: -360, z1: L, x2: 360, z2: L, width: ROAD_WIDTH, major: L === 0 });
  }
  // outer city blocks so the map screen fills the ring around the grid
  const mapBlocks = geo.mapBlocks.slice();
  mapBlocks.push({ x: -420.6, z: -49.4, w: 98.8, d: 838.4 });
  mapBlocks.push({ x: -300, z: -420.6, w: 240, d: 98.8 });
  mapBlocks.push({ x: 300, z: -420.6, w: 240, d: 98.8 });
  const mapData = {
    roads,
    // NOTE: minimap.js treats landRects / beachRects / pierRect as {x,z} = the
    // top-left (min) corner, while blocks are centre-based.
    landRects: [
      { x: -LAND_EDGE, z: -LAND_EDGE, w: LAND_EDGE * 2, d: LAND_EDGE * 2 },
    ],
    beachRects: [
      { x: BEACH_EDGE, z: -LAND_EDGE, w: LAND_EDGE - BEACH_EDGE, d: LAND_EDGE * 2 },
      { x: -LAND_EDGE, z: BEACH_EDGE, w: LAND_EDGE * 2, d: LAND_EDGE - BEACH_EDGE },
    ],
    pierRect: {
      x: PIER.x0, z: PIER.z - PIER.halfW,
      w: PIER.x1 - PIER.x0, d: PIER.halfW * 2,
    },
    blocks: mapBlocks,
    buildings: geo.buildings,
  };

  // ---- day / night -------------------------------------------------------
  let nightFactor = 0;
  const baseEmissive = {
    stucco: 0.03, glass: 0.03, shop: 0.5,
  };
  function updateNight(nf) {
    nightFactor = clamp01(nf);
    mats.stucco.emissiveIntensity = baseEmissive.stucco + nightFactor * 1.12;
    mats.glass.emissiveIntensity = baseEmissive.glass + nightFactor * 1.0;
    mats.shop.emissiveIntensity = baseEmissive.shop + nightFactor * 0.85;
    const neonDim = 0.55 + nightFactor * 0.45;
    mats.neon.color.setScalar(neonDim);
    mats.signs.color.setScalar(0.62 + nightFactor * 0.38);
    mats.hero1.color.setScalar(0.62 + nightFactor * 0.38);
    mats.hero2.color.setScalar(0.62 + nightFactor * 0.38);
    mats.bill1.color.setScalar(0.55 + nightFactor * 0.45);
    mats.bill2.color.setScalar(0.55 + nightFactor * 0.45);
    mats.glow.opacity = 0.05 + nightFactor * 0.78;
    mats.beam.opacity = 0.06 + nightFactor * 0.3;
  }
  updateNight(0);

  // ---- animation ---------------------------------------------------------
  const animated = geo.animated;
  function update(dt, t) {
    const d = Math.min(dt || 0, 0.1);
    const time = t || 0;
    for (let i = 0; i < animated.length; i++) {
      const a = animated[i];
      const obj = a.object;
      if (!obj) continue;
      switch (a.type) {
        case 'spinX':
          obj.rotation.x += (a.speed || 0.1) * d;
          break;
        case 'spinY':
          obj.rotation.y += (a.speed || 0.3) * d;
          break;
        case 'pulseScale':
          obj.scale.y = (a.base || 1) + (a.amp || 0.1) * Math.sin(time * (a.speed || 1) + (a.phase || 0));
          break;
        case 'bobY':
          obj.position.y = (a.baseY || 0) + (a.amp || 0.2) * Math.sin(time * (a.speed || 1));
          break;
        default:
          break;
      }
    }
    // cheap lit-window shimmer at night (single material intensity wiggle)
    if (nightFactor > 0.15) {
      const flick = 1 + Math.sin(time * 0.7) * 0.03 + Math.sin(time * 1.9 + 1.7) * 0.02;
      mats.stucco.emissiveIntensity = (baseEmissive.stucco + nightFactor * 1.12) * flick;
      mats.glass.emissiveIntensity = (baseEmissive.glass + nightFactor * 1.0) * (2 - flick * 0.98);
    }
  }

  // ---- queries -----------------------------------------------------------
  function districtAt(x, z) { return zoneAt(x, z); }
  function isWater(x, z) { return isWaterAt(x, z); }
  function isOnPier(x, z) { return isOnPierAt(x, z); }
  function heightAt(x, z) { return heightAtPoint(x, z); }

  // Quality changes are handled by atmosphere.js (shadows / ocean LOD); the
  // city is fully merged, so it only records the setting and can drop shadow
  // casting on the (very large) detail bucket for the low preset.
  function setQuality(name) {
    quality = name || quality;
    const low = quality === 'low';
    geo.root.traverse((o) => {
      if (!o.isMesh) return;
      if (o.name === 'city_detail') o.castShadow = !low;
      if (o.name === 'city_terrain') o.receiveShadow = !low;
    });
  }

  // ---- dispose -----------------------------------------------------------
  function dispose() {
    if (geo.root.parent) geo.root.parent.remove(geo.root);
    geo.root.traverse((o) => {
      if (o.isMesh && o.geometry) o.geometry.dispose();
    });
    for (const key of Object.keys(mats)) {
      const m = mats[key];
      if (!m) continue;
      if (m.map) m.map.dispose();
      if (m.emissiveMap && m.emissiveMap !== m.map) m.emissiveMap.dispose();
      m.dispose();
    }
    geo.colliders.length = 0;
    geo.circles.length = 0;
    geo.buildings.length = 0;
    geo.animated.length = 0;
    while (geo.root.children.length) geo.root.remove(geo.root.children[0]);
  }

  const city = {
    group: geo.root,
    name: 'SUNSET CITY',
    bounds: { ...BOUNDS },
    seaLevel: SEA_LEVEL,
    seed,
    landmarks,
    playerSpawn,
    parkingSpots,
    vehicleSpawn,
    collectibleSpots,
    colliders: geo.colliders,
    circles: geo.circles,
    trafficLoops,
    pedLoops,
    mapData,
    updateNight,
    update,
    districtAt,
    isWater,
    isOnPier,
    heightAt,
    dispose,
    setQuality,
    get quality() { return quality; },
    // convenience / debug
    stats: {
      triangles: geo.triangles,
      buildings: geo.buildings.length,
      colliders: geo.colliders.length,
      circles: geo.circles.length,
      landmarks: landmarks.length,
      trafficLoops: trafficLoops.length,
      pedLoops: pedLoops.length,
    },
    // legacy alias some gameplay code may look for
    map: mapData,
  };
  return city;
}

export default buildCity;
