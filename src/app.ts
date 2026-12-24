import "./style.css";
import "./quest/quest.css";
import { isWon, move } from "./core/model.ts";
import type { Board, Direction, ReplayFrame, State } from "./core/model.ts";
import { LEVELS } from "./core/levels.ts";
import type { Level } from "./core/levels.ts";
import { generateRandomLevel, type RandomBoxCount } from "./core/random-level.ts";
import { DEFAULT_SEARCH_OPTIONS } from "./core/search.ts";
import { BoardView } from "./board-view.ts";
import { Board3D, getSavedViewMode, onViewModeChange, setSavedViewMode, type ViewMode } from "./board-3d.ts";
import { dirBetween } from "./quest/core/maps.ts";
import { showClearSummary } from "./experiment-view.ts";
import type { ClearSummaryOptions, LevelSummaryRecord } from "./experiment-view.ts";
import { LessonShell } from "./lesson/shell.ts";
import type { EntryLevelInfo } from "./lesson/stage-model.ts";
import { button as qButton, h as qh } from "./quest/ui/dom.ts";
import { modal as qModal, type ModalHandle } from "./quest/ui/overlay.ts";
import { createSearchWorker } from "./create-worker.ts";
import type { SearchMessage, SearchRequest } from "./worker.ts";

type Notice = { message: string; tone: "neutral" | "info" | "warning" | "success" };

const STANDARD = {
  maxExpanded: DEFAULT_SEARCH_OPTIONS.maxExpanded,
  maxTimeMs: DEFAULT_SEARCH_OPTIONS.maxTimeMs,
};

function byId<E extends HTMLElement = HTMLElement>(id: string): E {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as E;
}

const ui = {
  boardTitle: byId("board-title"),
  boardLabel: byId("board-label"),
  boardMode: byId("board-mode"),
  boardShell: byId("board-shell"),
  boardEl: byId("board"),
  toggle3d: byId<HTMLButtonElement>("toggle-3d"),
  random: byId<HTMLButtonElement>("new-random"),
  randomBoxPicker: byId("random-box-picker"),
  levelNav: byId("level-nav"),
  moved: byId("game-moves"),
  pushed: byId("game-pushes"),
  goals: byId("game-goals"),
  notice: byId("notice"),
  undo: byId<HTMLButtonElement>("undo"),
  restart: byId<HTMLButtonElement>("restart"),
  main: byId("game-page"),
  lessonPage: byId("lesson-page"),
  navGame: byId("nav-game"),
  navLesson: byId("nav-lesson"),
  clearSummary: byId("clear-summary"),
};

const directionalButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-move]")];
const randomBoxButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-random-boxes]")];
const boardView = new BoardView(ui.boardEl, ui.boardShell);
const board3d = new Board3D(ui.boardShell, {
  onCellClick: (cell) => {
    const dir = dirBetween(board(), frame().state.player, cell);
    if (dir) handleMove(dir);
  },
});
let use3D = board3d.available && getSavedViewMode() === "3d";
if (!board3d.available) {
  ui.toggle3d.hidden = true;
}

function applyViewMode(mode: ViewMode, rerender = true): void {
  use3D = board3d.available && mode === "3d";
  ui.boardEl.hidden = use3D;
  board3d.el.hidden = !use3D;
  ui.boardShell.classList.toggle("is-3d", use3D);
  ui.toggle3d.textContent = use3D ? "🧊 3D" : "📐 2D";
  ui.toggle3d.setAttribute("aria-pressed", String(use3D));
  if (rerender) {
    if (use3D) {
      board3d.render(board(), frame().state, true);
      board3d.syncSize();
    } else {
      boardView.render(board(), frame().state, null);
    }
  }
}
const moveKeys: Record<string, Direction> = {
  arrowup: "up", arrowdown: "down", arrowleft: "left", arrowright: "right",
  w: "up", s: "down", a: "left", d: "right",
};

