// Keyboard / mouse / gamepad / touch input. Gameplay reads edges via justPressed().
const PREVENT_DEFAULT = new Set([
  'Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyF', 'KeyM', 'KeyP', 'KeyR', 'KeyC', 'KeyH', 'KeyV',
  'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6',
  'ShiftLeft', 'ShiftRight', 'ControlLeft',
]);
const GAME_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyF', 'KeyM', 'KeyP', 'KeyR', 'KeyC', 'KeyH', 'KeyV',
  'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6',
  'ShiftLeft', 'ShiftRight', 'Space', 'Escape', 'Tab',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);

export class Input {
  constructor(canvas, { onPointerLockChange, onKey } = {}) {
    this.canvas = canvas;
    this.onPointerLockChange = onPointerLockChange || null;
    this.onKey = onKey || null;

    this.keys = new Set();
    this.virtual = new Set();
    this.pressed = new Set();
    this.released = new Set();

    this.mouse = {
      dx: 0, dy: 0,
      left: false, right: false, middle: false,
      leftPressed: false, rightPressed: false,
      wheel: 0,
    };
    this.touchMove = { x: 0, y: 0 };
    this.locked = false;
    this.enabled = true;
    this.lastInputWasGamepad = false;
    this.gamepad = { connected: false, fire: false, aim: false };

    this._bound = false;
    this.bind();
  }

  bind() {
    if (this._bound) return;
    this._bound = true;
    const c = this.canvas;

    this._onKeyDown = (e) => {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      if (!this.enabled && !['Escape'].includes(e.code)) return;
      if (GAME_KEYS.has(e.code) || PREVENT_DEFAULT.has(e.code)) e.preventDefault();
      if (!this.keys.has(e.code)) {
        this.keys.add(e.code);
        this.pressed.add(e.code);
        this.onKey?.(e.code, e);
      }
    };
    this._onKeyUp = (e) => {
      if (this.keys.delete(e.code)) this.released.add(e.code);
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      if (GAME_KEYS.has(e.code)) e.preventDefault();
    };
    this._onBlur = () => {
      for (const k of this.keys) this.released.add(k);
      this.keys.clear();
      this.mouse.left = this.mouse.right = this.mouse.middle = false;
    };
    this._onMouseMove = (e) => {
      if (!this.locked) return;
      this.mouse.dx += e.movementX || 0;
      this.mouse.dy += e.movementY || 0;
    };
    this._onMouseDown = (e) => {
      if (!this.enabled) return;
      if (document.activeElement?.tagName === 'INPUT') return;
      if (e.button === 0) {
        if (!this.mouse.left) this.mouse.leftPressed = true;
        this.mouse.left = true;
      } else if (e.button === 2) {
        if (!this.mouse.right) this.mouse.rightPressed = true;
        this.mouse.right = true;
      } else if (e.button === 1) {
        this.mouse.middle = true;
      }
    };
    this._onMouseUp = (e) => {
      if (e.button === 0) this.mouse.left = false;
      else if (e.button === 2) this.mouse.right = false;
      else if (e.button === 1) this.mouse.middle = false;
    };
    this._onWheel = (e) => {
      if (!this.enabled) return;
      this.mouse.wheel += Math.sign(e.deltaY);
    };
    this._onPointerLock = () => {
      this.locked = document.pointerLockElement === c;
      if (!this.locked) {
        this.mouse.left = this.mouse.right = this.mouse.middle = false;
        this.mouse.dx = this.mouse.dy = 0;
      }
      this.onPointerLockChange?.(this.locked);
    };
    this._onContextMenu = (e) => {
      if (this.enabled) e.preventDefault();
    };
    this._onVisibility = () => {
      if (document.hidden) this._onBlur();
    };

    window.addEventListener('keydown', this._onKeyDown, { passive: false });
    window.addEventListener('keyup', this._onKeyUp, { passive: false });
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('mousemove', this._onMouseMove);
    document.addEventListener('mousedown', this._onMouseDown);
    document.addEventListener('mouseup', this._onMouseUp);
    window.addEventListener('wheel', this._onWheel, { passive: true });
    document.addEventListener('pointerlockchange', this._onPointerLock);
    window.addEventListener('contextmenu', this._onContextMenu);
    document.addEventListener('visibilitychange', this._onVisibility);

    // Any click on the canvas while locked should not steal focus from the page.
    c.addEventListener('click', () => { if (this.locked) c.focus?.(); });
  }

  requestPointerLock() {
    const c = this.canvas;
    if (document.pointerLockElement === c) return;
    try {
      const p = c.requestPointerLock({ unadjustedMovement: true });
      if (p && p.catch) p.catch(() => {
        try { c.requestPointerLock(); } catch { /* ignore */ }
      });
    } catch {
      try { c.requestPointerLock(); } catch { /* ignore */ }
    }
  }

