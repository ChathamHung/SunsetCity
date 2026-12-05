// ============================================================================
// SUNSET CITY — procedural audio
// ----------------------------------------------------------------------------
// Everything in this file is synthesized at runtime with the Web Audio API:
// no audio files, no network requests, no third-party add-ons.
//
// Public API (every method is safe to call before init() and never throws):
//   const audio = new AudioSystem();
//   await audio.init();                            // call from a user gesture
//   audio.setSettings({ master: 80, music: 55, sfx: 85 }); // live 0..100
//   audio.play('pistol', { volume: 1, rate: 1, pan: 0, delay: 0 });
//   audio.startEngine(); audio.updateEngine(speed01, throttle, speedMps);
//   audio.stopEngine();
//   audio.startSiren(); audio.updateSiren(distance01, pan); audio.stopSiren();
//   audio.startMusic('title' | 'street' | 'chase' | 'club' | 'none');
//   audio.stopMusic(); audio.setMuted(true); audio.suspend(); audio.resume();
//   audio.dispose();
//
// Signal flow:
//   [sfx voices / engine / siren] -> sfxBus  \
//   [music sessions + delay]     -> musicBus  >-> compressor -> master -> out
//
// The music sequencer is a 16th-note lookahead scheduler: a 100 ms interval
// schedules ~200 ms of audio ahead using AudioContext.currentTime only. It
// skips missed steps when a background tab throttles timers, so it can never
// spin into a "playback catch-up" burst.
// ============================================================================

// ---------------------------------------------------------------------------
// Small module-scope helpers (nothing leaks: the only export is AudioSystem).
// ---------------------------------------------------------------------------
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const rand = (a, b) => a + Math.random() * (b - a);

// Equal-tempered MIDI note -> Hz (A4 = 69 = 440 Hz).
function noteToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// White noise is the base material for most transients / hats / rumble.
// Brown noise (integrated white, normalised) is used for the city bed, engine
// rumble and explosion tails — it sounds "heavier" than plain white noise.
function createNoiseBuffer(ctx, seconds = 2, kind = 'white') {
  const rate = ctx.sampleRate || 44100;
  const len = Math.max(1, Math.floor(rate * seconds));
  const buffer = ctx.createBuffer(1, len, rate);
  const data = buffer.getChannelData(0);
  if (kind === 'brown') {
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = clamp(last * 3.5, -1, 1);
    }
  } else {
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

// Attack -> decay envelope on an AudioParam. All values stay above zero so
// exponential ramps are legal; `floor` is the silent-ish resting value.
function shapeAttackDecay(param, t, attack, peak, end, floor = 0.0001) {
  const a = Math.max(0.0005, Math.min(attack, Math.max(0.001, end - t - 0.002)));
  const p = Math.max(floor, peak);
  param.setValueAtTime(floor, t);
  param.linearRampToValueAtTime(p, t + a);
  param.exponentialRampToValueAtTime(floor, Math.max(t + a + 0.01, end));
}

// ---------------------------------------------------------------------------
// Mood definitions — the "sheet music" for the procedural synthwave score.
//
// Chords are MIDI note arrays (4 voices, already spread across an octave or
// so for a pad). Patterns are 16-step (16th note) arrays, one bar long.
// Bass patterns are semitone offsets from (chord root - 1 octave); arp
// patterns index into the chord tones transposed up by arpShift semitones.
// ---------------------------------------------------------------------------
const MOODS = {
  // Slow, dreamy, no drums: detuned pads, a long sub bass, sparse delayed arp.
  title: {
    bpm: 84,
    gain: 0.92,
    chordBars: 2,
    chords: [
      [45, 60, 64, 67], // Am7   : A2 C4 E4 G4
      [41, 57, 60, 65], // Fmaj7 : F2 A3 C4 F4
      [48, 55, 59, 64], // Cmaj7 : C3 G3 B3 E4
      [43, 59, 62, 67], // G     : G2 B3 D4 G4
    ],
    padGain: 0.022,
    padCutoff: 820,
    padAttack: 1.1,
    padRelease: 1.0,
    bassLong: true,
    bassGain: 0.05,
    bassCutoff: 380,
    bassQ: 1.1,
    arpShift: 12,
    arpPattern: [0, null, 2, null, 1, null, 3, null, null, 2, null, 0, null, 3, null, 1],
    arpGain: 0.026,
    arpCutoff: 2300,
    arpDelay: 0.6,
    arpDurMul: 2.2,
    bell: true,
    drums: null,
    ambience: false,
  },

  // Mid-tempo synthwave groove: half-time drums, 16th bass ostinato, arps.
  street: {
    bpm: 100,
    gain: 0.9,
    chordBars: 1,
    chords: [
      [50, 57, 60, 65], // Dm7  : D3 A3 C4 F4
      [46, 53, 58, 62], // Bb   : Bb2 F3 Bb3 D4
      [41, 48, 57, 60], // F    : F2 C3 A3 C4
      [48, 55, 60, 64], // C    : C3 G3 C4 E4
    ],
    padGain: 0.019,
    padCutoff: 1050,
    padAttack: 0.24,
    padRelease: 0.32,
    bassPattern: [0, null, 0, null, 12, null, 0, 7, null, 0, null, 0, 7, null, 12, null],
    bassGain: 0.085,
    bassCutoff: 560,
    bassQ: 1.5,
    bassDurMul: 1.5,
    arpShift: 12,
    arpPattern: [0, 1, 2, 3, 2, 1, 0, 2, 1, 2, 3, 2, 1, 0, 2, 1],
    arpGain: 0.028,
    arpCutoff: 2900,
    arpDelay: 0.32,
    arpDurMul: 1.7,
    drums: { kick: 0.5, snare: 0.2, hat: 0.032, openhat: 0.045 },
    kickPattern: [1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1],
    snarePattern: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
    hatPattern: [1, 0, 1, 1, 1, 0, 1, 0, 1, 0, 1, 1, 1, 0, 1, 0],
    openhatPattern: [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    ambience: true,
  },

  // Fast, dark, driving: four-on-the-floor-ish kick, snare backbeat, 16th
  // bass ostinato in D minor, urgent arps and short chord stabs.
  chase: {
    bpm: 124,
    gain: 0.95,
    chordBars: 1,
    chords: [
      [50, 57, 62, 65], // Dm   : D3 A3 D4 F4
      [46, 53, 58, 62], // Bb   : Bb2 F3 Bb3 D4
      [43, 50, 58, 62], // Gm   : G2 D3 Bb3 D4
      [45, 52, 57, 61], // A    : A2 E3 A3 C#4  (tension)
    ],
    padGain: 0.016,
    padCutoff: 1500,
    padAttack: 0.07,
    padRelease: 0.4,
    bassPattern: [0, 0, 12, 0, 7, 0, 10, 12, 0, 0, 12, 0, 7, 10, 12, 7],
    bassGain: 0.09,
    bassCutoff: 720,
    bassQ: 1.7,
    bassDurMul: 1.0,
    arpShift: 12,
    arpPattern: [0, 2, 1, 3, 2, 3, 1, 2, 0, 2, 1, 3, 2, 1, 3, 2],
    arpPatternB: [3, 2, 1, 2, 3, 1, 2, 0, 3, 2, 1, 3, 2, 0, 1, 2],
    arpGain: 0.021,
    arpCutoff: 3600,
    arpDelay: 0.2,
    arpDurMul: 1.25,
    stab: true,
    stabGain: 0.017,
    drums: { kick: 0.55, snare: 0.23, hat: 0.04, openhat: 0.055 },
    kickPattern: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0],
    snarePattern: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1],
    hatPattern: [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 1, 0],
    openhatPattern: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0],
    ambience: false,
  },

  // Neon club: four-on-the-floor, off-beat bass, bright 16th arp, claps.
  club: {
    bpm: 118,
    gain: 0.9,
    chordBars: 1,
    chords: [
      [48, 55, 58, 63], // Cm7 : C3 G3 Bb3 Eb4
      [44, 51, 56, 60], // Ab  : Ab2 Eb3 Ab3 C4
      [39, 51, 55, 58], // Eb  : Eb2 Eb3 G3 Bb3
      [46, 53, 58, 62], // Bb  : Bb2 F3 Bb3 D4
    ],
    padGain: 0.02,
    padCutoff: 1250,
    padAttack: 0.16,
    padRelease: 0.28,
    bassPattern: [null, null, 0, null, null, null, 12, null, null, null, 0, null, null, null, 7, null],
    bassGain: 0.1,
    bassCutoff: 680,
    bassQ: 1.6,
    bassDurMul: 1.3,
    arpShift: 12,
    arpPattern: [0, 2, 1, 3, 2, 1, 0, 3, 1, 2, 3, 1, 0, 2, 1, 2],
    arpPatternB: [3, 1, 2, 0, 3, 2, 1, 2, 0, 3, 1, 2, 3, 0, 2, 1],
    arpGain: 0.024,
    arpCutoff: 4400,
    arpDelay: 0.26,
    arpDurMul: 1.2,
    stab: true,
    stabGain: 0.015,
    drums: { kick: 0.52, snare: 0.16, clap: 0.17, hat: 0.038, openhat: 0.07 },
    kickPattern: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
    snarePattern: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
    clapPattern: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
    hatPattern: [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0],
    openhatPattern: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0],
    ambience: false,
  },
};

// Hard cap on simultaneous music oscillators. Patterns are sparse enough to
// stay well under this; the cap only exists as a runaway-scheduler safety net.
const MAX_MUSIC_VOICES = 28;
const MUSIC_LOOKAHEAD = 0.2; // seconds scheduled in advance
const MUSIC_TICK_MS = 100; // scheduler wake-up interval
const CROSSFADE = 1.5; // seconds, mood -> mood
const MUSIC_STOP_FADE = 1.2;

export class AudioSystem {
  constructor() {
    // Context / graph handles.
    this._ctx = null;
    this._ready = false;
    this._initPromise = null;
    this._disposed = false;
    this._muted = false;
    this._settings = { master: 80, music: 55, sfx: 85 };

    this._comp = null;
    this._masterGain = null;
    this._sfxBus = null;
    this._musicBus = null;
    this._noise = null;
    this._brown = null;

    // Shared music echo (synthwave dotted-eighth flavour).
    this._delay = null;
    this._delayFilter = null;
    this._delayFeedback = null;
    this._delayWet = null;

    // Deferred-state so the game can call the API before the first gesture.
    this._wantedMusic = null;
    this._wantedEngine = false;
    this._wantedSiren = false;

    // Engine.
    this._engine = null;
    this._engineOn = false;
    this._engineToken = 0;
    this._engineParams = { speed01: 0, throttle: 0, speedMps: 0 };

    // Siren.
    this._siren = null;
    this._sirenOn = false;
    this._sirenToken = 0;
    this._sirenDist = 0.5;
    this._sirenPan = 0;

    // Music.
    this._sessions = new Set();
    this._mood = 'none';

    // Timer bookkeeping (SFX node cleanup, fades, engine/siren teardown).
    this._timers = new Set();

    // Listeners.
    this._visibilityHandler = null;
    this._stateHandler = null;
  }

