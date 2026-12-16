// The accretion disk's tables for the shader (shaders/disk.glsl): its
// temperature profile, a port of crates/physics/src/disk.rs (the self-test
// compares the two), and the colors of blackbodies.

import * as THREE from "three";

/** Outer radius (M) the temperature table reaches: the largest disk. */
export const DISK_R_MAX = 60;
const TEMPERATURE_SAMPLES = 512;
const BLACKBODY_SAMPLES = 512;
/** Temperatures (K) the blackbody table spans. */
const T_MIN = 500;
const T_MAX = 200000;
export const BLACKBODY_RANGE: [number, number] = [Math.log(T_MIN), Math.log(T_MAX)];

/** The innermost stable circular orbit, where the disk ends. */
export function isco(a: number): number {
  const z1 = 1 + Math.cbrt(1 - a * a) * (Math.cbrt(1 + a) + Math.cbrt(1 - a));
  const z2 = Math.sqrt(3 * a * a + z1 * z1);
  return 3 + z2 - Math.sign(a) * Math.sqrt(Math.max((3 - z1) * (3 + z1 + 2 * z2), 0));
}

/** Page–Thorne flux at radius r, up to a constant factor. */
function flux(a: number, r: number): number {
  const rIn = isco(a);
  if (r <= rIn) return 0;
  a = Math.max(a, 1e-7); // one root is 0 at a = 0, a removable 0/0
  const x = Math.sqrt(r);
  const x0 = Math.sqrt(rIn);
  const third = Math.acos(a) / 3;
  const roots = [2 * Math.cos(third - Math.PI / 3), 2 * Math.cos(third + Math.PI / 3), -2 * Math.cos(third)];
  let sum = x - x0 - 1.5 * a * Math.log(x / x0);
  for (let i = 0; i < 3; i++) {
    const p = roots[i];
    const q = roots[(i + 1) % 3];
    const s = roots[(i + 2) % 3];
    sum -= ((3 * (p - a) ** 2) / (p * (p - q) * (p - s))) * Math.log((x - p) / (x0 - p));
  }
  return Math.max(sum, 0) / (r * x * x * (x ** 3 - 3 * x + 2 * a));
}

/** The largest flux of the disk around a hole of spin a. */
function peakFlux(a: number): number {
  let lo = Math.log(isco(a));
  let hi = lo + Math.log(10);
  const g = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 60; i++) {
    const p = hi - g * (hi - lo);
    const q = lo + g * (hi - lo);
    if (flux(a, Math.exp(p)) > flux(a, Math.exp(q))) hi = q;
    else lo = p;
  }
  return flux(a, Math.exp((lo + hi) / 2));
}

const PEAK_FLUX = peakFlux(0);

/**
 * Temperature at radius r around a hole of spin a, relative to the peak at spin 0. The accretion
 * rate is the same at every spin, so spin leaves the outer disk as it is and adds a hotter inner part.
 */
export function temperature(a: number, r: number): number {
  return (flux(a, r) / PEAK_FLUX) ** 0.25;
}

/** The disk's peak temperature at spin a, relative to spin 0. */
export function peakTemperature(a: number): number {
  return (peakFlux(a) / PEAK_FLUX) ** 0.25;
}

function table(data: Uint16Array<ArrayBuffer>, width: number, format: THREE.PixelFormat): THREE.DataTexture {
  const t = new THREE.DataTexture(data, width, 1, format, THREE.HalfFloatType);
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** The temperature profile for spin a, at r = isco + (DISK_R_MAX − isco) w², w from 0 to 1. */
export function temperatureTable(a: number): THREE.DataTexture {
  const n = TEMPERATURE_SAMPLES;
  const rIn = isco(a);
  const data = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    const w = i / (n - 1);
    data[i] = THREE.DataUtils.toHalfFloat(temperature(a, rIn + (DISK_R_MAX - rIn) * w * w));
  }
  return table(data, n, THREE.RedFormat);
}

/** CIE 1931 color matching functions at λ (nm): the fits of Wyman, Sloan & Shirley (2013). */
function matchingFunctions(nm: number): [number, number, number] {
  const g = (mu: number, s1: number, s2: number) => Math.exp(-0.5 * ((nm - mu) / (nm < mu ? s1 : s2)) ** 2);
  return [
    1.056 * g(599.8, 37.9, 31.0) + 0.362 * g(442.0, 16.0, 26.7) - 0.065 * g(501.1, 20.4, 26.2),
    0.821 * g(568.8, 46.9, 40.5) + 0.286 * g(530.9, 16.3, 31.1),
    1.217 * g(437.0, 11.8, 36.0) + 0.681 * g(459.0, 26.0, 13.8),
  ];
}

/** Linear sRGB color (arbitrary but common scale) of a blackbody at temperature T (K). */
export function blackbodyColor(T: number): [number, number, number] {
  let [X, Y, Z] = [0, 0, 0];
  for (let nm = 380; nm <= 780; nm += 5) {
    const planck = (nm / 560) ** -5 / Math.expm1(1.438777e7 / (nm * T));
    const [x, y, z] = matchingFunctions(nm);
    X += planck * x;
    Y += planck * y;
    Z += planck * z;
  }
  // Colors outside the sRGB gamut (deep reds) are clipped to it.
  return [
    Math.max(3.2406 * X - 1.5372 * Y - 0.4986 * Z, 0),
    Math.max(-0.9689 * X + 1.8758 * Y + 0.0415 * Z, 0),
    Math.max(0.0557 * X - 0.204 * Y + 1.057 * Z, 0),
  ];
}

/** Blackbody colors at evenly spaced ln T: RGB scaled to a largest channel of 1, and ln of that scale. */
export function blackbodyTable(): THREE.DataTexture {
  const n = BLACKBODY_SAMPLES;
  const data = new Uint16Array(4 * n);
  const [lo, hi] = BLACKBODY_RANGE;
  for (let i = 0; i < n; i++) {
    const rgb = blackbodyColor(Math.exp(lo + ((hi - lo) * i) / (n - 1)));
    const scale = Math.max(...rgb);
    data.set([...rgb.map((c) => c / scale), Math.log(scale)].map(THREE.DataUtils.toHalfFloat), 4 * i);
  }
  return table(data, n, THREE.RGBAFormat);
}
