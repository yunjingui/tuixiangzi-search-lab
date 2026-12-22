import type { Direction } from "./core/model.ts";
import type {
  Algorithm,
  DirectionCheck,
  DirectionOutcome,
  FrontierItem,
  GraphEdgeSnap,
  GraphNodeSnap,
  GraphSnapshot,
} from "./core/search.ts";
import type { TutorialSnapshot } from "./core/tutorial.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const DIR_ARROW: Record<Direction, string> = { up: "↑", down: "↓", left: "←", right: "→" };
const DIR_TEXT: Record<Direction, string> = { up: "上", down: "下", left: "左", right: "右" };
const DIR_ACTION: Record<Direction, string> = { up: "向上", down: "向下", left: "向左", right: "向右" };

const OUTCOME_LABEL: Record<DirectionOutcome, string> = {
  chosen: "✓ 选中深入",
  enqueued: "+ 已入队尾",
  visited: "↺ 已来过",
  wall: "× 撞墙",
  blocked: "× 推不动",
  tried: "· 已试过",
  pending: "待检查",
};

const PSEUDOCODE: Record<Algorithm, readonly { line: number; text: string }[]> = {
  dfs: [
    { line: 1, text: "栈 ← [#0起点]；已访问 ← {#0}" },
    { line: 2, text: "while 栈不为空:" },
    { line: 3, text: "    当前 ← 查看栈顶" },
    { line: 4, text: "    if 所有箱子都已就位:" },
    { line: 5, text: "        return 栈中路径  // 首条可行解" },
    { line: 6, text: "    按 上→下→左→右 找首个未访问方向" },
    { line: 7, text: "    if 找到新节点:" },
    { line: 8, text: "        标记已访问，压入栈顶继续深入" },
    { line: 9, text: "    else:" },
    { line: 10, text: "        弹出栈顶，回溯到父节点" },
  ],
  bfs: [
    { line: 1, text: "队列 ← [#0起点]；已访问 ← {#0}" },
    { line: 2, text: "while 队列不为空:" },
    { line: 3, text: "    当前 ← 从队首取出（先进先出）" },
    { line: 4, text: "    if 所有箱子都已就位:" },
    { line: 5, text: "        return 还原路径  // 必是最短解" },
    { line: 6, text: "    依次检查 上、下、左、右 四个方向:" },
    { line: 7, text: "        if 合法且未访问:" },
    { line: 8, text: "            标记已访问，排入队尾" },
    { line: 9, text: "return 无解" },
  ],
};

const integer = new Intl.NumberFormat("zh-CN");

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  text?: string,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

export type TutorialSidebarTab = "graph" | "code";

export interface TutorialHandlers {
  realLevelName: string;
  onExitTutorial: () => void;
  onSwitchMap: (useGuidedMap: boolean) => void;
  onSwitchAlgorithm: (algo: Algorithm) => void;
  onResetTutorial: () => void;
  onBacktrack: () => void;
  onDequeue: (nodeId?: number) => void;
  onFreePractice: () => void;
  onAdvanceBfs: () => void;
}

export function renderTeachingLegend(target: HTMLElement, snap: TutorialSnapshot): void {
  target.replaceChildren();
  const chips: [string, string][] = snap.algorithm === "dfs"
    ? [
      ["current", "当前栈顶"],
      ["in-stack", "已入栈"],
      ["popped", "已回溯"],
      ["pick", "虚线=可点击试探"],
    ]
    : [
      ["current", "正在展开"],
      ["queued", "已入队（可点出队）"],
      ["visited", "已访问"],
      ["pick", "虚线=点此加入队尾"],
    ];

  target.append(el("span", "teach-legend-title", "地板标注"));
  for (const [kind, label] of chips) {
    target.append(el("span", `floor-legend-chip floor-legend-chip--${kind}`, label));
  }
  const tip = snap.algorithm === "dfs"
    ? "方向键 / WASD 或直接点击地板 · Z 弹栈回溯"
    : snap.phase === "bfs-dequeue"
      ? "直接点击标有「点我出队」的地板或右侧队列顶部（或按空格）"
      : "方向键 / WASD 或点击周围虚线格加入队尾";
  target.append(el("span", "teach-legend-keyhint", tip));
}

