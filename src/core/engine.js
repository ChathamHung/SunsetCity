// Rendering core: renderer, camera, resize, quality presets.
import * as THREE from 'three';

export const QUALITY_PRESETS = {
  low:    { pixelRatio: 0.75, shadows: false, shadowSize: 512,  far: 1700, ambient: 0.55 },
  medium: { pixelRatio: 1.0,  shadows: true,  shadowSize: 1024, far: 2100, ambient: 0.8 },
  high:   { pixelRatio: 1.4,  shadows: true,  shadowSize: 2048, far: 2600, ambient: 1.0 },
  ultra:  { pixelRatio: 2.0,  shadows: true,  shadowSize: 3072, far: 3000, ambient: 1.25 },
};

export class Engine {
  constructor(canvas, { quality = 'high', fov = 76 } = {}) {
    this.canvas = canvas;
    this.qualityName = QUALITY_PRESETS[quality] ? quality : 'high';
    this.quality = QUALITY_PRESETS[this.qualityName];

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
      alpha: false,
      preserveDrawingBuffer: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = this.quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x0b0714, 1);
    this.renderer.autoClear = true;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(fov, 1, 0.12, 3200);
    this.camera.position.set(0, 30, 40);
    this.camera.rotation.order = 'YXZ';

    this.fov = fov;
    this._baseFov = fov;
    this._resizeQueued = false;

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this._onContextLost = (e) => {
      e.preventDefault();
      this.contextLost = true;
    };
    this._onContextRestored = () => { this.contextLost = false; };
    canvas.addEventListener('webglcontextlost', this._onContextLost, false);
    canvas.addEventListener('webglcontextrestored', this._onContextRestored, false);

    this.applyQuality(this.qualityName);
    this.resize();
  }

  applyQuality(name) {
    const q = QUALITY_PRESETS[name] || QUALITY_PRESETS.high;
    this.qualityName = name;
    this.quality = q;
    const pr = Math.min(window.devicePixelRatio || 1, q.pixelRatio);
    this.renderer.setPixelRatio(pr);
    this.renderer.shadowMap.enabled = q.shadows;
    this.camera.far = q.far;
    this.camera.updateProjectionMatrix();
    this.resize();
    this.applyShadowSettings?.();
  }

  resize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    if (this._w === w && this._h === h) return;
    this._w = w; this._h = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    for (const fn of this.resizeListeners || []) fn(w, h);
  }

  addResizeListener(fn) {
    if (!this.resizeListeners) this.resizeListeners = [];
    this.resizeListeners.push(fn);
  }

  setFov(fov) {
    this.fov = fov;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  render() {
    if (this.contextLost) return;
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    this.renderer.dispose();
  }
}