let levelIndex = 0;
let randomLevel: Level | null = null;
let randomBoxCount: RandomBoxCount = 1;
const randomIndex = LEVELS.length;
let history: ReplayFrame[] = [firstFrame()];
let randomSeq = 0;
let manualAttempts = 0;
const levelRecords = new Map<string, LevelSummaryRecord>();
const optimalStepsCache = new Map<string, number | null>();
const optimalStepsPending = new Set<string>();
let detourPrompted = false;
let detourToast: HTMLElement | null = null;
let notice: Notice = { message: level().description, tone: "neutral" };
let lessonShell: LessonShell | null = null;
let lastLessonHash = "";
let clearModal: { handle: ModalHandle; content: HTMLElement; levelKey: string } | null = null;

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

const CN_ORDINALS = ["第一关", "第二关"];
function currentEntryLevel(): EntryLevelInfo {
  if (levelIndex === randomIndex && randomLevel) {
    const boxes = randomLevel.board.initial.boxes.length;
    return {
      id: `random-${randomSeq}`,
      name: `随机关卡 #${randomSeq}（${boxes}箱）`,
      shortName: `随机关卡 #${randomSeq}`,
      board: randomLevel.board,
      isFirstLevel: false,
    };
  }
  const lvl = LEVELS[levelIndex] ?? LEVELS[0];
  const ord = CN_ORDINALS[levelIndex] ?? `第${levelIndex + 1}关`;
  return {
    id: lvl.id,
    name: `${ord} · ${lvl.name}`,
    shortName: ord,
    board: lvl.board,
    isFirstLevel: levelIndex === 0,
  };
}

function closeClearModal(): void {
  if (!clearModal) return;
  const active = clearModal;
  clearModal = null;
  active.handle.close();
}

function closeDetourToast(): void {
  if (!detourToast) return;
  detourToast.remove();
  detourToast = null;
}

function ensureOptimalSteps(key: string, targetBoard: Board): void {
  if (optimalStepsCache.has(key) || optimalStepsPending.has(key)) return;
  const existing = levelRecords.get(key)?.bfs?.steps;
  if (existing !== undefined && existing !== null) {
    optimalStepsCache.set(key, existing);
    return;
  }
  optimalStepsPending.add(key);
  let worker: Worker;
  try {
    worker = createSearchWorker();
  } catch {
    optimalStepsPending.delete(key);
    return;
  }
  const finish = () => {
    optimalStepsPending.delete(key);
    worker.terminate();
    if (currentLevelKey() === key) maybeShowDetourPrompt();
  };
  worker.onmessage = ({ data }: MessageEvent<SearchMessage>) => {
    if (data.type === "result" && data.result.algorithm === "bfs") {
      optimalStepsCache.set(key, data.result.status === "solved" ? data.result.path.length : null);
    } else if (data.type === "done" || data.type === "error") {
      finish();
    }
  };
  worker.onerror = finish;
  worker.onmessageerror = finish;
  const req: SearchRequest = {
    board: targetBoard,
    start: targetBoard.initial,
    algorithms: ["bfs"],
    traceLimit: 0,
    ...STANDARD,
  };
  worker.postMessage(req);
}

function maybeShowDetourPrompt(): void {
  if (detourPrompted || ui.main.hidden || detourToast || clearModal) return;
  if (isWon(board(), frame().state)) return;
  const key = currentLevelKey();
  if (!optimalStepsCache.has(key)) {
    ensureOptimalSteps(key, board());
    return;
  }
  const opt = optimalStepsCache.get(key);
  if (!opt || opt <= 0) return;
  if (frame().moves <= opt * 2) return;

  detourPrompted = true;
  const goBtn = qButton(
    [
      qh("span", { class: "detour-toast-dot", "aria-hidden": "true" }),
      qh("span", { class: "detour-toast-muted" }, "没思路？"),
      qh("strong", { class: "detour-toast-cta" }, "进入边玩边学 →"),
    ],
    () => {
      closeDetourToast();
      location.hash = "lesson";
    },
    "detour-toast-action",
  );
  const dismissBtn = qButton("×", () => closeDetourToast(), "detour-toast-close", {
    "aria-label": "关闭提示",
    title: "关闭",
  });
  const toast = qh("div", { class: "detour-toast", role: "status" }, goBtn, dismissBtn);
  toast.addEventListener("pointerdown", (e) => e.stopPropagation());
  ui.boardShell.append(toast);
  detourToast = toast;
}

