import type { Direction } from "./core/model.ts";
import type { Algorithm, SearchResult } from "./core/search.ts";
import type { AssistBranch, AssistBranchOutcome } from "./worker.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const DIR_ARROW: Record<Direction, string> = { up: "↑", down: "↓", left: "←", right: "→" };
const DIR_NAME: Record<Direction, string> = { up: "向上", down: "向下", left: "向左", right: "向右" };
const DIR_SHORT: Record<Direction, string> = { up: "上", down: "下", left: "左", right: "右" };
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

export interface AssistThinkingInput {
  phase: "computing" | "ready" | "followed" | "rerouted" | "deadend" | "limited" | "arrived";
  algorithm: Algorithm;
  path: readonly Direction[];
  expanded: number | null;
  generated: number | null;
  depth: number | null;
  visited: number | null;
  elapsedMs: number | null;
  branches: readonly AssistBranch[] | null;
  onOpenTeach: () => void;
}

function branchLabel(branch: AssistBranch): string {
  switch (branch.outcome) {
    case "recommended":
      return `★ 推荐 · ${branch.totalSteps ?? "?"}步`;
    case "solvable": {
      if (branch.deltaSteps !== null && branch.deltaSteps > 0) {
        return `可走 · 绕远+${branch.deltaSteps}步`;
      }
      if (branch.deltaSteps !== null && branch.deltaSteps < 0) {
        return `可走 · 更近${branch.totalSteps}步`;
      }
      return `可走 · 同长${branch.totalSteps ?? "?"}步`;
    }
    case "deadend":
      return "⚠ 死胡同(无解)";
    case "blocked":
      return "× 箱子推不动";
    case "wall":
      return "× 撞墙";
    case "unknown":
      return "… 超出前瞻预算";
  }
}

function branchColors(outcome: AssistBranchOutcome, algorithm: Algorithm): {
  stroke: string;
  fill: string;
  text: string;
  dashed: boolean;
} {
  if (outcome === "recommended") {
    return algorithm === "bfs"
      ? { stroke: "#8ec07c", fill: "rgba(104, 157, 106, 0.24)", text: "#fbf1c7", dashed: false }
      : { stroke: "#83a598", fill: "rgba(69, 133, 136, 0.24)", text: "#fbf1c7", dashed: false };
  }
  if (outcome === "solvable") {
    return { stroke: "#d79921", fill: "rgba(215, 153, 33, 0.14)", text: "#fabd2f", dashed: false };
  }
  if (outcome === "deadend") {
    return { stroke: "#fb4934", fill: "rgba(204, 36, 29, 0.18)", text: "#fb4934", dashed: true };
  }
  return { stroke: "#504945", fill: "#282828", text: "#928374", dashed: true };
}

