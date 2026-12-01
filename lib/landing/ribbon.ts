// "RidgedFbm" iridescent ribbon background: a ping-pong feedback simulation
// rendered at a reduced resolution, palette-mapped and upscaled to the canvas.
// Ported from the original WebGL module (landing-ribbon-ridgedfbm-background).
import { isPhoneViewport, prefersReducedMotion } from "./media";

export interface GradientStop {
  position: number;
  color: string;
}

export interface RibbonParams {
  renderScale: number;
  maxPixels: number;
  fpsLimit: number;
  glow: number;
  contrast: number;
  brightness: number;
  blur: number;
  background: string;
  lightnessCap: string;
  growth: number;
  noiseScale: number;
  motionSpeed: number;
  diffusion: number;
  density: number;
  feedback: number;
  ridgePower: number;
  octaves: number;
  seed: number;
  randomizeSeedOnStart: boolean;
  domainWarp: number;
  lacunarity: number;
  gain: number;
  clusterScale: number;
  clusterSoftness: number;
  anisotropy: number;
  flowAngle: number;
  veinBias: number;
  cursorAnimationEnabled: boolean;
  cursorWarp: number;
  cursorStirAmp: number;
  cursorStirSpeed: number;
  cursorSpeedScale: number;
  cursorMinRadius: number;
  cursorMaxRadius: number;
  gradientStops: GradientStop[];
}

export const RIBBON_DEFAULTS: RibbonParams = {
  renderScale: 0.55,
  maxPixels: 715e3,
  fpsLimit: 0,
  glow: 1.49,
  contrast: 1,
  brightness: 1,
  blur: 8.5,
  background: "#f2f3f1",
  lightnessCap: "#f4f5f4",
  growth: 0.5,
  noiseScale: 5.6,
  motionSpeed: 1.04,
  diffusion: 3.76,
  density: 0.645,
  feedback: 0.961,
  ridgePower: 1,
  octaves: 2,
  seed: 3458,
  randomizeSeedOnStart: true,
  domainWarp: 1.8,
  lacunarity: 2.04,
  gain: 0.5,
  clusterScale: 0.35,
  clusterSoftness: 0.4,
  anisotropy: 1,
  flowAngle: 0,
  veinBias: 1,
  cursorAnimationEnabled: true,
  cursorWarp: 0,
  cursorStirAmp: 4,
  cursorStirSpeed: 1.45,
  cursorSpeedScale: 364,
  cursorMinRadius: 0,
  cursorMaxRadius: 0.076,
  gradientStops: [
    { position: 0, color: "#f4f5f4" },
    { position: 0.18, color: "#f0d5be" },
    { position: 0.45, color: "#e8bedb" },
    { position: 0.72, color: "#c3bef2" },
    { position: 1, color: "#f4f5f4" },
  ],
};

export const RIBBON_FALLBACK_GRADIENT =
  "linear-gradient(135deg, #f1d5ff 0%, #c8c8c7 55%, #608989 100%)";

/* ------------------------------------------------------------------ */
/* Shaders (GLSL ES 1.0, WebGL1 compatible)                            */
/* ------------------------------------------------------------------ */

