import type { Board, Direction, State } from "../core/model.ts";
import { ARROW, DIR_NAME, OPPOSITE } from "../quest/core/maps.ts";
import { button, h } from "../quest/ui/dom.ts";

export interface BoardTreeNode {
  key: string;
  parent: string | null;
  state: State;
  depth: number;
  /** 从父节点到达本节点的移动方向与是否推箱。 */
  dir: Direction | null;
  pushed: boolean;
  deadTitle: string | null;
  deadDetail: string | null;
  goal: boolean;
  waiting: boolean;
}

export interface RouteTileInfo {
  depth: number;
  dir: Direction | null;
  pushed: boolean;
  onTrail: boolean;
  waiting: boolean;
  dead: boolean;
  justBorn: boolean;
  trailText: string;
}

export interface BoardTreeRenderOpts {
  nodes: readonly BoardTreeNode[];
  /** 当前正在操作的队首节点 key。 */
  activeKey: string | null;
  /** 当前用户选中的焦点节点 key（若未点选其它节点，则默认等于 activeKey）。 */
  focusKey?: string | null;
  /** 高亮路径（从第 0 层到当前选中/队首节点的完整路线）。 */
  highlightPath: ReadonlySet<string>;
  /** 刚刚这一步新生成的节点 key 集合（播放「新发现」视觉引导动画）。 */
  justBornKeys: ReadonlySet<string>;
  /** 刚刚完成展开的节点 key（播放「已探完」闪光提示）。 */
  justDoneKey?: string | null;
  /** 当前队首尚未探索的新方向（用于在活跃棋盘节点上标出可探索方向提示）。 */
  openDirs: readonly { dir: Direction; cell: number; pushed: boolean }[];
  /**
   * 为高亮路线上的每一个节点提供「0 层到该节点所在层」所有已探索格子的完整信息（层号、方向、来源箭头、是否推箱等）。
   */
  routeTileMap: (node: BoardTreeNode) => ReadonlyMap<number, RouteTileInfo>;
  /** 需要播放一次水波扩散动画的节点 key（可选）。 */
  rippleKey?: string | null;
  rippleTone?: "blue" | "gold";
  /** 当前节点上刚刚被探测机器人跑向的新格子列表。 */
  botTargets?: readonly { from: number; to: number }[];
  /** 找到最短解后：从根节点逐步点亮到最短解的动画路径集合与当前高亮焦点。 */
  solutionAnimKeys?: ReadonlySet<string>;
  solutionTipKey?: string | null;
  /** 当前是否处于验证最短路阶段（在活跃节点上标出下一步方向）。 */
  verifyNext?: { dir: Direction; cell: number; pushed: boolean } | null;
}

const SVG_NS = "http://www.w3.org/2000/svg";
function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

/**
 * 棋盘与搜索树合一组件（大画幅详尽版）：
 * - 每个树节点都是大号、清晰展开的真实推箱子棋盘（174×174px）
 * - 当前选中路线（0层 → 当前层）上的每个棋盘都完整展示 0层到该层所有已探索格子、层号、到达方向、来源箭头与路线高亮
 * - 连接线中点清晰展示操作标签，并对每一步新产生的节点/连线/水波给出醒目视觉引导
 */
export class BoardSearchTree {
  readonly el: HTMLElement;
  readonly overlayHost: HTMLElement;
  private viewport: HTMLElement;
  private canvas: HTMLElement;
  private zoom: "normal" | "large" = "normal";
  private zoomBtns: HTMLButtonElement[] = [];
  private fsBtn: HTMLButtonElement;
  private fsTarget: HTMLElement | null;
  private fullscreen = false;
  private escHandler: (e: KeyboardEvent) => void;
  private board: Board;
  private dead: ReadonlySet<number>;
  private mode: "bfs" | "dfs";
  private lastActiveKey: string | null = null;
  private lastCount = 0;
  private lastReviewSig: string | null = null;

  onProbeCell: ((nodeKey: string, cell: number) => void) | null = null;
  onSelectNode: ((node: BoardTreeNode) => void) | null = null;

