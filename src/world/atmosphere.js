// ============================================================================
// SUNSET CITY — Atmosphere
// ============================================================================
// Self-contained sky / ocean / lighting / day-night-cycle module.
//
//   import { createAtmosphere } from './world/atmosphere.js';
//   const atmosphere = createAtmosphere( scene, renderer, { quality: 'high' } );
//
// Design notes
// ------------
// * COLORS ARE PRE-GRADED FOR THE PIPELINE. The renderer uses ACES filmic tone
//   mapping + sRGB output (see core/engine.js). All sky / ocean / fog colours in
//   this file are authored as TARGET DISPLAY sRGB and baked offline (with the
//   exact three.js ACES + exposure 1.08 maths) into the linear values stored in
//   the palette table below. That means the values in the palette are *not*
//   intuitive linear colours — the comments next to each row record the display
//   colour they were authored from. If toneMappingExposure is changed globally
//   the grade shifts together with everything else (still coherent, just a
//   different exposure).
// * Sky, stars and ocean are three "infinity" objects pushed to the far plane /
//   following the camera, so they never clip against camera.far (which the
//   quality presets vary between 1700 and 3000).
// * Draw calls: sky dome (1) + ocean (1) + star field (1) = 3.
// * No external assets, no addons, no DOM access, no fetches.
// ============================================================================

import * as THREE from 'three';
import { RNG, TAU, DEG, clamp, clamp01, lerp, smoothstep } from '../core/utils.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const DEFAULT_HOUR = 18.25;        // golden hour — the game's signature look
const DEFAULT_DAY_LENGTH = 480;    // seconds for a full 24h cycle (8 minutes)
const NOON_HOUR = 13.4;            // solar noon in game hours
const SOLAR_TILT = 30 * DEG;       // tilt of the solar arc (sunset in the west)
const OCEAN_SIZE = 6000;           // ocean plane edge length (metres)
const OCEAN_Y = -0.35;             // ocean surface level (city ground is y=0)
const SKY_RADIUS = 2800;           // sky dome radius (camera-centred)
const STAR_RADIUS = 1800;          // star shell radius (camera-centred)
const STAR_MAX = 2600;             // maximum stars ever allocated
const SUN_DISTANCE = 300;          // directional light distance from focus
const SHADOW_RADIUS = 170;         // half-extent of the sun shadow camera
const SHADOW_NEAR = 1;
const SHADOW_FAR = 900;
const SHADOW_BIAS = -0.0004;
const SHADOW_NORMAL_BIAS = 0.6;
const WAVE_TIME_SCALE = 1.0;

// Quality presets: shadow map size, star count, ocean mesh density, wave detail.
const QUALITY_PRESETS = {
  low:    { shadows: false, shadowMapSize: 1024, stars: 650,  waterSegments: 40,  waterChop: 0.55, waveHeight: 0.16 },
  medium: { shadows: true,  shadowMapSize: 1536, stars: 1200, waterSegments: 56,  waterChop: 0.80, waveHeight: 0.20 },
  high:   { shadows: true,  shadowMapSize: 2048, stars: 1800, waterSegments: 80,  waterChop: 1.00, waveHeight: 0.22 },
  ultra:  { shadows: true,  shadowMapSize: 3072, stars: 2600, waterSegments: 112, waterChop: 1.25, waveHeight: 0.24 },
};

// ---------------------------------------------------------------------------
// Utility
// ---------------------------------------------------------------------------
/** Wrap an hour value into [0, 24). */
function wrapHour(h) {
  const v = h % 24;
  return v < 0 ? v + 24 : v;
}

