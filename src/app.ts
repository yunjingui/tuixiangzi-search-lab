import "./style.css";
import { isWon, move, replay } from "./core/model.ts";
import type { Direction, ReplayFrame, State } from "./core/model.ts";
import { LEVELS } from "./core/levels.ts";
import type { Level } from "./core/levels.ts";
import { generateRandomLevel } from "./core/random-level.ts";
import { DEFAULT_SEARCH_OPTIONS } from "./core/search.ts";
import type { Algorithm, SearchProgress, SearchResult, TraceEvent } from "./core/search.ts";
import { BoardView } from "./board-view.ts";
import {
  algorithmName, loadBenchmarkData, ms, number, renderLabSummary, showClearSummary, showComparison, statusName,
} from "./experiment-view.ts";
import type { BenchmarkData, LevelSummaryRecord } from "./experiment-view.ts";
import type { SearchMessage, SearchRequest } from "./worker.ts";

type Intent = "hint" | "solve" | "trace" | "compare";
type Motion =
  | { kind: "solution"; algorithm: Algorithm; frames: ReplayFrame[]; previous: ReplayFrame[]; index: number; playing: boolean }
  | { kind: "trace"; events: TraceEvent[]; total: number; index: number; playing: boolean };
type Budget = { maxExpanded: number; maxTimeMs: number };
type Pending = { worker: Worker; intent: Intent; algorithm: Algorithm; result: SearchResult | null };
type Notice = { message: string; tone: "neutral" | "info" | "warning" | "success" };
const STANDARD: Budget = DEFAULT_SEARCH_OPTIONS;
const EXTENDED: Budget = { maxExpanded: 500_000, maxTimeMs: 12_000 };

function byId<E extends HTMLElement = HTMLElement>(id: string): E {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as E;
}

const ui = {
  boardTitle: byId("board-title"), boardLabel: byId("board-label"), boardMode: byId("board-mode"),
  random: byId<HTMLButtonElement>("new-random"),
  levelNav: byId("level-nav"), moved: byId("game-moves"), pushed: byId("game-pushes"),
  goals: byId("game-goals"), notice: byId("notice"), undo: byId<HTMLButtonElement>("undo"),
  restart: byId<HTMLButtonElement>("restart"), cancel: byId<HTMLButtonElement>("cancel"),
  cancelLabel: byId("cancel-label"),
  solve: byId<HTMLButtonElement>("solve"), hint: byId<HTMLButtonElement>("hint"),
  optimal: byId<HTMLButtonElement>("optimal"), retry: byId<HTMLButtonElement>("retry-optimal"),
  trace: byId<HTMLButtonElement>("search-trace"), compare: byId<HTMLButtonElement>("compare"),
  method: byId("method-summary"), searchState: byId("search-state"),
  expanded: byId("stat-expanded"), depth: byId("stat-depth"), depthLabel: byId("stat-depth-label"),
  path: byId("stat-path"), time: byId("stat-time"), motion: byId("motion-controls"),
  pathLabel: byId("stat-path-label"), detail: byId("search-detail"), feedback: byId("search-feedback"),
  budget: byId<HTMLProgressElement>("search-budget"), motionPosition: byId<HTMLInputElement>("motion-position"),
  motionTitle: byId("motion-title"), motionNumber: byId("motion-number"),
  motionPrev: byId<HTMLButtonElement>("motion-prev"), motionNext: byId<HTMLButtonElement>("motion-next"),
  motionEnd: byId<HTMLButtonElement>("motion-end"),
  motionToggle: byId<HTMLButtonElement>("motion-toggle"), motionSpeed: byId<HTMLSelectElement>("motion-speed"),
  motionDescription: byId("motion-description"), main: byId("game-page"), experiment: byId("experiment-page"),
  navGame: byId("nav-game"), navLab: byId("nav-lab"), compareLab: byId<HTMLButtonElement>("compare-in-lab"),
  cancelLab: byId<HTMLButtonElement>("cancel-comparison"), comparisonStatus: byId("comparison-status"),
  comparisonResults: byId("comparison-results"), benchmarkMeta: byId("benchmark-meta"),
  benchmarkResults: byId("benchmark-results"), clearSummary: byId("clear-summary"),
};
const algorithmButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-algorithm]")];
const directionalButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-move]")];
const boardView = new BoardView(byId("board"), byId("board-shell"));
const directionLabel: Record<Direction, string> = { up: "向上", down: "向下", left: "向左", right: "向右" };
const traceLabel: Record<TraceEvent["kind"], string> = {
  expand: "扩展局面", enter: "进入局面", retreat: "撤回分支", round: "新一轮", solved: "找到通关局面",
};
const moveKeys: Record<string, Direction> = {
  arrowup: "up", arrowdown: "down", arrowleft: "left", arrowright: "right",
  w: "up", s: "down", a: "left", d: "right",
};

