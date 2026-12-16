//! A thin accretion disk around a Kerr black hole, for the lensing app: the
//! CPU reference for its GPU shader.
//!
//! The Novikov–Thorne model: a flat, opaque disk in the equatorial plane, of
//! gas on circular orbits, from the innermost stable circular orbit (ISCO)
//! outwards. Units G = c = M = 1; the spin a ∈ (−1, 1) points along +z and the
//! gas orbits toward +φ, so a > 0 is a prograde disk and a < 0 a retrograde one.
//!
//! Circular orbits and the ISCO: Bardeen, Press & Teukolsky (1972). Emitted
//! flux: Page & Thorne (1974), checked in the tests against direct quadrature
//! of their conservation law and against the total energy released.

use crate::kerr::{Crossing, REFERENCE_STEPS, frame, mino_start, trace_mino_visit, zamo};

/// Radius of the innermost stable circular orbit.
pub fn isco(a: f64) -> f64 {
    let z1 = 1.0 + (1.0 - a * a).cbrt() * ((1.0 + a).cbrt() + (1.0 - a).cbrt());
    let z2 = (3.0 * a * a + z1 * z1).sqrt();
    let root = ((3.0 - z1) * (3.0 + z1 + 2.0 * z2)).max(0.0).sqrt();
    3.0 + z2 - root * a.signum()
}

/// A circular equatorial orbit, per unit mass.
#[derive(Debug, Clone, Copy)]
pub struct Orbit {
    /// Angular velocity dφ/dt.
    pub omega: f64,
    /// dt/dτ.
    pub ut: f64,
    pub energy: f64,
    pub ang_mom: f64,
}

/// The circular orbit at BL radius `r`.
pub fn orbit(a: f64, r: f64) -> Orbit {
    let w = r.powf(-1.5);
    let d = (1.0 - 3.0 / r + 2.0 * a * w).sqrt();
    Orbit {
        omega: w / (1.0 + a * w),
        ut: (1.0 + a * w) / d,
        energy: (1.0 - 2.0 / r + a * w) / d,
        ang_mom: r.sqrt() * (1.0 - 2.0 * a * w + a * a / (r * r)) / d,
    }
}

/// Energy radiated per unit proper time and area from each face of the disk,
/// for unit accretion rate (Page & Thorne 1974, eq. 15n). Zero inside the ISCO.
pub fn flux(a: f64, r: f64) -> f64 {
    let r_in = isco(a);
    if r <= r_in {
        return 0.0;
    }
    // One root is 0 at a = 0, where its term is a removable 0/0.
    let a = if a.abs() < 1e-7 { 1e-7 } else { a };
    let (x, x0) = (r.sqrt(), r_in.sqrt());
    // Roots of x³ − 3x + 2a.
    let third = a.acos() / 3.0;
    let shift = std::f64::consts::FRAC_PI_3;
    let roots = [
        2.0 * (third - shift).cos(),
        2.0 * (third + shift).cos(),
        -2.0 * third.cos(),
    ];
    let mut sum = x - x0 - 1.5 * a * (x / x0).ln();
    for i in 0..3 {
        let (p, q, s) = (roots[i], roots[(i + 1) % 3], roots[(i + 2) % 3]);
        sum -= 3.0 * (p - a).powi(2) / (p * (p - q) * (p - s)) * ((x - p) / (x0 - p)).ln();
    }
    let f = 1.5 / (x * x * (x * x * x - 3.0 * x + 2.0 * a)) * sum;
    f.max(0.0) / (4.0 * std::f64::consts::PI * r)
}

/// The largest value of [`flux`] over the disk.
pub fn peak_flux(a: f64) -> f64 {
    // Golden-section search in ln r: the flux has a single peak, a little outside the ISCO.
    let (mut lo, mut hi) = (isco(a).ln(), (10.0 * isco(a)).ln());
    let g = 0.5 * (5f64.sqrt() - 1.0);
    for _ in 0..60 {
        let (p, q) = (hi - g * (hi - lo), lo + g * (hi - lo));
        if flux(a, p.exp()) > flux(a, q.exp()) {
            hi = q;
        } else {
            lo = p;
        }
    }
    flux(a, (0.5 * (lo + hi)).exp())
}

/// Frequency ratio g = ν_observed / ν_emitted for light from the gas at `r`
/// reaching the ZAMO camera at `cam` along the pixel direction `dir`. The
/// direction alone fixes the photon's angular momentum, so no tracing is needed.
pub fn redshift(cam: [f64; 3], a: f64, dir: [f64; 3], r: f64) -> f64 {
    // Constants of the time-reversed ray (see `kerr`), traced at spin −a: the
    // arriving photon's angular momentum is −l.
    let st = mino_start(cam, -a, dir);
    let fr = frame(cam);
    let z = zamo(a, fr.r, fr.cos_theta);
    let l = -st.l;
    // Energy measured by the camera, and by the gas, for a photon of unit conserved energy.
    let observed = (1.0 - z.omega * l) / z.alpha;
    let o = orbit(a, r);
    observed / (o.ut * (1.0 - o.omega * l))
}

/// Where a pixel's ray meets the disk.
#[derive(Debug, Clone, Copy)]
pub struct Hit {
    pub r: f64,
    pub phi: f64,
    /// Frequency ratio ν_observed / ν_emitted.
    pub g: f64,
    /// How many times the ray crossed the equatorial plane before this.
    pub order: usize,
}

/// The first point of the disk r_in ≤ r ≤ r_out that the pixel ray `dir`,
/// traced back from the ZAMO camera at `cam`, meets.
pub fn first_hit(cam: [f64; 3], a: f64, dir: [f64; 3], r_in: f64, r_out: f64) -> Option<Hit> {
    let mut hit = None;
    let mut order = 0;
    trace_mino_visit::<f64>(cam, a, dir, &REFERENCE_STEPS, |Crossing { r, phi }| {
        if (r_in..=r_out).contains(&r) {
            let g = redshift(cam, a, dir, r);
            hit = Some(Hit { r, phi, g, order });
            return true;
        }
        order += 1;
        false
    });
    hit
}
