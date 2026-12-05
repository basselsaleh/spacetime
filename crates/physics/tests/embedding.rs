//! Embedding diagrams: the quadrature reproduces the Kerr–Schild black hole's
//! closed forms (z = √(8r) and its proper distance) from the singularity out,
//! the intrinsic curvature matches the curvature of the embedded surface
//! (Gauss's Theorema Egregium) and diverges at the singularity, and
//! non-embeddable slices are caught. The slice matches the Kerr–Schild metric
//! of the kerr module. The uniform-density star matches its closed forms (a spherical cap joined to Flamm's paraboloid).

use spacetime_physics::embedding::{
    EmbedError, KerrSchild, Slice, Star, gaussian_curvature, kerr_schild_distance,
    kerr_schild_height, profile, star_distance, star_height,
};
use spacetime_physics::kerr::ks_metric;

/// The Schwarzschild hole on its Kerr–Schild slice.
const S0: KerrSchild = KerrSchild;

/// Radii from the singularity outward, denser near it (uniform in √r).
fn radii(r_max: f64, n: usize) -> Vec<f64> {
    (0..=n)
        .map(|i| r_max * (i as f64 / n as f64).powi(2))
        .collect()
}

#[test]
fn quadrature_matches_closed_forms() {
    let r = radii(100.0, 400);
    let p = profile(&S0, &r).unwrap();
    let (mut worst_z, mut worst_d) = (0.0_f64, 0.0_f64);
    for i in 0..r.len() {
        let (z, d) = (kerr_schild_height(r[i]), kerr_schild_distance(r[i]));
        worst_z = worst_z.max((p.height[i] - z).abs() / (1.0 + z));
        worst_d = worst_d.max((p.distance[i] - d).abs() / (1.0 + d));
    }
    println!("height {worst_z:.1e}, distance {worst_d:.1e}");
    // The height integrand is exactly the constant 2√2 here, so what remains is
    // rounding accumulated over ~3000 quadrature terms.
    assert!(worst_z < 1e-11, "height error {worst_z:e}");
    assert!(worst_d < 1e-11, "distance error {worst_d:e}");
    assert_eq!(p.height[0], 0.0);
    assert_eq!(p.distance[0], 0.0);
}

#[test]
fn curvature_matches_metric_and_diverges() {
    for r in [0.01, 0.5, 2.0, 3.0, 6.0, 30.0, 1e3] {
        let k = S0.curvature(r);
        let exact = -1.0 / (r * (r + 2.0) * (r + 2.0));
        assert!((k - exact).abs() <= 1e-15 * exact.abs(), "r = {r}: K = {k}");
        assert!((gaussian_curvature(&S0, r) - exact).abs() <= 1e-14 * exact.abs());
    }
    // K ≈ −1/(4r) near the singularity, −∞ at it.
    for r in [1e-3, 1e-6, 1e-9] {
        assert!((S0.curvature(r) * 4.0 * r + 1.0).abs() < 2.0 * r);
    }
    assert_eq!(S0.curvature(0.0), f64::NEG_INFINITY);
    let p = profile(&S0, &[0.0, 1.0]).unwrap();
    assert_eq!(p.curvature[0], f64::NEG_INFINITY);
}

/// The curvature of the surface in R³, from its profile z(ρ) alone: for a
/// surface of revolution z(ρ), K = z′ z″ / (ρ (1 + z′²)²). Finite differences of
/// the computed profile; agreement with the intrinsic K checks the embedding,
/// inside the horizon as well as outside.
#[test]
fn extrinsic_curvature_matches_intrinsic() {
    let mut worst = 0.0_f64;
    for r in [0.2, 0.5, 1.0, 2.0, 3.0, 8.0, 20.0, 60.0] {
        worst = worst.max(extrinsic_error(&S0, r, 1e-3 * r.min(1.0)));
    }
    println!("extrinsic vs intrinsic: {worst:.1e}");
    assert!(worst < 1e-5, "relative error {worst:e}");
}

