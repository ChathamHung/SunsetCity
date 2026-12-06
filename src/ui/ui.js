// DOM UI: loading, title, menus, HUD, minimap, dialogue, notifications, settings, map, touch.
import { Minimap } from './minimap.js';
import { SaveSystem, DEFAULT_SETTINGS } from '../core/save.js';
import { formatMoney, formatClock24, formatTime, clamp } from '../core/utils.js';
import { GAME_VERSION_LABEL, GAME_VERSION_NAME } from '../data/version.js';

const $ = (id) => document.getElementById(id);

const SCREENS = [
  'title-screen', 'pause-screen', 'settings-screen', 'controls-screen', 'cheats-screen',
  'credits-screen', 'death-screen', 'map-screen',
];

const TIP_ROTATE_MS = 6000;

export class UI {
  constructor(game) {
    this.game = game;
    this.minimap = new Minimap(game);
    this.isTouch = (navigator.maxTouchPoints || 0) > 0 || window.matchMedia?.('(pointer: coarse)')?.matches;
    this.currentScreen = null;
    this.settingsReturn = 'title';
    this.overlayReturn = null;

    // dialogue queue
    this.dialogue = { queue: [], current: null, timer: 0, onDone: null };
    this.bannerTimer = 0;
    this._damageFlash = 0;
    this._hitmarkerTimer = 0;
    this._wantedFlashTimer = 0;
    this._lastHud = {};
    this._notificationCount = 0;
    this._tipIndex = 0;
    this._tipTimer = 0;
    this._fpsAccum = 0;
    this._fpsFrames = 0;
    this._fpsText = '';
    this._mapVisible = false;
    this._photo = false;
    this._respawnButtonEnabled = true;

    this.el = {};
    for (const id of [
      'load-screen', 'load-bar', 'load-pct', 'load-status', 'load-tip',
      'title-screen', 'btn-continue', 'btn-new', 'btn-settings', 'btn-controls', 'btn-credits',
      'continue-hint', 'title-version', 'title-tagline',
      'pause-screen', 'pause-sub', 'pause-stats', 'btn-resume', 'btn-pause-settings', 'btn-pause-controls', 'btn-pause-cheats', 'btn-fullscreen', 'btn-save', 'btn-quit',
      'settings-screen', 'btn-settings-back',
      'controls-screen', 'btn-controls-back',
      'cheats-screen', 'btn-cheats-back', 'cheat-status', 'cheat-vehicle', 'cheat-teleport',
      'credits-screen', 'btn-credits-back',
      'death-screen', 'death-title', 'death-sub', 'btn-respawn',
      'map-screen', 'map-canvas', 'map-legend', 'map-zoom-in', 'map-zoom-out', 'map-reset', 'map-clear-marker',
      'hud', 'district', 'clock', 'mission-panel', 'mission-label', 'mission-title', 'mission-objective', 'mission-timer',
      'waypoint-hud', 'waypoint-dist', 'scope-overlay',
      'cash', 'collectibles', 'collectible-count', 'wanted', 'wanted-timer',
      'health-fill', 'health-num', 'armor-fill', 'armor-num',
      'minimap', 'minimap-label',
      'speedo', 'speed-val', 'speed-fill', 'vehicle-name',
      'weapon-panel', 'weapon-type', 'weapon-name', 'ammo-mag', 'ammo-reserve',
      'reticle', 'hitmarker', 'prompt', 'prompt-key', 'prompt-text',
      'subtitle', 'subtitle-speaker', 'subtitle-text',
      'notifications', 'banner', 'banner-kicker', 'banner-title', 'banner-sub',
      'activity', 'activity-kicker', 'activity-title', 'activity-desc',
      'click-overlay', 'fade', 'fps', 'cine-bars', 'damage-vignette', 'wanted-flash',
      'graphics-lost', 'btn-graphics-reload',
      'photo-mode', 'touch-ui', 'stick-move', 'touch-look', 'btn-touch-fire', 'btn-touch-aim',
      'btn-touch-enter', 'btn-touch-weapon', 'btn-touch-sprint', 'btn-touch-jump', 'btn-touch-pause', 'btn-touch-map',
      'minimap-wrap', 'minimap-tap-hint', 'map-close', 'save-toast', 'save-toast-detail',
      'set-master', 'set-music', 'set-sfx', 'set-sensitivity', 'set-fov', 'set-quality',
      'set-invert', 'set-fps', 'set-subtitles', 'set-shake',
      'set-master-val', 'set-music-val', 'set-sfx-val', 'set-sensitivity-val', 'set-fov-val',
      'btn-continue', 'app',
    ]) {
      this.el[id] = $(id);
    }
    this.wantedStars = [...document.querySelectorAll('#wanted .star')];
    this.clockEl = $('clock');
    this.screenEls = SCREENS.map((id) => $(id)).filter(Boolean);

    this._bindMenus();
    this._bindSettings();
    this._bindCheats();
    this._bindTouch();
    this._bindMapControls();
    this._buildMapLegend();

    const v = $('title-version');
    if (v) v.textContent = `${GAME_VERSION_LABEL} · ${GAME_VERSION_NAME}`;
    if (this.el['load-tip']) this.el['load-tip'].textContent = 'Loading...';
    this._t = 0;
    this._loading = true;
  }

  // ==================== SCREENS ====================
  _hideAllScreens() {
    for (const el of this.screenEls) el.classList.add('hidden');
  }

  showScreen(id) {
    this._hideAllScreens();
    const el = $(id);
    if (el) { el.classList.remove('hidden'); this.currentScreen = id; }
  }