function makeStepTitle(num: string, title: string, rightNode?: HTMLElement | string): HTMLElement {
  const head = el("div", "teach-section-head");
  const left = el("div", "teach-section-title");
  left.append(el("span", "teach-step-num", num), el("h3", undefined, title));
  head.append(left);
  if (rightNode) {
    head.append(typeof rightNode === "string" ? el("span", "teach-section-sub", rightNode) : rightNode);
  }
  return head;
}

function renderCheckTile(check: DirectionCheck): HTMLElement {
  const tile = el("div", `teach-dir-tile teach-dir-tile--${check.outcome}`);
  const top = el("div", "teach-dir-top");
  top.append(el("span", "teach-dir-name", `${DIR_ARROW[check.direction]} ${DIR_TEXT[check.direction]}`));
  if (check.pushed && check.outcome !== "pending") {
    top.append(el("span", "teach-dir-push", "推箱"));
  } else if (check.targetNodeId !== null && (check.outcome === "enqueued" || check.outcome === "visited")) {
    top.append(el("span", "teach-dir-id", `#${check.targetNodeId}`));
  }
  const status = el("span", "teach-dir-status", OUTCOME_LABEL[check.outcome]);
  tile.append(top, status);
  return tile;
}

function roleBadgeText(algorithm: Algorithm, item: FrontierItem, index: number, awaitingDequeue: boolean): string {
  if (algorithm === "dfs") {
    if (item.role === "new") return "刚入栈";
    if (item.role === "popped") return "刚弹出";
    if (item.role === "current") return "栈顶";
    return item.depth === 0 ? "栈底" : "路径";
  }
  if (item.role === "current") return "正在展开";
  if (awaitingDequeue && index === 1) return "点我出队";
  if (item.role === "new") return "刚入队";
  if (index === 1) return "队首";
  return "排队中";
}

function renderFrontierBucket(snap: TutorialSnapshot, onDequeue: (id?: number) => void): HTMLElement {
  const awaitingDequeue = snap.algorithm === "bfs" && snap.phase === "bfs-dequeue";
  const wrap = el(
    "div",
    `teach-bucket teach-bucket--${snap.algorithm}${awaitingDequeue ? " is-awaiting-dequeue" : ""}`,
  );
  const topCap = el(
    "div",
    "teach-bucket-cap",
    snap.algorithm === "dfs" ? "↓ 栈顶 · 入栈 / 弹栈口" : "↑ 队首 · 先进先出（可点选）",
  );
  const list = el("div", "teach-frontier-list");

  if (!snap.frontierPreview.length) {
    list.append(el("p", "teach-empty", snap.algorithm === "dfs" ? "栈已清空" : "队列已清空"));
  } else {
    const buildRow = (item: FrontierItem, idx: number): HTMLElement => {
      const clickableQueueItem = snap.algorithm === "bfs" && item.role !== "current" && awaitingDequeue;
      const isExpectedFront = clickableQueueItem && item.id === snap.expectedDequeueId;
      const row = el(
        clickableQueueItem ? "button" : "div",
        `teach-node teach-node--${item.role}${clickableQueueItem ? " teach-node--clickable" : ""}${isExpectedFront ? " teach-node--front-target" : ""}`,
      );
      if (row instanceof HTMLButtonElement) {
        row.type = "button";
        row.addEventListener("click", () => onDequeue(item.id));
      }
      row.dataset.nodeId = String(item.id);
      const left = el("div", "teach-node-main");
      const idChip = el("span", "teach-node-id", `#${item.id}`);
      const depthTag = el("span", "teach-node-depth", snap.algorithm === "dfs" ? `d${item.depth}` : `L${item.depth}`);
      const actionText = item.direction ? `${DIR_ARROW[item.direction]} ${DIR_ACTION[item.direction]}` : "起点";
      left.append(idChip, depthTag, el("span", "teach-node-action", actionText));
      row.append(
        left,
        el("span", `teach-node-badge teach-node-badge--${item.role}`, roleBadgeText(snap.algorithm, item, idx, awaitingDequeue)),
      );
      return row;
    };

    if (snap.algorithm === "dfs") {
      const reversed = [...snap.frontierPreview].reverse();
      reversed.forEach((item, idx) => list.append(buildRow(item, idx)));
      if (snap.frontierTruncated) {
        list.append(el("div", "teach-frontier-ellipsis", `⋯ 省略栈底（共 ${integer.format(snap.frontierSize)} 帧）`));
      }
    } else {
      let insertedEllipsis = false;
      snap.frontierPreview.forEach((item, idx) => {
        if (snap.frontierTruncated && !insertedEllipsis && idx > 0 && item.role === "new") {
          const prev = snap.frontierPreview[idx - 1];
          if (prev && prev.role !== "new") {
            list.append(el("div", "teach-frontier-ellipsis", `⋯ 省略队列（共 ${integer.format(snap.frontierSize)} 个）`));
            insertedEllipsis = true;
          }
        }
        list.append(buildRow(item, idx));
      });
    }
  }

  const bottomCap = el(
    "div",
    "teach-bucket-floor",
    snap.algorithm === "dfs" ? "━━━ 栈底 ━━━" : "↓ 队尾 · 新节点入队口",
  );
  wrap.append(topCap, list, bottomCap);
  return wrap;
}