function renderLookaheadSvg(algorithm: Algorithm, branches: readonly AssistBranch[]): HTMLElement {
  const svgW = 380;
  const svgH = 176;
  const svg = svgEl("svg", {
    class: "assist-branch-svg",
    viewBox: `0 0 ${svgW} ${svgH}`,
    role: "img",
    "aria-label": "当前局面四方向前瞻推演图",
  });

  const cx = 48;
  const cy = svgH / 2;
  const rowYs = [24, 66, 110, 152];
  const cardX = 148;
  const cardW = 224;
  const cardH = 30;

  branches.forEach((branch, idx) => {
    const ty = rowYs[idx] ?? cy;
    const palette = branchColors(branch.outcome, algorithm);
    const sx = cx + 22;
    const ex = cardX - 2;
    const mx = (sx + ex) / 2;
    const d = `M ${sx} ${cy} C ${mx} ${cy} ${mx} ${ty} ${ex} ${ty}`;

    svg.append(svgEl("path", {
      d,
      fill: "none",
      stroke: palette.stroke,
      "stroke-width": branch.outcome === "recommended" ? 2.6 : 1.5,
      "stroke-dasharray": palette.dashed ? "4 3" : "",
      class: branch.outcome === "recommended" ? "assist-branch-edge--rec" : "",
    }));

    if (branch.outcome === "recommended") {
      const dot = svgEl("circle", { r: 3, fill: "#fbf1c7" });
      dot.append(svgEl("animateMotion", { dur: "1.1s", repeatCount: "indefinite", path: d }));
      svg.append(dot);
    }

    const g = svgEl("g");
    g.append(
      svgEl("rect", {
        x: cardX,
        y: ty - cardH / 2,
        width: cardW,
        height: cardH,
        rx: 5,
        fill: palette.fill,
        stroke: palette.stroke,
        "stroke-width": branch.outcome === "recommended" ? 1.8 : 1.1,
      }),
      svgEl("text", {
        x: cardX + 10,
        y: ty + 4,
        fill: "#fbf1c7",
        "font-family": "var(--font-mono)",
        "font-size": 11.5,
        "font-weight": 800,
      }, `${DIR_ARROW[branch.direction]} ${DIR_SHORT[branch.direction]}${branch.pushed ? "(推)" : ""}`),
      svgEl("text", {
        x: cardX + cardW - 10,
        y: ty + 4,
        "text-anchor": "end",
        fill: palette.text,
        "font-family": "var(--font-mono)",
        "font-size": 10.8,
        "font-weight": 700,
      }, branchLabel(branch)),
    );
    svg.append(g);
  });

  // Origin node ("当前")
  const origin = svgEl("g");
  origin.append(
    svgEl("circle", { cx, cy, r: 22, fill: "#3c3836", stroke: "#fabd2f", "stroke-width": 2.2 }),
    svgEl("text", {
      x: cx,
      y: cy + 4,
      "text-anchor": "middle",
      fill: "#fbf1c7",
      "font-size": 11,
      "font-weight": 800,
    }, "当前"),
  );
  svg.append(origin);

  return svg as unknown as HTMLElement;
}

function buildAssistNarrative(input: AssistThinkingInput): string {
  const algoLabel = input.algorithm === "bfs" ? "BFS（队列·逐层扩展）" : "DFS（栈·深度优先）";
  if (input.phase === "computing") {
    return `${algoLabel}正在从您当前局面出发展开搜索状态空间，并同步前瞻评估四个方向的后续结果…`;
  }
  if (input.phase === "arrived") {
    return "当前局面全部箱子均已落在目标点上，终止条件满足，无需继续扩展状态空间。";
  }
  if (input.phase === "deadend") {
    const exp = input.expanded !== null ? `已扩展全部 ${integer.format(input.expanded)} 个可达局面` : "已穷尽全部可达局面";
    return `${algoLabel}${exp}后队列/栈完全清空，仍未遇到通关局面——算法由此给出严格判定：当前局面已落入死胡同（无解），必须撤销退回。`;
  }
  if (input.phase === "limited") {
    return `${algoLabel}在当前预算内未能到达通关状态，建议切为 BFS 或撤销上一步缩小搜索深度。`;
  }

  const nextDir = input.path[0];
  const steps = input.path.length;
  const expText = input.expanded !== null ? `共扩展 ${integer.format(input.expanded)} 个局面` : "";
  const deadCount = input.branches?.filter((b) => b.outcome === "deadend").length ?? 0;
  const dangerHint = deadCount > 0 ? `；同时前瞻发现 ${deadCount} 个方向会直接导致无解死胡同，已为您避开` : "";

  if (input.algorithm === "bfs") {
    return `BFS 从当前位置按步数由近到远逐层搜索${expText ? `（${expText}）` : ""}，在第 ${integer.format(steps)} 层最先命中通关状态，因此「${DIR_NAME[nextDir]}」所在路线必为当前最短解${dangerHint}。`;
  }
  return `DFS 从当前位置按固定顺序 上→下→左→右 深度试探${expText ? `（${expText}）` : ""}，在栈中率先打通一条 ${integer.format(steps)} 步可行路线，因此建议顺着这条支路走「${DIR_NAME[nextDir]}」${dangerHint}（不一定最短，可切 BFS 对比）。`;
}

