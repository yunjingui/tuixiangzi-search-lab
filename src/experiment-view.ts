import type { Algorithm, SearchResult } from "./core/search.ts";

export const algorithmName: Record<Algorithm, string> = {
  bfs: "BFS", dfs: "随机回溯", iddfs: "最短解回溯",
};
const statusLabels: Record<Exclude<SearchResult["status"], "solved">, string> = {
  unsolvable: "已证明无解",
  "expansion-limit": "达到扩展上限",
  timeout: "达到时间上限",
  "depth-limit": "达到深度上限",
  cancelled: "已取消",
};
export function statusName({ status, algorithm }: SearchResult): string {
  if (status === "solved") return algorithm === "dfs" ? "找到首条可行解" : "找到最短解";
  return statusLabels[status];
}

type BenchmarkRow = {
  levelName: string;
  algorithm: Algorithm;
  runs: number;
  solved: number;
  unsolvable: number;
  statusCounts: Partial<Record<SearchResult["status"], number>>;
  pathLength: number | null;
  pathLengthMin: number | null;
  pathLengthMax: number | null;
  elapsedMsMedian: number;
  expandedMedian: number;
  frontierPeakMedian: number;
  retainedPeakMedian: number;
};
type Benchmark = {
  environment: { runtime: string; platform: string; cpu: string };
  configuration: { repeats: number; limits: { maxExpanded: number; maxTimeMs: number; maxDepth: number } };
  rows: BenchmarkRow[];
};

const integer = new Intl.NumberFormat("zh-CN");
export const number = (n: number) => integer.format(n);
export const ms = (n: number) => `${n.toFixed(n < 10 ? 2 : 1)} ms`;

function make<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, name?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (name) element.className = name;
  return element;
}

function bars(rows: readonly SearchResult[]): HTMLElement {
  const chart = make("div", undefined, "comparison-bars");
  chart.append(make("h3", "扩展局面数"));
  const highest = Math.max(1, ...rows.map(({ expanded }) => expanded));
  for (const result of rows) {
    const row = make("div", undefined, "bar-row");
    const track = make("div", undefined, "bar-track");
    track.setAttribute("aria-hidden", "true");
    const fill = make("div", undefined, `bar-fill bar-fill--${result.algorithm}`);
    fill.style.width = `${100 * result.expanded / highest}%`;
    track.append(fill);
    row.append(make("span", algorithmName[result.algorithm]), track, make("strong", number(result.expanded)));
    chart.append(row);
  }
  return chart;
}

export function showComparison(target: HTMLElement, results: readonly SearchResult[]): void {
  target.replaceChildren();
  if (!results.length) return;
  target.append(bars(results));
  const grid = make("div", undefined, "comparison-grid");
  for (const result of results) {
    const card = make("article", undefined, "comparison-card");
    const outcome = make("p", statusName(result), "comparison-outcome");
    outcome.dataset.status = result.status;
    card.append(make("h3", algorithmName[result.algorithm]), outcome);
    const items = [
      [result.algorithm === "dfs" ? "首解步数" : "最短解", result.status === "solved" ? `${result.path.length} 步` : "—"],
      ["扩展局面", number(result.expanded)],
      ["有效后继", number(result.generated)],
      ["计算耗时", ms(result.elapsedMs)],
      [result.algorithm === "bfs" ? "队列峰值" : "栈峰值", number(result.peakFrontier)],
      ["查重记录峰值", number(result.peakRetained)],
    ];
    const dl = make("dl");
    for (const [label, value] of items) {
      const item = make("div");
      item.append(make("dt", label), make("dd", value));
      dl.append(item);
    }
    card.append(dl);
    grid.append(card);
  }
  target.append(grid);
}

export async function showBenchmark(target: HTMLElement, meta: HTMLElement): Promise<void> {
  meta.textContent = "正在读取实验记录…";
  try {
    const response = await fetch(new URL("./experiment/summary.json", document.baseURI));
    if (!response.ok) throw new Error(String(response.status));
    const data: Benchmark = await response.json();
    const { environment, configuration, rows } = data;
    const { repeats } = configuration;
    const { maxExpanded, maxTimeMs } = configuration.limits;
    meta.textContent = `预置关卡在 ${environment.runtime} 中各重复 ${repeats} 次，取中位数。单次预算 ${number(maxExpanded)} 次扩展 / ${maxTimeMs / 1000} 秒。`;
    const table = make("table", undefined, "experiment-table");
    const head = table.createTHead().insertRow();
    for (const label of ["关卡", "算法", "求解成功", "解步数（中位）", "扩展局面", "计算耗时"]) {
      const column = make("th", label);
      column.scope = "col";
      head.append(column);
    }
    const body = table.createTBody();
    for (const row of rows) {
      const line = body.insertRow();
      const level = make("th", row.levelName);
      level.scope = "row";
      line.append(level);
      const held = row.statusCounts["expansion-limit"] ?? 0;
      const deadline = row.statusCounts.timeout ?? 0;
      const depth = row.statusCounts["depth-limit"] ?? 0;
      const statusText = [
        `${row.solved}/${row.runs}`,
        held ? `扩展达限 ${held} 次` : "",
        deadline ? `超时 ${deadline} 次` : "",
        depth ? `深度达限 ${depth} 次` : "",
        row.unsolvable ? `无解 ${row.unsolvable} 次` : "",
      ].filter(Boolean).join(" · ");
      const lengths = row.pathLength === null ? "—" :
        row.algorithm === "dfs" && row.pathLengthMin !== null && row.pathLengthMax !== null
          ? `${number(row.pathLength)} 步（${number(row.pathLengthMin)}–${number(row.pathLengthMax)}）`
          : `${number(row.pathLength)} 步`;
      for (const value of [algorithmName[row.algorithm], statusText, lengths,
        number(row.expandedMedian), ms(row.elapsedMsMedian)]) {
        line.insertCell().textContent = value;
      }
    }
    const wrap = make("div", undefined, "table-wrap");
    wrap.append(table);
    const foot = make("p", "随机回溯记录首解，括号为实测步数范围。达到搜索预算表示求解尚未完成。", "comparison-footnote");
    target.replaceChildren(wrap, foot);
  } catch {
    meta.textContent = "实验文件未能加载，可以返回运行当前局面的实测对比。";
    throw new Error("Benchmark data unavailable");
  }
}