let levelIndex = 0;
let randomLevel: Level | null = null;
const randomIndex = LEVELS.length;
let algorithm: Algorithm = "dfs";
let selectedBudget = STANDARD;
let history: ReplayFrame[] = [firstFrame()];
let progress: SearchProgress | null = null;
let result: SearchResult | null = null;
let motion: Motion | null = null;
let pending: Pending | null = null;
let comparison: SearchResult[] = [];
let comparedLevel = "";
let benchmarkRequested = false;
let benchmarkData: BenchmarkData | null = null;
let randomSeq = 0;
let manualAttempts = 0;
let usedAutoPlay = false;
const levelRecords = new Map<string, LevelSummaryRecord>();
let timer = 0;
let searchStatus = "待命";
let notice: Notice = { message: level().description, tone: "neutral" };

function level() { return levelIndex === randomIndex ? randomLevel! : LEVELS[levelIndex]; }
function board() { return level().board; }
function frame() { return history[history.length - 1]; }
function firstFrame(): ReplayFrame {
  return { state: board().initial, moves: 0, pushes: 0, direction: null };
}
function currentLevelKey(): string {
  return levelIndex === randomIndex ? `random-${randomSeq}` : LEVELS[levelIndex].id;
}
function currentLevelTitle(): string {
  return levelIndex === randomIndex ? `随机关卡 #${randomSeq}` : LEVELS[levelIndex].name;
}

function buildLabRecords(): LevelSummaryRecord[] {
  const items: LevelSummaryRecord[] = [];
  LEVELS.forEach((lvl, idx) => {
    const live = levelRecords.get(lvl.id);
    if (live?.cleared) {
      items.push(live);
      return;
    }
    const baseBfs = benchmarkData?.rows.find((r) => r.levelName === lvl.name && r.algorithm === "bfs");
    const baseDfs = benchmarkData?.rows.find((r) => r.levelName === lvl.name && r.algorithm === "dfs");
    if (baseBfs || baseDfs) {
      items.push({
        id: lvl.id,
        levelName: lvl.name,
        order: idx,
        isRandom: false,
        cleared: false,
        bfs: baseBfs ? { expanded: baseBfs.expandedMedian, steps: baseBfs.pathLength, elapsedMs: baseBfs.elapsedMsMedian } : null,
        dfs: baseDfs ? { expanded: baseDfs.expandedMedian, steps: baseDfs.pathLength, elapsedMs: baseDfs.elapsedMsMedian } : null,
        user: null,
      });
    }
  });
  for (const rec of levelRecords.values()) {
    if (rec.isRandom && rec.cleared) items.push(rec);
  }
  return items;
}

function refreshLabSummary(): void {
  const records = buildLabRecords();
  const clearedCount = records.filter((r) => r.cleared).length;
  const manualCount = records.filter((r) => r.user !== null).length;
  const metaText = clearedCount > 0
    ? `已通关 ${clearedCount} 关（其中手动通关 ${manualCount} 关）；已通关关卡显示本次实测数据，其余预置关卡显示基准中位数。`
    : benchmarkData
      ? `尚未在本次会话中通关，当前展示预置关卡的基准中位数（各重复 ${benchmarkData.configuration.repeats} 次）；手动或自动通关后将自动更新对比。`
      : "正在读取预置基准数据…";
  renderLabSummary(ui.benchmarkResults, ui.benchmarkMeta, records, metaText);
}