  // --------------------------------------------------------------------------
  // Lifecycle
  // --------------------------------------------------------------------------

  get ready() {
    return this._ready;
  }

  get muted() {
    return this._muted;
  }

  /**
   * Create the AudioContext and the shared graph. Must be called from a user
   * gesture (browser autoplay policy). Idempotent: repeated / concurrent calls
   * share one promise. Resolves to a boolean, never rejects.
   */
  async init() {
    if (this._disposed) return false;
    if (this._initPromise) {
      const ok = await this._initPromise.catch(() => false);
      // A later gesture may be able to un-block a context created too early.
      if (ok && this._ctx && this._ctx.state === 'suspended') {
        try { await this._ctx.resume(); } catch { /* blocked: try again later */ }
      }
      return ok;
    }
    this._initPromise = this._initInternal();
    return this._initPromise;
  }

  async _initInternal() {
    try {
      const Ctor =
        typeof window !== 'undefined'
          ? window.AudioContext || window.webkitAudioContext
          : null;
      if (!Ctor) return false;

      let ctx = null;
      try {
        ctx = new Ctor({ latencyHint: 'interactive' });
      } catch {
        try { ctx = new Ctor(); } catch { return false; }
      }
      if (!ctx) return false;

      this._ctx = ctx;
      this._buildGraph();
      this._installListeners();
      this._ready = true;

      // Best-effort unlock. A rejection here is normal before a gesture.
      if (ctx.state === 'suspended') {
        try { await ctx.resume(); } catch { /* game calls init on gesture */ }
      }

      this._applyPending();
      return true;
    } catch {
      this._ready = false;
      this._ctx = null;
      return false;
    }
  }

  _buildGraph() {
    const ctx = this._ctx;

    // Master chain: everything -> compressor -> master -> speakers. The
    // compressor is the main anti-clipping device for stacked gunfire/engine.
    this._comp = ctx.createDynamicsCompressor();
    this._comp.threshold.value = -16;
    this._comp.knee.value = 22;
    this._comp.ratio.value = 4;
    this._comp.attack.value = 0.004;
    this._comp.release.value = 0.25;

    this._masterGain = ctx.createGain();
    this._sfxBus = ctx.createGain();
    this._musicBus = ctx.createGain();

    this._sfxBus.connect(this._comp);
    this._musicBus.connect(this._comp);
    this._comp.connect(this._masterGain);
    this._masterGain.connect(ctx.destination);

    // Shared music delay: a damped feedback echo fed from arp/bell voices.
    this._delay = ctx.createDelay(1.0);
    this._delay.delayTime.value = 0.27;
    this._delayFilter = ctx.createBiquadFilter();
    this._delayFilter.type = 'lowpass';
    this._delayFilter.frequency.value = 2400;
    this._delayFeedback = ctx.createGain();
    this._delayFeedback.gain.value = 0.3;
    this._delayWet = ctx.createGain();
    this._delayWet.gain.value = 0.5;
    this._delay.connect(this._delayFilter);
    this._delayFilter.connect(this._delayFeedback);
    this._delayFeedback.connect(this._delay);
    this._delayFilter.connect(this._delayWet);
    this._delayWet.connect(this._musicBus);

    this._noise = createNoiseBuffer(ctx, 2.0, 'white');
    this._brown = createNoiseBuffer(ctx, 2.5, 'brown');

    this._applyGains(true);
  }

  _installListeners() {
    // Tab visibility: never suspend automatically (the game owns pause), but
    // re-anchor the scheduler when the tab comes back so it cannot burst.
    if (typeof document !== 'undefined' && document.addEventListener) {
      this._visibilityHandler = () => {
        if (this._disposed || !this._ctx) return;
        if (document.visibilityState === 'visible') {
          if (this._ctx.state === 'suspended') {
            try { this._ctx.resume().catch(() => {}); } catch { /* ignore */ }
          }
          this._reanchorSessions();
        }
      };
      try { document.addEventListener('visibilitychange', this._visibilityHandler); } catch { /* ignore */ }
    }
    try {
      this._stateHandler = () => {
        if (this._disposed || !this._ctx) return;
        if (this._ctx.state === 'running') this._reanchorSessions();
      };
      if (this._ctx.addEventListener) this._ctx.addEventListener('statechange', this._stateHandler);
    } catch { /* ignore */ }
  }

  _removeListeners() {
    try {
      if (this._visibilityHandler && typeof document !== 'undefined' && document.removeEventListener) {
        document.removeEventListener('visibilitychange', this._visibilityHandler);
      }
    } catch { /* ignore */ }
    this._visibilityHandler = null;
    try {
      if (this._stateHandler && this._ctx && this._ctx.removeEventListener) {
        this._ctx.removeEventListener('statechange', this._stateHandler);
      }
    } catch { /* ignore */ }
    this._stateHandler = null;
  }