const VERT = `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

const NOISE_COMMON = `
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p, int octaves, float lacunarity, float gain) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 5; i++) {
    if (i >= octaves) break;
    v += a * vnoise(p);
    p = rot * p * lacunarity;
    a *= gain;
  }
  return v;
}
`;

const SIM_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uPrev;
uniform vec2  uResolution;
uniform float uTime;
uniform float uNoiseScale;
uniform float uMotionSpeed;
uniform float uDiffusion;
uniform float uDensity;
uniform float uFeedback;
uniform float uAspect;
uniform float uRidgePower;
uniform float uSeed;
uniform float uGrowth;
uniform int   uOctaves;
uniform float uDomainWarp;
uniform float uLacunarity;
uniform float uGain;
uniform float uClusterScale;
uniform float uClusterSoftness;
uniform float uAnisotropy;
uniform float uFlowAngle;
uniform float uVeinBias;
uniform vec2  uMouse;
uniform float uMouseStrength;
uniform float uMouseRadius;
uniform float uMouseWarp;
uniform float uCursorStirAmp;
uniform float uCursorStirSpeed;
${NOISE_COMMON}
void main() {
  vec2 uv = vUv;
  vec2 texel = 1.0 / uResolution;

  // growth: 0 = empty field, 0.5 = preset, 1 = solid mass
  float g = clamp(uGrowth, 0.0, 1.0);
  float fadeIn = clamp(g * 2.0, 0.0, 1.0);
  float fill   = clamp((g - 0.5) * 2.0, 0.0, 1.0);
  float effRidgePower = mix(uRidgePower, 0.5,   fill);
  float effDensity    = mix(uDensity,    1.0,   fill) * fadeIn;
  float effFeedback   = mix(uFeedback,   0.999, fill) * fadeIn;

  // 5-tap cross diffusion
  float d = uDiffusion;
  float c0 = texture2D(uPrev, uv).r;
  float c1 = texture2D(uPrev, uv + vec2( texel.x, 0.0) * d).r;
  float c2 = texture2D(uPrev, uv - vec2( texel.x, 0.0) * d).r;
  float c3 = texture2D(uPrev, uv + vec2(0.0,  texel.y) * d).r;
  float c4 = texture2D(uPrev, uv - vec2(0.0,  texel.y) * d).r;
  float blurred = (c0 * 2.0 + c1 + c2 + c3 + c4) / 6.0;

  vec2 p = (uv - 0.5) * vec2(uAspect, 1.0) * uNoiseScale + uSeed;

  float ca = cos(uFlowAngle);
  float sa = sin(uFlowAngle);
  mat2 frot = mat2(ca, -sa, sa, ca);
  p = frot * p;
  p *= vec2(uAnisotropy, 1.0 / max(uAnisotropy, 0.0001));

  // cursor stir
  vec2 cursorOffset = vUv - uMouse;
  float cursorInf = smoothstep(uMouseRadius * 2.0, 0.0, length(cursorOffset));
  float stirPhase = uTime * uCursorStirSpeed;
  vec2 cursorStir = vec2(
    sin(stirPhase + cursorOffset.x * 60.0),
    cos(stirPhase * 0.9 + cursorOffset.y * 55.0)
  ) * cursorInf * uCursorStirAmp;
  p += cursorStir;

  float lac = uLacunarity;
  float gn  = uGain;
  float t = uTime * uMotionSpeed;

  vec2 q = vec2(
    fbm(p + t * 0.07, uOctaves, lac, gn),
    fbm(p + vec2(3.1, 8.7) - t * 0.05, uOctaves, lac, gn)
  );
  vec2 r = vec2(
    fbm(p + uDomainWarp * q + vec2(1.7, 9.2) + t * 0.03, uOctaves, lac, gn),
    fbm(p + uDomainWarp * q + vec2(8.3, 2.8) - t * 0.04, uOctaves, lac, gn)
  );
  float n = fbm(p + uDomainWarp * 1.11 * r + t * 0.02, uOctaves, lac, gn);

  float vein = 1.0 - abs(n * 2.0 - uVeinBias);
  vein = pow(clamp(vein, 0.0, 1.0), effRidgePower);

  float half_ = max(uClusterSoftness, 0.001) * 0.5;
  float cluster = smoothstep(
    0.55 - half_,
    0.55 + half_,
    fbm(p * uClusterScale + t * 0.015, uOctaves, lac, gn)
  );
  cluster = mix(cluster, 1.0, fill);
  vein *= cluster;

  float wx = fbm(vUv * 14.0 + uTime * 0.3, 2, 2.0, 0.5);
  float wy = fbm(vUv * 14.0 + vec2(5.2, 1.3) + uTime * 0.25, 2, 2.0, 0.5);
  vec2 mouseWarpOffset = (vec2(wx, wy) - 0.5) * uMouseWarp;
  float mouseDist = length(vUv - uMouse + mouseWarpOffset);
  float mouseBump = smoothstep(uMouseRadius, 0.0, mouseDist) * uMouseStrength;

  float next = blurred * effFeedback + vein * effDensity + mouseBump;
  next = clamp(next, 0.0, 1.0);
  gl_FragColor = vec4(next, 0.0, 0.0, 1.0);
}
`;