function recordLevelClear(manual: boolean): void {
  const key = currentLevelKey();
  const existing = levelRecords.get(key);
  const record: LevelSummaryRecord = existing ?? {
    id: key,
    levelName: currentLevelTitle(),
    order: levelIndex === randomIndex ? LEVELS.length + randomSeq : levelIndex,
    isRandom: levelIndex === randomIndex,
    cleared: true,
    computing: false,
    bfs: null,
    dfs: null,
    user: null,
  };
  record.cleared = true;
  if (manual) {
    record.user = {
      attempts: Math.max(manualAttempts, frame().moves),
      steps: frame().moves,
      pushes: frame().pushes,
    };
  }
  levelRecords.set(key, record);

  if ((!record.bfs || !record.dfs) && !record.computing) {
    record.computing = true;
    const targetBoard = board();
    let worker: Worker;
    try {
      worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    } catch {
      record.computing = false;
      return;
    }
    const finish = () => {
      record.computing = false;
      worker.terminate();
      if (currentLevelKey() === key && isWon(board(), frame().state) && motion?.kind !== "trace") {
        showClearSummary(ui.clearSummary, record);
      }
      if (!ui.experiment.hidden) refreshLabSummary();
    };
    worker.onmessage = ({ data }: MessageEvent<SearchMessage>) => {
      if (data.type === "result") {
        const metrics = {
          expanded: data.result.expanded,
          steps: data.result.status === "solved" ? data.result.path.length : null,
          elapsedMs: data.result.elapsedMs,
        };
        if (data.result.algorithm === "bfs") record.bfs = metrics;
        else if (data.result.algorithm === "dfs") record.dfs = metrics;
        if (currentLevelKey() === key && isWon(board(), frame().state) && motion?.kind !== "trace") {
          showClearSummary(ui.clearSummary, record);
        }
      } else if (data.type === "done" || data.type === "error") {
        finish();
      }
    };
    worker.onerror = finish;
    worker.onmessageerror = finish;
    const req: SearchRequest = {
      board: targetBoard,
      start: targetBoard.initial,
      algorithms: ["bfs", "dfs"],
      traceLimit: 0,
      ...STANDARD,
    };
    worker.postMessage(req);
  }

  if (!ui.experiment.hidden) refreshLabSummary();
}

function say(message: string, tone: Notice["tone"] = "neutral"): void {
  notice = { message, tone };
}

function setText(element: HTMLElement, value: string): void {
  if (element.textContent !== value) element.textContent = value;
}

function createLevelButtons(): HTMLButtonElement[] {
  const cards = [...LEVELS.map((item) => ({
    title: item.name, description: `${item.difficulty} · ${item.board.initial.boxes.length} 个箱子`,
  })), { title: "随机关卡", description: "生成 · 1 个箱子" }];
  return cards.map((item, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = index === randomIndex ? "level-tab level-tab--random" : "level-tab";
    button.setAttribute("aria-pressed", String(index === 0));
    const label = document.createElement("span");
    label.className = "level-num";
    label.textContent = index === randomIndex ? "↻" : String(index + 1).padStart(2, "0");
    const copy = document.createElement("span");
    copy.className = "level-copy";
    const title = document.createElement("strong");
    title.textContent = item.title;
    const description = document.createElement("small");
    description.textContent = item.description;
    copy.append(title, description);
    button.append(label, copy);
    button.addEventListener("click", () => {
      if (index === randomIndex && !randomLevel) renewRandom();
      else reset(index);
    });
    ui.levelNav.append(button);
    return button;
  });
}

const levelButtons = createLevelButtons();

function updateGame(from: State | null = null): void {
  const shown = motion?.kind === "trace" ? motion.events[motion.index].state : frame().state;
  const playing = pending !== null || motion !== null;
  const won = isWon(board(), frame().state);
  boardView.render(board(), shown, from);
  setText(ui.boardTitle, level().name);
  setText(ui.boardLabel, levelIndex === randomIndex ? "随机 · 单箱" : `关卡 ${String(levelIndex + 1).padStart(2, "0")}`);
  ui.random.hidden = levelIndex !== randomIndex;
  setText(ui.boardMode, motion?.kind === "trace" ? "搜索回放" : won ? "全部就位" :
    motion?.kind === "solution" ? "解法回放" : "手动模式");
  setText(ui.moved, String(frame().moves));
  setText(ui.pushed, String(frame().pushes));
  setText(ui.goals, `${frame().state.boxes.filter((square) => board().goals.includes(square)).length} / ${board().goals.length}`);
  setText(ui.notice, notice.message);
  ui.notice.dataset.tone = notice.tone;
  ui.undo.disabled = history.length === 1 || pending !== null;
  for (const button of directionalButtons) button.disabled = playing || won;
  for (let i = 0; i < levelButtons.length; i++) levelButtons[i].setAttribute("aria-pressed", String(i === levelIndex));
  updateSearch();
  const showClear = won && motion?.kind !== "trace";
  ui.clearSummary.hidden = !showClear;
  if (showClear) {
    const record = levelRecords.get(currentLevelKey());
    if (record) showClearSummary(ui.clearSummary, record);
  }
}