  _reanchorSessions() {
    const ctx = this._ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const session of this._sessions) {
      if (session.dead || session.fading) continue;
      if (session.nextTime < now - 0.05) session.nextTime = now + 0.05;
    }
  }

  /** Live volume update. Missing / invalid fields are ignored. Values 0..100. */
  setSettings(settings) {
    try {
      if (!settings || typeof settings !== 'object') return;
      for (const key of ['master', 'music', 'sfx']) {
        const v = settings[key];
        if (typeof v === 'number' && Number.isFinite(v)) this._settings[key] = clamp(v, 0, 100);
      }
      if (this._ready) this._applyGains(false);
    } catch { /* never throw */ }
  }

  setMuted(muted) {
    try {
      this._muted = !!muted;
      if (this._ready) this._applyGains(false);
    } catch { /* never throw */ }
  }

  _applyGains(immediate) {
    const ctx = this._ctx;
    if (!ctx || !this._masterGain) return;
    const master = this._muted
      ? 0.0001
      : Math.pow(clamp(this._settings.master, 0, 100) / 100, 1.35) * 0.9;
    const music = Math.pow(clamp(this._settings.music, 0, 100) / 100, 1.25);
    const sfx = Math.pow(clamp(this._settings.sfx, 0, 100) / 100, 1.25);
    if (immediate || ctx.state !== 'running') {
      try {
        this._masterGain.gain.value = master;
        this._musicBus.gain.value = music;
        this._sfxBus.gain.value = sfx;
      } catch { /* ignore */ }
      return;
    }
    try {
      const now = ctx.currentTime;
      this._masterGain.gain.cancelScheduledValues(now);
      this._masterGain.gain.setTargetAtTime(master, now, 0.06);
      this._musicBus.gain.setTargetAtTime(music, now, 0.1);
      this._sfxBus.gain.setTargetAtTime(sfx, now, 0.06);
    } catch { /* ignore */ }
  }

  async suspend() {
    try {
      if (!this._ready || !this._ctx) return;
      if (this._ctx.state === 'running') await this._ctx.suspend();
    } catch { /* never throw */ }
  }

  async resume() {
    try {
      if (!this._ready || !this._ctx) return;
      if (this._ctx.state !== 'running') await this._ctx.resume();
    } catch { /* never throw */ }
  }

  /** Tear everything down. Further calls are safe no-ops. */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;

    try { this.stopMusic(); } catch { /* ignore */ }
    try { this.stopEngine(); } catch { /* ignore */ }
    try { this.stopSiren(); } catch { /* ignore */ }

    // Clear pending cleanup/fade timers so nothing runs after the context dies.
    for (const id of this._timers) {
      try { clearTimeout(id); } catch { /* ignore */ }
    }
    this._timers.clear();

    for (const session of [...this._sessions]) this._destroySession(session);
    this._sessions.clear();

    this._removeListeners();

    try { this._teardownEngine(); } catch { /* ignore */ }
    try { this._teardownSiren(); } catch { /* ignore */ }

    // Disconnect buses, then close the context.
    try {
      for (const node of [this._sfxBus, this._musicBus, this._comp, this._masterGain, this._delayWet]) {
        if (node && node.disconnect) node.disconnect();
      }
    } catch { /* ignore */ }

    const ctx = this._ctx;
    this._ctx = null;
    this._ready = false;
    try {
      if (ctx && ctx.state !== 'closed' && ctx.close) ctx.close().catch(() => {});
    } catch { /* ignore */ }
  }

  // --------------------------------------------------------------------------
  // Internal utilities
  // --------------------------------------------------------------------------

  /** Run `fn` on the wall clock (used only for node cleanup, never for music). */
  _later(fn, seconds) {
    const ms = Math.max(0, Number(seconds) || 0) * 1000;
    const id = setTimeout(() => {
      this._timers.delete(id);
      if (this._disposed) return;
      try { fn(); } catch { /* ignore */ }
    }, ms);
    this._timers.add(id);
    return id;
  }

  /** True when the graph exists and the context is actually running. */
  _audioReady() {
    if (!this._ready || !this._ctx || this._disposed) return false;
    if (this._ctx.state !== 'running') {
      if (this._ctx.state === 'suspended') {
        try { this._ctx.resume().catch(() => {}); } catch { /* ignore */ }
      }
      return false;
    }
    return true;
  }

  _makeFilter(type, f0, f1, q, t, glide) {
    const ctx = this._ctx;
    const filter = ctx.createBiquadFilter();
    filter.type = type || 'lowpass';
    const start = Math.max(20, Number(f0) || 1000);
    filter.frequency.setValueAtTime(start, t);
    if (f1 != null) {
      const end = Math.max(20, Number(f1) || start);
      if (Math.abs(end - start) > 1) filter.frequency.exponentialRampToValueAtTime(end, t + Math.max(0.01, glide ?? 0.1));
    }
    filter.Q.value = Number.isFinite(q) ? Math.max(0.0001, q) : 1;
    return filter;
  }

  _applyPending() {
    if (this._wantedMusic) {
      const mood = this._wantedMusic;
      this._wantedMusic = null;
      this.startMusic(mood);
    }
    if (this._wantedEngine) this.startEngine();
    if (this._wantedSiren) this.startSiren();
  }

  // ==========================================================================
  // ONE-SHOT SFX
  // ==========================================================================

  /**
   * Fire a one-shot sound. Unknown names are silent no-ops.
   * opts: { volume = 1, rate = 1, pan = 0, delay = 0 }  (delay in seconds)
   */
  play(name, opts) {
    try {
      if (this._muted) return; // silence without paying the node-construction cost
      if (!this._audioReady()) return;
      const options = opts || {};
      const volume = clamp(Number(options.volume ?? 1) || 0, 0, 4);
      if (volume <= 0) return;
      const rate = clamp(Number(options.rate ?? 1) || 1, 0.25, 4);
      const pan = clamp(Number(options.pan ?? 0) || 0, -1, 1);
      const delay = clamp(Number(options.delay ?? 0) || 0, 0, 10);
      const ctx = this._ctx;
      const t = ctx.currentTime + 0.005 + delay;

      const out = this._createOutput(volume, pan);
      const duration = this._playSfx(name, t, out, rate);
      if (!duration || duration <= 0) {
        this._releaseOutput(out, t + 0.05);
        return;
      }
      this._releaseOutput(out, t + duration + 0.25);
    } catch { /* never throw */ }
  }

  _createOutput(volume, pan) {
    const ctx = this._ctx;
    const input = ctx.createGain();
    input.gain.value = volume;
    let tail = input;
    if (ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      input.connect(panner);
      tail = panner;
    }
    tail.connect(this._sfxBus);
    return { input, tail };
  }

  _releaseOutput(out, atCtxTime) {
    const ctx = this._ctx;
    const seconds = Math.max(0.02, (atCtxTime - ctx.currentTime) + 0.2);
    this._later(() => {
      try { out.input.disconnect(); } catch { /* ignore */ }
      try { out.tail.disconnect(); } catch { /* ignore */ }
    }, seconds);
  }

  // ---- sound-design primitives ------------------------------------------------

  /**
   * Filtered noise burst. Great for cracks, impacts, hats, debris.
   * o: { dest, dur, gain, filter, f0, f1, q, attack, rate }
   */
  _sfxNoise(t, o) {
    const ctx = this._ctx;
    const dur = Math.max(0.01, o.dur ?? 0.1);
    const src = ctx.createBufferSource();
    src.buffer = this._noise;
    src.loop = true;
    const rate = Number.isFinite(o.rate) ? clamp(o.rate, 0.25, 4) : 1;
    if (rate !== 1) src.playbackRate.value = rate;
    const filter = this._makeFilter(
      o.filter || 'lowpass',
      (o.f0 ?? 2000) * Math.min(2, rate),
      o.f1 == null ? null : o.f1 * Math.min(2, rate),
      o.q ?? 1,
      t,
      dur * 0.9
    );
    const gain = ctx.createGain();
    shapeAttackDecay(gain.gain, t, o.attack ?? 0.002, o.gain ?? 0.4, t + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(o.dest);
    const offset = Math.random() * Math.max(0.0001, this._noise.duration - 0.1);
    src.start(t, offset);
    src.stop(t + dur + 0.03);
    src.onended = () => {
      try { src.disconnect(); } catch { /* ignore */ }
      try { filter.disconnect(); } catch { /* ignore */ }
      try { gain.disconnect(); } catch { /* ignore */ }
    };
    return dur;
  }

  /**
   * Pitched oscillator with optional glide, filter and decay envelope.
   * o: { dest, dur, type, f0, f1, glide, gain, attack, filter, q, detune }
   */
  _sfxTone(t, o) {
    const ctx = this._ctx;
    const dur = Math.max(0.01, o.dur ?? 0.15);
    const osc = ctx.createOscillator();
    osc.type = o.type || 'sine';
    const f0 = Math.max(1, o.f0 ?? 440);
    osc.frequency.setValueAtTime(f0, t);
    if (o.f1 != null && o.f1 !== f0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f1), t + Math.max(0.01, o.glide ?? dur));
    }
    if (o.detune) osc.detune.value = o.detune;
    let head = osc;
    let filter = null;
    if (o.filter) {
      filter = this._makeFilter(o.filter, o.filterF0 ?? f0 * 2.5, o.filterF1, o.q ?? 0.9, t, dur);
      head.connect(filter);
      head = filter;
    }
    const gain = ctx.createGain();
    shapeAttackDecay(gain.gain, t, o.attack ?? 0.003, o.gain ?? 0.3, t + dur);
    head.connect(gain);
    gain.connect(o.dest);
    osc.start(t);
    osc.stop(t + dur + 0.03);
    osc.onended = () => {
      try { osc.disconnect(); } catch { /* ignore */ }
      if (filter) { try { filter.disconnect(); } catch { /* ignore */ } }
      try { gain.disconnect(); } catch { /* ignore */ }
    };
    return dur;
  }

  // ---- the SFX bank -------------------------------------------------------

  /**
   * Dispatch a named SFX. Returns its approximate duration in seconds (0 for
   * unknown names) so the caller can schedule node cleanup.
   */
  _playSfx(name, t, out, r) {
    const dest = out.input;
    switch (name) {
      // ---- weapons ----------------------------------------------------------
      case 'pistol': {
        this._sfxNoise(t, { dest, dur: 0.16, gain: 0.9, filter: 'bandpass', f0: 2600 * r, f1: 850, q: 0.7, rate: r });
        this._sfxNoise(t + 0.008, { dest, dur: 0.32, gain: 0.42, filter: 'lowpass', f0: 1300, f1: 180 });
        this._sfxTone(t, { dest, type: 'sine', f0: 190 * r, f1: 52, dur: 0.2, gain: 0.85 });
        this._sfxNoise(t, { dest, dur: 0.025, gain: 0.38, filter: 'highpass', f0: 5200 });
        return 0.38;
      }
      case 'smg': {
        this._sfxNoise(t, { dest, dur: 0.09, gain: 0.68, filter: 'bandpass', f0: 3400 * r, f1: 1200, q: 1, rate: r });
        this._sfxNoise(t, { dest, dur: 0.12, gain: 0.24, filter: 'lowpass', f0: 900, f1: 300 });
        this._sfxTone(t, { dest, type: 'sine', f0: 235 * r, f1: 95, dur: 0.1, gain: 0.5 });
        return 0.2;
      }
      case 'shotgun': {
        this._sfxNoise(t, { dest, dur: 0.45, gain: 0.95, filter: 'lowpass', f0: 2400, f1: 160, attack: 0.002 });
        this._sfxNoise(t, { dest, dur: 0.5, gain: 0.5, filter: 'bandpass', f0: 800, f1: 260, q: 0.6 });
        this._sfxTone(t, { dest, type: 'sine', f0: 130 * r, f1: 40, dur: 0.35, gain: 0.95 });
        this._sfxNoise(t, { dest, dur: 0.04, gain: 0.5, filter: 'highpass', f0: 3800 });
        // pump action
        this._sfxNoise(t + 0.42, { dest, dur: 0.05, gain: 0.18, filter: 'bandpass', f0: 1800, q: 2 });
        this._sfxNoise(t + 0.46, { dest, dur: 0.06, gain: 0.12, filter: 'lowpass', f0: 600 });
        return 0.62;
      }
      case 'reload': {
        const clicks = [0, 0.1, 0.28, 0.42];
        for (const d of clicks) {
          this._sfxNoise(t + d, { dest, dur: 0.03, gain: 0.2, filter: 'highpass', f0: 2200 });
          this._sfxNoise(t + d + 0.01, { dest, dur: 0.04, gain: 0.12, filter: 'bandpass', f0: 1200, q: 2 });
          this._sfxTone(t + d, { dest, type: 'square', f0: 420, dur: 0.03, gain: 0.05 });
        }
        this._sfxNoise(t + 0.2, { dest, dur: 0.12, gain: 0.14, filter: 'bandpass', f0: 700, q: 1 });
        this._sfxNoise(t + 0.5, { dest, dur: 0.08, gain: 0.2, filter: 'lowpass', f0: 900 });
        this._sfxTone(t + 0.5, { dest, type: 'triangle', f0: 180, f1: 140, dur: 0.06, gain: 0.14 });
        return 0.65;
      }
      case 'empty': {
        this._sfxNoise(t, { dest, dur: 0.02, gain: 0.25, filter: 'highpass', f0: 3000 });
        this._sfxTone(t, { dest, type: 'triangle', f0: 1600, f1: 1150, dur: 0.04, gain: 0.07 });
        this._sfxNoise(t + 0.07, { dest, dur: 0.018, gain: 0.12, filter: 'bandpass', f0: 1900, q: 3 });
        return 0.12;
      }
      case 'hit': {
        this._sfxNoise(t, { dest, dur: 0.1, gain: 0.45, filter: 'lowpass', f0: 700, f1: 250 });
        this._sfxTone(t, { dest, type: 'sine', f0: 150, f1: 65, dur: 0.1, gain: 0.45 });
        this._sfxNoise(t, { dest, dur: 0.035, gain: 0.2, filter: 'bandpass', f0: 1200, q: 1.4 });
        return 0.15;
      }
      case 'headshot': {
        this._sfxNoise(t, { dest, dur: 0.08, gain: 0.5, filter: 'bandpass', f0: 2200 * r, q: 1.2 });
        this._sfxTone(t, { dest, type: 'sine', f0: 520 * r, f1: 90, dur: 0.08, gain: 0.5 });
        this._sfxTone(t + 0.015, { dest, type: 'sine', f0: 1450 * r, f1: 1300, dur: 0.12, gain: 0.1 });
        this._sfxNoise(t, { dest, dur: 0.12, gain: 0.3, filter: 'lowpass', f0: 600, f1: 200 });
        return 0.2;
      }
      case 'hitmarker': {
        this._sfxTone(t, { dest, type: 'sine', f0: 1750 * r, dur: 0.035, gain: 0.085 });
        this._sfxTone(t + 0.02, { dest, type: 'sine', f0: 2350 * r, dur: 0.03, gain: 0.055 });
        this._sfxNoise(t, { dest, dur: 0.02, gain: 0.09, filter: 'highpass', f0: 4000 });
        return 0.09;
      }
      case 'bullet_whiz': {
        this._sfxNoise(t, { dest, dur: 0.12, gain: 0.22, filter: 'bandpass', f0: 2600 * r, f1: 900, q: 2, rate: r });
        this._sfxTone(t, { dest, type: 'sine', f0: 1900 * r, f1: 700, dur: 0.1, gain: 0.05 });
        return 0.16;
      }
      case 'explosion': {
        this._sfxNoise(t, { dest, dur: 1.1, gain: 1, filter: 'lowpass', f0: 3500, f1: 90, attack: 0.004 });
        this._sfxTone(t, { dest, type: 'sine', f0: 95 * r, f1: 28, glide: 0.5, dur: 0.9, gain: 0.9 });
        this._sfxNoise(t, { dest, dur: 1.3, gain: 0.5, filter: 'bandpass', f0: 500, f1: 150, q: 0.5 });
        for (let i = 0; i < 5; i++) {
          this._sfxNoise(t + rand(0.04, 0.5), {
            dest, dur: 0.04, gain: rand(0.12, 0.28), filter: 'highpass', f0: rand(2200, 4200),
          });
        }
        this._sfxNoise(t + 0.15, { dest, dur: 1.5, gain: 0.28, filter: 'lowpass', f0: 200, f1: 70, attack: 0.05 });
        return 1.8;
      }
      case 'punch': {
        this._sfxNoise(t, { dest, dur: 0.09, gain: 0.45, filter: 'lowpass', f0: 900, f1: 300 });
        this._sfxTone(t, { dest, type: 'sine', f0: 170, f1: 60, dur: 0.12, gain: 0.7 });
        this._sfxNoise(t, { dest, dur: 0.03, gain: 0.22, filter: 'bandpass', f0: 1600, q: 1.5 });
        return 0.16;
      }
      case 'glass': {
        this._sfxTone(t, { dest, type: 'sine', f0: 2800 * r, f1: 2200, dur: 0.08, gain: 0.07 });
        this._sfxNoise(t, { dest, dur: 0.06, gain: 0.2, filter: 'highpass', f0: 4500 });
        for (let i = 0; i < 8; i++) {
          this._sfxNoise(t + rand(0.03, 0.5), {
            dest, dur: rand(0.025, 0.06), gain: rand(0.06, 0.15),
            filter: 'highpass', f0: rand(3800, 6500),
          });
        }
        for (let i = 0; i < 3; i++) {
          this._sfxTone(t + rand(0.05, 0.45), {
            dest, type: 'triangle', f0: rand(2400, 3800), dur: 0.09, gain: rand(0.025, 0.05),
          });
        }
        return 0.7;
      }

      // ---- movement / player ------------------------------------------------
      case 'footstep': {
        this._sfxNoise(t, { dest, dur: 0.055, gain: 0.12, filter: 'lowpass', f0: 900, f1: 350, rate: r });
        this._sfxTone(t, { dest, type: 'sine', f0: 95, f1: 62, dur: 0.05, gain: 0.1 });
        return 0.09;
      }
      case 'jump': {
        this._sfxNoise(t, { dest, dur: 0.16, gain: 0.13, filter: 'bandpass', f0: 700, f1: 1500, q: 1 });
        this._sfxTone(t, { dest, type: 'sine', f0: 240, f1: 380, dur: 0.12, gain: 0.045 });
        return 0.2;
      }
      case 'land': {
        this._sfxNoise(t, { dest, dur: 0.12, gain: 0.28, filter: 'lowpass', f0: 600, f1: 150 });
        this._sfxTone(t, { dest, type: 'sine', f0: 120, f1: 50, dur: 0.14, gain: 0.5 });
        this._sfxNoise(t + 0.03, { dest, dur: 0.06, gain: 0.07, filter: 'highpass', f0: 2000 });
        return 0.2;
      }
      case 'splash': {
        this._sfxNoise(t, { dest, dur: 0.4, gain: 0.45, filter: 'lowpass', f0: 3500, f1: 350, attack: 0.005 });
        this._sfxTone(t + 0.01, { dest, type: 'sine', f0: 300 * r, f1: 110, dur: 0.25, gain: 0.2 });
        for (let i = 0; i < 3; i++) {
          this._sfxTone(t + rand(0.06, 0.3), {
            dest, type: 'sine', f0: rand(450, 750), f1: rand(160, 260), dur: 0.07, gain: 0.07,
          });
        }
        return 0.5;
      }

      // ---- vehicles ---------------------------------------------------------
      case 'car_enter': {
        this._sfxNoise(t, { dest, dur: 0.03, gain: 0.18, filter: 'highpass', f0: 2500 });
        this._sfxNoise(t + 0.02, { dest, dur: 0.06, gain: 0.12, filter: 'bandpass', f0: 1100, q: 1.5 });
        this._sfxNoise(t + 0.05, { dest, dur: 0.5, gain: 0.05, filter: 'bandpass', f0: 400, f1: 1500, attack: 0.05 });
        // door shut
        this._sfxTone(t + 0.3, { dest, type: 'sine', f0: 85, f1: 52, dur: 0.15, gain: 0.45 });
        this._sfxNoise(t + 0.3, { dest, dur: 0.12, gain: 0.3, filter: 'lowpass', f0: 750, f1: 250 });
        this._sfxTone(t + 0.3, { dest, type: 'triangle', f0: 340, f1: 300, dur: 0.25, gain: 0.025 });
        return 0.6;
      }
      case 'car_exit': {
        this._sfxNoise(t, { dest, dur: 0.03, gain: 0.18, filter: 'highpass', f0: 2500 });
        this._sfxTone(t + 0.02, { dest, type: 'sine', f0: 92, f1: 60, dur: 0.12, gain: 0.3 });
        this._sfxNoise(t + 0.02, { dest, dur: 0.1, gain: 0.2, filter: 'lowpass', f0: 800 });
        this._sfxNoise(t + 0.15, { dest, dur: 0.55, gain: 0.05, filter: 'bandpass', f0: 600, f1: 1900, attack: 0.08 });
        return 0.65;
      }
      case 'car_door': {
        this._sfxNoise(t, { dest, dur: 0.03, gain: 0.16, filter: 'highpass', f0: 2400 });
        this._sfxNoise(t + 0.01, { dest, dur: 0.14, gain: 0.38, filter: 'lowpass', f0: 750, f1: 250 });
        this._sfxTone(t + 0.01, { dest, type: 'sine', f0: 82, f1: 50, dur: 0.2, gain: 0.35 });
        this._sfxTone(t + 0.01, { dest, type: 'triangle', f0: 360, f1: 300, dur: 0.28, gain: 0.02 });
        return 0.35;
      }
      case 'crash_soft': {
        this._sfxNoise(t, { dest, dur: 0.22, gain: 0.5, filter: 'lowpass', f0: 1400, f1: 250 });
        this._sfxTone(t, { dest, type: 'sine', f0: 130 * r, f1: 55, dur: 0.15, gain: 0.4 });
        this._sfxNoise(t + 0.02, { dest, dur: 0.15, gain: 0.07, filter: 'bandpass', f0: 2400, q: 4 });
        return 0.3;
      }
      case 'crash_hard': {
        this._sfxNoise(t, { dest, dur: 0.7, gain: 0.95, filter: 'lowpass', f0: 2600, f1: 90, attack: 0.003 });
        this._sfxTone(t, { dest, type: 'sine', f0: 110 * r, f1: 32, dur: 0.55, gain: 0.8 });
        this._sfxTone(t, { dest, type: 'square', f0: 300 * r, f1: 170, dur: 0.35, gain: 0.05, filter: 'lowpass', filterF0: 1200 });
        this._sfxNoise(t, { dest, dur: 0.25, gain: 0.15, filter: 'bandpass', f0: 1800, q: 3 });
        for (let i = 0; i < 7; i++) {
          this._sfxNoise(t + rand(0.05, 0.45), {
            dest, dur: 0.025, gain: rand(0.08, 0.16), filter: 'highpass', f0: rand(3500, 6000),
          });
        }
        return 1;
      }
      case 'horn': {
        this._sfxTone(t, {
          dest, type: 'sawtooth', f0: 415, dur: 0.45, gain: 0.11, attack: 0.02,
          filter: 'lowpass', filterF0: 2000, q: 0.8,
        });
        this._sfxTone(t + 0.008, {
          dest, type: 'sawtooth', f0: 523, dur: 0.45, gain: 0.085, attack: 0.02,
          filter: 'lowpass', filterF0: 2200, q: 0.8,
        });
        return 0.5;
      }
      case 'tire_screech': {
        this._sfxNoise(t, { dest, dur: 0.9, gain: 0.28, filter: 'bandpass', f0: 1300 * r, f1: 2100, q: 7, attack: 0.04 });
        this._sfxNoise(t + 0.05, { dest, dur: 0.6, gain: 0.12, filter: 'bandpass', f0: 2400, f1: 1600, q: 5, attack: 0.05 });
        this._sfxTone(t + 0.05, { dest, type: 'sawtooth', f0: 880, f1: 1150, dur: 0.5, gain: 0.045, filter: 'lowpass', filterF0: 3000 });
        return 0.95;
      }
      case 'engine_start': {
        // starter motor: chopped hi-hat-style pulses, then a catch/rev.
        for (let i = 0; i < 6; i++) {
          this._sfxTone(t + i * 0.075, {
            dest, type: 'square', f0: 95 + i * 7, dur: 0.06, gain: 0.1,
            filter: 'lowpass', filterF0: 600,
          });
          this._sfxNoise(t + i * 0.075, { dest, dur: 0.02, gain: 0.06, filter: 'bandpass', f0: 1200, q: 2 });
        }
        this._sfxTone(t + 0.45, { dest, type: 'sawtooth', f0: 55, f1: 120, dur: 0.5, gain: 0.2, filter: 'lowpass', filterF0: 700 });
        this._sfxTone(t + 0.45, { dest, type: 'sine', f0: 60, f1: 82, dur: 0.3, gain: 0.3 });
        this._sfxNoise(t + 0.45, { dest, dur: 0.3, gain: 0.2, filter: 'lowpass', f0: 500 });
        this._sfxTone(t + 0.72, { dest, type: 'sawtooth', f0: 120, f1: 88, dur: 0.4, gain: 0.1, filter: 'lowpass', filterF0: 800 });
        return 1.2;
      }
      case 'engine_stop': {
        for (let i = 0; i < 3; i++) {
          this._sfxTone(t + i * 0.13, {
            dest, type: 'sawtooth', f0: 90 - i * 14, f1: 52, dur: 0.1, gain: 0.12,
            filter: 'lowpass', filterF0: 400,
          });
          this._sfxNoise(t + i * 0.13, { dest, dur: 0.08, gain: 0.16, filter: 'lowpass', f0: 300 });
        }
        this._sfxTone(t + 0.4, { dest, type: 'sine', f0: 60, f1: 35, dur: 0.4, gain: 0.22 });
        return 0.75;
      }

      // ---- pickups / economy -------------------------------------------------
      case 'cash': {
        const notes = [2637, 3136, 2349];
        notes.forEach((f, i) => {
          this._sfxTone(t + i * 0.05, { dest, type: 'sine', f0: f, dur: 0.14, gain: 0.09 });
        });
        this._sfxNoise(t, { dest, dur: 0.05, gain: 0.1, filter: 'highpass', f0: 6000 });
        this._sfxTone(t + 0.02, { dest, type: 'sine', f0: 140, f1: 70, dur: 0.12, gain: 0.2 });
        this._sfxNoise(t + 0.02, { dest, dur: 0.06, gain: 0.13, filter: 'lowpass', f0: 900 });
        return 0.3;
      }
      case 'pickup': {
        this._sfxTone(t, { dest, type: 'sine', f0: 660, f1: 880, dur: 0.12, gain: 0.12 });
        this._sfxTone(t + 0.06, { dest, type: 'triangle', f0: 990, f1: 1320, dur: 0.1, gain: 0.06 });
        this._sfxNoise(t, { dest, dur: 0.02, gain: 0.05, filter: 'highpass', f0: 3000 });
        return 0.2;
      }
      case 'health': {
        const notes = [523, 659, 784];
        notes.forEach((f, i) => {
          this._sfxTone(t + i * 0.08, {
            dest, type: 'triangle', f0: f, dur: 0.3, gain: 0.08,
            filter: 'lowpass', filterF0: 3000, q: 0.7,
          });
        });
        return 0.5;
      }
      case 'armor': {
        this._sfxTone(t, {
          dest, type: 'sawtooth', f0: 180, f1: 360, dur: 0.22, gain: 0.07,
          filter: 'lowpass', filterF0: 1400, q: 1.2,
        });
        this._sfxTone(t + 0.03, { dest, type: 'square', f0: 440, dur: 0.15, gain: 0.025, filter: 'lowpass', filterF0: 1600 });
        this._sfxNoise(t, { dest, dur: 0.1, gain: 0.07, filter: 'bandpass', f0: 2500, q: 1 });
        return 0.3;
      }
      case 'level_up': {
        const notes = [523, 659, 784, 1047, 1319];
        notes.forEach((f, i) => {
          this._sfxTone(t + i * 0.07, {
            dest, type: 'triangle', f0: f, dur: 0.3, gain: 0.08,
            filter: 'lowpass', filterF0: 6000, q: 0.6,
          });
        });
        this._sfxNoise(t, { dest, dur: 0.3, gain: 0.05, filter: 'highpass', f0: 5000 });
        return 0.9;
      }

      // ---- mission stingers --------------------------------------------------
      case 'mission_start': {
        this._sfxNoise(t, { dest, dur: 0.7, gain: 0.18, filter: 'bandpass', f0: 300, f1: 2400, q: 0.8, attack: 0.2 });
        this._sfxTone(t, { dest, type: 'sawtooth', f0: 110, f1: 220, dur: 0.7, gain: 0.07, filter: 'lowpass', filterF0: 1200 });
        this._sfxTone(t + 0.72, { dest, type: 'sine', f0: 90, f1: 40, dur: 0.4, gain: 0.55 });
        [57, 60, 64, 69].forEach((m) => {
          this._sfxTone(t + 0.72, {
            dest, type: 'sawtooth', f0: noteToFreq(m), dur: 0.5, gain: 0.045,
            filter: 'lowpass', filterF0: 2400, q: 0.8,
          });
        });
        return 1.35;
      }
      case 'mission_pass': {
        const notes = [60, 64, 67, 72, 76];
        notes.forEach((m, i) => {
          this._sfxTone(t + i * 0.09, {
            dest, type: 'triangle', f0: noteToFreq(m), dur: 0.28, gain: 0.1,
            filter: 'lowpass', filterF0: 5000, q: 0.7,
          });
        });
        [60, 64, 67, 72].forEach((m) => {
          this._sfxTone(t + 0.5, {
            dest, type: 'sawtooth', f0: noteToFreq(m), dur: 0.75, gain: 0.04,
            filter: 'lowpass', filterF0: 2600, q: 0.8,
          });
        });
        this._sfxNoise(t + 0.45, { dest, dur: 0.25, gain: 0.06, filter: 'highpass', f0: 6000, attack: 0.05 });
        return 1.4;
      }
      case 'mission_fail': {
        const notes = [57, 53, 50, 45];
        notes.forEach((m, i) => {
          this._sfxTone(t + i * 0.18, {
            dest, type: 'sawtooth', f0: noteToFreq(m), dur: 0.5, gain: 0.07,
            filter: 'lowpass', filterF0: 1400, f1: 500, q: 1.1,
          });
        });
        this._sfxTone(t, { dest, type: 'sine', f0: 55, f1: 40, dur: 1.2, gain: 0.14 });
        this._sfxNoise(t, { dest, dur: 0.4, gain: 0.1, filter: 'lowpass', f0: 400, f1: 120, attack: 0.03 });
        return 1.9;
      }
      case 'wasted': {
        this._sfxNoise(t, { dest, dur: 2.2, gain: 0.35, filter: 'lowpass', f0: 320, f1: 60, attack: 0.01 });
        this._sfxTone(t, { dest, type: 'sine', f0: 110, f1: 34, glide: 0.7, dur: 2.6, gain: 0.6 });
        this._sfxTone(t, { dest, type: 'sawtooth', f0: 90, f1: 28, glide: 2.2, dur: 2.4, gain: 0.055, filter: 'lowpass', filterF0: 500 });
        this._sfxTone(t + 0.08, { dest, type: 'sawtooth', f0: 91, f1: 27, glide: 2.2, dur: 2.4, gain: 0.04, filter: 'lowpass', filterF0: 420 });
        this._sfxTone(t + 0.3, { dest, type: 'sine', f0: 60, f1: 45, dur: 0.15, gain: 0.28 });
        this._sfxTone(t + 0.9, { dest, type: 'sine', f0: 58, f1: 42, dur: 0.15, gain: 0.2 });
        return 2.9;
      }
      case 'star_gain': {
        this._sfxTone(t, { dest, type: 'square', f0: 1200, f1: 1600, dur: 0.1, gain: 0.06, filter: 'lowpass', filterF0: 3000 });
        this._sfxTone(t + 0.12, { dest, type: 'square', f0: 1500, f1: 1900, dur: 0.08, gain: 0.05, filter: 'lowpass', filterF0: 3200 });
        this._sfxNoise(t, { dest, dur: 0.15, gain: 0.09, filter: 'bandpass', f0: 2500, q: 0.7 });
        this._sfxNoise(t + 0.18, { dest, dur: 0.03, gain: 0.06, filter: 'highpass', f0: 3500 });
        return 0.35;
      }
      case 'star_lost': {
        this._sfxTone(t, { dest, type: 'square', f0: 1300, f1: 900, dur: 0.12, gain: 0.05, filter: 'lowpass', filterF0: 2500 });
        this._sfxTone(t + 0.14, { dest, type: 'square', f0: 900, f1: 600, dur: 0.15, gain: 0.04, filter: 'lowpass', filterF0: 2200 });
        this._sfxNoise(t, { dest, dur: 0.1, gain: 0.04, filter: 'bandpass', f0: 2200, q: 0.8 });
        return 0.35;
      }
      case 'siren_ping': {
        this._sfxTone(t, { dest, type: 'sine', f0: 800, f1: 1400, dur: 0.18, gain: 0.11, filter: 'lowpass', filterF0: 2800 });
        this._sfxTone(t + 0.18, { dest, type: 'sine', f0: 1400, f1: 800, dur: 0.2, gain: 0.09, filter: 'lowpass', filterF0: 2800 });
        return 0.45;
      }

      // ---- UI ---------------------------------------------------------------
      case 'ui_click': {
        this._sfxTone(t, { dest, type: 'sine', f0: 1000 * r, dur: 0.045, gain: 0.08 });
        this._sfxNoise(t, { dest, dur: 0.015, gain: 0.045, filter: 'highpass', f0: 3500 });
        return 0.08;
      }
      case 'ui_hover': {
        this._sfxTone(t, { dest, type: 'sine', f0: 1700 * r, dur: 0.035, gain: 0.04 });
        this._sfxNoise(t, { dest, dur: 0.01, gain: 0.02, filter: 'highpass', f0: 5000 });
        return 0.06;
      }
      case 'ui_back': {
        this._sfxTone(t, { dest, type: 'sine', f0: 620, f1: 420, dur: 0.09, gain: 0.09 });
        return 0.12;
      }
      case 'whoosh': {
        this._sfxNoise(t, { dest, dur: 0.28, gain: 0.2, filter: 'bandpass', f0: 400, f1: 2800, q: 0.8, attack: 0.05 });
        this._sfxNoise(t + 0.18, { dest, dur: 0.32, gain: 0.13, filter: 'bandpass', f0: 2800, f1: 500, q: 0.8 });
        return 0.55;
      }
      case 'tape': {
        this._sfxNoise(t, { dest, dur: 0.05, gain: 0.22, filter: 'lowpass', f0: 800 });
        this._sfxTone(t, { dest, type: 'square', f0: 380, f1: 260, dur: 0.06, gain: 0.06 });
        this._sfxTone(t + 0.06, { dest, type: 'sawtooth', f0: 60, f1: 45, dur: 0.4, gain: 0.045, filter: 'lowpass', filterF0: 300 });
        this._sfxNoise(t + 0.06, { dest, dur: 0.3, gain: 0.045, filter: 'bandpass', f0: 900, q: 0.8 });
        this._sfxNoise(t + 0.12, { dest, dur: 0.02, gain: 0.09, filter: 'highpass', f0: 3000 });
        return 0.45;
      }
      case 'phone': {
        for (let k = 0; k < 2; k++) {
          const at = t + k * 0.5;
          this._sfxTone(at, { dest, type: 'sine', f0: 440, dur: 0.32, gain: 0.055, attack: 0.02 });
          this._sfxTone(at, { dest, type: 'sine', f0: 480, dur: 0.32, gain: 0.05, attack: 0.02 });
        }
        return 1.1;
      }

      default:
        return 0;
    }
  }

  // ==========================================================================
  // CAR ENGINE — a continuous layered drone with RPM / throttle mapping
  // ==========================================================================

  startEngine() {
    this._wantedEngine = true;
    try {
      if (!this._ready || this._disposed) return;
      if (this._engineOn) return;
      this._engineOn = true;
      this._engineToken++;
      if (!this._engine) this._buildEngine();
      const e = this._engine;
      if (!e) return;
      const ctx = this._ctx;
      if (ctx.state === 'running') {
        const now = ctx.currentTime;
        const target = 0.1 + this._engineRpm() * 0.1;
        try {
          e.out.gain.cancelScheduledValues(now);
          e.out.gain.setValueAtTime(Math.max(0.0001, e.out.gain.value), now);
          e.out.gain.linearRampToValueAtTime(target, now + 0.6);
        } catch { /* ignore */ }
      }
    } catch { /* never throw */ }
  }

  stopEngine() {
    this._wantedEngine = false;
    try {
      this._engineOn = false;
      if (!this._ready || !this._engine) return;
      const e = this._engine;
      const ctx = this._ctx;
      const now = ctx.currentTime;
      try {
        e.out.gain.cancelScheduledValues(now);
        e.out.gain.setValueAtTime(Math.max(0.0001, e.out.gain.value), now);
        e.out.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
      } catch { /* ignore */ }
      const token = ++this._engineToken;
      this._later(() => {
        if (this._engineToken === token && !this._engineOn) this._teardownEngine();
      }, 0.6);
    } catch { /* never throw */ }
  }

  _buildEngine() {
    try {
      const ctx = this._ctx;
      if (!ctx) return;
      const out = ctx.createGain();
      out.gain.value = 0.0001;
      out.connect(this._sfxBus);

      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 420;
      lowpass.Q.value = 0.8;
      lowpass.connect(out);

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 52;
      const gain1 = ctx.createGain();
      gain1.gain.value = 0.55;
      osc1.connect(gain1);
      gain1.connect(lowpass);

      const osc2 = ctx.createOscillator();
      osc2.type = 'sawtooth';
      osc2.frequency.value = 78;
      osc2.detune.value = 9;
      const gain2 = ctx.createGain();
      gain2.gain.value = 0.24;
      osc2.connect(gain2);
      gain2.connect(lowpass);

      const tri = ctx.createOscillator();
      tri.type = 'triangle';
      tri.frequency.value = 156;
      const gainTri = ctx.createGain();
      gainTri.gain.value = 0.08;
      tri.connect(gainTri);
      gainTri.connect(lowpass);

      // Sub layer bypasses the exhaust lowpass so the "distant but present"
      // low end survives on small speakers via its upper harmonics.
      const sub = ctx.createOscillator();
      sub.type = 'square';
      sub.frequency.value = 26;
      const gainSub = ctx.createGain();
      gainSub.gain.value = 0.1;
      const subLowpass = ctx.createBiquadFilter();
      subLowpass.type = 'lowpass';
      subLowpass.frequency.value = 150;
      sub.connect(gainSub);
      gainSub.connect(subLowpass);
      subLowpass.connect(out);

      // Intake / exhaust texture.
      const intake = ctx.createBufferSource();
      intake.buffer = this._noise;
      intake.loop = true;
      const intakeBand = ctx.createBiquadFilter();
      intakeBand.type = 'bandpass';
      intakeBand.frequency.value = 900;
      intakeBand.Q.value = 0.8;
      const intakeGain = ctx.createGain();
      intakeGain.gain.value = 0.0001;
      intake.connect(intakeBand);
      intakeBand.connect(intakeGain);
      intakeGain.connect(lowpass);

      // Low rumble from brown noise.
      const rumble = ctx.createBufferSource();
      rumble.buffer = this._brown;
      rumble.loop = true;
      const rumbleLow = ctx.createBiquadFilter();
      rumbleLow.type = 'lowpass';
      rumbleLow.frequency.value = 110;
      const rumbleGain = ctx.createGain();
      rumbleGain.gain.value = 0.18;
      rumble.connect(rumbleLow);
      rumbleLow.connect(rumbleGain);
      rumbleGain.connect(out);

      // Slow detune wobble keeps the saws from sounding like a static buzz.
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 6;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 4;
      lfo.connect(lfoGain);
      lfoGain.connect(osc1.detune);
      lfoGain.connect(osc2.detune);

      const sources = [osc1, osc2, tri, sub, intake, rumble, lfo];
      for (const src of sources) {
        try { src.start(); } catch { /* ignore */ }
      }

      this._engine = {
        out, lowpass, osc1, osc2, tri, sub, intakeGain, rumbleGain, lfo, lfoGain,
        sources,
        nodes: [out, lowpass, gain1, gain2, gainTri, gainSub, subLowpass, intakeBand, intakeGain,
          rumbleLow, rumbleGain, lfoGain],
      };
    } catch {
      this._engine = null;
    }
  }

  _teardownEngine() {
    const e = this._engine;
    this._engine = null;
    if (!e) return;
    for (const src of e.sources || []) {
      try { src.stop(); } catch { /* ignore */ }
      try { src.disconnect(); } catch { /* ignore */ }
    }
    for (const node of e.nodes || []) {
      try { node.disconnect(); } catch { /* ignore */ }
    }
  }

  /**
   * Called every frame while driving.
   * speed01: 0..1 normalised speed, throttle: 0..1, speedMps: optional m/s
   * (used for a fake gearbox so the pitch rises and drops through gears).
   */
  updateEngine(speed01, throttle, speedMps) {
    try {
      const s01 = clamp01(Number(speed01) || 0);
      const thr = clamp01(Number(throttle) || 0);
      const mps = Number.isFinite(speedMps) ? Math.max(0, speedMps) : 0;
      this._engineParams = { speed01: s01, throttle: thr, speedMps: mps };
      if (!this._ready || !this._engineOn || !this._engine) return;
      const ctx = this._ctx;
      if (!ctx || ctx.state !== 'running') return;
      const e = this._engine;
      const now = ctx.currentTime;
      const rpm = this._engineRpm();
      const f = 44 + rpm * 132; // 44 Hz idle -> ~176 Hz redline fundamental
      const cutoff = 260 + Math.pow(rpm, 1.2) * (1450 + thr * 900);

      e.osc1.frequency.setTargetAtTime(f, now, 0.08);
      e.osc2.frequency.setTargetAtTime(f * 1.5 + 1.2, now, 0.08);
      e.tri.frequency.setTargetAtTime(f * 3.01, now, 0.08);
      e.sub.frequency.setTargetAtTime(Math.max(15, f * 0.5), now, 0.1);
      e.lowpass.frequency.setTargetAtTime(cutoff, now, 0.09);
      e.lfo.frequency.setTargetAtTime(5 + rpm * 10, now, 0.2);
      e.lfoGain.gain.setTargetAtTime(3 + rpm * 4, now, 0.2);
      e.intakeGain.gain.setTargetAtTime(0.008 + thr * 0.028 + rpm * 0.012, now, 0.15);
      e.rumbleGain.gain.setTargetAtTime(0.12 + rpm * 0.14, now, 0.15);
      e.out.gain.setTargetAtTime(0.085 + rpm * 0.1 + thr * 0.03, now, 0.12);
    } catch { /* never throw */ }
  }

  /** Normalised RPM 0..1, including a simple gear-shift model when m/s given. */
  _engineRpm() {
    const p = this._engineParams;
    const srpm = 0.16 + clamp01(p.speed01) * 0.84;
    if (!p.speedMps || p.speedMps < 0.1) return clamp01(srpm + p.throttle * 0.04);
    // Gear boundaries in m/s. RPM sweeps up inside a gear then drops on shift.
    const gears = [0, 13, 26, 42, 60, 82, 110, 160];
    const speed = Math.min(p.speedMps, gears[gears.length - 1]);
    let gearRpm = srpm;
    for (let i = 0; i < gears.length - 1; i++) {
      if (speed <= gears[i + 1]) {
        const local = (speed - gears[i]) / Math.max(0.001, gears[i + 1] - gears[i]);
        gearRpm = 0.22 + local * 0.78;
        break;
      }
    }
    // Blend the gearbox readout with the normalised speed so it keeps making
    // sense regardless of the vehicle's top speed.
    return clamp01(gearRpm * 0.65 + srpm * 0.35 + p.throttle * 0.06);
  }

  // ==========================================================================
  // POLICE SIREN — wail + hi-lo two-tone, distance/pan aware
  // ==========================================================================

  startSiren() {
    this._wantedSiren = true;
    try {
      if (!this._ready || this._disposed) return;
      if (this._sirenOn) return;
      this._sirenOn = true;
      this._sirenToken++;
      if (!this._siren) this._buildSiren();
      const e = this._siren;
      if (!e) return;
      this._applySirenParams(0.4);
    } catch { /* never throw */ }
  }

  stopSiren() {
    this._wantedSiren = false;
    try {
      this._sirenOn = false;
      const e = this._siren;
      if (!e || !this._ready) return;
      const ctx = this._ctx;
      const now = ctx.currentTime;
      try {
        e.out.gain.cancelScheduledValues(now);
        e.out.gain.setValueAtTime(Math.max(0.0001, e.out.gain.value), now);
        e.out.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);
      } catch { /* ignore */ }
      const token = ++this._sirenToken;
      this._later(() => {
        if (this._sirenToken === token && !this._sirenOn) this._teardownSiren();
      }, 1.1);
    } catch { /* never throw */ }
  }

  _buildSiren() {
    try {
      const ctx = this._ctx;
      if (!ctx) return;
      const out = ctx.createGain();
      out.gain.value = 0.0001;
      let panner = null;
      if (ctx.createStereoPanner) {
        panner = ctx.createStereoPanner();
        out.connect(panner);
        panner.connect(this._sfxBus);
      } else {
        out.connect(this._sfxBus);
      }
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 1500;
      lowpass.Q.value = 0.8;
      lowpass.connect(out);

      const oscA = ctx.createOscillator();
      oscA.type = 'sawtooth';
      oscA.frequency.value = 960;
      const gainA = ctx.createGain();
      gainA.gain.value = 0.075;
      oscA.connect(gainA);
      gainA.connect(lowpass);

      const oscB = ctx.createOscillator();
      oscB.type = 'sawtooth';
      oscB.frequency.value = 720;
      oscB.detune.value = -5;
      const gainB = ctx.createGain();
      gainB.gain.value = 0.032;
      oscB.connect(gainB);
      gainB.connect(lowpass);

      // LFO 1: slow wail sweep. LFO 2: fast hi-lo two-tone wobble.
      const wail = ctx.createOscillator();
      wail.type = 'sine';
      wail.frequency.value = 0.3;
      const wailGain = ctx.createGain();
      wailGain.gain.value = 300;
      wail.connect(wailGain);
      wailGain.connect(oscA.frequency);
      wailGain.connect(oscB.frequency);

      const yelp = ctx.createOscillator();
      yelp.type = 'square';
      yelp.frequency.value = 1.15;
      const yelpGain = ctx.createGain();
      yelpGain.gain.value = 130;
      yelp.connect(yelpGain);
      yelpGain.connect(oscA.frequency);
      yelpGain.connect(oscB.frequency);

      const sources = [oscA, oscB, wail, yelp];
      for (const src of sources) {
        try { src.start(); } catch { /* ignore */ }
      }

      this._siren = {
        out, panner, lowpass, oscA, oscB, sources,
        nodes: [out, lowpass, gainA, gainB, wailGain, yelpGain],
      };
      // gain stays at 0.0001 here: startSiren() fades it up to the distance
      // target so the siren never pops into existence.
    } catch {
      this._siren = null;
    }
  }

  _teardownSiren() {
    const s = this._siren;
    this._siren = null;
    if (!s) return;
    for (const src of s.sources || []) {
      try { src.stop(); } catch { /* ignore */ }
      try { src.disconnect(); } catch { /* ignore */ }
    }
    for (const node of s.nodes || []) {
      try { node.disconnect(); } catch { /* ignore */ }
    }
    if (s.panner) { try { s.panner.disconnect(); } catch { /* ignore */ } }
  }

  /** distance01: 0 = far away, 1 = right on top of you. pan: -1..1. */
  updateSiren(distance01, pan) {
    try {
      this._sirenDist = clamp01(Number(distance01) || 0);
      this._sirenPan = clamp(Number(pan) || 0, -1, 1);
      if (!this._ready || !this._sirenOn || !this._siren) return;
      const ctx = this._ctx;
      if (!ctx || ctx.state !== 'running') return;
      this._applySirenParams(0.12);
    } catch { /* never throw */ }
  }

  _applySirenParams(timeConstant) {
    const s = this._siren;
    const ctx = this._ctx;
    if (!s || !ctx) return;
    const now = ctx.currentTime;
    const d = clamp01(this._sirenDist);
    const near = Math.pow(d, 1.4);
    const gain = 0.008 + near * 0.2;
    const cutoff = 480 + d * 2350;
    try {
      if (timeConstant > 0 && ctx.state === 'running') {
        s.out.gain.cancelScheduledValues(now);
        s.out.gain.setValueAtTime(Math.max(0.0001, s.out.gain.value), now);
        s.out.gain.setTargetAtTime(gain, now, timeConstant);
        s.lowpass.frequency.setTargetAtTime(cutoff, now, timeConstant * 1.2);
        if (s.panner) s.panner.pan.setTargetAtTime(this._sirenPan, now, 0.08);
      } else {
        s.out.gain.value = gain;
        s.lowpass.frequency.value = cutoff;
        if (s.panner) s.panner.pan.value = this._sirenPan;
      }
    } catch { /* ignore */ }
  }

  // ==========================================================================
  // MUSIC — mood sequencer with crossfades
  // ==========================================================================

  /**
   * Start (or crossfade to) a mood. 'title' | 'street' | 'chase' | 'club'.
   * Passing 'none' stops the music. Same mood twice is a no-op.
   */
  startMusic(mood) {
    try {
      const wanted = mood || 'none';
      if (wanted !== 'none' && !MOODS[wanted]) return; // unknown mood: ignore
      this._mood = wanted;
      if (wanted === 'none') {
        this.stopMusic();
        return;
      }
      if (!this._ready || !this._ctx) {
        this._wantedMusic = wanted;
        return;
      }
      this._wantedMusic = null;
      // Already playing this exact mood? nothing to do.
      for (const session of this._sessions) {
        if (!session.fading && session.mood === wanted) return;
      }
      const now = this._ctx.currentTime;
      for (const session of [...this._sessions]) {
        if (!session.fading) this._fadeSessionOut(session, CROSSFADE);
      }
      const session = this._createSession(wanted, now);
      if (session) this._sessions.add(session);
    } catch { /* never throw */ }
  }

  stopMusic() {
    try {
      this._mood = 'none';
      this._wantedMusic = null;
      if (!this._ready || !this._ctx) return;
      for (const session of [...this._sessions]) {
        if (!session.fading) this._fadeSessionOut(session, MUSIC_STOP_FADE);
      }
    } catch { /* never throw */ }
  }

  _createSession(mood, now) {
    const def = MOODS[mood];
    if (!def) return null;
    const ctx = this._ctx;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.connect(this._musicBus);
    gain.gain.linearRampToValueAtTime(def.gain ?? 0.9, now + CROSSFADE);

    const beat = 60 / def.bpm;
    const session = {
      mood,
      def,
      gain,
      step: 0,
      nextTime: now + 0.12,
      stepDur: beat / 4,
      beat,
      voices: 0,
      dead: false,
      fading: false,
      bedNodes: [],
      timer: null,
    };
    if (def.ambience) this._startCityBed(session);
    try {
      session.timer = setInterval(() => this._tickSession(session), MUSIC_TICK_MS);
    } catch {
      session.timer = null;
    }
    return session;
  }

  _fadeSessionOut(session, seconds) {
    if (!session || session.fading || session.dead) return;
    session.fading = true;
    if (session.timer) {
      try { clearInterval(session.timer); } catch { /* ignore */ }
      session.timer = null;
    }
    const ctx = this._ctx;
    const now = ctx ? ctx.currentTime : 0;
    try {
      const p = session.gain.gain;
      p.cancelScheduledValues(now);
      p.setValueAtTime(Math.max(0.0001, p.value), now);
      p.linearRampToValueAtTime(0.0001, now + seconds);
    } catch { /* ignore */ }
    this._later(() => this._destroySession(session), seconds + 0.2);
  }

  _destroySession(session) {
    if (!session || session.dead) return;
    session.dead = true;
    if (session.timer) {
      try { clearInterval(session.timer); } catch { /* ignore */ }
      session.timer = null;
    }
    for (const node of session.bedNodes || []) {
      try { if (node.stop) node.stop(); } catch { /* ignore */ }
      try { node.disconnect(); } catch { /* ignore */ }
    }
    session.bedNodes.length = 0;
    try { session.gain.disconnect(); } catch { /* ignore */ }
    this._sessions.delete(session);
  }

  _tickSession(session) {
    try {
      if (!session || session.dead || session.fading) return;
      const ctx = this._ctx;
      if (!ctx || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      const stepDur = session.stepDur;
      // Background tabs throttle timers: fast-forward the step counter without
      // scheduling the missed notes, so there is never a catch-up burst.
      if (session.nextTime < now - 0.06) {
        const missed = Math.floor((now - session.nextTime) / stepDur);
        if (missed > 0) {
          session.step += missed;
          session.nextTime += missed * stepDur;
        }
      }
      let guard = 0;
      while (session.nextTime < now + MUSIC_LOOKAHEAD && guard++ < 64) {
        try { this._scheduleStep(session, session.step, session.nextTime); } catch { /* one bad note */ }
        session.step++;
        session.nextTime += stepDur;
      }
    } catch { /* never throw from the scheduler */ }
  }

  _scheduleStep(session, step, t) {
    const def = session.def;
    const bar = Math.floor(step / 16);
    const s = step % 16;
    const chordBars = def.chordBars || 1;
    const chordIdx = Math.floor(bar / chordBars) % def.chords.length;
    const chord = def.chords[chordIdx];
    const isChordStart = s === 0 && bar % chordBars === 0;
    const jitter = () => (Math.random() - 0.5) * 0.008;

    // Pad: one sustained chord per chord-length, introduced on chord change.
    if (isChordStart && def.padGain) {
      const dur = chordBars * 4 * session.beat * 0.98;
      this._mPad(session, chord, t, dur);
    }

    // Bass.
    if (def.bassLong) {
      if (isChordStart) {
        const root = Math.max(26, chord[0] - 12);
        this._mBass(session, root, t, chordBars * 4 * session.beat * 0.96);
      }
    } else if (def.bassPattern) {
      const offset = def.bassPattern[s];
      if (offset != null) {
        const root = Math.max(26, chord[0] - 12);
        this._mBass(session, root + offset, t, session.stepDur * (def.bassDurMul ?? 1.2));
      }
    }

    // Arpeggio (optional B variation alternates per bar for movement).
    const arpPattern = def.arpPatternB && bar % 2 === 1 ? def.arpPatternB : def.arpPattern;
    if (arpPattern) {
      const index = arpPattern[s];
      if (index != null) {
        const shift = def.arpShift ?? 12;
        const tones = chord.map((m) => m + shift);
        const midi = tones[index % tones.length] + (index >= tones.length ? 12 : 0);
        this._mArp(session, midi, t + jitter(), session.stepDur * (def.arpDurMul ?? 1.5));
      }
    }

    // Short synth stabs for the busier moods.
    if (def.stab && (s === 0 || s === 8 || (s === 6 && bar % 2 === 1))) {
      this._mStab(session, chord, t, def.stabGain ?? 0.015);
    }

    // Glassy bell accent on the dreamy moods.
    if (def.bell && isChordStart && bar % 2 === 0) {
      this._mBell(session, chord[3] + 12, t + 0.02);
    }

    // Drums.
    const drums = def.drums;
    if (drums) {
      if (def.kickPattern && def.kickPattern[s]) this._mKick(session, t);
      if (def.snarePattern && def.snarePattern[s]) this._mSnare(session, t);
      if (def.clapPattern && def.clapPattern[s]) this._mClap(session, t);
      if (def.hatPattern && def.hatPattern[s]) this._mHat(session, t, false);
      if (def.openhatPattern && def.openhatPattern[s]) this._mHat(session, t, true);
    }

    // Very quiet city bed accents (only street).
    if (def.ambience && isChordStart && bar % 8 === 0 && Math.random() < 0.65) {
      this._mDistantSiren(session, t + rand(0.5, 2.5));
    }
  }

  // ---- music voices -------------------------------------------------------

  /**
   * Generic pitched music voice. Returns true if it was scheduled.
   * o: { t, dur, type, freq, freqEnd, glide, freqPath, detune, filter, gain,
   *      attack, decay, hold, release, delaySend, pan, dest }
   */
  _mVoice(session, o) {
    if (!session || session.dead || session.voices >= MAX_MUSIC_VOICES) return false;
    const ctx = this._ctx;
    const t = o.t;
    const dur = Math.max(0.02, o.dur ?? 0.2);
    const osc = ctx.createOscillator();
    osc.type = o.type || 'triangle';
    const f0 = Math.max(8, o.freq ?? 440);
    osc.frequency.setValueAtTime(f0, t);
    if (o.freqPath && o.freqPath.length) {
      for (const [dt, freq] of o.freqPath) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(8, freq), t + Math.max(0.005, dt));
      }
    } else if (o.freqEnd != null && o.freqEnd !== f0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(8, o.freqEnd), t + Math.max(0.01, o.glide ?? dur));
    }
    if (o.detune) osc.detune.setValueAtTime(o.detune, t);

    const nodes = [];
    let head = osc;
    if (o.filter) {
      const filter = this._makeFilter(
        o.filter.type || 'lowpass',
        o.filter.f0 ?? 1200,
        o.filter.f1,
        o.filter.q ?? 0.7,
        t,
        o.filter.glide ?? dur * 0.9
      );
      head.connect(filter);
      head = filter;
      nodes.push(filter);
    }

    const gain = ctx.createGain();
    const peak = Math.max(0.0002, o.gain ?? 0.04);
    const attack = Math.max(0.002, Math.min(o.attack ?? 0.01, dur * 0.6));
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(peak, t + attack);
    if (o.hold) {
      const release = Math.min(o.release ?? 0.15, dur * 0.5);
      const releaseStart = t + Math.max(attack + 0.02, dur - release);
      if (releaseStart < t + dur - 0.02) {
        gain.gain.setValueAtTime(peak, releaseStart);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      } else {
        gain.gain.exponentialRampToValueAtTime(0.0001, Math.max(t + attack + 0.02, t + dur));
      }
    } else {
      gain.gain.exponentialRampToValueAtTime(0.0001, Math.max(t + attack + 0.02, t + (o.decay ?? dur * 0.9)));
    }
    head.connect(gain);
    nodes.push(gain);

    let tail = gain;
    if (o.pan && ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = clamp(o.pan, -1, 1);
      tail.connect(panner);
      tail = panner;
      nodes.push(panner);
    }
    tail.connect(o.dest || session.gain);

    if (o.delaySend) {
      const send = ctx.createGain();
      send.gain.value = o.delaySend;
      tail.connect(send);
      send.connect(this._delay);
      nodes.push(send);
    }

    osc.start(t);
    osc.stop(t + dur + 0.06);
    session.voices++;
    osc.onended = () => {
      session.voices = Math.max(0, session.voices - 1);
      try { osc.disconnect(); } catch { /* ignore */ }
      for (const node of nodes) {
        try { node.disconnect(); } catch { /* ignore */ }
      }
    };
    return true;
  }

  /** Generic filtered-noise music voice (drums, city siren texture). */
  _mNoiseVoice(session, o) {
    if (!session || session.dead || session.voices >= MAX_MUSIC_VOICES) return false;
    const ctx = this._ctx;
    const t = o.t;
    const dur = Math.max(0.01, o.dur ?? 0.06);
    const src = ctx.createBufferSource();
    src.buffer = this._noise;
    src.loop = true;
    const filter = this._makeFilter(
      o.filter || 'highpass',
      o.f0 ?? 8000,
      o.f1,
      o.q ?? 0.7,
      t,
      dur * 0.9
    );
    const gain = ctx.createGain();
    shapeAttackDecay(gain.gain, t, o.attack ?? 0.001, o.gain ?? 0.04, t + dur);
    let tail = gain;
    const nodes = [filter, gain];
    if (o.pan && ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = clamp(o.pan, -1, 1);
      gain.connect(panner);
      tail = panner;
      nodes.push(panner);
    }
    src.connect(filter);
    filter.connect(gain);
    tail.connect(o.dest || session.gain);
    const offset = Math.random() * Math.max(0.0001, this._noise.duration - 0.1);
    src.start(t, offset);
    src.stop(t + dur + 0.03);
    session.voices++;
    src.onended = () => {
      session.voices = Math.max(0, session.voices - 1);
      try { src.disconnect(); } catch { /* ignore */ }
      for (const node of nodes) {
        try { node.disconnect(); } catch { /* ignore */ }
      }
    };
    return true;
  }

  _mPad(session, chord, t, dur) {
    const def = session.def;
    const base = def.padGain ?? 0.02;
    const cutoff = def.padCutoff ?? 1000;
    const attack = def.padAttack ?? 0.35;
    const release = def.padRelease ?? 0.5;
    for (let i = 0; i < chord.length; i++) {
      const freq = noteToFreq(chord[i]);
      const pan = i % 2 ? 0.14 : -0.14;
      this._mVoice(session, {
        t, dur, type: 'sawtooth', freq, detune: -5 - i * 2,
        filter: { type: 'lowpass', f0: cutoff * (0.8 + i * 0.06), f1: cutoff * 1.45, q: 0.5, glide: dur * 0.9 },
        gain: base, attack, hold: true, release, pan,
      });
      this._mVoice(session, {
        t: t + 0.006, dur, type: 'sawtooth', freq: freq * 1.004, detune: 7 + i * 2,
        filter: { type: 'lowpass', f0: cutoff * 0.75, f1: cutoff * 1.25, q: 0.5, glide: dur * 0.9 },
        gain: base * 0.78, attack, hold: true, release, pan: -pan,
      });
    }
  }

  _mBass(session, midi, t, dur) {
    const def = session.def;
    const gain = def.bassGain ?? 0.09;
    const cutoff = def.bassCutoff ?? 520;
    const f = noteToFreq(midi);
    const release = Math.min(0.12, dur * 0.3);
    this._mVoice(session, {
      t, dur, type: 'sawtooth', freq: f,
      filter: { type: 'lowpass', f0: cutoff, f1: Math.max(120, cutoff * 0.55), q: def.bassQ ?? 1.4, glide: dur },
      gain, attack: 0.005, hold: true, release,
    });
    this._mVoice(session, {
      t, dur, type: 'sine', freq: f, gain: gain * 0.7,
      attack: 0.008, hold: true, release: Math.min(0.1, dur * 0.3),
    });
  }

  _mArp(session, midi, t, length) {
    const def = session.def;
    const f = noteToFreq(midi);
    this._mVoice(session, {
      t, dur: length * 1.8, type: 'sawtooth', freq: f,
      filter: { type: 'lowpass', f0: def.arpCutoff ?? 2800, f1: (def.arpCutoff ?? 2800) * 0.3, q: 1.1, glide: length * 1.6 },
      gain: def.arpGain ?? 0.028, attack: 0.003, decay: length * 1.8,
      delaySend: def.arpDelay ?? 0.3, pan: (Math.random() * 2 - 1) * 0.22,
    });
  }

  _mStab(session, chord, t, gain) {
    const dur = 0.24;
    for (let i = 1; i < chord.length; i++) {
      this._mVoice(session, {
        t: t + i * 0.004, dur, type: 'sawtooth', freq: noteToFreq(chord[i] + 12),
        filter: { type: 'lowpass', f0: 3200, f1: 900, q: 1.2, glide: dur },
        gain, attack: 0.004, decay: dur, pan: i % 2 ? 0.2 : -0.2,
      });
    }
  }

  _mBell(session, midi, t) {
    const def = session.def;
    const f = noteToFreq(midi);
    const gain = def.bellGain ?? 0.03;
    this._mVoice(session, {
      t, dur: 2.4, type: 'sine', freq: f, gain, attack: 0.02, decay: 2.2,
      delaySend: 0.55, pan: 0.22,
    });
    this._mVoice(session, {
      t, dur: 1.4, type: 'triangle', freq: f * 2.005, gain: gain * 0.35,
      attack: 0.01, decay: 1.2, delaySend: 0.6, pan: -0.26,
    });
  }

  _mKick(session, t) {
    const gain = session.def.drums?.kick ?? 0.5;
    this._mVoice(session, {
      t, dur: 0.3, type: 'sine', freq: 150, freqEnd: 45, glide: 0.09,
      gain, attack: 0.001, decay: 0.27,
    });
    this._mNoiseVoice(session, { t, dur: 0.02, gain: gain * 0.22, filter: 'highpass', f0: 2600 });
  }

  _mSnare(session, t) {
    const gain = session.def.drums?.snare ?? 0.2;
    this._mNoiseVoice(session, { t, dur: 0.18, gain, filter: 'bandpass', f0: 1900, f1: 950, q: 0.9 });
    this._mVoice(session, {
      t, dur: 0.12, type: 'triangle', freq: 190, freqEnd: 130, glide: 0.07,
      gain: gain * 0.65, attack: 0.001, decay: 0.1,
    });
  }

  _mHat(session, t, open) {
    const drums = session.def.drums || {};
    const gain = open ? (drums.openhat ?? 0.06) : (drums.hat ?? 0.04);
    this._mNoiseVoice(session, {
      t, dur: open ? 0.26 : 0.045, gain,
      filter: 'highpass', f0: open ? 6500 : 8200, q: 0.7,
    });
  }

  _mClap(session, t) {
    const gain = session.def.drums?.clap ?? 0.17;
    for (let i = 0; i < 3; i++) {
      this._mNoiseVoice(session, {
        t: t + i * 0.013, dur: 0.09 - i * 0.012, gain: gain * (1 - i * 0.2),
        filter: 'bandpass', f0: 1300, q: 1.4,
      });
    }
  }

  _mDistantSiren(session, t) {
    const f0 = rand(620, 820);
    const pan = (Math.random() * 2 - 1) * 0.85;
    this._mVoice(session, {
      t, dur: 2.8, type: 'sine', freq: f0,
      freqPath: [[0.8, f0 * 1.55], [2.4, f0 * 0.92]],
      filter: { type: 'lowpass', f0: 950, q: 0.5 },
      gain: 0.012, attack: 0.5, decay: 2.7, pan, delaySend: 0.12,
    });
  }

  /** Street-only ambient bed: low city hum + soft brown noise. */
  _startCityBed(session) {
    try {
      const ctx = this._ctx;
      const src = ctx.createBufferSource();
      src.buffer = this._brown;
      src.loop = true;
      const low = ctx.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 240;
      const gain = ctx.createGain();
      gain.gain.value = 0.016;
      src.connect(low);
      low.connect(gain);
      gain.connect(session.gain);
      src.start();

      const hum = ctx.createOscillator();
      hum.type = 'sine';
      hum.frequency.value = 57.5;
      const humGain = ctx.createGain();
      humGain.gain.value = 0.007;
      hum.connect(humGain);
      humGain.connect(session.gain);
      hum.start();

      session.bedNodes = [src, low, gain, hum, humGain];
    } catch { /* ambience is optional */ }
  }
}

export default AudioSystem;
