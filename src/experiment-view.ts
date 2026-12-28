import type { Algorithm, SearchResult } from "./core/search.ts";

export const algorithmName: Record<Algorithm, string> = {
  bfs: "分支定界法",
  dfs: "回溯法",
};

const statusLabels: Record<Exclude<SearchResult["status"], "solved">, string> = {
  unsolvable: "已证明无解",
  "expansion-limit": "达到扩展上限",
  timeout: "达到时间上限",
  cancelled: "已取消",
};

export function statusName({ status, algorithm }: SearchResult): string {
  if (status === "solved") return algorithm === "dfs" ? "找到首条可行解" : "找到最短解";
  return statusLabels[status];
}

export type AlgoMetrics = {
  expanded: number;
  steps: number | null;
  elapsedMs?: number;
};

export type UserClearMetrics = {
  attempts: number;
  steps: number;
  pushes: number;
};

export type LevelSummaryRecord = {
  id: string;
  levelName: string;
  order: number;
  isRandom: boolean;
  cleared: boolean;
  computing?: boolean;
  bfs: AlgoMetrics | null;
  dfs: AlgoMetrics | null;
  user: UserClearMetrics | null;
};

type BenchmarkRow = {
  levelId?: string;
  levelName: string;
  algorithm: Algorithm;
  runs: number;
  solved: number;
  pathLength: number | null;
  pathLengthMin: number | null;
  pathLengthMax: number | null;
  elapsedMsMedian: number;
  expandedMedian: number;
};

export type BenchmarkData = {
  environment: { runtime: string; platform: string; cpu: string };
  configuration: { repeats: number; limits: { maxExpanded: number; maxTimeMs: number } };
  rows: BenchmarkRow[];
};

type SeriesKey = "bfs" | "dfs" | "user";
type ScaleMode = "log" | "linear";

/* Official morhetz/gruvbox Dark pigment tokens */
const SERIES_META: Record<SeriesKey, { label: string; short: string; color: string; border: string }> = {
  bfs: { label: "分支定界法（队列分层）", short: "分支定界法", color: "#8ec07c", border: "#689d6a" },
  dfs: { label: "回溯法（深度回溯）", short: "回溯法", color: "#83a598", border: "#458588" },
  user: { label: "用户自己", short: "用户自己", color: "#fe8019", border: "#d65d0e" },
};

const ALGO_COLORS: Record<Algorithm, { color: string; border: string }> = {
  bfs: { color: "#8ec07c", border: "#689d6a" },
  dfs: { color: "#83a598", border: "#458588" },
};

const SERIES_ORDER: readonly SeriesKey[] = ["bfs", "dfs", "user"];
const SVG_NS = "http://www.w3.org/2000/svg";
const integer = new Intl.NumberFormat("zh-CN");

export const number = (n: number) => integer.format(Math.round(n));
export const ms = (n: number) => `${n.toFixed(n < 10 ? 2 : 1)} ms`;

function compactNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}K`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return number(n);
}

function compactTick(n: number): string {
  return compactNumber(n).replace(/\.0([KM])$/, "$1");
}

function formatRatio(ratio: number): string {
  if (!Number.isFinite(ratio)) return "—";
  if (ratio >= 100) return `${ratio.toFixed(0)}×`;
  if (ratio >= 10) return `${ratio.toFixed(1)}×`;
  return `${ratio.toFixed(1)}×`;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, name?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (name) element.className = name;
  return element;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  text?: string,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, String(value));
  }
  if (text !== undefined) node.textContent = text;
  return node;
}

/* ============================================================================
   SHARED COMPACT HORIZONTAL BAR CHART (2 metrics: 计算量 & 步长)
   ============================================================================ */

type HBarRow = {
  label: string;
  color: string;
  value: number | null;
  valueText: string;
  note?: string;
  emptyText?: string;
};

function createHorizontalBarCard(
  title: string,
  subtitle: string,
  rows: readonly HBarRow[],
  useLogWhenWide = true,
): HTMLElement {
  const card = make("div", undefined, "mini-chart-card");
  const head = make("div", undefined, "mini-chart-head");
  head.append(make("h3", title), make("span", subtitle));
  card.append(head);

  const width = 440;
  const rowH = 36;
  const padY = 4;
  const height = padY * 2 + rows.length * rowH;
  const trackX = 94;
  const trackW = 216;
  const barH = 14;

  const positives = rows.map((r) => r.value).filter((v): v is number => v !== null && v > 0);
  const maxVal = Math.max(1, ...positives);
  const minPos = positives.length ? Math.min(...positives) : 1;
  const logMode = useLogWhenWide && positives.length > 1 && maxVal / minPos >= 12;
  const logMax = Math.log10(maxVal + 1);

  const svg = svgEl("svg", {
    class: "mini-chart-svg",
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": `${title}对比图`,
  });

  rows.forEach((row, idx) => {
    const cy = padY + idx * rowH + rowH / 2;
    const barY = cy - barH / 2;
    const g = svgEl("g");

    g.append(
      svgEl("rect", { x: 2, y: cy - 4, width: 8, height: 8, rx: 1.5, fill: row.color }),
      svgEl("text", {
        x: 16,
        y: cy + 4,
        fill: "#ebdbb2",
        "font-size": 12,
        "font-weight": 600,
      }, row.label),
    );

    g.append(svgEl("rect", {
      x: trackX,
      y: barY,
      width: trackW,
      height: barH,
      rx: 3,
      fill: "#282828",
      stroke: "#3c3836",
      "stroke-width": 1,
    }));

    if (row.value === null) {
      g.append(svgEl("rect", {
        x: trackX + 1,
        y: barY + 1,
        width: trackW - 2,
        height: barH - 2,
        rx: 2,
        fill: "transparent",
        stroke: "#504945",
        "stroke-dasharray": "4 3",
        "stroke-width": 1,
      }));
    } else if (row.value > 0) {
      const frac = logMode ? Math.log10(row.value + 1) / logMax : row.value / maxVal;
      const barW = Math.max(6, Math.min(1, frac) * trackW);
      g.append(svgEl("rect", {
        x: trackX,
        y: barY,
        width: barW,
        height: barH,
        rx: 3,
        fill: row.color,
      }));
    }

    g.append(svgEl("text", {
      x: width,
      y: row.note ? cy : cy + 4,
      "text-anchor": "end",
      fill: row.value === null ? "#928374" : "#fbf1c7",
      "font-family": "var(--font-mono)",
      "font-size": 11.5,
      "font-weight": 700,
    }, row.value === null ? (row.emptyText ?? "—") : row.valueText));

    if (row.note) {
      g.append(svgEl("text", {
        x: width,
        y: cy + 12,
        "text-anchor": "end",
        fill: "#928374",
        "font-family": "var(--font-mono)",
        "font-size": 9.5,
      }, row.note));
    }

    svg.append(g);
  });

  card.append(svg);
  if (logMode) {
    card.append(make("p", "注：跨数量级较大，横条长度采用对数比例展示", "mini-chart-scale-note"));
  }
  return card;
}

/* ============================================================================
   1. PER-LEVEL POST-CLEAR COMPARISON PANEL (Shown on #game when a level is won)
   ============================================================================ */

export interface ClearSummaryOptions {
  nextLabel?: string;
  onNextLevel?: () => void;
  onEnterLearn?: (hash: string) => void;
  onClose?: () => void;
  inModal?: boolean;
}

export function showClearSummary(
  target: HTMLElement,
  record: LevelSummaryRecord,
  options: ClearSummaryOptions = {},
): void {
  target.replaceChildren();

  const header = make("header", undefined, "clear-summary-head");
  const titleWrap = make("div");
  titleWrap.append(
    make("h2", `${record.levelName} · 通关总结`),
  );

  const actions = make("div", undefined, "clear-summary-actions");
  const badge = make(
    "span",
    record.user ? "手动通关" : "自动通关",
    record.user ? "clear-badge clear-badge--manual" : "clear-badge",
  );
  actions.append(badge);
  header.append(titleWrap, actions);
  target.append(header);

  if (record.computing && !record.bfs && !record.dfs) {
    target.append(make("p", "正在计算最短步数…", "clear-summary-loading"));
  } else {
    const bfsSteps = record.bfs?.steps ?? null;
    const dfsSteps = record.dfs?.steps ?? null;
    const userSteps = record.user?.steps ?? null;

    const grid = make("div", undefined, "two-chart-grid");

    // 仅保留步长对比
    grid.append(createHorizontalBarCard(
      "步长对比",
      "总移动步数",
      [
        {
          label: "分支定界法",
          color: SERIES_META.bfs.color,
          value: bfsSteps,
          valueText: bfsSteps !== null ? `${number(bfsSteps)} 步` : "—",
          note: bfsSteps !== null ? "最短解" : undefined,
          emptyText: record.computing ? "计算中…" : "未完成",
        },
        {
          label: "回溯法",
          color: SERIES_META.dfs.color,
          value: dfsSteps,
          valueText: dfsSteps !== null ? `${number(dfsSteps)} 步` : "—",
          note: dfsSteps !== null && bfsSteps && bfsSteps > 0 ? `${formatRatio(dfsSteps / bfsSteps)} 最短解` : undefined,
          emptyText: record.computing ? "计算中…" : "未完成",
        },
        {
          label: "你",
          color: SERIES_META.user.color,
          value: userSteps,
          valueText: userSteps !== null ? `${number(userSteps)} 步` : "未手动通关",
          note: userSteps !== null && bfsSteps && bfsSteps > 0
            ? (userSteps === bfsSteps ? "最短解" : `+${userSteps - bfsSteps} 步`)
            : undefined,
          emptyText: "未手动通关",
        },
      ],
    ));

    let guideTag = "算法揭秘";
    let guideTitle = "想看看回溯法和分支定界法怎么解这一关吗？";
    let guideBody = "进入「边玩边学」，亲手操作队列与栈。";

    if (userSteps !== null && bfsSteps !== null) {
      const diff = userSteps - bfsSteps;
      if (diff <= 0) {
        guideTag = "🎯 达成最短解";
        guideTitle = `正好 ${number(bfsSteps)} 步，一步不差！`;
        guideBody = "去「边玩边学」看看分支定界法如何保证每次都找到最短路。";
      } else if (diff <= 4) {
        guideTag = "👏 接近最短解";
        guideTitle = `只比最短解（${number(bfsSteps)} 步）多 ${number(diff)} 步`;
        guideBody = "去「边玩边学」用分支定界法队列找到最短路径。";
      } else {
        guideTag = "🧭 成功通关";
        guideTitle = `走了 ${number(userSteps)} 步（最短 ${number(bfsSteps)} 步）`;
        guideBody = "绕路很像回溯法，去「边玩边学」对比回溯法与分支定界法的区别。";
      }
    } else if (userSteps === null) {
      guideTag = "🤖 自动通关";
      guideTitle = "想亲手演练一遍算法吗？";
      guideBody = "去「边玩边学」一步步体验回溯法与分支定界法。";
    }

    const targetHash = "#lesson/model";
    const ctaLabel = "🎓 进入边玩边学 →";

    const guideCard = make("div", undefined, "mini-chart-card clear-guide-card");
    guideCard.append(
      make("p", guideTag, "clear-guide-tag"),
      make("h3", guideTitle, "clear-guide-title"),
      make("p", guideBody, "clear-guide-body"),
    );

    const btnRow = make("div", undefined, "clear-guide-actions");
    const guideBtn = make("a", ctaLabel, "clear-guide-btn");
    guideBtn.href = targetHash;
    if (options.onEnterLearn) {
      guideBtn.addEventListener("click", (e) => {
        e.preventDefault();
        options.onEnterLearn?.(targetHash);
      });
    }
    btnRow.append(guideBtn);

    if (options.onNextLevel) {
      const nextBtn = make("button", options.nextLabel ?? "下一关 →", "clear-next-btn");
      nextBtn.type = "button";
      nextBtn.addEventListener("click", () => options.onNextLevel?.());
      btnRow.append(nextBtn);
    }

    if (options.inModal && options.onClose) {
      const closeBtn = make("button", "留在当前局面", "clear-stay-btn");
      closeBtn.type = "button";
      closeBtn.addEventListener("click", () => options.onClose?.());
      btnRow.append(closeBtn);
    }

    guideCard.append(btnRow);
    grid.append(guideCard);
    target.append(grid);
  }
}

/* ============================================================================
   2. SIMPLIFIED LAB SUMMARY PAGE (Aggregates all levels: 2 charts + 1 table)
   ============================================================================ */

type ScaleAxis = {
  toY: (value: number) => number;
  ticks: { value: number; label: string }[];
};

function buildLinearAxis(maxValue: number, plotTop: number, plotHeight: number): ScaleAxis {
  const safeMax = Math.max(1, maxValue);
  const rawStep = safeMax / 4;
  const pow = 10 ** Math.floor(Math.log10(rawStep));
  const norm = rawStep / pow;
  const niceNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  const step = niceNorm * pow;
  const maxDomain = Math.ceil(safeMax / step) * step;
  const ticks: { value: number; label: string }[] = [];
  for (let v = 0; v <= maxDomain + step * 0.01; v += step) {
    const clean = Math.round(v);
    ticks.push({ value: clean, label: compactTick(clean) });
  }
  return {
    ticks,
    toY: (val: number) => plotTop + plotHeight - (Math.max(0, val) / maxDomain) * plotHeight,
  };
}

function buildLogAxis(maxValue: number, plotTop: number, plotHeight: number): ScaleAxis {
  const safeMax = Math.max(10, maxValue);
  const maxExp = Math.ceil(Math.log10(safeMax * 1.35));
  const maxDomain = 10 ** maxExp;
  const logMax = Math.log10(maxDomain + 1);
  const ticks: { value: number; label: string }[] = [{ value: 0, label: "0" }];
  for (let exp = 1; exp <= maxExp; exp++) {
    const v = 10 ** exp;
    ticks.push({ value: v, label: compactTick(v) });
  }
  return {
    ticks,
    toY: (val: number) => {
      if (val <= 0) return plotTop + plotHeight;
      const ratio = Math.log10(val + 1) / logMax;
      return plotTop + plotHeight - Math.min(1, Math.max(0, ratio)) * plotHeight;
    },
  };
}

function createGroupedMetricChart(
  title: string,
  subtitle: string,
  metric: "compute" | "steps",
  records: readonly LevelSummaryRecord[],
  scale: ScaleMode,
): HTMLElement {
  const card = make("section", undefined, "summary-chart-card");
  const head = make("div", undefined, "summary-chart-head");
  head.append(make("h3", title), make("p", subtitle));
  card.append(head);

  const canvasWrap = make("div", undefined, "viz-canvas-wrap");
  const tooltip = make("div", undefined, "viz-tooltip");
  tooltip.setAttribute("role", "status");

  const svgW = Math.max(500, records.length * 150 + 76);
  const svgH = 290;
  const padLeft = 52;
  const padRight = 18;
  const padTop = 34;
  const padBottom = 48;
  const plotW = svgW - padLeft - padRight;
  const plotH = svgH - padTop - padBottom;
  const baselineY = padTop + plotH;

  const getVal = (rec: LevelSummaryRecord, key: SeriesKey): number | null => {
    if (metric === "compute") {
      if (key === "bfs") return rec.bfs ? rec.bfs.expanded : null;
      if (key === "dfs") return rec.dfs ? rec.dfs.expanded : null;
      return rec.user ? rec.user.attempts : null;
    }
    if (key === "bfs") return rec.bfs ? rec.bfs.steps : null;
    if (key === "dfs") return rec.dfs ? rec.dfs.steps : null;
    return rec.user ? rec.user.steps : null;
  };

  const allVals: number[] = [];
  for (const rec of records) {
    for (const key of SERIES_ORDER) {
      const v = getVal(rec, key);
      if (v !== null) allVals.push(v);
    }
  }
  const maxVal = Math.max(1, ...allVals);
  const axis = scale === "linear"
    ? buildLinearAxis(maxVal * 1.08, padTop, plotH)
    : buildLogAxis(maxVal, padTop, plotH);

  const svg = svgEl("svg", {
    class: "summary-svg",
    viewBox: `0 0 ${svgW} ${svgH}`,
    role: "img",
    "aria-label": `${title}统计图`,
  });

  svg.append(svgEl("rect", {
    x: padLeft,
    y: padTop,
    width: plotW,
    height: plotH,
    rx: 4,
    fill: "#222425",
  }));

  for (const tick of axis.ticks) {
    const y = axis.toY(tick.value);
    if (y < padTop - 2 || y > baselineY + 2) continue;
    const isBase = Math.abs(y - baselineY) < 1;
    svg.append(svgEl("line", {
      x1: padLeft,
      y1: y,
      x2: padLeft + plotW,
      y2: y,
      stroke: isBase ? "#504945" : "#383432",
      "stroke-dasharray": isBase ? "" : "3 5",
      "stroke-width": isBase ? 1.2 : 1,
    }));
    svg.append(svgEl("text", {
      x: padLeft - 8,
      y: y + 4,
      "text-anchor": "end",
      fill: "#a89984",
      "font-family": "var(--font-mono)",
      "font-size": 10.5,
    }, tick.label));
  }

  const slotW = plotW / Math.max(1, records.length);
  const barW = Math.min(34, Math.max(18, (slotW - 44) / 3));
  const gap = Math.min(10, Math.max(6, (slotW - 3 * barW - 24) / 2));
  const totalW = 3 * barW + 2 * gap;

  const showTip = (rec: LevelSummaryRecord, key: SeriesKey, value: number | null, clientX: number, clientY: number) => {
    tooltip.replaceChildren();
    const headRow = make("div", undefined, "viz-tooltip-head");
    const swatch = make("span", undefined, "legend-dot");
    swatch.style.background = SERIES_META[key].color;
    headRow.append(swatch, make("span", `${rec.levelName} · ${SERIES_META[key].short}`));

    let primary = "未手动通关";
    const details: [string, string][] = [];
    if (value !== null) {
      if (metric === "compute") {
        primary = key === "user" ? `${number(value)} 次尝试` : `${number(value)} 个局面`;
        const bfsExp = rec.bfs?.expanded;
        if (key !== "bfs" && bfsExp && bfsExp > 0) details.push(["对比 BFS", `${formatRatio(value / bfsExp)} BFS`]);
        const steps = getVal(rec, key === "user" ? "user" : key);
        if (key === "user" && rec.user) {
          details.push(["通关步长", `${number(rec.user.steps)} 步`]);
          details.push(["推箱次数", `${number(rec.user.pushes)} 次`]);
        } else {
          const st = key === "bfs" ? rec.bfs?.steps : rec.dfs?.steps;
          if (st !== null && st !== undefined) details.push(["解步长", `${number(st)} 步`]);
        }
        void steps;
      } else {
        primary = `${number(value)} 步`;
        const bfsSt = rec.bfs?.steps;
        if (key !== "bfs" && bfsSt && bfsSt > 0) {
          details.push(["对比最短解", value === bfsSt ? "等于最短解" : `${formatRatio(value / bfsSt)} 最短解`]);
        }
        if (key === "user" && rec.user) {
          details.push(["人工尝试", `${number(rec.user.attempts)} 次`]);
          details.push(["推箱次数", `${number(rec.user.pushes)} 次`]);
        } else {
          const exp = key === "bfs" ? rec.bfs?.expanded : rec.dfs?.expanded;
          if (exp !== undefined) details.push(["扩展局面", `${number(exp)} 个`]);
        }
      }
    } else {
      details.push(["提示", "在「游戏与教学」手动通关后自动记录"]);
    }

    const body = make("div", undefined, "viz-tooltip-rows");
    for (const [k, v] of details) {
      const line = make("div", undefined, "viz-tooltip-row");
      line.append(make("span", k), make("strong", v));
      body.append(line);
    }

    tooltip.append(headRow, make("div", primary, "viz-tooltip-primary"), body);
    tooltip.classList.add("is-visible");

    const cardRect = card.getBoundingClientRect();
    const tipW = tooltip.offsetWidth || 210;
    const tipH = tooltip.offsetHeight || 110;
    let left = clientX - cardRect.left + 12;
    if (left + tipW > cardRect.width - 8) left = clientX - cardRect.left - tipW - 12;
    left = Math.max(8, Math.min(left, cardRect.width - tipW - 8));
    let top = clientY - cardRect.top - tipH - 10;
    if (top < 8) top = clientY - cardRect.top + 14;
    top = Math.max(8, Math.min(top, cardRect.height - tipH - 8));
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  };

  records.forEach((rec, recIdx) => {
    const groupX = padLeft + recIdx * slotW;
    const startX = groupX + (slotW - totalW) / 2;

    svg.append(svgEl("rect", {
      x: groupX + 6,
      y: padTop + 4,
      width: slotW - 12,
      height: plotH - 4,
      rx: 4,
      fill: "#282828",
      "fill-opacity": 0.45,
      stroke: "#3c3836",
      "stroke-width": 1,
    }));

    svg.append(
      svgEl("text", {
        x: groupX + slotW / 2,
        y: baselineY + 21,
        "text-anchor": "middle",
        fill: "#fbf1c7",
        "font-size": 12,
        "font-weight": 700,
      }, rec.levelName),
      svgEl("text", {
        x: groupX + slotW / 2,
        y: baselineY + 37,
        "text-anchor": "middle",
        fill: rec.user ? "#b8bb26" : "#928374",
        "font-family": "var(--font-mono)",
        "font-size": 9.8,
      }, rec.user ? "已手动通关" : rec.cleared ? "自动通关" : "基准数据"),
    );

    SERIES_ORDER.forEach((key, sIdx) => {
      const x = startX + sIdx * (barW + gap);
      const val = getVal(rec, key);
      const meta = SERIES_META[key];
      const barGroup = svgEl("g", { class: "viz-bar-group" });

      // Wide hit target
      barGroup.append(svgEl("rect", {
        x: x - 3,
        y: padTop,
        width: barW + 6,
        height: plotH,
        fill: "transparent",
      }));

      if (val === null) {
        // Subtle dashed placeholder on baseline for uncleared user slot
        barGroup.append(
          svgEl("rect", {
            x,
            y: baselineY - 14,
            width: barW,
            height: 14,
            rx: 2,
            fill: "transparent",
            stroke: "#504945",
            "stroke-dasharray": "3 2",
            "stroke-width": 1,
          }),
          svgEl("text", {
            x: x + barW / 2,
            y: baselineY - 19,
            "text-anchor": "middle",
            fill: "#7c6f64",
            "font-family": "var(--font-mono)",
            "font-size": 10,
          }, "—"),
        );
      } else {
        const y = axis.toY(val);
        const h = Math.max(4, baselineY - y);
        const rectY = baselineY - h;
        barGroup.append(
          svgEl("rect", {
            x,
            y: rectY,
            width: barW,
            height: h,
            rx: 3,
            fill: meta.color,
          }),
          svgEl("text", {
            x: x + barW / 2,
            y: Math.max(15, rectY - 6),
            "text-anchor": "middle",
            fill: meta.color,
            "font-family": "var(--font-mono)",
            "font-size": 10,
            "font-weight": 700,
          }, compactNumber(val)),
        );
      }

      barGroup.addEventListener("mouseenter", (e) => showTip(rec, key, val, e.clientX, e.clientY));
      barGroup.addEventListener("mousemove", (e) => showTip(rec, key, val, e.clientX, e.clientY));
      barGroup.addEventListener("mouseleave", () => tooltip.classList.remove("is-visible"));

      svg.append(barGroup);
    });
  });

  canvasWrap.append(svg);
  card.append(canvasWrap, tooltip);
  return card;
}

let summaryScale: ScaleMode = "log";

export function renderLabSummary(
  target: HTMLElement,
  meta: HTMLElement,
  records: readonly LevelSummaryRecord[],
  metaText: string,
): void {
  meta.textContent = metaText;
  target.replaceChildren();

  if (!records.length) {
    target.append(make("p", "暂无已通关或基准数据，请先在「游戏与教学」中通过任意关卡。", "comparison-footnote"));
    return;
  }

  // Top compact bar: 3-item legend + log/linear toggle
  const topBar = make("div", undefined, "algo-legend");
  const legendLeft = make("div", undefined, "algo-legend-group");
  for (const key of SERIES_ORDER) {
    const chip = make("span", undefined, "legend-chip");
    const dot = make("span", undefined, "legend-dot");
    dot.style.background = SERIES_META[key].color;
    chip.append(dot, document.createTextNode(SERIES_META[key].label));
    legendLeft.append(chip);
  }

  const scaleSwitch = make("div", undefined, "segmented-control");
  scaleSwitch.setAttribute("role", "group");
  scaleSwitch.setAttribute("aria-label", "选择坐标刻度");
  const rerender = () => renderLabSummary(target, meta, records, metaText);
  for (const [mode, label] of [["log", "对数刻度"], ["linear", "线性刻度"]] as const) {
    const btn = make("button", label);
    btn.type = "button";
    btn.setAttribute("aria-pressed", String(summaryScale === mode));
    btn.addEventListener("click", () => {
      if (summaryScale === mode) return;
      summaryScale = mode;
      rerender();
    });
    scaleSwitch.append(btn);
  }
  topBar.append(legendLeft, scaleSwitch);

  // Two clean side-by-side statistical charts: 计算量 & 步长
  const chartsGrid = make("div", undefined, "two-chart-grid");
  chartsGrid.append(
    createGroupedMetricChart(
      "各关计算量对比",
      "BFS / DFS：扩展局面数 · 用户：人工尝试步数",
      "compute",
      records,
      summaryScale,
    ),
    createGroupedMetricChart(
      "各关步长对比",
      "从起点到通关的总移动步数（BFS 保证最短）",
      "steps",
      records,
      summaryScale,
    ),
  );

  // Concise 1-row-per-level summary table
  const table = make("table", undefined, "experiment-table");
  const thead = table.createTHead().insertRow();
  for (const col of ["关卡", "来源状态", "BFS（计算量 / 步长）", "DFS（计算量 / 步长）", "用户自己（尝试 / 步长）"]) {
    const th = make("th", col);
    th.scope = "col";
    thead.append(th);
  }
  const tbody = table.createTBody();
  for (const rec of records) {
    const tr = tbody.insertRow();
    const levelTh = make("th", rec.levelName);
    levelTh.scope = "row";
    tr.append(levelTh);

    const statusCell = tr.insertCell();
    const statusBadge = make(
      "span",
      rec.user ? "已手动通关" : rec.cleared ? "已自动通关" : "基准参考",
      rec.user ? "status-pill status-pill--manual" : rec.cleared ? "status-pill status-pill--auto" : "status-pill",
    );
    statusCell.append(statusBadge);

    tr.insertCell().textContent = rec.bfs
      ? `${number(rec.bfs.expanded)} 局面 / ${rec.bfs.steps !== null ? `${number(rec.bfs.steps)} 步` : "—"}`
      : "—";

    tr.insertCell().textContent = rec.dfs
      ? `${number(rec.dfs.expanded)} 局面 / ${rec.dfs.steps !== null ? `${number(rec.dfs.steps)} 步` : "—"}`
      : "—";

    const userCell = tr.insertCell();
    if (rec.user) {
      userCell.textContent = `${number(rec.user.attempts)} 次尝试 / ${number(rec.user.steps)} 步`;
      userCell.className = "user-metric-cell";
    } else {
      userCell.textContent = "未手动通关";
      userCell.className = "muted-cell";
    }
  }

  const wrap = make("div", undefined, "table-wrap");
  wrap.append(table);

  const foot = make(
    "p",
    "在「游戏与教学」手动或自动通过关卡后，对应关卡会实时同步到此汇总；未通关预置关卡默认展示基准中位数以供参考。",
    "comparison-footnote",
  );

  target.append(topBar, chartsGrid, wrap, foot);
}

export async function loadBenchmarkData(): Promise<BenchmarkData> {
  const inline = (globalThis as { __SOKOBAN_BENCHMARK__?: BenchmarkData }).__SOKOBAN_BENCHMARK__;
  if (inline) return inline;
  const response = await fetch(new URL("./experiment/summary.json", document.baseURI));
  if (!response.ok) throw new Error(String(response.status));
  return response.json() as Promise<BenchmarkData>;
}

/* ============================================================================
   3. COMPACT LIVE CURRENT-STATE COMPARISON (Kept clean & minimal)
   ============================================================================ */

export function showComparison(target: HTMLElement, results: readonly SearchResult[]): void {
  target.replaceChildren();
  if (!results.length) return;

  const grid = make("div", undefined, "two-chart-grid");

  grid.append(createHorizontalBarCard(
    "计算量（扩展局面数）",
    "当前局面即时测算",
    results.map((r) => ({
      label: algorithmName[r.algorithm],
      color: ALGO_COLORS[r.algorithm].color,
      value: r.expanded,
      valueText: `${number(r.expanded)} 局面`,
      note: ms(r.elapsedMs),
    })),
  ));

  grid.append(createHorizontalBarCard(
    "步长（解步数）",
    "从当前局面出发",
    results.map((r) => ({
      label: algorithmName[r.algorithm],
      color: ALGO_COLORS[r.algorithm].color,
      value: r.status === "solved" ? r.path.length : null,
      valueText: r.status === "solved" ? `${number(r.path.length)} 步` : statusName(r),
      note: r.status === "solved" ? statusName(r) : undefined,
      emptyText: statusName(r),
    })),
  ));

  const table = make("table", undefined, "experiment-table");
  const thead = table.createTHead().insertRow();
  for (const col of ["算法", "状态", "计算量（扩展局面）", "步长", "耗时"]) {
    const th = make("th", col);
    th.scope = "col";
    thead.append(th);
  }
  const tbody = table.createTBody();
  for (const r of results) {
    const tr = tbody.insertRow();
    const algoCell = tr.insertCell();
    algoCell.append(make("span", algorithmName[r.algorithm], `algo-badge algo-badge--${r.algorithm}`));
    const st = tr.insertCell();
    st.textContent = statusName(r);
    st.className = r.status === "solved" ? "status-cell--ok" : "status-cell--warn";
    tr.insertCell().textContent = number(r.expanded);
    tr.insertCell().textContent = r.status === "solved" ? `${number(r.path.length)} 步` : "—";
    tr.insertCell().textContent = ms(r.elapsedMs);
  }
  const wrap = make("div", undefined, "table-wrap");
  wrap.append(table);

  target.append(grid, wrap);
}
