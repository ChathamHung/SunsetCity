// Persistent settings + save game (localStorage with graceful fallback).
const SAVE_KEY = 'sunsetcity.save.v1';
const SETTINGS_KEY = 'sunsetcity.settings.v1';
const SAVE_VERSION = 1;

export const DEFAULT_SETTINGS = {
  master: 80,
  music: 55,
  sfx: 85,
  sensitivity: 1.0,
  fov: 76,
  quality: 'high',
  invertY: false,
  showFps: false,
  subtitles: true,
  shake: true,
};

const memory = new Map();
function storeGet(key) {
  try { const v = localStorage.getItem(key); if (v !== null) return v; } catch { /* */ }
  return memory.has(key) ? memory.get(key) : null;
}
function storeSet(key, val) {
  memory.set(key, val);
  try { localStorage.setItem(key, val); } catch { /* */ }
}
function storeRemove(key) {
  memory.delete(key);
  try { localStorage.removeItem(key); } catch { /* */ }
}

function sanitizeSettings(raw) {
  const s = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== 'object') return s;
  for (const k of Object.keys(DEFAULT_SETTINGS)) {
    if (raw[k] !== undefined && typeof raw[k] === typeof DEFAULT_SETTINGS[k]) s[k] = raw[k];
  }
  s.master = Math.min(100, Math.max(0, Number(s.master) || 0));
  s.music = Math.min(100, Math.max(0, Number(s.music) || 0));
  s.sfx = Math.min(100, Math.max(0, Number(s.sfx) || 0));
  s.sensitivity = Math.min(3, Math.max(0.2, Number(s.sensitivity) || 1));
  s.fov = Math.min(105, Math.max(60, Number(s.fov) || 76));
  if (!['low', 'medium', 'high', 'ultra'].includes(s.quality)) s.quality = 'high';
  return s;
}

export const SaveSystem = {
  loadSettings() {
    try {
      const raw = storeGet(SETTINGS_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      return sanitizeSettings(JSON.parse(raw));
    } catch { return { ...DEFAULT_SETTINGS }; }
  },

  saveSettings(settings) {
    try { storeSet(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* */ }
  },

  hasSave() {
    try {
      const raw = storeGet(SAVE_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      return !!data && data.version === SAVE_VERSION;
    } catch { return false; }
  },

  load() {
    try {
      const raw = storeGet(SAVE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || data.version !== SAVE_VERSION) return null;
      return data;
    } catch { return null; }
  },

  save(data) {
    try {
      const payload = {
        version: SAVE_VERSION,
        savedAt: Date.now(),
        ...data,
      };
      storeSet(SAVE_KEY, JSON.stringify(payload));
      return true;
    } catch { return false; }
  },

  clear() { storeRemove(SAVE_KEY); },

  // For the title screen: short progress summary.
  summary() {
    const data = this.load();
    if (!data) return null;
    return {
      missions: data.stats?.missionsCompleted || 0,
      money: data.money || 0,
      wanted: data.stats?.timesWasted || 0,
      savedAt: data.savedAt,
    };
  },
};