function updateSearch(): void {
  const values = result ?? progress;
  const active = result?.algorithm ?? pending?.algorithm ?? algorithm;
  for (const button of algorithmButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.algorithm === algorithm));
    button.disabled = pending !== null;
  }
  ui.solve.disabled = pending !== null;
  ui.optimal.disabled = pending !== null;
  ui.optimal.classList.toggle("is-selected", algorithm === "iddfs");
  ui.hint.disabled = pending !== null;
  ui.trace.disabled = pending !== null;
  ui.compare.disabled = pending !== null;
  ui.compareLab.disabled = pending !== null;
  ui.cancel.hidden = !pending && !motion;
  setText(ui.cancelLabel, pending ? "取消搜索" : motion?.kind === "trace" ? "退出回放" : "结束播放");
  ui.cancelLab.hidden = pending?.intent !== "compare";
  setText(ui.searchState, searchStatus);
  ui.searchState.dataset.state = pending ? "busy" : result?.status ?? "idle";
  setText(ui.method, active === "bfs"
    ? "按移动步数逐层扩展，首次取出的通关局面就是最短解。"
    : active === "dfs" ? "每到一个局面就随机排列方向，向下尝试，走不通便撤回。"
      : "逐轮增加深度上限，找到的第一个通关方案保证步数最少。");
  setText(ui.depthLabel, active === "bfs" ? "搜索层级" : active === "dfs" ? "最深搜索层" : "本轮深度上限");
  setText(ui.pathLabel, active === "dfs" ? "首解步数" : "最短解");
  setText(ui.expanded, values ? number(values.expanded) : "—");
  setText(ui.depth, values ? String(values.depth) : "—");
  setText(ui.path, result?.status === "solved" ? `${result.path.length} 步` : "—");
  setText(ui.time, values ? ms(values.elapsedMs) : "—");
  updateSearchFeedback();
  updateMotionControls();
}

function canRetryOptimal(): boolean {
  return result?.algorithm === "iddfs" && selectedBudget === STANDARD
    && (result.status === "expansion-limit" || result.status === "timeout");
}

function updateSearchFeedback(): void {
  const searching = pending !== null && pending.intent !== "compare";
  const limited = result && ["expansion-limit", "timeout", "depth-limit"].includes(result.status);
  ui.feedback.hidden = !searching && !limited;
  ui.budget.hidden = !searching && !limited;
  ui.retry.hidden = !canRetryOptimal();
  if (!searching && !limited) return;
  const expanded = (result ?? progress)?.expanded ?? 0;
  ui.budget.max = selectedBudget.maxExpanded;
  ui.budget.value = expanded;
  const budget = `已扩展 ${number(expanded)} / ${number(selectedBudget.maxExpanded)}，时限 ${selectedBudget.maxTimeMs / 1000} 秒`;
  setText(ui.detail, limited ? `${searchStatus}，尚未完成。 ${budget}。` : `${algorithmName[pending!.algorithm]} · ${budget}`);
}

function motionCount(current: Motion): number {
  return current.kind === "trace" ? current.events.length : current.frames.length;
}

function updateMotionControls(): void {
  ui.motion.hidden = motion === null;
  if (!motion) return;
  const count = motionCount(motion);
  const atEnd = motion.index >= count - 1;
  ui.motionPosition.max = String(count - 1);
  ui.motionPosition.value = String(motion.index);
  ui.motionPosition.disabled = count < 2;
  ui.motionPosition.setAttribute("aria-valuetext", `第 ${motion.index + 1} 帧，共 ${count} 帧`);
  ui.motionPrev.disabled = motion.index === 0;
  ui.motionNext.disabled = atEnd;
  ui.motionEnd.disabled = atEnd;
  setText(ui.motionToggle, motion.playing ? "暂停" : atEnd ? "重播" : "播放");
  setText(ui.motionNumber, `${motion.index + 1} / ${count}`);
  if (motion.kind === "trace") {
    const event = motion.events[motion.index];
    const bound = event.limit === null ? "" : ` / 上限 ${event.limit}`;
    const sampled = motion.total > count ? " · 已抽样" : "";
    setText(ui.motionTitle, "搜索过程");
    setText(ui.motionDescription, `${traceLabel[event.kind]} · 深度 ${event.depth}${bound} · 原始事件 ${number(event.sequence)}${sampled}`);
  } else {
    const action = motion.frames[motion.index].direction;
    setText(ui.motionTitle, motion.algorithm === "dfs" ? "首条可行解播放" : "最短解播放");
    setText(ui.motionDescription, action ? `第 ${motion.index} 步 · ${directionLabel[action]}` : "起始局面");
  }
}