/** linear working-space colour from raw (already graded) linear components. */
function C(r, g, b) {
  return new THREE.Color().setRGB(r, g, b);
}

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------
// Each keyframe is a "mood". The colour triples are the linear-space values
// baked from the display colours written in the row comments (ACES @ 1.08).
//
//   zen  zenith          mid   upper/mid sky band      hor  horizon
//   warm sun-side glow   fog   scene fog / horizon haze
//   wat  deep ocean      cl    sunlit cloud            cd   shadowed cloud
//   disc sun disc tint
//   sun  directional light colour (physical, sRGB hex)
//   sunI directional intensity
//   hs / hg / hi  hemisphere sky / ground / intensity
//   fn / ff       scene-fog near / far (metres)
//   co            cloud opacity (0..1)
//   st            star visibility multiplier (0..1)
//
// In display space:
//   18.25h golden: zen #2c2f78  mid #8a4d9e  hor #ff9455  fog #e89068
//   19.10h sunset: zen #241f56  mid #8a3a6e  hor #ff6a3a  fog #e06a48
//   20.40h dusk  : zen #0b0f34  mid #2e1f56  hor #5a2f6a  fog #35204a
//   00.00h night : zen #040518  mid #0a0a2c  hor #251640  fog #140c28
//   12.50h day   : zen #1a5fc4  mid #4690dc  hor #d6ebff  fog #cfe4f7
// ---------------------------------------------------------------------------
const PALETTE = [
  // 00:00 — deep night, purple city glow on the horizon
  { h: 0.00,
    zen: C(0.0063, 0.0068, 0.0233), mid: C(0.0116, 0.0105, 0.044), hor: C(0.0353, 0.0193, 0.0676),
    warm: C(0.0404, 0.0226, 0.0727), fog: C(0.0191, 0.0118, 0.0391), wat: C(0.0071, 0.0143, 0.0284),
    cl: C(0.0501, 0.0494, 0.1105), cd: C(0.0187, 0.0148, 0.041), disc: C(0.2817, 0.9714, 8.8253),
    sun: 0x8fa6ff, sunI: 0.26, hs: 0x2a3a7a, hg: 0x140c22, hi: 0.55,
    fn: 280, ff: 1500, co: 0.38, st: 1.00 },
  // 03:30 — small hours, deepest blue
  { h: 3.50,
    zen: C(0.0054, 0.006, 0.0215), mid: C(0.0103, 0.0091, 0.0419), hor: C(0.03, 0.0177, 0.0548),
    warm: C(0.0342, 0.0193, 0.0649), fog: C(0.0166, 0.0104, 0.0349), wat: C(0.0062, 0.0128, 0.0255),
    cl: C(0.0437, 0.0429, 0.0961), cd: C(0.017, 0.014, 0.0366), disc: C(0.439, 0.6466, 2.2466),
    sun: 0x8fa6ff, sunI: 0.24, hs: 0x283870, hg: 0x120a20, hi: 0.54,
    fn: 280, ff: 1500, co: 0.36, st: 1.00 },
  // 05:24 — pre-dawn, first violet light on the horizon
  { h: 5.40,
    zen: C(0.0092, 0.0106, 0.0373), mid: C(0.019, 0.0163, 0.0712), hor: C(0.0594, 0.0278, 0.1023),
    warm: C(0.0813, 0.0314, 0.098), fog: C(0.0244, 0.0147, 0.0479), wat: C(0.0078, 0.0151, 0.0263),
    cl: C(0.0563, 0.0481, 0.1141), cd: C(0.0204, 0.0147, 0.0387), disc: C(0.439, 0.6466, 2.2466),
    sun: 0x9fb0ff, sunI: 0.22, hs: 0x2e3170, hg: 0x140c20, hi: 0.60,
    fn: 290, ff: 1550, co: 0.42, st: 0.80 },
  // 06:18 — dawn, mauve ribbon
  { h: 6.30,
    zen: C(0.0208, 0.0246, 0.1038), mid: C(0.0634, 0.0372, 0.1505), hor: C(0.3672, 0.1171, 0.153),
    warm: C(1.4516, 0.1728, 0.1181), fog: C(0.1325, 0.054, 0.1009), wat: C(0.0096, 0.0199, 0.0362),
    cl: C(0.3302, 0.1182, 0.1685), cd: C(0.0575, 0.0375, 0.0763), disc: C(1.576, 0.2601, 0.1475),
    sun: 0xd8b8c8, sunI: 0.40, hs: 0x4a4680, hg: 0x241428, hi: 0.65,
    fn: 300, ff: 1600, co: 0.50, st: 0.50 },
  // 07:00 — sunrise glow, peach and rose
  { h: 7.00,
    zen: C(0.0327, 0.0439, 0.1686), mid: C(0.1285, 0.0731, 0.2221), hor: C(1.4336, 0.1745, 0.084),
    warm: C(3.2088, 0.1355, 0.0359), fog: C(0.412, 0.1474, 0.1312), wat: C(0.011, 0.0233, 0.0403),
    cl: C(1.8338, 0.3468, 0.2068), cd: C(0.1273, 0.0892, 0.1393), disc: C(1.5786, 0.2714, 0.1038),
    sun: 0xffc49a, sunI: 1.10, hs: 0x6a6aa0, hg: 0x3a2430, hi: 0.80,
    fn: 310, ff: 1700, co: 0.60, st: 0.20 },
  // 07:48 — the sun clears the sea
  { h: 7.80,
    zen: C(0.0391, 0.0747, 0.2721), mid: C(0.1168, 0.1541, 0.3911), hor: C(1.7639, 0.3526, 0.0885),
    warm: C(5.1631, 0.2579, 0.0556), fog: C(0.7938, 0.4122, 0.2303), wat: C(0.014, 0.0367, 0.0557),
    cl: C(2.8794, 0.7514, 0.2515), cd: C(0.1945, 0.1674, 0.2128), disc: C(4.518, 1.4972, 0.3346),
    sun: 0xffd8a8, sunI: 2.00, hs: 0x90a8d8, hg: 0x4a3c34, hi: 0.95,
    fn: 330, ff: 1800, co: 0.68, st: 0.00 },
  // 09:00 — bright morning, saturated blue
  { h: 9.00,
    zen: C(0.0243, 0.1307, 0.5148), mid: C(0.0352, 0.218, 0.8696), hor: C(0.0, 0.908, 7.7582),
    warm: C(3.5467, 1.0014, 0.3359), fog: C(0.3857, 0.7629, 1.6803), wat: C(0.0179, 0.0611, 0.0966),
    cl: C(5.8406, 1.9479, 0.7081), cd: C(0.2309, 0.292, 0.4085), disc: C(6.4451, 2.3207, 0.7199),
    sun: 0xffe9d0, sunI: 2.40, hs: 0xb4d0ee, hg: 0x5a5242, hi: 1.02,
    fn: 380, ff: 2100, co: 0.70, st: 0.00 },
  // 12:30 — high noon
  { h: 12.50,
    zen: C(0.0239, 0.1045, 0.4804), mid: C(0.037, 0.207, 0.7835), hor: C(0.0, 1.2006, 8.4051),
    warm: C(6.1413, 2.3367, 0.4999), fog: C(0.3594, 0.9634, 2.7401), wat: C(0.0182, 0.0661, 0.1062),
    cl: C(14.2602, 14.2602, 14.2698), cd: C(0.2776, 0.3725, 0.5042), disc: C(8.9062, 3.7019, 1.4147),
    sun: 0xfff3e2, sunI: 2.60, hs: 0xc2dcf4, hg: 0x6a5f4a, hi: 1.10,
    fn: 420, ff: 2300, co: 0.68, st: 0.00 },
  // 15:48 — the light starts to go gold
  { h: 15.80,
    zen: C(0.0329, 0.1234, 0.4799), mid: C(0.0819, 0.2315, 0.714), hor: C(1.7362, 0.8249, 0.4172),
    warm: C(2.7738, 0.7585, 0.1593), fog: C(0.957, 0.6851, 0.4177), wat: C(0.0182, 0.0636, 0.0997),
    cl: C(4.7084, 1.4861, 0.4694), cd: C(0.2354, 0.2679, 0.3353), disc: C(4.7084, 1.4861, 0.4694),
    sun: 0xffe6c2, sunI: 2.52, hs: 0xb8d0ec, hg: 0x6a5a42, hi: 1.05,
    fn: 400, ff: 2200, co: 0.70, st: 0.00 },
  // 17:12 — golden approach: peach horizon, lilac mid
  { h: 17.20,
    zen: C(0.0415, 0.0607, 0.2318), mid: C(0.1575, 0.1029, 0.3083), hor: C(1.4923, 0.241, 0.0792),
    warm: C(1.8291, 0.3819, 0.0828), fog: C(0.7339, 0.2749, 0.1535), wat: C(0.0167, 0.0439, 0.0724),
    cl: C(5.5396, 0.2272, 0.1437), cd: C(0.1955, 0.1538, 0.2139), disc: C(5.2118, 0.2402, 0.0918),
    sun: 0xffcf9a, sunI: 2.48, hs: 0xa8a8d8, hg: 0x5a4438, hi: 1.00,
    fn: 380, ff: 2100, co: 0.72, st: 0.00 },
  // 18:15 — START: golden hour. indigo zenith, magenta band, orange horizon
  { h: 18.25,
    zen: C(0.0419, 0.0427, 0.1638), mid: C(0.2012, 0.0755, 0.2679), hor: C(1.3765, 0.1587, 0.0503),
    warm: C(3.1682, 0.1388, 0.029), fog: C(0.7929, 0.1845, 0.0972), wat: C(0.017, 0.0407, 0.0685),
    cl: C(4.5926, 0.2067, 0.1155), cd: C(0.1602, 0.0959, 0.1747), disc: C(1.4189, 0.1759, 0.0475),
    sun: 0xffb27a, sunI: 2.60, hs: 0xa09ad0, hg: 0x5a3a34, hi: 0.95,
    fn: 360, ff: 2000, co: 0.78, st: 0.00 },
  // 19:06 — sunset peak: deep violet sky, molten orange horizon
  { h: 19.10,
    zen: C(0.0339, 0.0271, 0.0998), mid: C(0.2061, 0.0531, 0.1365), hor: C(1.1239, 0.0759, 0.0274),
    warm: C(1.1762, 0.1039, 0.0338), fog: C(0.6439, 0.1055, 0.0556), wat: C(0.0154, 0.0316, 0.0512),
    cl: C(1.4336, 0.1745, 0.084), cd: C(0.105, 0.0433, 0.0864), disc: C(1.123, 0.076, 0.0217),
    sun: 0xff9a55, sunI: 2.35, hs: 0x8a7ac0, hg: 0x4a2a30, hi: 0.85,
    fn: 340, ff: 1900, co: 0.80, st: 0.05 },
  // 19:42 — dusk, rose and blackberry
  { h: 19.70,
    zen: C(0.0195, 0.0229, 0.079), mid: C(0.1049, 0.042, 0.1488), hor: C(0.4058, 0.0752, 0.1333),
    warm: C(1.1305, 0.075, 0.0645), fog: C(0.2511, 0.0654, 0.1072), wat: C(0.0111, 0.0233, 0.0426),
    cl: C(0.409, 0.1156, 0.1474), cd: C(0.0585, 0.0316, 0.0711), disc: C(1.2035, 0.1155, 0.0514),
    sun: 0xd07a8a, sunI: 0.95, hs: 0x5a5590, hg: 0x2a1828, hi: 0.68,
    fn: 300, ff: 1700, co: 0.62, st: 0.35 },
  // 20:24 — blue hour, stars emerging
  { h: 20.40,
    zen: C(0.0125, 0.0141, 0.0532), mid: C(0.0447, 0.027, 0.0995), hor: C(0.1049, 0.0421, 0.1323),
    warm: C(0.2694, 0.0792, 0.1243), fog: C(0.0527, 0.0279, 0.0804), wat: C(0.0086, 0.015, 0.0303),
    cl: C(0.0998, 0.074, 0.1637), cd: C(0.0277, 0.0194, 0.0546), disc: C(1.2035, 0.1155, 0.0514),
    sun: 0x8a8ad0, sunI: 0.40, hs: 0x3a3a78, hg: 0x1a1024, hi: 0.58,
    fn: 280, ff: 1600, co: 0.45, st: 0.75 },
  // 21:30 — night proper
  { h: 21.50,
    zen: C(0.0073, 0.0076, 0.0261), mid: C(0.0125, 0.0105, 0.0464), hor: C(0.0326, 0.0185, 0.0791),
    warm: C(0.0404, 0.0226, 0.0727), fog: C(0.02, 0.0125, 0.0435), wat: C(0.0071, 0.0143, 0.0284),
    cl: C(0.0557, 0.055, 0.1245), cd: C(0.0203, 0.0163, 0.0431), disc: C(0.2817, 0.9714, 8.8253),
    sun: 0x8fa6ff, sunI: 0.30, hs: 0x2a3a7a, hg: 0x140c22, hi: 0.56,
    fn: 280, ff: 1500, co: 0.38, st: 1.00 },
  // 24:00 — wraps to 00:00 (kept so hourly interpolation is seamless)
  { h: 24.00,
    zen: C(0.0063, 0.0068, 0.0233), mid: C(0.0116, 0.0105, 0.044), hor: C(0.0353, 0.0193, 0.0676),
    warm: C(0.0404, 0.0226, 0.0727), fog: C(0.0191, 0.0118, 0.0391), wat: C(0.0071, 0.0143, 0.0284),
    cl: C(0.0501, 0.0494, 0.1105), cd: C(0.0187, 0.0148, 0.041), disc: C(0.2817, 0.9714, 8.8253),
    sun: 0x8fa6ff, sunI: 0.26, hs: 0x2a3a7a, hg: 0x140c22, hi: 0.55,
    fn: 280, ff: 1500, co: 0.38, st: 1.00 },
];

