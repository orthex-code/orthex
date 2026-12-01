/**
 * TerminalRenderer: two-pass three.js pipeline.
 *  pass 1 COMPOSITE: UI texture + 3D world target -> one glyph per cell, into a mipmapped target (cols*12 x rows*18).
 *  pass 2 CRT GLASS: barrel lens, phosphor tint, mip-chain halation, scanlines, grain, vignette -> canvas.
 */
import {
  CanvasTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  WebGLRenderer,
} from "three";
import { CharGrid, createDensityAtlas } from "./char-grid";
import { CELL_H, CELL_W, GLASS_BASE, MAX_CSS_SCALE, MAX_DPR, type Palette, type WorldRect } from "./config";
import { COMPOSITE_FRAG, CRT_GLASS_FRAG, FULLSCREEN_VERT } from "./shaders";
import { World3D } from "./world3d";
import type { BrandMark } from "./brand-mark";

export interface RendererOptions {
  cols: number;
  rows: number;
  worldRect: WorldRect;
  reduced: boolean;
  introMark?: BrandMark;
  onScanProgress?: (p: number) => void;
  onScanComplete?: () => void;
  onError?: () => void;
}

export interface IntroPresentation {
  x: number;
  y: number;
  clearance: number;
  opacity: number;
}

export class TerminalRenderer {
  canvas: HTMLCanvasElement;
  grid: CharGrid;
  rect: WorldRect;
  pointer = new Vector2();
  targetPointer = new Vector2();
  curvature = 0.11;
  glow = 0.9;
  gain = 1;
  crt = 1;
  visibility = 0;
  worldVisibility = 0;
  mosaic = 0;
  targetMosaic = 0;
  boot = 0;
  started = performance.now();
  reduced: boolean;
  color = new Vector3(0.96, 0.42, 0.27);
  targetColor = this.color.clone();
  bleed = new Vector3(0.84, 0.3, 0.16);
  targetBleed = this.bleed.clone();
  haze = new Vector3(0.5, 0.18, 0.09);
  targetHaze = this.haze.clone();
  renderer: WebGLRenderer;
  world: World3D;
  introLogo: CharGrid;
  target: WebGLRenderTarget;
  densityAtlas: CanvasTexture;
  compositeUniforms: {
    uUI: { value: CanvasTexture };
    uWorld: { value: unknown };
    uGlyphs: { value: CanvasTexture };
    uIntroLogo: { value: CanvasTexture };
    uIntro: { value: Vector3 };
    uGrid: { value: Vector2 };
    uSourceSize: { value: Vector2 };
    uRect: { value: Vector4 };
    uVisibility: { value: number };
    uMosaic: { value: number };
    uTime: { value: number };
    uScan: { value: number };
  };
  glassUniforms: {
    uTerminal: { value: unknown };
    uPhosphor: { value: Vector3 };
    uBleed: { value: Vector3 };
    uHaze: { value: Vector3 };
    uBase: { value: Vector3 };
    uResolution: { value: Vector2 };
    uPointer: { value: Vector2 };
    uTime: { value: number };
    uCurvature: { value: number };
    uGlow: { value: number };
    uGain: { value: number };
    uCRT: { value: number };
    uBoot: { value: number };
  };
  compositeScene = new Scene();
  glassScene = new Scene();
  camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  displayWidth = 0;
  displayHeight = 0;