function renderNetworkGraph(algorithm: Algorithm, graph: GraphSnapshot): HTMLElement {
  const wrap = el("div", "teach-graph-wrap");
  const svgW = 680;
  const svgH = 386;
  const padLeft = 54;
  const padRight = 32;
  const padTop = 34;
  const padBottom = 34;

  const svg = svgEl("svg", {
    class: "teach-graph-svg",
    viewBox: `0 0 ${svgW} ${svgH}`,
    role: "img",
    "aria-label": `${algorithm === "dfs" ? "DFS" : "BFS"} 搜索状态网状图`,
  });

  const defs = svgEl("defs");

  const gridPattern = svgEl("pattern", {
    id: "graph-dot-grid",
    width: 22,
    height: 22,
    patternUnits: "userSpaceOnUse",
  });
  gridPattern.append(svgEl("circle", { cx: 11, cy: 11, r: 1, fill: "#383432", opacity: 0.72 }));
  defs.append(gridPattern);

  const glow = svgEl("filter", { id: "graph-soft-glow", x: "-45%", y: "-45%", width: "190%", height: "190%" });
  glow.append(svgEl("feGaussianBlur", { stdDeviation: 3.2, result: "blur" }));
  const merge = svgEl("feMerge");
  merge.append(svgEl("feMergeNode", { in: "blur" }), svgEl("feMergeNode", { in: "SourceGraphic" }));
  glow.append(merge);
  defs.append(glow);

  const gradients: [string, string, string][] = [
    ["grad-current", "#6a511c", "#3a2d10"],
    ["grad-new-dfs", "#366470", "#1f353d"],
    ["grad-new-bfs", "#3a654a", "#1f3829"],
    ["grad-solved", "#5e6a1c", "#2f360e"],
    ["grad-popped", "#692822", "#381815"],
  ];
  for (const [id, c1, c2] of gradients) {
    const rg = svgEl("radialGradient", { id, cx: "35%", cy: "30%", r: "70%" });
    rg.append(
      svgEl("stop", { offset: "0%", "stop-color": c1 }),
      svgEl("stop", { offset: "100%", "stop-color": c2 }),
    );
    defs.append(rg);
  }

  const markerSpecs: [string, string][] = [
    ["arrow-tree", "#665c54"],
    ["arrow-active", "#fabd2f"],
    ["arrow-new-dfs", "#83a598"],
    ["arrow-new-bfs", "#8ec07c"],
    ["arrow-backtrack", "#fe8019"],
    ["arrow-visited", "#928374"],
  ];
  for (const [id, fill] of markerSpecs) {
    const marker = svgEl("marker", {
      id,
      viewBox: "0 0 10 10",
      refX: 8,
      refY: 5,
      markerWidth: 6.5,
      markerHeight: 6.5,
      orient: "auto",
    });
    marker.append(svgEl("path", { d: "M 0 1.2 L 9 5 L 0 8.8 z", fill }));
    defs.append(marker);
  }
  svg.append(defs);

  svg.append(svgEl("rect", { x: 0, y: 0, width: svgW, height: svgH, fill: "url(#graph-dot-grid)", rx: 4 }));

  const depthList = [...new Set(graph.nodes.map((n) => n.depth))].sort((a, b) => a - b);
  const byDepth = new Map<number, GraphNodeSnap[]>();
  for (const d of depthList) byDepth.set(d, []);
  for (const node of graph.nodes) byDepth.get(node.depth)!.push(node);

  const usableW = svgW - padLeft - padRight;
  const usableH = svgH - padTop - padBottom;
  const stepY = depthList.length > 1 ? Math.min(82, usableH / (depthList.length - 1)) : 0;
  const totalH = stepY * Math.max(0, depthList.length - 1);
  const startY = padTop + Math.max(0, (usableH - totalH) / 2);

  const pos = new Map<number, { x: number; y: number }>();

  depthList.forEach((depth, rowIdx) => {
    const y = startY + rowIdx * stepY;

    if (algorithm === "bfs" && rowIdx % 2 === 1 && stepY > 0) {
      svg.append(svgEl("rect", {
        x: padLeft - 8,
        y: y - stepY * 0.45,
        width: svgW - padLeft - 4,
        height: stepY * 0.9,
        rx: 4,
        fill: "rgba(142, 192, 124, 0.035)",
      }));
    }

    svg.append(
      svgEl("line", { x1: padLeft - 6, y1: y, x2: svgW - 14, y2: y, class: "graph-depth-line" }),
      svgEl("rect", { x: 6, y: y - 9, width: 36, height: 18, rx: 3, class: "graph-depth-pill" }),
      svgEl("text", { x: 24, y: y + 3.5, "text-anchor": "middle", class: "graph-depth-label" }, algorithm === "bfs" ? `层 ${depth}` : `深 ${depth}`),
    );

    const row = byDepth.get(depth)!;
    row.sort((a, b) => {
      const pxA = a.parentId !== null ? (pos.get(a.parentId)?.x ?? svgW / 2) : svgW / 2;
      const pxB = b.parentId !== null ? (pos.get(b.parentId)?.x ?? svgW / 2) : svgW / 2;
      if (pxA !== pxB) return pxA - pxB;
      return a.id - b.id;
    });

    const count = row.length;
    if (count === 1) {
      const only = row[0];
      const parentPos = only.parentId !== null ? pos.get(only.parentId) : null;
      const centerX = padLeft + usableW / 2;
      const x = parentPos ? centerX * 0.3 + parentPos.x * 0.7 : centerX;
      pos.set(only.id, { x, y });
    } else {
      const stepX = Math.min(126, usableW / (count - 1));
      const rowW = stepX * (count - 1);
      const startX = padLeft + (usableW - rowW) / 2;
      row.forEach((node, i) => {
        pos.set(node.id, { x: startX + i * stepX, y });
      });
    }
  });

  const radius = graph.nodes.length <= 16 ? 19 : 16;

  const edgePriority: Record<GraphEdgeSnap["kind"], number> = {
    visited: 0,
    tree: 1,
    active: 2,
    backtrack: 3,
    new: 4,
  };
  const sortedEdges = [...graph.edges].sort((a, b) => edgePriority[a.kind] - edgePriority[b.kind]);

  const edgeLayer = svgEl("g", { class: "graph-edges" });
  for (const edge of sortedEdges) {
    const pFrom = pos.get(edge.from);
    const pTo = pos.get(edge.to);
    if (!pFrom || !pTo) continue;

    if (edge.kind === "visited") {
      const dx = pTo.x - pFrom.x;
      const dy = pTo.y - pFrom.y;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const sx = pFrom.x + ux * (radius + 2);
      const sy = pFrom.y + uy * (radius + 2);
      const ex = pTo.x - ux * (radius + 5);
      const ey = pTo.y - uy * (radius + 5);
      const curveOffset = Math.min(54, Math.max(28, dist * 0.34));
      const cx = (sx + ex) / 2 + (-uy) * curveOffset;
      const cy = (sy + ey) / 2 + ux * curveOffset;
      const d = `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
      edgeLayer.append(svgEl("path", { d, class: "graph-edge graph-edge--visited", "marker-end": "url(#arrow-visited)" }));
      const mx = 0.25 * sx + 0.5 * cx + 0.25 * ex;
      const my = 0.25 * sy + 0.5 * cy + 0.25 * ey;
      edgeLayer.append(
        svgEl("circle", { cx: mx.toFixed(1), cy: my.toFixed(1), r: 8, class: "graph-edge-pill graph-edge-pill--visited" }),
        svgEl("text", { x: mx.toFixed(1), y: (my + 3.2).toFixed(1), class: "graph-edge-label graph-edge-label--visited" }, "↺"),
      );
      continue;
    }

    const src = edge.kind === "backtrack" ? pTo : pFrom;
    const dst = edge.kind === "backtrack" ? pFrom : pTo;
    const dx = dst.x - src.x;
    const dy = dst.y - src.y;
    const dist = Math.hypot(dx, dy) || 1;

    let d: string;
    let mx: number;
    let my: number;
    if (Math.abs(dy) > 12) {
      const signY = dy > 0 ? 1 : -1;
      const sx = src.x + (dx / dist) * (radius * 0.35);
      const sy = src.y + signY * (radius + 1.5);
      const ex = dst.x - (dx / dist) * (radius * 0.35);
      const ey = dst.y - signY * (radius + 5);
      const midY = (sy + ey) / 2;
      d = `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${sx.toFixed(1)} ${midY.toFixed(1)} ${ex.toFixed(1)} ${midY.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
      mx = (sx + ex) / 2;
      my = midY;
    } else {
      const ux = dx / dist;
      const uy = dy / dist;
      const sx = src.x + ux * (radius + 2);
      const sy = src.y + uy * (radius + 2);
      const ex = dst.x - ux * (radius + 5);
      const ey = dst.y - uy * (radius + 5);
      d = `M ${sx.toFixed(1)} ${sy.toFixed(1)} L ${ex.toFixed(1)} ${ey.toFixed(1)}`;
      mx = (sx + ex) / 2;
      my = (sy + ey) / 2;
    }

    const markerId = edge.kind === "new"
      ? (algorithm === "dfs" ? "arrow-new-dfs" : "arrow-new-bfs")
      : edge.kind === "active"
        ? "arrow-active"
        : edge.kind === "backtrack"
          ? "arrow-backtrack"
          : "arrow-tree";

    edgeLayer.append(svgEl("path", { d, class: `graph-edge graph-edge--${edge.kind}`, "marker-end": `url(#${markerId})` }));

    if (edge.kind === "new" || edge.kind === "backtrack") {
      const dot = svgEl("circle", { r: 3.4, class: `graph-pulse-dot graph-pulse-dot--${edge.kind}`, filter: "url(#graph-soft-glow)" });
      dot.append(svgEl("animateMotion", { dur: edge.kind === "backtrack" ? "1.1s" : "0.95s", repeatCount: "indefinite", path: d }));
      edgeLayer.append(dot);
    }

    if (edge.kind === "new" || edge.kind === "active" || edge.kind === "backtrack") {
      const labelText = edge.kind === "backtrack" ? "回溯" : DIR_ARROW[edge.direction];
      const pillW = edge.kind === "backtrack" ? 30 : 18;
      edgeLayer.append(
        svgEl("rect", { x: (mx - pillW / 2).toFixed(1), y: (my - 8.5).toFixed(1), width: pillW, height: 17, rx: 8.5, class: `graph-edge-pill graph-edge-pill--${edge.kind}` }),
        svgEl("text", { x: mx.toFixed(1), y: (my + 3.5).toFixed(1), class: `graph-edge-label graph-edge-label--${edge.kind}` }, labelText),
      );
    }
  }
  svg.append(edgeLayer);

  const nodeLayer = svgEl("g", { class: "graph-nodes" });
  for (const node of graph.nodes) {
    const p = pos.get(node.id);
    if (!p) continue;
    const g = svgEl("g", {
      class: `graph-node graph-node--${node.status}`,
      "data-node-id": node.id,
      transform: `translate(${p.x.toFixed(1)}, ${p.y.toFixed(1)})`,
    });

    if (node.status === "new") {
      g.append(svgEl("circle", { r: radius + 2, class: "graph-node-ripple" }));
    }

    if (node.status === "new" || node.status === "current" || node.status === "solved") {
      g.append(svgEl("circle", { r: radius + 5.5, class: `graph-node-ring graph-node-ring--${node.status}` }));
    }

    const circleAttrs: Record<string, string | number> = { r: radius, class: "graph-node-circle" };
    if (node.status === "current" || node.status === "new" || node.status === "solved") {
      circleAttrs.filter = "url(#graph-soft-glow)";
    }

    g.append(
      svgEl("circle", circleAttrs),
      svgEl("text", { y: 4.2, class: "graph-node-text" }, `#${node.id}`),
    );

    if (node.id === 0 && node.status !== "solved") {
      g.append(svgEl("text", { y: -(radius + 8), class: "graph-node-caption" }, "起点"));
    } else if (node.status === "solved") {
      g.append(svgEl("text", { y: radius + 14, class: "graph-node-caption graph-node-caption--solved" }, "★ 通关"));
    } else if (node.status === "popped") {
      g.append(svgEl("text", { y: radius + 13, class: "graph-node-caption graph-node-caption--popped" }, "已回溯"));
    }

    nodeLayer.append(g);
  }
  svg.append(nodeLayer);

  if (graph.windowed) {
    svg.append(svgEl("text", { x: svgW - 12, y: 16, "text-anchor": "end", class: "graph-window-note" }, `局部聚焦 · 已发现 ${integer.format(graph.totalDiscovered)} 点`));
  }

  const miniLegend = el("div", "teach-graph-legend");
  const legendItems: [string, string][] = algorithm === "dfs"
    ? [
      ["current", "当前栈顶"],
      ["new", "刚压栈"],
      ["active", "栈中路径"],
      ["popped", "刚弹出回溯"],
      ["visited", "已访问回边"],
    ]
    : [
      ["current", "正在展开"],
      ["new", "刚入队尾"],
      ["waiting", "排队等待"],
      ["visited", "已访问回边"],
    ];
  for (const [kind, text] of legendItems) {
    const item = el("span", "teach-graph-legend-item");
    item.append(el("i", `graph-dot graph-dot--${kind}`), document.createTextNode(text));
    miniLegend.append(item);
  }

  wrap.append(svg, miniLegend);
  return wrap;
}

function bindSyncHover(scope: HTMLElement): void {
  const items = scope.querySelectorAll<Element>("[data-node-id]");
  const toggle = (id: string, on: boolean) => {
    for (const node of items) {
      if (node.getAttribute("data-node-id") === id) {
        node.classList.toggle("is-linked", on);
      }
    }
  };
  for (const node of items) {
    const id = node.getAttribute("data-node-id");
    if (!id) continue;
    node.addEventListener("mouseenter", () => toggle(id, true));
    node.addEventListener("mouseleave", () => toggle(id, false));
  }
}

export function renderTutorialTopBar(
  target: HTMLElement,
  snap: TutorialSnapshot,
  handlers: TutorialHandlers,
): void {
  target.replaceChildren();
  target.dataset.algorithm = snap.algorithm;

  const left = el("div", "topbar-group");
  const exitBtn = el("button", "topbar-exit-btn", "← 退出教学");
  exitBtn.type = "button";
  exitBtn.title = "退出教学模式 (Esc)";
  exitBtn.addEventListener("click", handlers.onExitTutorial);

  const stageTabs = el("div", "topbar-segmented");
  const introTab = el("button", "topbar-seg-btn", "🎓 引导微关");
  introTab.type = "button";
  introTab.setAttribute("aria-pressed", String(snap.isGuidedMap));
  introTab.addEventListener("click", () => handlers.onSwitchMap(true));

  const realTab = el("button", "topbar-seg-btn", `🧩 实战 · ${handlers.realLevelName}`);
  realTab.type = "button";
  realTab.setAttribute("aria-pressed", String(!snap.isGuidedMap));
  realTab.addEventListener("click", () => handlers.onSwitchMap(false));
  stageTabs.append(introTab, realTab);
  left.append(exitBtn, stageTabs);

  const center = el("div", "topbar-segmented topbar-algo-switch");
  const dfsBtn = el("button", "topbar-seg-btn topbar-seg-btn--dfs", "DFS · 深度优先（栈）");
  dfsBtn.type = "button";
  dfsBtn.setAttribute("aria-pressed", String(snap.algorithm === "dfs"));
  dfsBtn.addEventListener("click", () => handlers.onSwitchAlgorithm("dfs"));

  const bfsBtn = el("button", "topbar-seg-btn topbar-seg-btn--bfs", "BFS · 广度优先（队列）");
  bfsBtn.type = "button";
  bfsBtn.setAttribute("aria-pressed", String(snap.algorithm === "bfs"));
  bfsBtn.addEventListener("click", () => handlers.onSwitchAlgorithm("bfs"));
  center.append(dfsBtn, bfsBtn);

  const right = el("div", "topbar-group");
  right.append(
    el("span", "topbar-stat", `已动手 ${snap.stepCount} 步`),
    el("span", "topbar-stat", `${snap.algorithm === "dfs" ? "栈深" : "队内"} ${integer.format(snap.frontierSize)} · 去重 ${integer.format(snap.visitedCount)}`),
  );
  const resetBtn = el("button", "teach-mini-reset", "↻ 重来");
  resetBtn.type = "button";
  resetBtn.addEventListener("click", handlers.onResetTutorial);
  right.append(resetBtn);

  target.append(left, center, right);
}

export function renderTutorialSidebar(
  target: HTMLElement,
  snap: TutorialSnapshot,
  handlers: TutorialHandlers,
  activeTab: TutorialSidebarTab,
  onSwitchTab: (tab: TutorialSidebarTab) => void,
): void {
  target.replaceChildren();
  target.dataset.algorithm = snap.algorithm;

  // 1. 常驻任务与教练反馈卡
  const taskCard = el("section", "teach-block teach-block--task");
  const badge = el(
    "span",
    `teach-kind-pill teach-kind-pill--${snap.phase === "won" ? "solved" : snap.phase === "dfs-backtrack" ? "retreat" : snap.algorithm === "dfs" ? "enter" : "expand"}`,
    snap.lessonBadge,
  );
  taskCard.append(makeStepTitle("1", snap.taskTitle, badge));
  taskCard.append(el("p", "teach-task-prompt", snap.taskPrompt));

  const fb = el("div", `teach-coach-feedback teach-coach-feedback--${snap.feedback.tone}`, snap.feedback.text);
  fb.setAttribute("role", "status");
  taskCard.append(fb);

  if (snap.boxMovedNotice && snap.phase !== "won") {
    const boxNote = el(
      "div",
      "teach-box-reset-note",
      "💡 关键原理：箱子位置变了！因为「状态 = 玩家位置 + 箱子位置」，所以地板上的访问记录随新局面重置。",
    );
    taskCard.append(boxNote);
  }

  const actionRow = el("div", "teach-task-actions");
  if (snap.algorithm === "dfs" && (snap.phase === "dfs-backtrack" || snap.phase === "dfs-free")) {
    const btBtn = el(
      "button",
      snap.phase === "dfs-backtrack" ? "teach-action-btn teach-action-btn--primary" : "teach-action-btn",
      "↩ 弹出栈顶回溯 (Z)",
    );
    btBtn.type = "button";
    btBtn.addEventListener("click", handlers.onBacktrack);
    actionRow.append(btBtn);
  }
  if (snap.algorithm === "bfs" && snap.phase === "bfs-dequeue" && snap.expectedDequeueId !== null) {
    const dqBtn = el("button", "teach-action-btn teach-action-btn--primary", `▶ 取出队首 #${snap.expectedDequeueId} (空格)`);
    dqBtn.type = "button";
    dqBtn.addEventListener("click", () => handlers.onDequeue(snap.expectedDequeueId!));
    actionRow.append(dqBtn);
  }
  if (snap.canTakeOver && snap.algorithm === "dfs") {
    const freeBtn = el(
      "button",
      snap.guidedProgress >= snap.guidedTarget ? "teach-action-btn teach-action-btn--accent" : "teach-action-btn",
      snap.guidedProgress >= snap.guidedTarget ? "🎮 已完成引导 · 切换自由实操" : "我学会了，自己来推",
    );
    freeBtn.type = "button";
    freeBtn.addEventListener("click", handlers.onFreePractice);
    actionRow.append(freeBtn);
  }
  if (snap.canTakeOver && snap.algorithm === "bfs" && snap.guidedProgress >= 2) {
    const stepBfsBtn = el("button", "teach-action-btn", "⏭ 按规则推进 1 个队首");
    stepBfsBtn.type = "button";
    stepBfsBtn.addEventListener("click", handlers.onAdvanceBfs);
    actionRow.append(stepBfsBtn);
  }
  if (snap.phase === "won") {
    const otherAlgo: Algorithm = snap.algorithm === "dfs" ? "bfs" : "dfs";
    const switchAlgoBtn = el(
      "button",
      "teach-action-btn teach-action-btn--primary",
      otherAlgo === "bfs" ? "✨ 切换学习 BFS" : "✨ 切换学习 DFS",
    );
    switchAlgoBtn.type = "button";
    switchAlgoBtn.addEventListener("click", () => handlers.onSwitchAlgorithm(otherAlgo));
    actionRow.append(switchAlgoBtn);

    if (snap.isGuidedMap) {
      const toRealBtn = el("button", "teach-action-btn teach-action-btn--accent", `🧩 实战：${handlers.realLevelName}`);
      toRealBtn.type = "button";
      toRealBtn.addEventListener("click", () => handlers.onSwitchMap(false));
      actionRow.append(toRealBtn);
    }
  }
  if (actionRow.childElementCount > 0) taskCard.append(actionRow);

  const tipBox = el("div", "teach-concept-tip");
  tipBox.append(el("span", "teach-concept-tag", "原理"), el("p", undefined, snap.conceptTip));
  taskCard.append(tipBox);

  // 2. 下半区 Tab 切换卡：栈/队列与网状图 <-> 伪代码与四方向
  const tabCard = el("section", "teach-block teach-block--tabs");
  const tabBar = el("div", "sidebar-tabbar");
  tabBar.setAttribute("role", "tablist");

  const graphTabBtn = el(
    "button",
    "sidebar-tab-btn",
    snap.algorithm === "dfs" ? "📊 栈与搜索网状图" : "📊 队列与搜索网状图",
  );
  graphTabBtn.type = "button";
  graphTabBtn.setAttribute("aria-selected", String(activeTab === "graph"));
  graphTabBtn.addEventListener("click", () => onSwitchTab("graph"));

  const codeTabBtn = el("button", "sidebar-tab-btn", "💻 伪代码与四方向");
  codeTabBtn.type = "button";
  codeTabBtn.setAttribute("aria-selected", String(activeTab === "code"));
  codeTabBtn.addEventListener("click", () => onSwitchTab("code"));

  tabBar.append(graphTabBtn, codeTabBtn);
  tabCard.append(tabBar);

  if (activeTab === "graph") {
    const dual = el("div", "sidebar-dual-stack");
    dual.append(
      renderNetworkGraph(snap.algorithm, snap.graph),
      renderFrontierBucket(snap, handlers.onDequeue),
    );
    bindSyncHover(dual);
    tabCard.append(dual);
  } else {
    if (snap.checks.length > 0) {
      const dirRow = el("div", "teach-dir-row");
      for (const check of snap.checks) dirRow.append(renderCheckTile(check));
      tabCard.append(dirRow);
    }
    const codeList = el("ol", "teach-code");
    const activeLines = new Set(snap.pseudoLines);
    for (const row of PSEUDOCODE[snap.algorithm]) {
      const isActive = activeLines.has(row.line);
      const li = el("li", isActive ? "teach-code-line is-active" : "teach-code-line");
      li.append(
        el("span", "teach-code-num", String(row.line).padStart(2, "0")),
        el("code", undefined, row.text),
      );
      codeList.append(li);
    }
    tabCard.append(codeList);
  }

  target.append(taskCard, tabCard);
}