// Convert the physical light colours (sRGB hex) to linear working-space colours
// once at module load.  Palette entries themselves are never mutated.
for (const k of PALETTE) {
  k.sunC = new THREE.Color(k.sun);
  k.hsC = new THREE.Color(k.hs);
  k.hgC = new THREE.Color(k.hg);
}

// Moon tint, baked from display #dfe6ff (the colour a full moon should read as).
const MOON_COLOR = C(0.2817, 0.9714, 8.8253);

// ---------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------
const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;

void main() {
  vec4 world = modelMatrix * vec4( position, 1.0 );
  vDir = world.xyz - cameraPosition;
  vec4 clip = projectionMatrix * viewMatrix * world;
  // Slam the dome onto the far plane so camera.far (1700..3000) never clips it.
  clip.z = clip.w * 0.99999;
  gl_Position = clip;
}
`;

const SKY_FRAGMENT = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uWarm;
uniform vec3 uFogColor;
uniform vec3 uCloudLit;
uniform vec3 uCloudDark;
uniform vec3 uDiscColor;
uniform vec3 uMoonColor;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uNight;
uniform float uSunset;
uniform float uDiscPower;
uniform float uGlowPower;
uniform float uMoonshine;
uniform float uCloudOpacity;
uniform float uCloudCover;
uniform float uTime;
uniform float uWind;

varying vec3 vDir;

float hash21( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}

float noise2( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  float a = hash21( i );
  float b = hash21( i + vec2( 1.0, 0.0 ) );
  float c = hash21( i + vec2( 0.0, 1.0 ) );
  float d = hash21( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

float fbm4( vec2 p ) {
  float f = 0.0;
  f += 0.5000 * noise2( p ); p = p * 2.03 + vec2( 17.7, 71.3 );
  f += 0.2500 * noise2( p ); p = p * 2.01 + vec2( 31.3, 9.1 );
  f += 0.1250 * noise2( p ); p = p * 2.02 + vec2( 51.7, 23.9 );
  f += 0.0625 * noise2( p );
  return f;
}

void main() {
  vec3 dir = normalize( vDir );
  float h = dir.y;
  float hh = clamp( h, 0.0, 1.0 );

  // --- vertical gradient: warm horizon -> magenta band -> indigo zenith ----
  float t = pow( hh, 0.45 );
  vec3 col = mix( uHorizon, uMid, smoothstep( 0.0, 0.55, t ) );
  col = mix( col, uZenith, smoothstep( 0.30, 0.95, t ) );

  // --- horizon haze (matches scene.fog and the ocean's far fade) ----------
  col = mix( uFogColor, col, smoothstep( -0.008, 0.035, h ) );

  // --- sun-side scattering near the horizon -------------------------------
  vec2 visH = normalize( dir.xz + vec2( 1e-5 ) );
  vec2 sunH = normalize( uSunDir.xz + vec2( 1e-5 ) );
  float az = max( dot( visH, sunH ), 0.0 );
  float low = exp( -abs( h ) * 6.0 );
  col += uWarm * uSunset * pow( az, 2.0 ) * low * 0.713;

  // --- sun glow + disc -----------------------------------------------------
  float sunDot = max( dot( dir, uSunDir ), 0.0 );
  float glow = pow( sunDot, 90.0 ) * 0.060 + pow( sunDot, 4.0 ) * 0.019;
  col += uDiscColor * glow * uGlowPower;
  float disc = smoothstep( 0.99925, 0.99980, sunDot );
  col += uDiscColor * disc * uDiscPower;

  // --- moon: crisp disc with limb darkening + tight halo (no spotlight blob)
  float moonDot = max( dot( dir, uMoonDir ), 0.0 );
  float moonDisc = smoothstep( 0.99986, 0.999935, moonDot );
  // 0 at the limb, 1 at the centre of the disc -> subtle limb darkening.
  float discT = clamp( ( moonDot - 0.99986 ) / ( 1.0 - 0.99986 ), 0.0, 1.0 );
  float limb = 0.72 + 0.28 * sqrt( discT );
  float maria = 0.74 + 0.26 * noise2( dir.xz * 260.0 + dir.y * 90.0 );
  col += uMoonColor * moonDisc * maria * limb * uMoonshine * 0.85;
  // Halo deliberately tight (~5 deg of visible glow): a wide glow reads as a
  // spotlight, not a moon.
  col += uMoonColor * uMoonshine * (
    pow( moonDot, 2000.0 ) * 0.16 +
    pow( moonDot, 240.0 ) * 0.010 +
    pow( moonDot, 20.0 ) * 0.0018
  );

  // --- faint city light pollution on the night horizon --------------------
  col += uHorizon * uNight * 0.12 * low;

  // --- drifting cloud deck (procedural, sun/moon tinted) -------------------
  if ( h > 0.006 ) {
    vec2 cuv = dir.xz / max( h + 0.12, 0.12 );
    vec2 wind = vec2( uTime * 0.0042, uTime * 0.0019 ) * uWind;
    vec2 cp = cuv * 1.15 + wind;
    float n = fbm4( cp );
    float detail = noise2( cp * 4.2 + vec2( 11.0, 3.0 ) );
    float density = n * 0.84 + detail * 0.16;
    float cover = smoothstep( uCloudCover, uCloudCover + 0.25, density );
    cover *= smoothstep( 0.006, 0.055, h );
    cover *= 1.0 - smoothstep( 0.62, 1.0, h ) * 0.45;
    float sunLit = pow( sunDot, 2.6 );
    float moonLit = pow( moonDot, 1.5 ) * uMoonshine;
    vec3 ccol = mix( uCloudDark, uCloudLit, clamp( 0.16 + sunLit * 0.9 + moonLit * 0.35, 0.0, 1.0 ) );
    ccol += uWarm * uSunset * pow( az, 2.0 ) * 0.30 * ( 1.0 - cover );
    col = mix( col, ccol, cover * uCloudOpacity );
  }

  // night zenith settles a touch darker for depth
  col *= mix( 1.0, 0.94, uNight * smoothstep( 0.15, 0.9, hh ) );

  gl_FragColor = vec4( max( col, vec3( 0.0 ) ), 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const OCEAN_VERTEX = /* glsl */ `
