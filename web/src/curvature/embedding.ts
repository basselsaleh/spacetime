// Embedding diagrams: a slice dl² = dr²/f(r) + R(r)² dφ² drawn as a surface of
// revolution in R³ with the same lengths. Mirrors crates/physics/src/embedding.rs
// (see there for the math); ?selftest compares the two.

/** A spatial slice from an inner edge (a horizon, a center, or a singularity) outward. */
export interface Slice {
  /** f = 1/g_rr. */
  f(r: number): number;
  df(r: number): number;
  /** Circumferential radius R(r) and its derivatives. */
  circ(r: number): number;
  dcirc(r: number): number;
  d2circ(r: number): number;
  /** Inner edge r_in: a horizon (f = 0), a center (R = 0), or both (a singularity). */
  inner: number;
  /** Radii outside the inner edge where f′ jumps; integrals split there. */
  breaks: number[];
  /** Gaussian curvature (overrides the metric formula, which is 0/0 at a center; −∞ at a singularity). */
  curvature?(r: number): number;
}

/** The black hole's horizon, r = 2 M. */
export const HORIZON = 2;

/**
 * The Schwarzschild black hole (M = 1) on a slice of constant Kerr–Schild time,
 * through the horizon down to the singularity: f = r/(r + 2), R = r, z = √(8r),
 * K = −1/(r(r + 2)²), −∞ at the singularity.
 */
export const kerrSchild: Slice = {
  f: (r) => r / (r + 2),
  df: (r) => 2 / ((r + 2) * (r + 2)),
  circ: (r) => r,
  dcirc: () => 1,
  d2circ: () => 0,
  inner: 0,
  breaks: [],
  curvature: (r) => -1 / (r * (r + 2) * (r + 2)),
};

/** Buchdahl's limit: no static star of mass M is smaller than 9/4 M. */
export const BUCHDAHL = 2.25;

/** A star of uniform density and radius rs > 2 (M = 1), inner edge at its center. */
export function star(rs: number): Slice {
  if (!(rs > 2)) throw new Error("star radius must exceed 2 M");
  const rs3 = rs * rs * rs;
  return {
    f: (r) => (r <= rs ? 1 - (2 * r * r) / rs3 : 1 - 2 / r),
    df: (r) => (r <= rs ? (-4 * r) / rs3 : 2 / (r * r)),
    circ: (r) => r,
    dcirc: () => 1,
    d2circ: () => 0,
    inner: 0,
    breaks: [rs],
    curvature: (r) => (r <= rs ? 2 / rs3 : -1 / (r * r * r)),
  };
}

export interface Profile {
  r: Float64Array;
  /** Circumferential radius: distance from the axis in R³. */
  circ: Float64Array;
  /** Height above the inner edge (0 there), increasing outward. */
  height: Float64Array;
  /** Proper radial distance from the inner edge. */
  distance: Float64Array;
  /** Gaussian curvature K (1/M²). */
  curvature: Float64Array;
}

// 8-point Gauss–Legendre on [−1, 1] (positive half).
const GL_X = [0.1834346424956498, 0.525532409916329, 0.7966664774136267, 0.9602898564975363];
const GL_W = [0.362683783378362, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763];
/** Largest sub-interval in u = √(r − r_in). */
const MAX_DU = 0.05;
/** How far below zero 1 − f R′² may round before it counts as not embeddable. */
const EXCESS_TOLERANCE = 1e-12;

/** Gaussian curvature from the metric: K = −(R′ f′/2 + R″ f)/R. */
export function gaussianCurvature(s: Slice, r: number): number {
  return -(s.dcirc(r) * s.df(r) / 2 + s.d2circ(r) * s.f(r)) / s.circ(r);
}

/** Adds ∫ dz and ∫ d(distance) over [ua, ub] in u to acc = [z, d]. Same operation order as the Rust. */
function integrate(s: Slice, ua: number, ub: number, acc: [number, number]) {
  // No sub-intervals for an empty range (a repeated radius or the inner edge, 0 × ∞ at u = 0).
  const m = Math.ceil((ub - ua) / MAX_DU);
  const h = m > 0 ? (ub - ua) / m : 0;
  for (let k = 0; k < m; k++) {
    const mid = ua + (k + 0.5) * h;
    for (let j = 0; j < 4; j++) {
      for (const u of [mid - (GL_X[j] * h) / 2, mid + (GL_X[j] * h) / 2]) {
        const rr = s.inner + u * u;
        const f = s.f(rr);
        const dr = s.dcirc(rr);
        const raw = 1 - f * dr * dr;
        if (raw < -EXCESS_TOLERANCE) throw new Error(`not embeddable in R³ at r = ${rr}`);
        const excess = Math.max(raw, 0);
        const invSqrtF = 1 / Math.sqrt(f);
        const dz = 2 * u * Math.sqrt(excess) * invSqrtF;
        const dd = 2 * u * invSqrtF;
        acc[0] += ((GL_W[j] * h) / 2) * dz;
        acc[1] += ((GL_W[j] * h) / 2) * dd;
      }
    }
  }
}

/** Samples the embedding at `radii` (increasing, each ≥ the inner edge). Throws if not embeddable. */
export function profile(s: Slice, radii: ArrayLike<number>): Profile {
  const n = radii.length;
  const rIn = s.inner;
  const breaks = s.breaks.map((b) => Math.sqrt(b - rIn));
  const out: Profile = {
    r: Float64Array.from(radii),
    circ: new Float64Array(n),
    height: new Float64Array(n),
    distance: new Float64Array(n),
    curvature: new Float64Array(n),
  };
  const acc: [number, number] = [0, 0];
  let u0 = 0;
  for (let i = 0; i < n; i++) {
    const r = radii[i];
    if (!(r >= rIn) || (i > 0 && r < radii[i - 1])) throw new Error("radii must be increasing and outside the inner edge");
    const u1 = Math.sqrt(r - rIn);
    let ua = u0;
    for (const ub of breaks) {
      if (ub > u0 && ub < u1) {
        integrate(s, ua, ub, acc);
        ua = ub;
      }
    }
    integrate(s, ua, u1, acc);
    u0 = u1;
    out.circ[i] = s.circ(r);
    out.height[i] = acc[0];
    out.distance[i] = acc[1];
    out.curvature[i] = s.curvature ? s.curvature(r) : gaussianCurvature(s, r);
  }
  return out;
}

/**
 * Coordinate radius of the profile point nearest (ρ, z) in the meridian plane,
 * interpolated along the nearest segment.
 */
export function radiusAt(p: Profile, rho: number, z: number): number {
  let best = Infinity;
  let r = p.r[0];
  for (let i = 0; i + 1 < p.r.length; i++) {
    const dx = p.circ[i + 1] - p.circ[i];
    const dz = p.height[i + 1] - p.height[i];
    const len2 = dx * dx + dz * dz;
    const t = len2 > 0 ? Math.min(Math.max(((rho - p.circ[i]) * dx + (z - p.height[i]) * dz) / len2, 0), 1) : 0;
    const ex = p.circ[i] + t * dx - rho;
    const ez = p.height[i] + t * dz - z;
    const d2 = ex * ex + ez * ez;
    if (d2 < best) {
      best = d2;
      r = p.r[i] + t * (p.r[i + 1] - p.r[i]);
    }
  }
  return r;
}
