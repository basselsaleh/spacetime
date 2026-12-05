//! Paths of light and matter: the RK4 paths (Kerr–Schild coordinates for the
//! hole) agree with an independent quadrature of dφ/dr in Schwarzschild
//! coordinates (outside, through and into the star, and into the hole), keep
//! their invariant, and reproduce known results: the weak-field deflection of
//! light and matter, and the capture thresholds.

use std::f64::consts::PI;

use spacetime_physics::trajectory::{Fate, MAX_STEPS, Path, R_STOP, Spacetime, invariant, trace};

const HOLE: Spacetime = Spacetime::Hole;

/// (dr/dλ)² in Schwarzschild coordinates (E = 1), written out independently of
/// the module: f (1/A² − κ − L²/r²), with f = A² = 1 − 2/r outside any star.
fn v2(s: Spacetime, b: f64, v: f64, r: f64) -> f64 {
    let kappa = 1.0 - v * v;
    let l2 = v * v * b * b;
    match s {
        Spacetime::Star { radius: rs } if r <= rs => {
            let f = 1.0 - 2.0 * r * r / rs.powi(3);
            let a = 1.5 * (1.0 - 2.0 / rs).sqrt() - 0.5 * f.sqrt();
            f * (1.0 / (a * a) - kappa - l2 / (r * r))
        }
        _ => 1.0 - (1.0 - 2.0 / r) * (kappa + l2 / (r * r)),
    }
}

/// The outermost turning point inside r0 (where v2 first goes negative, coming in), if any.
fn turning_point(s: Spacetime, b: f64, v: f64, r0: f64) -> Option<f64> {
    let n = 200_000;
    let mut prev = r0;
    for i in 1..=n {
        let r = r0 * (1.0 - i as f64 / n as f64);
        if r <= 0.0 {
            return None;
        }
        if v2(s, b, v, r) < 0.0 {
            let (mut lo, mut hi) = (r, prev);
            for _ in 0..200 {
                let mid = 0.5 * (lo + hi);
                if v2(s, b, v, mid) < 0.0 {
                    lo = mid
                } else {
                    hi = mid
                }
            }
            return Some(hi);
        }
        prev = r;
    }
    None
}

/// ∫ g over [a, b], composite 8-point Gauss–Legendre with n panels.
fn gl(g: impl Fn(f64) -> f64, a: f64, b: f64, n: usize) -> f64 {
    const X: [f64; 4] = [
        0.183_434_642_495_649_8,
        0.525_532_409_916_329,
        0.796_666_477_413_626_7,
        0.960_289_856_497_536_3,
    ];
    const W: [f64; 4] = [
        0.362_683_783_378_362,
        0.313_706_645_877_887_3,
        0.222_381_034_453_374_5,
        0.101_228_536_290_376_3,
    ];
    let h = (b - a) / n as f64;
    let mut sum = 0.0;
    for k in 0..n {
        let mid = a + (k as f64 + 0.5) * h;
        for (x, w) in X.iter().zip(W) {
            sum += w * h / 2.0 * (g(mid - x * h / 2.0) + g(mid + x * h / 2.0));
        }
    }
    sum
}

/// |Δφ| from the turning point rm out to r, in w = √(r − rm) (smooth at rm),
/// split at a star's surface.
fn sweep_from_turn(s: Spacetime, b: f64, v: f64, rm: f64, r: f64) -> f64 {
    let g = |w: f64| {
        let rr = rm + w * w;
        2.0 * w * v * b / (rr * rr) / v2(s, b, v, rr).max(0.0).sqrt()
    };
    let mut cuts = vec![0.0];
    if let Spacetime::Star { radius } = s
        && radius > rm
        && radius < r
    {
        cuts.push((radius - rm).sqrt());
    }
    cuts.push((r - rm).sqrt());
    cuts.windows(2).map(|c| gl(g, c[0], c[1], 4000)).sum()
}

/// |Δφ| between r1 < r2 with no turning point between, in w = √r.
fn sweep_between(s: Spacetime, b: f64, v: f64, r1: f64, r2: f64) -> f64 {
    let g = |w: f64| {
        let rr = w * w;
        2.0 * w * v * b / (rr * rr) / v2(s, b, v, rr).sqrt()
    };
    let mut cuts = vec![r1.sqrt()];
    if let Spacetime::Star { radius } = s
        && radius > r1
        && radius < r2
    {
        cuts.push(radius.sqrt());
    }
    cuts.push(r2.sqrt());
    cuts.windows(2).map(|c| gl(g, c[0], c[1], 4000)).sum()
}