uniform float uTime;
uniform float uWaveHeight;

varying vec3 vWorldPos;
varying vec2 vXZ;

void main() {
  vec3 pos = position;
  float t = uTime;
  float h = 0.0;
  // Long, gentle swell — small enough to never breach the shoreline.
  h += sin( dot( pos.xz, vec2( 0.017, 0.011 ) ) + t * 0.72 ) * 0.55;
  h += sin( dot( pos.xz, vec2( -0.031, 0.024 ) ) + t * 1.05 ) * 0.30;
  h += sin( dot( pos.xz, vec2( 0.058, -0.047 ) ) + t * 1.60 ) * 0.12;
  pos.y += h * uWaveHeight;

  vec4 world = modelMatrix * vec4( pos, 1.0 );
  vWorldPos = world.xyz;
  vXZ = pos.xz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const OCEAN_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform vec3 uDeepColor;
uniform vec3 uHorizonColor;
uniform vec3 uMidColor;
uniform vec3 uZenithColor;
uniform vec3 uSeaFog;
uniform vec3 uWarm;
uniform vec3 uSunColor;
uniform vec3 uGlintColor;
uniform vec3 uMoonColor;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uSunPower;
uniform float uMoonPower;
uniform float uSunset;
uniform float uChop;
uniform float uFadeNear;
uniform float uFadeFar;

varying vec3 vWorldPos;
varying vec2 vXZ;

float hash21( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}

float noise2( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  float a = hash21( i );
  float b = hash21( i + vec2( 1.0, 0.0 ) );
  float c = hash21( i + vec2( 0.0, 1.0 ) );
  float d = hash21( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

vec3 oceanNormal( vec2 p, float t, float chop, float detail ) {
  vec2 slope = vec2( 0.0 );
  float ph;

  // Four directional swells. The detail factor comes from camera distance: at
  // long range all high-frequency octaves fade out, otherwise they alias into a
  // bright crosshatch / moire over the far ocean.
  ph = dot( p, vec2( 0.055, 0.041 ) ) + t * 0.85;
  slope += cos( ph ) * vec2( 0.055, 0.041 ) * ( 2.40 * detail );
  ph = dot( p, vec2( -0.105, 0.082 ) ) + t * 1.25;
  slope += cos( ph ) * vec2( -0.105, 0.082 ) * ( 1.20 * detail );
  ph = dot( p, vec2( 0.21, -0.17 ) ) + t * 1.90;
  slope += cos( ph ) * vec2( 0.21, -0.17 ) * ( 0.50 * detail );
  ph = dot( p, vec2( -0.42, -0.33 ) ) + t * 2.60;
  slope += cos( ph ) * vec2( -0.42, -0.33 ) * ( 0.22 * detail );

  // micro ripple detail (also supplies the sun-glitter breakup near the camera)
  vec2 micro = vec2(
    noise2( p * 1.15 + vec2( t * 0.30, -t * 0.20 ) ),
    noise2( p * 1.35 + vec2( -t * 0.24, t * 0.27 ) + vec2( 9.7, 3.1 ) )
  ) - 0.5;
  slope += micro * ( 0.24 * chop * detail * detail );

  return normalize( vec3( -slope.x, 1.0, -slope.y ) );
}

void main() {
  vec2 p = vXZ;
  float t = uTime;

  float dist = length( cameraPosition - vWorldPos );

  // 1 near the player, 0 by ~480 m: far water becomes a smooth mirror gradient
  // instead of shimmering at pixel scale (avoids moire / crosshatch aliasing).
  float detail = 1.0 - smoothstep( 55.0, 480.0, dist );

  vec3 N = oceanNormal( p, t, uChop, detail );
  vec3 V = normalize( cameraPosition - vWorldPos );
  float ndv = clamp( dot( N, V ), 0.0, 1.0 );
  // Capped Fresnel: full mirror would turn the whole sea into sky-glare once
  // ACES compresses it, so reflections top out around 0.75.
  float fres = 0.02 + 0.72 * pow( 1.0 - ndv, 5.0 );

  // Approximate sky reflection: horizon colour at grazing angles, sky at steep.
  vec3 R = reflect( -V, N );
  float ry = clamp( R.y, 0.0, 1.0 );
  vec3 skyRefl = mix( uHorizonColor, uMidColor, smoothstep( 0.0, 0.45, ry ) );
  skyRefl = mix( skyRefl, uZenithColor, smoothstep( 0.35, 1.0, ry ) );

  vec3 water = mix( uDeepColor, skyRefl, fres );

  float fade = smoothstep( uFadeNear, uFadeFar, dist );

  // sun glitter path (uSunColor/uGlintColor are bounded, max channel ~1)
  float sunUp = smoothstep( -0.03, 0.06, uSunDir.y );
  vec3 sunR = reflect( -uSunDir, N );
  float sunAlign = max( dot( sunR, V ), 0.0 );
  float broad = pow( sunAlign, 9.0 );
  float spec = pow( sunAlign, 220.0 ) * ( 0.10 + 0.90 * detail );
  water += uSunColor * broad * 0.12 * uSunPower * sunUp;
  water += uGlintColor * spec * 0.9 * uSunPower * sunUp;
  // pixel-scale sparkle only exists close to the camera
  float sparkle = smoothstep( 0.70, 0.98, noise2( p * 0.9 + vec2( t * 0.5, -t * 0.38 ) ) );
  sparkle *= 1.0 - smoothstep( 60.0, 500.0, dist );
  water += uGlintColor * sparkle * broad * 0.45 * uSunPower * sunUp * ( 1.0 - fade );

  // moon path
  vec3 moonR = reflect( -uMoonDir, N );
  float moonSpec = pow( max( dot( moonR, V ), 0.0 ), 160.0 );
  water += uMoonColor * moonSpec * 2.4 * uMoonPower;

  // fade into the horizon haze so the ocean and sky meet without a seam.
  // The blend is done in gamma (sqrt) space: ACES compresses highlights hard,
  // so a linear blend into the bright horizon would band and glare.
  water = mix( sqrt( max( water, vec3( 0.0 ) ) ), sqrt( max( uSeaFog, vec3( 0.0 ) ) ), fade );
  water = water * water;

  // warm scatter where the sun's light meets the haze band
  vec2 viewH = normalize( vWorldPos.xz - cameraPosition.xz + vec2( 1e-5 ) );
  vec2 sunH = normalize( uSunDir.xz + vec2( 1e-5 ) );
  float az = max( dot( viewH, sunH ), 0.0 );
  water += uWarm * ( uSunset * 0.9 + 0.06 * uSunPower ) * pow( az, 2.2 ) * fade;

  gl_FragColor = vec4( max( water, vec3( 0.0 ) ), 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const STAR_VERTEX = /* glsl */ `
attribute float aSize;
attribute float aPhase;
attribute vec3 aColor;

uniform float uTime;
uniform float uNight;
uniform float uPointScale;

varying vec3 vColor;
varying float vAlpha;

void main() {
  vec4 world = modelMatrix * vec4( position, 1.0 );
  vec3 wdir = normalize( world.xyz - cameraPosition );

  // atmospheric extinction near the horizon
  float ext = smoothstep( 0.01, 0.20, wdir.y );
  float tw = 0.72 + 0.28 * sin( uTime * 2.0 + aPhase );

  vec4 clip = projectionMatrix * viewMatrix * world;
  // Force to the far plane: the star shell never clips against camera.far.
  clip.z = clip.w * 0.99995;
  gl_Position = clip;

  gl_PointSize = max( 1.0, aSize * uPointScale * ( 0.82 + 0.32 * tw ) );
  vColor = aColor;
  vAlpha = uNight * ext * ( 0.45 + 0.55 * tw );
}
`;

const STAR_FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;

void main() {
  vec2 q = gl_PointCoord - 0.5;
  float d2 = dot( q, q ) * 4.0;
  float core = clamp( 1.0 - d2, 0.0, 1.0 );
  core = core * core;
  float a = core * vAlpha;
  if ( a < 0.004 ) discard;
  gl_FragColor = vec4( vColor * ( 0.65 + 0.9 * core ), a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ---------------------------------------------------------------------------
// Star field construction
// ---------------------------------------------------------------------------
function buildStarGeometry(rng) {
  const positions = new Float32Array(STAR_MAX * 3);
  const sizes = new Float32Array(STAR_MAX);
  const phases = new Float32Array(STAR_MAX);
  const colors = new Float32Array(STAR_MAX * 3);

  for (let i = 0; i < STAR_MAX; i++) {
    // Uniform spherical distribution over the upper hemisphere.
    const y = 0.015 + rng.next() * 0.985;
    const phi = rng.next() * TAU;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const i3 = i * 3;
    positions[i3] = Math.cos(phi) * r * STAR_RADIUS;
    positions[i3 + 1] = y * STAR_RADIUS;
    positions[i3 + 2] = Math.sin(phi) * r * STAR_RADIUS;

    const u = rng.next();
    // Most stars are faint points; a handful are bright enough to read.
    sizes[i] = 0.55 + 2.2 * u * u * u;
    phases[i] = rng.next() * TAU;

    // Colour temperature: cool blue-white ... warm amber-white.
    const w = rng.next();
    colors[i3] = 0.78 + 0.22 * w;
    colors[i3 + 1] = 0.84 + 0.06 * w;
    colors[i3 + 2] = 1.0 - 0.28 * w;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geo.setDrawRange(0, QUALITY_PRESETS.high.stars);
  return geo;
}

// ---------------------------------------------------------------------------
// createAtmosphere
// ---------------------------------------------------------------------------
/**
 * Create the SUNSET CITY atmosphere: sky dome, ocean, stars, sun/moon, lights,
 * fog and the day/night cycle.
 *
 * @param {THREE.Scene} scene
 * @param {THREE.WebGLRenderer} renderer
 * @param {object} [options]
 * @param {'low'|'medium'|'high'|'ultra'} [options.quality='high']
 * @param {number} [options.hour=18.25]        starting hour (0..24, wrapped)
 * @param {number} [options.dayLength=480]     seconds per full 24h cycle
 * @param {boolean} [options.shadows=true]     master shadow kill switch
 * @param {boolean} [options.paused=false]     start with the clock paused
 * @param {number} [options.seed=0x5eed]       star field seed
 * @returns {object} atmosphere API (see README section at top of file)
 */
export function createAtmosphere(scene, renderer, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};

  // ---- state ------------------------------------------------------------
  const S = {
    hours: wrapHour(Number.isFinite(opts.hour) ? opts.hour
      : Number.isFinite(opts.hours) ? opts.hours
      : DEFAULT_HOUR),
    dayLength: Number.isFinite(opts.dayLength) && opts.dayLength > 5 ? opts.dayLength : DEFAULT_DAY_LENGTH,
    paused: opts.paused === true,
    qualityName: QUALITY_PRESETS[opts.quality] ? opts.quality : 'high',
    shadowsEnabled: opts.shadows !== false,
    focusX: 0,
    focusY: 0,
    focusZ: 0,
    hasFocus: false,
    camX: 0,
    camY: 30,
    camZ: 40,
    camFar: 3000,
    waveTime: 0,
    cloudTime: 0,
    oceanSegments: QUALITY_PRESETS.high.waterSegments,
    sunDir: new THREE.Vector3(0, 1, 0),      // set on first sync
    moonDir: new THREE.Vector3(0, -1, 0),
    lightDir: new THREE.Vector3(0, 1, 0),
    starAxis: new THREE.Vector3(0, -Math.sin(SOLAR_TILT), Math.cos(SOLAR_TILT)),
    starGeometry: null,
    disposed: false,
  };

  const rng = new RNG(Number.isFinite(opts.seed) ? opts.seed : 0x5eed);

  // ---- scene graph ------------------------------------------------------
  const group = new THREE.Group();
  group.name = 'SunsetAtmosphere';

  // Sky dome — camera-centred, slams to the far plane.
  const skyGeometry = new THREE.SphereGeometry(SKY_RADIUS, 32, 20);
  const skyUniforms = {
    uZenith: { value: new THREE.Color() },
    uMid: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uWarm: { value: new THREE.Color() },
    uFogColor: { value: new THREE.Color() },
    uCloudLit: { value: new THREE.Color() },
    uCloudDark: { value: new THREE.Color() },
    uDiscColor: { value: new THREE.Color() },
    uMoonColor: { value: MOON_COLOR },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uNight: { value: 0 },
    uSunset: { value: 0 },
    uDiscPower: { value: 0 },
    uGlowPower: { value: 0 },
    uMoonshine: { value: 0 },
    uCloudOpacity: { value: 0.7 },
    uCloudCover: { value: 0.46 },
    uTime: { value: 0 },
    uWind: { value: 1.0 },
  };
  const skyMaterial = new THREE.ShaderMaterial({
    name: 'SunsetSky',
    uniforms: skyUniforms,
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
    transparent: false,
    fog: false,
    toneMapped: true,
  });
  const skyMesh = new THREE.Mesh(skyGeometry, skyMaterial);
  skyMesh.name = 'SkyDome';
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -1000;
  skyMesh.matrixAutoUpdate = true;
  group.add(skyMesh);

  // Ocean — 6km plane; stays at the origin (huge enough to cover the world).
  const oceanUniforms = {
    uTime: { value: 0 },
    uWaveHeight: { value: QUALITY_PRESETS[S.qualityName].waveHeight },
    uDeepColor: { value: new THREE.Color() },
    uHorizonColor: { value: new THREE.Color() },
    uMidColor: { value: new THREE.Color() },
    uZenithColor: { value: new THREE.Color() },
    uSeaFog: { value: new THREE.Color() },
    uWarm: { value: new THREE.Color() },
    uSunColor: { value: new THREE.Color() },
    uGlintColor: { value: new THREE.Color() },
    uMoonColor: { value: MOON_COLOR },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uSunPower: { value: 1 },
    uMoonPower: { value: 0 },
    uSunset: { value: 0 },
    uChop: { value: QUALITY_PRESETS[S.qualityName].waterChop },
    uFadeNear: { value: 900 },
    uFadeFar: { value: 2700 },
  };
  const oceanMaterial = new THREE.ShaderMaterial({
    name: 'SunsetOcean',
    uniforms: oceanUniforms,
    vertexShader: OCEAN_VERTEX,
    fragmentShader: OCEAN_FRAGMENT,
    side: THREE.FrontSide,
    depthTest: true,
    depthWrite: true,
    transparent: false,
    fog: false,
    toneMapped: true,
  });

  function buildOceanGeometry(segments) {
    const geo = new THREE.PlaneGeometry(OCEAN_SIZE, OCEAN_SIZE, segments, segments);
    geo.rotateX(-Math.PI / 2);
    return geo;
  }

  let oceanGeometry = buildOceanGeometry(QUALITY_PRESETS[S.qualityName].waterSegments);
  const oceanMesh = new THREE.Mesh(oceanGeometry, oceanMaterial);
  oceanMesh.name = 'Ocean';
  oceanMesh.position.y = OCEAN_Y;
  oceanMesh.frustumCulled = false;
  oceanMesh.receiveShadow = false;
  oceanMesh.castShadow = false;
  oceanMesh.renderOrder = -900;
  group.add(oceanMesh);

  // Stars — additive point field on a camera-centred shell.
  const starGeometry = buildStarGeometry(rng);
  S.starGeometry = starGeometry;
  const starUniforms = {
    uTime: { value: 0 },
    uNight: { value: 0 },
    uPointScale: { value: 1.5 },
  };
  const starMaterial = new THREE.ShaderMaterial({
    name: 'SunsetStars',
    uniforms: starUniforms,
    vertexShader: STAR_VERTEX,
    fragmentShader: STAR_FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: true,
    depthWrite: false,
    fog: false,
    toneMapped: true,
  });
  const stars = new THREE.Points(starGeometry, starMaterial);
  stars.name = 'StarField';
  stars.frustumCulled = false;
  stars.renderOrder = 10;
  group.add(stars);

  // Lights — sun/moon directional + sky/ground hemisphere fill.
  const sunLight = new THREE.DirectionalLight(0xffb27a, 2.6);
  sunLight.name = 'SunLight';
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(QUALITY_PRESETS[S.qualityName].shadowMapSize, QUALITY_PRESETS[S.qualityName].shadowMapSize);
  sunLight.shadow.bias = SHADOW_BIAS;
  sunLight.shadow.normalBias = SHADOW_NORMAL_BIAS;
  sunLight.shadow.radius = 2;
  sunLight.shadow.camera.near = SHADOW_NEAR;
  sunLight.shadow.camera.far = SHADOW_FAR;
  sunLight.shadow.camera.left = -SHADOW_RADIUS;
  sunLight.shadow.camera.right = SHADOW_RADIUS;
  sunLight.shadow.camera.top = SHADOW_RADIUS;
  sunLight.shadow.camera.bottom = -SHADOW_RADIUS;
  sunLight.shadow.camera.updateProjectionMatrix();
  group.add(sunLight);
  group.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(0xa09ad0, 0x5a3a34, 0.95);
  hemiLight.name = 'SkyLight';
  hemiLight.position.set(0, 1, 0);
  group.add(hemiLight);

  // Fog — the atmosphere owns scene.fog; colour is kept tied to the horizon.
  const previousFog = scene && 'fog' in scene ? scene.fog : null;
  const fog = new THREE.Fog(0x000000, 400, 2200);
  fog.color.copy(PALETTE[0].fog);
  if (scene) scene.fog = fog;

  if (scene && typeof scene.add === 'function') scene.add(group);

  // ---- palette sampling (allocation-free) -------------------------------
  const makePalette = () => ({
    zen: new THREE.Color(), mid: new THREE.Color(), hor: new THREE.Color(),
    warm: new THREE.Color(), fog: new THREE.Color(), wat: new THREE.Color(),
    cl: new THREE.Color(), cd: new THREE.Color(), disc: new THREE.Color(),
    sea: new THREE.Color(),   // haze-weighted horizon colour used by the ocean
    sheen: new THREE.Color(), // sun sheen (warm hue, max channel = 1)
    glint: new THREE.Color(), // near-white sun sparkle (max channel = 1)
    moonGlint: new THREE.Color(), // cool moon sparkle (max channel = 1)
    reflHor: new THREE.Color(),   // bounded sky reflection colours for water
    reflMid: new THREE.Color(),
    reflZen: new THREE.Color(),
    sun: new THREE.Color(), hs: new THREE.Color(), hg: new THREE.Color(),
    sunI: 0, hi: 0, fn: 0, ff: 0, co: 0, st: 0,
  });
  const pal = makePalette();
  // Scratch colours for composing derived palette entries without allocating.
  const seaScratch = new THREE.Color();
  const WHITE = new THREE.Color(1, 1, 1);

  // Point the shader/light uniforms at the sample palette so per-frame mutation
  // of `pal` automatically feeds every uniform (no per-frame allocation).
  skyUniforms.uZenith.value = pal.zen;
  skyUniforms.uMid.value = pal.mid;
  skyUniforms.uHorizon.value = pal.hor;
  skyUniforms.uWarm.value = pal.warm;
  skyUniforms.uFogColor.value = pal.fog;
  skyUniforms.uCloudLit.value = pal.cl;
  skyUniforms.uCloudDark.value = pal.cd;
  skyUniforms.uDiscColor.value = pal.disc;

  oceanUniforms.uDeepColor.value = pal.wat;
  oceanUniforms.uHorizonColor.value = pal.reflHor;
  oceanUniforms.uMidColor.value = pal.reflMid;
  oceanUniforms.uZenithColor.value = pal.reflZen;
  oceanUniforms.uSeaFog.value = pal.sea;
  oceanUniforms.uWarm.value = pal.sheen;
  oceanUniforms.uSunColor.value = pal.sheen;
  oceanUniforms.uGlintColor.value = pal.glint;
  oceanUniforms.uMoonColor.value = pal.moonGlint;

  function samplePalette(hours, out) {
    const P = PALETTE;
    const last = P.length - 1;
    let i = 0;
    while (i < last - 1 && P[i + 1].h <= hours) i++;
    const a = P[i];
    const b = P[i + 1];
    const span = b.h - a.h || 1;
    let t = (hours - a.h) / span;
    t = clamp01(t);
    t = t * t * (3 - 2 * t); // ease each mood transition

    out.zen.lerpColors(a.zen, b.zen, t);
    out.mid.lerpColors(a.mid, b.mid, t);
    out.hor.lerpColors(a.hor, b.hor, t);
    out.warm.lerpColors(a.warm, b.warm, t);
    out.fog.lerpColors(a.fog, b.fog, t);
    out.wat.lerpColors(a.wat, b.wat, t);
    out.cl.lerpColors(a.cl, b.cl, t);
    out.cd.lerpColors(a.cd, b.cd, t);
    out.disc.lerpColors(a.disc, b.disc, t);
    out.sun.lerpColors(a.sunC, b.sunC, t);
    out.hs.lerpColors(a.hsC, b.hsC, t);
    out.hg.lerpColors(a.hgC, b.hgC, t);

    out.sunI = lerp(a.sunI, b.sunI, t);
    out.hi = lerp(a.hi, b.hi, t);
    out.fn = lerp(a.fn, b.fn, t);
    out.ff = lerp(a.ff, b.ff, t);
    out.co = lerp(a.co, b.co, t);
    out.st = lerp(a.st, b.st, t);
  }

  // ---- celestial maths ---------------------------------------------------
  const COS_TILT = Math.cos(SOLAR_TILT);
  const SIN_TILT = Math.sin(SOLAR_TILT);

  /** Unit vector towards the sun for a given clock hour. */
  function sunDirection(hours, out) {
    // hour angle: -PI/2 at sunrise, 0 at solar noon, +PI/2 at sunset
    const ha = ((hours - NOON_HOUR) / 12) * Math.PI;
    out.set(
      -Math.sin(ha),
      Math.cos(ha) * COS_TILT,
      Math.cos(ha) * SIN_TILT,
    );
    return out;
  }

  // ---- derived per-frame state ------------------------------------------
  const derived = { night: 0, sunset: 0, sunUp: 0, moonUp: 0, moonshine: 0, discPower: 0, glowPower: 0, sunPower: 1 };

  function updateCelestial(dt) {
    if (!S.paused && dt > 0) {
      S.hours = wrapHour(S.hours + dt * (24 / S.dayLength));
    }

    sunDirection(S.hours, S.sunDir);
    S.moonDir.copy(S.sunDir).multiplyScalar(-1);

    const sy = S.sunDir.y;
    const my = S.moonDir.y;

    // 0 = day, 1 = night. Reaches ~0.4 just after sunset so the city can light up.
    derived.night = clamp01(1 - smoothstep(-0.20, 0.03, sy));
    // Golden/sunset strength: bell around the sun sitting low over the horizon.
    derived.sunset = clamp01(
      smoothstep(-0.16, 0.02, sy) * (1 - smoothstep(0.20, 0.55, sy)),
    );
    derived.sunUp = smoothstep(-0.035, 0.05, sy);
    derived.moonUp = smoothstep(-0.02, 0.10, my);
    derived.moonshine = clamp01(derived.moonUp * smoothstep(0.12, 0.55, derived.night));
    derived.discPower = derived.sunUp;
    derived.glowPower = derived.sunUp * (0.092 + 2.875 * derived.sunset);
    derived.sunPower = derived.sunUp * (0.55 + 0.65 * derived.sunset);

    // Directional light direction: sun while it is up, moon once it has set.
    const sunWeight = smoothstep(-0.22, -0.03, sy);
    S.lightDir.set(0, 0, 0)
      .addScaledVector(S.sunDir, sunWeight)
      .addScaledVector(S.moonDir, 1 - sunWeight);
    if (S.lightDir.lengthSq() < 1e-6) S.lightDir.set(0.25, 0.9, 0.2);
    S.lightDir.normalize();

    samplePalette(S.hours, pal);
  }

  // ---- sync: push state into the scene ----------------------------------
  const tmpCam = new THREE.Vector3();

  /**
   * Build a bounded ocean-reflection colour from a pre-compensated palette
   * colour: keep its hue, mix it toward white, then scale its radiance by the
   * sky's brightness so ACES doesn't blow every wave face into glare.
   */
  function normaliseReflection(src, out, whiten, gainMul, gainMin, gainMax) {
    const luma = 0.2126 * src.r + 0.7152 * src.g + 0.0722 * src.b;
    const gain = clamp(luma * gainMul, gainMin, gainMax);
    const peak = Math.max(src.r, src.g, src.b, 1e-4);
    out.copy(src).multiplyScalar(1 / peak).lerp(WHITE, whiten).multiplyScalar(gain);
  }

  function syncVisuals(dt) {
    updateCelestial(dt);

    // Ocean horizon colour: the sky just above the horizon is a haze-weighted
    // blend of the fog colour and the low-sky gradient, so the ocean far fade
    // targets the same value and the sea/sky seam disappears.
    seaScratch.copy(pal.hor).lerp(pal.mid, 0.11);       // gradient at horizon
    pal.sea.copy(pal.fog).lerp(seaScratch, 0.30);       // haze-dominated
    seaScratch.copy(pal.hor).multiplyScalar(derived.night * 0.12); // night city glow
    pal.sea.add(seaScratch);

    // Ocean sun/moon highlight colours. The palette colours are pre-compensated
    // for ACES, so their magnitudes swing widely across the day; the highlights
    // are normalised to a max channel of 1 to keep the specular maths stable.
    const wMax = Math.max(pal.warm.r, pal.warm.g, pal.warm.b, 1e-4);
    pal.sheen.copy(pal.warm).multiplyScalar(1 / wMax);
    pal.glint.copy(pal.sheen).lerp(WHITE, 0.60);
    const mMax = Math.max(MOON_COLOR.r, MOON_COLOR.g, MOON_COLOR.b, 1e-4);
    pal.moonGlint.copy(MOON_COLOR).multiplyScalar(1 / mMax).lerp(WHITE, 0.45);

    // Water reflections of the sky: hue from the palette but radiance bounded by
    // the sky's brightness, otherwise ACES' shoulder turns every wave into glare.
    normaliseReflection(pal.hor, pal.reflHor, 0.42, 1.05, 0.03, 1.10);
    normaliseReflection(pal.mid, pal.reflMid, 0.40, 0.95, 0.025, 0.85);
    normaliseReflection(pal.zen, pal.reflZen, 0.34, 0.78, 0.02, 0.62);

    // Follow the camera with the sky dome and star shell.
    skyMesh.position.set(S.camX, S.camY, S.camZ);
    stars.position.set(S.camX, S.camY, S.camZ);

    // Rotate the star sphere with the hour angle (same great circle as the sun).
    const hourAngle = ((S.hours - NOON_HOUR) / 12) * Math.PI;
    stars.quaternion.setFromAxisAngle(S.starAxis, hourAngle);

    // Sky uniforms: the colour uniforms alias `pal`, so they need no copying —
    // samplePalette() has already updated the very Color objects bound to them.
    skyUniforms.uSunDir.value.copy(S.sunDir);
    skyUniforms.uMoonDir.value.copy(S.moonDir);
    skyUniforms.uNight.value = derived.night;
    skyUniforms.uSunset.value = derived.sunset;
    skyUniforms.uDiscPower.value = derived.discPower;
    skyUniforms.uGlowPower.value = derived.glowPower;
    skyUniforms.uMoonshine.value = derived.moonshine;
    skyUniforms.uCloudOpacity.value = pal.co;
    // Drifting cloud cover so the deck slowly evolves.
    skyUniforms.uCloudCover.value = 0.455 + 0.045 * Math.sin(S.hours * 0.55 + 1.7) + 0.02 * Math.sin(S.hours * 1.7 + 0.4);
    skyUniforms.uTime.value = S.cloudTime;
    skyUniforms.uWind.value = 1.0;

    // Ocean uniforms (colour uniforms alias `pal`, scalars/directions update here).
    oceanUniforms.uTime.value = S.waveTime;
    oceanUniforms.uSunDir.value.copy(S.sunDir);
    oceanUniforms.uMoonDir.value.copy(S.moonDir);
    oceanUniforms.uSunPower.value = derived.sunPower;
    oceanUniforms.uMoonPower.value = derived.moonshine;
    oceanUniforms.uSunset.value = derived.sunset;
    // Fade the ocean into the horizon haze before camera.far clips the plane.
    const far = Math.max(400, Math.min(4800, S.camFar * 0.92));
    const nearFade = Math.min(far * 0.38, 1600);
    oceanUniforms.uFadeNear.value = nearFade;
    oceanUniforms.uFadeFar.value = far;

    // Stars.
    starUniforms.uTime.value = S.cloudTime;
    starUniforms.uNight.value = pal.st;
    const dpr = renderer && typeof renderer.getPixelRatio === 'function' ? renderer.getPixelRatio() : 1;
    const bufH = (renderer && renderer.domElement && renderer.domElement.height) || 720;
    starUniforms.uPointScale.value = clamp((bufH / 900) * 1.35, 0.8, 3.2) * clamp(dpr, 0.75, 2.5);
    stars.visible = pal.st > 0.002;

    // Lights.
    sunLight.color.copy(pal.sun);
    sunLight.intensity = pal.sunI;
    hemiLight.color.copy(pal.hs);
    hemiLight.groundColor.copy(pal.hg);
    hemiLight.intensity = pal.hi;

    // Sun/moon directional light follows the player focus.
    const fx = S.focusX;
    const fy = S.focusY;
    const fz = S.focusZ;
    sunLight.position.set(
      fx + S.lightDir.x * SUN_DISTANCE,
      Math.max(fy + 35, fy + S.lightDir.y * SUN_DISTANCE),
      fz + S.lightDir.z * SUN_DISTANCE,
    );
    sunLight.target.position.set(fx, fy, fz);
    sunLight.target.updateMatrixWorld();

    // Fog: colour is the horizon haze, range adapts to the active camera.far.
    fog.color.copy(pal.fog);
    const camFar = S.camFar;
    const fogFar = Math.min(pal.ff, camFar * 0.98);
    const fogNear = Math.min(pal.fn, fogFar * 0.55);
    fog.near = fogNear;
    fog.far = Math.max(fogNear + 50, fogFar);
  }

  // ---- quality / shadows ------------------------------------------------
  function effectiveShadows() {
    return S.shadowsEnabled && QUALITY_PRESETS[S.qualityName].shadows;
  }

  function applyShadowState(invalidateMaterials) {
    const on = effectiveShadows();
    sunLight.castShadow = on;
    if (renderer && renderer.shadowMap) {
      renderer.shadowMap.enabled = on;
      if (on) renderer.shadowMap.needsUpdate = true;
    }
    if (invalidateMaterials && scene && typeof scene.traverse === 'function') {
      // Toggling renderer.shadowMap.enabled requires shader recompilation for
      // every lit material in the scene, otherwise receivers keep stale shaders.
      scene.traverse((obj) => {
        const mat = obj && obj.material;
        if (!mat) return;
        if (Array.isArray(mat)) {
          for (let i = 0; i < mat.length; i++) if (mat[i]) mat[i].needsUpdate = true;
        } else {
          mat.needsUpdate = true;
        }
      });
    }
  }

  function setQuality(name) {
    if (S.disposed) return;
    const preset = QUALITY_PRESETS[name];
    if (!preset) return; // unknown name: keep the current quality
    const prevShadows = effectiveShadows();
    S.qualityName = name;

    // Shadow map size (recreate the render target on the next frame).
    sunLight.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
    if (sunLight.shadow.map) {
      sunLight.shadow.map.dispose();
      sunLight.shadow.map = null;
    }

    // Star density.
    starGeometry.setDrawRange(0, Math.min(preset.stars, STAR_MAX));
    starUniforms.uPointScale.value = clamp(starUniforms.uPointScale.value, 0.8, 3.2);

    // Ocean mesh density + wave detail.
    if (preset.waterSegments !== S.oceanSegments) {
      S.oceanSegments = preset.waterSegments;
      const old = oceanGeometry;
      oceanGeometry = buildOceanGeometry(preset.waterSegments);
      oceanMesh.geometry = oceanGeometry;
      if (old && old !== oceanGeometry) old.dispose();
    }
    oceanUniforms.uChop.value = preset.waterChop;
    oceanUniforms.uWaveHeight.value = preset.waveHeight;

    applyShadowState(prevShadows !== effectiveShadows());
    syncVisuals(0);
  }

  function setShadowsEnabled(bool) {
    if (S.disposed) return;
    const next = bool !== false;
    if (S.shadowsEnabled === next) return;
    const prev = effectiveShadows();
    S.shadowsEnabled = next;
    applyShadowState(prev !== effectiveShadows());
  }

  // ---- public API --------------------------------------------------------
  const api = {
    group,
    sunLight,
    hemiLight,
    fog,
    sunDirection: S.sunDir,
    moonDirection: S.moonDir,

    // Live clock accessors: read straight from the simulation state so the
    // facade always sees the current values, whichever method last advanced it.
    get hours() { return S.hours; },
    get nightFactor() { return derived.night; },

    setHour(h) {
      if (S.disposed || !Number.isFinite(h)) return;
      S.hours = wrapHour(h);
      syncVisuals(0);
    },

    getHour() { return S.hours; },

    setDayLength(seconds) {
      if (!Number.isFinite(seconds)) return;
      S.dayLength = Math.max(10, seconds);
    },

    update(dt, camera, focus, quality) {
      if (S.disposed) return;
      if (typeof quality === 'string' && QUALITY_PRESETS[quality] && quality !== S.qualityName) {
        setQuality(quality);
      }

      // Sanitise the timestep (tab switches can deliver huge dt values).
      const d = Number.isFinite(dt) ? clamp(dt, 0, 0.1) : 0;

      // Advance the ambient animation clocks (waves / clouds keep moving even
      // while the day/night clock is paused — they're just decoration).
      S.waveTime += d * WAVE_TIME_SCALE;
      S.cloudTime += d;

      // Camera follow.
      if (camera) {
        if (typeof camera.getWorldPosition === 'function') camera.getWorldPosition(tmpCam);
        else if (camera.position && typeof camera.position.x === 'number') tmpCam.copy(camera.position);
        else tmpCam.set(S.camX, S.camY, S.camZ);
        S.camX = tmpCam.x;
        S.camY = tmpCam.y;
        S.camZ = tmpCam.z;
        if (Number.isFinite(camera.far) && camera.far > 1) S.camFar = camera.far;
      }

      // Shadow focus: explicit focus argument > shadowTarget() > camera position.
      let usedFocus = false;
      if (focus) {
        if (typeof focus.x === 'number' && typeof focus.z === 'number') {
          S.focusX = focus.x;
          S.focusY = Number.isFinite(focus.y) ? focus.y : 0;
          S.focusZ = focus.z;
          usedFocus = true;
        } else if (focus.position && typeof focus.position.x === 'number' && typeof focus.position.z === 'number') {
          S.focusX = focus.position.x;
          S.focusY = Number.isFinite(focus.position.y) ? focus.position.y : 0;
          S.focusZ = focus.position.z;
          usedFocus = true;
        }
        if (usedFocus) S.hasFocus = true;
      }
      if (!S.hasFocus && camera) {
        // Fall back to the camera's ground position so shadows stay nearby.
        S.focusX = S.camX;
        S.focusY = 0;
        S.focusZ = S.camZ;
      }

      syncVisuals(d);
    },

    setQuality(name) {
      setQuality(name);
    },

    setShadowsEnabled(bool) {
      setShadowsEnabled(bool);
    },

    shadowTarget(x, z) {
      if (S.disposed) return;
      if (Number.isFinite(x) && Number.isFinite(z)) {
        S.focusX = x;
        S.focusZ = z;
        S.hasFocus = true;
      }
    },

    setPaused(paused) {
      S.paused = paused === true;
    },

    dispose() {
      if (S.disposed) return;
      S.disposed = true;

      if (scene && scene.fog === fog) scene.fog = previousFog;
      if (sunLight.shadow && sunLight.shadow.map) {
        sunLight.shadow.map.dispose();
        sunLight.shadow.map = null;
      }

      group.traverse((obj) => {
        if (obj.geometry && typeof obj.geometry.dispose === 'function') obj.geometry.dispose();
        const mat = obj.material;
        if (!mat) return;
        const list = Array.isArray(mat) ? mat : [mat];
        for (let i = 0; i < list.length; i++) {
          if (list[i] && typeof list[i].dispose === 'function') list[i].dispose();
        }
      });

      if (group.parent && typeof group.parent.remove === 'function') group.parent.remove(group);
      S.starGeometry = null;
    },
  };

  // ---- initial state ----------------------------------------------------
  S.oceanSegments = QUALITY_PRESETS[S.qualityName].waterSegments;
  setQuality(S.qualityName);
  // Start with the camera at its initial location so the very first frame
  // already shows a correctly positioned sky (update() refines it later).
  syncVisuals(0);

  return api;
}

// Also available as the module default (handy for `import atmosphere from ...`).
export default createAtmosphere;
