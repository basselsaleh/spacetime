//! The accretion disk: orbits, flux and redshift against known values and the
//! metric, and disk hits against the independent Kerr–Schild integrator.

use std::f64::consts::{PI, TAU};

use spacetime_physics::disk::{first_hit, flux, isco, orbit, peak_flux, redshift};
use spacetime_physics::kerr::{bl_metric, ks_crossings};

const SPINS: [f64; 5] = [-0.9, 0.0, 0.5, 0.9, 0.998];

fn close(a: f64, b: f64, tol: f64) {
    assert!((a - b).abs() < tol, "{a} vs {b}");
}

#[test]
fn isco_known_values() {
    close(isco(0.0), 6.0, 1e-12);
    close(isco(1.0), 1.0, 1e-6);
    close(isco(-1.0), 9.0, 1e-6);
    close(isco(0.998), 1.237, 1e-3);
}

#[test]
fn circular_orbits_match_the_metric() {
    for a in SPINS {
        for r in [1.01, 1.5, 4.0].map(|k| k * isco(a)) {
            let o = orbit(a, r);
            let g = bl_metric(a, r, PI / 2.0);
            let u = [o.ut, 0.0, 0.0, o.ut * o.omega];
            let low = |i: usize| g[i][0] * u[0] + g[i][3] * u[3];
            close(low(0) * u[0] + low(3) * u[3], -1.0, 1e-9);
            close(-low(0), o.energy, 1e-9);
            close(low(3), o.ang_mom, 1e-9);
        }
        // The ISCO is where the energy is least.
        let e = |r: f64| orbit(a, r).energy;
        let r = isco(a);
        assert!(e(r) < e(r * 1.01) && e(r) < e(r * 0.995));
    }
}

/// ∫ f over [lo, hi] by the midpoint rule in t, x = lo + (hi − lo) t².
fn integrate(lo: f64, hi: f64, n: usize, f: impl Fn(f64) -> f64) -> f64 {
    (0..n)
        .map(|i| {
            let t = (i as f64 + 0.5) / n as f64;
            f(lo + (hi - lo) * t * t) * 2.0 * t * (hi - lo) / n as f64
        })
        .sum()
}

#[test]
fn flux_matches_quadrature() {
    for a in SPINS {
        for r in [1.3, 2.0, 5.0].map(|k| k * isco(a)) {
            let d = |f: &dyn Fn(f64) -> f64, x: f64| (f(x + 1e-5) - f(x - 1e-5)) / 2e-5;
            let o = orbit(a, r);
            let work = integrate(isco(a), r, 4000, |x| {
                let o = orbit(a, x);
                (o.energy - o.omega * o.ang_mom) * d(&|y| orbit(a, y).ang_mom, x)
            });
            let shear = -d(&|y| orbit(a, y).omega, r);
            let want = shear * work / (o.energy - o.omega * o.ang_mom).powi(2) / (4.0 * PI * r);
            close(flux(a, r) / want, 1.0, 1e-4);
        }
    }
}

#[test]
fn the_disk_radiates_the_binding_energy() {
    for a in SPINS {
        // In ln r, both faces, to r = 10⁷.
        let r_in = isco(a);
        let total = integrate(r_in.ln(), 1e7f64.ln(), 40_000, |x| {
            let r = x.exp();
            4.0 * PI * r * r * flux(a, r) * orbit(a, r).energy
        });
        close(total, 1.0 - orbit(a, r_in).energy, 1e-5);
    }
    close(
        1.0 - orbit(0.0, 6.0).energy,
        1.0 - (8f64 / 9.0).sqrt(),
        1e-12,
    );
    assert_eq!(flux(0.0, 5.9), 0.0);
    assert!(peak_flux(0.0) >= flux(0.0, 9.55));
}

#[test]
fn redshift_face_on_and_edge_on() {
    // From the axis, far away: gravity and time dilation only.
    let g = redshift([0.0, 0.0, 1e7], 0.0, [1e-6, 0.0, -1.0], 8.0);
    close(g, (1.0 - 3.0 / 8.0f64).sqrt(), 1e-6);
    // Edge-on from −y: the gas orbits toward +φ, so it approaches on the −x side.
    let cam = [0.0, -1e6, 0.0];
    let r: f64 = 10.0;
    let side = |x: f64| redshift(cam, 0.0, [x * 1e-6, 1.0, 0.0], r);
    // A photon leaving along the gas's motion (b = r/√(1 − 2/r)): the special-relativistic
    // Doppler factor at the locally measured speed, times the gravitational shift.
    let b = r / (1.0 - 2.0 / r).sqrt();
    let v = (1.0 / (r - 2.0)).sqrt();
    let grav = (1.0 - 2.0 / r).sqrt();
    close(side(-b), grav * ((1.0 + v) / (1.0 - v)).sqrt(), 1e-4);
    close(side(b), grav * ((1.0 - v) / (1.0 + v)).sqrt(), 1e-4);
}

#[test]
fn hits_match_the_kerr_schild_integrator() {
    let mut orders = [0usize; 3];
    for a in [0.0, 0.5, 0.998] {
        let (r_in, r_out) = (isco(a), 20.0);
        for incl in [20f64, 80.0] {
            let (st, ct) = incl.to_radians().sin_cos();
            let cam = [0.0, -40.0 * st, 40.0 * ct];
            for i in 0..17 {
                for j in 0..17 {
                    let (x, z) = ((i as f64 - 8.2) / 13.0, (j as f64 - 8.2) / 13.0);
                    // forward + x right + z up
                    let dir = [x, st + z * ct, -ct + z * st];
                    let ks = ks_crossings(cam, a, dir, 1e-11);
                    let found = ks.iter().position(|c| (r_in..=r_out).contains(&c.r));
                    let near =
                        |r: f64| (r / r_in - 1.0).abs() < 1e-4 || (r / r_out - 1.0).abs() < 1e-4;
                    if ks.iter().any(|c| near(c.r)) {
                        continue;
                    }
                    let hit = first_hit(cam, a, dir, r_in, r_out);
                    assert_eq!(hit.map(|h| h.order), found, "a={a} incl={incl} {x} {z}");
                    if let Some(h) = hit {
                        let c = ks[h.order];
                        close(h.r / c.r, 1.0, 1e-5);
                        let d = (h.phi - c.phi).rem_euclid(TAU);
                        close(d.min(TAU - d), 0.0, 1e-4);
                        orders[h.order.min(2)] += 1;
                    }
                }
            }
        }
    }
    // Both the direct image and the lensed one behind the hole were sampled.
    assert!(orders[0] > 100 && orders[1] > 5, "{orders:?}");
}