/// |Δφ| along the traced path, and the same by quadrature.
fn sweeps(s: Spacetime, b: f64, v: f64, r0: f64) -> (Path, f64, f64) {
    let p = trace(s, b, v, r0);
    let last = *p.r.last().unwrap();
    let ode = (p.phi.last().unwrap() - p.phi[0]).abs();
    let quad = match p.fate {
        Fate::Escaped => {
            let rm = turning_point(s, b, v, r0).expect("escaped without turning");
            sweep_from_turn(s, b, v, rm, r0) + sweep_from_turn(s, b, v, rm, last)
        }
        Fate::Captured => {
            assert!(
                turning_point(s, b, v, r0).is_none(),
                "captured past a turning point"
            );
            sweep_between(s, b, v, last, r0)
        }
        Fate::Unfinished => panic!("unfinished: b {b} v {v}"),
    };
    (p, ode, quad)
}

#[test]
fn paths_match_quadrature() {
    let mut worst = 0.0_f64;
    let cases = [
        // Light and matter around the hole: passing, and captured (through the horizon).
        (HOLE, 7.0, 1.0),
        (HOLE, 12.0, 1.0),
        (HOLE, 4.0, 1.0),
        (HOLE, 12.0, 0.5),
        (HOLE, 8.0, 0.5),
        (HOLE, 30.0, 0.2),
        // A neutron-star-like star (r_s = 6): passing outside, and through it.
        (Spacetime::Star { radius: 6.0 }, 9.0, 1.0),
        (Spacetime::Star { radius: 6.0 }, 4.0, 1.0),
        (Spacetime::Star { radius: 6.0 }, 1.0, 1.0),
        (Spacetime::Star { radius: 6.0 }, 4.0, 0.5),
        // At Buchdahl's limit, and a light star.
        (Spacetime::Star { radius: 2.3 }, 2.0, 1.0),
        (Spacetime::Star { radius: 100.0 }, 50.0, 0.3),
    ];
    for (s, b, v) in cases {
        let (p, ode, quad) = sweeps(s, b, v, 120.0);
        let err = (ode - quad).abs();
        println!(
            "{s:?} b {b} v {v}: {:?}, Δφ {ode:.6} vs {quad:.6} ({err:.1e})",
            p.fate
        );
        worst = worst.max(err);
    }
    assert!(worst < 1e-6, "worst sweep error {worst:e}");
}

#[test]
fn fates() {
    assert_eq!(trace(HOLE, 4.0, 1.0, 120.0).fate, Fate::Captured);
    assert_eq!(trace(HOLE, 7.0, 1.0, 120.0).fate, Fate::Escaped);
    // Nothing is captured by a star: rays through it come out the other side.
    for b in [0.05, 1.0, 3.0, 6.0] {
        let p = trace(Spacetime::Star { radius: 2.3 }, b, 1.0, 120.0);
        assert_eq!(p.fate, Fate::Escaped, "b {b}");
    }
    let p = trace(HOLE, 4.0, 1.0, 120.0);
    assert!(*p.r.last().unwrap() < R_STOP && *p.r.last().unwrap() > 0.0);
}

/// Light is captured inside b = 3√3; matter of speed v (far away) inside the b
/// where the peak of (1 − 2/r)(κ + L²/r²) reaches 1.
#[test]
fn capture_thresholds() {
    let peak = |b: f64, v: f64| {
        let (kappa, l2) = (1.0 - v * v, v * v * b * b);
        (1..200_000)
            .map(|i| 2.0 + 0.0001 * i as f64)
            .map(|r| (1.0 - 2.0 / r) * (kappa + l2 / (r * r)))
            .fold(0.0, f64::max)
    };
    for v in [1.0, 0.8, 0.5, 0.2] {
        let (mut lo, mut hi) = (1.0, 100.0);
        for _ in 0..60 {
            let mid = 0.5 * (lo + hi);
            if peak(mid, v) < 1.0 {
                lo = mid
            } else {
                hi = mid
            }
        }
        let bc = 0.5 * (lo + hi);
        if v == 1.0 {
            assert!((bc - 27.0_f64.sqrt()).abs() < 1e-6, "{bc}");
        }
        // v → 0: b_c → 4/v (L_c = 4); at v = 0.2 it's within 10%.
        if v == 0.2 {
            assert!((bc * v / 4.0 - 1.0).abs() < 0.1, "{bc}");
        }
        assert_eq!(
            trace(HOLE, bc * 0.98, v, 200.0).fate,
            Fate::Captured,
            "v {v}"
        );
        assert_eq!(
            trace(HOLE, bc * 1.02, v, 200.0).fate,
            Fate::Escaped,
            "v {v}"
        );
        // Right at it, the path circles the unstable orbit for a long time.
        let near = trace(HOLE, bc * (1.0 + 1e-9), v, 200.0);
        assert!(near.r.len() > 1000, "v {v}: {} steps", near.r.len());
        assert!(near.r.len() <= MAX_STEPS + 1);
    }
}