const DISPLAY_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTrail;
uniform sampler2D uPalette;
uniform vec2  uResolution;
uniform float uGlow;
uniform float uContrast;
uniform float uBrightness;
uniform float uBlur;
uniform vec3  uBackground;
uniform vec3  uMaxColor;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
void main() {
  vec2 uv = vUv;
  vec2 texel = 1.0 / uResolution;

  float v = 0.0;
  float wsum = 0.0;
  for (int i = -2; i <= 2; i++) {
    for (int j = -2; j <= 2; j++) {
      vec2 off = vec2(float(i), float(j)) * texel * uBlur;
      float w = exp(-float(i * i + j * j) * 0.35);
      v += texture2D(uTrail, uv + off).r * w;
      wsum += w;
    }
  }
  v /= wsum;

  float halo = 0.0;
  float hsum = 0.0;
  for (int i = -3; i <= 3; i++) {
    for (int j = -3; j <= 3; j++) {
      vec2 off = vec2(float(i), float(j)) * texel * (uBlur * 3.5 + 2.0);
      float w = exp(-float(i * i + j * j) * 0.18);
      halo += texture2D(uTrail, uv + off).r * w;
      hsum += w;
    }
  }
  halo /= hsum;

  float intensity = clamp(v * uBrightness, 0.0, 1.0);
  vec3 stain = texture2D(uPalette, vec2(intensity, 0.5)).rgb;

  float coverage = clamp(v + halo * uGlow * 0.6, 0.0, 1.0);
  coverage = smoothstep(0.0, 0.85, coverage);

  vec3 col = mix(uBackground, stain, coverage);
  col += stain * halo * uGlow * 0.22 * coverage;
  col = (col - 0.5) * uContrast + 0.5;
  col = clamp(col, vec3(0.0), vec3(1.0));

  // lightness cap: dim proportionally so the hue survives
  float lum = dot(col, LUMA);
  float maxLum = dot(uMaxColor, LUMA);
  if (lum > maxLum) {
    col *= maxLum / max(lum, 0.0001);
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

const UPSCALE_FRAG = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uSource;
void main() {
  gl_FragColor = texture2D(uSource, vUv);
}
`;

const SIM_UNIFORMS = [
  "uPrev", "uResolution", "uTime", "uNoiseScale", "uMotionSpeed", "uDiffusion", "uDensity",
  "uFeedback", "uAspect", "uRidgePower", "uSeed", "uGrowth", "uOctaves", "uDomainWarp",
  "uLacunarity", "uGain", "uClusterScale", "uClusterSoftness", "uAnisotropy", "uFlowAngle",
  "uVeinBias", "uMouse", "uMouseStrength", "uMouseRadius", "uMouseWarp", "uCursorStirAmp",
  "uCursorStirSpeed",
] as const;
const DISPLAY_UNIFORMS = [
  "uTrail", "uPalette", "uResolution", "uGlow", "uContrast", "uBrightness", "uBlur",
  "uBackground", "uMaxColor",
] as const;

type GL = WebGLRenderingContext | WebGL2RenderingContext;
interface Pass {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}
interface Target {
  framebuffer: WebGLFramebuffer;
  texture: WebGLTexture;
}

const CLEAR = [242 / 255, 243 / 255, 241 / 255] as const;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function hexToRgb(hex: string) {
  const s = String(hex).replace("#", "").trim();
  const n = parseInt(
    s.length === 3 ? s.split("").map((c) => c + c).join("") : s.padEnd(6, "0").slice(0, 6),
    16,
  );
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function sampleGradient(stops: GradientStop[], t: number) {
  const sorted = [...stops].sort((a, b) => a.position - b.position);
  if (!sorted.length) return { r: 0, g: 0, b: 0 };
  if (t <= sorted[0].position) return hexToRgb(sorted[0].color);
  const last = sorted[sorted.length - 1];
  if (t >= last.position) return hexToRgb(last.color);
  for (let i = 1; i < sorted.length; i++) {
    const b = sorted[i];
    if (t <= b.position) {
      const a = sorted[i - 1];
      const span = b.position - a.position || 1;
      const k = (t - a.position) / span;
      const ca = hexToRgb(a.color);
      const cb = hexToRgb(b.color);
      // the original rounds through a hex string
      return {
        r: Math.round(clamp(ca.r + (cb.r - ca.r) * k, 0, 255)),
        g: Math.round(clamp(ca.g + (cb.g - ca.g) * k, 0, 255)),
        b: Math.round(clamp(ca.b + (cb.b - ca.b) * k, 0, 255)),
      };
    }
  }
  return hexToRgb(sorted[0].color);
}

function compile(gl: GL, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    console.warn("RidgedFbm: shader failed to compile", gl.getShaderInfoLog(sh));
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function createPass(gl: GL, frag: string, names: readonly string[]): Pass | null {
  const vs = compile(gl, gl.VERTEX_SHADER, VERT);
  const fs = compile(gl, gl.FRAGMENT_SHADER, frag);
  if (!vs || !fs) return null;
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.bindAttribLocation(program, 0, "aPosition");
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn("RidgedFbm: program failed to link", gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  const uniforms: Pass["uniforms"] = {};
  names.forEach((n) => {
    uniforms[n] = gl.getUniformLocation(program, n);
  });
  return { program, uniforms };
}

/* ------------------------------------------------------------------ */
/* Engine                                                              */
/* ------------------------------------------------------------------ */

export class RidgedFbm {
  readonly canvas: HTMLCanvasElement;
  params: RibbonParams;
  private gl: GL | null = null;
  private isWebGL2 = false;
  private simPass: Pass | null = null;
  private displayPass: Pass | null = null;
  private upscalePass: Pass | null = null;
  private quad: WebGLBuffer | null = null;
  private paletteTexture: WebGLTexture | null = null;
  private paletteBytes = new Uint8Array(1024);
  private rtA: Target | null = null;
  private rtB: Target | null = null;
  private rtDisplay: Target | null = null;
  private width = 0;
  private height = 0;
  private simWidth = 0;
  private simHeight = 0;
  private dpr = 1;
  private rafId: number | null = null;
  private resizeRafId: number | null = null;
  private isRunning = false;
  private isDestroyed = false;
  private isHidden = false;
  private isSuspended = false;
  private lastTime = 0;
  private idleTimerId: ReturnType<typeof setTimeout> | null = null;
  private pausedAt: number | null = null;
  private timeOffset = 0;
  private mouseX = 0.5;
  private mouseY = 0.5;
  private mousePrevX = 0.5;
  private mousePrevY = 0.5;
  private mouseSpeed = 0;
  private mouseStrength = 0;
  private mouseRadius: number;

  private onResize = () => this.handleResize();
  private onVisibility = () => {
    this.isHidden = document.hidden;
  };
  private onMouseMove = (e: MouseEvent) => {
    this.mouseX = e.clientX / window.innerWidth;
    this.mouseY = 1 - e.clientY / window.innerHeight;
    this.registerActivity();
  };
  private onActivity = () => this.registerActivity();

  constructor(canvas: HTMLCanvasElement, overrides: Partial<RibbonParams> = {}) {
    this.canvas = canvas;
    const phone = isPhoneViewport();
    this.params = {
      ...RIBBON_DEFAULTS,
      ...overrides,
      fpsLimit: phone ? 24 : (overrides.fpsLimit ?? RIBBON_DEFAULTS.fpsLimit),
      maxPixels: phone
        ? Math.min(24e4, overrides.maxPixels ?? RIBBON_DEFAULTS.maxPixels)
        : (overrides.maxPixels ?? RIBBON_DEFAULTS.maxPixels),
      gradientStops: (overrides.gradientStops ?? RIBBON_DEFAULTS.gradientStops).map((s) => ({ ...s })),
    };
    if (this.params.randomizeSeedOnStart && overrides.seed === undefined) {
      this.params.seed = Math.floor(7001 * Math.random());
    }
    this.mouseRadius = this.params.cursorMinRadius;
  }

  /** Returns false when WebGL is unavailable or reduced motion is requested. */
  init(): boolean {
    if (prefersReducedMotion()) return false;
    const attrs: WebGLContextAttributes = {
      antialias: false,
      alpha: true,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: true,
    };
    const gl2 = this.canvas.getContext("webgl2", attrs);
    this.isWebGL2 = !!gl2;
    this.gl = gl2 ?? this.canvas.getContext("webgl", attrs);
    if (!this.gl) return false;
    const gl = this.gl;
    this.simPass = createPass(gl, SIM_FRAG, SIM_UNIFORMS);
    this.displayPass = createPass(gl, DISPLAY_FRAG, DISPLAY_UNIFORMS);
    this.upscalePass = createPass(gl, UPSCALE_FRAG, ["uSource"]);
    if (!this.simPass || !this.displayPass || !this.upscalePass) return false;
    this.quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.clearColor(CLEAR[0], CLEAR[1], CLEAR[2], 1);
    this.createPaletteTexture();
    this.rebuildPalette();
    this.refreshSize();
    this.createTargets();
    this.primeFeedback();
    this.attachEvents();
    this.start();
    this.scheduleIdleTimeout();
    return true;
  }

  private createPaletteTexture() {
    const gl = this.gl!;
    this.paletteTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.paletteTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  rebuildPalette() {
    const gl = this.gl;
    if (!gl || !this.paletteTexture) return;
    for (let i = 0; i < 256; i++) {
      const { r, g, b } = sampleGradient(this.params.gradientStops, i / 255);
      const o = i * 4;
      this.paletteBytes[o] = r;
      this.paletteBytes[o + 1] = g;
      this.paletteBytes[o + 2] = b;
      this.paletteBytes[o + 3] = 255;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.paletteTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.paletteBytes);
  }

  private createTarget(w: number, h: number, singleChannel: boolean): Target {
    const gl = this.gl!;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (singleChannel && this.isWebGL2) {
      const g2 = gl as WebGL2RenderingContext;
      g2.texImage2D(g2.TEXTURE_2D, 0, g2.R8, w, h, 0, g2.RED, g2.UNSIGNED_BYTE, null);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    const framebuffer = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { framebuffer, texture };
  }

  private disposeTarget(t: Target | null) {
    const gl = this.gl;
    if (!gl || !t) return;
    gl.deleteFramebuffer(t.framebuffer);
    gl.deleteTexture(t.texture);
  }

  private createTargets() {
    this.rtA = this.createTarget(this.simWidth, this.simHeight, true);
    this.rtB = this.createTarget(this.simWidth, this.simHeight, true);
    this.rtDisplay = this.createTarget(this.simWidth, this.simHeight, false);
  }

  private refreshSize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(2, Math.round(rect.width) || window.innerWidth);
    const h = Math.max(2, Math.round(rect.height) || window.innerHeight);
    this.width = w;
    this.height = h;
    this.dpr = Math.min(window.devicePixelRatio || 1, isPhoneViewport() ? 1 : 1.25);
    const bw = Math.round(w * this.dpr);
    const bh = Math.round(h * this.dpr);
    const bufferChanged = this.canvas.width !== bw || this.canvas.height !== bh;
    if (bufferChanged) {
      this.canvas.width = bw;
      this.canvas.height = bh;
      const gl = this.gl;
      if (gl) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, bw, bh);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
    }
    const s = Math.min(
      clamp(this.params.renderScale, 0.15, 1),
      Math.sqrt(Math.max(4e4, this.params.maxPixels) / Math.max(1, w * h)),
    );
    const sw = Math.max(64, Math.round(w * s));
    const sh = Math.max(64, Math.round(h * s));
    const simChanged = sw !== this.simWidth || sh !== this.simHeight;
    this.simWidth = sw;
    this.simHeight = sh;
    return { bufferChanged, simChanged };
  }

  private primeFeedback() {
    for (let i = 0; i < 14; i++) this.simStep(0.5 * i);
  }

  private attachEvents() {
    window.addEventListener("resize", this.onResize);
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("mousemove", this.onMouseMove);
    window.addEventListener("scroll", this.onActivity, { passive: true });
    window.addEventListener("pointerdown", this.onActivity, { passive: true });
  }

  private detachEvents() {
    window.removeEventListener("resize", this.onResize);
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("mousemove", this.onMouseMove);
    window.removeEventListener("scroll", this.onActivity);
    window.removeEventListener("pointerdown", this.onActivity);
  }

  private handleResize() {
    if (this.resizeRafId != null) return;
    this.resizeRafId = requestAnimationFrame(() => {
      this.resizeRafId = null;
      if (this.isDestroyed || !this.gl) return;
      const { bufferChanged, simChanged } = this.refreshSize();
      if (!bufferChanged && !simChanged) return;
      if (!simChanged) {
        this.upscalePassRender();
        return;
      }
      this.disposeTarget(this.rtA);
      this.disposeTarget(this.rtB);
      this.disposeTarget(this.rtDisplay);
      this.createTargets();
      this.primeFeedback();
      this.displayPassRender();
      this.upscalePassRender();
    });
  }

  start() {
    if (this.isRunning || this.isDestroyed) return;
    if (this.pausedAt !== null) {
      this.timeOffset += performance.now() - this.pausedAt;
      this.pausedAt = null;
    }
    this.isRunning = true;
    this.rafId = requestAnimationFrame((t) => this.frameLoop(t));
  }

  stop() {
    this.isRunning = false;
    this.pausedAt = performance.now();
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  setSuspended(suspended: boolean) {
    if (this.isSuspended === suspended) return;
    this.isSuspended = suspended;
    if (suspended) {
      this.cancelIdleTimeout();
      this.stop();
    } else {
      this.registerActivity();
    }
  }

  /** Any user activity restarts rendering; it stops again 3s after the last one. */
  registerActivity() {
    if (this.isDestroyed || this.isSuspended) return;
    this.start();
    this.scheduleIdleTimeout();
  }

  private scheduleIdleTimeout() {
    if (this.idleTimerId !== null) clearTimeout(this.idleTimerId);
    this.idleTimerId = setTimeout(() => {
      this.idleTimerId = null;
      this.stop();
    }, 3e3);
  }

  private cancelIdleTimeout() {
    if (this.idleTimerId !== null) {
      clearTimeout(this.idleTimerId);
      this.idleTimerId = null;
    }
  }

  private frameLoop(now: number) {
    if (!this.isRunning || this.isDestroyed) return;
    if (this.isHidden) {
      this.lastTime = now;
      this.rafId = requestAnimationFrame((t) => this.frameLoop(t));
      return;
    }
    const minDelta = this.params.fpsLimit > 0 ? 1e3 / this.params.fpsLimit : 0;
    if (now - this.lastTime >= minDelta) {
      this.lastTime = now;
      this.simStep((now - this.timeOffset) * 0.001);
      this.displayPassRender();
      this.upscalePassRender();
    }
    this.rafId = requestAnimationFrame((t) => this.frameLoop(t));
  }

  private drawQuad() {
    const gl = this.gl!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private simStep(time: number) {
    const gl = this.gl;
    if (!gl || !this.simPass || !this.rtA || !this.rtB) return;
    this.updateCursor();
    const { program, uniforms: u } = this.simPass;
    const p = this.params;
    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtB.framebuffer);
    gl.viewport(0, 0, this.simWidth, this.simHeight);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.rtA.texture);
    gl.uniform1i(u.uPrev, 0);
    gl.uniform2f(u.uResolution, this.simWidth, this.simHeight);
    gl.uniform1f(u.uTime, time);
    gl.uniform1f(u.uAspect, this.width / Math.max(1, this.height));
    gl.uniform1f(u.uNoiseScale, p.noiseScale);
    gl.uniform1f(u.uMotionSpeed, p.motionSpeed);
    gl.uniform1f(u.uDiffusion, p.diffusion);
    gl.uniform1f(u.uDensity, p.density);
    gl.uniform1f(u.uFeedback, p.feedback);
    gl.uniform1f(u.uRidgePower, p.ridgePower);
    gl.uniform1f(u.uSeed, p.seed);
    gl.uniform1f(u.uGrowth, p.growth);
    gl.uniform1i(u.uOctaves, Math.round(p.octaves));
    gl.uniform1f(u.uDomainWarp, p.domainWarp);
    gl.uniform1f(u.uLacunarity, p.lacunarity);
    gl.uniform1f(u.uGain, p.gain);
    gl.uniform1f(u.uClusterScale, p.clusterScale);
    gl.uniform1f(u.uClusterSoftness, p.clusterSoftness);
    gl.uniform1f(u.uAnisotropy, p.anisotropy);
    gl.uniform1f(u.uFlowAngle, p.flowAngle);
    gl.uniform1f(u.uVeinBias, p.veinBias);
    gl.uniform2f(u.uMouse, this.mouseX, this.mouseY);
    gl.uniform1f(u.uMouseStrength, p.cursorAnimationEnabled ? this.mouseStrength : 0);
    gl.uniform1f(u.uMouseRadius, this.mouseRadius);
    gl.uniform1f(u.uMouseWarp, p.cursorAnimationEnabled ? p.cursorWarp : 0);
    gl.uniform1f(u.uCursorStirAmp, p.cursorAnimationEnabled ? p.cursorStirAmp : 0);
    gl.uniform1f(u.uCursorStirSpeed, p.cursorStirSpeed);
    this.drawQuad();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const tmp = this.rtA;
    this.rtA = this.rtB;
    this.rtB = tmp;
  }

  private updateCursor() {
    const p = this.params;
    if (!p.cursorAnimationEnabled) {
      this.mousePrevX = this.mouseX;
      this.mousePrevY = this.mouseY;
      this.mouseSpeed = 0;
      this.mouseStrength = 0;
      this.mouseRadius = p.cursorMinRadius;
      return;
    }
    const dx = this.mouseX - this.mousePrevX;
    const dy = this.mouseY - this.mousePrevY;
    const speed = Math.sqrt(dx * dx + dy * dy);
    this.mousePrevX = this.mouseX;
    this.mousePrevY = this.mouseY;
    this.mouseSpeed += (speed - this.mouseSpeed) * 0.04;
    const strength = Math.min(this.mouseSpeed * p.cursorSpeedScale, 1);
    this.mouseStrength += (strength - this.mouseStrength) * 0.04;
    const radius = p.cursorMinRadius + (p.cursorMaxRadius - p.cursorMinRadius) * strength;
    this.mouseRadius += (radius - this.mouseRadius) * 0.04;
  }

  private displayPassRender() {
    const gl = this.gl;
    if (!gl || !this.displayPass || !this.rtA || !this.rtDisplay) return;
    const { program, uniforms: u } = this.displayPass;
    const p = this.params;
    const bg = hexToRgb(p.background);
    const cap = hexToRgb(p.lightnessCap);
    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.rtDisplay.framebuffer);
    gl.viewport(0, 0, this.simWidth, this.simHeight);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.rtA.texture);
    gl.uniform1i(u.uTrail, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.paletteTexture);
    gl.uniform1i(u.uPalette, 1);
    gl.uniform2f(u.uResolution, this.simWidth, this.simHeight);
    gl.uniform1f(u.uGlow, p.glow);
    gl.uniform1f(u.uContrast, p.contrast);
    gl.uniform1f(u.uBrightness, p.brightness);
    gl.uniform1f(u.uBlur, p.blur);
    gl.uniform3f(u.uBackground, bg.r / 255, bg.g / 255, bg.b / 255);
    gl.uniform3f(u.uMaxColor, cap.r / 255, cap.g / 255, cap.b / 255);
    this.drawQuad();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private upscalePassRender() {
    const gl = this.gl;
    if (!gl || !this.upscalePass || !this.rtDisplay) return;
    const { program, uniforms: u } = this.upscalePass;
    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.rtDisplay.texture);
    gl.uniform1i(u.uSource, 0);
    this.drawQuad();
  }

  setGrowth(value: number) {
    this.params.growth = value;
  }

  destroy() {
    this.isDestroyed = true;
    this.stop();
    this.cancelIdleTimeout();
    if (this.resizeRafId != null) cancelAnimationFrame(this.resizeRafId);
    this.detachEvents();
    const gl = this.gl;
    if (gl) {
      this.disposeTarget(this.rtA);
      this.disposeTarget(this.rtB);
      this.disposeTarget(this.rtDisplay);
      if (this.paletteTexture) gl.deleteTexture(this.paletteTexture);
      if (this.quad) gl.deleteBuffer(this.quad);
      [this.simPass, this.displayPass, this.upscalePass].forEach((pass) => {
        if (pass) gl.deleteProgram(pass.program);
      });
      this.gl = null;
    }
  }
}

/** easeInOutCubic, used by the growth tweens. */
export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}