  constructor(canvas: HTMLCanvasElement, o: RendererOptions) {
    this.canvas = canvas;
    this.grid = new CharGrid(o.cols, o.rows);
    this.rect = o.worldRect;
    this.reduced = o.reduced;
    this.renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: "high-performance" });
    this.renderer.outputColorSpace = LinearSRGBColorSpace;
    const host = { getBoundingClientRect: () => ({ width: this.rect.w * CELL_W, height: this.rect.h * CELL_H }) };
    this.world = new World3D(canvas, host, {
      renderer: this.renderer,
      reduced: o.reduced,
      onScanProgress: o.onScanProgress,
      onScanComplete: o.onScanComplete,
      onError: o.onError,
    });
    this.introLogo = new CharGrid(10, 7);
    o.introMark?.draw(this.introLogo, 0, 0, 0, true);
    this.introLogo.flush();
    this.target = new WebGLRenderTarget(o.cols * CELL_W, o.rows * CELL_H, {
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
      generateMipmaps: true,
      depthBuffer: false,
    });
    const s = o.worldRect;
    this.densityAtlas = createDensityAtlas();
    this.compositeUniforms = {
      uUI: { value: this.grid.texture },
      uWorld: { value: this.world.target.texture },
      uGlyphs: { value: this.densityAtlas },
      uIntroLogo: { value: this.introLogo.texture },
      uIntro: { value: new Vector3() },
      uGrid: { value: new Vector2(o.cols, o.rows) },
      uSourceSize: { value: new Vector2(s.w * CELL_W, s.h * CELL_H) },
      uRect: { value: new Vector4(s.x, s.y, s.w, s.h) },
      uVisibility: { value: 1 },
      uMosaic: { value: 0 },
      uTime: { value: 0 },
      uScan: { value: 0 },
    };
    this.compositeScene.add(
      new Mesh(
        new PlaneGeometry(2, 2),
        new ShaderMaterial({
          vertexShader: FULLSCREEN_VERT,
          fragmentShader: COMPOSITE_FRAG,
          uniforms: this.compositeUniforms,
          depthTest: false,
          depthWrite: false,
        }),
      ),
    );
    this.glassUniforms = {
      uTerminal: { value: this.target.texture },
      uPhosphor: { value: this.color },
      uBleed: { value: this.bleed },
      uHaze: { value: this.haze },
      uBase: { value: new Vector3(...GLASS_BASE) },
      uResolution: { value: new Vector2(o.cols * CELL_W, o.rows * CELL_H) },
      uPointer: { value: this.pointer },
      uTime: { value: 0 },
      uCurvature: { value: this.curvature },
      uGlow: { value: this.glow },
      uGain: { value: 1 },
      uCRT: { value: 1 },
      uBoot: { value: 0 },
    };
    this.glassScene.add(
      new Mesh(
        new PlaneGeometry(2, 2),
        new ShaderMaterial({
          vertexShader: FULLSCREEN_VERT,
          fragmentShader: CRT_GLASS_FRAG,
          uniforms: this.glassUniforms,
          depthTest: false,
          depthWrite: false,
        }),
      ),
    );
    this.resizeCanvas();
  }

  resizeCanvas() {
    const pad = window.innerWidth < 650 ? 8 : 30;
    const scale = Math.min(
      (window.innerWidth - pad) / (this.grid.cols * CELL_W),
      (window.innerHeight - pad) / (this.grid.rows * CELL_H),
      MAX_CSS_SCALE,
    );
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    this.displayWidth = Math.floor(this.grid.cols * CELL_W * scale);
    this.displayHeight = Math.floor(this.grid.rows * CELL_H * scale);
    this.canvas.style.width = `${this.displayWidth}px`;
    this.canvas.style.height = `${this.displayHeight}px`;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.displayWidth, this.displayHeight, false);
    this.glassUniforms.uResolution.value.set(this.displayWidth * dpr, this.displayHeight * dpr);
  }

  reflow(cols: number, rows: number, rect: WorldRect) {
    this.rect = rect;
    this.grid.dispose();
    this.grid = new CharGrid(cols, rows);
    this.compositeUniforms.uUI.value = this.grid.texture;
    this.compositeUniforms.uGrid.value.set(cols, rows);
    this.compositeUniforms.uRect.value.set(rect.x, rect.y, rect.w, rect.h);
    this.compositeUniforms.uSourceSize.value.set(rect.w * CELL_W, rect.h * CELL_H);
    this.target.setSize(cols * CELL_W, rows * CELL_H);
    this.world.resize();
    this.resizeCanvas();
  }

  setColor(p: Palette, immediate = false) {
    this.targetColor.set(...p.rgb);
    this.targetBleed.set(...p.bleed);
    this.targetHaze.set(...p.haze);
    if (immediate || this.reduced) {
      this.color.copy(this.targetColor);
      this.bleed.copy(this.targetBleed);
      this.haze.copy(this.targetHaze);
    }
  }

  setIntro(p: IntroPresentation | null) {
    this.compositeUniforms.uIntro.value.set(p?.x || 0, p?.y || 0, p?.opacity || 0);
  }

  /** Pointer client px -> cell coordinates through the same barrel lens as the shader. */
  locate(clientX: number, clientY: number) {
    const r = this.canvas.getBoundingClientRect();
    const s = (clientX - r.left) / r.width;
    const t = 1 - (clientY - r.top) / r.height;
    const a = s * 2 - 1;
    const o = t * 2 - 1;
    let lx = a * (1 + o * o * this.curvature);
    let ly = o * (1 + a * a * this.curvature * 0.72);
    const w = 1 - Math.min((a * a + o * o) * 0.45, 1);
    lx += this.pointer.x * 0.009 * w;
    ly += this.pointer.y * 0.009 * w;
    return { x: (lx * 0.5 + 0.5) * this.grid.cols, y: (1 - (ly * 0.5 + 0.5)) * this.grid.rows, u: a, v: o };
  }

  draw(now: number, dt: number) {
    if (this.worldVisibility > 0.001 || this.visibility > 0.005) this.world.draw(now);
    this.pointer.lerp(this.targetPointer, 1 - Math.exp(-dt * 4));
    this.visibility += (this.worldVisibility - this.visibility) * (1 - Math.exp(-dt * 12));
    this.mosaic += (this.targetMosaic - this.mosaic) * (1 - Math.exp(-dt * 7));
    this.color.lerp(this.targetColor, 1 - Math.exp(-dt * 8));
    this.bleed.lerp(this.targetBleed, 1 - Math.exp(-dt * 8));
    this.haze.lerp(this.targetHaze, 1 - Math.exp(-dt * 8));
    this.compositeUniforms.uVisibility.value = this.visibility * (1 - this.world.fade);
    this.compositeUniforms.uMosaic.value = this.mosaic;
    this.compositeUniforms.uTime.value = now * 0.001;
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.compositeScene, this.camera);
    const g = this.glassUniforms;
    g.uTime.value = this.reduced ? 0 : now * 0.001;
    g.uCurvature.value = this.curvature;
    g.uGlow.value = this.glow;
    g.uGain.value = this.gain;
    g.uCRT.value = this.crt;
    g.uBoot.value = this.boot;
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.glassScene, this.camera);
  }

  dispose() {
    const disposeScene = (scene: Scene) =>
      scene.traverse((obj) => {
        const m = obj as Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material) (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
      });
    disposeScene(this.compositeScene);
    disposeScene(this.glassScene);
    this.world.dispose();
    this.grid.dispose();
    this.introLogo.dispose();
    this.densityAtlas.dispose();
    this.target.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