  constructor(
    host: HTMLElement,
    board: Board,
    dead: ReadonlySet<number>,
    opts: { mode?: "bfs" | "dfs"; fullscreenTarget?: HTMLElement } = {},
  ) {
    this.board = board;
    this.dead = dead;
    this.mode = opts.mode ?? "bfs";
    const isDfs = this.mode === "dfs";

    this.fsBtn = button("⛶ 全屏", () => this.toggleFullscreen(), "bt-zoom-btn bt-fs-btn", {
      "aria-pressed": "false",
      title: "切换全屏沉浸模式（Esc 退出）",
    });

    const toolbar = h("div", { class: "bt-toolbar" },
      h("span", { class: "bt-toolbar-title" }, isDfs ? "🌳 DFS 搜索树" : "🌳 BFS 搜索树"),
      h("div", { class: "bt-zoom-group", role: "group", "aria-label": "视图缩放与全屏" },
        ...(
          [
            ["normal", "标准"],
            ["large", "放大"],
          ] as const
        ).map(([mode, label]) => {
          const b = button(label, () => {
            this.zoom = mode;
            this.applyZoom();
          }, `bt-zoom-btn${mode === this.zoom ? " is-active" : ""}`);
          b.dataset.zoom = mode;
          this.zoomBtns.push(b);
          return b;
        }),
        this.fsBtn,
        button(isDfs ? "🎯 定位栈顶" : "🎯 定位队首", () => this.focusActive(true), "bt-zoom-btn"),
      ));

    this.canvas = h("div", { class: "bt-canvas" });
    this.viewport = h("div", { class: "bt-viewport" }, this.canvas);
    this.overlayHost = h("div", { class: "bt-overlay-host" });
    this.el = h("div", { class: "bt-root" }, toolbar, this.overlayHost, this.viewport);
    host.append(this.el);

    this.fsTarget = opts.fullscreenTarget ?? host.closest<HTMLElement>(".ls-bfs-merged") ?? this.el;
    this.escHandler = (e) => {
      if (e.key === "Escape" && this.fullscreen && !document.querySelector(".q-backdrop:not(.is-out)")) {
        e.preventDefault();
        this.setFullscreen(false);
      }
    };
    window.addEventListener("keydown", this.escHandler);
  }

  isFullscreen(): boolean { return this.fullscreen; }

  toggleFullscreen(): void { this.setFullscreen(!this.fullscreen); }

  setFullscreen(on: boolean): void {
    if (this.fullscreen === on) return;
    this.fullscreen = on;
    const target = this.fsTarget ?? this.el;
    target.classList.toggle("is-tree-fullscreen", on);
    this.el.classList.toggle("is-fullscreen", on);
    document.body.classList.toggle("ls-tree-fs-open", on);
    this.fsBtn.textContent = on ? "✕ 退出全屏" : "⛶ 全屏";
    this.fsBtn.classList.toggle("is-active", on);
    this.fsBtn.setAttribute("aria-pressed", String(on));
    requestAnimationFrame(() => this.focusActive(false));
  }

  destroy(): void {
    this.setFullscreen(false);
    window.removeEventListener("keydown", this.escHandler);
  }

  private applyZoom(): void {
    for (const b of this.zoomBtns) b.classList.toggle("is-active", b.dataset.zoom === this.zoom);
    const scale = this.zoom === "large" ? 1.18 : 1;
    this.canvas.style.setProperty("--bt-scale", String(scale));
    this.canvas.dataset.zoom = this.zoom;
  }

  /** 获取指定节点棋盘在视口中的可见位置矩形（用于进/出队列与栈的飞行动画）。 */
  getNodeRect(key: string): DOMRect | null {
    const nodes = this.canvas.querySelectorAll<HTMLElement>(".bt-node");
    let found: HTMLElement | null = null;
    for (const n of nodes) {
      if (n.dataset.key === key) { found = n; break; }
    }
    const target = found?.querySelector<HTMLElement>(".bt-board") ?? found;
    if (!target) return null;
    const r = target.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return null;
    const vp = this.viewport.getBoundingClientRect();
    // 若节点暂时在滚动区外，将其起点/落点收敛到可视树视口边界内，确保飞行轨迹始终肉眼可见
    const cx = Math.min(Math.max(r.left + r.width / 2, vp.left + 28), vp.right - 28);
    const cy = Math.min(Math.max(r.top + r.height / 2, vp.top + 28), vp.bottom - 28);
    return new DOMRect(cx - r.width / 2, cy - r.height / 2, r.width, r.height);
  }

