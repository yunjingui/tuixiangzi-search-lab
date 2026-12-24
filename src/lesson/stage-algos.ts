import { isWon, move, stateKey, type Direction, type State } from "../core/model.ts";
import { solve } from "../core/search.ts";
import { ARROW, DIR_NAME, ORDER, deadSquares, diagnoseMoveBlock, dirBetween, explainDeadlock } from "../quest/core/maps.ts";
import { Backpack } from "../quest/ui/backpack.ts";
import { QuestBoard, type CellDeco } from "../quest/ui/board.ts";
import { KEY_TO_DIR, makeMovePad } from "../quest/ui/controls.ts";
import { button, h } from "../quest/ui/dom.ts";
import { miniMap } from "../quest/ui/minimap.ts";
import { confetti, modal } from "../quest/ui/overlay.ts";
import { QueueDock } from "../quest/ui/queue.ts";
import { sfx } from "../quest/ui/sound.ts";
import { BoardSearchTree, type BoardTreeNode, type RouteTileInfo } from "./board-tree.ts";
import { clearAllFlyCards, flyStateCard } from "./fly-anim.ts";
import type { LessonCtx, LessonInstance } from "./stage-model.ts";
import { codePeekBtn, quizBox } from "./widgets.ts";

const DFS_CODE = `function dfs(board, start) {
  const stack = [start];          // 探索背包（栈：后进先出）
  const visited = new Set([key(start)]);
  while (stack.length > 0) {
    const cur = stack.pop();      // 取出栈顶卡片
    if (isWon(board, cur)) return cur;
    for (const next of neighbors(board, cur)) {
      if (!visited.has(key(next))) {
        visited.add(key(next));
        stack.push(next);         // 新局面叠到背包最上面
      }
    }
  }
}`;

const BFS_CODE = `function bfs(board, start) {
  const queue = [start];          // 候车区（队列：先进先出）
  const dist = new Map([[key(start), 0]]);
  while (queue.length > 0) {
    const cur = queue.shift();    // 队首最先出发
    if (isWon(board, cur)) return cur; // 首次命中必是最短步数
    for (const next of neighbors(board, cur)) {
      if (!dist.has(key(next))) {
        dist.set(key(next), dist.get(key(cur)) + 1);
        queue.push(next);         // 新局面排到队尾
      }
    }
  }
}`;

/**
 * 搜索树左上角空白处的悬浮「步骤详情」下拉菜单：
 * 默认折叠不占高度、不遮挡搜索树；点击展开查看「这一步效果 / 卡死原因 / 操作路线 / 搜索统计」。
 */
function createTreeInfoDropdown(
  host: HTMLElement,
  parts: {
    effectBar: HTMLElement;
    deadReasonBox: HTMLElement;
    trailBox: HTMLElement;
    stateTag: HTMLElement;
  },
) {
  let open = false;
  const badge = h("span", { class: "ls-info-drop-badge" }, "就绪");
  const arrow = h("span", { class: "ls-info-drop-caret", "aria-hidden": "true" }, "▾");
  const trigger = button(
    [h("span", null, "📋 步骤详情"), badge, arrow],
    () => setOpen(!open),
    "ls-info-drop-btn",
    { "aria-expanded": "false" },
  );
  const panel = h("div", { class: "ls-info-drop-panel", hidden: true },
    parts.deadReasonBox,
    parts.effectBar,
    parts.trailBox,
    parts.stateTag);
  const root = h("div", { class: "ls-info-drop" }, trigger, panel);
  host.append(root);

  const setOpen = (next: boolean) => {
    open = next;
    panel.hidden = !open;
    root.classList.toggle("is-open", open);
    trigger.setAttribute("aria-expanded", String(open));
    arrow.textContent = open ? "▴" : "▾";
  };

  const onDocClick = (e: MouseEvent) => {
    if (!open) return;
    if (e.target instanceof Node && !root.contains(e.target)) setOpen(false);
  };
  document.addEventListener("pointerdown", onDocClick);

  return {
    updateBadge(text: string, tone: "normal" | "warn" | "gold" = "normal") {
      badge.textContent = text;
      trigger.dataset.tone = tone;
    },
    close() { setOpen(false); },
    destroy() {
      document.removeEventListener("pointerdown", onDocClick);
      root.remove();
    },
  };
}

// ============================================================================
// 第 2 课：边玩边学 DFS（与 BFS 统一的高阶交互：入口关卡动态实例 + 焦点/子集/路径放大树
//         + 右侧单列探索背包栈 + 阻挡/已走过诊断 + 手动根→终点回放 + 全路径大棋盘通关）
// ============================================================================
interface AlgoTreeNode {
  key: string;
  state: State;
  depth: number;
  parent: string | null;
  dir: Direction | null;
  pushed: boolean;
  deadTitle: string | null;
  deadDetail: string | null;
  probedDirs: Set<Direction>;
}

type AlgoPhase = "idle" | "explore" | "review-solution" | "optimal-board" | "won";

