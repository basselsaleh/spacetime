// Curvature app: embedding diagrams of curved spatial slices (plan: curvature.md
// on the dev branch). The equatorial slice of a black hole's space (at constant
// Kerr–Schild time, through the horizon, down to the singularity) or of a
// uniform-density star, each as a surface in R³ with the same lengths, drawn
// as a well.
//
// Each view frames a fixed region. The black hole is shown in units of its mass
// M (a frame of 30 M); the star in units of its
// radius R (a frame of 5 R), with its mass M/R on a slider, so its mass can vary
// under a ball of fixed size. The physics is always computed in M: the star's
// radius is 1/(M/R) M.
//
// Paths of light and matter (geodesics of the spacetime) are drawn on the
// sheet, aimed the same way from far away (impact parameter b), matter at
// speed v there.
//
// URL options: ?s=star|schwarzschild, ?m=<star mass M/R>,
// ?nostar, ?grid=cartesian|polar|proper, ?probe=<r, in M or R>,
// ?b=<aim, in M or R>, ?v=<matter's speed>, ?nopaths, ?selftest.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { BUCHDAHL, HORIZON, type Slice, kerrSchild, profile, radiusAt, star } from "./embedding";
import { trace } from "./geodesic";
import { Paths } from "./paths";
import { runCurvatureSelfTest } from "./selftest";
import { type GridStyle, Sheet, type SheetSpec, curvatureScale } from "./sheet";
import { StarGlow } from "./star";

type Spacetime = "star" | "schwarzschild";
type Unit = "M" | "R";
const SPACETIMES: Spacetime[] = ["star", "schwarzschild"]; // the first is the default
const GRIDS: GridStyle[] = ["cartesian", "polar", "proper"];
/** The framed radius, in the displayed unit. */
const FRAME: Record<Unit, number> = { M: 30, R: 5 };
// The star's mass in units of its radius, M/R: up to Buchdahl's limit 4/9.
const MASS_MIN = 0.01;
const MASS_MAX = 1 / BUCHDAHL;
const MASS_DEFAULT = 1 / 6; // about a neutron star's
const VIEW_DIR = new THREE.Vector3(0, -1, 0.62).normalize();
// Aim (impact parameter) in the displayed unit: range and default per view.
const AIM: Record<Unit, { min: number; max: number; fallback: number }> = {
  R: { min: 0.05, max: 4, fallback: 1.5 },
  M: { min: 1, max: 20, fallback: 10 },
};
// Matter's speed far away, in units of c.
const SPEED_MIN = 0.1;
const SPEED_MAX = 0.95;
const SPEED_DEFAULT = 0.5;
/** Paths start (and, escaping, end) this far out, as a fraction of the sheet's far edge. */
const PATH_START = 0.98;
const HORIZON_COLOR = 0xeceff7;
const STAR_COLOR = 0xffc552;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const SUPERSCRIPT: Record<string, string> = { "-": "⁻", "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" };
const pow10 = (e: number) => `10${String(e).replace(/./g, (c) => SUPERSCRIPT[c])}`;
/** −5.8 × 10⁻⁴ */
function sci(x: number): string {
  const [m, e] = x.toExponential(1).split("e");
  return `${m.replace("-", "−")} × ${pow10(Number(e))}`;
}
const fmt = (x: number) => (x < 10 ? x.toFixed(2) : x < 100 ? x.toFixed(1) : x.toFixed(0));

/** A log-scale slider mapping [lo, hi] to 0–1000. */
function logSlider(input: HTMLInputElement, lo: number, hi: number) {
  return {
    set: (x: number) => (input.value = String((1000 * Math.log(x / lo)) / Math.log(hi / lo))),
    get: () => lo * Math.pow(hi / lo, Number(input.value) / 1000),
  };
}

