//! Paths of light and matter through curved spacetime (curvature app): the
//! equatorial geodesics of the black hole and of the uniform-density star,
//! drawn on their embedding diagrams by their (r, φ).
//!
//! Units: G = c = 1, M = 1. A path comes in from far away in the equatorial
//! plane, moving along +x with impact parameter b (passing on the +y side) and
//! speed v far away: v = 1 for light (a null geodesic), v < 1 for matter (a
//! timelike one). Per unit of energy, the conserved quantities are
//!
//! ```text
//! E = −p_t = 1,   L = p_φ = −v b,   g^{μν} p_μ p_ν = −κ,   κ = 1 − v²
//! ```
//!
//! (for matter, the momentum per unit mass divided by γ = E). The metric is
//! static and spherically symmetric, written in coordinates (t, r, φ) whose
//! inverse has
//!
//! ```text
//! black hole (Kerr–Schild, regular at the horizon):
//!     g^tt = −(1 + 2/r),  g^tr = 2/r,  g^rr = 1 − 2/r
//! star of radius r_s (Schwarzschild coordinates; transparent, as if its matter
//! didn't interact with what passes through):
//!     g^tt = −1/A²,  g^tr = 0,  g^rr = f
//!     inside:  A = (3/2)√(1 − 2/r_s) − (1/2)√(1 − 2r²/r_s³),  f = 1 − 2r²/r_s³
//!     outside: A² = f = 1 − 2/r
//! ```
//!
//! and g^φφ = 1/r². With H = ½ g^{μν} p_μ p_ν, Hamilton's equations in the
//! affine parameter λ are
//!
//! ```text
//! dr/dλ = −g^tr + g^rr p_r
//! dp_r/dλ = −½ (∂_r g^tt − 2 ∂_r g^tr p_r + ∂_r g^rr p_r² − 2L²/r³)
//! dφ/dλ = L/r²
//! dt/dλ = −g^tt + g^tr p_r
//! ```
//!
//! all regular for r > 0: the hole's path goes through the horizon and on to
//! the singularity. r and φ are the same in both of the hole's time
//! coordinates, so the spatial path is the same as in Schwarzschild
//! coordinates, where (dr/dλ)² = 1 − (1 − 2/r)(κ + L²/r²); the tests use that
//! as an independent check. t is coordinate time: the time on a distant clock
//! (for the hole, Kerr–Schild time, which stays finite through the horizon).
//!
//! Integrated with RK4, each step moving the point a fixed fraction of its
//! distance from the center, and steps landing on a star's surface. At
//! Buchdahl's limit (r_s = 9/4) the star's central lapse A is 0 and every path
//! through it falls to the center; just short of it, paths there bend sharply. The web app mirrors this file in
//! `web/src/curvature/geodesic.ts`.

/// Where the paths are traced.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Spacetime {
    /// The Schwarzschild black hole, in Kerr–Schild coordinates.
    Hole,
    /// A uniform-density star of this radius (> 2), in Schwarzschild coordinates.
    Star { radius: f64 },
}

/// The inverse metric's (g^tt, g^tr, g^rr) and their r-derivatives.
#[derive(Clone, Copy, Debug)]
pub struct InverseMetric {
    pub tt: f64,
    pub tr: f64,
    pub rr: f64,
    pub dtt: f64,
    pub dtr: f64,
    pub drr: f64,
}

/// The inverse metric at r.
pub fn inverse_metric(s: Spacetime, r: f64) -> InverseMetric {
    let inside = matches!(s, Spacetime::Star { radius } if r <= radius);
    metric_on_side(s, r, inside)
}

/// The inverse metric at r from the star's interior formula (`inside`) or the
/// exterior one, each continued a little past the surface; the hole ignores `inside`.
fn metric_on_side(s: Spacetime, r: f64, inside: bool) -> InverseMetric {
    match s {
        Spacetime::Hole => InverseMetric {
            tt: -(1.0 + 2.0 / r),
            tr: 2.0 / r,
            rr: 1.0 - 2.0 / r,
            dtt: 2.0 / (r * r),
            dtr: -2.0 / (r * r),
            drr: 2.0 / (r * r),
        },
        Spacetime::Star { radius: rs } if inside => {
            let rs3 = rs * rs * rs;
            let f = 1.0 - 2.0 * r * r / rs3;
            let a = 1.5 * (1.0 - 2.0 / rs).sqrt() - 0.5 * f.sqrt();
            let da = r / rs3 / f.sqrt();
            InverseMetric {
                tt: -1.0 / (a * a),
                tr: 0.0,
                rr: f,
                dtt: 2.0 * da / (a * a * a),
                dtr: 0.0,
                drr: -4.0 * r / rs3,
            }
        }
        Spacetime::Star { .. } => InverseMetric {
            tt: -r / (r - 2.0),
            tr: 0.0,
            rr: 1.0 - 2.0 / r,
            dtt: 2.0 / ((r - 2.0) * (r - 2.0)),
            dtr: 0.0,
            drr: 2.0 / (r * r),
        },
    }
}

/// How a path ends.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Fate {
    /// Back out past the starting radius, moving outward.
    Escaped,
    /// At the singularity (within [`R_STOP`] of it), or at a star's center (at
    /// Buchdahl's limit, within [`STAR_STOP`] of its radius).
    Captured,
    /// Still going after [`MAX_STEPS`] (circling near an unstable orbit).
    Unfinished,
}

/// A traced path: (r, φ, t) and p_r at each step, starting far out on the −x side.
#[derive(Clone, Debug, PartialEq)]
pub struct Path {
    pub r: Vec<f64>,
    pub pr: Vec<f64>,
    pub phi: Vec<f64>,
    pub t: Vec<f64>,
    pub fate: Fate,
}