function clearSearch(): void {
  progress = null;
  result = null;
  searchStatus = "待命";
  selectedBudget = STANDARD;
  boardView.showHint();
}

function reset(index = levelIndex): void {
  stopSearch();
  stopMotion();
  levelIndex = index;
  history = [firstFrame()];
  manualAttempts = 0;
  usedAutoPlay = false;
  clearSearch();
  say(level().description);
  updateGame();
}

function renewRandom(): void {
  const previous = randomLevel;
  for (let attempt = 0; attempt < 5; attempt++) {
    randomLevel = generateRandomLevel();
    if (!previous || JSON.stringify(randomLevel.board) !== JSON.stringify(previous.board)) break;
  }
  randomSeq += 1;
  reset(randomIndex);
}

function stopSearch(): void {
  if (!pending) return;
  if (pending.intent === "compare") setText(ui.comparisonStatus, "对比已取消。");
  pending.worker.terminate();
  pending = null;
}

function stopMotion(): void {
  if (!motion) return;
  motion = null;
  window.clearTimeout(timer);
}

function cancel(): void {
  if (!(pending || motion)) return;
  const interrupted = pending !== null;
  stopSearch();
  stopMotion();
  if (interrupted) {
    clearSearch();
    searchStatus = "已取消";
  }
  if (isWon(board(), frame().state)) say(`通关 · ${frame().moves} 步，推箱 ${frame().pushes} 次。`, "success");
  else say("已返回当前游戏局面。", "info");
  updateGame();
}

function handleMove(direction: Direction): void {
  if (pending || motion || isWon(board(), frame().state)) return;
  const before = frame();
  const step = move(board(), before.state, direction);
  if (!step) {
    say("这个方向走不通。", "warning");
    setText(ui.notice, notice.message);
    ui.notice.dataset.tone = notice.tone;
    return;
  }
  clearSearch();
  manualAttempts += 1;
  history.push({ state: step.state, moves: before.moves + 1, pushes: before.pushes + Number(step.pushed), direction });
  if (isWon(board(), step.state)) {
    say(`通关 · ${frame().moves} 步，推箱 ${frame().pushes} 次。`, "success");
    recordLevelClear(!usedAutoPlay);
  } else say(level().description);
  updateGame(before.state);
}

function undo(): void {
  if (pending || history.length === 1) return;
  const before = frame().state;
  stopMotion();
  history.pop();
  clearSearch();
  say("已撤销上一步。");
  updateGame(before);
}

function chooseAlgorithm(next: Algorithm): void {
  if (pending || algorithm === next) return;
  stopMotion();
  clearSearch();
  algorithm = next;
  say(`已切换至 ${algorithmName[next]}。`, "info");
  updateGame();
}

function setMotionIndex(target: number): void {
  if (!motion) return;
  const before = frame().state;
  const adjacent = Math.abs(motion.index - target) === 1;
  motion.index = Math.max(0, Math.min(target, motionCount(motion) - 1));
  if (motion.kind === "solution") {
    if (motion.index > 0) usedAutoPlay = true;
    const frameCount = motion.previous.length + motion.index + 1;
    if (frameCount < history.length) history.length = frameCount;
    else if (frameCount === history.length + 1) history.push(motion.frames[motion.index]);
    else if (frameCount > history.length) history = [...motion.previous, ...motion.frames.slice(0, motion.index + 1)];
    if (isWon(board(), frame().state)) {
      say(`通关 · ${frame().moves} 步，推箱 ${frame().pushes} 次。`, "success");
      recordLevelClear(false);
    } else say(motion.algorithm === "dfs" ? "正在播放随机回溯找到的首条可行解。" : "正在播放从求解起点出发的最短解。", "info");
  }
  if (motion.index >= motionCount(motion) - 1) motion.playing = false;
  updateGame(adjacent && motion.kind === "solution" ? before : null);
}