  hideScreens() {
    this._hideAllScreens();
    this.currentScreen = null;
  }

  setLoading(pct, status) {
    const p = clamp(pct, 0, 1);
    this.el['load-bar'].style.width = `${Math.round(p * 100)}%`;
    this.el['load-pct'].textContent = `${Math.round(p * 100)}%`;
    if (status) {
      this.el['load-status'].textContent = status;
      this._loadingStatus = status;
    }
    this._loading = true;
    this.el['load-screen'].classList.remove('hidden');
  }

  setLoadingTip(tip) {
    if (this.el['load-tip']) this.el['load-tip'].textContent = tip;
  }

  showLoadingComplete() {
    this.el['load-bar'].style.width = '100%';
    this.el['load-pct'].textContent = '100%';
    this.el['load-status'].textContent = 'READY';
    setTimeout(() => {
      this.el['load-screen'].classList.add('hidden');
      this._loading = false;
    }, 420);
  }

  _refreshMenuNumbers() {
    const items = [...document.querySelectorAll('.menu .menu-btn')].filter((el) => !el.classList.contains('hidden'));
    items.forEach((el, i) => {
      const num = el.querySelector('.menu-num');
      if (num) num.textContent = String(i + 1).padStart(2, '0');
    });
  }

  showTitle({ hasSave = false, summary = null } = {}) {
    this._hideAllScreens();
    this.el['title-screen'].classList.remove('hidden');
    this.currentScreen = 'title-screen';
    this.el['btn-continue'].classList.toggle('hidden', !hasSave);
    this._refreshMenuNumbers();
    if (hasSave && summary) {
      const missions = Math.min(summary.missions || 0, 6);
      this.el['continue-hint'].textContent = missions ? `${missions}/6 MISSIONS · ${formatMoney(summary.money || 0)}` : 'CONTINUE SAVED CITY';
    } else if (hasSave) {
      this.el['continue-hint'].textContent = 'CONTINUE SAVED CITY';
    }
    this.setHudVisible(false);
    this.hideLockOverlay();
    this.setPrompt(null);
  }

  hideTitle() {
    this.el['title-screen'].classList.add('hidden');
    if (this.currentScreen === 'title-screen') this.currentScreen = null;
  }

  showPause(statsText = '') {
    this.prevScreen = this.game.state;
    this.el['pause-sub'].textContent = 'SUNSET CITY';
    this.el['pause-stats'].innerHTML = statsText;
    this.showScreen('pause-screen');
    this.el['hud'].classList.remove('hidden');
    this.hideLockOverlay();
  }

  hidePause() {
    this.el['pause-screen'].classList.add('hidden');
    if (this.currentScreen === 'pause-screen') this.currentScreen = null;
  }

  showSettings(returnTo = 'title') {
    this.settingsReturn = returnTo;
    if (returnTo === 'title') this.el['title-screen'].classList.add('hidden');
    if (returnTo === 'pause') this.el['pause-screen'].classList.add('hidden');
    this.syncSettings();
    this.showScreen('settings-screen');
  }

  hideSettings() {
    this.el['settings-screen'].classList.add('hidden');
    if (this.settingsReturn === 'pause') {
      this.el['pause-screen'].classList.remove('hidden');
      this.currentScreen = 'pause-screen';
    } else {
      this.el['title-screen'].classList.remove('hidden');
      this.currentScreen = 'title-screen';
    }
  }

  showControls(returnTo = 'title') {
    this.settingsReturn = returnTo;
    if (returnTo === 'title') this.el['title-screen'].classList.add('hidden');
    if (returnTo === 'pause') this.el['pause-screen'].classList.add('hidden');
    this.showScreen('controls-screen');
  }

  hideControls() {
    this.el['controls-screen'].classList.add('hidden');
    if (this.settingsReturn === 'pause') {
      this.el['pause-screen'].classList.remove('hidden');
      this.currentScreen = 'pause-screen';
    } else {
      this.el['title-screen'].classList.remove('hidden');
      this.currentScreen = 'title-screen';
    }
  }

  showCheats(returnTo = 'pause') {
    this.settingsReturn = returnTo;
    if (returnTo === 'pause') this.el['pause-screen'].classList.add('hidden');
    if (this.cheatStatusTimeout) clearTimeout(this.cheatStatusTimeout);
    this.syncCheats();
    if (this.el['cheat-status']) this.el['cheat-status'].textContent = 'Cheats are session-only and do not affect saved progress.';
    this.showScreen('cheats-screen');
  }

  hideCheats() {
    this.el['cheats-screen'].classList.add('hidden');
    if (this.settingsReturn === 'pause') {
      this.el['pause-screen'].classList.remove('hidden');
      this.currentScreen = 'pause-screen';
    } else {
      this.el['title-screen'].classList.remove('hidden');
      this.currentScreen = 'title-screen';
    }
  }