/// Fraction of the distance from the center each step moves the point.
pub const STEP: f64 = 0.01;
/// A captured path stops this close to the singularity.
pub const R_STOP: f64 = 0.005;
/// A path through a star stops this close to its center, as a fraction of its
/// radius: only at Buchdahl's limit, where it falls to the center.
pub const STAR_STOP: f64 = 1e-6;
pub const MAX_STEPS: usize = 20_000;

/// The state (r, p_r, φ, t).
type State = [f64; 4];

fn rhs(s: Spacetime, inside: bool, l: f64, y: &State) -> State {
    let [r, p, _, _] = *y;
    let g = metric_on_side(s, r, inside);
    [
        -g.tr + g.rr * p,
        -0.5 * (g.dtt - 2.0 * g.dtr * p + g.drr * p * p - 2.0 * l * l / (r * r * r)),
        l / (r * r),
        -g.tt + g.tr * p,
    ]
}

/// One RK4 step of size h from y (with k1 = rhs(y)): the new state and the last stage.
fn rk4(s: Spacetime, inside: bool, l: f64, y: &State, k1: &State, h: f64) -> (State, State) {
    let k2 = rhs(s, inside, l, &axpy(y, h / 2.0, k1));
    let k3 = rhs(s, inside, l, &axpy(y, h / 2.0, &k2));
    let k4 = rhs(s, inside, l, &axpy(y, h, &k3));
    let mut out = *y;
    for i in 0..4 {
        out[i] += h / 6.0 * (k1[i] + 2.0 * k2[i] + 2.0 * k3[i] + k4[i]);
    }
    (out, k4)
}

fn axpy(y: &State, h: f64, k: &State) -> State {
    [
        y[0] + h * k[0],
        y[1] + h * k[1],
        y[2] + h * k[2],
        y[3] + h * k[3],
    ]
}

/// κ = 1 − v² and L = −v b for speed `v` and impact parameter `b`.
pub fn constants(b: f64, v: f64) -> (f64, f64) {
    (1.0 - v * v, -v * b)
}

/// H + κ/2 at a state: zero along an exact path (E = 1).
pub fn invariant(s: Spacetime, b: f64, v: f64, r: f64, p: f64) -> f64 {
    let (kappa, l) = constants(b, v);
    let g = inverse_metric(s, r);
    0.5 * (g.tt - 2.0 * g.tr * p + g.rr * p * p + l * l / (r * r)) + 0.5 * kappa
}

/// Traces the path of impact parameter `b` (0 < b < r0) and speed `v`
/// (0 < v ≤ 1) from radius `r0` (outside the horizon and the star), on the
/// incoming line y = b at x < 0, until it is back out past r0, reaches the
/// singularity, or runs out of steps.
pub fn trace(s: Spacetime, b: f64, v: f64, r0: f64) -> Path {
    let (kappa, l) = constants(b, v);
    let g = inverse_metric(s, r0);
    // g^rr p² − 2 g^tr p + (g^tt + L²/r² + κ) = 0, the ingoing root: dr/dλ = −√disc.
    let disc = g.tr * g.tr - g.rr * (g.tt + l * l / (r0 * r0) + kappa);
    let p0 = (g.tr - disc.max(0.0).sqrt()) / g.rr;
    let mut y: State = [r0, p0, std::f64::consts::PI - (b / r0).asin(), 0.0];
    let mut path = Path {
        r: vec![y[0]],
        pr: vec![y[1]],
        phi: vec![y[2]],
        t: vec![y[3]],
        fate: Fate::Unfinished,
    };
    let (surface, stop) = match s {
        Spacetime::Star { radius } => (radius, STAR_STOP * radius),
        Spacetime::Hole => (-1.0, R_STOP),
    };
    for _ in 0..MAX_STEPS {
        // Every stage of a step uses one side's formula: the side the step
        // starts on or, starting on a star's surface, the side it heads into
        // (for the star g^tr = 0, so dr/dλ has the sign of p_r).
        let d0 = y[0] - surface;
        let on_surface = d0.abs() <= 1e-9 * surface;
        let inside = if on_surface { y[1] < 0.0 } else { d0 < 0.0 };
        let k1 = rhs(s, inside, l, &y);
        let speed = (k1[0] * k1[0] + l * l / (y[0] * y[0])).sqrt();
        let mut h = STEP * y[0] / speed;
        let mut next = rk4(s, inside, l, &y, &k1, h);
        // A step across a star's surface, where dp_r/dλ jumps, is shortened to
        // land on it (by the secant; repeated steps converge on it), so RK4
        // only integrates smooth stretches.
        let d1 = next.0[0] - surface;
        if d0 * d1 < 0.0 && !on_surface {
            // Secant on h between the start (h = 0) and the trial step, keeping
            // the bracket, until the step ends on the surface.
            let (mut h0, mut e0, mut h1, mut e1) = (0.0, d0, h, d1);
            for _ in 0..30 {
                h = h0 - e0 * (h1 - h0) / (e1 - e0);
                next = rk4(s, inside, l, &y, &k1, h);
                let e = next.0[0] - surface;
                if e.abs() <= 1e-10 * surface {
                    break;
                }
                if (e < 0.0) == (e0 < 0.0) {
                    (h0, e0) = (h, e);
                } else {
                    (h1, e1) = (h, e);
                }
            }
        }
        let (y1, k4) = next;
        y = y1;
        path.r.push(y[0]);
        path.pr.push(y[1]);
        path.phi.push(y[2]);
        path.t.push(y[3]);
        if y[0] < stop {
            path.fate = Fate::Captured;
            break;
        }
        if y[0] > r0 && k4[0] > 0.0 {
            path.fate = Fate::Escaped;
            break;
        }
    }
    path
}
