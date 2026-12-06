// Weapon definitions + ammo economy.
export const WEAPONS = {
  pistol: {
    id: 'pistol', name: 'PISTOL', type: 'SIDEARM',
    damage: 26, headshot: 2.1, rpm: 320, magSize: 12, reserveMax: 120, startReserve: 48,
    spread: 0.012, range: 160, auto: false, pellets: 1, recoil: 0.013,
    sound: 'pistol', tracerColor: 0xffe2a8, slot: 1, price: 0,
  },
  smg: {
    id: 'smg', name: 'SMG-9', type: 'AUTOMATIC',
    damage: 15, headshot: 1.7, rpm: 780, magSize: 30, reserveMax: 240, startReserve: 90,
    spread: 0.03, range: 120, auto: true, pellets: 1, recoil: 0.008,
    sound: 'smg', tracerColor: 0xffd08a, slot: 2, price: 900,
  },
  shotgun: {
    id: 'shotgun', name: 'SHOTGUN', type: 'SCATTERGUN',
    damage: 13, headshot: 1.4, rpm: 82, magSize: 6, reserveMax: 60, startReserve: 18,
    spread: 0.075, range: 60, auto: false, pellets: 7, recoil: 0.05,
    sound: 'shotgun', tracerColor: 0xffc17a, slot: 3, price: 1400,
  },
  carbine: {
    id: 'carbine', name: 'CARBINE', type: 'RIFLE',
    damage: 23, headshot: 1.85, rpm: 620, magSize: 30, reserveMax: 210, startReserve: 90,
    spread: 0.017, range: 230, auto: true, pellets: 1, recoil: 0.011,
    sound: 'smg', soundRate: 0.82, tracerColor: 0xffe9b0, slot: 4, price: 2400,
  },
  sniper: {
    id: 'sniper', name: 'MARKSMAN', type: 'SNIPER RIFLE',
    damage: 96, headshot: 2.6, rpm: 55, magSize: 5, reserveMax: 30, startReserve: 10,
    spread: 0.0018, range: 420, auto: false, pellets: 1, recoil: 0.07,
    sound: 'shotgun', soundRate: 1.35, tracerColor: 0xd9f4ff, slot: 5, price: 4200,
    scope: true, scopeZoom: 46,
  },
  grenade: {
    id: 'grenade', name: 'GRENADE LAUNCHER', type: 'EXPLOSIVE',
    damage: 120, headshot: 1, rpm: 75, magSize: 4, reserveMax: 20, startReserve: 4,
    spread: 0.006, range: 120, auto: false, pellets: 1, recoil: 0.045,
    sound: 'whoosh', soundRate: 0.7, slot: 6, price: 5000,
    projectile: 'grenade',
  },
};

export const WEAPON_ORDER = ['pistol', 'smg', 'shotgun', 'carbine', 'sniper', 'grenade'];

// Gun shop prices / supplies.
export const GUN_SHOP = {
  ammoPrice: 120, armorPrice: 250, healthPrice: 80,
  smgPrice: 900, shotgunPrice: 1400, carbinePrice: 2400, sniperPrice: 4200, grenadePrice: 5000,
  restockPrice: 300,
};
