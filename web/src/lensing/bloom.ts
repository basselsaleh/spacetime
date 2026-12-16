// The glow around the accretion disk, as a camera or an eye would add it
// (glare, not physics of the hole): the disk's light is blurred at a chain of
// halved resolutions and added over the finished frame.

import * as THREE from "three";
import { FULLSCREEN_VERTEX, fullscreenTriangle } from "../common/reducedPass";

const LEVELS = 6;
const STRENGTH = 0.28;

// The frame holds 1 − exp(−1.4 light) (lens.frag), with the disk's share of the pixel in alpha.
const EXTRACT = /* glsl */ `
  vec3 fetch(vec2 uv) {
    vec4 c = texture(u_tex, uv);
    return -log(max(1.0 - c.rgb, 0.004)) / 1.4 * c.a;
  }
`;
const PLAIN = /* glsl */ `
  vec3 fetch(vec2 uv) { return texture(u_tex, uv).rgb; }
`;
const HEAD = /* glsl */ `
  precision highp float;
  uniform sampler2D u_tex;
  uniform vec2 u_step;    // one texel of the larger of the two levels
  uniform float u_gain;
  in vec2 vUv;
  out vec4 outColor;
`;
// 4×4-texel tent, from bilinear samples.
const DOWN = /* glsl */ `
  void main() {
    vec3 c = 4.0 * fetch(vUv);
    for (int i = 0; i < 4; i++) {
      vec2 s = vec2((i & 1) * 2 - 1, (i >> 1) * 2 - 1);
      c += 2.0 * fetch(vUv + s * u_step) + fetch(vUv + 2.0 * s * u_step);
    }
    outColor = vec4(c / 16.0, 1.0);
  }
`;
// 3×3 tent. FINAL also applies the frame's soft saturation.
const up = (final: boolean) => /* glsl */ `
  void main() {
    vec3 c = vec3(0.0);
    for (int x = -1; x <= 1; x++)
      for (int y = -1; y <= 1; y++)
        c += float((2 - abs(x)) * (2 - abs(y))) * fetch(vUv + vec2(x, y) * u_step);
    c *= u_gain / 16.0;
    outColor = vec4(${final ? "1.0 - exp(-1.4 * c)" : "c"}, 1.0);
  }
`;

function pass(fragment: string, blendDst?: THREE.BlendingDstFactor): THREE.RawShaderMaterial {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader: HEAD + fragment,
    uniforms: { u_tex: { value: null }, u_step: { value: new THREE.Vector2() }, u_gain: { value: 1 } },
    depthTest: false,
    depthWrite: false,
    ...(blendDst === undefined
      ? { blending: THREE.NoBlending }
      : { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst }),
  });
}

export class Bloom {
  private readonly extract = pass(EXTRACT + DOWN);
  private readonly down = pass(PLAIN + DOWN);
  private readonly up = pass(PLAIN + up(false), THREE.OneFactor);
  // Screen blending: 1 − (1 − frame)(1 − glow) is what adding the two lights before saturating gives.
  private readonly final = pass(PLAIN + up(true), THREE.OneMinusSrcColorFactor);
  private readonly mesh = new THREE.Mesh(fullscreenTriangle(), this.down);
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera();
  private levels: THREE.WebGLRenderTarget[] = [];

  constructor() {
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  private resize(w: number, h: number) {
    const size = (n: number, i: number) => Math.max(1, Math.round(n / 2 ** (i + 1)));
    if (this.levels[0]?.width === size(w, 0) && this.levels[0]?.height === size(h, 0)) return;
    for (const t of this.levels) t.dispose();
    this.levels = Array.from(
      { length: LEVELS },
      (_, i) => new THREE.WebGLRenderTarget(size(w, i), size(h, i), { type: THREE.HalfFloatType, depthBuffer: false }),
    );
  }

  private draw(
    renderer: THREE.WebGLRenderer,
    material: THREE.RawShaderMaterial,
    from: THREE.Texture,
    step: [number, number],
    to: THREE.WebGLRenderTarget | null,
    gain = 1,
  ) {
    material.uniforms.u_tex.value = from;
    (material.uniforms.u_step.value as THREE.Vector2).set(1 / step[0], 1 / step[1]);
    material.uniforms.u_gain.value = gain;
    this.mesh.material = material;
    renderer.setRenderTarget(to);
    renderer.render(this.scene, this.camera);
  }

  /** Adds the glow of `frame` to the screen, which already shows it. Sizes are in CSS pixels. */
  render(renderer: THREE.WebGLRenderer, frame: THREE.Texture, cssW: number, cssH: number) {
    this.resize(cssW, cssH);
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    const L = this.levels;
    this.draw(renderer, this.extract, frame, [cssW, cssH], L[0]);
    for (let i = 1; i < LEVELS; i++) this.draw(renderer, this.down, L[i - 1].texture, [L[i - 1].width, L[i - 1].height], L[i]);
    for (let i = LEVELS - 1; i > 0; i--) this.draw(renderer, this.up, L[i].texture, [L[i].width, L[i].height], L[i - 1]);
    this.draw(renderer, this.final, L[0].texture, [L[0].width, L[0].height], null, STRENGTH / LEVELS);
    renderer.autoClear = autoClear;
  }
}