function clearSummaryOptions(inModal: boolean): ClearSummaryOptions {
  const isRandom = levelIndex === randomIndex;
  const hasNextFixed = !isRandom && levelIndex + 1 < LEVELS.length;
  const nextLabel = isRandom
    ? `↻ 下一随机关（${randomBoxCount} 箱）`
    : hasNextFixed
      ? `➡ 下一关：${LEVELS[levelIndex + 1].name}`
      : "➡ 挑战随机关卡";

  return {
    inModal,
    nextLabel,
    onNextLevel: () => {
      closeClearModal();
      if (isRandom) renewRandom();
      else if (hasNextFixed) reset(levelIndex + 1);
      else if (!randomLevel) renewRandom();
      else reset(randomIndex);
    },
    onEnterLearn: (hash: string) => {
      closeClearModal();
      location.hash = hash.replace(/^#/, "");
    },
    onClose: () => closeClearModal(),
  };
}

function syncClearSummary(record: LevelSummaryRecord, openPopup = false): void {
  showClearSummary(ui.clearSummary, record, clearSummaryOptions(false));
  const key = currentLevelKey();
  if (clearModal && clearModal.levelKey === key) {
    showClearSummary(clearModal.content, record, clearSummaryOptions(true));
    return;
  }
  if (!openPopup || ui.main.hidden) return;
  closeClearModal();
  const content = qh("div", { class: "clear-modal-content" });
  showClearSummary(content, record, clearSummaryOptions(true));
  const handle = qModal(content, {
    className: "q-modal--clear",
    onClose: () => {
      if (clearModal?.handle === handle) clearModal = null;
    },
  });
  clearModal = { handle, content, levelKey: key };
}

function recordLevelClear(): void {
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
  record.user = {
    attempts: Math.max(manualAttempts, frame().moves),
    steps: frame().moves,
    pushes: frame().pushes,
  };
  levelRecords.set(key, record);

  if ((!record.bfs || !record.dfs) && !record.computing) {
    record.computing = true;
    const targetBoard = board();
    let worker: Worker;
    try {
      worker = createSearchWorker();
    } catch {
      record.computing = false;
      return;
    }
    const finish = () => {
      record.computing = false;
      worker.terminate();
      if (currentLevelKey() === key && isWon(board(), frame().state)) {
        syncClearSummary(record, false);
      }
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
        if (currentLevelKey() === key && isWon(board(), frame().state)) {
          syncClearSummary(record, false);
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

  syncClearSummary(record, true);
}

function say(message: string, tone: Notice["tone"] = "neutral"): void {
  notice = { message, tone };
}

function setText(element: HTMLElement, value: string): void {
  if (element.textContent !== value) element.textContent = value;
}

function createLevelButtons(): HTMLButtonElement[] {
  const cards = [...LEVELS.map((item) => ({
    title: item.name, description: `${item.board.initial.boxes.length} 箱`,
  })), { title: "随机关卡", description: "1–3 箱" }];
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
  const activeBoard = board();
  const shown = frame().state;
  const won = isWon(activeBoard, shown);

  if (use3D) {
    board3d.render(activeBoard, shown, from === null);
    ui.boardShell.classList.toggle("is-won", won);
  } else {
    boardView.render(activeBoard, shown, from);
  }

  setText(ui.boardTitle, level().name);
  setText(
    ui.boardLabel,
    levelIndex === randomIndex ? `随机 · ${randomBoxCount} 箱` : `关卡 ${String(levelIndex + 1).padStart(2, "0")}`,
  );
  ui.random.hidden = levelIndex !== randomIndex;
  ui.randomBoxPicker.hidden = levelIndex !== randomIndex;
  for (const btn of randomBoxButtons) {
    btn.setAttribute("aria-pressed", String(Number(btn.dataset.randomBoxes) === randomBoxCount));
  }
  setText(ui.boardMode, won ? "已通关" : "手动");
  ui.boardMode.dataset.mode = won ? "won" : "manual";

  setText(ui.moved, String(frame().moves));
  setText(ui.pushed, String(frame().pushes));
  setText(ui.goals, `${shown.boxes.filter((square) => activeBoard.goals.includes(square)).length} / ${activeBoard.goals.length}`);
  setText(ui.notice, notice.message);
  ui.notice.dataset.tone = notice.tone;
  ui.undo.disabled = history.length === 1;
  for (const button of directionalButtons) button.disabled = won;
  for (let i = 0; i < levelButtons.length; i++) levelButtons[i].setAttribute("aria-pressed", String(i === levelIndex));

  ui.clearSummary.hidden = !won;
  if (won) {
    const record = levelRecords.get(currentLevelKey());
    if (record) syncClearSummary(record, false);
  }
}

function reset(index = levelIndex): void {
  closeClearModal();
  closeDetourToast();
  levelIndex = index;
  history = [firstFrame()];
  manualAttempts = 0;
  detourPrompted = false;
  say(level().description);
  updateGame();
  ensureOptimalSteps(currentLevelKey(), board());
}

function renewRandom(nextBoxes: RandomBoxCount = randomBoxCount): void {
  randomBoxCount = nextBoxes;
  const previous = randomLevel;
  for (let attempt = 0; attempt < 5; attempt++) {
    randomLevel = generateRandomLevel(undefined, randomBoxCount);
    if (!previous || JSON.stringify(randomLevel.board) !== JSON.stringify(previous.board)) break;
  }
  randomSeq += 1;
  const randomDesc = levelButtons[randomIndex]?.querySelector("small");
  if (randomDesc) randomDesc.textContent = `${randomBoxCount} 箱`;
  reset(randomIndex);
}

function handleMove(direction: Direction): void {
  if (isWon(board(), frame().state)) return;
  const before = frame();
  const step = move(board(), before.state, direction);
  if (!step) {
    if (use3D) board3d.bump(direction);
    say("走不通。", "warning");
    setText(ui.notice, notice.message);
    ui.notice.dataset.tone = notice.tone;
    return;
  }
  manualAttempts += 1;
  history.push({ state: step.state, moves: before.moves + 1, pushes: before.pushes + Number(step.pushed), direction });
  if (isWon(board(), step.state)) {
    closeDetourToast();
    say(`通关 · ${frame().moves} 步（推箱 ${frame().pushes} 次）`, "success");
    recordLevelClear();
    updateGame(before.state);
    return;
  }
  say(level().description);
  updateGame(before.state);
  maybeShowDetourPrompt();
}

function undo(): void {
  if (history.length === 1) return;
  const before = frame().state;
  history.pop();
  say("已撤销。");
  updateGame(before);
}

function ensureLesson(): LessonShell {
  lessonShell ??= new LessonShell(ui.lessonPage, {
    onBackToGame: () => { location.hash = "game"; },
    onLessonChange: (lessonId) => {
      const target = `#lesson/${lessonId}`;
      if (location.hash !== target) {
        lastLessonHash = target;
        historyPushHash(target);
      }
    },
  });
  return lessonShell;
}

function historyPushHash(hash: string): void {
  try { window.history.replaceState(null, "", hash); } catch { /* ignore */ }
}

function navigate(): void {
  const hash = location.hash;
  const inLesson = hash === "#lesson" || hash.startsWith("#lesson/");
  const inGame = !inLesson;
  if (!inGame) {
    closeClearModal();
    closeDetourToast();
  }
  ui.main.hidden = !inGame;
  ui.lessonPage.hidden = !inLesson;
  if (inLesson) {
    const lessonId = hash.startsWith("#lesson/") ? hash.slice("#lesson/".length) : null;
    if (hash !== lastLessonHash || ui.lessonPage.childElementCount === 0) {
      lastLessonHash = hash;
      ensureLesson().open(lessonId, currentEntryLevel());
    }
  } else if (lessonShell) {
    lastLessonHash = "";
    lessonShell.close();
  }
  if (inGame && use3D) board3d.syncSize();
  for (const [link, current] of [[ui.navGame, inGame], [ui.navLesson, inLesson]] as const) {
    if (current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

for (const button of directionalButtons) button.addEventListener("click", () => handleMove(button.dataset.move as Direction));
ui.undo.addEventListener("click", undo);
ui.restart.addEventListener("click", () => reset());
ui.random.addEventListener("click", () => renewRandom());
ui.toggle3d.addEventListener("click", () => {
  setSavedViewMode(use3D ? "2d" : "3d");
});
onViewModeChange((mode) => applyViewMode(mode, true));
for (const btn of randomBoxButtons) {
  btn.addEventListener("click", () => {
    const count = Number(btn.dataset.randomBoxes) as RandomBoxCount;
    if (count === 1 || count === 2 || count === 3) renewRandom(count);
  });
}
window.addEventListener("hashchange", navigate);
window.addEventListener("keydown", (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  if (document.querySelector(".q-backdrop:not(.is-out)")) return;
  const key = event.key.toLowerCase();
  const target = event.target;
  if (target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName))) return;
  if (ui.main.hidden) return;
  if (moveKeys[key]) { event.preventDefault(); handleMove(moveKeys[key]); return; }
  if (event.repeat) return;
  if (key === "z" || key === "backspace") undo();
  if (key === "r") reset();
});

function maybeShowEntryPrompt(): void {
  const hash = location.hash;
  if (hash && hash !== "#game") return;
  try {
    if (sessionStorage.getItem("sokoban-entry-chosen")) return;
  } catch { /* ignore */ }

  const pick = (mode: "lesson" | "explore") => {
    try { sessionStorage.setItem("sokoban-entry-chosen", mode); } catch { /* ignore */ }
    handle.close();
    if (mode === "lesson") location.hash = "lesson";
  };

  const body = qh("div", { class: "entry-prompt" },
    qh("div", { class: "entry-intro" },
      qh("p", { class: "entry-prompt-lead" }, "欢迎来到「推箱子」交互小游戏！推动能量箱进入全部发光目标格即可通关，同时直观体验 DFS 与 BFS 两种经典搜索算法。"),
      qh("div", { class: "entry-rules" },
        qh("span", null, "⌨️ 方向键 / WASD 推箱"),
        qh("span", null, "🧊 支持 3D / 2D 视角"),
        qh("span", null, "🎯 选择一种模式开始"))),
    qh("div", { class: "entry-mode-grid" },
      qButton([
        qh("span", { class: "entry-mode-badge" }, "推荐新手"),
        qh("span", { class: "entry-mode-icon", "aria-hidden": "true" }, "🎓"),
        qh("strong", null, "边玩边学"),
        qh("p", null, "从推箱局面出发，亲手体验 DFS、BFS 与多箱拓展"),
      ], () => pick("lesson"), "entry-mode-card entry-mode-card--lesson"),
      qButton([
        qh("span", { class: "entry-mode-badge entry-mode-badge--alt" }, "自由闯关"),
        qh("span", { class: "entry-mode-icon", "aria-hidden": "true" }, "🧭"),
        qh("strong", null, "探索模式"),
        qh("p", null, "2 个经典关 + 1–3 箱随机关，自由推箱挑战"),
      ], () => pick("explore"), "entry-mode-card entry-mode-card--explore")));

  const handle = qModal(body, {
    title: "📦 推箱子 · 选择模式",
    className: "q-modal--entry",
    onClose: () => {
      try { if (!sessionStorage.getItem("sokoban-entry-chosen")) sessionStorage.setItem("sokoban-entry-chosen", "explore"); } catch { /* ignore */ }
    },
  });
}

applyViewMode(getSavedViewMode(), false);
updateGame();
ensureOptimalSteps(currentLevelKey(), board());
navigate();
maybeShowEntryPrompt();
