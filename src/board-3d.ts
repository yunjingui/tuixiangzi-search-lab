import * as THREE from "three";
import type { Board, Direction, State } from "./core/model.ts";

const VIEW_MODE_KEY = "sokoban-view-mode";
const VIEW_MODE_EVENT = "sokoban-view-mode-change";

export type ViewMode = "3d" | "2d";

export function getSavedViewMode(): ViewMode {
  try {
    return localStorage.getItem(VIEW_MODE_KEY) === "2d" ? "2d" : "3d";
  } catch {
    return "3d";
  }
}

export function setSavedViewMode(mode: ViewMode): void {
  try {
    localStorage.setItem(VIEW_MODE_KEY, mode);
  } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent<ViewMode>(VIEW_MODE_EVENT, { detail: mode }));
}

export function onViewModeChange(fn: (mode: ViewMode) => void): () => void {
  const handler = (e: Event) => {
    const mode = (e as CustomEvent<ViewMode>).detail;
    if (mode === "3d" || mode === "2d") fn(mode);
  };
  window.addEventListener(VIEW_MODE_EVENT, handler);
  return () => window.removeEventListener(VIEW_MODE_EVENT, handler);
}

export interface Board3DDeco {
  cls?: string;
  label?: string;
}

export interface Board3DOptions {
  /** 固定高度或 CSS 高度，默认自适应容器。 */
  height?: number;
  /** 点击 3D 棋盘格回调。 */
  onCellClick?: (cell: number) => void;
}

interface AnimatedPiece {
  group: THREE.Group;
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  t: number;
  duration: number;
  hop: number;
  baseY: number;
}

interface BoxVisual extends AnimatedPiece {
  cell: number;
  bodyMat: THREE.MeshStandardMaterial;
  frameMat: THREE.MeshStandardMaterial;
  halo: THREE.Mesh;
  placed: boolean;
}

interface RippleVisual {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
}

const DIR_YAW: Record<Direction, number> = {
  down: 0,
  right: Math.PI / 2,
  up: Math.PI,
  left: -Math.PI / 2,
};

const DIR_VEC: Record<Direction, [number, number]> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

function shortestAngleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

/**
 * Three.js 3D 推箱子棋盘渲染器（Gruvbox 暖暗积木仓库风）：
 * - 零外部模型依赖，完全程序化几何体 + 实时软阴影 + 丝滑滑动/转向动画
 * - 支持鼠标拖拽旋转视角、滚轮缩放、点击格子交互、3D 地板贴花（坐标/最优解方向箭头）
 * - 支持优雅销毁与无 WebGL 环境安全降级
 */
export class Board3D {
  readonly el: HTMLElement;
  readonly available: boolean;

  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private boardGroup = new THREE.Group();
  private pieceGroup = new THREE.Group();
  private decoGroup = new THREE.Group();
  private fxGroup = new THREE.Group();

  private board: Board | null = null;
  private curState: State | null = null;

  // 实体缓存
  private floorHits: { mesh: THREE.Mesh; cell: number }[] = [];
  private goalRings: THREE.Mesh[] = [];
  private playerVisual: AnimatedPiece | null = null;
  private playerYaw = 0;
  private playerTargetYaw = 0;
  private bumpDir: Direction | null = null;
  private bumpAge = 1;
  private boxes = new Map<number, BoxVisual>();
  private ripples: RippleVisual[] = [];
  private decoTextures = new Map<string, THREE.CanvasTexture>();
  private decoMeshes: THREE.Mesh[] = [];

  // 相机轨道参数（默认正前方微斜 3/4 视角，方向键与画面完全同向！）
  private defaultTheta = 0;
  private defaultPhi = 0.66;
  private defaultDist = 9.5;
  private theta = 0;
  private phi = 0.66;
  private dist = 9.5;
  private targetTheta = 0;
  private targetPhi = 0.66;
  private targetDist = 9.5;
  private topDown = false;