#[test]
fn horizon_is_unremarkable() {
    // The slope dz/dr = √(2/r) is continuous through the horizon, and the
    // integrand is finite there (unlike the static slice, which ends at r = 2).
    let h = 1e-6;
    let p = profile(&S0, &[0.0, 2.0 - h, 2.0, 2.0 + h]).unwrap();
    let inside = (p.height[2] - p.height[1]) / h;
    let outside = (p.height[3] - p.height[2]) / h;
    assert!((inside - 1.0).abs() < 1e-5, "inside {inside}");
    assert!((outside - 1.0).abs() < 1e-5, "outside {outside}");
    // Proper distance from the singularity to the horizon: √8 + 2 asinh(1).
    let d = 8.0_f64.sqrt() + 2.0 * 1.0_f64.asinh();
    assert!((p.distance[2] - d).abs() < 1e-12, "{}", p.distance[2]);
}

#[test]
fn flat_far_away() {
    let r = [1e3, 1e6];
    let p = profile(&S0, &r).unwrap();
    for i in 0..2 {
        let slope = (2.0 / r[i]).sqrt(); // dz/dr
        assert!(slope < 0.05);
        // Circumference over 2π × the distance from the singularity → 1 (slowly: ln r / r).
        let ratio = p.circ[i] / p.distance[i];
        let tol = 2.0 * (r[i]).ln() / r[i];
        assert!((ratio - 1.0).abs() < tol, "r = {}: ratio {ratio}", r[i]);
    }
}

/// A made-up slice with a horizon at r = 2 but f > 1 far out
/// (f = 1 + 1/r − 6/r²), so circles there grow faster than radial distance.
struct Toy;
impl Slice for Toy {
    fn f(&self, r: f64) -> f64 {
        1.0 + 1.0 / r - 6.0 / (r * r)
    }
    fn df(&self, r: f64) -> f64 {
        -1.0 / (r * r) + 12.0 / (r * r * r)
    }
    fn circ(&self, r: f64) -> f64 {
        r
    }
    fn dcirc(&self, _r: f64) -> f64 {
        1.0
    }
    fn d2circ(&self, _r: f64) -> f64 {
        0.0
    }
    fn inner(&self) -> f64 {
        2.0
    }
}

#[test]
fn non_embeddable_is_caught() {
    // f = 1 at r = 6; embeddable inside, not outside.
    assert!(profile(&Toy, &[2.0, 3.0, 5.9]).is_ok());
    match profile(&Toy, &[2.0, 10.0]) {
        Err(EmbedError::NotEmbeddable { r }) => assert!(r > 6.0 && r < 10.0, "r = {r}"),
        other => panic!("expected NotEmbeddable, got {other:?}"),
    }
}

#[test]
fn bad_radii_are_rejected() {
    assert_eq!(profile(&S0, &[-0.1, 3.0]), Err(EmbedError::BadRadii));
    assert_eq!(profile(&S0, &[3.0, 2.5]), Err(EmbedError::BadRadii));
}

/// The curvature of the embedded surface from its profile alone, relative to
/// the intrinsic K: for a meridian (ρ(r), z(r)), central differences in r of
/// K = z′(ρ′z″ − ρ″z′) / (ρ (ρ′² + z′²)²).
fn extrinsic_error<S: Slice>(s: &S, r: f64, dr: f64) -> f64 {
    let p = profile(s, &[s.inner(), r - dr, r, r + dr]).unwrap();
    let d1 = |v: &[f64]| (v[3] - v[1]) / (2.0 * dr);
    let d2 = |v: &[f64]| (v[3] - 2.0 * v[2] + v[1]) / (dr * dr);
    let (rho, z) = (&p.circ, &p.height);
    let (r1, z1, r2, z2) = (d1(rho), d1(z), d2(rho), d2(z));
    let k_ext = z1 * (r1 * z2 - r2 * z1) / (rho[2] * (r1 * r1 + z1 * z1).powi(2));
    (k_ext - p.curvature[2]).abs() / p.curvature[2].abs()
}

#[test]
fn star_matches_closed_forms() {
    let mut worst = 0.0_f64;
    for rs in [Star::BUCHDAHL, 3.0, 6.0, 20.0] {
        let star = Star::new(rs).unwrap();
        // Uniform in √r out to 100 M, plus the surface itself.
        let mut r: Vec<f64> = (0..=400)
            .map(|i| 100.0 * (i as f64 / 400.0).powi(2))
            .collect();
        r.push(rs);
        r.sort_by(f64::total_cmp);
        let p = profile(&star, &r).unwrap();
        for i in 0..r.len() {
            let (z, d) = (star_height(rs, r[i]), star_distance(rs, r[i]));
            worst = worst.max((p.height[i] - z).abs() / (1.0 + z));
            worst = worst.max((p.distance[i] - d).abs() / (1.0 + d));
        }
    }
    println!("star vs closed forms: {worst:.1e}");
    assert!(worst < 1e-11, "error {worst:e}");
}