async function main() {
  const status = $("status");
  const url = new URLSearchParams(window.location.search);

  if (url.has("selftest")) {
    const r = await runCurvatureSelfTest();
    const e = (v: [number, number, number]) => v.map((x) => x.toExponential(1)).join(" / ");
    const verdict =
      `SELFTEST ${r.pass ? "PASS" : "FAIL"}: embedding over ${r.samples} radii (black hole, 3 stars), worst relative error ` +
      `(height / distance / curvature) vs Rust ${e(r.vsRust)}, vs closed forms ${e(r.vsClosed)}; ` +
      `${r.pathCases} paths of light and matter vs Rust ${r.paths.toExponential(1)}`;
    document.title = verdict;
    status.textContent = verdict;
    status.classList.toggle("error", !r.pass);
    return;
  }

  const canvas = $<HTMLCanvasElement>("view");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x090a0e);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5e3); // clipping set by fitCamera
  camera.up.set(0, 0, 1);

  const sheet = new Sheet();
  const glow = new StarGlow();
  const paths = new Paths();
  scene.add(sheet.group, glow.group, paths.group);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.1;
  controls.rotateSpeed = 0.6;

  // --- State, from the URL ---
  const pick = <T extends string>(key: string, options: T[]) => (options.includes(url.get(key) as T) ? (url.get(key) as T) : options[0]);
  const clamp = (key: string, lo: number, hi: number, fallback: number) =>
    url.has(key) ? Math.min(Math.max(Number(url.get(key)) || fallback, lo), hi) : fallback;
  let spacetime = pick("s", SPACETIMES);
  let grid = pick("grid", GRIDS);
  let mass = spacetime === "star" ? clamp("m", MASS_MIN, MASS_MAX, MASS_DEFAULT) : MASS_DEFAULT;
  let showStar = !url.has("nostar");
  const unitName = (): Unit => (spacetime === "star" ? "R" : "M");
  /** The displayed unit of length, in M. */
  const unit = () => (spacetime === "star" ? 1 / mass : 1);
  /** The framed radius in M, for the sheet. */
  const rMax = () => FRAME[unitName()] * unit();
  /** Probe radius in the displayed unit. */
  let probe: number | null = url.has("probe") ? Number(url.get("probe")) : null;
  let showPaths = !url.has("nopaths");
  /** The aim b in the displayed unit, and matter's speed v. */
  const aimRange = () => AIM[unitName()];
  let aim = clamp("b", aimRange().min, aimRange().max, aimRange().fallback);
  let speed = clamp("v", SPEED_MIN, SPEED_MAX, SPEED_DEFAULT);

  const writeUrl = () => {
    const u = new URL(window.location.href);
    const put = (key: string, value: string | null) => (value === null ? u.searchParams.delete(key) : u.searchParams.set(key, value));
    const star = spacetime === "star";
    put("s", spacetime !== SPACETIMES[0] ? spacetime : null);
    put("m", star && mass !== MASS_DEFAULT ? mass.toFixed(3) : null);
    put("nostar", star && !showStar ? "" : null);
    put("grid", grid !== "cartesian" ? grid : null);
    put("probe", probe !== null ? probe.toFixed(2) : null);
    put("nopaths", showPaths ? null : "");
    put("b", aim !== aimRange().fallback ? String(aim) : null);
    put("v", speed !== SPEED_DEFAULT ? speed.toFixed(2) : null);
    history.replaceState(null, "", u);
  };

  const sliceOf = (): Slice => (spacetime === "star" ? star(1 / mass) : kerrSchild);
  // The horizon as a ring (inside it, the sheet is black) and the singularity as a dot.
  const specOf = (): SheetSpec =>
    spacetime === "star"
      ? { slice: star(1 / mass), marks: [{ r: 1 / mass, color: STAR_COLOR }], unit: 1 / mass }
      : { slice: kerrSchild, marks: [{ r: HORIZON, color: HORIZON_COLOR }], dark: HORIZON, dot: HORIZON_COLOR, unit: 1 };

  // Orbit limits and clipping planes in proportion to the sheet, whose size in M
  // ranges over a factor of ~1000 (a light star's radius is 100 M).
  const fitCamera = () => {
    controls.minDistance = 0.1 * sheet.rim;
    controls.maxDistance = 12 * sheet.rim;
    camera.near = 0.003 * sheet.rim;
    camera.far = 200 * sheet.rim;
    camera.updateProjectionMatrix();
  };

  // Frame the well with the sheet fading into the distance beyond it: the camera
  // looks at a point partway down the well from 3.7 view radii away.
  const frame = () => {
    controls.target.set(0, 0, -0.45 * sheet.depth);
    camera.position.copy(controls.target).addScaledVector(VIEW_DIR, 3.7 * sheet.rim);
    fitCamera();
  };

  // --- Probe ---
  const probeInfo = $("probe");
  const showProbe = () => {
    const s = sliceOf();
    const u = unit();
    if (probe !== null && (!(probe * u > s.inner) || probe * u > sheet.rFar)) {
      probe = null;
      writeUrl();
    }
    if (probe === null) {
      sheet.setProbe(null);
      probeInfo.textContent = "Click the sheet to measure it there.";
      return;
    }
    const r = probe * u;
    const p = profile(s, [s.inner, r]);
    const [circ, height, dist, k] = [p.circ[1], p.height[1], p.distance[1], p.curvature[1]];
    sheet.setProbe({ circ, height });
    // In flat space, circles of these two circumferences would be this far apart.
    const flat = Math.abs(circ - p.circ[0]);
    const star = spacetime === "star";
    const where = star
      ? ` (${r <= 1 / mass ? "inside" : "outside"} the star)`
      : ` (${r > HORIZON ? "outside" : "inside"} the horizon)`;
    const edge = star ? "center" : "singularity";
    const n = unitName();
    const ku = k * u * u;
    probeInfo.innerHTML =
      `<strong>Circle at r = ${fmt(r / u)} ${n}</strong>${where}\n` +
      `Circumference ${fmt((2 * Math.PI * circ) / u)} ${n} (2π × ${fmt(circ / u)} ${n})\n` +
      `Distance to the ${edge} ${fmt(dist / u)} ${n} (flat space: ${fmt(flat / u)} ${n})\n` +
      `Curvature K = ${ku > 0 ? "+" : ""}${sci(ku)} / ${n}²`;
  };

  // --- Paths ---
  const cssColor = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const lightColor = cssColor("--path-light");
  const matterColor = cssColor("--path-matter");
  const pathInfo = $("path-info");
  const buildPaths = () => {
    paths.visible = showPaths;
    if (!showPaths) return;
    const where = spacetime === "star" ? ({ kind: "star", radius: 1 / mass } as const) : ({ kind: "hole" } as const);
    const r0 = PATH_START * sheet.rFar;
    const b = aim * unit();
    const light = trace(where, b, 1, r0);
    const matter = trace(where, b, speed, r0);
    // The paths pass on the camera's side of the star, where its ball doesn't
    // hide them, and on the far side of the hole, where the well's wall faces the camera.
    paths.build(
      sheet,
      [
        { path: light, color: lightColor },
        { path: matter, color: matterColor },
      ],
      spacetime === "star",
    );
    // Far away, how much each path has turned from its incoming direction.
    const turn = (p: typeof light) => {
      if (p.fate !== "escaped") return p.fate === "captured" ? (spacetime === "star" ? "falls to the center" : "falls in") : "circles the hole";
      const n = p.r.length;
      // The swept angle less a straight line's between the same two radii.
      const straight = Math.PI - Math.asin(b / p.r[0]) - Math.asin(b / p.r[n - 1]);
      const deg = ((Math.abs(p.phi[n - 1] - p.phi[0]) - straight) * 180) / Math.PI;
      return `bends ${deg < 10 ? deg.toFixed(deg < 1 ? 2 : 1) : deg.toFixed(0)}°`;
    };
    pathInfo.textContent = `Light ${turn(light)}; matter ${turn(matter)}.`;
  };

  // --- Building ---
  const rebuild = () => {
    sheet.build(specOf(), rMax());
    glow.group.visible = spacetime === "star" && showStar;
    // The star rests at the bottom of its bowl, the center of its slice.
    if (spacetime === "star") glow.place(1 / mass, sheet.drawnHeight(0));
    showProbe();
    buildPaths();
  };
  // Rebuild after `change`, scaling the camera and target with the sheet to keep
  // the view. A mass change keeps the frame the same size on screen (and the star's ball).
  const rescale = (change: () => void) => {
    const oldDepth = sheet.depth;
    const oldRim = sheet.rim;
    change();
    rebuild();
    const offset = camera.position.clone().sub(controls.target).multiplyScalar(sheet.rim / oldRim);
    controls.target.set(0, 0, controls.target.z * (sheet.depth / oldDepth));
    camera.position.copy(controls.target).add(offset);
    fitCamera();
  };
  sheet.grid = grid;
  rebuild();
  frame();

  // --- Controls ---
  const toggle = (id: string, key: string, current: () => string, choose: (v: string) => void) => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>(`#${id} button`)];
    const sync = () => {
      for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset[key] === current()));
    };
    for (const b of buttons) {
      b.addEventListener("click", () => {
        choose(b.dataset[key]!);
        sync();
        writeUrl();
      });
    }
    sync();
  };

  const starOnly = [...document.querySelectorAll<HTMLElement>(".star-only")];
  const holeOnly = [...document.querySelectorAll<HTMLElement>(".hole-only")];
  const aboutParas = [...document.querySelectorAll<HTMLElement>("#about p[data-about]")];
  const kUnit = $("k-unit");
  const syncSpacetime = () => {
    for (const el of starOnly) el.hidden = spacetime !== "star";
    for (const el of holeOnly) el.hidden = spacetime === "star";
    for (const el of aboutParas) el.hidden = !el.dataset.about!.split(" ").includes(spacetime);
    kUnit.textContent = `1/${unitName()}²`;
  };
  // The aim slider, 0–1000 over the current view's range (in its unit).
  const aimInput = $<HTMLInputElement>("aim");
  const aimLabel = $("aim-value");
  const syncAim = () => {
    const { min, max } = aimRange();
    aimInput.value = String(Math.round((1000 * (aim - min)) / (max - min)));
    aimLabel.textContent = `${aim.toFixed(aim < 10 ? 2 : 1)} ${unitName()}`;
  };
  aimInput.addEventListener("input", () => {
    const { min, max } = aimRange();
    // Rounded to the slider's resolution in the unit: 0.05 R or 0.1 M.
    const step = unitName() === "R" ? 0.05 : 0.1;
    aim = Math.min(Math.max(Math.round((min + ((max - min) * Number(aimInput.value)) / 1000) / step) * step, min), max);
    aim = Number(aim.toFixed(2));
    syncAim();
    buildPaths();
    writeUrl();
  });
  syncAim();

  toggle("spacetime", "s", () => spacetime, (v) => {
    if (v === spacetime) return;
    const oldUnit = unitName();
    spacetime = v as Spacetime;
    if (unitName() !== oldUnit) {
      probe = null; // its radius was in the other unit
      aim = aimRange().fallback;
      syncAim();
    }
    syncSpacetime();
    rebuild();
    frame();
  });
  syncSpacetime();

  toggle("grid", "grid", () => grid, (v) => {
    grid = v as GridStyle;
    sheet.grid = grid;
  });

  const massInput = $<HTMLInputElement>("mass");
  const massSlider = logSlider(massInput, MASS_MIN, MASS_MAX);
  const massLabel = $("mass-value");
  massSlider.set(mass);
  massLabel.textContent = mass.toFixed(3);
  massInput.addEventListener("input", () => {
    // The top of the slider is exactly Buchdahl's limit.
    const m = massInput.value === "1000" ? MASS_MAX : Math.round(massSlider.get() * 1000) / 1000;
    massLabel.textContent = m.toFixed(3);
    if (m !== mass) {
      rescale(() => (mass = m));
      writeUrl();
    }
  });

  const pathsBox = $<HTMLInputElement>("show-paths");
  const pathControls = $("path-controls");
  pathsBox.checked = showPaths;
  pathControls.hidden = !showPaths;
  pathsBox.addEventListener("change", () => {
    showPaths = pathsBox.checked;
    pathControls.hidden = !showPaths;
    buildPaths();
    writeUrl();
  });
  const speedInput = $<HTMLInputElement>("speed");
  const speedLabel = $("speed-value");
  speedInput.value = String(Math.round(speed * 100));
  speedLabel.textContent = `${speed.toFixed(2)} c`;
  speedInput.addEventListener("input", () => {
    speed = Number(speedInput.value) / 100;
    speedLabel.textContent = `${speed.toFixed(2)} c`;
    buildPaths();
    writeUrl();
  });

  const starBox = $<HTMLInputElement>("show-star");
  starBox.checked = showStar;
  starBox.addEventListener("change", () => {
    showStar = starBox.checked;
    glow.group.visible = spacetime === "star" && showStar;
    writeUrl();
  });

  const legend = $("legend");
  const curvatureBox = $<HTMLInputElement>("curvature");
  curvatureBox.addEventListener("change", () => {
    sheet.curvature = curvatureBox.checked;
    legend.hidden = !curvatureBox.checked;
  });

  // Legend: the bar is linear in the tint, so ticks sit where curvatureScale puts them.
  {
    const u = sheet.material.uniforms;
    const base = u.u_base.value as THREE.Color;
    const end = (c: THREE.Color) => `#${base.clone().lerp(c, 0.85).getHexString()}`;
    legend.querySelector<HTMLElement>(".bar")!.style.background =
      `linear-gradient(to right, ${end(u.u_neg.value)}, #${base.getHexString()} 50%, ${end(u.u_pos.value)})`;
    const ticks = legend.querySelector<HTMLElement>(".ticks")!;
    for (const [k, label] of [
      [-0.1, `−${pow10(-1)}`],
      [-1e-3, `−${pow10(-3)}`],
      [0, "0"],
      [1e-3, pow10(-3)],
      [0.1, pow10(-1)],
    ] as const) {
      const span = document.createElement("span");
      span.textContent = label;
      span.style.left = `${50 + 50 * curvatureScale(k)}%`;
      ticks.append(span);
    }
  }

  canvas.addEventListener("dblclick", frame);
  for (const el of document.querySelectorAll<HTMLElement>(".swatch.light")) el.style.background = lightColor;
  for (const el of document.querySelectorAll<HTMLElement>(".swatch.matter")) el.style.background = matterColor;

  // A click (not a drag) on the sheet places the probe.
  const raycaster = new THREE.Raycaster();
  let down: { x: number; y: number } | null = null;
  canvas.addEventListener("pointerdown", (e) => {
    down = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener("pointerup", (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4 || !sheet.mesh) return;
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObject(sheet.mesh)[0];
    if (!hit) return;
    probe = radiusAt(sheet.profile, Math.hypot(hit.point.x, hit.point.y), hit.point.z + sheet.depth) / unit();
    showProbe();
    writeUrl();
  });

  const resize = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const size = renderer.getSize(new THREE.Vector2());
    if (size.x !== w || size.y !== h) renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
    paths.setResolution(w, h);
  };
  renderer.setAnimationLoop(() => {
    resize();
    controls.update();
    sheet.update(camera);
    glow.update(camera);
    paths.update(performance.now() / 1000);
    renderer.render(scene, camera);
  });
  status.textContent = "";
}

main().catch((err) => {
  const status = $("status");
  status.textContent = err instanceof Error ? err.message : String(err);
  status.classList.add("error");
  console.error(err);
});