function scheduleMotion(): void {
  window.clearTimeout(timer);
  if (!motion?.playing) return;
  const interval = (motion.kind === "trace" ? 380 : 300) / Number(ui.motionSpeed.value);
  timer = window.setTimeout(() => {
    if (!motion?.playing) return;
    setMotionIndex(motion.index + 1);
    scheduleMotion();
  }, interval);
}

function toggleMotion(): void {
  if (!motion) return;
  if (motion.playing) motion.playing = false;
  else {
    if (motion.index === motionCount(motion) - 1 && motion.index !== 0) setMotionIndex(0);
    motion.playing = motionCount(motion) > 1;
  }
  updateMotionControls();
  scheduleMotion();
}

function stepMotion(step: number): void {
  if (motion) seekMotion(motion.index + step);
}

function seekMotion(index: number): void {
  if (!motion) return;
  motion.playing = false;
  window.clearTimeout(timer);
  setMotionIndex(index);
}

function finishGameSearch(intent: Intent, latest: SearchResult): void {
  result = latest;
  searchStatus = statusName(latest);
  const solved = latest.status === "solved";
  const first = latest.algorithm === "dfs";
  if (solved) say(first ? "已找到首条可行路线。" : "已找到最短路线。", "info");
  else if (latest.status === "unsolvable") say("这个局面无解。可以撤销或重新开始。", "warning");
  else say(`${searchStatus}，求解尚未完成。可改用 BFS${canRetryOptimal() ? "，或提高回溯预算重试" : ""}。`, "warning");
  if (intent === "trace" && latest.trace.length) {
    motion = { kind: "trace", events: latest.trace, total: latest.traceTotal, index: 0, playing: false };
    if (solved) say("可以逐帧查看搜索顺序，或点击播放。", "info");
  } else if (solved && latest.path.length && intent === "hint") {
    const direction = latest.path[0];
    boardView.showHint(direction, move(board(), frame().state, direction));
    say(`建议第一步：${directionLabel[direction]}。`, "info");
  } else if (solved && latest.path.length && intent === "solve") {
    const before = frame();
    const frames = replay(board(), before.state, latest.path).map((item) => ({
      ...item, moves: item.moves + before.moves, pushes: item.pushes + before.pushes,
    }));
    const longFirst = first && latest.path.length > 80;
    motion = { kind: "solution", algorithm: latest.algorithm, frames, previous: history.slice(0, -1), index: 0, playing: !longFirst };
    if (longFirst) say(`找到 ${number(latest.path.length)} 步的可行解。可按需播放，或跳到末帧查看结果。`, "info");
    else say(first ? "正在播放随机回溯找到的首条可行解。" : "正在播放从求解起点出发的最短解。", "info");
    scheduleMotion();
  } else if (solved) {
    say("所有箱子已经就位。", "success");
  }
  updateGame();
}

function startSearch(intent: Intent, requested = algorithm, budget = STANDARD): void {
  if (pending) return;
  stopMotion();
  clearSearch();
  selectedBudget = budget;
  const start = frame().state;
  if (intent !== "compare") algorithm = requested;
  if (intent === "compare") {
    comparison = [];
    comparedLevel = `${level().name} · 当前已移动 ${frame().moves} 步`;
    showComparison(ui.comparisonResults, comparison);
    setText(ui.comparisonStatus, `${comparedLevel} · 正在运行 BFS…`);
    if (location.hash !== "#lab") location.hash = "lab";
  }
  let worker: Worker;
  try {
    worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  } catch {
    handleSearchError(intent);
    return;
  }
  const job: Pending = { worker, intent, algorithm: requested, result: null };
  pending = job;
  searchStatus = "搜索中";
  say("正在计算当前局面，可以随时取消。", "info");
  worker.onmessage = ({ data }: MessageEvent<SearchMessage>) => {
    if (pending !== job) return;
    switch (data.type) {
      case "started":
        job.algorithm = data.algorithm;
        if (intent === "compare") setText(ui.comparisonStatus, `${comparedLevel} · 正在运行 ${algorithmName[data.algorithm]}…`);
        break;
      case "progress":
        if (intent === "compare") {
          setText(ui.comparisonStatus, `${comparedLevel} · 正在运行 ${algorithmName[data.algorithm]}，已扩展 ${number(data.progress.expanded)} 个局面`);
        } else {
          progress = data.progress;
          updateSearch();
        }
        break;
      case "result":
        if (intent === "compare") {
          comparison.push(data.result);
          showComparison(ui.comparisonResults, comparison);
        } else job.result = data.result;
        break;
      case "done":
        worker.terminate();
        pending = null;
        if (intent === "compare") {
          setText(ui.comparisonStatus, `${comparedLevel} · 对比完成。耗时为本次浏览器内计算时间。`);
          searchStatus = "对比完成";
          say("当前局面已完成三种策略对比。", "info");
          updateGame();
        } else if (job.result) finishGameSearch(intent, job.result);
        else handleSearchError(intent);
        break;
      case "error":
        handleSearchError(intent);
    }
  };
  worker.onerror = () => { if (pending === job) handleSearchError(intent); };
  worker.onmessageerror = () => { if (pending === job) handleSearchError(intent); };
  const request: SearchRequest = {
    board: board(), start, algorithms: intent === "compare" ? ["bfs", "dfs", "iddfs"] : [requested],
    traceLimit: intent === "trace" ? 240 : 0, ...budget,
  };
  worker.postMessage(request);
  updateGame();
}