  exitPointerLock() {
    if (document.pointerLockElement) document.exitPointerLock?.();
  }

  isDown(code) { return this.keys.has(code) || this.virtual.has(code); }
  justPressed(code) { return this.pressed.has(code); }
  justReleased(code) { return this.released.has(code); }

  /** Normalized movement axes from keyboard/touch: x = right(+)/left(-), y = forward(+)/back(-). */
  moveAxes() {
    let x = 0, y = 0;
    if (this.isDown('KeyD')) x += 1;
    if (this.isDown('KeyA')) x -= 1;
    if (this.isDown('KeyW')) y += 1;
    if (this.isDown('KeyS')) y -= 1;
    x += this.touchMove.x;
    y += this.touchMove.y;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    return { x, y };
  }

  sprintHeld() { return this.isDown('ShiftLeft') || this.isDown('ShiftRight') || this.isDown('virtualSprint'); }
  aimHeld() { return this.mouse.right || this.isDown('virtualAim'); }
  fireHeld() { return this.mouse.left || this.isDown('virtualFire'); }
  firePressed() { return this.mouse.leftPressed || this.justPressed('virtualFire'); }

  // -------- touch API (called by UI touch controls) --------
  setTouchMove(x, y) { this.touchMove.x = x; this.touchMove.y = y; }

  /** Drop transient look/click/touch state when a modal screen opens or closes. */
  resetTransient() {
    this.mouse.dx = 0; this.mouse.dy = 0;
    this.mouse.wheel = 0;
    this.mouse.left = false; this.mouse.right = false;
    this.mouse.leftPressed = false; this.mouse.rightPressed = false;
    this.touchMove.x = 0; this.touchMove.y = 0;
    this.virtual.clear();
  }
  addLook(dx, dy) { this.mouse.dx += dx; this.mouse.dy += dy; }
  setVirtual(code, down) {
    if (down) {
      if (!this.virtual.has(code)) {
        this.virtual.add(code);
        this.pressed.add(code);
      }
    } else {
      if (this.virtual.has(code)) {
        this.virtual.delete(code);
        this.released.add(code);
      }
    }
  }

  // -------- gamepad --------
  pollGamepad() {
    if (!navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    let pad = null;
    for (const p of pads) if (p && p.connected) { pad = p; break; }
    this.gamepad.connected = !!pad;
    if (!pad) return;
    const dz = (v) => (Math.abs(v) < 0.16 ? 0 : v);
    const lx = dz(pad.axes[0] || 0), ly = dz(pad.axes[1] || 0);
    const rx = dz(pad.axes[2] || 0), ry = dz(pad.axes[3] || 0);
    if (Math.abs(lx) + Math.abs(ly) > 0.01) {
      this.touchMove.x = lx;
      this.touchMove.y = -ly;
      this.lastInputWasGamepad = true;
    } else if (this.lastInputWasGamepad) {
      this.touchMove.x = this.touchMove.y = 0;
    }
    const lookScale = 16;
    if (Math.abs(rx) + Math.abs(ry) > 0.01) {
      this.mouse.dx += rx * lookScale;
      this.mouse.dy += ry * lookScale;
    }
    const buttons = pad.buttons;
    const pressed = (i) => buttons[i] && buttons[i].pressed;
    const fireNow = pressed(7) || pressed(0);
    const aimNow = pressed(6) || pressed(7);
    if (fireNow && !this._gamepadFirePrev) this.mouse.leftPressed = true;
    if (aimNow && !this._gamepadAimPrev) this.mouse.rightPressed = true;
    this._gamepadFirePrev = fireNow;
    this._gamepadAimPrev = aimNow;
    this.mouse.right = aimNow || this.mouse.right;
    this.mouse.left = fireNow || this.mouse.left;
    this.setVirtual('virtualJump', pressed(0));
    this.setVirtual('virtualEnter', pressed(2));
    this.setVirtual('virtualAim', aimNow);
    this.setVirtual('virtualFire', fireNow);
    this.setVirtual('virtualSprint', pressed(10) || pressed(4));
  }

  /** Clears per-frame edge state. Call at the very end of each frame. */
  endFrame() {
    this.pressed.clear();
    this.released.clear();
    this.mouse.dx = 0;
    this.mouse.dy = 0;
    this.mouse.leftPressed = false;
    this.mouse.rightPressed = false;
    this.mouse.wheel = 0;
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('mousemove', this._onMouseMove);
    document.removeEventListener('mousedown', this._onMouseDown);
    document.removeEventListener('mouseup', this._onMouseUp);
    window.removeEventListener('wheel', this._onWheel);
    document.removeEventListener('pointerlockchange', this._onPointerLock);
    window.removeEventListener('contextmenu', this._onContextMenu);
    document.removeEventListener('visibilitychange', this._onVisibility);
  }
}