  /** 给刚落位的树节点播放一次醒目的着陆光环反馈。 */
  pulseNode(key: string, cls = "is-fly-landed"): void {
    const nodes = this.canvas.querySelectorAll<HTMLElement>(".bt-node");
    for (const n of nodes) {
      if (n.dataset.key === key) {
        n.classList.remove(cls);
        void n.offsetWidth;
        n.classList.add(cls);
        window.setTimeout(() => n.classList.remove(cls), 700);
        break;
      }
    }
  }

  /** 平滑滚动树视口到指定节点（仅在内部视口滚动，绝不晃动外层页面，且已在视野舒适区内时不强行跳转）。 */
  private panToNodeSmooth(key: string | null, forceCenter = false): void {
    if (!key) return;
    const nodes = this.canvas.querySelectorAll<HTMLElement>(".bt-node");
    let el: HTMLElement | null = null;
    for (const n of nodes) {
      if (n.dataset.key === key) { el = n; break; }
    }
    if (!el) return;
    const vp = this.viewport;
    const scale = this.zoom === "large" ? 1.18 : 1;
    const nodeLeft = el.offsetLeft * scale;
    const nodeTop = el.offsetTop * scale;
    const nodeW = el.offsetWidth * scale;
    const nodeH = el.offsetHeight * scale;

    const marginX = 56;
    const marginY = 48;
    const inViewX = nodeLeft >= vp.scrollLeft + marginX && (nodeLeft + nodeW) <= vp.scrollLeft + vp.clientWidth - marginX;
    const inViewY = nodeTop >= vp.scrollTop + marginY && (nodeTop + nodeH) <= vp.scrollTop + vp.clientHeight - marginY;
    if (!forceCenter && inViewX && inViewY) return;

    const targetLeft = Math.max(0, nodeLeft + nodeW / 2 - vp.clientWidth / 2);
    const targetTop = Math.max(0, nodeTop + nodeH / 2 - vp.clientHeight / 2);
    vp.scrollTo({ left: targetLeft, top: targetTop, behavior: "smooth" });
  }

  /** 解法回放期间原地平滑切换金色节点与连线高亮，完全不重建 DOM、不触发布局跳动。 */
  private patchSolutionHighlight(solAnimKeys: ReadonlySet<string>, solTipKey: string | null): void {
    const isDfs = this.mode === "dfs";
    const routeLabel = isDfs ? "DFS路线" : "最短路";

    for (const el of this.canvas.querySelectorAll<HTMLElement>(".bt-node")) {
      const k = el.dataset.key ?? "";
      const isLit = solAnimKeys.has(k);
      const isTip = solTipKey === k;
      el.classList.toggle("is-sol-lit", isLit);
      el.classList.toggle("is-sol-tip", isTip);
      const tag = el.querySelector<HTMLElement>(".bt-status-tag");
      if (tag && el.dataset.baseStatus !== undefined) {
        const depth = el.dataset.depth ?? "0";
        tag.textContent = isTip
          ? `● ${routeLabel} 第${depth}步`
          : isLit
            ? `✓ ${routeLabel} 第${depth}步`
            : el.dataset.baseStatus;
      }
    }

    for (const path of this.canvas.querySelectorAll<SVGPathElement>(".bt-edge")) {
      const pk = path.dataset.parent ?? "";
      const ck = path.dataset.child ?? "";
      const lit = solAnimKeys.has(pk) && solAnimKeys.has(ck);
      path.classList.toggle("is-sol-edge", lit);
      path.classList.toggle("is-gold", lit);
      const baseMarker = path.dataset.baseMarker ?? "url(#bt-arr-norm)";
      path.setAttribute("marker-end", lit ? "url(#bt-arr-gold)" : baseMarker);
    }

    for (const pill of this.canvas.querySelectorAll<HTMLElement>(".bt-edge-pill")) {
      const pk = pill.dataset.parent ?? "";
      const ck = pill.dataset.child ?? "";
      const lit = solAnimKeys.has(pk) && solAnimKeys.has(ck);
      pill.classList.toggle("is-gold", lit);
    }

    if (solTipKey && solTipKey !== this.lastActiveKey) {
      this.lastActiveKey = solTipKey;
      requestAnimationFrame(() => this.panToNodeSmooth(solTipKey, false));
    }
  }