export function mountDfsLesson(ctx: LessonCtx): LessonInstance {
  const board = ctx.entryLevel.board;
  const levelLabel = ctx.entryLevel.shortName;
  const dead = deadSquares(board);

  let phase: AlgoPhase = "idle";
  let nodes = new Map<string, AlgoTreeNode>();
  let stack: string[] = [];
  let backtracks = 0;
  let strictDone = false;
  let postBacktrackMoves = 0;
  let goalNode: AlgoTreeNode | null = null;
  let solutionChain: AlgoTreeNode[] = [];
  let reviewStep = 0;
  let reviewSideTab: "board" | "stack" = "board";
  let lastReviewBoardStep = -1;
  let reviewAutoTimer = 0;
  let reviewAutoPlaying = false;
  let firstAutoPlayed = false;
  let walkIdx = 0;
  let stackQuizShown = false;
  let stackQuizSolved = false;
  let softMessage: string | null = null;
  let lastRippleKey: string | null = null;
  let lastRippleTone: "blue" | "gold" = "gold";
  let lastBotTargets: { from: number; to: number }[] = [];
  let justBornKeys = new Set<string>();
  let justDoneKey: string | null = null;
  let inspectKey: string | null = null;
  let lastEffects: { tone: "blue" | "green" | "gold" | "red"; text: string }[] = [];
  let cachedBfsSteps: number | null = null;
  let cachedStrictDfsSteps: number | null = null;

  const stopReviewAuto = () => {
    if (reviewAutoTimer) { window.clearTimeout(reviewAutoTimer); reviewAutoTimer = 0; }
    reviewAutoPlaying = false;
  };

  const initRoot = () => {
    stopReviewAuto();
    firstAutoPlayed = false;
    nodes = new Map();
    const startKey = stateKey(board.initial);
    nodes.set(startKey, {
      key: startKey,
      state: board.initial,
      depth: 0,
      parent: null,
      dir: null,
      pushed: false,
      deadTitle: null,
      deadDetail: null,
      probedDirs: new Set(),
    });
    stack = [startKey];
    phase = "idle";
    backtracks = 0;
    strictDone = false;
    postBacktrackMoves = 0;
    goalNode = null;
    solutionChain = [];
    reviewStep = 0;
    reviewSideTab = "board";
    walkIdx = 0;
    softMessage = null;
    lastRippleKey = null;
    lastBotTargets = [];
    justBornKeys = new Set();
    justDoneKey = null;
    inspectKey = null;
    lastEffects = [];
  };
  initRoot();

  const trailOf = (key: string): AlgoTreeNode[] => {
    const out: AlgoTreeNode[] = [];
    for (let k: string | null = key; k !== null; k = nodes.get(k)?.parent ?? null) {
      const n = nodes.get(k);
      if (n) out.push(n);
    }
    return out.reverse();
  };

  const formatTrail = (key: string): string => {
    const chain = trailOf(key);
    if (chain.length <= 1) return "起点";
    return "起点 → " + chain.slice(1).map((n) => `${ARROW[n.dir!]}${DIR_NAME[n.dir!]}${n.pushed ? "推箱" : ""}`).join(" → ");
  };

  /** 当前栈顶还剩下哪些「尚未访问的新局面」方向（按 DFS 固定顺位：上→下→左→右）。 */
  const remainingNewDirs = (node: AlgoTreeNode): { dir: Direction; cell: number; pushed: boolean }[] => {
    if (node.deadTitle) return [];
    const out: { dir: Direction; cell: number; pushed: boolean }[] = [];
    for (const dir of ORDER) {
      const m = move(board, node.state, dir);
      if (!m) continue;
      if (!nodes.has(stateKey(m.state))) out.push({ dir, cell: m.state.player, pushed: m.pushed });
    }
    return out;
  };

  const banner = h("div", { class: "ls-narrator ls-narrator--dfs" });
  const quizHost = h("div");

  // 视图 A：合并搜索树 + 右侧单列探索背包（栈）/ 根→终点实时对应图
  const mergedGrid = h("div", { class: "ls-bfs-merged ls-dfs-merged" });
  const mainPanel = h("div", { class: "ls-panel ls-bfs-tree-panel" });
  const sidePanel = h("div", { class: "ls-panel ls-bfs-side-panel" });
  mergedGrid.append(mainPanel, sidePanel);

  const boardTree = new BoardSearchTree(mainPanel, board, dead, { mode: "dfs", fullscreenTarget: mergedGrid });
  const effectBar = h("div", { class: "ls-effect-bar", hidden: true });
  const dirHintsBar = h("div", { class: "ls-dir-hints", hidden: true });
  const deadReasonBox = h("div", { class: "ls-dead-reason", hidden: true });
  const trailBox = h("div", { class: "ls-trail-box" });
  const stateTag = h("div", { class: "ls-fingerprint ls-fingerprint--sm" });
  const infoDrop = createTreeInfoDropdown(boardTree.overlayHost, { effectBar, deadReasonBox, trailBox, stateTag });
  ctx.onDestroy(() => {
    stopReviewAuto();
    infoDrop.destroy();
    boardTree.destroy();
    clearAllFlyCards();
  });

  // 简洁「▶ 开始」 + 深入/回溯/自动补全 + 手动根→终点回放控件
  const startBtn = button("▶ 开始", () => startExplore(), "q-btn q-btn--primary ls-start-btn");
  const pad = makeMovePad((d) => handleUserProbe(d), () => doRewind(), "⏳ 弹栈回溯");
  pad.el.hidden = true;
  const backToTopBtn = button("🎯 回到栈顶", () => { inspectKey = null; sfx("click"); sync(); }, "q-btn q-btn--gold");
  backToTopBtn.hidden = true;
  const rewindBtn = button("⏳ 弹栈回溯 (Z)", () => doRewind(), "q-btn q-btn--gold");
  rewindBtn.hidden = true;
  const autoCompleteBtn = button("⚡ 补全到终点 →", () => autoCompleteToGoal(), "q-btn q-btn--gold");
  autoCompleteBtn.hidden = true;

  // 根节点 → DFS 终点 手动逐步回放控件
  const reviewBar = h("div", { class: "ls-review-bar", hidden: true });
  const reviewPrevBtn = button("⬅ 上一步", () => stepReview(-1), "q-btn q-btn--ghost");
  const reviewStepBadge = h("span", { class: "ls-review-badge" });
  const reviewNextBtn = button("下一步 ➡", () => stepReview(1), "q-btn q-btn--gold");
  const reviewPauseBtn = button("⏸ 暂停", () => { stopReviewAuto(); sfx("click"); sync(); }, "q-btn q-btn--ghost");
  reviewPauseBtn.hidden = true;
  const enterOptimalBtn = button("🎯 进入全路径大棋盘通关 →", () => enterOptimalBoard(), "q-btn q-btn--green ls-enter-opt-btn");
  enterOptimalBtn.hidden = true;
  reviewBar.append(reviewPrevBtn, reviewStepBadge, reviewNextBtn, reviewPauseBtn, enterOptimalBtn);

  const resetBtn = button("↻ 重开", () => resetDfs(), "q-btn q-btn--ghost");

  const controlStrip = h("div", { class: "ls-bfs-controls ls-bfs-controls--compact" },
    dirHintsBar,
    reviewBar,
    h("div", { class: "ls-pad-wrap" }, startBtn, pad.el, backToTopBtn, rewindBtn, autoCompleteBtn, resetBtn));
  mainPanel.append(controlStrip);

  // 右侧栏 A：单列探索背包（栈 · 后进先出 · 一行一个局面）
  const toBoardBtn = button("🌟 返回路线图", () => { reviewSideTab = "board"; sfx("click"); sync(); }, "ls-side-switch-btn");
  toBoardBtn.hidden = true;
  const stackRevNote = h("p", { class: "ls-stack-rev-note", hidden: true }, "💡 栈底(起点) → 栈顶(终点)；依次弹栈正是解路线的倒序！");
  const stackWrap = h("div", { class: "ls-side-queue-wrap ls-side-stack-wrap" },
    h("div", { class: "ls-review-head-row" },
      h("h4", { class: "ls-panel-title" }, "栈 · 后进先出"),
      toBoardBtn),
    stackRevNote);
  const stackCell = Math.max(5, Math.min(8, Math.floor(48 / Math.max(board.width, board.height))));
  const pack = new Backpack(stackWrap, board, { cell: stackCell, title: "DFS 探索背包" });
  pack.setPredict((idx) => {
    if (phase === "review-solution" && idx >= 0 && idx < solutionChain.length) {
      stopReviewAuto();
      applyReviewStep(idx);
    }
  });

  // 右侧栏 B：找到终点后，用户点上一步/下一步时实时联动展示对应棋盘图（可一键切换回看此时的栈！）
  const reviewLiveCard = h("div", { class: "ls-review-live", hidden: true });
  const toStackBtn = button("🎒 切换看栈", () => { reviewSideTab = "stack"; sfx("click"); sync(); }, "ls-side-switch-btn");
  const reviewLiveHead = h("div", { class: "ls-review-head-row" },
    h("h4", { class: "ls-panel-title" }, "🌟 DFS 路线实时对应图"),
    toStackBtn);
  const reviewLiveStepDesc = h("p", { class: "ls-review-desc" });
  const reviewBoardHost = h("div", { class: "ls-review-board-wrap" });
  const reviewTileSize = `clamp(34px, ${Math.max(3.6, Math.min(5.2, 32 / Math.max(board.width, board.height))).toFixed(1)}vw, ${Math.max(36, Math.min(52, Math.floor(290 / Math.max(board.width, board.height))))}px)`;
  const reviewBoard = new QuestBoard(reviewBoardHost, board, { tile: reviewTileSize, enable3D: true, height3D: 250 });
  const reviewPrevBtnSide = button("⬅ 上一步", () => stepReview(-1), "q-btn q-btn--ghost");
  const reviewNextBtnSide = button("下一步 ➡", () => stepReview(1), "q-btn q-btn--gold");
  const reviewSideNav = h("div", { class: "ls-review-side-nav" }, reviewPrevBtnSide, reviewNextBtnSide);
  const reviewLiveFoot = h("div", { class: "ls-review-live-foot" });
  const reviewEnterBtnSide = button("🎯 进入全路径解法大棋盘通关 →", () => enterOptimalBoard(), "q-btn q-btn--green ls-enter-opt-btn");
  reviewEnterBtnSide.hidden = true;
  reviewLiveCard.append(reviewLiveHead, reviewLiveStepDesc, reviewBoardHost, reviewSideNav, reviewLiveFoot, reviewEnterBtnSide);

  sidePanel.append(reviewLiveCard, stackWrap);

  // 视图 B：用户点击终点按钮后进入「从起点到终点标明路径方向的大棋盘」，亲手走一遍通关！
  const optimalStage = h("section", { class: "ls-panel ls-optimal-stage", hidden: true });
  const optRibbon = h("div", { class: "ls-opt-ribbon" });
  const optBoardHost = h("div", { class: "ls-opt-board-wrap" });
  const optTileSize = `clamp(44px, ${Math.max(5.0, Math.min(7.2, 46 / Math.max(board.width, board.height))).toFixed(1)}vw, ${Math.max(52, Math.min(78, Math.floor(470 / Math.max(board.width, board.height))))}px)`;
  const optBoard = new QuestBoard(optBoardHost, board, { tile: optTileSize, enable3D: true, height3D: 430 });
  ctx.onDestroy(() => {
    reviewBoard.destroy();
    optBoard.destroy();
  });
  const optPad = makeMovePad((d) => stepOptimalWalk(d));
  const optNextBtn = button("👣 沿着箭头走下一步", () => stepOptimalWalk(), "q-btn q-btn--green");
  const optReplayTreeBtn = button("🌳 回到搜索树逐步回看", () => enterReviewSolution(0), "q-btn q-btn--ghost");
  const optRestartWalkBtn = button("↻ 再走一遍该路线", () => { walkIdx = 0; phase = "optimal-board"; sfx("click"); sync(); }, "q-btn q-btn--ghost");
  const optSummaryBox = h("div", { class: "ls-opt-summary", hidden: true });

  optimalStage.append(
    optRibbon,
    optBoardHost,
    h("div", { class: "ls-pad-wrap" }, optPad.el, optNextBtn, optReplayTreeBtn, optRestartWalkBtn),
    optSummaryBox,
  );

  optBoard.onCellClick((cell) => {
    if (phase !== "optimal-board" || walkIdx >= solutionChain.length - 1) return;
    const d = dirBetween(board, solutionChain[walkIdx].state.player, cell);
    if (d) stepOptimalWalk(d);
  });

  boardTree.onProbeCell = (nodeKey, cell) => {
    if (phase === "idle") { startExplore(); return; }
    if (phase !== "explore") return;
    const topKey = stack[stack.length - 1];
    if (nodeKey !== topKey) {
      inspectKey = nodeKey;
      sfx("click");
      softMessage = "👀 正在查看历史棋盘！要继续沿 DFS 深入或弹栈回溯，请先回到亮金框的「当前栈顶棋盘」。";
      sync();
      return;
    }
    const top = nodes.get(topKey)!;
    const d = dirBetween(board, top.state.player, cell);
    if (d) handleUserProbe(d);
  };

  boardTree.onSelectNode = (node) => {
    if (phase === "idle") { startExplore(); return; }
    if (phase === "review-solution") {
      const idx = solutionChain.findIndex((s) => s.key === node.key);
      if (idx >= 0) {
        stopReviewAuto();
        applyReviewStep(idx);
      }
      return;
    }
    if (phase !== "explore") return;
    const topKey = stack[stack.length - 1];
    if (node.key === topKey) {
      inspectKey = null;
      sync();
      return;
    }
    inspectKey = node.key;
    sfx("click");
    lastEffects = [
      { tone: "gold", text: `👀 已放大「第 ${node.depth} 层」选中棋盘、其拓展子节点及 0→${node.depth} 层当前路径` },
      ...(node.deadTitle
        ? [{ tone: "red" as const, text: `⚠️ ${node.deadTitle}` }]
        : stack.includes(node.key)
          ? [{ tone: "blue" as const, text: "🎒 该节点正压在当前探索背包栈内" }]
          : [{ tone: "green" as const, text: "↩ 已弹栈回溯过的历史分支" }]),
    ];
    sync();
  };

  const foot = h("div", { class: "ls-foot" },
    h("div", { class: "ls-inline-actions" },
      codePeekBtn("查看 DFS 代码", "深度优先搜索（DFS）核心逻辑", DFS_CODE, "只有你想看的时候才展开：每一行正好对应你刚才按规矩压栈、判重、弹栈的操作。")),
    button(`第 03 课：在同一关（${levelLabel}）边玩边学 BFS →`, () => { ctx.onComplete(); ctx.goNext(); }, "q-btn q-btn--primary"));

  ctx.stage.append(banner, quizHost, mergedGrid, optimalStage, foot);

  const maybeShowStackQuiz = () => {
    if (stackQuizShown || backtracks < 1) return;
    stackQuizShown = true;
    quizHost.replaceChildren(quizBox({
      eyebrow: "边玩边思考 · 发现探索背包的规矩",
      question: "刚才箱子卡死、你按下 ⏳ 弹栈回溯时，最先从右侧探索背包里飞出去的是哪一张卡片？",
      choices: [
        { id: "bottom", label: "最先放进去、压在最底下的「起点」卡", reply: "起点卡还稳稳压在背包最下面呢！注意刚才飞出去的是哪一张？" },
        { id: "top", label: "最后放进去、叠在最上面的栈顶卡片（后进先出）", correct: true, reply: "完全正确！这种「后进先出」的容器就叫【栈（Stack）】，它帮 DFS 一步步退回最近的岔路口！" },
        { id: "random", label: "随机抽出一张", reply: "回溯必须精准退回上一步才不会乱套哦，看看背包最上方那张是不是最后放进去的？" },
      ],
      onCorrect: () => {
        stackQuizSolved = true;
        pack.setTitle("DFS 栈 · 后进先出 ✓");
        sync();
      },
    }));
  };

  /** 点击「▶ 开始」：激活第 0 层起点，开启 DFS 一路深入体验。 */
  const startExplore = () => {
    if (phase !== "idle") return;
    phase = "explore";
    softMessage = null;
    inspectKey = null;
    lastRippleKey = stack[0];
    lastRippleTone = "gold";
    lastBotTargets = [];
    sfx("ripple");
    lastEffects = [
      { tone: "gold", text: `🔦 「${levelLabel}」第 0 层起点已入栈！请按「上→下→左→右」优先挑一个方向一路深入压栈` },
    ];
    sync();
  };

  /** 用户试图走向一个「已探索过」的局面时，弹出提示窗明确阻止！ */
  const showVisitedBlockModal = (dir: Direction, existing: AlgoTreeNode) => {
    sfx("bump");
    const m = modal([
      h("div", { class: "ls-visited-modal" },
        miniMap(board, existing.state, { cell: 9, dead: existing.deadTitle !== null }),
        h("div", { class: "ls-visited-copy" },
          h("p", null, `你刚刚尝试向「${ARROW[dir]} ${DIR_NAME[dir]}」移动，到达【人物 ${existing.state.player} 号格 · 箱子 ${existing.state.boxes.join(",")} 号格】。`),
          h("p", { class: "ls-visited-hl" }, `这个局面早在树上的「第 ${existing.depth} 层」就已经探索过了！`),
          h("p", { class: "ls-visited-trail" }, `已有到达路线：${formatTrail(existing.key)}`),
          h("p", { class: "q-side-note" }, "如果不记录已经来过的局面，DFS 就会在原地兜圈子死循环——因此必须直接阻止并跳过！"))),
    ], { title: "↺ 这个局面已经走过了 · 已阻止重复进入", className: "q-modal--visited" });
    m.foot.append(button("明白了，试探其他方向", () => m.close(), "q-btn q-btn--primary"));
  };

  const applyReviewStep = (idx: number) => {
    reviewStep = Math.max(0, Math.min(solutionChain.length - 1, idx));
    const cur = solutionChain[reviewStep];
    lastRippleKey = null;
    lastBotTargets = [];
    sfx(reviewStep === solutionChain.length - 1 ? "win" : "step");
    lastEffects = [
      {
        tone: reviewStep === solutionChain.length - 1 ? "green" : "gold",
        text: reviewStep === 0
          ? "起点（第 0 步）"
          : reviewStep === solutionChain.length - 1
            ? `★ 到达终点（第 ${reviewStep} / ${solutionChain.length - 1} 步）`
            : `第 ${reviewStep} / ${solutionChain.length - 1} 步：${ARROW[cur.dir!]} 向${DIR_NAME[cur.dir!]}${cur.pushed ? "推箱" : ""}`,
      },
    ];
    sync();
  };

  /** 进入「根节点 → DFS 终点」展示阶段：首次到达终点时先慢速自动播一遍（每步 ~1.35s），播完停在终点并保持手动上一步/下一步！ */
  const enterReviewSolution = (startIdx = 0, autoPlayOnce = false) => {
    if (!solutionChain.length) return;
    stopReviewAuto();
    phase = "review-solution";
    reviewStep = Math.max(0, Math.min(solutionChain.length - 1, startIdx));
    reviewSideTab = "board";
    inspectKey = null;
    justBornKeys = new Set();
    justDoneKey = null;
    softMessage = null;
    lastRippleKey = null;
    lastBotTargets = [];
    lastReviewBoardStep = -1;
    const cur = solutionChain[reviewStep];
    const shouldAuto = autoPlayOnce && !firstAutoPlayed && reviewStep < solutionChain.length - 1;
    if (shouldAuto) {
      firstAutoPlayed = true;
      reviewAutoPlaying = true;
    }
    lastEffects = [
      {
        tone: "gold",
        text: shouldAuto
          ? `🌟 找到 DFS 通关路线（共 ${solutionChain.length - 1} 步）！正在慢速演示从根节点到终点的金色路径（随时可点上一步/下一步接管）…`
          : reviewStep === 0
            ? `🌟 DFS 通关路线（共 ${solutionChain.length - 1} 步）：请点「下一步 ➡」从根节点一步步查看到终点`
            : `🌟 第 ${reviewStep} / ${solutionChain.length - 1} 步：${ARROW[cur.dir!]} 向${DIR_NAME[cur.dir!]}${cur.pushed ? "推箱" : ""} → 人${cur.state.player}·箱${cur.state.boxes.join(",")}`,
      },
    ];
    sync();

    if (shouldAuto) {
      const stepDelay = solutionChain.length <= 9 ? 1350 : solutionChain.length <= 17 ? 1150 : 950;
      const tick = () => {
        if (phase !== "review-solution" || !reviewAutoPlaying) return;
        const nextIdx = reviewStep + 1;
        if (nextIdx >= solutionChain.length - 1) {
          stopReviewAuto();
          applyReviewStep(solutionChain.length - 1);
          return;
        }
        applyReviewStep(nextIdx);
        reviewAutoTimer = window.setTimeout(tick, stepDelay);
      };
      reviewAutoTimer = window.setTimeout(tick, stepDelay);
    }
  };

  const stepReview = (delta: -1 | 1) => {
    if (phase !== "review-solution") return;
    stopReviewAuto();
    const nextIdx = Math.max(0, Math.min(solutionChain.length - 1, reviewStep + delta));
    if (nextIdx === reviewStep) { sync(); return; }
    applyReviewStep(nextIdx);
  };

  /** 用户已体验压栈与弹栈回溯后，可一键补全剩余 DFS 路线直达终点并进入手动逐步回放。 */
  const autoCompleteToGoal = () => {
    if (phase !== "explore") return;
    const topNode = nodes.get(stack[stack.length - 1])!;
    // 优先从当前栈顶（若未卡死）寻找可达路线；若栈顶已卡死或绕路过长，则从起点找一条完整可行路线挂到搜索树
    let baseNode = topNode;
    let res = !topNode.deadTitle
      ? solve(board, topNode.state, "dfs", { maxExpanded: 35000, maxTimeMs: 250 })
      : null;
    if (!res || res.status !== "solved" || res.path.length > 36) {
      res = !topNode.deadTitle
        ? solve(board, topNode.state, "bfs", { maxExpanded: 80000, maxTimeMs: 500 })
        : null;
    }
    if (!res || res.status !== "solved" || res.path.length === 0) {
      baseNode = nodes.get(stateKey(board.initial))!;
      res = solve(board, board.initial, "dfs", { maxExpanded: 60000, maxTimeMs: 300 });
      if (res.status !== "solved" || res.path.length > 36) {
        res = solve(board, board.initial, "bfs", { maxExpanded: 120000, maxTimeMs: 1200 });
      }
    }
    if (!res || res.status !== "solved" || res.path.length === 0) {
      softMessage = "当前关卡状态空间较大，请继续手动探索或切回第一关体验。";
      sync();
      return;
    }
    let curState = baseNode.state;
    let parentKey = baseNode.key;
    let curDepth = baseNode.depth;
    let lastNode = baseNode;
    for (const dir of res.path) {
      const m = move(board, curState, dir);
      if (!m) break;
      const k = stateKey(m.state);
      let existing = nodes.get(k);
      if (!existing) {
        existing = {
          key: k,
          state: m.state,
          depth: curDepth + 1,
          parent: parentKey,
          dir,
          pushed: m.pushed,
          deadTitle: null,
          deadDetail: null,
          probedDirs: new Set(),
        };
        nodes.set(k, existing);
      }
      curState = m.state;
      parentKey = existing.key;
      curDepth = existing.depth;
      lastNode = existing;
    }
    goalNode = lastNode;
    solutionChain = trailOf(lastNode.key);
    stack = solutionChain.map((n) => n.key);
    sfx("good");
    enterReviewSolution(0, true);
  };

  /** 点击终点按钮后：切换为全路径大棋盘，让用户亲手走完通关！ */
  const enterOptimalBoard = () => {
    stopReviewAuto();
    boardTree.setFullscreen(false);
    clearAllFlyCards();
    phase = "optimal-board";
    walkIdx = 0;
    softMessage = null;
    sfx("good");
    sync();
  };

  const debugAutoComplete = () => {
    if (phase === "idle") phase = "explore";
    if (phase !== "explore") return;
    infoDrop.close();
    clearAllFlyCards();

    const MAX_TREE_NODES = 600;
    const simStack = stack.map((key) => ({ key, dirIdx: 0 }));

    while (simStack.length > 0 && nodes.size < MAX_TREE_NODES) {
      const frame = simStack[simStack.length - 1];
      const curNode = nodes.get(frame.key)!;
      if (curNode.deadTitle || frame.dirIdx >= ORDER.length) {
        simStack.pop();
        if (simStack.length > 0) backtracks++;
        continue;
      }
      const dir = ORDER[frame.dirIdx++];
      curNode.probedDirs.add(dir);
      const m = move(board, curNode.state, dir);
      if (!m) continue;
      const nextKey = stateKey(m.state);
      if (nodes.has(nextKey)) continue;

      const deadInfo = explainDeadlock(board, m.state, dead);
      const child: AlgoTreeNode = {
        key: nextKey,
        state: m.state,
        depth: curNode.depth + 1,
        parent: curNode.key,
        dir,
        pushed: m.pushed,
        deadTitle: deadInfo?.title ?? null,
        deadDetail: deadInfo?.detail ?? null,
        probedDirs: new Set(),
      };
      nodes.set(nextKey, child);

      if (isWon(board, m.state)) {
        goalNode = child;
        solutionChain = trailOf(child.key);
        stack = solutionChain.map((n) => n.key);
        sfx("good");
        enterReviewSolution(0, true);
        return;
      }
      if (!deadInfo) {
        simStack.push({ key: nextKey, dirIdx: 0 });
      }
    }

    // 超大随机关超过上限时，保留已展开的全部探索节点并补全剩余解路径
    autoCompleteToGoal();
  };

  const doRewind = () => {
    if (phase !== "explore" || stack.length <= 1) return;
    if (inspectKey && inspectKey !== stack[stack.length - 1]) {
      inspectKey = null;
      sfx("click");
      softMessage = "🎯 已为你定位回「当前栈顶棋盘」，再点一次 ⏳ 弹栈回溯即可弹出栈顶！";
      sync();
      return;
    }
    const top = nodes.get(stack[stack.length - 1])!;
    const open = remainingNewDirs(top);
    const mustBack = Boolean(top.deadTitle) || open.length === 0;
    if (!strictDone && !mustBack) {
      sfx("soft");
      softMessage = "🛑 软强制提示：这条路前面还能继续深入呢！DFS 只有在遇死角或四周无新路时才会弹栈回溯哦。";
      sync();
      return;
    }
    // 出栈动画起点：先在弹栈前记录右侧栈顶卡片的屏幕位置
    const popFromRect = pack.getCardRect(top.key);
    stack.pop();
    backtracks++;
    softMessage = null;
    inspectKey = null;
    justBornKeys = new Set();
    justDoneKey = top.key;
    const newTop = nodes.get(stack[stack.length - 1])!;
    lastRippleKey = newTop.key;
    lastRippleTone = "gold";
    lastBotTargets = [];
    lastEffects = [
      { tone: "red", text: `⏳ 弹栈回溯！栈顶（第 ${top.depth} 层 · 人${top.state.player}·箱${top.state.boxes.join(",")}）飞出探索背包` },
      { tone: "gold", text: `🎯 退回上一岔路口：第 ${newTop.depth} 层（人${newTop.state.player}·箱${newTop.state.boxes.join(",")}），请尝试其它未探索方向！` },
    ];
    sfx("pop");
    maybeShowStackQuiz();
    sync();
    if (popFromRect) {
      requestAnimationFrame(() => {
        const toRect = boardTree.getNodeRect(top.key);
        if (toRect) {
          flyStateCard({
            board,
            state: top.state,
            fromRect: popFromRect,
            toRect,
            badge: "⏳ 弹栈出栈",
            tone: "dfs-out",
            dead: top.deadTitle !== null,
            onLand: () => boardTree.pulseNode(top.key),
          });
        }
      });
    }
  };

  const handleUserProbe = (dir: Direction) => {
    if (phase === "optimal-board") {
      stepOptimalWalk(dir);
      return;
    }
    if (phase === "idle") {
      sfx("soft");
      softMessage = "请先点击「▶ 开始」按钮！";
      sync();
      return;
    }
    if (phase !== "explore" || stack.length === 0) return;

    if (inspectKey && inspectKey !== stack[stack.length - 1]) {
      inspectKey = null;
      sfx("click");
      softMessage = "🎯 已为你定位回「当前栈顶棋盘」，再按一次方向键即可沿 DFS 深入！";
      sync();
      return;
    }

    const top = nodes.get(stack[stack.length - 1])!;
    const open = remainingNewDirs(top);
    const mustBack = Boolean(top.deadTitle) || open.length === 0;
    if (mustBack) {
      sfx("soft");
      softMessage = top.deadTitle
        ? `🛑 当前栈顶已卡死（${top.deadTitle}）！按 DFS 规则必须先点「⏳ 弹栈回溯（Z）」退回上一个岔路口。`
        : "🛑 四周已没有未探索的新局面了！按 DFS 规则必须点「⏳ 弹栈回溯（Z）」退回上一个岔路口。";
      sync();
      return;
    }

    top.probedDirs.add(dir);
    // 精准诊断为什么不能走（碰到墙壁 / 一次推两个箱子 / 推箱直接撞墙）
    const block = diagnoseMoveBlock(board, top.state, dir);
    if (block) {
      sfx("bump");
      lastEffects = [{ tone: "red", text: block.detail }];
      softMessage = block.detail;
      sync();
      return;
    }

    const m = move(board, top.state, dir)!;
    const nextKey = stateKey(m.state);
    const parentKey = stack.length >= 2 ? stack[stack.length - 2] : null;
    if (parentKey && nextKey === parentKey) {
      sfx("soft");
      lastEffects = [{ tone: "gold", text: "🛑 当前还有未探索的新方向，DFS 讲究「一条路走到底」，走不通再弹栈回溯！" }];
      softMessage = "🛑 软强制提示：当前还有未探索的新方向呢！DFS 讲究「一条路走到底」，走不通才弹栈回溯哦。";
      sync();
      return;
    }

    const existing = nodes.get(nextKey);
    if (existing) {
      lastEffects = [{ tone: "gold", text: `↺ 阻止重复：向「${ARROW[dir]}${DIR_NAME[dir]}」到达的局面在第 ${existing.depth} 层已经走过了！` }];
      showVisitedBlockModal(dir, existing);
      sync();
      return;
    }

    // 首轮严格顺位软引导（上→下→左→右）
    const expected = open[0];
    if (!strictDone && expected && dir !== expected.dir) {
      sfx("soft");
      softMessage = `🛑 软强制提示：DFS 按固定顺序（上 → 下 → 左 → 右）挑第一个未探索方向——请先走标星的「${ARROW[expected.dir]} ${DIR_NAME[expected.dir]}」！`;
      sync();
      return;
    }

    // 合法的新方向 → 在树上长出 1 个新局面并压入栈顶（深入一层！）
    softMessage = null;
    const deadInfo = explainDeadlock(board, m.state, dead);
    const won = isWon(board, m.state);
    const child: AlgoTreeNode = {
      key: nextKey,
      state: m.state,
      depth: top.depth + 1,
      parent: top.key,
      dir,
      pushed: m.pushed,
      deadTitle: deadInfo?.title ?? null,
      deadDetail: deadInfo?.detail ?? null,
      probedDirs: new Set(),
    };
    nodes.set(nextKey, child);
    stack.push(nextKey);
    if (backtracks >= 1) {
      postBacktrackMoves++;
      if (postBacktrackMoves >= 2) strictDone = true;
    }
    justBornKeys = new Set([nextKey]);
    justDoneKey = null;
    lastRippleKey = child.key;
    lastRippleTone = "gold";
    lastBotTargets = [{ from: top.state.player, to: m.state.player }];
    sfx(won ? "good" : deadInfo ? "dead" : m.pushed ? "push" : "step");

    if (won) {
      goalNode = child;
      solutionChain = trailOf(child.key);
      enterReviewSolution(0, true);
      return;
    }

    lastEffects = [
      { tone: "gold", text: `🔦 沿「${ARROW[dir]}${DIR_NAME[dir]}${m.pushed ? "推箱" : ""}」一路深入，新局面压入背包栈顶（第 ${child.depth} 层）` },
      deadInfo
        ? { tone: "red", text: `⚠️ 深入后卡死（${deadInfo.title}）！请点击「⏳ 弹栈回溯（Z）」弹出栈顶` }
        : { tone: "green", text: `➕ 焦点立刻进入新栈顶（人${child.state.player}·箱${child.state.boxes.join(",")}），继续往深处探！` },
    ];
    if (deadInfo) {
      softMessage = `⚠️ 深入后卡死（${deadInfo.title}）：${deadInfo.detail} —— 请按「⏳ 弹栈回溯（Z）」退回上一个岔路口！`;
    }
    sync();
    // 压栈飞入动画：新扩展的局面从搜索树缩小并飞入右侧探索背包栈顶！
    pack.prepareIncoming(child.key);
    requestAnimationFrame(() => {
      const fromRect = boardTree.getNodeRect(child.key);
      const toRect = pack.getCardRect(child.key);
      if (fromRect && toRect) {
        flyStateCard({
          board,
          state: child.state,
          fromRect,
          toRect,
          badge: "📥 压入栈顶",
          tone: "dfs-in",
          dead: child.deadTitle !== null,
          onLand: () => pack.landCard(child.key),
        });
      } else {
        pack.landCard(child.key);
      }
    });
  };

  /** 在「全路径大棋盘」上亲手一步步走完 DFS 路线通关！ */
  const stepOptimalWalk = (chosenDir?: Direction) => {
    if (phase !== "optimal-board" || walkIdx >= solutionChain.length - 1) return;
    const nxt = solutionChain[walkIdx + 1];
    const expectedDir = nxt.dir!;
    if (chosenDir && chosenDir !== expectedDir) {
      sfx("soft");
      optBoard.bump(chosenDir);
      const block = diagnoseMoveBlock(board, solutionChain[walkIdx].state, chosenDir);
      softMessage = block
        ? `${block.detail} 请顺着棋盘上标好的路径箭头走「${ARROW[expectedDir]} ${DIR_NAME[expectedDir]}」！`
        : `🛑 偏离路线啦！请按棋盘上亮金箭头的指引走「${ARROW[expectedDir]} ${DIR_NAME[expectedDir]}${nxt.pushed ? "（推箱）" : ""}」！`;
      sync();
      return;
    }
    softMessage = null;
    walkIdx++;
    sfx(nxt.pushed ? "push" : "step");
    if (nxt.pushed) {
      const movedBox = nxt.state.boxes.find((b) => !solutionChain[walkIdx - 1].state.boxes.includes(b)) ?? nxt.state.boxes[0];
      optBoard.ripple(movedBox, "gold");
    }
    if (walkIdx === solutionChain.length - 1) {
      phase = "won";
      sfx("win");
      confetti();
      ctx.onComplete();
    }
    sync();
  };

  const resetDfs = () => {
    clearAllFlyCards();
    initRoot();
    sfx("click");
    sync();
  };

  /** 构建当前栈顶 4 个方向的详细状态提示（可走 / 推箱 / 撞墙 / 推两箱 / 推箱撞墙 / 已走过）。 */
  const renderDirHints = (top: AlgoTreeNode, open: { dir: Direction; cell: number; pushed: boolean }[]) => {
    const strictFirst = !strictDone && open.length > 0 ? open[0].dir : null;
    dirHintsBar.replaceChildren(
      h("span", { class: "ls-dir-title" }, "🧭 当前栈顶四方向指引（点击或按方向键试探）："),
      ...ORDER.map((dir) => {
        const block = diagnoseMoveBlock(board, top.state, dir);
        if (block) {
          return button(
            `${ARROW[dir]} ${DIR_NAME[dir]} · ${block.short}`,
            () => handleUserProbe(dir),
            "ls-dir-chip is-blocked",
            { title: block.detail },
          );
        }
        const m = move(board, top.state, dir)!;
        const exist = nodes.get(stateKey(m.state));
        if (exist) {
          return button(
            `${ARROW[dir]} ${DIR_NAME[dir]} · ↺已走过(L${exist.depth})`,
            () => handleUserProbe(dir),
            "ls-dir-chip is-seen",
            { title: `该方向对应的局面已在第 ${exist.depth} 层探索过` },
          );
        }
        const isFirst = strictFirst === dir;
        return button(
          `${isFirst ? "★ " : ""}${ARROW[dir]} ${DIR_NAME[dir]} · ${m.pushed ? "可推箱" : "可深入"}${isFirst ? "(DFS优先)" : ""}`,
          () => handleUserProbe(dir),
          `ls-dir-chip ${m.pushed ? "is-push" : "is-open"}${isFirst ? " is-dfs-next" : ""}`,
        );
      }),
    );
  };

  /** 渲染右侧「实时对应棋盘图」（根→终点每按一次上一步/下一步平滑滑动更新）。 */
  const renderReviewLiveBoard = () => {
    const cur = solutionChain[reviewStep];
    const isAtGoal = reviewStep === solutionChain.length - 1;
    const isAdjacent = lastReviewBoardStep >= 0 && Math.abs(reviewStep - lastReviewBoardStep) === 1;
    reviewBoard.setState(cur.state, !isAdjacent);
    lastReviewBoardStep = reviewStep;
    const deco = new Map<number, CellDeco>();
    for (let i = 0; i <= reviewStep; i++) {
      const n = solutionChain[i];
      const nextN = i < reviewStep ? solutionChain[i + 1] : null;
      const isCur = i === reviewStep;
      const label = isCur
        ? (isAtGoal ? "★ 终点" : i === 0 ? "起点" : `第${i}步`)
        : nextN
          ? `${i}${ARROW[nextN.dir!]}${nextN.pushed ? "推" : ""}`
          : String(i);
      deco.set(n.state.player, {
        cls: `ls-opt-tile${isCur ? " is-cur" : " is-walked"}${isCur && isAtGoal ? " is-end" : ""}`,
        label,
      });
    }
    for (const g of board.goals) {
      if (!cur.state.boxes.includes(g) && !deco.has(g)) {
        deco.set(g, { cls: "ls-opt-goal", label: "箱终点" });
      }
    }
    reviewBoard.decorate(deco);

    reviewLiveStepDesc.textContent = reviewStep === 0
      ? `第 0 / ${solutionChain.length - 1} 步 · 起点根节点（人${cur.state.player} · 箱${cur.state.boxes.join(",")}）`
      : isAtGoal
        ? `★ 第 ${reviewStep} / ${solutionChain.length - 1} 步 · 到达终点！（${ARROW[cur.dir!]} 向${DIR_NAME[cur.dir!]}${cur.pushed ? "推箱" : ""}）`
        : `第 ${reviewStep} / ${solutionChain.length - 1} 步 · ${ARROW[cur.dir!]} 向${DIR_NAME[cur.dir!]}${cur.pushed ? "推箱" : ""} → 人${cur.state.player} · 箱${cur.state.boxes.join(",")}`;

    reviewLiveFoot.replaceChildren(
      ...solutionChain.map((n, i) => {
        const done = i < reviewStep;
        const active = i === reviewStep;
        const txt = i === 0 ? "起" : `${i}.${ARROW[n.dir!]}${n.pushed ? "推" : ""}`;
        return button(
          txt,
          () => {
            stopReviewAuto();
            applyReviewStep(i);
          },
          `ls-opt-step${done ? " is-done" : ""}${active ? " is-cur" : ""}`,
        );
      }),
    );
    reviewEnterBtnSide.hidden = !isAtGoal;
  };

  /** 渲染「全路径大棋盘」（从起点到终点标出每一步方向与序号，亲手走完通关）。 */
  const renderOptimalBoardView = () => {
    const curNode = solutionChain[walkIdx];
    optBoard.setState(curNode.state, walkIdx === 0);
    const deco = new Map<number, CellDeco>();

    const cellVisits = new Map<number, number[]>();
    for (let i = 0; i < solutionChain.length; i++) {
      const p = solutionChain[i].state.player;
      const arr = cellVisits.get(p) ?? [];
      arr.push(i);
      cellVisits.set(p, arr);
    }

    for (const [cell, visits] of cellVisits) {
      const pickIdx = visits.includes(walkIdx)
        ? walkIdx
        : visits.includes(walkIdx + 1)
          ? walkIdx + 1
          : visits.find((i) => i > walkIdx) ?? visits[visits.length - 1];
      const nextStep = pickIdx + 1 < solutionChain.length ? solutionChain[pickIdx + 1] : null;
      const isDone = pickIdx < walkIdx || phase === "won";
      const isCur = pickIdx === walkIdx && phase !== "won";
      const isNext = pickIdx === walkIdx + 1 && phase !== "won";
      const isEnd = pickIdx === solutionChain.length - 1;

      const label = isEnd
        ? (phase === "won" ? "★ 通关" : `${pickIdx} ★`)
        : pickIdx === 0
          ? `起 ${ARROW[nextStep!.dir!]}`
          : `${pickIdx} ${ARROW[nextStep!.dir!]}${nextStep!.pushed ? "推" : ""}`;

      deco.set(cell, {
        cls: [
          "ls-opt-tile",
          isDone ? "is-walked" : "",
          isCur ? "is-cur" : "",
          isNext ? "is-next-step" : "",
          isEnd ? "is-end" : "",
        ].filter(Boolean).join(" "),
        label,
        title: nextStep
          ? `第 ${pickIdx} 步：从这里向「${DIR_NAME[nextStep.dir!]}${nextStep.pushed ? "推箱" : ""}」前进`
          : "终点：所有箱子精准推入绿色目标格！",
      });
    }

    for (const goalCell of board.goals) {
      if (phase !== "won" && !curNode.state.boxes.includes(goalCell) && !deco.has(goalCell)) {
        deco.set(goalCell, { cls: "ls-opt-goal", label: "箱终点" });
      }
    }
    optBoard.decorate(deco);

    optRibbon.replaceChildren(
      h("span", { class: "ls-opt-ribbon-title" }, `🗺️ 「${levelLabel}」DFS 路线全图（共 ${solutionChain.length - 1} 步）：`),
      ...solutionChain.map((n, i) => {
        const isDone = i < walkIdx || phase === "won";
        const isCur = i === walkIdx && phase !== "won";
        const text = i === 0
          ? "起点"
          : `${i}. ${ARROW[n.dir!]}${DIR_NAME[n.dir!]}${n.pushed ? "推箱" : ""}`;
        return h("span", { class: `ls-opt-step${isDone ? " is-done" : ""}${isCur ? " is-cur" : ""}` }, isDone ? `✓ ${text}` : text);
      }),
    );

    optPad.el.hidden = phase === "won";
    optNextBtn.hidden = phase === "won";

    if (phase === "won") {
      if (cachedBfsSteps === null) {
        const bRes = solve(board, board.initial, "bfs", { maxExpanded: 120000, maxTimeMs: 600 });
        cachedBfsSteps = bRes.status === "solved" ? bRes.path.length : -1;
      }
      if (cachedStrictDfsSteps === null) {
        const dRes = solve(board, board.initial, "dfs", { maxExpanded: 60000, maxTimeMs: 350 });
        cachedStrictDfsSteps = dRes.status === "solved" ? dRes.path.length : -1;
      }
      optSummaryBox.hidden = false;
      optSummaryBox.replaceChildren(
        h("div", { class: "ls-card ls-card--highlight" },
          h("h4", null, `🏆 恭喜通关！「${levelLabel}」DFS 探索总结`),
          h("div", { class: "ls-trio-metrics" },
            h("div", { class: "ls-metric-box ls-metric--dfs" }, h("small", null, "🔦 你刚走出的 DFS 路线"), h("strong", null, `${solutionChain.length - 1} 步`), h("span", null, `栈（后进先出）· 回溯 ${backtracks} 次`)),
            h("div", { class: "ls-metric-box" }, h("small", null, "🤖 严格电脑 DFS 首解"), h("strong", null, cachedStrictDfsSteps > 0 ? `${cachedStrictDfsSteps} 步` : "绕行极深"), h("span", null, "只找第一条可行解，不保证最短")),
            h("div", { class: "ls-metric-box ls-metric--bfs" }, h("small", null, "🌊 下一课 BFS 理论最短"), h("strong", null, cachedBfsSteps > 0 ? `${cachedBfsSteps} 步（最短）` : "—"), h("span", null, "去第 03 课看看队列如何稳锁最短路！")))));
    } else {
      optSummaryBox.hidden = true;
    }
  };

  const sync = () => {
    const inOptimal = phase === "optimal-board" || phase === "won";
    const inReview = phase === "review-solution";
    mergedGrid.hidden = inOptimal;
    optimalStage.hidden = !inOptimal;

    if (inOptimal) {
      renderOptimalBoardView();
      const nextStep = walkIdx + 1 < solutionChain.length ? solutionChain[walkIdx + 1] : null;
      banner.replaceChildren(
        h("span", { class: "ls-badge ls-badge--dfs" }, phase === "won" ? `🎉 ${levelLabel} DFS 通关成功！` : "🌟 DFS 全路径大棋盘 · 请亲手走完"),
        h("strong", null, phase === "won"
          ? `🏆 太棒了！你亲手走完了「${levelLabel}」的 ${solutionChain.length - 1} 步 DFS 通关路线！`
          : `棋盘已从起点到终点标出整条路线方向！请亲手走完这 ${solutionChain.length - 1} 步（第 ${walkIdx} / ${solutionChain.length - 1} 步）`),
        h("p", null, softMessage ?? (phase === "won"
          ? "你已经亲手体验了「压栈深入 → 遇死角弹栈回溯 → 去重避环」的完整 DFS 思维！去第 03 课换 BFS 试试如何保证最短步数吧。"
          : `下一步请按「${ARROW[nextStep!.dir!]} ${DIR_NAME[nextStep!.dir!]}${nextStep!.pushed ? "（推箱）" : ""}」（方向键 / 点击高亮格 / 点下方按钮均可）！`)),
      );
      return;
    }

    const top = stack.length > 0 ? nodes.get(stack[stack.length - 1])! : null;
    const stackSet = new Set(stack);
    const inspected = inspectKey ? nodes.get(inspectKey) ?? null : null;
    const focusNode = inReview
      ? solutionChain[reviewStep]
      : inspected ?? top;
    const activeInteractNode = phase === "explore" ? top : null;

    const treeNodes: BoardTreeNode[] = [...nodes.values()].map((n) => ({
      key: n.key,
      parent: n.parent,
      state: n.state,
      depth: n.depth,
      dir: n.dir,
      pushed: n.pushed,
      deadTitle: n.deadTitle,
      deadDetail: n.deadDetail,
      goal: goalNode?.key === n.key,
      waiting: stackSet.has(n.key),
    }));

    const solAnimKeys = inReview
      ? new Set(solutionChain.slice(0, reviewStep + 1).map((n) => n.key))
      : undefined;
    const solTipKey = inReview ? solutionChain[reviewStep]?.key ?? null : null;

    const highlightPath = new Set(
      inReview
        ? solutionChain.map((n) => n.key)
        : focusNode
          ? trailOf(focusNode.key).map((n) => n.key)
          : [],
    );

    const routeTileMap = (node: BoardTreeNode): ReadonlyMap<number, RouteTileInfo> => {
      const map = new Map<number, RouteTileInfo>();
      const boxSig = node.state.boxes.join(",");
      const nodeTrailSet = new Set(trailOf(node.key).map((x) => x.key));
      for (const n of nodes.values()) {
        if (n.state.boxes.join(",") !== boxSig) continue;
        const prev = map.get(n.state.player);
        if (prev && !nodeTrailSet.has(n.key) && prev.onTrail) continue;
        map.set(n.state.player, {
          depth: n.depth,
          dir: n.dir,
          pushed: n.pushed,
          onTrail: nodeTrailSet.has(n.key),
          waiting: stackSet.has(n.key),
          dead: n.deadTitle !== null,
          justBorn: justBornKeys.has(n.key),
          trailText: formatTrail(n.key),
        });
      }
      return map;
    };

    const openDirs = phase === "explore" && top && !top.deadTitle ? remainingNewDirs(top) : [];
    const mustBack = Boolean(phase === "explore" && top && (top.deadTitle || openDirs.length === 0));

    boardTree.render({
      nodes: treeNodes,
      activeKey: activeInteractNode?.key ?? null,
      focusKey: focusNode?.key ?? null,
      highlightPath,
      justBornKeys,
      justDoneKey,
      openDirs: !strictDone && openDirs.length > 0 ? [openDirs[0]] : openDirs,
      routeTileMap,
      rippleKey: lastRippleKey,
      rippleTone: lastRippleTone,
      botTargets: lastBotTargets,
      solutionAnimKeys: solAnimKeys,
      solutionTipKey: solTipKey,
    });
    lastRippleKey = null;
    lastBotTargets = [];

    if (lastEffects.length > 0) {
      effectBar.hidden = false;
      effectBar.replaceChildren(
        h("span", { class: "ls-effect-label" }, "✨ 这一步的效果："),
        ...lastEffects.map((e) => h("span", { class: `ls-effect-chip ls-effect--${e.tone}` }, e.text)),
      );
    } else {
      effectBar.hidden = true;
    }

    if (phase === "explore" && top && !mustBack) {
      dirHintsBar.hidden = false;
      renderDirHints(top, openDirs);
    } else {
      dirHintsBar.hidden = true;
    }

    // 右侧栏切换：探索期显示单列背包栈；根→终点手动回放期可在「实时对应图 ↔ 栈（倒序解）」间切换！
    const showReviewStack = inReview && reviewSideTab === "stack";
    reviewLiveCard.hidden = !inReview || showReviewStack;
    stackWrap.hidden = inReview && !showReviewStack;
    toBoardBtn.hidden = !inReview;
    stackRevNote.hidden = !showReviewStack;

    if (inReview) {
      const isAtGoal = reviewStep === solutionChain.length - 1;
      reviewBar.hidden = false;
      reviewPrevBtn.disabled = reviewStep === 0;
      reviewNextBtn.disabled = isAtGoal;
      reviewPrevBtnSide.disabled = reviewStep === 0;
      reviewNextBtnSide.disabled = isAtGoal;
      reviewPauseBtn.hidden = !reviewAutoPlaying;
      reviewStepBadge.textContent = reviewAutoPlaying
        ? `⏳ 慢速播放中：第 ${reviewStep} / ${solutionChain.length - 1} 步`
        : `DFS 路径回放：第 ${reviewStep} / ${solutionChain.length - 1} 步${isAtGoal ? "（已达终点 ★）" : ""}`;
      enterOptimalBtn.hidden = !isAtGoal;
      renderReviewLiveBoard();
    } else {
      reviewBar.hidden = true;
    }

    if (focusNode) {
      if (focusNode.deadTitle) {
        deadReasonBox.hidden = false;
        deadReasonBox.replaceChildren(
          h("strong", null, `⚠️ 卡死原因：${focusNode.deadTitle}`),
          h("p", null, focusNode.deadDetail!),
        );
      } else {
        deadReasonBox.hidden = true;
      }
      trailBox.replaceChildren(
        h("small", null, `🧭 ${inReview ? "正在手动追溯 DFS 路线" : inspected ? "正在查看" : "当前栈顶"}（第 ${focusNode.depth} 层）操作路线：`),
        h("strong", null, formatTrail(focusNode.key)),
      );
      stateTag.replaceChildren(
        h("small", null, phase === "idle"
          ? `点击下方「▶ 开始」，亲自用 DFS 探索「${levelLabel}」！`
          : inReview
            ? `🌟 根节点 → 终点手动展示：第 ${reviewStep} / ${solutionChain.length - 1} 步`
            : `栈深 ${stack.length} · 回溯 ${backtracks} 次 · 树上已展开 ${nodes.size} 个棋盘`),
      );
      infoDrop.updateBadge(
        focusNode.deadTitle
          ? `⚠️ ${focusNode.deadTitle.slice(0, 6)}`
          : phase === "idle"
            ? "就绪"
            : inReview
              ? `回放 ${reviewStep}/${solutionChain.length - 1}`
              : `栈深 ${stack.length} · 回溯 ${backtracks}`,
        focusNode.deadTitle ? "warn" : inReview ? "gold" : "normal",
      );
    }

    pack.setShowAll(showReviewStack);
    if (!inReview) {
      pack.sync(stack.map((k, idx) => {
        const n = nodes.get(k)!;
        const isTop = idx === stack.length - 1;
        const dirLabel = n.dir ? `${ARROW[n.dir]}${DIR_NAME[n.dir]}${n.pushed ? "推" : ""}` : "起点";
        return {
          key: n.key,
          state: n.state,
          dead: n.deadTitle !== null,
          label: n.deadTitle ? `死:${n.deadTitle.slice(0, 4)}` : isTop ? `🎯栈顶 · ${dirLabel}` : dirLabel,
          reason: n.deadTitle ? `${n.deadTitle}：${n.deadDetail}` : `人${n.state.player} · 箱${n.state.boxes.join(",")}`,
        };
      }));
      pack.highlightIndex(null);
    } else if (showReviewStack) {
      pack.sync(solutionChain.map((n, idx) => {
        const isTop = idx === solutionChain.length - 1;
        const dirLabel = n.dir ? `${ARROW[n.dir]}${DIR_NAME[n.dir]}${n.pushed ? "推" : ""}` : "起点";
        return {
          key: n.key,
          state: n.state,
          dead: false,
          label: isTop ? `★栈顶终点 · ${dirLabel}` : idx === reviewStep ? `👀当前 · ${dirLabel}` : dirLabel,
          reason: `人${n.state.player} · 箱${n.state.boxes.join(",")}（弹栈第 ${solutionChain.length - idx} 个）`,
        };
      }));
      pack.highlightIndex(reviewStep);
    }

    startBtn.hidden = phase !== "idle";
    backToTopBtn.hidden = phase !== "explore" || !inspected;
    pad.el.hidden = phase !== "explore" || mustBack;
    pad.setRewind(stack.length > 1, mustBack);
    rewindBtn.hidden = !(phase === "explore" && mustBack && stack.length > 1);
    autoCompleteBtn.hidden = true;

    const isReviewAtGoal = inReview && reviewStep === solutionChain.length - 1;
    banner.replaceChildren(
      h("strong", null, phase === "idle"
        ? `点击「▶ 开始」，用 DFS 探索「${levelLabel}」`
        : inReview
          ? isReviewAtGoal
            ? `★ 已达终点（共 ${solutionChain.length - 1} 步），点击按钮进入大棋盘通关`
            : reviewAutoPlaying
              ? `⏳ 慢速演示金色路径（${reviewStep} / ${solutionChain.length - 1}）…`
              : `DFS 路线回放（${reviewStep} / ${solutionChain.length - 1}）`
          : mustBack
            ? (top!.deadTitle
              ? `⚠️ ${top!.deadTitle}，请点击「⏳ 弹栈回溯 (Z)」`
              : "⚠️ 无新路可走，请点击「⏳ 弹栈回溯 (Z)」")
            : !strictDone && openDirs.length > 0
              ? `按 上→下→左→右 优先探索「${ARROW[openDirs[0].dir]} ${DIR_NAME[openDirs[0].dir]}${openDirs[0].pushed ? "推箱" : ""}」`
              : "挑一个未探索方向继续深入，遇死角按 Z 回溯"),
      ...(softMessage ? [h("p", null, softMessage)] : []),
    );
  };

  sync();

  return {
    onKey(e) {
      const k = e.key.toLowerCase();
      if (k === "h") { debugAutoComplete(); return true; }
      if (phase === "review-solution") {
        if (k === "arrowleft" || k === "a") { stepReview(-1); return true; }
        if (k === "arrowright" || k === "d" || k === " ") { stepReview(1); return true; }
        if (k === "r") { resetDfs(); return true; }
        return false;
      }
      if (KEY_TO_DIR[k]) {
        if (phase === "optimal-board") { stepOptimalWalk(KEY_TO_DIR[k]); return true; }
        if (phase === "explore") { handleUserProbe(KEY_TO_DIR[k]); return true; }
      }
      if (k === "z" || k === "backspace") {
        if (phase === "explore") { doRewind(); return true; }
      }
      if (k === " " || k === "enter") {
        if (phase === "idle") { startExplore(); return true; }
        if (phase === "optimal-board") { stepOptimalWalk(); return true; }
        if (phase === "explore") {
          const top = stack.length > 0 ? nodes.get(stack[stack.length - 1])! : null;
          if (top && (top.deadTitle || remainingNewDirs(top).length === 0)) {
            doRewind();
            return true;
          }
        }
      }
      if (k === "r") { resetDfs(); return true; }
      return false;
    },
  };
}