  // 交互状态
  private dragging = false;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private movedPx = 0;
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private onCellClickCb: ((cell: number) => void) | null = null;

  // 生命周期
  private rafId = 0;
  private lastTime = 0;
  private elapsed = 0;
  private disposed = false;
  private resizeObs: ResizeObserver | null = null;
  private canvasEl: HTMLCanvasElement | null = null;

  constructor(host: HTMLElement, opts: Board3DOptions = {}) {
    this.onCellClickCb = opts.onCellClick ?? null;
    this.el = document.createElement("div");
    this.el.className = "b3d-viewport";
    if (opts.height) this.el.style.height = `${opts.height}px`;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1d2021);
    this.scene.add(this.boardGroup, this.decoGroup, this.pieceGroup, this.fxGroup);

    this.camera = new THREE.PerspectiveCamera(38, 1.35, 0.1, 100);

    try {
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      this.renderer = renderer;
      this.canvasEl = renderer.domElement;
      this.canvasEl.className = "b3d-canvas";
      this.el.append(this.canvasEl);
      this.available = true;
    } catch {
      this.available = false;
      return;
    }

    // 灯光系统：暖白主光（投影）+ 半球环境光 + 青色冷轮廓补光
    const hemi = new THREE.HemisphereLight(0xfbf1c7, 0x282828, 0.92);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff4d6, 1.35);
    key.position.set(5.5, 11.5, 6.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 30;
    const d = 8.5;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    key.shadow.bias = -0.0008;
    key.shadow.radius = 2.5;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x83a598, 0.45);
    rim.position.set(-6, 5, -7);
    this.scene.add(rim);

    // 3D 浮层快捷按钮（复位视角 / 俯视切换）
    const hud = document.createElement("div");
    hud.className = "b3d-hud";
    const viewBtn = document.createElement("button");
    viewBtn.type = "button";
    viewBtn.className = "b3d-hud-btn";
    viewBtn.textContent = "俯视";
    viewBtn.title = "切换 3D 俯视 / 斜视视角";
    viewBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.topDown = !this.topDown;
      this.targetPhi = this.topDown ? 0.16 : this.defaultPhi;
      this.targetTheta = this.defaultTheta;
      viewBtn.textContent = this.topDown ? "斜视" : "俯视";
    });
    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "b3d-hud-btn";
    resetBtn.textContent = "复位视角";
    resetBtn.title = "恢复默认 3D 视角（也可双击画布）";
    resetBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.topDown = false;
      viewBtn.textContent = "俯视";
      this.resetCamera();
    });
    const tip = document.createElement("span");
    tip.className = "b3d-hud-tip";
    tip.textContent = "拖拽旋转 · 滚轮缩放";
    hud.append(tip, viewBtn, resetBtn);
    this.el.append(hud);

    host.append(this.el);
    this.bindPointerEvents();
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(this.el);
    this.resize();
    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  onCellClick(fn: (cell: number) => void): void {
    this.onCellClickCb = fn;
  }

  resetCamera(): void {
    this.targetTheta = this.defaultTheta;
    this.targetPhi = this.defaultPhi;
    this.targetDist = this.defaultDist;
  }

  syncSize(): void {
    this.resize();
  }

  private bindPointerEvents(): void {
    const c = this.canvasEl;
    if (!c) return;

    c.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      this.dragging = true;
      this.pointerDownX = e.clientX;
      this.pointerDownY = e.clientY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.movedPx = 0;
      c.setPointerCapture(e.pointerId);
      c.classList.add("is-dragging");
    });

    c.addEventListener("pointermove", (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.movedPx += Math.hypot(dx, dy);
      this.targetTheta -= dx * 0.0085;
      this.targetPhi = Math.max(0.14, Math.min(1.22, this.targetPhi - dy * 0.0065));
    });

    const endDrag = (e: PointerEvent) => {
      if (!this.dragging) return;
      this.dragging = false;
      c.classList.remove("is-dragging");
      try { c.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
      if (this.movedPx < 6 && this.onCellClickCb) {
        this.pickCell(e.clientX, e.clientY);
      }
    };
    c.addEventListener("pointerup", endDrag);
    c.addEventListener("pointercancel", endDrag);

    c.addEventListener("dblclick", () => this.resetCamera());

    c.addEventListener("wheel", (e) => {
      e.preventDefault();
      const factor = e.deltaY > 0 ? 1.08 : 0.92;
      this.targetDist = Math.max(4.8, Math.min(18, this.targetDist * factor));
    }, { passive: false });
  }

  private pickCell(clientX: number, clientY: number): void {
    if (!this.canvasEl || !this.floorHits.length) return;
    const rect = this.canvasEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.floorHits.map((f) => f.mesh), false);
    if (hits.length > 0) {
      const hitMesh = hits[0].object;
      const found = this.floorHits.find((f) => f.mesh === hitMesh);
      if (found !== undefined) this.onCellClickCb?.(found.cell);
    }
  }

  private cellToWorld(cell: number): [number, number] {
    const b = this.board!;
    const gx = cell % b.width;
    const gy = Math.floor(cell / b.width);
    return [gx - (b.width - 1) / 2, gy - (b.height - 1) / 2];
  }

  /** 构建或切换棋盘静态地形（底板、地板、3D 墙体、发光目标点）。 */
  private buildBoard(board: Board): void {
    this.board = board;
    this.clearGroup(this.boardGroup);
    this.clearGroup(this.pieceGroup);
    this.clearGroup(this.decoGroup);
    this.floorHits = [];
    this.goalRings = [];
    this.boxes.clear();
    this.playerVisual = null;
    this.decoMeshes = [];

    const maxDim = Math.max(board.width, board.height);
    this.defaultDist = Math.max(6.6, maxDim * 1.36);
    this.defaultTheta = 0;
    this.defaultPhi = 0.64;
    this.theta = this.targetTheta = this.defaultTheta;
    this.phi = this.targetPhi = this.defaultPhi;
    this.dist = this.targetDist = this.defaultDist;

    // 底座托盘
    const baseGeo = new THREE.BoxGeometry(board.width + 0.36, 0.28, board.height + 0.36);
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x181a1b, roughness: 0.92, metalness: 0.08 });
    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    baseMesh.position.y = -0.18;
    baseMesh.receiveShadow = true;
    this.boardGroup.add(baseMesh);

    const floorGeo = new THREE.BoxGeometry(0.95, 0.08, 0.95);
    const floorMatA = new THREE.MeshStandardMaterial({ color: 0x32302f, roughness: 0.86, metalness: 0.06 });
    const floorMatB = new THREE.MeshStandardMaterial({ color: 0x2c2a29, roughness: 0.88, metalness: 0.06 });

    const wallBodyGeo = new THREE.BoxGeometry(0.96, 0.72, 0.96);
    const wallCapGeo = new THREE.BoxGeometry(0.88, 0.12, 0.88);
    const wallBodyMat = new THREE.MeshStandardMaterial({ color: 0x504945, roughness: 0.82, metalness: 0.08 });
    const wallCapMat = new THREE.MeshStandardMaterial({ color: 0x665c54, roughness: 0.72, metalness: 0.1 });

    const goalPadGeo = new THREE.CylinderGeometry(0.32, 0.36, 0.05, 24);
    const goalPadMat = new THREE.MeshStandardMaterial({
      color: 0x79740e,
      emissive: 0x4b5514,
      emissiveIntensity: 0.65,
      roughness: 0.45,
      metalness: 0.15,
    });
    const goalRingGeo = new THREE.TorusGeometry(0.34, 0.036, 10, 28);
    const goalRingMat = new THREE.MeshStandardMaterial({
      color: 0xb8bb26,
      emissive: 0x98971a,
      emissiveIntensity: 0.85,
      roughness: 0.35,
    });

    for (let i = 0; i < board.terrain.length; i++) {
      const t = board.terrain[i];
      if (t === "void") continue;
      const [wx, wz] = this.cellToWorld(i);
      const gx = i % board.width;
      const gy = Math.floor(i / board.width);

      if (t === "wall") {
        const body = new THREE.Mesh(wallBodyGeo, wallBodyMat);
        body.position.set(wx, 0.36, wz);
        body.castShadow = true;
        body.receiveShadow = true;
        const cap = new THREE.Mesh(wallCapGeo, wallCapMat);
        cap.position.set(wx, 0.76, wz);
        cap.castShadow = true;
        cap.receiveShadow = true;
        this.boardGroup.add(body, cap);
      } else {
        const tile = new THREE.Mesh(floorGeo, (gx + gy) % 2 === 0 ? floorMatA : floorMatB);
        tile.position.set(wx, -0.02, wz);
        tile.receiveShadow = true;
        this.boardGroup.add(tile);
        this.floorHits.push({ mesh: tile, cell: i });

        if (t === "goal") {
          const pad = new THREE.Mesh(goalPadGeo, goalPadMat);
          pad.position.set(wx, 0.025, wz);
          pad.receiveShadow = true;
          const ring = new THREE.Mesh(goalRingGeo, goalRingMat);
          ring.rotation.x = Math.PI / 2;
          ring.position.set(wx, 0.06, wz);
          this.boardGroup.add(pad, ring);
          this.goalRings.push(ring);
        }
      }
    }

    // 创建可爱的 3D 仓库机器人
    this.playerVisual = this.createPlayerVisual(board.initial.player);
    this.pieceGroup.add(this.playerVisual.group);
  }

  private createPlayerVisual(cell: number): AnimatedPiece {
    const g = new THREE.Group();
    const [wx, wz] = this.cellToWorld(cell);

    // 身体（暖白磨砂机身）
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xfbf1c7, roughness: 0.42, metalness: 0.12 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.56, 0.52), bodyMat);
    body.position.y = 0.38;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    // 顶部圆顶帽
    const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.1, 16), bodyMat);
    dome.position.y = 0.7;
    dome.castShadow = true;
    g.add(dome);

    // 天线 + 青绿发光顶珠
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.024, 0.16, 8),
      new THREE.MeshStandardMaterial({ color: 0x928374, metalness: 0.5, roughness: 0.4 }),
    );
    stem.position.y = 0.82;
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.065, 12, 12),
      new THREE.MeshStandardMaterial({ color: 0x8ec07c, emissive: 0x8ec07c, emissiveIntensity: 0.9, roughness: 0.25 }),
    );
    bulb.position.y = 0.92;
    g.add(stem, bulb);

    // 深色面罩（面向 +Z）
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.44, 0.22, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x1d2021, roughness: 0.25, metalness: 0.35 }),
    );
    visor.position.set(0, 0.43, 0.25);
    g.add(visor);

    // 两只发光橙色 LED 大眼睛
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0xfe8019, emissive: 0xfe8019, emissiveIntensity: 1.4, roughness: 0.2 });
    const eyeGeo = new THREE.SphereGeometry(0.052, 12, 12);
    const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
    eyeL.position.set(-0.11, 0.43, 0.28);
    const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
    eyeR.position.set(0.11, 0.43, 0.28);
    g.add(eyeL, eyeR);

    // 底部小轮座
    const footMat = new THREE.MeshStandardMaterial({ color: 0x3c3836, roughness: 0.7, metalness: 0.2 });
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.27, 0.1, 16), footMat);
    foot.position.y = 0.06;
    foot.castShadow = true;
    g.add(foot);

    g.position.set(wx, 0, wz);
    return { group: g, fromX: wx, fromZ: wz, toX: wx, toZ: wz, t: 1, duration: 0.16, hop: 0.13, baseY: 0 };
  }

  private createBoxVisual(cell: number, placed: boolean): BoxVisual {
    const g = new THREE.Group();
    const [wx, wz] = this.cellToWorld(cell);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: placed ? 0x98971a : 0xd79921,
      emissive: placed ? 0x4d5d14 : 0x3b2204,
      emissiveIntensity: placed ? 0.5 : 0.14,
      roughness: 0.48,
      metalness: 0.14,
    });
    const frameMat = new THREE.MeshStandardMaterial({
      color: placed ? 0xb8bb26 : 0xfabd2f,
      emissive: placed ? 0x6b7f18 : 0x4a2a04,
      emissiveIntensity: placed ? 0.42 : 0.12,
      roughness: 0.36,
      metalness: 0.24,
    });

    // 内箱主体
    const core = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.66, 0.68), bodyMat);
    core.position.y = 0.36;
    core.castShadow = true;
    core.receiveShadow = true;
    g.add(core);

    // 立体加强筋外框（工业木箱质感）
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.09, 0.76), frameMat);
    topBar.position.y = 0.67;
    topBar.castShadow = true;
    const botBar = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.09, 0.76), frameMat);
    botBar.position.y = 0.07;
    botBar.castShadow = true;
    g.add(topBar, botBar);

    const pillarGeo = new THREE.BoxGeometry(0.11, 0.64, 0.11);
    for (const sx of [-0.32, 0.32]) {
      for (const sz of [-0.32, 0.32]) {
        const p = new THREE.Mesh(pillarGeo, frameMat);
        p.position.set(sx, 0.37, sz);
        p.castShadow = true;
        g.add(p);
      }
    }

    // 顶部斜撑条
    const diag = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.04, 0.1), frameMat);
    diag.position.y = 0.72;
    diag.rotation.y = Math.PI / 4;
    g.add(diag);

    // 就位光环
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.03, 10, 28),
      new THREE.MeshBasicMaterial({ color: 0xb8bb26, transparent: true, opacity: placed ? 0.85 : 0 }),
    );
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 0.76;
    g.add(halo);

    g.position.set(wx, 0, wz);
    return {
      group: g,
      cell,
      bodyMat,
      frameMat,
      halo,
      placed,
      fromX: wx,
      fromZ: wz,
      toX: wx,
      toZ: wz,
      t: 1,
      duration: 0.16,
      hop: 0.04,
      baseY: 0,
    };
  }

  private setBoxPlacedStyle(bv: BoxVisual, placed: boolean): void {
    if (bv.placed === placed) return;
    bv.placed = placed;
    bv.bodyMat.color.setHex(placed ? 0x98971a : 0xd79921);
    bv.bodyMat.emissive.setHex(placed ? 0x4d5d14 : 0x3b2204);
    bv.bodyMat.emissiveIntensity = placed ? 0.5 : 0.14;
    bv.frameMat.color.setHex(placed ? 0xb8bb26 : 0xfabd2f);
    bv.frameMat.emissive.setHex(placed ? 0x6b7f18 : 0x4a2a04);
    bv.frameMat.emissiveIntensity = placed ? 0.42 : 0.12;
    (bv.halo.material as THREE.MeshBasicMaterial).opacity = placed ? 0.85 : 0;
  }

  /** 更新棋盘与动态棋子位置（自动平滑滑动箱子与机器人并转向）。 */
  render(board: Board, state: State, snap = false): void {
    if (!this.available) return;
    const boardChanged = this.board !== board;
    if (boardChanged) {
      this.buildBoard(board);
      this.curState = null;
      snap = true;
    }

    const prev = this.curState;
    this.curState = state;

    // 1. 机器人平滑移动 & 自动面朝移动方向
    if (this.playerVisual) {
      const [wx, wz] = this.cellToWorld(state.player);
      if (!snap && prev && prev.player !== state.player) {
        const diff = state.player - prev.player;
        if (diff === -board.width) this.playerTargetYaw = DIR_YAW.up;
        else if (diff === board.width) this.playerTargetYaw = DIR_YAW.down;
        else if (diff === -1) this.playerTargetYaw = DIR_YAW.left;
        else if (diff === 1) this.playerTargetYaw = DIR_YAW.right;

        this.playerVisual.fromX = this.playerVisual.group.position.x;
        this.playerVisual.fromZ = this.playerVisual.group.position.z;
        this.playerVisual.toX = wx;
        this.playerVisual.toZ = wz;
        this.playerVisual.t = 0;
      } else {
        this.playerVisual.fromX = this.playerVisual.toX = wx;
        this.playerVisual.fromZ = this.playerVisual.toZ = wz;
        this.playerVisual.t = 1;
        this.playerVisual.group.position.set(wx, 0, wz);
      }
    }

    // 2. 箱子平滑推滑（配对单箱移动，保持动画连贯）
    const removed = [...this.boxes.keys()].filter((c) => !state.boxes.includes(c));
    const added = state.boxes.filter((c) => !this.boxes.has(c));

    if (!snap && prev && removed.length === 1 && added.length === 1) {
      const oldCell = removed[0];
      const newCell = added[0];
      const bv = this.boxes.get(oldCell)!;
      this.boxes.delete(oldCell);
      bv.cell = newCell;
      this.boxes.set(newCell, bv);
      const [wx, wz] = this.cellToWorld(newCell);
      bv.fromX = bv.group.position.x;
      bv.fromZ = bv.group.position.z;
      bv.toX = wx;
      bv.toZ = wz;
      bv.t = 0;
      const nowPlaced = board.goals.includes(newCell);
      const wasPlaced = bv.placed;
      this.setBoxPlacedStyle(bv, nowPlaced);
      if (nowPlaced && !wasPlaced) this.ripple(newCell, "gold");
    } else {
      for (const c of removed) {
        const bv = this.boxes.get(c);
        if (bv) {
          this.pieceGroup.remove(bv.group);
          this.boxes.delete(c);
        }
      }
      for (const c of added) {
        const bv = this.createBoxVisual(c, board.goals.includes(c));
        this.pieceGroup.add(bv.group);
        this.boxes.set(c, bv);
      }
      for (const [cell, bv] of this.boxes) {
        const [wx, wz] = this.cellToWorld(cell);
        bv.fromX = bv.toX = wx;
        bv.fromZ = bv.toZ = wz;
        bv.t = 1;
        bv.group.position.set(wx, 0, wz);
        this.setBoxPlacedStyle(bv, board.goals.includes(cell));
      }
    }
  }

  /** 撞墙轻微回弹反馈。 */
  bump(dir: Direction): void {
    this.bumpDir = dir;
    this.bumpAge = 0;
    this.playerTargetYaw = DIR_YAW[dir];
  }

  /** 在指定格播放 3D 能量波纹。 */
  ripple(cell: number, tone: "blue" | "gold" | "green" | "red" = "gold"): void {
    if (!this.available || !this.board) return;
    const colorMap = { blue: 0x83a598, gold: 0xfabd2f, green: 0xb8bb26, red: 0xfb4934 };
    const [wx, wz] = this.cellToWorld(cell);
    const geo = new THREE.RingGeometry(0.18, 0.28, 32);
    const mat = new THREE.MeshBasicMaterial({
      color: colorMap[tone],
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(wx, 0.055, wz);
    this.fxGroup.add(mesh);
    this.ripples.push({ mesh, mat, age: 0, maxAge: 0.65 });
  }

  /** 在 3D 地板上叠加清晰的高清贴花（编号、路径方向箭头、终点提示、死格红叉等）。 */
  decorate(map: Map<number, Board3DDeco>): void {
    if (!this.available || !this.board) return;
    for (const m of this.decoMeshes) {
      this.decoGroup.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.decoMeshes = [];

    for (const [cell, deco] of map) {
      if (!deco.label && !deco.cls) continue;
      const [wx, wz] = this.cellToWorld(cell);
      const isWall = this.board.terrain[cell] === "wall";
      const tex = this.getDecoTexture(deco.cls ?? "", deco.label ?? "");
      const geo = new THREE.PlaneGeometry(isWall ? 0.84 : 0.88, isWall ? 0.84 : 0.88);
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      // 墙壁编号贴在 3D 墙顶盖表面（y=0.835），地板贴花轻浮在地面上方（y=0.045）
      mesh.position.set(wx, isWall ? 0.835 : 0.045, wz);
      this.decoGroup.add(mesh);
      this.decoMeshes.push(mesh);
    }
  }

  private getDecoTexture(cls: string, label: string): THREE.CanvasTexture {
    const key = `${cls}|${label}`;
    const cached = this.decoTextures.get(key);
    if (cached) return cached;

    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d")!;

    let bg = "rgba(250, 189, 47, 0.18)";
    let border = "#d79921";
    let fg = "#fabd2f";

    if (cls.includes("q-dead")) {
      bg = "rgba(204, 36, 29, 0.42)";
      border = "#fb4934";
      fg = "#fb4934";
    } else if (cls.includes("is-next-step")) {
      bg = "rgba(250, 189, 47, 0.42)";
      border = "#fabd2f";
      fg = "#fbf1c7";
    } else if (cls.includes("is-walked") || cls.includes("is-end") || cls.includes("ls-opt-goal")) {
      bg = "rgba(152, 151, 26, 0.34)";
      border = "#b8bb26";
      fg = "#ebdbb2";
    } else if (cls.includes("is-cur")) {
      bg = "rgba(131, 165, 152, 0.38)";
      border = "#fbf1c7";
      fg = "#fbf1c7";
    } else if (cls.includes("is-wall") && cls.includes("is-dyn")) {
      bg = "rgba(250, 189, 47, 0.28)";
      border = "#fabd2f";
      fg = "#fbf1c7";
    } else if (cls.includes("is-wall")) {
      bg = "rgba(40, 40, 40, 0.28)";
      border = "#a89984";
      fg = "#ebdbb2";
    } else if (cls.includes("is-dyn")) {
      bg = "rgba(254, 128, 25, 0.32)";
      border = "#fe8019";
      fg = "#fbf1c7";
    } else if (cls.includes("ls-coord-tile")) {
      bg = "rgba(69, 133, 136, 0.22)";
      border = "#83a598";
      fg = "#ebdbb2";
    }

    // 圆角底框
    const pad = 16;
    const r = 28;
    ctx.fillStyle = bg;
    ctx.strokeStyle = border;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.roundRect(pad, pad, size - pad * 2, size - pad * 2, r);
    ctx.fill();
    ctx.stroke();

    if (label) {
      // 底部深色胶囊背景，保证文字在任何角度都清晰可读
      const pillH = label.length > 3 ? 72 : 84;
      ctx.fillStyle = "rgba(29, 32, 33, 0.86)";
      ctx.beginPath();
      ctx.roundRect(26, size - pillH - 22, size - 52, pillH, 22);
      ctx.fill();

      ctx.fillStyle = fg;
      ctx.font = `900 ${label.length > 4 ? 42 : label.length > 2 ? 50 : 62}px "JetBrains Mono", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, size / 2, size - pillH / 2 - 20);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = 4;
    this.decoTextures.set(key, tex);
    return tex;
  }

  private resize(): void {
    if (!this.renderer || this.disposed) return;
    const w = this.el.clientWidth;
    const h = this.el.clientHeight;
    if (w <= 0 || h <= 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  private updateCamera(dt: number): void {
    const k = Math.min(1, dt * 10);
    this.theta += (this.targetTheta - this.theta) * k;
    this.phi += (this.targetPhi - this.phi) * k;
    this.dist += (this.targetDist - this.dist) * k;

    const sinPhi = Math.sin(this.phi);
    const x = this.dist * sinPhi * Math.sin(this.theta);
    const y = this.dist * Math.cos(this.phi);
    const z = this.dist * sinPhi * Math.cos(this.theta);
    this.camera.position.set(x, y, z);
    this.camera.lookAt(0, 0.25, 0);
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.elapsed += dt;

    if (!this.renderer || this.el.clientWidth === 0 || this.el.clientHeight === 0) return;

    this.updateCamera(dt);

    // 1. 机器人平滑位移 + 朝向 + 轻微呼吸
    if (this.playerVisual) {
      const p = this.playerVisual;
      if (p.t < 1) {
        p.t = Math.min(1, p.t + dt / p.duration);
        const e = easeOutCubic(p.t);
        p.group.position.x = p.fromX + (p.toX - p.fromX) * e;
        p.group.position.z = p.fromZ + (p.toZ - p.fromZ) * e;
        p.group.position.y = Math.sin(p.t * Math.PI) * p.hop;
      } else {
        p.group.position.y = Math.sin(this.elapsed * 3.1) * 0.025;
      }

      // 撞墙轻微回弹
      if (this.bumpDir && this.bumpAge < 1) {
        this.bumpAge = Math.min(1, this.bumpAge + dt / 0.18);
        const [bx, bz] = DIR_VEC[this.bumpDir];
        const kick = Math.sin(this.bumpAge * Math.PI) * 0.14;
        p.group.position.x = p.toX + bx * kick;
        p.group.position.z = p.toZ + bz * kick;
      }

      this.playerYaw += shortestAngleDelta(this.playerYaw, this.playerTargetYaw) * Math.min(1, dt * 16);
      p.group.rotation.y = this.playerYaw;
    }

    // 2. 箱子平滑推滑
    for (const bv of this.boxes.values()) {
      if (bv.t < 1) {
        bv.t = Math.min(1, bv.t + dt / bv.duration);
        const e = easeOutCubic(bv.t);
        bv.group.position.x = bv.fromX + (bv.toX - bv.fromX) * e;
        bv.group.position.z = bv.fromZ + (bv.toZ - bv.fromZ) * e;
        bv.group.position.y = Math.sin(bv.t * Math.PI) * bv.hop;
      } else {
        bv.group.position.y = 0;
      }
      if (bv.placed) {
        bv.halo.position.y = 0.76 + Math.sin(this.elapsed * 3.6) * 0.03;
      }
    }

    // 3. 目标格光环呼吸
    const pulse = 1 + Math.sin(this.elapsed * 2.8) * 0.055;
    for (const ring of this.goalRings) {
      ring.scale.set(pulse, pulse, 1);
    }

    // 4. 3D 能量波纹扩散
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const rp = this.ripples[i];
      rp.age += dt;
      const p = rp.age / rp.maxAge;
      if (p >= 1) {
        this.fxGroup.remove(rp.mesh);
        rp.mesh.geometry.dispose();
        rp.mat.dispose();
        this.ripples.splice(i, 1);
      } else {
        const s = 1 + p * 2.6;
        rp.mesh.scale.set(s, s, 1);
        rp.mat.opacity = (1 - p) * 0.85;
      }
    }

    this.renderer.render(this.scene, this.camera);
  };

  private clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children.pop()!;
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
        const mat = (obj as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObs?.disconnect();
    this.clearGroup(this.boardGroup);
    this.clearGroup(this.pieceGroup);
    this.clearGroup(this.decoGroup);
    this.clearGroup(this.fxGroup);
    for (const tex of this.decoTextures.values()) tex.dispose();
    this.decoTextures.clear();
    this.renderer?.dispose();
    this.el.remove();
  }
}