export function renderAssistThinking(target: HTMLElement, input: AssistThinkingInput): void {
  target.replaceChildren();
  target.dataset.mode = "assist";
  target.dataset.algorithm = input.algorithm;

  const head = el("div", "thinking-head");
  const title = el("div", "thinking-title");
  title.append(
    el("span", "thinking-dot"),
    el("strong", undefined, "算法实时思路"),
    el("span", `algo-badge algo-badge--${input.algorithm}`, input.algorithm === "bfs" ? "BFS 逐层推演" : "DFS 深度推演"),
  );
  head.append(title);

  if (input.expanded !== null) {
    const meta = el(
      "span",
      "thinking-meta",
      `扩展 ${integer.format(input.expanded)}${input.elapsedMs !== null ? ` · ${input.elapsedMs.toFixed(input.elapsedMs < 10 ? 2 : 1)} ms` : ""}`,
    );
    head.append(meta);
  }

  const narrative = el("p", "thinking-copy", buildAssistNarrative(input));
  target.append(head, narrative);

  if (input.phase !== "arrived") {
    const diagramBox = el("div", "thinking-diagram");
    const diagramHead = el("div", "thinking-subhead");
    diagramHead.append(
      el("span", undefined, "四方向实时前瞻评估（为什么选这步、不选别的方向）"),
    );
    diagramBox.append(diagramHead);

    if (input.branches && input.branches.length > 0) {
      diagramBox.append(renderLookaheadSvg(input.algorithm, input.branches));
    } else {
      diagramBox.append(el("p", "thinking-loading", "正在前瞻计算四个方向的后续步数与死胡同风险…"));
    }
    target.append(diagramBox);
  }

  const foot = el("div", "thinking-foot");
  const jumpBtn = el("button", "thinking-jump-btn", "🎓 去边玩边学");
  jumpBtn.type = "button";
  jumpBtn.addEventListener("click", input.onOpenTeach);
  foot.append(jumpBtn);
  target.append(foot);
}

export function renderSolutionThinking(
  target: HTMLElement,
  latest: SearchResult,
  stepIndex: number,
  totalFrames: number,
  action: Direction | null,
): void {
  target.replaceChildren();
  target.dataset.mode = "solution";
  target.dataset.algorithm = latest.algorithm;

  const totalSteps = Math.max(0, totalFrames - 1);
  const remaining = Math.max(0, totalSteps - stepIndex);

  const head = el("div", "thinking-head");
  const title = el("div", "thinking-title");
  title.append(
    el("span", "thinking-dot"),
    el("strong", undefined, "算法实时思路 · 解法回放"),
    el("span", `algo-badge algo-badge--${latest.algorithm}`, latest.algorithm === "bfs" ? "BFS 最短解" : "DFS 首条可行解"),
  );
  head.append(title);

  const stepLine = action
    ? `当前正在执行第 ${stepIndex} / ${totalSteps} 步（${DIR_ARROW[action]} ${DIR_NAME[action]}），距离全部箱子就位还剩 ${remaining} 步。`
    : `准备从起始局面开始演示共 ${totalSteps} 步的通关方案。`;

  const algoLine = latest.algorithm === "bfs"
    ? `BFS 按队列逐层搜索，共扩展 ${integer.format(latest.expanded)} 个局面（队列峰值 ${integer.format(latest.peakFrontier)}），证明 ${totalSteps} 步为最短路线。`
    : `DFS 按栈（上→下→左→右）深挖，共扩展 ${integer.format(latest.expanded)} 个局面（栈峰值 ${integer.format(latest.peakFrontier)}），最先打通这条 ${totalSteps} 步路线。`;

  target.append(
    head,
    el("p", "thinking-copy", `${stepLine} ${algoLine}`),
  );
}