  _bindCheats() {
    const game = this.game;
    const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', (e) => { e.preventDefault(); game.audio?.play('ui_click', { volume: 0.3 }); fn(); }); };
    on('btn-pause-cheats', () => this.showCheats('pause'));
    on('btn-cheats-back', () => this.hideCheats());
    const status = (msg) => {
      const el = this.el['cheat-status'];
      if (!el) return;
      el.textContent = msg;
      clearTimeout(this.cheatStatusTimeout);
      this.cheatStatusTimeout = setTimeout(() => { el.textContent = 'Cheats are session-only and do not affect saved progress.'; }, 4200);
    };
    for (const btn of document.querySelectorAll('[data-cheat]')) {
      if (btn.closest('#cheats-screen') == null) continue;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const action = btn.dataset.cheat;
        const opts = {
          vehicle: this.el['cheat-vehicle']?.value,
          landmark: this.el['cheat-teleport']?.value,
        };
        const result = game.executeCheat?.(action, opts) || { message: 'Unavailable' };
        status(result.message || 'Done.');
        this.syncCheats();
        if (result.resume) {
          setTimeout(() => {
            this.hideCheats();
            game.resumeGame?.();
          }, 260);
        }
      });
    }
    this._cheatStatus = status;
  }

  syncCheats() {
    const cheats = this.game.cheats || {};
    for (const btn of document.querySelectorAll('#cheats-screen [data-cheat]')) {
      const key = btn.dataset.cheat;
      if (key === 'god' || key === 'infiniteAmmo') {
        const active = !!cheats[key === 'god' ? 'godMode' : 'infiniteAmmo'];
        btn.classList.toggle('active', active);
        const b = btn.querySelector('b');
        if (b) b.textContent = active ? 'ON' : 'OFF';
      }
    }
  }

  cheatStatus(message) {
    const el = this.el['cheat-status'];
    if (!el) return;
    el.textContent = message;
    clearTimeout(this.cheatStatusTimeout);
    this.cheatStatusTimeout = setTimeout(() => { el.textContent = 'Cheats are session-only and do not affect saved progress.'; }, 4200);
  }

  showCredits(returnTo = 'title') {
    this.settingsReturn = returnTo;
    if (returnTo === 'title') this.el['title-screen'].classList.add('hidden');
    this.showScreen('credits-screen');
  }

  hideCredits() {
    this.el['credits-screen'].classList.add('hidden');
    this.el['title-screen'].classList.remove('hidden');
    this.currentScreen = 'title-screen';
  }

  showDeath(title = 'WASTED', sub = 'THE CITY NEVER SLEEPS. YOU WILL.') {
    this.el['death-title'].textContent = title;
    this.el['death-sub'].textContent = sub;
    this.showScreen('death-screen');
    this.setHudVisible(false);
    this.hideLockOverlay();
  }

  hideDeath() {
    this.el['death-screen'].classList.add('hidden');
    if (this.currentScreen === 'death-screen') this.currentScreen = null;
  }

  showMap() {
    this.minimap.resetMapZoom();
    this.showScreen('map-screen');
    this._mapVisible = true;
    this.minimap.drawFull(true);
    this._syncMapButtons();
  }

  _bindMapControls() {
    const redraw = () => {
      if (!this._mapVisible || !this.minimap) return;
      this.minimap.drawFull(true);
      this._syncMapButtons();
    };
    this.el['map-zoom-in']?.addEventListener('click', () => { this.minimap?.zoomMap(0.75); redraw(); });
    this.el['map-zoom-out']?.addEventListener('click', () => { this.minimap?.zoomMap(-0.75); redraw(); });
    this.el['map-reset']?.addEventListener('click', () => { this.minimap?.resetMapZoom(); redraw(); });
    this.el['map-clear-marker']?.addEventListener('click', () => { this.game.clearWaypoint?.(); redraw(); });
    this.el['map-close']?.addEventListener('click', () => this.game.closeMap?.());
    // Tapping/clicking the minimap opens the city map (mobile requirement) instead of
    // letting the look/fire layer swallow the tap.
    const minimapTap = (e) => {
      if (this.game.state !== 'playing') return;
      e.preventDefault();
      e.stopPropagation();
      this.game.openMap?.();
    };
    const mapWrap = this.el['minimap-wrap'];
    if (mapWrap) {
      mapWrap.addEventListener('click', minimapTap);
      mapWrap.addEventListener('touchstart', minimapTap, { passive: false });
    }
    const canvas = this.el['map-canvas'];
    canvas?.addEventListener('wheel', (e) => {
      if (!this._mapVisible || !this.minimap) return;
      e.preventDefault();
      this.minimap.zoomMap(e.deltaY < 0 ? 0.5 : -0.5);
      redraw();
    }, { passive: false });
    canvas?.addEventListener('click', (e) => {
      if (!this._mapVisible || !this.minimap) return;
      const r = canvas.getBoundingClientRect();
      const px = (e.clientX - r.left) * (canvas.width / r.width);
      const py = (e.clientY - r.top) * (canvas.height / r.height);
      const world = this.minimap.screenToWorld(px, py);
      if (world) {
        this.game.setWaypoint?.(world.x, world.z);
        redraw();
      }
    });
  }

  _syncMapButtons() {
    const z = this.minimap?.fullZoom ?? 1;
    const zin = this.el['map-zoom-in'];
    const zout = this.el['map-zoom-out'];
    if (zin) zin.disabled = z >= this.minimap.fullMaxZoom;
    if (zout) zout.disabled = z <= this.minimap.fullMinZoom;
    const clr = this.el['map-clear-marker'];
    if (clr) clr.classList.toggle('dim', !this.game.waypoint);
  }

  setWaypointHud(distance) {
    const el = this.el['waypoint-hud'];
    if (!el) return;
    if (distance == null) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    this.el['waypoint-dist'].textContent = `${Math.round(distance)} m`;
  }

  setScope(active) {
    this.el['scope-overlay']?.classList.toggle('hidden', !active);
  }

  zoomMap(delta) {
    if (!this._mapVisible) return this.minimap.fullZoom;
    this.minimap.zoomMap(delta);
    this.minimap.drawFull(true);
    this._syncMapButtons();
    return this.minimap.fullZoom;
  }

  hideMap() {
    this.el['map-screen'].classList.add('hidden');
    if (this.currentScreen === 'map-screen') this.currentScreen = null;
    this._mapVisible = false;
  }

  setHudVisible(visible) {
    this.el['hud'].classList.toggle('hidden', !visible);
  }

  showGraphicsLost() {
    this.el['graphics-lost']?.classList.remove('hidden');
  }

  hideGraphicsLost() {
    this.el['graphics-lost']?.classList.add('hidden');
  }

  // ==================== HUD ====================
  setClock(hours) {
    const txt = formatClock24(hours);
    if (this._lastHud.clock !== txt) {
      this._lastHud.clock = txt;
      this.clockEl.textContent = txt;
    }
  }

  setDistrict(name) {
    if (this._lastHud.district !== name) {
      this._lastHud.district = name;
      this.el['district'].textContent = name;
      this.el['minimap-label'].textContent = name;
    }
  }

  setMoney(amount) {
    const txt = formatMoney(amount);
    if (this._lastHud.money !== txt) {
      this._lastHud.money = txt;
      this.el['cash'].textContent = txt;
    }
  }

  setVitals(health, armor, maxHealth = 100) {
    const hp = Math.max(0, Math.round(health));
    const ar = Math.max(0, Math.round(armor));
    if (this._lastHud.health !== hp) {
      this._lastHud.health = hp;
      this.el['health-fill'].style.width = `${clamp(hp / maxHealth, 0, 1) * 100}%`;
      this.el['health-num'].textContent = hp;
    }
    if (this._lastHud.armor !== ar) {
      this._lastHud.armor = ar;
      this.el['armor-fill'].style.width = `${clamp(ar / 100, 0, 1) * 100}%`;
      this.el['armor-num'].textContent = ar;
    }
  }

  setWanted(level, { evading = false } = {}) {
    this._lastHud.wanted = level;
    for (let i = 0; i < this.wantedStars.length; i++) {
      const on = i < level;
      this.wantedStars[i].classList.toggle('on', on);
      this.wantedStars[i].classList.toggle('flash', on && evading);
    }
    const t = this.el['wanted-timer'];
    if (level > 0) t.classList.remove('hidden');
    else t.classList.add('hidden');
  }

  setWantedTimer(text) {
    const el = this.el['wanted-timer'];
    if (text) { el.textContent = text; el.classList.remove('hidden'); } else el.classList.add('hidden');
  }

  setWeapon(name, type, mag, reserve, reloading = false, infinite = false) {
    const key = `${name}|${type}|${mag}|${reserve}|${reloading}|${infinite}`;
    if (this._lastHud.weapon === key) return;
    this._lastHud.weapon = key;
    this.el['weapon-name'].textContent = name || 'UNARMED';
    this.el['weapon-type'].textContent = reloading ? 'RELOADING…' : (type || 'SIDEARM');
    if (this.el['btn-touch-weapon']) {
      this.el['btn-touch-weapon'].textContent = (name || 'GUN').replace(' LAUNCHER', '').split(' ')[0];
    }
    this.el['ammo-mag'].textContent = infinite ? '∞' : (reloading ? '--' : mag);
    this.el['ammo-reserve'].textContent = infinite ? '∞' : reserve;
  }

  setCollectibles(count, total = 10) {
    if (count <= 0) { this.el['collectibles'].classList.add('hidden'); return; }
    this.el['collectibles'].classList.remove('hidden');
    this.el['collectible-count'].textContent = `${count}/${total}`;
  }

  setMission(info) {
    const panel = this.el['mission-panel'];
    if (!info) {
      if (!panel.classList.contains('hidden')) {
        panel.classList.add('hidden');
        this.el['mission-timer'].classList.add('hidden');
      }
      this._lastHud.mission = null;
      return;
    }
    panel.classList.remove('hidden');
    this.el['mission-label'].textContent = `MISSION · ${info.contact || 'SUNSET CITY'}`;
    this.el['mission-title'].textContent = info.title;
    let obj = info.objective || '';
    if (info.distance != null && info.distance > 4) obj += ` · ${Math.round(info.distance)}m`;
    if (this._lastHud.objective !== obj) {
      this._lastHud.objective = obj;
      this.el['mission-objective'].textContent = obj;
    }
    const timer = this.el['mission-timer'];
    if (info.timer != null) {
      timer.classList.remove('hidden');
      timer.textContent = formatTime(info.timer);
      timer.classList.toggle('low', info.timer < 15);
    } else {
      timer.classList.add('hidden');
      timer.classList.remove('low');
    }
  }

  setSpeed(vehicle) {
    if (!vehicle) {
      this.el['speedo'].classList.add('hidden');
      return;
    }
    this.el['speedo'].classList.remove('hidden');
    const mph = Math.round(vehicle.speedMph);
    this.el['speed-val'].textContent = mph;
    this.el['speed-fill'].style.width = `${clamp(vehicle.speedMps / (vehicle.maxSpeed || 50), 0, 1) * 100}%`;
    const label = vehicle.mission ? 'MISSION VEHICLE' : (vehicle.meta?.label || 'VEHICLE').toUpperCase();
    if (this._lastHud.vehicleName !== label) {
      this._lastHud.vehicleName = label;
      this.el['vehicle-name'].textContent = label;
    }
  }

  setReticle(visible, { spread = 0 } = {}) {
    const el = this.el['reticle'];
    if (!el) return;
    el.classList.toggle('hidden', !visible);
    if (visible) {
      const s = clamp(spread, 0, 1);
      el.style.transform = `translate(-50%, -50%) scale(${1 + s * 0.8})`;
    }
  }

  setPrompt(key, text) {
    const p = this.el['prompt'];
    if (!key || !text) {
      if (!p.classList.contains('hidden')) p.classList.add('hidden');
      this._lastHud.prompt = null;
      return;
    }
    const k = `${key}|${text}`;
    if (this._lastHud.prompt === k) return;
    this._lastHud.prompt = k;
    this.el['prompt-key'].textContent = key;
    this.el['prompt-text'].textContent = text;
    p.classList.remove('hidden');
  }

  setReticleSpread(spread) {
    this._reticleScale = spread;
  }

  hitmarker(headshot = false) {
    const el = this.el['hitmarker'];
    el.classList.remove('hidden');
    el.style.filter = headshot ? 'drop-shadow(0 0 5px #ffdf6b)' : 'none';
    clearTimeout(this._hitTimer);
    this._hitTimer = setTimeout(() => el.classList.add('hidden'), 110);
  }

  wantedFlash() {
    const el = this.el['wanted-flash'];
    el.style.transition = 'none';
    el.style.opacity = '1';
    clearTimeout(this._wantedFlashTimer);
    this._wantedFlashTimer = setTimeout(() => {
      el.style.transition = 'opacity 0.9s ease';
      el.style.opacity = '0';
    }, 90);
  }

  damageFlash(amount = 10) {
    this._damageFlash = clamp(this._damageFlash + amount / 60, 0, 0.85);
  }

  notify(text, type = 'info', ttl = 3400) {
    const box = this.el['notifications'];
    const div = document.createElement('div');
    div.className = `notification ${type}`;
    div.textContent = text;
    box.appendChild(div);
    this._notificationCount++;
    while (box.children.length > 4) box.removeChild(box.firstChild);
    setTimeout(() => {
      div.classList.add('fade-out');
      setTimeout(() => div.remove(), 320);
    }, ttl);
  }

  banner(kicker, title, sub, type = 'pass', duration = 3600) {
    const b = this.el['banner'];
    b.classList.remove('hidden', 'fail', 'pass');
    b.classList.add(type === 'fail' ? 'fail' : 'pass');
    this.el['banner-kicker'].textContent = kicker;
    this.el['banner-title'].textContent = title;
    this.el['banner-sub'].textContent = sub || '';
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => b.classList.add('hidden'), duration);
  }

  showDialogue(lines = [], onDone = null) {
    if (!Array.isArray(lines) || !lines.length) {
      onDone?.();
      return;
    }
    this.dialogue.queue = lines.map((l) => ({ ...l }));
    this.dialogue.onDone = onDone;
    this.dialogue.current = null;
    this.dialogue.timer = 0;
    this._nextDialogueLine();
  }

  _nextDialogueLine() {
    const d = this.dialogue;
    if (!d.queue.length) {
      d.current = null;
      this.el['subtitle'].classList.add('hidden');
      const cb = d.onDone;
      d.onDone = null;
      cb?.();
      return;
    }
    const line = d.queue.shift();
    d.current = line;
    d.timer = clamp(1.6 + line.text.length * 0.052, 2.4, 7);
    if (this.game.settings.subtitles !== false) {
      this.el['subtitle-speaker'].textContent = line.speaker || '';
      this.el['subtitle-speaker'].style.color = line.color || '';
      this.el['subtitle-text'].textContent = line.text;
      this.el['subtitle'].classList.remove('hidden');
    }
  }

  clearDialogue() {
    this.dialogue.queue = [];
    this.dialogue.current = null;
    this.dialogue.onDone = null;
    this.el['subtitle'].classList.add('hidden');
  }

  /** Skip the current dialogue queue and fire its completion callback (used by tests/skip). */
  finishDialogue() {
    const cb = this.dialogue.onDone;
    this.dialogue.queue = [];
    this.dialogue.current = null;
    this.dialogue.onDone = null;
    this.el['subtitle'].classList.add('hidden');
    if (cb) cb();
  }

  activity(kicker, title, desc) {
    this.el['activity-kicker'].textContent = kicker;
    this.el['activity-title'].textContent = title;
    this.el['activity-desc'].textContent = desc;
    this.el['activity'].classList.remove('hidden');
    clearTimeout(this._activityTimer);
    this._activityTimer = setTimeout(() => this.el['activity'].classList.add('hidden'), 7000);
  }

  fpsUpdate(dt, value) {
    this._fpsAccum += dt;
    this._fpsFrames++;
    if (this._fpsAccum >= 0.4) {
      const fps = Math.round(this._fpsFrames / this._fpsAccum);
      this._fpsText = `${fps} FPS`;
      this._fpsAccum = 0;
      this._fpsFrames = 0;
      if (this.game.settings.showFps) this.el['fps'].textContent = this._fpsText;
    }
    this.el['fps'].classList.toggle('hidden', !this.game.settings.showFps);
  }

  cinematicBars(on) {
    this.el['cine-bars'].classList.toggle('on', !!on);
  }

  photoMode(on) {
    this._photo = on;
    this.el['photo-mode'].classList.toggle('hidden', !on);
    this.el['hud'].classList.toggle('hidden', on);
    if (!on) this.setHudVisible(this.game.state !== 'title');
  }

  setLockOverlay(visible) {
    this.el['click-overlay'].classList.toggle('hidden', !visible);
  }

  hideLockOverlay() {
    this.el['click-overlay'].classList.add('hidden');
  }

  fadeOut(cb, duration = 350) {
    const f = this.el['fade'];
    f.classList.add('on');
    setTimeout(cb, duration);
  }

  fadeIn(duration = 350) {
    const f = this.el['fade'];
    f.classList.remove('on');
  }

  // ==================== REFRESH ====================
  refresh(dt) {
    this._t += dt;
    // dialogue timing
    const d = this.dialogue;
    if (d.current) {
      d.timer -= dt;
      if (d.timer <= 0) this._nextDialogueLine();
    }
    // damage vignette
    if (this._damageFlash > 0) {
      this._damageFlash = Math.max(0, this._damageFlash - dt * 1.8);
      this.el['damage-vignette'].style.opacity = String(this._damageFlash);
    }
    // loading tips rotate
    this._tipTimer += dt;
    if (this._loading && this._tipTimer > TIP_ROTATE_MS) {
      this._tipTimer = 0;
      const tips = this.game.loadingTips || [];
      if (tips.length) this.setLoadingTip(tips[(this._tipIndex = (this._tipIndex + 1) % tips.length)]);
    }
    // minimap
    if (this.game.state !== 'loading' && this.game.state !== 'title' && this.game.player) {
      this.minimap.draw(dt);
    }
    if (this._mapVisible) this.minimap.drawFull(true);
  }

  // ==================== EVENTS / BINDINGS ====================
  _bindMenus() {
    const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', (e) => { e.preventDefault(); this.game.audio?.play('ui_click', { volume: 0.35 }); fn(); }); };
    const hover = (id) => { const el = $(id); if (el) el.addEventListener('mouseenter', () => this.game.audio?.play('ui_hover', { volume: 0.12 })); };

    on('btn-new', () => this.game.newGame());
    on('btn-continue', () => this.game.continueGame());
    on('btn-settings', () => this.showSettings('title'));
    on('btn-controls', () => this.showControls('title'));
    on('btn-credits', () => this.showCredits('title'));
    on('btn-resume', () => this.game.resumeGame());
    on('btn-pause-settings', () => this.showSettings('pause'));
    on('btn-pause-controls', () => this.showControls('pause'));
    on('btn-graphics-reload', () => window.location.reload());
    on('btn-save', () => this.game.saveGame('manual'));
    on('btn-fullscreen', () => this.game.toggleFullscreen());
    on('btn-quit', () => this.game.quitToTitle());
    on('btn-settings-back', () => this.hideSettings());
    on('btn-controls-back', () => this.hideControls());
    on('btn-credits-back', () => this.hideCredits());
    on('btn-respawn', () => this.game.respawn());
    for (const id of ['btn-new', 'btn-continue', 'btn-resume', 'btn-respawn', 'btn-save']) hover(id);

    // click-to-play overlay
    this.el['click-overlay']?.addEventListener('click', () => {
      this.game.audio?.init();
      this.game.onClickOverlay?.();
    });

    // ensure a click anywhere counts as the audio gesture
    const gesture = () => {
      this.game.onUserGesture?.();
      document.removeEventListener('pointerdown', gesture);
      document.removeEventListener('keydown', gesture);
    };
    document.addEventListener('pointerdown', gesture, { once: true });
    document.addEventListener('keydown', gesture, { once: true });
  }

  _bindSettings() {
    const game = this.game;
    const bindRange = (id, key, fmt) => {
      const input = $(id), out = $(`${id}-val`);
      if (!input) return;
      input.addEventListener('input', () => {
        const raw = Number(input.value);
        const val = key === 'sensitivity' ? raw : raw;
        if (out) out.textContent = fmt ? fmt(val) : String(val);
        game.updateSetting(key, val);
      });
    };
    bindRange('set-master', 'master');
    bindRange('set-music', 'music');
    bindRange('set-sfx', 'sfx');
    bindRange('set-sensitivity', 'sensitivity', (v) => Number(v).toFixed(2));
    bindRange('set-fov', 'fov');
    const quality = $('set-quality');
    quality?.addEventListener('change', () => game.updateSetting('quality', quality.value));
    for (const [id, key] of [['set-invert', 'invertY'], ['set-fps', 'showFps'], ['set-subtitles', 'subtitles'], ['set-shake', 'shake']]) {
      const el = $(id);
      el?.addEventListener('change', () => game.updateSetting(key, el.checked));
    }
  }

  syncSettings() {
    const s = { ...DEFAULT_SETTINGS, ...(this.game.settings || {}) };
    const set = (id, val) => { const el = $(id); if (el) el.value = val; };
    const setText = (id, val) => { const el = $(id); if (el) el.textContent = val; };
    set('set-master', s.master); setText('set-master-val', s.master);
    set('set-music', s.music); setText('set-music-val', s.music);
    set('set-sfx', s.sfx); setText('set-sfx-val', s.sfx);
    set('set-sensitivity', s.sensitivity); setText('set-sensitivity-val', Number(s.sensitivity).toFixed(2));
    set('set-fov', s.fov); setText('set-fov-val', s.fov);
    set('set-quality', s.quality);
    const check = (id, v) => { const el = $(id); if (el) el.checked = !!v; };
    check('set-invert', s.invertY); check('set-fps', s.showFps);
    check('set-subtitles', s.subtitles); check('set-shake', s.shake);
  }

  _buildMapLegend() {
    const el = this.el['map-legend'];
    if (!el) return;
    const items = [
      ['#ff2f7e', 'NEON PALMS'],
      ['#ffd34d', 'MISSION'],
      ['#39f5d5', 'SAFEHOUSE'],
      ['#5ec1ff', 'POLICE'],
      ['#ff6b81', 'HOSPITAL'],
      ['#ffb35c', 'BEACH'],
      ['#ffd34d', 'MIXTAPE'],
    ];
    el.innerHTML = items.map(([c, l]) => `<span><i style="background:${c}"></i>${l}</span>`).join('');
  }

  _bindTouch() {
    if (!this.isTouch) return;
    const input = this.game.input;
    const stick = this.el['stick-move'];
    const knob = stick?.querySelector('.stick-knob');
    const look = this.el['touch-look'];
    // Some mobile Chromium builds report synthesized pointer events with zero clientX/Y
    // for touches. Native touch events carry reliable coordinates, so prefer them when
    // available and keep pointer events only as a fallback.
    const useTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints || 0) > 0;

    // ---- shared math ----
    const applyStickXY = (clientX, clientY) => {
      if (!stick) return;
      const r = stick.getBoundingClientRect();
      let dx = (clientX - (r.left + r.width / 2)) / (r.width / 2);
      let dy = (clientY - (r.top + r.height / 2)) / (r.height / 2);
      const len = Math.hypot(dx, dy);
      if (len > 1) { dx /= len; dy /= len; }
      input.setTouchMove(dx, -dy);
      if (knob) knob.style.transform = `translate(calc(-50% + ${dx * 34}px), calc(-50% + ${dy * 34}px))`;
    };
    const resetStick = () => {
      input.setTouchMove(0, 0);
      if (knob) knob.style.transform = 'translate(-50%, -50%)';
    };
    const applyLookDelta = (clientX, clientY, last) => {
      input.addLook((clientX - last.x) * 1.6, (clientY - last.y) * 1.6);
      last.x = clientX;
      last.y = clientY;
    };

    // ---- movement joystick ----
    if (useTouch) {
      let stickTouch = null;
      const find = (list, id) => Array.from(list).find((t) => t.identifier === id) || null;
      const onStart = (e) => {
        if (stickTouch !== null) return;
        const t = e.changedTouches[0];
        if (!t) return;
        stickTouch = t.identifier;
        applyStickXY(t.clientX, t.clientY);
        e.preventDefault();
        e.stopPropagation();
      };
      const onMove = (e) => {
        if (stickTouch === null) return;
        const t = find(e.changedTouches, stickTouch);
        if (!t) return;
        applyStickXY(t.clientX, t.clientY);
        e.preventDefault();
      };
      const onEnd = (e) => {
        if (stickTouch === null) return;
        const t = find(e.changedTouches, stickTouch);
        if (!t) return;
        stickTouch = null;
        resetStick();
      };
      stick?.addEventListener('touchstart', onStart, { passive: false });
      stick?.addEventListener('touchmove', onMove, { passive: false });
      stick?.addEventListener('touchend', onEnd, { passive: true });
      stick?.addEventListener('touchcancel', onEnd, { passive: true });
    } else {
      let pointerId = null;
      stick?.addEventListener('pointerdown', (e) => {
        if (pointerId !== null) return;
        pointerId = e.pointerId;
        applyStickXY(e.clientX, e.clientY);
        e.preventDefault();
        e.stopPropagation();
      });
      stick?.addEventListener('pointermove', (e) => {
        if (e.pointerId !== pointerId) return;
        applyStickXY(e.clientX, e.clientY);
        e.preventDefault();
      });
      const end = (e) => { if (e.pointerId === pointerId) { pointerId = null; resetStick(); } };
      stick?.addEventListener('pointerup', end);
      stick?.addEventListener('pointercancel', end);
    }
    window.addEventListener('blur', resetStick);

    // ---- camera look area ----
    if (useTouch) {
      let lookTouch = null;
      const last = { x: 0, y: 0 };
      const find = (list, id) => Array.from(list).find((t) => t.identifier === id) || null;
      look?.addEventListener('touchstart', (e) => {
        if (lookTouch !== null) return;
        const t = e.changedTouches[0];
        if (!t) return;
        lookTouch = t.identifier;
        last.x = t.clientX; last.y = t.clientY;
        e.preventDefault();
      }, { passive: false });
      look?.addEventListener('touchmove', (e) => {
        if (lookTouch === null) return;
        const t = find(e.changedTouches, lookTouch);
        if (!t) return;
        applyLookDelta(t.clientX, t.clientY, last);
        e.preventDefault();
      }, { passive: false });
      const end = (e) => {
        if (lookTouch === null) return;
        if (!find(e.changedTouches, lookTouch)) return;
        lookTouch = null;
      };
      look?.addEventListener('touchend', end, { passive: true });
      look?.addEventListener('touchcancel', end, { passive: true });
    } else {
      let lookPointer = null; const last = { x: 0, y: 0 };
      look?.addEventListener('pointerdown', (e) => {
        if (lookPointer !== null) return;
        lookPointer = e.pointerId;
        last.x = e.clientX; last.y = e.clientY;
        e.preventDefault();
      });
      look?.addEventListener('pointermove', (e) => {
        if (e.pointerId !== lookPointer) return;
        applyLookDelta(e.clientX, e.clientY, last);
        e.preventDefault();
      });
      const end = (e) => { if (e.pointerId === lookPointer) lookPointer = null; };
      look?.addEventListener('pointerup', end);
      look?.addEventListener('pointercancel', end);
    }

    // ---- MAP button (touch) ----
    const mapBtn = this.el['btn-touch-map'];
    if (mapBtn) {
      const openMap = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.game.openMap?.();
      };
      mapBtn.addEventListener(useTouch ? 'touchstart' : 'pointerdown', openMap, useTouch ? { passive: false } : undefined);
    }

    // ---- action buttons ----
    const hold = (id, code) => {
      const el = $(id);
      if (!el) return;
      if (useTouch) {
        let tid = null;
        const end = (e) => {
          if (tid === null) return;
          if (!Array.from(e.changedTouches).some((t) => t.identifier === tid)) return;
          tid = null;
          input.setVirtual(code, false);
        };
        el.addEventListener('touchstart', (e) => {
          if (tid !== null) return;
          const t = e.changedTouches[0];
          if (!t) return;
          tid = t.identifier;
          input.setVirtual(code, true);
          e.preventDefault();
          e.stopPropagation();
        }, { passive: false });
        el.addEventListener('touchend', end, { passive: true });
        el.addEventListener('touchcancel', end, { passive: true });
      } else {
        let pid = null;
        el.addEventListener('pointerdown', (e) => {
          if (pid !== null) return;
          pid = e.pointerId;
          input.setVirtual(code, true);
          e.preventDefault();
        });
        const up = (e) => { if (pid === e.pointerId) { pid = null; input.setVirtual(code, false); } };
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      }
    };
    hold('btn-touch-fire', 'virtualFire');
    hold('btn-touch-aim', 'virtualAim');
    hold('btn-touch-enter', 'virtualEnter');
    hold('btn-touch-jump', 'virtualJump');

    // Cycle through owned weapons. The HUD updates the label with the active gun.
    const weaponBtn = this.el['btn-touch-weapon'];
    if (weaponBtn) {
      const cycleWeapon = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const player = this.game.player;
        player?.cycleWeapon?.(1);
        const name = player?.weapon?.name;
        if (name) weaponBtn.textContent = name.replace(' LAUNCHER', '').split(' ')[0];
      };
      weaponBtn.addEventListener(useTouch ? 'touchstart' : 'pointerdown', cycleWeapon, useTouch ? { passive: false } : undefined);
    }

    // Sprint is a tap-toggle: one thumb can arm it before using the joystick. In a car
    // the same toggle is nitro/boost.
    const sprintBtn = this.el['btn-touch-sprint'];
    this._touchSprintOn = false;
    if (sprintBtn) {
      const toggleSprint = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this._touchSprintOn = !this._touchSprintOn;
        input.setVirtual('virtualSprint', this._touchSprintOn);
        sprintBtn.classList.toggle('active', this._touchSprintOn);
      };
      sprintBtn.addEventListener(useTouch ? 'touchstart' : 'pointerdown', toggleSprint, useTouch ? { passive: false } : undefined);
    }

    // Double-tap the joystick to jump without reaching for a button (especially useful
    // while sprinting with the left thumb).
    if (stick) {
      let lastTap = 0;
      const prevStart = stick.ontouchstart;
      stick.addEventListener('touchstart', () => {
        const now = performance.now();
        const player = this.game.player;
        if (now - lastTap < 330 && this.game.state === 'playing' && !player?.inVehicle) {
          input.setVirtual('virtualJump', true);
          setTimeout(() => input.setVirtual('virtualJump', false), 90);
        }
        lastTap = now;
      }, { passive: true });
      void prevStart;
    }

    // ---- pause button ----
    const pauseBtn = this.el['btn-touch-pause'];
    if (pauseBtn) {
      const doPause = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.game.state === 'playing') this.game.pauseGame();
      };
      pauseBtn.addEventListener(useTouch ? 'touchstart' : 'pointerdown', doPause, useTouch ? { passive: false } : undefined);
    }
  }

  /** Request fullscreen on touch devices (must be called from a user gesture). */
  async enterFullscreenIfTouch() {
    if (!this.isTouch) return;
    try {
      const el = document.documentElement;
      if (!document.fullscreenElement) {
        if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
        else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
      }
    } catch { /* fullscreen may be blocked; the Pause > Fullscreen button is the fallback */ }
  }

  setTouchVisible(visible) {
    if (!this.isTouch) return;
    this.el['touch-ui'].classList.toggle('hidden', !visible);
    if (!visible) this.resetTouchControls();
  }

  resetTouchControls() {
    const input = this.game.input;
    if (!input) return;
    input.setTouchMove(0, 0);
    for (const code of [...(input.virtual || [])]) input.setVirtual(code, false);
    this._touchSprintOn = false;
    this.el['btn-touch-sprint']?.classList.remove('active');
  }

  setTouchVehicleMode(inVehicle) {
    if (!this.isTouch) return;
    const mode = inVehicle ? 'vehicle' : 'foot';
    if (this._touchVehicleMode === mode) return;
    this._touchVehicleMode = mode;
    if (this.el['btn-touch-enter']) this.el['btn-touch-enter'].textContent = inVehicle ? 'EXIT' : 'CAR';
    if (this.el['btn-touch-jump']) this.el['btn-touch-jump'].textContent = inVehicle ? 'BRAKE' : 'JUMP';
    if (this.el['btn-touch-sprint']) this.el['btn-touch-sprint'].textContent = inVehicle ? 'BOOST' : 'RUN';
  }

  showSaveToast(detail = '') {
    const el = this.el['save-toast'];
    if (!el) return;
    if (this.el['save-toast-detail']) this.el['save-toast-detail'].textContent = detail;
    el.classList.remove('hidden');
    clearTimeout(this._saveToastTimer);
    this._saveToastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  /** Called once the world exists so the minimap can cache city map data. */
  rebuildMap() {
    try {
      this.minimap = new Minimap(this.game);
      this.minimap.draw();
      this.minimap.drawFull(false);
      this._syncMapButtons();
    } catch (err) {
      console.warn('minimap rebuild failed', err);
    }
  }

  setRespawnEnabled(enabled) {
    this._respawnButtonEnabled = enabled;
    const el = this.el['btn-respawn'];
    if (el) el.disabled = !enabled;
  }
}