function handleSearchError(intent: Intent): void {
  stopSearch();
  searchStatus = "搜索失败";
  say("求解进程未能完成，请重试。", "warning");
  if (intent === "compare") setText(ui.comparisonStatus, "对比未能完成，请重试。");
  updateGame();
}

function navigate(): void {
  const inLab = location.hash === "#lab";
  if (inLab && motion?.playing) {
    motion.playing = false;
    scheduleMotion();
    updateMotionControls();
  }
  ui.main.hidden = inLab;
  ui.experiment.hidden = !inLab;
  for (const [link, current] of [[ui.navGame, !inLab], [ui.navLab, inLab]] as const) {
    if (current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (inLab) {
    refreshLabSummary();
    if (!benchmarkRequested) {
      benchmarkRequested = true;
      void loadBenchmarkData()
        .then((data) => {
          benchmarkData = data;
          if (!ui.experiment.hidden) refreshLabSummary();
        })
        .catch(() => {
          benchmarkRequested = false;
          if (!buildLabRecords().length) {
            setText(ui.benchmarkMeta, "基准文件未能加载；在「游戏与搜索」通关后仍会在此汇总你的实测对比。");
          }
        });
    }
  }
}

for (const button of directionalButtons) button.addEventListener("click", () => handleMove(button.dataset.move as Direction));
for (const button of algorithmButtons) button.addEventListener("click", () => chooseAlgorithm(button.dataset.algorithm as Algorithm));
ui.undo.addEventListener("click", undo);
ui.restart.addEventListener("click", () => reset());
ui.random.addEventListener("click", renewRandom);
ui.cancel.addEventListener("click", cancel);
ui.cancelLab.addEventListener("click", cancel);
ui.solve.addEventListener("click", () => startSearch("solve"));
ui.optimal.addEventListener("click", () => startSearch("solve", "iddfs"));
ui.retry.addEventListener("click", () => startSearch("solve", "iddfs", EXTENDED));
ui.hint.addEventListener("click", () => startSearch("hint"));
ui.trace.addEventListener("click", () => startSearch("trace"));
ui.compare.addEventListener("click", () => startSearch("compare"));
ui.compareLab.addEventListener("click", () => startSearch("compare"));
ui.motionPrev.addEventListener("click", () => stepMotion(-1));
ui.motionNext.addEventListener("click", () => stepMotion(1));
ui.motionEnd.addEventListener("click", () => { if (motion) seekMotion(motionCount(motion) - 1); });
ui.motionPosition.addEventListener("input", () => seekMotion(Number(ui.motionPosition.value)));
ui.motionToggle.addEventListener("click", toggleMotion);
ui.motionSpeed.addEventListener("change", scheduleMotion);
window.addEventListener("hashchange", navigate);
window.addEventListener("keydown", (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  const key = event.key.toLowerCase();
  const target = event.target;
  if (target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName))) return;
  if (key === "escape") { cancel(); return; }
  if (ui.main.hidden) return;
  if (moveKeys[key]) { event.preventDefault(); handleMove(moveKeys[key]); return; }
  if (event.repeat) return;
  if (key === " " && motion && !(target instanceof HTMLButtonElement)) {
    event.preventDefault();
    toggleMotion();
  }
  if (key === "z") undo();
  if (key === "r") reset();
  if (key === "h") startSearch("hint");
  if (key === "f") startSearch("solve");
});

setText(ui.comparisonStatus, "从当前游戏局面开始运行三种策略。");
updateGame();
navigate();