#[test]
fn star_curvature_flips_sign_at_the_surface() {
    let rs = 6.0;
    let star = Star::new(rs).unwrap();
    // The override agrees with the metric formula on both sides.
    for r in [0.5, 3.0, 5.99, 6.0, 6.01, 10.0, 40.0] {
        let k = star.curvature(r);
        assert!((k - gaussian_curvature(&star, r)).abs() < 1e-15, "r = {r}");
    }
    assert_eq!(star.curvature(0.0), 2.0 / 216.0);
    assert_eq!(star.curvature(rs), 2.0 / 216.0);
    assert!((star.curvature(rs + 1e-9) + 1.0 / 216.0).abs() < 1e-11);
    // And the embedded surface agrees: positive (bowl) inside, negative (saddle) outside.
    let mut worst = 0.0_f64;
    for r in [1.0, 3.0, 5.0, 7.0, 12.0, 30.0] {
        worst = worst.max(extrinsic_error(&star, r, 1e-3));
    }
    println!("star extrinsic vs intrinsic: {worst:.1e}");
    assert!(worst < 1e-5, "relative error {worst:e}");
}

#[test]
fn star_surface_is_smooth() {
    // The slope dz/dr is continuous at the surface (the curvature jumps, the tangent doesn't).
    for rs in [Star::BUCHDAHL, 6.0, 20.0] {
        let star = Star::new(rs).unwrap();
        let h = 1e-6;
        let p = profile(&star, &[0.0, rs - h, rs, rs + h]).unwrap();
        let inside = (p.height[2] - p.height[1]) / h;
        let outside = (p.height[3] - p.height[2]) / h;
        let exact = (2.0 / (rs - 2.0)).sqrt();
        assert!(
            (inside - exact).abs() < 1e-4 * exact,
            "rs = {rs}: inside {inside}"
        );
        assert!(
            (outside - exact).abs() < 1e-4 * exact,
            "rs = {rs}: outside {outside}"
        );
    }
}

#[test]
fn large_star_is_nearly_flat() {
    // The steepest point is the surface, where dz/dr = √(2/(r_s − 2)).
    let rs = 1e4;
    let star = Star::new(rs).unwrap();
    let r: Vec<f64> = (0..=200).map(|i| 3.0 * rs * i as f64 / 200.0).collect();
    let p = profile(&star, &r).unwrap();
    let steepest = p
        .height
        .windows(2)
        .zip(r.windows(2))
        .map(|(z, r)| (z[1] - z[0]) / (r[1] - r[0]))
        .fold(0.0, f64::max);
    assert!(steepest < 0.015, "steepest slope {steepest}");
    assert!(Star::new(2.0).is_none());
}

/// The slice's metric against the Kerr–Schild metric g_ij = δ_ij + f l_i l_j
/// of the kerr module at spin 0, in its equatorial plane at t = 0: the circle
/// of radius r has circumference 2πr, and the radial metric is 1/f = 1 + 2/r.
#[test]
fn matches_the_kerr_module_metric() {
    for r in [0.1, 0.8, 1.5, 2.0, 5.0, 40.0] {
        for ph in [0.0, 0.7, 2.5] {
            let (c, s) = (f64::cos(ph), f64::sin(ph));
            let g = ks_metric(0.0, [r * c, r * s, 0.0]);
            let quad = |v: [f64; 2]| {
                g[1][1] * v[0] * v[0] + 2.0 * g[1][2] * v[0] * v[1] + g[2][2] * v[1] * v[1]
            };
            let radial = quad([c, s]);
            let tangential = quad([-s, c]);
            assert!((radial - 1.0 / S0.f(r)).abs() < 1e-12 * radial, "r {r}");
            assert!((tangential - 1.0).abs() < 1e-12, "r {r}");
        }
    }
}
