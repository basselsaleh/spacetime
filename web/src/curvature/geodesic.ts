// Paths of light and matter (equatorial geodesics) past the star or into the
// black hole, for drawing on the sheet by their (r, φ). Mirrors
// crates/physics/src/trajectory.rs (see there for the math); ?selftest
// compares the two.
//
// A path comes in from far away moving along +x, with impact parameter b
// (passing on the +y side) and speed v there: 1 for light, less for matter.

/** The black hole (Kerr–Schild coordinates), or a star of radius `radius` > 2 M (Schwarzschild coordinates). */
export type Spacetime = { kind: "hole" } | { kind: "star"; radius: number };

export type Fate = "escaped" | "captured" | "unfinished";

export interface Path {
  r: Float64Array;
  phi: Float64Array;
  /** Coordinate time: a distant clock's (for the hole, Kerr–Schild time). */
  t: Float64Array;
  fate: Fate;
}

/** Fraction of the distance from the center each step moves the point. */
const STEP = 0.01;
/** A captured path stops this close to the singularity. */
const R_STOP = 0.005;
/** A path through a star stops this close to its center (in its radii): only at Buchdahl's limit. */
const STAR_STOP = 1e-6;
const MAX_STEPS = 20_000;

type State = [number, number, number, number]; // r, p_r, φ, t
type Metric = [number, number, number, number, number, number]; // g^tt, g^tr, g^rr and their r-derivatives

/** The inverse metric from the star's interior formula (`inside`) or the exterior one; the hole ignores `inside`. */
function metric(s: Spacetime, r: number, inside: boolean): Metric {
  if (s.kind === "hole") return [-(1 + 2 / r), 2 / r, 1 - 2 / r, 2 / (r * r), -2 / (r * r), 2 / (r * r)];
  if (inside) {
    const rs = s.radius;
    const rs3 = rs * rs * rs;
    const f = 1 - (2 * r * r) / rs3;
    const a = 1.5 * Math.sqrt(1 - 2 / rs) - 0.5 * Math.sqrt(f);
    const da = r / rs3 / Math.sqrt(f);
    return [-1 / (a * a), 0, f, (2 * da) / (a * a * a), 0, (-4 * r) / rs3];
  }
  return [-r / (r - 2), 0, 1 - 2 / r, 2 / ((r - 2) * (r - 2)), 0, 2 / (r * r)];
}

function rhs(s: Spacetime, inside: boolean, l: number, y: State): State {
  const [r, p] = y;
  const [tt, tr, rr, dtt, dtr, drr] = metric(s, r, inside);
  return [-tr + rr * p, -0.5 * (dtt - 2 * dtr * p + drr * p * p - (2 * l * l) / (r * r * r)), l / (r * r), -tt + tr * p];
}

const axpy = (y: State, h: number, k: State): State => [y[0] + h * k[0], y[1] + h * k[1], y[2] + h * k[2], y[3] + h * k[3]];

/** One RK4 step: the new state and the last stage. */
function rk4(s: Spacetime, inside: boolean, l: number, y: State, k1: State, h: number): [State, State] {
  const k2 = rhs(s, inside, l, axpy(y, h / 2, k1));
  const k3 = rhs(s, inside, l, axpy(y, h / 2, k2));
  const k4 = rhs(s, inside, l, axpy(y, h, k3));
  const out: State = [y[0], y[1], y[2], y[3]];
  for (let i = 0; i < 4; i++) out[i] += (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
  return [out, k4];
}

/**
 * Traces the path of impact parameter `b` (0 < b < r0) and speed `v` (0 < v ≤ 1)
 * from radius `r0` (outside the horizon and the star), until it is back out
 * past r0, reaches the singularity, or runs out of steps.
 */
export function trace(s: Spacetime, b: number, v: number, r0: number): Path {
  const kappa = 1 - v * v;
  const l = -v * b;
  const [tt, tr, rr] = metric(s, r0, false);
  const disc = tr * tr - rr * (tt + (l * l) / (r0 * r0) + kappa);
  const p0 = (tr - Math.sqrt(Math.max(disc, 0))) / rr;
  let y: State = [r0, p0, Math.PI - Math.asin(b / r0), 0];
  const rs: number[] = [y[0]];
  const phis: number[] = [y[2]];
  const ts: number[] = [y[3]];
  let fate: Fate = "unfinished";
  const surface = s.kind === "star" ? s.radius : -1;
  const stop = s.kind === "star" ? STAR_STOP * s.radius : R_STOP;
  for (let step = 0; step < MAX_STEPS; step++) {
    // Every stage uses one side's formula: where the step starts, or from the surface, where it heads.
    const d0 = y[0] - surface;
    const onSurface = Math.abs(d0) <= 1e-9 * surface;
    const inside = onSurface ? y[1] < 0 : d0 < 0;
    const k1 = rhs(s, inside, l, y);
    const speed = Math.sqrt(k1[0] * k1[0] + (l * l) / (y[0] * y[0]));
    let h = (STEP * y[0]) / speed;
    let next = rk4(s, inside, l, y, k1, h);
    // A step across a star's surface is shortened (secant on h, bracketed) to land on it.
    const d1 = next[0][0] - surface;
    if (d0 * d1 < 0 && !onSurface) {
      let [h0, e0, h1, e1] = [0, d0, h, d1];
      for (let it = 0; it < 30; it++) {
        h = h0 - (e0 * (h1 - h0)) / (e1 - e0);
        next = rk4(s, inside, l, y, k1, h);
        const e = next[0][0] - surface;
        if (Math.abs(e) <= 1e-10 * surface) break;
        if (e < 0 === e0 < 0) [h0, e0] = [h, e];
        else [h1, e1] = [h, e];
      }
    }
    const k4 = next[1];
    y = next[0];
    rs.push(y[0]);
    phis.push(y[2]);
    ts.push(y[3]);
    if (y[0] < stop) {
      fate = "captured";
      break;
    }
    if (y[0] > r0 && k4[0] > 0) {
      fate = "escaped";
      break;
    }
  }
  return { r: Float64Array.from(rs), phi: Float64Array.from(phis), t: Float64Array.from(ts), fate };
}
