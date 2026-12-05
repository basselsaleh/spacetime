// Paths of light and matter drawn on the sheet: each geodesic's (r, φ) placed
// at that point of the embedded surface, as a line fading out with the sheet,
// and a dot moving along it in coordinate time (a distant clock's), so light
// visibly outruns matter. The sheet is space at one moment; a path is where
// something goes over time, drawn on that space.

import * as THREE from "three";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { profile } from "./embedding";
import type { Path } from "./geodesic";
import type { Sheet } from "./sheet";

const LINE_WIDTH = 2.5; // px
const DOT_SIZE = 11; // px
/** Height above the sheet, in units of its rim radius, so lines stay in front of it. */
const LIFT = 0.002;
/** Seconds the slowest path takes, at most; and the pause before the dots start again. */
const MAX_CYCLE = 14;
const PAUSE = 1.2;
/** Seconds light takes for its whole path, when the slowest path allows it. */
const LIGHT_SECONDS = 6;

/** A round, soft-edged dot. */
function dotTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d")!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(255, 255, 255, 1)");
  grad.addColorStop(0.55, "rgba(255, 255, 255, 1)");
  grad.addColorStop(1, "rgba(255, 255, 255, 0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface Drawn {
  line: Line2;
  dot: THREE.Points;
  /** Drawn positions (xyz) and the fade at each point of the path, with its times. */
  pos: Float32Array;
  fade: Float32Array;
  t: Float64Array;
}

export class Paths {
  readonly group = new THREE.Group();
  private drawn: Drawn[] = [];
  private readonly texture = dotTexture();
  private readonly resolution = new THREE.Vector2(1, 1);
  /** Coordinate time per second of animation, and the cycle length in seconds. */
  private rate = 1;
  private cycle = 1;

  /**
   * Draws `paths` (in M) on the sheet as it is now built; `mirror` flips them to
   * pass on the −y side (y → −y) instead of +y.
   */
  build(sheet: Sheet, paths: { path: Path; color: THREE.ColorRepresentation }[], mirror = false) {
    this.clear();
    const fadeRange = sheet.material.uniforms.u_fade.value as THREE.Vector2;
    // The sheet's own fade (in its shader), from distance fadeRange.x to .y from the axis.
    const fadeAt = (rho: number) => {
      const x = Math.log(Math.max(rho, fadeRange.x) / fadeRange.x) / Math.log(fadeRange.y / fadeRange.x);
      const c = Math.min(Math.max(x, 0), 1);
      return c * c * (3 - 2 * c);
    };
    const bg = new THREE.Color(getComputedStyle(document.documentElement).getPropertyValue("--bg").trim());
    const lift = LIFT * sheet.rim;

    for (const { path, color } of paths) {
      const n = path.r.length;
      // The sheet at the path's radii: one profile over them sorted.
      const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => path.r[a] - path.r[b]);
      const p = profile(sheet.spec.slice, order.map((i) => path.r[i]));
      const pos = new Float32Array(3 * n);
      const fade = new Float32Array(n);
      order.forEach((i, k) => {
        const rho = p.circ[k];
        pos[3 * i] = rho * Math.cos(path.phi[i]);
        pos[3 * i + 1] = (mirror ? -rho : rho) * Math.sin(path.phi[i]);
        pos[3 * i + 2] = sheet.drawnHeight(p.height[k]) + lift;
        fade[i] = fadeAt(rho);
      });
      const base = new THREE.Color(color);
      const colors = new Float32Array(3 * n);
      const c = new THREE.Color();
      for (let i = 0; i < n; i++) {
        c.copy(base).lerp(bg, fade[i]);
        colors.set([c.r, c.g, c.b], 3 * i);
      }
      const geometry = new LineGeometry();
      geometry.setPositions(pos);
      geometry.setColors(colors);
      const material = new LineMaterial({ linewidth: LINE_WIDTH, vertexColors: true, worldUnits: false });
      material.resolution.copy(this.resolution);
      const line = new Line2(geometry, material);
      line.computeLineDistances();

      const dotGeometry = new THREE.BufferGeometry();
      dotGeometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
      const dot = new THREE.Points(
        dotGeometry,
        new THREE.PointsMaterial({
          color: base.clone().lerp(new THREE.Color(0xffffff), 0.35),
          size: DOT_SIZE,
          sizeAttenuation: false,
          map: this.texture,
          transparent: true,
          depthWrite: false,
        }),
      );
      dot.renderOrder = 2;
      dot.frustumCulled = false;
      this.group.add(line, dot);
      this.drawn.push({ line, dot, pos, fade, t: path.t });
    }

    // Light takes LIGHT_SECONDS unless that would make the slowest path take
    // longer than MAX_CYCLE. The first path is light.
    const ends = this.drawn.map((d) => d.t[d.t.length - 1]);
    const longest = Math.max(...ends);
    this.rate = Math.max(ends[0] / LIGHT_SECONDS, longest / MAX_CYCLE);
    this.cycle = longest / this.rate + PAUSE;
  }

  set visible(on: boolean) {
    this.group.visible = on;
  }

  setResolution(width: number, height: number) {
    this.resolution.set(width, height);
    for (const d of this.drawn) (d.line.material as LineMaterial).resolution.set(width, height);
  }

  /** Moves the dots to where they are `seconds` into the animation. */
  update(seconds: number) {
    const time = (seconds % this.cycle) * this.rate;
    for (const d of this.drawn) {
      const n = d.t.length;
      if (time >= d.t[n - 1]) {
        d.dot.visible = false;
        continue;
      }
      // The last point at or before `time`, then linear between it and the next.
      let lo = 0;
      let hi = n - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (d.t[mid] <= time) lo = mid;
        else hi = mid;
      }
      const s = (time - d.t[lo]) / (d.t[hi] - d.t[lo]);
      const at = d.dot.geometry.attributes.position as THREE.BufferAttribute;
      for (let k = 0; k < 3; k++) at.array[k] = d.pos[3 * lo + k] + s * (d.pos[3 * hi + k] - d.pos[3 * lo + k]);
      at.needsUpdate = true;
      const material = d.dot.material as THREE.PointsMaterial;
      material.opacity = 1 - (d.fade[lo] + s * (d.fade[hi] - d.fade[lo]));
      d.dot.visible = true;
    }
  }

  private clear() {
    for (const d of this.drawn) {
      this.group.remove(d.line, d.dot);
      d.line.geometry.dispose();
      (d.line.material as THREE.Material).dispose();
      d.dot.geometry.dispose();
      (d.dot.material as THREE.Material).dispose();
    }
    this.drawn = [];
  }
}
