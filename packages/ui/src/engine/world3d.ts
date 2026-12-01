/**
 * 3D ASCII field. Same raster approach, camera, orbit, auto-rotation, mode fade-swap, zoom and scan as the
 * original engine; the three scenes are Fresco subjects built from the original primitives:
 *   scan      - radar disc with sweep arm, scanner core, five chain nodes linked by packet curves
 *   agent     - holder-only agent terminal: monitor, reply bubble, lock gate, wallet and token coin
 *   portfolio - stacked portfolio windows with live bars, coin stacks per chain, orbit ring
 * Every mesh uses one grey ShaderMaterial (tone x lambert + scan band); the composite pass turns luma into glyphs.
 */
import {
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  EdgesGeometry,
  ExtrudeGeometry,
  Group,
  Line,
  LineBasicMaterial,
  LineLoop,
  LineSegments,
  LinearFilter,
  Mesh,
  type Object3D,
  OctahedronGeometry,
  PerspectiveCamera,
  Scene,
  ShaderMaterial,
  Shape,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  WebGLRenderTarget,
  type WebGLRenderer,
} from "three";
import { WORLD_FRAG, WORLD_VERT } from "./shaders";

export type ModeId = "scan" | "agent" | "portfolio";

const grey = (v: number) => new Color(v, v, v);
const AUTO_ROTATE_RAD_PER_S = (Math.PI * 2) / 28;
const LOOK_Y: Record<ModeId, number> = { scan: 1.25, agent: 1.05, portfolio: 1.05 };

type P3 = [number, number, number];

function lineFromPoints(points: P3[], tone = 0.42, loop = false) {
  const geometry = new BufferGeometry().setFromPoints(points.map((p) => new Vector3(...p)));
  const material = new LineBasicMaterial({ color: grey(tone) });
  return loop ? new LineLoop(geometry, material) : new Line(geometry, material);
}

function circle(r: number, y: number, segments = 48, sx = 1, sz = 1, cz = 0): P3[] {
  const pts: P3[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push([Math.cos(a) * r * sx, y, Math.sin(a) * r * sz + cz]);
  }
  return pts;
}