  focusActive(smooth = true): void {
    const el = this.canvas.querySelector<HTMLElement>(".bt-node.is-sol-tip, .bt-node.is-focused, .bt-node.is-active");
    if (!el) return;
    if (smooth && el.dataset.key) {
      this.panToNodeSmooth(el.dataset.key, true);
      return;
    }
    el.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "center", inline: "center" });
  }

  /** 渲染节点内部的棋盘；放大节点（当前选中 / 其拓展子节点 / 当前路径）采用超大清晰尺寸，其余节点紧凑显示。 */
  private renderMiniBoard(
    node: BoardTreeNode,
    isActive: boolean,
    isOnRoute: boolean,
    isLarge: boolean,
    boardW: number,
    boardH: number,
    opts: BoardTreeRenderOpts,
  ): HTMLElement {
    const b = this.board;
    const grid = h("div", {
      class: `bt-board${isLarge ? " is-large" : " is-compact"}${isActive ? " is-interactive" : ""}${isOnRoute ? " is-route-board" : ""}`,
      style: `--cols:${b.width};--rows:${b.height};width:${boardW}px;height:${boardH}px;`,
    });

    for (let i = 0; i < b.terrain.length; i++) {
      const tile = h("span", { class: `tile tile--${b.terrain[i]} bt-tile` });
      if (isActive) {
        tile.addEventListener("click", (e) => {
          e.stopPropagation();
          this.onProbeCell?.(node.key, i);
        });
      }
      grid.append(tile);
    }

    // 1. 当前选中路线上的每个棋盘：完整显示 0 层到该节点层的所有已探索格子、层号、移动方向与来源箭头！
    if (isOnRoute) {
      const tileMap = opts.routeTileMap(node);
      for (const [cell, info] of tileMap) {
        const dirTag = info.dir ? `${ARROW[info.dir]}${info.pushed ? "推" : ""}` : "起";
        const ov = h("span", {
          class: [
            "bt-cell-ov",
            "bt-cell-ov--layer",
            `q-layer--${info.depth % 6}`,
            info.onTrail ? "is-on-trail" : "is-explored",
            info.waiting ? "is-waiting" : "",
            info.justBorn ? "is-just-born" : "",
            cell === node.state.player ? "is-self" : "",
          ].filter(Boolean).join(" "),
          title: `第 ${info.depth} 层 · 路线：${info.trailText}${info.dead ? "（卡死）" : ""}`,
        },
          h("span", { class: "bt-ov-main" }, `${info.depth}${dirTag}`),
          info.dir ? h("span", { class: "bt-ov-src" }, ARROW[OPPOSITE[info.dir]]) : null);
        this.place(ov, cell);
        grid.append(ov);
      }
    } else if (node.dir) {
      // 非选中路线上的其他节点也轻轻标出本节点到达格的方向，方便总览
      const ov = h("span", { class: `bt-cell-ov bt-cell-ov--mini q-layer--${node.depth % 6}` }, `${node.depth}${ARROW[node.dir]}`);
      this.place(ov, node.state.player);
      grid.append(ov);
    }

    // 2. 活跃队首节点：叠加可点击的未探索新方向（或验证下一步方向）
    if (isActive) {
      if (opts.verifyNext) {
        const mark = h("span", { class: "bt-cell-ov bt-cell-ov--guide" }, `${ARROW[opts.verifyNext.dir]}${opts.verifyNext.pushed ? "推" : ""}`);
        this.place(mark, opts.verifyNext.cell);
        grid.append(mark);
      } else if (!node.deadTitle) {
        for (const open of opts.openDirs) {
          const m = h("span", {
            class: "bt-cell-ov bt-cell-ov--open",
            title: `点击向「${DIR_NAME[open.dir]}」发出水波探索`,
          }, `${ARROW[open.dir]}${open.pushed ? "推" : ""}`);
          this.place(m, open.cell);
          grid.append(m);
        }
      }
    }

    // 3. 箱子与死格红叉
    for (const boxCell of node.state.boxes) {
      const placed = b.goals.includes(boxCell);
      const isStuck = this.dead.has(boxCell);
      const box = h("span", { class: `piece piece--box${placed ? " piece--placed" : ""}${isStuck ? " bt-box-dead" : ""}` }, h("i"));
      this.place(box, boxCell);
      grid.append(box);
      if (isStuck) {
        const xMark = h("span", { class: "bt-dead-x" }, "×");
        this.place(xMark, boxCell);
        grid.append(xMark);
      }
    }

    // 4. 玩家棋子（在选中路线的节点上稍微缩小透明边缘，让底下的层号和方向也能清晰辨认）
    const player = h("span", { class: `piece piece--player${isOnRoute ? " bt-player-route" : ""}` }, h("i"));
    this.place(player, node.state.player);
    grid.append(player);

    // 5. 水波扩散 + 探测小机器人特效（让用户一眼看出这一步波及了哪些格子！）
    if (opts.rippleKey === node.key) {
      const rip = h("span", { class: `q-ripple q-ripple--${opts.rippleTone ?? "blue"} bt-ripple` });
      this.place(rip, node.state.player);
      grid.append(rip);
      for (const bt of opts.botTargets ?? []) {
        const bot = h("span", { class: "q-bot q-bot--blue bt-mini-bot" }, h("i"));
        this.place(bot, bt.from);
        grid.append(bot);
        requestAnimationFrame(() => requestAnimationFrame(() => this.place(bot, bt.to)));
        window.setTimeout(() => bot.classList.add("is-arrived"), 420);
        window.setTimeout(() => bot.remove(), 900);
      }
    }

    return grid;
  }

  private place(el: HTMLElement, cell: number): void {
    el.style.setProperty("--x", String(cell % this.board.width));
    el.style.setProperty("--y", String(Math.floor(cell / this.board.width)));
  }

  render(opts: BoardTreeRenderOpts): void {
    // 若正处于解法回放且树结构与路线未变，直接原地平滑更新金色高亮，绝不重建 DOM 或抖动布局！
    const inReview = Boolean(opts.solutionAnimKeys);
    const reviewSig = inReview
      ? `${opts.nodes.length}|${[...opts.highlightPath].join(",")}`
      : null;
    if (inReview && reviewSig !== null && reviewSig === this.lastReviewSig && this.canvas.childElementCount > 0) {
      this.patchSolutionHighlight(opts.solutionAnimKeys!, opts.solutionTipKey ?? null);
      return;
    }
    this.lastReviewSig = reviewSig;

    const byKey = new Map<string, BoardTreeNode>();
    const children = new Map<string, BoardTreeNode[]>();
    let root: BoardTreeNode | null = null;

    for (const n of opts.nodes) {
      byKey.set(n.key, n);
      if (n.parent === null) root = n;
      else {
        const arr = children.get(n.parent) ?? [];
        arr.push(n);
        children.set(n.parent, arr);
      }
    }
    this.canvas.replaceChildren();
    if (!root) return;

    const focusKey = inReview ? null : (opts.focusKey ?? opts.activeKey ?? null);
    // 解法回放期固定整条解路径为大棋盘，避免每步切换时其它子节点反复放大缩小导致晃眼
    const isLargeNode = (n: BoardTreeNode): boolean =>
      inReview
        ? opts.highlightPath.has(n.key)
        : (
          n.key === focusKey
          || (focusKey !== null && n.parent === focusKey)
          || opts.highlightPath.has(n.key)
        );

    // 动态缩放尺寸：焦点棋盘、其直接拓展子节点、当前路径上的棋盘大幅放大；其它节点紧凑缩小
    const maxDim = Math.max(this.board.width, this.board.height);
    const cellLarge = Math.max(28, Math.min(40, Math.floor(240 / maxDim)));
    const cellSmall = Math.max(13, Math.min(19, Math.floor(114 / maxDim)));
    const largeBoardW = cellLarge * this.board.width;
    const largeBoardH = cellLarge * this.board.height;
    const smallBoardW = cellSmall * this.board.width;
    const smallBoardH = cellSmall * this.board.height;

    const dims = new Map<string, { w: number; h: number; boardW: number; boardH: number; isLarge: boolean }>();
    const layerH = new Map<number, number>();
    let maxDepth = 0;

    for (const n of opts.nodes) {
      maxDepth = Math.max(maxDepth, n.depth);
      const large = isLargeNode(n);
      const boardW = large ? largeBoardW : smallBoardW;
      const boardH = large ? largeBoardH : smallBoardH;
      const w = Math.max(large ? 228 : 124, boardW + (large ? 20 : 16));
      const hVal = boardH + (large ? 70 : 50);
      dims.set(n.key, { w, h: hVal, boardW, boardH, isLarge: large });
      layerH.set(n.depth, Math.max(layerH.get(n.depth) ?? 0, hVal));
    }

    const GAP_X = 24;
    const GAP_Y = 72;
    const PAD_LEFT = 84;
    const PAD_RIGHT = 36;
    const PAD_Y = 24;

    const layerY = new Map<number, number>();
    let curY = PAD_Y;
    for (let d = 0; d <= maxDepth; d++) {
      layerY.set(d, curY);
      curY += (layerH.get(d) ?? 180) + GAP_Y;
    }

    // 自底向上测量每棵子树宽度，确保混合大/小节点绝不重叠且父节点居中对齐子节点
    const subW = new Map<string, number>();
    const measure = (n: BoardTreeNode): number => {
      const ownW = dims.get(n.key)!.w;
      const kids = children.get(n.key) ?? [];
      if (kids.length === 0) {
        subW.set(n.key, ownW);
        return ownW;
      }
      const kidsW = kids.reduce((acc, k) => acc + measure(k), 0) + (kids.length - 1) * GAP_X;
      const w = Math.max(ownW, kidsW);
      subW.set(n.key, w);
      return w;
    };
    const rootSubW = measure(root);

    const coords = new Map<string, { x: number; y: number }>();
    const placeTree = (n: BoardTreeNode, leftX: number): void => {
      const w = subW.get(n.key)!;
      const dim = dims.get(n.key)!;
      const cx = leftX + w / 2;
      const bandH = layerH.get(n.depth) ?? dim.h;
      const y = (layerY.get(n.depth) ?? PAD_Y) + (bandH - dim.h) / 2;
      coords.set(n.key, { x: cx, y });

      const kids = children.get(n.key) ?? [];
      if (kids.length > 0) {
        const kidsTotal = kids.reduce((acc, k) => acc + subW.get(k.key)!, 0) + (kids.length - 1) * GAP_X;
        let childLeft = cx - kidsTotal / 2;
        for (const k of kids) {
          placeTree(k, childLeft);
          childLeft += subW.get(k.key)! + GAP_X;
        }
      }
    };

    const totalW = Math.max(660, PAD_LEFT + PAD_RIGHT + rootSubW);
    const startLeft = PAD_LEFT + Math.max(0, (totalW - PAD_LEFT - PAD_RIGHT - rootSubW) / 2);
    placeTree(root, startLeft);

    const totalH = Math.max(360, curY - GAP_Y + PAD_Y);
    this.canvas.style.width = `${totalW}px`;
    this.canvas.style.height = `${totalH}px`;
    this.canvas.dataset.rawW = String(totalW);

    // 1. 分层横带
    for (let d = 0; d <= maxDepth; d++) {
      const y = (layerY.get(d) ?? PAD_Y) - 8;
      const hBand = (layerH.get(d) ?? 180) + 16;
      const band = h("div", {
        class: `bt-layer-band bt-layer-band--${d % 5}`,
        style: `top:${y}px;height:${hBand}px;`,
      }, h("span", { class: "bt-layer-tag" }, `第 ${d} 层`));
      this.canvas.append(band);
    }

    // 2. SVG 连接线 + 操作标签
    const svg = svgEl("svg", { class: "bt-edges", width: totalW, height: totalH, viewBox: `0 0 ${totalW} ${totalH}` });
    const defs = svgEl("defs", {});
    const mkArrow = (id: string, color: string) => {
      const m = svgEl("marker", { id, viewBox: "0 0 10 10", refX: 8, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto-start-reverse" });
      m.append(svgEl("path", { d: "M 0 1 L 10 5 L 0 9 z", fill: color }));
      return m;
    };
    defs.append(
      mkArrow("bt-arr-norm", "#83a598"),
      mkArrow("bt-arr-push", "#fe8019"),
      mkArrow("bt-arr-gold", "#fabd2f"),
      mkArrow("bt-arr-dead", "#fb4934"),
      mkArrow("bt-arr-new", "#8ec07c"),
    );
    svg.append(defs);

    const edgeLabels: HTMLElement[] = [];

    for (const [parentKey, kids] of children) {
      const pPos = coords.get(parentKey);
      const pDim = dims.get(parentKey);
      if (!pPos || !pDim) continue;
      for (const child of kids) {
        const cPos = coords.get(child.key);
        if (!cPos) continue;
        const x1 = pPos.x;
        const y1 = pPos.y + pDim.h;
        const x2 = cPos.x;
        const y2 = cPos.y - 4;
        const midY = (y1 + y2) / 2;

        const onSolAnim = Boolean(opts.solutionAnimKeys?.has(parentKey) && opts.solutionAnimKeys?.has(child.key));
        const onHighlight = inReview
          ? onSolAnim
          : (opts.highlightPath.has(parentKey) && opts.highlightPath.has(child.key));
        const isFromFocus = focusKey !== null && parentKey === focusKey;
        const isDead = child.deadTitle !== null;
        const isNew = opts.justBornKeys.has(child.key);
        const edgeCls = [
          "bt-edge",
          onHighlight ? "is-gold" : isDead ? "is-dead" : child.pushed ? "is-push" : "",
          isNew ? "is-new-edge" : "",
          isFromFocus ? "is-focus-child-edge" : "",
          onSolAnim ? "is-sol-edge" : "",
        ].filter(Boolean).join(" ");
        const baseMarker = isDead
          ? "url(#bt-arr-dead)"
          : isNew
            ? "url(#bt-arr-new)"
            : child.pushed
              ? "url(#bt-arr-push)"
              : "url(#bt-arr-norm)";
        const marker = onHighlight ? "url(#bt-arr-gold)" : baseMarker;

        svg.append(svgEl("path", {
          d: `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`,
          class: edgeCls,
          "data-parent": parentKey,
          "data-child": child.key,
          "data-base-marker": baseMarker,
          "marker-end": marker,
        }));

        if (child.dir) {
          const lx = (x1 + x2) / 2;
          const ly = y1 + (y2 - y1) * 0.48;
          const opText = child.goal
            ? `${ARROW[child.dir]} 推箱 ★`
            : child.pushed
              ? `${ARROW[child.dir]} 向${DIR_NAME[child.dir]}推箱`
              : `${ARROW[child.dir]} 向${DIR_NAME[child.dir]}`;
          const pill = h("span", {
            class: `bt-edge-pill${onHighlight ? " is-gold" : ""}${isDead ? " is-dead" : ""}${child.pushed ? " is-push" : ""}${isNew ? " is-new-pill" : ""}${!dims.get(child.key)?.isLarge ? " is-compact-pill" : ""}`,
            "data-parent": parentKey,
            "data-child": child.key,
            style: `left:${lx}px;top:${ly}px;`,
          }, isNew ? `✨ ${opText}` : opText);
          edgeLabels.push(pill);
        }
      }
    }
    this.canvas.append(svg, ...edgeLabels);

    // 3. 节点卡片（当前选中 + 拓展子节点 + 当前路径 = 大棋盘；其余节点 = 紧凑小棋盘）
    for (const node of opts.nodes) {
      const pos = coords.get(node.key);
      const dim = dims.get(node.key);
      if (!pos || !dim) continue;
      const isSolLit = Boolean(opts.solutionAnimKeys?.has(node.key));
      const isSolTip = opts.solutionTipKey === node.key;
      const isActive = node.key === opts.activeKey;
      const isFocused = node.key === focusKey;
      const isFocusChild = focusKey !== null && node.parent === focusKey;
      const isOnRoute = isSolLit || opts.highlightPath.has(node.key);
      const isDead = node.deadTitle !== null;
      const isNew = opts.justBornKeys.has(node.key);
      const isJustDone = opts.justDoneKey === node.key;

      const isDfs = this.mode === "dfs";
      const baseStatus = node.goal
        ? "★ 通关目标"
        : isActive
          ? (isDfs ? "🎯 当前栈顶" : "🎯 当前队首")
          : isFocused
            ? "👀 当前选中"
            : isNew
              ? "✨ 刚刚长出"
              : isFocusChild
                ? "↘ 由此拓展"
                : isJustDone
                  ? (isDfs ? "↩ 刚刚回溯" : "✓ 刚刚探完")
                  : isDead
                    ? "卡死"
                    : isOnRoute
                      ? (isDfs ? "当前栈" : "当前路径")
                      : node.waiting
                        ? (isDfs ? "栈内" : "排队")
                        : (isDfs ? "已回溯" : "已展");
      const statusText = isSolTip
        ? `● ${isDfs ? "DFS路线" : "最短路"} 第${node.depth}步`
        : isSolLit
          ? `✓ ${isDfs ? "DFS路线" : "最短路"} 第${node.depth}步`
          : baseStatus;

      const arrivalText = node.dir
        ? `${ARROW[node.dir]}向${DIR_NAME[node.dir]}${node.pushed ? "推箱" : ""}`
        : "起点";
      const boxSummary = node.state.boxes.join(",");

      const card = h("article", {
        class: [
          "bt-node",
          dim.isLarge ? "is-large" : "is-compact",
          isActive ? "is-active" : "",
          isFocused && !isActive ? "is-focused" : "",
          isFocusChild ? "is-focus-child" : "",
          isOnRoute ? "is-path" : "",
          isDead ? "is-dead" : "",
          node.goal ? "is-goal" : "",
          isNew ? "is-just-born" : "",
          isJustDone ? "is-just-done" : "",
          isSolLit ? "is-sol-lit" : "",
          isSolTip ? "is-sol-tip" : "",
          !node.waiting && !isActive && !node.goal && !isOnRoute && !isFocusChild ? "is-done" : "",
        ].filter(Boolean).join(" "),
        "data-key": node.key,
        "data-depth": String(node.depth),
        "data-base-status": baseStatus,
        style: `left:${pos.x - dim.w / 2}px;top:${pos.y}px;width:${dim.w}px;height:${dim.h}px;`,
        title: isDead ? `${node.deadTitle}：${node.deadDetail}` : `第 ${node.depth} 层 · ${arrivalText} · 人${node.state.player} · 箱${boxSummary}`,
      },
        h("header", { class: "bt-node-head" },
          h("span", { class: `bt-depth-tag q-layer--${node.depth % 6}` }, `第${node.depth}层`),
          h("span", { class: "bt-status-tag" }, statusText)),
        this.renderMiniBoard(node, isActive, isOnRoute, dim.isLarge, dim.boardW, dim.boardH, opts),
        h("footer", { class: "bt-node-foot" },
          isDead
            ? h("span", { class: "bt-foot-dead" }, `⚠️ ${node.deadTitle}`)
            : h("span", { class: "bt-foot-coord" }, dim.isLarge ? `${arrivalText} · 人${node.state.player}·箱${boxSummary}` : `${arrivalText} · 人${node.state.player}`)));

      card.addEventListener("click", () => this.onSelectNode?.(node));
      this.canvas.append(card);
    }

    this.applyZoom();
    const scrollTarget = opts.solutionTipKey ?? opts.focusKey ?? opts.activeKey;
    if (scrollTarget !== this.lastActiveKey || opts.nodes.length !== this.lastCount) {
      this.lastActiveKey = scrollTarget;
      this.lastCount = opts.nodes.length;
      requestAnimationFrame(() => this.focusActive(true));
    }
  }
}
