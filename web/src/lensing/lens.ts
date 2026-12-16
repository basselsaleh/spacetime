// The lensing renderer: one full-screen pass (shaders/lens.frag) that traces
// every pixel's light ray through the Kerr spacetime and samples the
// accretion disk (shaders/disk.glsl) and the procedural sky (shaders/sky.glsl). Runs in the shared adaptive-resolution
// pass (common/reducedPass.ts), up to the display's device-pixel resolution.

import * as THREE from "three";
import { rayMatrix } from "../common/rays";
import { Bloom } from "./bloom";
import { FULLSCREEN_VERTEX, ReducedPass } from "../common/reducedPass";
import { BLACKBODY_RANGE, DISK_R_MAX, blackbodyTable, isco, peakTemperature, temperatureTable } from "./disk";
import diskGlsl from "./shaders/disk.glsl?raw";
import lensMain from "./shaders/lens.frag?raw";
import skyGlsl from "./shaders/sky.glsl?raw";

/** How long (M) each of the disk's two alternating streak patterns lasts. */
const STREAK_LIFE = 80;

export class Lens {
  readonly material: THREE.RawShaderMaterial;
  readonly pass: ReducedPass;
  /** Spin a/M, in [0, 1). */
  spin = 0;
  /** Use the Kerr integrator even at spin 0 (self-test and benchmark only). */
  forceKerr = false;
  /** Draw the accretion disk. */
  disk = true;
  /** The disk's outer edge, M (at most DISK_R_MAX). */
  diskOuter = 20;
  /** Displayed peak temperature of the disk at spin 0, K (cosmetic; spin makes it hotter). */
  diskPeakT = 4500;
  diskExposure = 1.5;
  /** Time, M: moves the streaks in the disk. */
  time = 0;
  private readonly bloom = new Bloom();
  private tableSpin = -1;
  private autoExposure = 1;

  constructor(maxScale: number) {
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: `${skyGlsl}\n${diskGlsl}\n${lensMain}`,
      uniforms: {
        u_eye: { value: new THREE.Vector3() },
        u_rayBasis: { value: new THREE.Matrix3() },
        u_resolution: { value: new THREE.Vector2(1, 1) },
        u_pixelAngle: { value: 1e-3 },
        u_raw: { value: 0 },
        u_spin: { value: 0 },
        u_kerr: { value: false },
        u_disk: { value: true },
        u_diskIn: { value: 6 },
        u_diskOut: { value: 20 },
        u_diskSpan: { value: 1 },
        u_diskTemp: { value: null },
        u_blackbody: { value: blackbodyTable() },
        u_blackbodyRange: { value: new THREE.Vector2(...BLACKBODY_RANGE) },
        u_diskPeakT: { value: 4500 },
        u_diskExposure: { value: 1 },
        u_streakAge: { value: new THREE.Vector2() },
        u_streakSeed: { value: new THREE.Vector2() },
        u_streakWeight: { value: new THREE.Vector2() },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.pass = new ReducedPass(this.material, { scale: 1, scaleMin: 0.35, scaleMax: maxScale });
  }

  private setCamera(camera: THREE.PerspectiveCamera, w: number, h: number) {
    const u = this.material.uniforms;
    (u.u_eye.value as THREE.Vector3).copy(camera.position);
    (u.u_rayBasis.value as THREE.Matrix3).copy(rayMatrix(camera));
    (u.u_resolution.value as THREE.Vector2).set(w, h);
    u.u_pixelAngle.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / h;
    u.u_spin.value = this.spin;
    u.u_kerr.value = this.forceKerr || this.spin > 0;
    u.u_disk.value = this.disk;
    u.u_diskOut.value = this.diskOuter;
    u.u_diskPeakT.value = this.diskPeakT;
    if (this.tableSpin !== this.spin) {
      this.tableSpin = this.spin;
      u.u_diskTemp.value?.dispose();
      u.u_diskTemp.value = temperatureTable(this.spin);
      u.u_diskIn.value = isco(this.spin);
      u.u_diskSpan.value = DISK_R_MAX - isco(this.spin);
      // Spin makes the inner disk much hotter: stop down as a camera would, though not all the
      // way, so it still looks brighter.
      this.autoExposure = peakTemperature(this.spin) ** -1.6;
    }
    // The two patterns run half a life apart; weights keep the contrast constant.
    const cycles = [0, 0.5].map((shift) => this.time / STREAK_LIFE + shift);
    const ages = cycles.map((c) => c - Math.floor(c));
    const weights = ages.map((x) => Math.sin(Math.PI * x));
    (u.u_streakAge.value as THREE.Vector2).set(ages[0] * STREAK_LIFE, ages[1] * STREAK_LIFE);
    (u.u_streakSeed.value as THREE.Vector2).set(
      (Math.floor(cycles[0]) % 50) * 7.3,
      (Math.floor(cycles[1]) % 50) * 7.3 + 400,
    );
    (u.u_streakWeight.value as THREE.Vector2).set(weights[0], weights[1]);
    u.u_diskExposure.value = this.diskExposure * this.autoExposure;
  }

  render(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, cssW: number, cssH: number) {
    // Opaque black behind the pass, whose alpha is only the disk's share of each pixel (for bloom).
    renderer.clear();
    this.pass.render(renderer, cssW, cssH, 1, (w, h) => this.setCamera(camera, w, h));
    if (this.disk && this.pass.texture) this.bloom.render(renderer, this.pass.texture, cssW, cssH);
  }

  /**
   * Self-test: per pixel for `camera`, at w × h, either (sky direction xyz, escaped 0/1), without
   * the disk, or the first disk hit (radius, redshift factor, plane crossings before, hit 0/1).
   */
  renderRaw(
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    w: number,
    h: number,
    what: "sky" | "disk",
  ): Float32Array {
    const disk = this.disk;
    this.disk = what === "disk";
    this.setCamera(camera, w, h);
    this.material.uniforms.u_raw.value = what === "disk" ? 2 : 1;
    const pixels = this.pass.renderRaw(renderer, w, h);
    this.material.uniforms.u_raw.value = 0;
    this.disk = disk;
    return pixels;
  }
}