/// Deflection far from the mass: 2(1 + v²)/(v² b) + 3π(4 + v²)/(4 v² b²) + O(1/b³)
/// (4/b + 15π/(4b²) for light), against the turn a straight line makes between
/// the same two radii.
#[test]
fn weak_field_deflection() {
    for v in [1.0, 0.7, 0.4] {
        let b = 400.0;
        let r0 = 2e5;
        let p = trace(HOLE, b, v, r0);
        assert_eq!(p.fate, Fate::Escaped);
        let swept = (p.phi.last().unwrap() - p.phi[0]).abs();
        let straight = PI - (b / r0).asin() - (b / p.r.last().unwrap()).asin();
        let alpha = swept - straight;
        let v2 = v * v;
        let want = 2.0 * (1.0 + v2) / (v2 * b) + 3.0 * PI * (4.0 + v2) / (4.0 * v2 * b * b);
        println!("v {v}: deflection {alpha:.6e}, expected {want:.6e}");
        assert!(
            (alpha - want).abs() < 2e-3 * want,
            "v {v}: {alpha} vs {want}"
        );
    }
}

#[test]
fn invariant_is_kept() {
    let mut worst = 0.0_f64;
    for (s, b, v) in [
        (HOLE, 7.0, 1.0),
        (HOLE, 4.0, 1.0),
        (HOLE, 6.0, 0.5),
        (Spacetime::Star { radius: 6.0 }, 3.0, 0.5),
        (Spacetime::Star { radius: 2.3 }, 1.0, 1.0),
    ] {
        let p = trace(s, b, v, 120.0);
        for i in 0..p.r.len() {
            // Relative to the size of the terms (p_r grows near the singularity).
            let scale = 1.0 + p.pr[i] * p.pr[i] + (v * b / p.r[i]).powi(2);
            worst = worst.max(invariant(s, b, v, p.r[i], p.pr[i]).abs() / scale);
        }
        println!(
            "{s:?} b {b} v {v}: {:?}, {} steps, drift so far {worst:.1e}",
            p.fate,
            p.r.len()
        );
    }
    println!("invariant drift {worst:.1e}");
    // ~1e-9 except near Buchdahl's limit, where the star's center has A ≈ 0.04.
    assert!(worst < 1e-6, "worst {worst:e}");
}

#[test]
fn time_runs_forward() {
    for (s, b, v) in [
        (HOLE, 4.0, 1.0),
        (HOLE, 7.0, 0.5),
        (Spacetime::Star { radius: 6.0 }, 1.0, 1.0),
    ] {
        let p = trace(s, b, v, 120.0);
        assert!(p.t.windows(2).all(|w| w[1] > w[0]), "{s:?} b {b} v {v}");
    }
    // Far away, light covers its path at speed 1: the first steps' dt ≈ distance.
    let p = trace(HOLE, 7.0, 1.0, 1e4);
    let (x0, y0) = (p.r[0] * p.phi[0].cos(), p.r[0] * p.phi[0].sin());
    let (x1, y1) = (p.r[1] * p.phi[1].cos(), p.r[1] * p.phi[1].sin());
    let ds = (x1 - x0).hypot(y1 - y0);
    assert!((p.t[1] / ds - 1.0).abs() < 1e-3, "{}", p.t[1] / ds);
}

#[test]
fn star_exterior_matches_hole() {
    // Outside the star the spacetime is the hole's: the same spatial path,
    // though traced in different time coordinates.
    let (p1, a, _) = sweeps(Spacetime::Star { radius: 6.0 }, 12.0, 0.6, 120.0);
    let (p2, b, _) = sweeps(HOLE, 12.0, 0.6, 120.0);
    assert_eq!(p1.r.len(), p2.r.len());
    assert!((a - b).abs() < 1e-9, "{a} vs {b}");
}