// ============================================================================
// 第 3 课：边玩边学 BFS（入口关卡动态实例 + 焦点/子集/路径放大树 + 单列队列 + 手动根→终点回放 + 全路径大棋盘通关）
//  - 开场简洁「▶ 开始」按钮，点击后从第 0 层开始提示可走与不可走方向（撞墙/推两箱/推箱撞墙/已走过弹窗）
//  - 用户每走一个合法新方向，树上长出对应的新局面棋盘与操作连线并排入右侧单列队列
//  - 树上自动将「当前选中棋盘 + 其拓展子节点 + 当前路径棋盘」放大，其余节点适当缩小
//  - 找到最短解后，由用户自己点击「下一步 / 上一步」从根节点一步步实时展示到终点；到达终点后才显示按钮进入全路径最优解大棋盘通关！
// ============================================================================
interface BfsUserNode {
  key: string;
  state: State;
  depth: number;
  parent: string | null;
  dir: Direction | null;
  pushed: boolean;
  deadTitle: string | null;
  deadDetail: string | null;
  probedDirs: Set<Direction>;
}

type BfsPhase = "idle" | "explore" | "review-solution" | "optimal-board" | "won";

export function mountBfsLesson(ctx: LessonCtx): LessonInstance {
  const board = ctx.entryLevel.board;
  const levelLabel = ctx.entryLevel.shortName;
  const dead = deadSquares(board);

  let phase: BfsPhase = "idle";
  let nodes = new Map<string, BfsUserNode>();
  let queue: string[] = [];
  let expandedCount = 0;
  let goalNode: BfsUserNode | null = null;
  let solutionChain: BfsUserNode[] = [];
  let reviewStep = 0;
  let lastReviewBoardStep = -1;
  let reviewAutoTimer = 0;
  let reviewAutoPlaying = false;
  let firstAutoPlayed = false;
  let walkIdx = 0;
  let queueQuizShown = false;
  let queueQuizSolved = false;
  let softMessage: string | null = null;
  let lastRippleKey: string | null = null;
  let lastRippleTone: "blue" | "gold" = "blue";
  let lastBotTargets: { from: number; to: number }[] = [];
  let justBornKeys = new Set<string>();
  let justDoneKey: string | null = null;
  let inspectKey: string | null = null;
  let lastEffects: { tone: "blue" | "green" | "gold" | "red"; text: string }[] = [];
  let cachedDfsSteps: number | null = null;
  let sealedMaxDepth = -1;
  let lastSealMsg: string | null = null;

  /** 预计算真实 BFS 每层的全部局面数（上限 4000 态，<3ms），用于封层账本与一键补全后的准确展示。 */
  const trueLayerCounts = (() => {
    const counts = new Map<number, number>([[0, 1]]);
    const seen = new Set<string>([stateKey(board.initial)]);
    const q: { state: State; depth: number }[] = [{ state: board.initial, depth: 0 }];
    let head = 0;
    let goalDepth = Infinity;
    while (head < q.length && seen.size < 4000) {
      const cur = q[head++];
      if (cur.depth >= goalDepth) break;
      for (const dir of ORDER) {
        const m = move(board, cur.state, dir);
        if (!m) continue;
        const k = stateKey(m.state);
        if (seen.has(k)) continue;
        seen.add(k);
        const nd = cur.depth + 1;
        counts.set(nd, (counts.get(nd) ?? 0) + 1);
        if (isWon(board, m.state)) {
          goalDepth = Math.min(goalDepth, nd);
        } else if (!dead.has(m.state.boxes[0]) || m.state.boxes.length > 1) {
          q.push({ state: m.state, depth: nd });
        }
      }
    }
    return counts;
  })();

  const stopReviewAuto = () => {
    if (reviewAutoTimer) { window.clearTimeout(reviewAutoTimer); reviewAutoTimer = 0; }
    reviewAutoPlaying = false;
  };

  const initRoot = () => {
    stopReviewAuto();
    firstAutoPlayed = false;
    nodes = new Map();
    const startKey = stateKey(board.initial);
    nodes.set(startKey, {
      key: startKey,
      state: board.initial,
      depth: 0,
      parent: null,
      dir: null,
      pushed: false,
      deadTitle: null,
      deadDetail: null,
      probedDirs: new Set(),
    });
    queue = [startKey];
    phase = "idle";
    expandedCount = 0;
    goalNode = null;
    solutionChain = [];
    reviewStep = 0;
    walkIdx = 0;
    softMessage = null;
    lastRippleKey = null;
    lastBotTargets = [];
    justBornKeys = new Set();
    justDoneKey = null;
    inspectKey = null;
    lastEffects = [];
    sealedMaxDepth = -1;
    lastSealMsg = null;
  };
  initRoot();

  const trailOf = (key: string): BfsUserNode[] => {
    const out: BfsUserNode[] = [];
    for (let k: string | null = key; k !== null; k = nodes.get(k)?.parent ?? null) {
      const n = nodes.get(k);
      if (n) out.push(n);
    }
    return out.reverse();
  };

  const formatTrail = (key: string): string => {
    const chain = trailOf(key);
    if (chain.length <= 1) return "起点";
    return "起点 → " + chain.slice(1).map((n) => `${ARROW[n.dir!]}${DIR_NAME[n.dir!]}${n.pushed ? "推箱" : ""}`).join(" → ");
  };

  /** 当前队首还剩下哪些「尚未发现的新局面」方向。 */
  const remainingNewDirs = (node: BfsUserNode): { dir: Direction; cell: number; pushed: boolean }[] => {
    if (node.deadTitle) return [];
    const out: { dir: Direction; cell: number; pushed: boolean }[] = [];
    for (const dir of ORDER) {
      const m = move(board, node.state, dir);
      if (!m) continue;
      if (!nodes.has(stateKey(m.state))) out.push({ dir, cell: m.state.player, pushed: m.pushed });
    }
    return out;
  };

  const banner = h("div", { class: "ls-narrator ls-narrator--bfs" });
  const layerLedger = h("div", { class: "ls-layer-ledger", hidden: true });
  const quizHost = h("div");

  // 视图 A：树与右侧栏（探索时为单列队列；根→终点手动回放时实时展示当前步对应棋盘图！）
  const mergedGrid = h("div", { class: "ls-bfs-merged" });
  const mainPanel = h("div", { class: "ls-panel ls-bfs-tree-panel" });
  const sidePanel = h("div", { class: "ls-panel ls-bfs-side-panel" });
  mergedGrid.append(mainPanel, sidePanel);

  const boardTree = new BoardSearchTree(mainPanel, board, dead, { mode: "bfs", fullscreenTarget: mergedGrid });
  const effectBar = h("div", { class: "ls-effect-bar", hidden: true });
  const dirHintsBar = h("div", { class: "ls-dir-hints", hidden: true });
  const deadReasonBox = h("div", { class: "ls-dead-reason", hidden: true });
  const trailBox = h("div", { class: "ls-trail-box" });
  const stateTag = h("div", { class: "ls-fingerprint ls-fingerprint--sm" });
  const infoDrop = createTreeInfoDropdown(boardTree.overlayHost, { effectBar, deadReasonBox, trailBox, stateTag });
  ctx.onDestroy(() => {
    stopReviewAuto();
    infoDrop.destroy();
    boardTree.destroy();
    clearAllFlyCards();
  });

  // 简洁的「▶ 开始」按钮 + 手动探索 / 手动根→终点回放控件
  const startBtn = button("▶ 开始", () => startExplore(), "q-btn q-btn--blue ls-start-btn");
  const pad = makeMovePad((d) => handleUserProbe(d));
  pad.el.hidden = true;
  const backToFrontBtn = button("🎯 回到队首", () => { inspectKey = null; sfx("click"); sync(); }, "q-btn q-btn--gold");
  backToFrontBtn.hidden = true;
  const skipDeadBtn = button("✂️ 剪枝跳过 →", () => finishCurrentFront(), "q-btn q-btn--gold");
  skipDeadBtn.hidden = true;
  const doneFrontBtn = button("✓ 下一队首 →", () => finishCurrentFront(), "q-btn q-btn--blue");
  doneFrontBtn.hidden = true;
  const autoCompleteBtn = button("⚡ 补全到最短解 →", () => autoCompleteToGoal(), "q-btn q-btn--gold");
  autoCompleteBtn.hidden = true;

  // 根节点 → 最短解 逐帧回放控件
  const reviewBar = h("div", { class: "ls-review-bar", hidden: true });
  const reviewPrevBtn = button("⬅ 上一步", () => stepReview(-1), "q-btn q-btn--ghost");
  const reviewStepBadge = h("span", { class: "ls-review-badge" });
  const reviewNextBtn = button("下一步 ➡", () => stepReview(1), "q-btn q-btn--gold");
  const reviewPauseBtn = button("⏸ 暂停", () => { stopReviewAuto(); sfx("click"); sync(); }, "q-btn q-btn--ghost");
  reviewPauseBtn.hidden = true;
  const enterOptimalBtn = button("🎯 进入最优解大棋盘通关 →", () => enterOptimalBoard(), "q-btn q-btn--green ls-enter-opt-btn");
  enterOptimalBtn.hidden = true;
  reviewBar.append(reviewPrevBtn, reviewStepBadge, reviewNextBtn, reviewPauseBtn, enterOptimalBtn);

  const resetBtn = button("↻ 重开", () => resetBfs(), "q-btn q-btn--ghost");

  const controlStrip = h("div", { class: "ls-bfs-controls ls-bfs-controls--compact" },
    dirHintsBar,
    reviewBar,
    h("div", { class: "ls-pad-wrap" }, startBtn, pad.el, backToFrontBtn, skipDeadBtn, doneFrontBtn, autoCompleteBtn, resetBtn));
  mainPanel.append(controlStrip);

  // 右侧栏 A：单列候车区队列（一行只放一个局面）
  const queueWrap = h("div", { class: "ls-side-queue-wrap" },
    h("h4", { class: "ls-panel-title" }, "队列 · 先进先出"));
  // 右侧栏 B：找到最短解后，用户点上一步/下一步时实时联动展示当前步骤对应的完整棋盘图！
  const reviewLiveCard = h("div", { class: "ls-review-live", hidden: true });
  const reviewLiveTitle = h("h4", { class: "ls-panel-title" }, "🌟 最短路径实时对应图");
  const reviewLiveStepDesc = h("p", { class: "ls-review-desc" });
  const reviewBoardHost = h("div", { class: "ls-review-board-wrap" });
  const reviewTileSize = `clamp(34px, ${Math.max(3.6, Math.min(5.2, 32 / Math.max(board.width, board.height))).toFixed(1)}vw, ${Math.max(36, Math.min(52, Math.floor(290 / Math.max(board.width, board.height))))}px)`;
  const reviewBoard = new QuestBoard(reviewBoardHost, board, { tile: reviewTileSize, enable3D: true, height3D: 250 });
  const reviewLiveFoot = h("div", { class: "ls-review-live-foot" });
  const reviewPrevBtnSide = button("⬅ 上一步", () => stepReview(-1), "q-btn q-btn--ghost");
  const reviewNextBtnSide = button("下一步 ➡", () => stepReview(1), "q-btn q-btn--gold");
  const reviewSideNav = h("div", { class: "ls-review-side-nav" }, reviewPrevBtnSide, reviewNextBtnSide);
  const reviewEnterBtnSide = button("🎯 进入全路径最优解大棋盘通关 →", () => enterOptimalBoard(), "q-btn q-btn--green ls-enter-opt-btn");
  reviewEnterBtnSide.hidden = true;
  reviewLiveCard.append(reviewLiveTitle, reviewLiveStepDesc, reviewBoardHost, reviewSideNav, reviewLiveFoot, reviewEnterBtnSide);

  sidePanel.append(reviewLiveCard, queueWrap);

  // 视图 B：用户点击按钮后进入「从起点到终点标明路径方向的大棋盘」，亲手走一遍最优解通关！
  const optimalStage = h("section", { class: "ls-panel ls-optimal-stage", hidden: true });
  const optRibbon = h("div", { class: "ls-opt-ribbon" });
  const optBoardHost = h("div", { class: "ls-opt-board-wrap" });
  const optTileSize = `clamp(44px, ${Math.max(5.0, Math.min(7.2, 46 / Math.max(board.width, board.height))).toFixed(1)}vw, ${Math.max(52, Math.min(78, Math.floor(470 / Math.max(board.width, board.height))))}px)`;
  const optBoard = new QuestBoard(optBoardHost, board, { tile: optTileSize, enable3D: true, height3D: 430 });
  ctx.onDestroy(() => {
    reviewBoard.destroy();
    optBoard.destroy();
  });
  const optPad = makeMovePad((d) => stepOptimalWalk(d));
  const optNextBtn = button("👣 沿着箭头走下一步", () => stepOptimalWalk(), "q-btn q-btn--green");
  const optReplayTreeBtn = button("🌳 回到搜索树逐步回看", () => enterReviewSolution(0), "q-btn q-btn--ghost");
  const optRestartWalkBtn = button("↻ 再走一遍最优解", () => { walkIdx = 0; phase = "optimal-board"; sfx("click"); sync(); }, "q-btn q-btn--ghost");
  const optSummaryBox = h("div", { class: "ls-opt-summary", hidden: true });

  optimalStage.append(
    optRibbon,
    optBoardHost,
    h("div", { class: "ls-pad-wrap" }, optPad.el, optNextBtn, optReplayTreeBtn, optRestartWalkBtn),
    optSummaryBox,
  );

  optBoard.onCellClick((cell) => {
    if (phase !== "optimal-board" || walkIdx >= solutionChain.length - 1) return;
    const d = dirBetween(board, solutionChain[walkIdx].state.player, cell);
    if (d) stepOptimalWalk(d);
  });

  const checkNonFrontClick = (clickedKey: string) => {
    if (phase === "idle") {
      sfx("soft");
      softMessage = `请先点击「▶ 开始」按钮，开启「${levelLabel}」的逐方向探索！`;
      sync();
      return;
    }
    if (phase !== "explore") return;
    const frontKey = queue[0];
    if (clickedKey !== frontKey) {
      const front = nodes.get(frontKey)!;
      const picked = nodes.get(clickedKey);
      sfx("soft");
      dock.mark(clickedKey, "is-wrong");
      dock.glow(true);
      window.setTimeout(() => { dock.clearMarks("is-wrong"); dock.glow(false); }, 900);
      softMessage = picked && picked.depth > front.depth
        ? `🛑 软强制提示：候车区必须严格遵守「先进先出」！排在最前面的【第 ${front.depth} 层队首】还没探索完，跳过它先探第 ${picked.depth} 层会打乱波纹顺序哦。`
        : "🛑 软强制提示：请先用方向键或点击可走方向，把当前亮金框的「队首棋盘」探索完！";
      sync();
    } else {
      const front = nodes.get(frontKey)!;
      if (front.deadTitle || remainingNewDirs(front).length === 0) finishCurrentFront();
      else {
        sfx("click");
        boardTree.focusActive(true);
        softMessage = "这就是当前队首棋盘！请按方向键、点棋盘相邻格，或点下方方向按钮逐个试探！";
        sync();
      }
    }
  };

  const queueCell = Math.max(5, Math.min(8, Math.floor(48 / Math.max(board.width, board.height))));
  const dock = new QueueDock(queueWrap, board, {
    cell: queueCell,
    title: "BFS 候车区",
    draggable: false,
    showDispatchBtn: false,
    onDispatch: checkNonFrontClick,
  });

  boardTree.onProbeCell = (nodeKey, cell) => {
    if (phase === "idle") { startExplore(); return; }
    if (phase !== "explore") return;
    if (nodeKey !== queue[0]) {
      checkNonFrontClick(nodeKey);
      return;
    }
    const front = nodes.get(nodeKey)!;
    const d = dirBetween(board, front.state.player, cell);
    if (d) handleUserProbe(d);
    else if (cell === front.state.player && (front.deadTitle || remainingNewDirs(front).length === 0)) {
      finishCurrentFront();
    }
  };

  boardTree.onSelectNode = (node) => {
    if (phase === "idle") { startExplore(); return; }
    if (phase === "review-solution") {
      const idx = solutionChain.findIndex((s) => s.key === node.key);
      if (idx >= 0) {
        stopReviewAuto();
        applyReviewStep(idx);
      }
      return;
    }
    if (phase !== "explore") return;
    if (node.key === queue[0]) {
      inspectKey = null;
      const front = nodes.get(node.key)!;
      if (front.deadTitle || remainingNewDirs(front).length === 0) finishCurrentFront();
      else sync();
      return;
    }
    inspectKey = node.key;
    sfx("click");
    lastEffects = [
      { tone: "gold", text: `👀 已放大「第 ${node.depth} 层」选中棋盘、其拓展子节点及 0→${node.depth} 层当前路径` },
      ...(node.deadTitle
        ? [{ tone: "red" as const, text: `⚠️ ${node.deadTitle}` }]
        : queue.includes(node.key)
          ? [{ tone: "blue" as const, text: "ℹ️ 仍在排队中：按先进先出顺序，先探完当前队首才会轮到它" }]
          : [{ tone: "green" as const, text: "✓ 已探索完的历史节点" }]),
    ];
    sync();
  };

  const foot = h("div", { class: "ls-foot" },
    h("div", { class: "ls-inline-actions" },
      codePeekBtn("查看 BFS 代码", "广度优先搜索（BFS）核心逻辑", BFS_CODE, "和 DFS 几乎只有一行差别：把「栈.pop()」换成「队列.shift()」！")),
    ctx.hasNext
      ? button("第 04 课：一关→二关（单箱拓展到双箱） →", () => { ctx.onComplete(); ctx.goNext(); }, "q-btn q-btn--primary")
      : button("🧭 完成本关学习，返回探索模式", () => { ctx.onComplete(); ctx.onBackToGame(); }, "q-btn q-btn--primary"));

  ctx.stage.append(banner, quizHost, mergedGrid, optimalStage, layerLedger, foot);

  const maybeShowQueueQuiz = () => {
    if (queueQuizShown || expandedCount < 3) return;
    queueQuizShown = true;
    quizHost.replaceChildren(quizBox({
      eyebrow: "边玩边思考 · 发现队列与最短路的秘密",
      question: "每长出的新棋盘节点都排到候车区队尾；为了让「近的一层全探完再进远一层」，每次必须先展开队列里的哪一个？",
      choices: [
        { id: "rear", label: "刚刚排进队尾的那一张", reply: "先探最后进来的，就会一路扎向深处变成 DFS 啦！想想食堂排队谁先打饭？" },
        { id: "front", label: "排在最前面、最早进队的队首（先进先出）", correct: true, reply: "完全正确！这种「先进先出」的队伍叫【队列（Queue）】——它保证第 k 层全探完才进第 k+1 层，所以首次命中必是最短步数！" },
      ],
      onCorrect: () => {
        queueQuizSolved = true;
        dock.setTitle("BFS 队列 · 先进先出 ✓");
        sync();
      },
    }));
  };

  /** 点击「▶ 开始」：激活第 0 层起点，标出可走方向与限制提示，由用户亲自走每一个合法方向！ */
  const startExplore = () => {
    if (phase !== "idle") return;
    phase = "explore";
    softMessage = null;
    inspectKey = null;
    lastRippleKey = queue[0];
    lastRippleTone = "blue";
    lastBotTargets = [];
    sfx("ripple");
    lastEffects = [
      { tone: "blue", text: `🌊 「${levelLabel}」第 0 层起点已就绪！请逐个试探可以走的方向（每走一个合法方向，就会长出一个新局面并入队列）` },
    ];
    sync();
  };

  /** 用户试图走向一个「已探索过」的局面时，弹出提示窗明确阻止！若本局面已无未探方向，确认后直接进入下一种情况。 */
  const showVisitedBlockModal = (dir: Direction, existing: BfsUserNode, noMoreNew: boolean) => {
    sfx("bump");
    const m = modal([
      h("div", { class: "ls-visited-modal" },
        miniMap(board, existing.state, { cell: 9, dead: existing.deadTitle !== null }),
        h("div", { class: "ls-visited-copy" },
          h("p", null, `你刚刚尝试向「${ARROW[dir]} ${DIR_NAME[dir]}」移动，到达【人物 ${existing.state.player} 号格 · 箱子 ${existing.state.boxes.join(",")} 号格】。`),
          h("p", { class: "ls-visited-hl" }, `这个局面早在树上的「第 ${existing.depth} 层」就已经走过了！`),
          h("p", { class: "ls-visited-trail" }, `已有最短到达路线（${existing.depth} 步）：${formatTrail(existing.key)}`),
          h("p", { class: "q-side-note" }, noMoreNew
            ? "当前局面四周能走出的情况都已探索过，点击确认即可出队进入队列里的下一种情况！"
            : "重复走回已经探索过的局面不仅浪费步数，还可能覆盖更短的步数记录——因此 BFS 直接阻止并去重跳过！"))),
    ], { title: "↺ 这个局面已经走过了 · 已阻止重复进入", className: "q-modal--visited" });
    if (noMoreNew) {
      m.foot.append(button("确认，进入下一种情况 →", () => {
        m.close();
        finishCurrentFront();
      }, "q-btn q-btn--primary"));
    } else {
      m.foot.append(button("明白了，试探其他方向", () => m.close(), "q-btn q-btn--primary"));
    }
  };

  /** 检查刚出队的旧层是否已经 100% 清空，触发「封层盖章」时刻！ */
  const checkLayerSeal = (oldDepth: number): boolean => {
    const nextDepth = queue[0] ? nodes.get(queue[0])!.depth : oldDepth + 1;
    if (nextDepth > oldDepth && oldDepth > sealedMaxDepth) {
      sealedMaxDepth = oldDepth;
      let count = 0;
      for (const n of nodes.values()) if (n.depth === oldDepth) count++;
      lastSealMsg = `🔒 第 ${oldDepth} 层封层！所有 ${oldDepth} 步局面（${count} 种）均无解 → 正式进入第 ${nextDepth} 层`;
      sfx("achieve");
      return true;
    }
    return false;
  };

  /** 渲染顶部「按步数排除进度条（封层账本）」，直观证明为何首次命中必是最短解。 */
  const renderLayerLedger = () => {
    if (phase === "idle") {
      layerLedger.hidden = true;
      return;
    }
    layerLedger.hidden = false;
    const isSolved = phase === "review-solution" || phase === "optimal-board" || phase === "won";
    const goalDepth = solutionChain.length > 0 ? solutionChain.length - 1 : -1;
    const front = queue[0] ? nodes.get(queue[0]) ?? null : null;
    const frontDepth = front?.depth ?? -1;

    const discoveredByDepth = new Map<number, number>();
    const waitingByDepth = new Map<number, number>();
    let maxDepth = 0;
    for (const n of nodes.values()) {
      discoveredByDepth.set(n.depth, (discoveredByDepth.get(n.depth) ?? 0) + 1);
      if (n.depth > maxDepth) maxDepth = n.depth;
    }
    for (const k of queue) {
      const n = nodes.get(k);
      if (n) waitingByDepth.set(n.depth, (waitingByDepth.get(n.depth) ?? 0) + 1);
    }
    if (isSolved && goalDepth > maxDepth) maxDepth = goalDepth;

    const pills: HTMLElement[] = [];
    for (let d = 0; d <= maxDepth; d++) {
      if (isSolved && d > goalDepth) break;
      const disc = discoveredByDepth.get(d) ?? 0;
      const wait = waitingByDepth.get(d) ?? 0;
      const checked = Math.max(0, disc - wait);
      const trueTotal = trueLayerCounts.get(d);
      const shownTotal = Math.max(disc, trueTotal ?? disc);

      if (isSolved && d === goalDepth) {
        pills.push(h("span", { class: "ls-ledger-pill is-goal" }, `★ ${d}步 · 首次命中`));
      } else if ((isSolved && d < goalDepth) || (!isSolved && frontDepth > d)) {
        const cnt = isSolved ? shownTotal : disc;
        pills.push(h("span", { class: "ls-ledger-pill is-sealed", title: `第 ${d} 层的全部 ${cnt} 种走法已排查完毕，无一通关` }, `✓ ${d}步 · ${cnt}全查无解`));
      } else if (!isSolved && d === frontDepth) {
        pills.push(h("span", { class: "ls-ledger-pill is-active" }, `🌊 ${d}步 · 查 ${checked}/${disc}`));
      } else {
        pills.push(h("span", { class: "ls-ledger-pill is-queued" }, `🔒 ${d}步 · 排 ${wait}个`));
      }
    }

    const showToast = phase === "explore" && lastSealMsg;
    const solvedNote = isSolved && goalDepth >= 1
      ? `🏆 0~${goalDepth - 1}步全排除无解 → ${goalDepth}步必最短`
      : null;

    layerLedger.replaceChildren(
      h("div", { class: "ls-ledger-row" },
        h("span", { class: "ls-ledger-title" }, "📋 按步排除账本"),
        h("div", { class: "ls-ledger-pills" }, ...pills),
        ...(showToast ? [h("span", { class: "ls-seal-inline" }, lastSealMsg!)] : []),
        ...(solvedNote ? [h("span", { class: "ls-seal-inline is-solved" }, solvedNote)] : [])),
    );
  };

  const finishCurrentFront = () => {
    if (phase !== "explore" || queue.length === 0) return;
    const oldKey = queue[0];
    const oldNode = nodes.get(oldKey)!;
    // 出队动画起点：在出队前先记录右侧队首卡片的屏幕位置
    const outFromRect = dock.getCardRect(oldKey);
    queue.shift();
    expandedCount++;
    const sealed = checkLayerSeal(oldNode.depth);
    softMessage = null;
    inspectKey = null;
    justBornKeys = new Set();
    justDoneKey = oldKey;
    lastRippleKey = queue[0] ?? null;
    lastRippleTone = "blue";
    lastBotTargets = [];
    const nextNode = queue[0] ? nodes.get(queue[0]) : null;
    lastEffects = [
      oldNode.deadTitle
        ? { tone: "red", text: `✂️ 队首卡死节点（${oldNode.deadTitle}）出队剪枝，飞回搜索树标注` }
        : { tone: "green", text: `🚀 第 ${oldNode.depth} 层队首（人${oldNode.state.player}·箱${oldNode.state.boxes.join(",")}）已探完出队` },
      ...(sealed && lastSealMsg
        ? [{ tone: "gold" as const, text: lastSealMsg }]
        : nextNode
          ? [{ tone: "gold" as const, text: `🎯 队列前进！焦点切换到下一队首：第 ${nextNode.depth} 层（人${nextNode.state.player}·箱${nextNode.state.boxes.join(",")}）` }]
          : []),
    ];
    if (!sealed) sfx("pop");
    maybeShowQueueQuiz();
    sync();
    if (outFromRect) {
      requestAnimationFrame(() => {
        const toRect = boardTree.getNodeRect(oldKey);
        if (toRect) {
          flyStateCard({
            board,
            state: oldNode.state,
            fromRect: outFromRect,
            toRect,
            badge: oldNode.deadTitle ? "✂️ 死锁出队" : "🚀 队首出队",
            tone: "bfs-out",
            dead: oldNode.deadTitle !== null,
            onLand: () => boardTree.pulseNode(oldKey),
          });
        }
      });
    }
  };

  const applyReviewStep = (idx: number) => {
    reviewStep = Math.max(0, Math.min(solutionChain.length - 1, idx));
    const cur = solutionChain[reviewStep];
    lastRippleKey = null;
    lastBotTargets = [];
    sfx(reviewStep === solutionChain.length - 1 ? "win" : "step");
    lastEffects = [
      {
        tone: reviewStep === solutionChain.length - 1 ? "green" : "gold",
        text: reviewStep === 0
          ? "起点（第 0 步）"
          : reviewStep === solutionChain.length - 1
            ? `★ 到达终点（第 ${reviewStep} / ${solutionChain.length - 1} 步）`
            : `第 ${reviewStep} / ${solutionChain.length - 1} 步：${ARROW[cur.dir!]} 向${DIR_NAME[cur.dir!]}${cur.pushed ? "推箱" : ""}`,
      },
    ];
    sync();
  };

  /** 进入「根节点 → 最短解」展示阶段：首次到达最优解时先慢速自动播放一遍（每步 ~1.35s），播完停在终点并保持手动上一步/下一步！ */
  const enterReviewSolution = (startIdx = 0, autoPlayOnce = false) => {
    if (!solutionChain.length) return;
    stopReviewAuto();
    phase = "review-solution";
    reviewStep = Math.max(0, Math.min(solutionChain.length - 1, startIdx));
    inspectKey = null;
    justBornKeys = new Set();
    justDoneKey = null;
    softMessage = null;
    lastRippleKey = null;
    lastBotTargets = [];
    lastReviewBoardStep = -1;
    const cur = solutionChain[reviewStep];
    const shouldAuto = autoPlayOnce && !firstAutoPlayed && reviewStep < solutionChain.length - 1;
    if (shouldAuto) {
      firstAutoPlayed = true;
      reviewAutoPlaying = true;
    }
    lastEffects = [
      {
        tone: "gold",
        text: shouldAuto
          ? `🌟 找到最短解（共 ${solutionChain.length - 1} 步）！正在慢速播放根节点 → 终点的金色路径动画（随时可点上一步/下一步接管）…`
          : reviewStep === 0
            ? `🌟 找到最短解（共 ${solutionChain.length - 1} 步）！请点「下一步 ➡」从根节点亲自一步步查看到终点`
            : `🌟 第 ${reviewStep} / ${solutionChain.length - 1} 步：${ARROW[cur.dir!]} 向${DIR_NAME[cur.dir!]}${cur.pushed ? "推箱" : ""} → 人${cur.state.player}·箱${cur.state.boxes.join(",")}`,
      },
    ];
    sync();

    if (shouldAuto) {
      const stepDelay = solutionChain.length <= 9 ? 1350 : solutionChain.length <= 17 ? 1150 : 950;
      const tick = () => {
        if (phase !== "review-solution" || !reviewAutoPlaying) return;
        const nextIdx = reviewStep + 1;
        if (nextIdx >= solutionChain.length - 1) {
          stopReviewAuto();
          applyReviewStep(solutionChain.length - 1);
          return;
        }
        applyReviewStep(nextIdx);
        reviewAutoTimer = window.setTimeout(tick, stepDelay);
      };
      reviewAutoTimer = window.setTimeout(tick, stepDelay);
    }
  };

  const stepReview = (delta: -1 | 1) => {
    if (phase !== "review-solution") return;
    stopReviewAuto();
    const nextIdx = Math.max(0, Math.min(solutionChain.length - 1, reviewStep + delta));
    if (nextIdx === reviewStep) { sync(); return; }
    applyReviewStep(nextIdx);
  };

  /** 深层/非第一关入口：用户已体验手动探索后，可一键将真实 BFS 最短路径补全到搜索树并进入手动逐步回放。 */
  const autoCompleteToGoal = () => {
    if (phase !== "explore") return;
    const res = solve(board, board.initial, "bfs", { maxExpanded: 120000, maxTimeMs: 3000 });
    if (res.status !== "solved" || res.path.length === 0) {
      softMessage = "当前关卡状态空间较大，暂时无法瞬间补全，请继续手动探索或切回第一关体验。";
      sync();
      return;
    }
    let curState = board.initial;
    let parentKey = stateKey(curState);
    let lastNode = nodes.get(parentKey)!;
    for (let i = 0; i < res.path.length; i++) {
      const dir = res.path[i];
      const m = move(board, curState, dir);
      if (!m) break;
      const k = stateKey(m.state);
      let existing = nodes.get(k);
      if (!existing) {
        existing = {
          key: k,
          state: m.state,
          depth: i + 1,
          parent: parentKey,
          dir,
          pushed: m.pushed,
          deadTitle: null,
          deadDetail: null,
          probedDirs: new Set(),
        };
        nodes.set(k, existing);
      }
      curState = m.state;
      parentKey = k;
      lastNode = existing;
    }
    goalNode = lastNode;
    solutionChain = trailOf(lastNode.key);
    sfx("good");
    enterReviewSolution(0, true);
  };

  /** 用户点击终点按钮后：整个界面变成一个带最优路径方向、从起点到终点标明路径的大棋盘，让用户亲手走一遍！ */
  const enterOptimalBoard = () => {
    stopReviewAuto();
    boardTree.setFullscreen(false);
    clearAllFlyCards();
    phase = "optimal-board";
    walkIdx = 0;
    softMessage = null;
    sfx("good");
    sync();
  };

  const debugAutoComplete = () => {
    if (phase === "idle") phase = "explore";
    if (phase !== "explore") return;
    infoDrop.close();
    clearAllFlyCards();

    const MAX_TREE_NODES = 600;
    while (queue.length > 0 && nodes.size < MAX_TREE_NODES) {
      const frontKey = queue[0];
      const front = nodes.get(frontKey)!;
      if (!front.deadTitle) {
        for (const dir of ORDER) {
          front.probedDirs.add(dir);
          const m = move(board, front.state, dir);
          if (!m) continue;
          const nextKey = stateKey(m.state);
          if (nodes.has(nextKey)) continue;

          const deadInfo = explainDeadlock(board, m.state, dead);
          const child: BfsUserNode = {
            key: nextKey,
            state: m.state,
            depth: front.depth + 1,
            parent: front.key,
            dir,
            pushed: m.pushed,
            deadTitle: deadInfo?.title ?? null,
            deadDetail: deadInfo?.detail ?? null,
            probedDirs: new Set(),
          };
          nodes.set(nextKey, child);
          queue.push(nextKey);

          if (isWon(board, m.state)) {
            goalNode = child;
            solutionChain = trailOf(child.key);
            sfx("good");
            enterReviewSolution(0, true);
            return;
          }
          if (nodes.size >= MAX_TREE_NODES) break;
        }
      }
      queue.shift();
      expandedCount++;
    }

    // 超大随机关超过上限时，保留已展开的全部探索节点并补全剩余最短路
    autoCompleteToGoal();
  };

  const handleUserProbe = (dir: Direction) => {
    if (phase === "optimal-board") {
      stepOptimalWalk(dir);
      return;
    }
    if (phase === "idle") {
      sfx("soft");
      softMessage = "请先点击「▶ 开始」按钮！";
      sync();
      return;
    }
    if (phase !== "explore" || queue.length === 0) return;

    if (inspectKey && inspectKey !== queue[0]) {
      inspectKey = null;
      sfx("click");
      softMessage = "🎯 已为你定位回「当前队首棋盘」，再按一次方向键即可开始探索！";
      sync();
      return;
    }

    const front = nodes.get(queue[0])!;
    if (front.deadTitle) {
      sfx("soft");
      softMessage = `🛑 当前队首棋盘已卡死（${front.deadTitle}），继续移动毫无意义！请点下方「✂️ 剪枝跳过」切到下一位队首。`;
      sync();
      return;
    }

    front.probedDirs.add(dir);
    const block = diagnoseMoveBlock(board, front.state, dir);
    if (block) {
      sfx("bump");
      lastEffects = [{ tone: "red", text: block.detail }];
      softMessage = block.detail;
      sync();
      return;
    }

    const m = move(board, front.state, dir)!;
    const nextKey = stateKey(m.state);
    const existing = nodes.get(nextKey);
    if (existing) {
      const noMoreNew = remainingNewDirs(front).length === 0;
      lastEffects = [{ tone: "gold", text: `↺ 阻止重复：向「${ARROW[dir]}${DIR_NAME[dir]}」到达的局面在第 ${existing.depth} 层已经走过了！` }];
      showVisitedBlockModal(dir, existing, noMoreNew);
      sync();
      return;
    }

    // 合法的新方向 → 在树上展示这一种新局面 + 水波动画 + 入队列！
    softMessage = null;
    const deadInfo = explainDeadlock(board, m.state, dead);
    const won = isWon(board, m.state);
    const child: BfsUserNode = {
      key: nextKey,
      state: m.state,
      depth: front.depth + 1,
      parent: front.key,
      dir,
      pushed: m.pushed,
      deadTitle: deadInfo?.title ?? null,
      deadDetail: deadInfo?.detail ?? null,
      probedDirs: new Set(),
    };
    nodes.set(nextKey, child);
    queue.push(nextKey);
    justBornKeys = new Set([nextKey]);
    justDoneKey = null;
    lastRippleKey = won ? child.key : front.key;
    lastRippleTone = won ? "gold" : "blue";
    lastBotTargets = [{ from: front.state.player, to: m.state.player }];
    sfx(won ? "good" : deadInfo ? "dead" : "ripple");

    if (won) {
      goalNode = child;
      solutionChain = trailOf(child.key);
      // 首次到达最优解先慢速播放一遍金色路径动画，播完停在终点并保持手动上一步/下一步！
      enterReviewSolution(0, true);
      return;
    }

    const effects: typeof lastEffects = [
      { tone: "blue", text: `🌊 从第 ${front.depth} 层向「${ARROW[dir]}${DIR_NAME[dir]}${m.pushed ? "推箱" : ""}」发出水波` },
      deadInfo
        ? { tone: "red", text: `⚠️ 长出第 ${child.depth} 层新棋盘但已卡死（${deadInfo.title}），已标红叉并入队列` }
        : { tone: "green", text: `➕ 展示新局面：第 ${child.depth} 层（人${child.state.player}·箱${child.state.boxes.join(",")}）已入队尾` },
    ];

    if (deadInfo) {
      softMessage = `⚠️ 展示了新局面但已卡死（${deadInfo.title}）：${deadInfo.detail}`;
    } else {
      softMessage = `🌊 成功探索新方向「${ARROW[dir]} 向${DIR_NAME[dir]}${m.pushed ? "推箱" : ""}」！新局面已展开到树上并排入队尾。`;
    }

    let dequeuedFrontRect: DOMRect | null = null;
    const willDequeueFront = remainingNewDirs(front).length === 0;
    if (willDequeueFront) {
      dequeuedFrontRect = dock.getCardRect(front.key);
      queue.shift();
      expandedCount++;
      const sealed = checkLayerSeal(front.depth);
      justDoneKey = front.key;
      maybeShowQueueQuiz();
      if (sealed && lastSealMsg) {
        effects.push({ tone: "gold", text: lastSealMsg });
      } else if (queue.length > 0) {
        const nextFront = nodes.get(queue[0])!;
        effects.push({ tone: "gold", text: `🎯 第 ${front.depth} 层队首所有新方向探完出队 → 自动聚焦下一队首（第 ${nextFront.depth} 层）` });
      }
    }
    lastEffects = effects;
    sync();

    // 1. 入队动画：新扩展的局面从搜索树缩小并飞入右侧候车区队尾！
    dock.prepareIncoming(child.key);
    requestAnimationFrame(() => {
      const fromRect = boardTree.getNodeRect(child.key);
      const toRect = dock.getCardRect(child.key, true);
      if (fromRect && toRect) {
        flyStateCard({
          board,
          state: child.state,
          fromRect,
          toRect,
          badge: "📥 入队尾",
          tone: "bfs-in",
          dead: child.deadTitle !== null,
          onLand: () => dock.landCard(child.key),
        });
      } else {
        dock.landCard(child.key);
      }

      // 2. 若本步恰好探完当前队首，则紧接着展示「队首出队飞回搜索树」动画！
      if (willDequeueFront && dequeuedFrontRect) {
        const treeDest = boardTree.getNodeRect(front.key);
        if (treeDest) {
          flyStateCard({
            board,
            state: front.state,
            fromRect: dequeuedFrontRect,
            toRect: treeDest,
            badge: "🚀 队首出队",
            tone: "bfs-out",
            delayMs: 220,
            onLand: () => boardTree.pulseNode(front.key),
          });
        }
      }
    });
  };

  /** 在「全路径大棋盘」上让用户亲手一步步走完最优解通关！ */
  const stepOptimalWalk = (chosenDir?: Direction) => {
    if (phase !== "optimal-board" || walkIdx >= solutionChain.length - 1) return;
    const nxt = solutionChain[walkIdx + 1];
    const expectedDir = nxt.dir!;
    if (chosenDir && chosenDir !== expectedDir) {
      sfx("soft");
      optBoard.bump(chosenDir);
      const block = diagnoseMoveBlock(board, solutionChain[walkIdx].state, chosenDir);
      softMessage = block
        ? `${block.detail} 请顺着标好的最优路径箭头走「${ARROW[expectedDir]} ${DIR_NAME[expectedDir]}」！`
        : `🛑 偏离最优路径啦！请按棋盘上亮金箭头的指引走「${ARROW[expectedDir]} ${DIR_NAME[expectedDir]}${nxt.pushed ? "（推箱）" : ""}」！`;
      sync();
      return;
    }
    softMessage = null;
    walkIdx++;
    sfx(nxt.pushed ? "push" : "step");
    if (nxt.pushed) {
      const movedBox = nxt.state.boxes.find((b) => !solutionChain[walkIdx - 1].state.boxes.includes(b)) ?? nxt.state.boxes[0];
      optBoard.ripple(movedBox, "gold");
    }
    if (walkIdx === solutionChain.length - 1) {
      phase = "won";
      sfx("win");
      confetti();
      ctx.onComplete();
    }
    sync();
  };

  const resetBfs = () => {
    clearAllFlyCards();
    initRoot();
    sfx("click");
    sync();
  };

  /** 构建当前队首 4 个方向的详细状态提示（可走 / 推箱 / 撞墙 / 推两箱 / 推箱撞墙 / 已走过）。 */
  const renderDirHints = (front: BfsUserNode) => {
    dirHintsBar.replaceChildren(
      h("span", { class: "ls-dir-title" }, "🧭 当前棋盘四方向指引（点击或按方向键试探）："),
      ...ORDER.map((dir) => {
        const block = diagnoseMoveBlock(board, front.state, dir);
        if (block) {
          return button(
            `${ARROW[dir]} ${DIR_NAME[dir]} · ${block.short}`,
            () => handleUserProbe(dir),
            "ls-dir-chip is-blocked",
            { title: block.detail },
          );
        }
        const m = move(board, front.state, dir)!;
        const exist = nodes.get(stateKey(m.state));
        if (exist) {
          return button(
            `${ARROW[dir]} ${DIR_NAME[dir]} · ↺已走过(L${exist.depth})`,
            () => handleUserProbe(dir),
            "ls-dir-chip is-seen",
            { title: `该方向对应的局面已在第 ${exist.depth} 层探索过` },
          );
        }
        return button(
          `${ARROW[dir]} ${DIR_NAME[dir]} · ${m.pushed ? "可推箱" : "可走"}`,
          () => handleUserProbe(dir),
          `ls-dir-chip ${m.pushed ? "is-push" : "is-open"}`,
        );
      }),
    );
  };

  /** 渲染右侧「实时对应棋盘图」（根→终点每按一次上一步/下一步平滑滑动更新）。 */
  const renderReviewLiveBoard = () => {
    const cur = solutionChain[reviewStep];
    const isAtGoal = reviewStep === solutionChain.length - 1;
    const isAdjacent = lastReviewBoardStep >= 0 && Math.abs(reviewStep - lastReviewBoardStep) === 1;
    reviewBoard.setState(cur.state, !isAdjacent);
    lastReviewBoardStep = reviewStep;
    const deco = new Map<number, CellDeco>();
    for (let i = 0; i <= reviewStep; i++) {
      const n = solutionChain[i];
      const nextN = i < reviewStep ? solutionChain[i + 1] : null;
      const isCur = i === reviewStep;
      const label = isCur
        ? (isAtGoal ? "★ 终点" : i === 0 ? "起点" : `第${i}步`)
        : nextN
          ? `${i}${ARROW[nextN.dir!]}${nextN.pushed ? "推" : ""}`
          : String(i);
      deco.set(n.state.player, {
        cls: `ls-opt-tile${isCur ? " is-cur" : " is-walked"}${isCur && isAtGoal ? " is-end" : ""}`,
        label,
      });
    }
    for (const g of board.goals) {
      if (!cur.state.boxes.includes(g) && !deco.has(g)) {
        deco.set(g, { cls: "ls-opt-goal", label: "箱终点" });
      }
    }
    reviewBoard.decorate(deco);

    reviewLiveStepDesc.textContent = reviewStep === 0
      ? `第 0 / ${solutionChain.length - 1} 步 · 起点根节点（人${cur.state.player} · 箱${cur.state.boxes.join(",")}）`
      : isAtGoal
        ? `★ 第 ${reviewStep} / ${solutionChain.length - 1} 步 · 到达终点！（${ARROW[cur.dir!]} 向${DIR_NAME[cur.dir!]}${cur.pushed ? "推箱" : ""}）`
        : `第 ${reviewStep} / ${solutionChain.length - 1} 步 · ${ARROW[cur.dir!]} 向${DIR_NAME[cur.dir!]}${cur.pushed ? "推箱" : ""} → 人${cur.state.player} · 箱${cur.state.boxes.join(",")}`;

    reviewLiveFoot.replaceChildren(
      ...solutionChain.map((n, i) => {
        const done = i < reviewStep;
        const active = i === reviewStep;
        const txt = i === 0 ? "起" : `${i}.${ARROW[n.dir!]}${n.pushed ? "推" : ""}`;
        return button(
          txt,
          () => {
            stopReviewAuto();
            applyReviewStep(i);
          },
          `ls-opt-step${done ? " is-done" : ""}${active ? " is-cur" : ""}`,
        );
      }),
    );
    reviewEnterBtnSide.hidden = !isAtGoal;
  };

  /** 渲染「最优解大棋盘」（从起点到终点每一步的方向与序号全都清晰标在棋盘上；兼容多箱与重复经过格）。 */
  const renderOptimalBoardView = () => {
    const curNode = solutionChain[walkIdx];
    optBoard.setState(curNode.state, walkIdx === 0);
    const deco = new Map<number, CellDeco>();

    // 按优先级给路径上每个经过格标出最清晰的方向指引：当前格 > 下一步格 > 最早未走步 > 已走步
    const cellVisits = new Map<number, number[]>();
    for (let i = 0; i < solutionChain.length; i++) {
      const p = solutionChain[i].state.player;
      const arr = cellVisits.get(p) ?? [];
      arr.push(i);
      cellVisits.set(p, arr);
    }

    for (const [cell, visits] of cellVisits) {
      const pickIdx = visits.includes(walkIdx)
        ? walkIdx
        : visits.includes(walkIdx + 1)
          ? walkIdx + 1
          : visits.find((i) => i > walkIdx) ?? visits[visits.length - 1];
      const nextStep = pickIdx + 1 < solutionChain.length ? solutionChain[pickIdx + 1] : null;
      const isDone = pickIdx < walkIdx || phase === "won";
      const isCur = pickIdx === walkIdx && phase !== "won";
      const isNext = pickIdx === walkIdx + 1 && phase !== "won";
      const isEnd = pickIdx === solutionChain.length - 1;

      const label = isEnd
        ? (phase === "won" ? "★ 通关" : `${pickIdx} ★`)
        : pickIdx === 0
          ? `起 ${ARROW[nextStep!.dir!]}`
          : `${pickIdx} ${ARROW[nextStep!.dir!]}${nextStep!.pushed ? "推" : ""}`;

      deco.set(cell, {
        cls: [
          "ls-opt-tile",
          isDone ? "is-walked" : "",
          isCur ? "is-cur" : "",
          isNext ? "is-next-step" : "",
          isEnd ? "is-end" : "",
        ].filter(Boolean).join(" "),
        label,
        title: nextStep
          ? `第 ${pickIdx} 步：从这里向「${DIR_NAME[nextStep.dir!]}${nextStep.pushed ? "推箱" : ""}」前进`
          : "终点：所有箱子精准推入绿色目标格！",
      });
    }

    for (const goalCell of board.goals) {
      if (phase !== "won" && !curNode.state.boxes.includes(goalCell) && !deco.has(goalCell)) {
        deco.set(goalCell, { cls: "ls-opt-goal", label: "箱终点" });
      }
    }
    optBoard.decorate(deco);

    // 顶部完整路线进度条
    optRibbon.replaceChildren(
      h("span", { class: "ls-opt-ribbon-title" }, `🗺️ 「${levelLabel}」最优路径全图（共 ${solutionChain.length - 1} 步）：`),
      ...solutionChain.map((n, i) => {
        const isDone = i < walkIdx || phase === "won";
        const isCur = i === walkIdx && phase !== "won";
        const text = i === 0
          ? "起点"
          : `${i}. ${ARROW[n.dir!]}${DIR_NAME[n.dir!]}${n.pushed ? "推箱" : ""}`;
        return h("span", { class: `ls-opt-step${isDone ? " is-done" : ""}${isCur ? " is-cur" : ""}` }, isDone ? `✓ ${text}` : text);
      }),
    );

    optPad.el.hidden = phase === "won";
    optNextBtn.hidden = phase === "won";

    if (phase === "won") {
      if (cachedDfsSteps === null) {
        const dfsRes = solve(board, board.initial, "dfs", { maxExpanded: 60000, maxTimeMs: 350 });
        cachedDfsSteps = dfsRes.status === "solved" ? dfsRes.path.length : -1;
      }
      optSummaryBox.hidden = false;
      optSummaryBox.replaceChildren(
        h("div", { class: "ls-card ls-card--highlight" },
          h("h4", null, `🏆 恭喜通关！同一张「${levelLabel}」：DFS vs BFS 终极对照`),
          h("div", { class: "ls-trio-metrics" },
            h("div", { class: "ls-metric-box ls-metric--bfs" }, h("small", null, "🌊 你刚走出的 BFS 最优解"), h("strong", null, `${solutionChain.length - 1} 步（最短）`), h("span", null, "队列（先进先出）· 0 次回溯")),
            h("div", { class: "ls-metric-box ls-metric--dfs" }, h("small", null, `🔦 本关电脑 DFS 首解`), h("strong", null, cachedDfsSteps > 0 ? `${cachedDfsSteps} 步（绕远）` : "绕行极深"), h("span", null, "栈（后进先出）· 不断深入回溯")),
            h("div", { class: "ls-metric-box" }, h("small", null, "💡 核心顿悟"), h("strong", null, "只换容器"), h("span", null, "把栈换成队列，树形与结果天差地别！")))));
    } else {
      optSummaryBox.hidden = true;
    }
  };

  const sync = () => {
    renderLayerLedger();
    const inOptimal = phase === "optimal-board" || phase === "won";
    const inReview = phase === "review-solution";
    mergedGrid.hidden = inOptimal;
    optimalStage.hidden = !inOptimal;

    if (inOptimal) {
      renderOptimalBoardView();
      const nextStep = walkIdx + 1 < solutionChain.length ? solutionChain[walkIdx + 1] : null;
      banner.replaceChildren(
        h("span", { class: "ls-badge ls-badge--bfs" }, phase === "won" ? `🎉 ${levelLabel} BFS 通关成功！` : "🌟 最优解全景棋盘 · 请亲手走完"),
        h("strong", null, phase === "won"
          ? `🏆 太棒了！你亲手走完了「${levelLabel}」的 ${solutionChain.length - 1} 步最优解，成功通关！`
          : `棋盘已从起点到终点标出全部最优路径方向！请亲手走完这 ${solutionChain.length - 1} 步（第 ${walkIdx} / ${solutionChain.length - 1} 步）`),
        h("p", null, softMessage ?? (phase === "won"
          ? `从「逐方向建树入队」到「手动根→终点逐步追溯」再到「亲手走完 ${solutionChain.length - 1} 步最优解」，你已经彻底吃透 BFS 啦！`
          : `下一步请按「${ARROW[nextStep!.dir!]} ${DIR_NAME[nextStep!.dir!]}${nextStep!.pushed ? "（推箱）" : ""}」（方向键 / 点击高亮格 / 点下方按钮均可）！`)),
      );
      return;
    }

    const front = queue.length > 0 ? nodes.get(queue[0])! : null;
    const waitSet = new Set(queue);
    const inspected = inspectKey ? nodes.get(inspectKey) ?? null : null;
    const focusNode = inReview
      ? solutionChain[reviewStep]
      : inspected ?? front;
    const activeInteractNode = phase === "explore" ? front : null;

    const treeNodes: BoardTreeNode[] = [...nodes.values()].map((n) => ({
      key: n.key,
      parent: n.parent,
      state: n.state,
      depth: n.depth,
      dir: n.dir,
      pushed: n.pushed,
      deadTitle: n.deadTitle,
      deadDetail: n.deadDetail,
      goal: goalNode?.key === n.key,
      waiting: waitSet.has(n.key),
    }));

    const solAnimKeys = inReview
      ? new Set(solutionChain.slice(0, reviewStep + 1).map((n) => n.key))
      : undefined;
    const solTipKey = inReview ? solutionChain[reviewStep]?.key ?? null : null;

    const highlightPath = new Set(
      inReview
        ? solutionChain.map((n) => n.key)
        : focusNode
          ? trailOf(focusNode.key).map((n) => n.key)
          : [],
    );

    const routeTileMap = (node: BoardTreeNode): ReadonlyMap<number, RouteTileInfo> => {
      const map = new Map<number, RouteTileInfo>();
      const boxSig = node.state.boxes.join(",");
      const nodeTrailSet = new Set(trailOf(node.key).map((x) => x.key));
      const maxLayer = node.key === front?.key ? Infinity : node.depth;
      for (const n of nodes.values()) {
        if (n.depth > maxLayer) continue;
        if (n.state.boxes.join(",") !== boxSig) continue;
        const prev = map.get(n.state.player);
        if (prev && prev.depth < n.depth && !nodeTrailSet.has(n.key)) continue;
        map.set(n.state.player, {
          depth: n.depth,
          dir: n.dir,
          pushed: n.pushed,
          onTrail: nodeTrailSet.has(n.key),
          waiting: waitSet.has(n.key),
          dead: n.deadTitle !== null,
          justBorn: justBornKeys.has(n.key),
          trailText: formatTrail(n.key),
        });
      }
      return map;
    };

    const openDirs = phase === "explore" && front && !front.deadTitle ? remainingNewDirs(front) : [];

    boardTree.render({
      nodes: treeNodes,
      activeKey: activeInteractNode?.key ?? null,
      focusKey: focusNode?.key ?? null,
      highlightPath,
      justBornKeys,
      justDoneKey,
      openDirs,
      routeTileMap,
      rippleKey: lastRippleKey,
      rippleTone: lastRippleTone,
      botTargets: lastBotTargets,
      solutionAnimKeys: solAnimKeys,
      solutionTipKey: solTipKey,
    });
    lastRippleKey = null;
    lastBotTargets = [];

    if (lastEffects.length > 0) {
      effectBar.hidden = false;
      effectBar.replaceChildren(
        h("span", { class: "ls-effect-label" }, "✨ 这一步的效果："),
        ...lastEffects.map((e) => h("span", { class: `ls-effect-chip ls-effect--${e.tone}` }, e.text)),
      );
    } else {
      effectBar.hidden = true;
    }

    const isFrontDead = Boolean(phase === "explore" && front?.deadTitle);
    const isFrontExhausted = Boolean(phase === "explore" && front && !front.deadTitle && openDirs.length === 0);

    if (phase === "explore" && front && !front.deadTitle) {
      dirHintsBar.hidden = false;
      renderDirHints(front);
    } else {
      dirHintsBar.hidden = true;
    }

    // 右侧栏切换：探索期显示单列队列；根→终点手动回放期显示实时对应图
    reviewLiveCard.hidden = !inReview;
    queueWrap.hidden = inReview;

    if (inReview) {
      const isAtGoal = reviewStep === solutionChain.length - 1;
      reviewBar.hidden = false;
      reviewPrevBtn.disabled = reviewStep === 0;
      reviewNextBtn.disabled = isAtGoal;
      reviewPrevBtnSide.disabled = reviewStep === 0;
      reviewNextBtnSide.disabled = isAtGoal;
      reviewPauseBtn.hidden = !reviewAutoPlaying;
      reviewStepBadge.textContent = reviewAutoPlaying
        ? `⏳ 慢速播放中：第 ${reviewStep} / ${solutionChain.length - 1} 步`
        : `最短路径回放：第 ${reviewStep} / ${solutionChain.length - 1} 步${isAtGoal ? "（已达终点 ★）" : ""}`;
      enterOptimalBtn.hidden = !isAtGoal;
      renderReviewLiveBoard();
    } else {
      reviewBar.hidden = true;
    }

    if (focusNode) {
      if (focusNode.deadTitle) {
        deadReasonBox.hidden = false;
        deadReasonBox.replaceChildren(
          h("strong", null, `⚠️ 卡死原因：${focusNode.deadTitle}`),
          h("p", null, focusNode.deadDetail!),
        );
      } else {
        deadReasonBox.hidden = true;
      }
      trailBox.replaceChildren(
        h("small", null, `🧭 ${inReview ? "正在手动追溯最短路" : inspected ? "正在查看" : "当前队首"}（第 ${focusNode.depth} 层）操作路线：`),
        h("strong", null, formatTrail(focusNode.key)),
      );
      stateTag.replaceChildren(
        h("small", null, phase === "idle"
          ? `点击下方「▶ 开始」，亲自逐方向探索「${levelLabel}」！`
          : inReview
            ? `🌟 根节点 → 终点手动展示：第 ${reviewStep} / ${solutionChain.length - 1} 步`
            : `候车排队 ${queue.length} · 树上已展开 ${nodes.size} 个棋盘${front && !front.deadTitle ? ` · 本节点待探 ${openDirs.length} 方向` : " · 队首卡死"}`),
      );
      infoDrop.updateBadge(
        focusNode.deadTitle
          ? `⚠️ ${focusNode.deadTitle.slice(0, 6)}`
          : phase === "idle"
            ? "就绪"
            : inReview
              ? `回放 ${reviewStep}/${solutionChain.length - 1}`
              : `第${focusNode.depth}层 · 排队 ${queue.length}`,
        focusNode.deadTitle ? "warn" : inReview ? "gold" : "normal",
      );
    }

    if (!inReview) {
      dock.sync(queue.map((k) => {
        const n = nodes.get(k)!;
        const dirLabel = n.dir ? `${ARROW[n.dir]}${DIR_NAME[n.dir]}${n.pushed ? "推" : ""}` : "起点";
        return {
          key: n.key,
          state: n.state,
          depth: n.depth,
          dead: n.deadTitle !== null,
          label: n.deadTitle ? `死:${n.deadTitle.slice(0, 4)}` : justBornKeys.has(k) ? `✨${dirLabel}` : dirLabel,
          reason: n.deadTitle ? `${n.deadTitle}：${n.deadDetail}` : `人${n.state.player} · 箱${n.state.boxes.join(",")}`,
        };
      }));
    }

    startBtn.hidden = phase !== "idle";
    backToFrontBtn.hidden = phase !== "explore" || !inspected;
    pad.el.hidden = phase !== "explore" || isFrontDead;
    skipDeadBtn.hidden = !isFrontDead;
    doneFrontBtn.hidden = !isFrontExhausted;
    autoCompleteBtn.hidden = !(phase === "explore" && !ctx.entryLevel.isFirstLevel && expandedCount >= 1);

    const isReviewAtGoal = inReview && reviewStep === solutionChain.length - 1;
    banner.replaceChildren(
      h("strong", null, phase === "idle"
        ? `点击「▶ 开始」，逐方向探索「${levelLabel}」`
        : inReview
          ? isReviewAtGoal
            ? `★ 已达终点（最短 ${solutionChain.length - 1} 步），点击按钮进入大棋盘通关`
            : reviewAutoPlaying
              ? `⏳ 慢速演示最短路径（${reviewStep} / ${solutionChain.length - 1}）…`
              : `最短路径回放（${reviewStep} / ${solutionChain.length - 1}）`
          : isFrontDead
            ? `⚠️ ${front!.deadTitle}，请点击「✂️ 剪枝跳过 →」`
            : isFrontExhausted
              ? `第 ${front!.depth} 层队首已无新方向，点击「✓ 下一队首 →」`
              : `探索第 ${front!.depth} 层队首：每走一个新方向即入队`),
      ...(softMessage ? [h("p", null, softMessage)] : []),
    );
  };

  sync();

  return {
    onKey(e) {
      const k = e.key.toLowerCase();
      if (k === "h") { debugAutoComplete(); return true; }
      if (phase === "review-solution") {
        if (k === "arrowleft" || k === "a") { stepReview(-1); return true; }
        if (k === "arrowright" || k === "d" || k === " ") { stepReview(1); return true; }
        if (k === "r") { resetBfs(); return true; }
        return false;
      }
      if (KEY_TO_DIR[k]) {
        if (phase === "optimal-board") { stepOptimalWalk(KEY_TO_DIR[k]); return true; }
        if (phase === "explore") { handleUserProbe(KEY_TO_DIR[k]); return true; }
      }
      if (k === " " || k === "enter") {
        if (phase === "idle") { startExplore(); return true; }
        if (phase === "optimal-board") { stepOptimalWalk(); return true; }
        if (phase === "explore") {
          const front = queue.length > 0 ? nodes.get(queue[0])! : null;
          if (front && (front.deadTitle || remainingNewDirs(front).length === 0)) {
            finishCurrentFront();
            return true;
          }
        }
      }
      if (k === "r") { resetBfs(); return true; }
      return false;
    },
  };
}