function roundedPanelGeometry(w: number, h: number, r = 0.13, depth = 0.15) {
  const s = new Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  const g = new ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelSize: 0.035,
    bevelThickness: 0.035,
    steps: 1,
    curveSegments: 7,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

interface WorldOptions {
  renderer: WebGLRenderer;
  reduced: boolean;
  onScanProgress?: (p: number) => void;
  onScanComplete?: () => void;
  onError?: () => void;
}

interface Host {
  getBoundingClientRect(): { width: number; height: number };
}

export class World3D {
  host: Host;
  options: WorldOptions;
  renderer: WebGLRenderer;
  canvas: HTMLCanvasElement;
  mode: ModeId = "scan";
  pendingMode: ModeId | null = null;
  transitionAt = 0;
  alive = true;
  reduced: boolean;
  auto: boolean;
  dragging = false;
  hasZoomed = false;
  motionTime = 0;
  lastTime = 0;
  rotationY = 0;
  yaw = 0.3;
  targetYaw = 0.3;
  pitch = 0.22;
  targetPitch = 0.22;
  distance = 13.2;
  targetDistance = 13.2;
  baseDistance = 13.2;
  fade = 0;
  fadeTarget = 0;
  materials = new Map<number, ShaderMaterial>();
  scanUniform = { value: -1 };
  scanStart = -1;
  packetPaths: { curve: CatmullRomCurve3; packet: Mesh; phase: number }[] = [];
  scene = new Scene();
  camera = new PerspectiveCamera(32, 1, 0.1, 80);
  target: WebGLRenderTarget;
  groups: Record<ModeId, Group>;

  // animated parts
  scanCore!: Mesh;
  scanRing!: Mesh;
  sweep!: Group;
  blips: Mesh[] = [];
  chainNodes: Mesh[] = [];
  replyDots: Mesh[] = [];
  caret!: Mesh;
  coin!: Group;
  bubble!: Group;
  appBars: Mesh[] = [];
  stacks: Group[] = [];

  private onLost = (e: Event) => {
    e.preventDefault();
    this.alive = false;
    this.options.onError?.();
  };
  private onRestored = () => location.reload();

  constructor(canvas: HTMLCanvasElement, host: Host, options: WorldOptions) {
    this.canvas = canvas;
    this.host = host;
    this.options = options;
    this.renderer = options.renderer;
    this.reduced = options.reduced;
    this.auto = !this.reduced;
    this.scene.background = new Color(0);
    this.target = new WebGLRenderTarget(1, 1, { minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: true });
    this.groups = { scan: this.buildScan(), agent: this.buildAgent(), portfolio: this.buildPortfolio() };
    for (const [id, g] of Object.entries(this.groups)) {
      g.visible = id === this.mode;
      this.scene.add(g);
    }
    this.resize();
    canvas.addEventListener("webglcontextlost", this.onLost);
    canvas.addEventListener("webglcontextrestored", this.onRestored);
  }

  material(tone: number) {
    if (!this.materials.has(tone))
      this.materials.set(
        tone,
        new ShaderMaterial({
          vertexShader: WORLD_VERT,
          fragmentShader: WORLD_FRAG,
          uniforms: { uTone: { value: tone }, uScan: this.scanUniform },
        }),
      );
    return this.materials.get(tone)!;
  }

  solid(geometry: BufferGeometry, tone = 0.24, edge = 0.62) {
    const m = new Mesh(geometry, this.material(tone));
    if (edge) m.add(new LineSegments(new EdgesGeometry(geometry, 28), new LineBasicMaterial({ color: grey(edge) })));
    return m;
  }

  box(parent: Object3D, x: number, y: number, z: number, w: number, h: number, d: number, tone = 0.2, edge = 0.6) {
    const m = this.solid(new BoxGeometry(w, h, d), tone, edge);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }

  link(parent: Object3D, points: P3[], phase = 0) {
    const curve = new CatmullRomCurve3(points.map((p) => new Vector3(...p)));
    parent.add(
      lineFromPoints(
        curve.getPoints(44).map((p) => p.toArray() as P3),
        0.34,
      ),
    );
    const packet = this.solid(new OctahedronGeometry(0.085), 0.95, 0);
    parent.add(packet);
    this.packetPaths.push({ curve, packet, phase });
  }

  /* ---------- SCAN: multi-chain DEX scanner ---------- */
  buildScan() {
    const t = new Group();
    t.name = "Radar sweep over five chains feeding one scanner core";
    const disc = this.solid(new CylinderGeometry(2.55, 2.55, 0.12, 48), 0.12, 0.72);
    disc.position.set(0, -1.05, 0.55);
    t.add(disc);
    for (const r of [0.85, 1.65, 2.35]) t.add(lineFromPoints(circle(r, -0.98, 56, 1, 1, 0.55), 0.4, true));
    t.add(
      lineFromPoints(
        [
          [-2.4, -0.98, 0.55],
          [2.4, -0.98, 0.55],
        ],
        0.28,
      ),
    );
    t.add(
      lineFromPoints(
        [
          [0, -0.98, -1.8],
          [0, -0.98, 2.9],
        ],
        0.28,
      ),
    );
    this.sweep = new Group();
    this.sweep.position.set(0, -0.95, 0.55);
    t.add(this.sweep);
    this.box(this.sweep, 1.2, 0.03, 0, 2.4, 0.05, 0.09, 0.95, 0);
    this.box(this.sweep, 1.05, 0.02, 0.22, 2.0, 0.03, 0.16, 0.45, 0);
    this.box(this.sweep, 0.95, 0.01, 0.46, 1.6, 0.02, 0.18, 0.22, 0);
    const blipSpots: [number, number][] = [
      [1.1, 0.4],
      [-1.4, 1.1],
      [0.5, -1.6],
      [-0.7, -0.9],
      [1.9, -0.6],
      [-1.9, 0.2],
    ];
    for (const [x, z] of blipSpots) {
      const b = this.box(t, x, -0.78, z + 0.55, 0.16, 0.42, 0.16, 0.7, 0);
      this.blips.push(b);
    }
    this.scanCore = this.solid(new OctahedronGeometry(0.55), 0.7, 0.8);
    this.scanCore.position.set(0, 2.55, -0.2);
    t.add(this.scanCore);
    this.scanRing = this.solid(new TorusGeometry(0.95, 0.06, 6, 40), 0.55, 0);
    this.scanRing.position.copy(this.scanCore.position);
    t.add(this.scanRing);
    const handle = this.box(t, 0.95, 1.7, -0.2, 0.16, 0.9, 0.16, 0.5, 0.6);
    handle.rotation.z = 0.7;
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI * 0.95 + (i / 4) * Math.PI * 0.9 - 0.08;
      const x = Math.cos(a) * 3.75;
      const z = Math.sin(a) * -1.2 + 1.25;
      const node = this.solid(new CylinderGeometry(0.42, 0.42, 0.3, 6), 0.27, 0.61);
      node.position.set(x, 0.55 + (i % 2) * 0.35, z);
      t.add(node);
      this.chainNodes.push(node);
      this.link(
        t,
        [
          [x * 0.95, node.position.y + 0.2, z],
          [x * 0.6, 1.9, z * 0.4],
          [0, 2.5, -0.2],
        ],
        i * 0.2,
      );
    }
    t.add(lineFromPoints(circle(4.3, -1.37, 64, 1, 0.32, 0.8), 0.15, true));
    return t;
  }

  /* ---------- AGENT: holder-only AI agent terminal ---------- */
  buildAgent() {
    const t = new Group();
    t.name = "Agent terminal with reply bubble, holder lock, wallet and token";
    const mon = new Group();
    mon.position.set(-0.3, 1.45, -0.65);
    t.add(mon);
    mon.add(this.solid(roundedPanelGeometry(4.5, 3.0, 0.17, 0.2), 0.1, 0.82));
    this.box(mon, 0, 1.1, 0.15, 4.1, 0.4, 0.025, 0.22, 0);
    for (let i = 0; i < 3; i++) this.box(mon, -1.85 + i * 0.26, 1.1, 0.18, 0.09, 0.09, 0.02, 0.65, 0);
    const rows = [3.1, 2.2, 2.7, 1.6, 2.4];
    rows.forEach((w, i) => this.box(mon, -1.85 + w / 2, 0.55 - i * 0.36, 0.16, w, 0.11, 0.02, i === 0 ? 0.6 : 0.38, 0));
    this.caret = this.box(mon, -1.75, -1.03, 0.17, 0.16, 0.24, 0.025, 0.95, 0);
    this.box(mon, 0, -2.0, -0.2, 0.5, 0.9, 0.3, 0.16, 0.6);
    this.box(mon, 0, -2.45, -0.1, 2.0, 0.12, 1.0, 0.16, 0.62);

    this.bubble = new Group();
    this.bubble.position.set(2.75, 2.75, 0.45);
    t.add(this.bubble);
    this.bubble.add(this.solid(roundedPanelGeometry(1.7, 0.95, 0.25, 0.14), 0.2, 0.85));
    const tail = new Shape();
    tail.moveTo(-0.45, -0.4);
    tail.lineTo(-0.75, -0.85);
    tail.lineTo(-0.05, -0.4);
    tail.closePath();
    const tailMesh = this.solid(new ExtrudeGeometry(tail, { depth: 0.14, bevelEnabled: false }), 0.2, 0.7);
    tailMesh.position.z = -0.07;
    this.bubble.add(tailMesh);
    for (let i = 0; i < 3; i++) {
      const d = this.solid(new SphereGeometry(0.11, 10, 8), 0.9, 0);
      d.position.set(-0.42 + i * 0.42, 0, 0.13);
      this.bubble.add(d);
      this.replyDots.push(d);
    }

    const lock = new Group();
    lock.position.set(-3.45, 2.4, 0.2);
    this.box(lock, 0, 0, 0, 0.9, 0.72, 0.25, 0.45, 0.82);
    const shackle = this.solid(new TorusGeometry(0.29, 0.08, 7, 24, Math.PI), 0.6, 0);
    shackle.position.y = 0.36;
    lock.add(shackle);
    this.box(lock, 0, -0.02, 0.15, 0.1, 0.26, 0.018, 0.04, 0);
    t.add(lock);

    const wallet = new Group();
    wallet.position.set(-3.3, -0.65, 1.55);
    wallet.rotation.y = 0.35;
    t.add(wallet);
    this.box(wallet, 0, 0, 0, 1.5, 1.0, 0.32, 0.3, 0.8);
    this.box(wallet, 0.38, 0.0, 0.18, 0.75, 0.42, 0.06, 0.55, 0.5);
    this.box(wallet, 0.5, 0.0, 0.23, 0.12, 0.12, 0.02, 0.95, 0);

    this.coin = new Group();
    this.coin.position.set(3.2, -0.45, 1.6);
    t.add(this.coin);
    const coinBody = this.solid(new CylinderGeometry(0.62, 0.62, 0.14, 28), 0.5, 0.75);
    coinBody.rotation.x = Math.PI / 2;
    this.coin.add(coinBody);
    const coinRim = this.solid(new TorusGeometry(0.44, 0.04, 5, 28), 0.85, 0);
    coinRim.position.z = 0.08;
    this.coin.add(coinRim);

    this.link(
      t,
      [
        [-3.2, -0.15, 1.5],
        [-3.7, 1.0, 1.0],
        [-3.45, 2.0, 0.3],
      ],
      0.1,
    );
    this.link(
      t,
      [
        [-3.0, 2.5, 0.2],
        [-2.6, 2.0, -0.2],
        [-2.3, 1.6, -0.5],
      ],
      0.45,
    );
    this.link(
      t,
      [
        [1.9, 1.6, -0.4],
        [2.3, 2.1, 0.1],
        [2.6, 2.3, 0.4],
      ],
      0.8,
    );
    this.link(
      t,
      [
        [3.1, 0.15, 1.5],
        [2.6, 0.5, 0.6],
        [1.9, 0.6, -0.4],
      ],
      0.3,
    );
    t.add(
      lineFromPoints(
        [
          [-4.8, -1.35, 1.9],
          [4.35, -1.35, 1.9],
        ],
        0.12,
      ),
    );
    return t;
  }

  /* ---------- PORTFOLIO: non-custodial multi-wallet view ---------- */
  buildPortfolio() {
    const t = new Group();
    t.name = "Portfolio windows with live bars and coin stacks per chain";
    const e = new Group();
    e.position.set(0, 1.92, -0.45);
    t.add(e);
    for (let s = 2; s >= 0; s--) {
      const r = this.solid(roundedPanelGeometry(5.15, 3.15, 0.13, 0.12), s === 0 ? 0.1 : 0.07, s === 0 ? 0.85 : 0.31);
      r.position.set(s * 0.22, s * 0.17, -s * 0.43);
      e.add(r);
    }
    this.box(e, 0, 1.17, 0.11, 4.73, 0.36, 0.027, 0.22, 0);
    for (let s = 0; s < 3; s++) this.box(e, -2.07 + s * 0.28, 1.17, 0.14, 0.09, 0.09, 0.02, 0.65, 0);
    for (let s = 0; s < 5; s++) {
      const bar = this.box(e, -1.85 + s * 0.42, -0.12, 0.14, 0.24, 0.7 + s * 0.17, 0.04, 0.35 + s * 0.08, 0.31);
      this.appBars.push(bar);
    }
    const spark: P3[] = [];
    for (let i = 0; i <= 12; i++) spark.push([0.45 + i * 0.15, 0.25 + Math.sin(i * 0.9) * 0.22 + i * 0.04, 0.16]);
    e.add(lineFromPoints(spark, 0.8));
    for (let s = 0; s < 3; s++) this.box(e, 1.3, -0.45 - s * 0.32, 0.14, 1.35 - (s % 2) * 0.35, 0.1, 0.028, 0.39, 0);
    this.box(e, 1.2, -1.09, 0.14, 1.43, 0.3, 0.035, 0.59, 0);
    for (let s = 0; s < 5; s++) {
      const stack = new Group();
      stack.position.set(-2.65 + s * 1.31, -1.3, 1.43 + (s % 2) * 0.17);
      t.add(stack);
      for (let k = 0; k < 4; k++) {
        const c = this.solid(new CylinderGeometry(0.42, 0.42, 0.13, 20), 0.27 + k * 0.05, 0.61);
        c.position.y = 0.08 + k * 0.17;
        stack.add(c);
      }
      this.stacks.push(stack);
      const a = stack.position.x;
      this.link(
        t,
        [
          [a, -0.55, stack.position.z],
          [a * 0.85, -0.2, 0.6],
          [a * 0.7, 0.5, -0.22],
        ],
        s * 0.19,
      );
    }
    t.add(lineFromPoints(circle(3.9, -1.37, 64, 1, 1.3 / 3.9, 0.8), 0.15, true));
    return t;
  }

  resize() {
    const { width, height } = this.host.getBoundingClientRect();
    this.target.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.baseDistance = width < 500 ? 14.3 : 13.2;
    if (!this.hasZoomed) this.targetDistance = this.baseDistance;
  }

  setMode(mode: ModeId) {
    if (!this.groups[mode] || (mode === this.mode && !this.pendingMode)) return;
    this.pendingMode = mode;
    this.transitionAt = performance.now();
    this.fadeTarget = 1;
    if (this.reduced) this.swapMode();
  }

  swapMode() {
    if (!this.pendingMode) return;
    this.mode = this.pendingMode;
    this.pendingMode = null;
    for (const [id, g] of Object.entries(this.groups)) g.visible = id === this.mode;
    this.reset();
    this.fadeTarget = 0;
  }

  zoom(dir: number) {
    this.targetDistance = Math.max(8, Math.min(23, this.targetDistance + dir * 0.65));
    this.hasZoomed = true;
  }

  reset() {
    this.targetYaw = 0.3;
    this.targetPitch = 0.22;
    this.targetDistance = this.baseDistance;
    this.hasZoomed = false;
  }

  startScan() {
    this.scanStart = performance.now();
  }

  draw(now: number) {
    if (!this.alive) return;
    const dt = Math.min(0.12, this.lastTime ? (now - this.lastTime) / 1000 : 0.016);
    this.lastTime = now;
    if (!this.reduced) this.motionTime += dt;
    const n = this.motionTime;
    if (this.pendingMode && now - this.transitionAt > 210) this.swapMode();
    if (this.auto && !this.reduced) this.rotationY += dt * AUTO_ROTATE_RAD_PER_S;
    for (const g of Object.values(this.groups)) g.rotation.y = this.rotationY;
    const k = 1 - Math.exp(-dt * 9);
    this.yaw += (this.targetYaw - this.yaw) * k;
    this.pitch += (this.targetPitch - this.pitch) * k;
    this.distance += (this.targetDistance - this.distance) * k;
    this.fade += (this.fadeTarget - this.fade) * (1 - Math.exp(-dt * 15));
    const look = new Vector3(0, LOOK_Y[this.mode], 0.25);
    this.camera.position.set(
      Math.sin(this.yaw) * Math.cos(this.pitch) * this.distance,
      Math.sin(this.pitch) * this.distance + look.y,
      Math.cos(this.yaw) * Math.cos(this.pitch) * this.distance,
    );
    this.camera.lookAt(look);

    // scan
    this.sweep.rotation.y = -n * 1.4;
    this.scanCore.position.y = 2.55 + Math.sin(n * 0.63) * 0.08;
    this.scanRing.position.y = this.scanCore.position.y;
    this.scanCore.rotation.y = n * 0.7;
    this.scanCore.rotation.z = n * 0.25;
    this.scanRing.rotation.x = Math.PI / 2 + Math.sin(n * 0.5) * 0.25;
    this.scanRing.rotation.y = n * 0.4;
    const sweepAngle = (((n * 1.4) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    this.blips.forEach((b, i) => {
      const a = (Math.atan2(-(b.position.z - 0.55), b.position.x) + Math.PI * 2) % (Math.PI * 2);
      const since = (((a + sweepAngle) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      b.scale.y = 0.25 + Math.max(0, 1 - since / 2.2) * 1.4 + (i % 3) * 0.08;
    });
    this.chainNodes.forEach((c, i) => {
      c.position.y = 0.55 + (i % 2) * 0.35 + Math.sin(n * 0.7 + i) * 0.06;
      c.rotation.y = n * 0.3 + i;
    });

    // agent
    this.replyDots.forEach((d, i) => {
      d.position.y = Math.max(0, Math.sin(n * 4 - i * 0.7)) * 0.16;
    });
    this.bubble.position.y = 2.75 + Math.sin(n * 0.8) * 0.06;
    this.caret.visible = this.reduced || Math.floor(n * 1.6) % 2 === 0;
    this.coin.rotation.y = n * 1.1;

    // portfolio
    this.appBars.forEach((b, i) => {
      b.scale.y = 0.84 + Math.sin(n * 0.65 + i * 0.8) * 0.16;
    });
    this.stacks.forEach((s, i) => {
      s.scale.y = 0.7 + Math.pow((Math.sin(n * 1.7 - i * 1.25) + 1) * 0.5, 2) * 0.72;
    });

    for (const { curve, packet, phase } of this.packetPaths) {
      packet.position.copy(curve.getPoint((n * 0.19 + phase) % 1));
      packet.rotation.y = n;
    }
    if (this.scanStart >= 0) {
      const p = Math.min(1, (now - this.scanStart) / 3000);
      this.scanUniform.value = -1.8 + p * 7;
      this.options.onScanProgress?.(p);
      if (p === 1) {
        this.scanStart = -1;
        this.scanUniform.value = -1;
        this.options.onScanComplete?.();
      }
    }
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.scene, this.camera);
  }

  get components() {
    return this.groups[this.mode].name;
  }

  dispose() {
    this.canvas.removeEventListener("webglcontextlost", this.onLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onRestored);
    this.alive = false;
    this.scene.traverse((obj) => {
      const m = obj as Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
    });
    this.materials.clear();
    this.target.dispose();
  }
}
