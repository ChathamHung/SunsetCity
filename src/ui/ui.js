// DOM UI: loading, title, menus, HUD, minimap, dialogue, notifications, settings, map, touch.
import { Minimap } from './minimap.js';
import { SaveSystem, DEFAULT_SETTINGS } from '../core/save.js';
import { formatMoney, formatClock24, formatTime, clamp } from '../core/utils.js';

const $ = (id) => document.getElementById(id);

const SCREENS = [
  'title-screen', 'pause-screen', 'settings-screen', 'controls-screen',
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
      'pause-screen', 'pause-sub', 'pause-stats', 'btn-resume', 'btn-pause-settings', 'btn-pause-controls', 'btn-save', 'btn-quit',
      'settings-screen', 'btn-settings-back',
      'controls-screen', 'btn-controls-back',
      'credits-screen', 'btn-credits-back',
      'death-screen', 'death-title', 'death-sub', 'btn-respawn',
      'map-screen', 'map-canvas', 'map-legend',
      'hud', 'district', 'clock', 'mission-panel', 'mission-label', 'mission-title', 'mission-objective', 'mission-timer',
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
      'photo-mode', 'touch-ui', 'stick-move', 'touch-look', 'btn-touch-fire', 'btn-touch-aim',
      'btn-touch-enter', 'btn-touch-sprint', 'btn-touch-jump',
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
    this._bindTouch();
    this._buildMapLegend();

    const v = $('title-version');
    if (v) v.textContent = 'v1.0 · BUILT FOR THE WEB';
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

  showTitle({ hasSave = false, summary = null } = {}) {
    this._hideAllScreens();
    this.el['title-screen'].classList.remove('hidden');
    this.currentScreen = 'title-screen';
    this.el['btn-continue'].classList.toggle('hidden', !hasSave);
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
    this.showScreen('map-screen');
    this._mapVisible = true;
    this.minimap.drawFull(true);
  }

  hideMap() {
    this.el['map-screen'].classList.add('hidden');
    if (this.currentScreen === 'map-screen') this.currentScreen = null;
    this._mapVisible = false;
  }

  setHudVisible(visible) {
    this.el['hud'].classList.toggle('hidden', !visible);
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

  setWeapon(name, type, mag, reserve, reloading = false) {
    const key = `${name}|${type}|${mag}|${reserve}|${reloading}`;
    if (this._lastHud.weapon === key) return;
    this._lastHud.weapon = key;
    this.el['weapon-name'].textContent = name || 'UNARMED';
    this.el['weapon-type'].textContent = reloading ? 'RELOADING…' : (type || 'SIDEARM');
    this.el['ammo-mag'].textContent = reloading ? '--' : mag;
    this.el['ammo-reserve'].textContent = reserve;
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
    on('btn-save', () => this.game.saveGame('manual'));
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
    let active = false;
    let cx = 0, cy = 0;
    const setStick = (e) => {
      const r = stick.getBoundingClientRect();
      const dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
      const dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
      const len = Math.hypot(dx, dy);
      const nx = len > 1 ? dx / len : dx;
      const ny = len > 1 ? dy / len : dy;
      input.setTouchMove(nx, -ny);
      if (knob) knob.style.transform = `translate(calc(-50% + ${nx * 34}px), calc(-50% + ${ny * 34}px))`;
    };
    stick?.addEventListener('pointerdown', (e) => { active = true; stick.setPointerCapture(e.pointerId); setStick(e); e.preventDefault(); });
    stick?.addEventListener('pointermove', (e) => { if (active) { setStick(e); e.preventDefault(); } });
    const endStick = (e) => {
      active = false;
      input.setTouchMove(0, 0);
      if (knob) knob.style.transform = 'translate(-50%, -50%)';
    };
    stick?.addEventListener('pointerup', endStick);
    stick?.addEventListener('pointercancel', endStick);

    const look = this.el['touch-look'];
    let lookActive = false, lastX = 0, lastY = 0;
    look?.addEventListener('pointerdown', (e) => { lookActive = true; lastX = e.clientX; lastY = e.clientY; look.setPointerCapture(e.pointerId); });
    look?.addEventListener('pointermove', (e) => {
      if (!lookActive) return;
      input.addLook((e.clientX - lastX) * 1.6, (e.clientY - lastY) * 1.6);
      lastX = e.clientX; lastY = e.clientY;
    });
    look?.addEventListener('pointerup', () => { lookActive = false; });
    look?.addEventListener('pointercancel', () => { lookActive = false; });

    const hold = (id, code) => {
      const el = $(id);
      el?.addEventListener('pointerdown', (e) => { e.preventDefault(); input.setVirtual(code, true); });
      const up = () => input.setVirtual(code, false);
      el?.addEventListener('pointerup', up);
      el?.addEventListener('pointercancel', up);
      el?.addEventListener('pointerleave', up);
    };
    hold('btn-touch-fire', 'virtualFire');
    hold('btn-touch-aim', 'virtualAim');
    hold('btn-touch-enter', 'virtualEnter');
    hold('btn-touch-sprint', 'virtualSprint');
    hold('btn-touch-jump', 'virtualJump');
  }

  setTouchVisible(visible) {
    if (!this.isTouch) return;
    this.el['touch-ui'].classList.toggle('hidden', !visible);
  }

  /** Called once the world exists so the minimap can cache city map data. */
  rebuildMap() {
    try {
      this.minimap = new Minimap(this.game);
      this.minimap.draw();
      this.minimap.drawFull(false);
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
