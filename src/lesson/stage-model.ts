import { isWon, move, stateKey, type Board, type Direction, type State } from "../core/model.ts";
import { ARROW, DIR_NAME, ORDER, dirBetween } from "../quest/core/maps.ts";
import { QuestBoard, type CellDeco } from "../quest/ui/board.ts";
import { KEY_TO_DIR, makeMovePad } from "../quest/ui/controls.ts";
import { button, h } from "../quest/ui/dom.ts";
import { miniMap } from "../quest/ui/minimap.ts";
import { sfx } from "../quest/ui/sound.ts";
import { codePeekBtn, quizBox } from "./widgets.ts";

export interface EntryLevelInfo {
  id: string;
  name: string;
  shortName: string;
  board: Board;
  isFirstLevel: boolean;
}

export interface LessonCtx {
  stage: HTMLElement;
  entryLevel: EntryLevelInfo;
  hasNext: boolean;
  onComplete(): void;
  onDestroy(fn: () => void): void;
  goNext(): void;
  onBackToGame(): void;
}

export interface LessonInstance {
  onKey?(e: KeyboardEvent): boolean;
}

interface PlayHop {
  state: State;
  dir: Direction | null;
  pushed: boolean;
}

function coordLabel(width: number, cell: number): string {
  return `第 ${Math.floor(cell / width) + 1} 行第 ${(cell % width) + 1} 列`;
}

function makeAltBoxState(board: Board): State {
  const base = board.initial;
  const occupied = new Set([base.player, ...base.boxes]);
  const b0 = base.boxes[0];
  const candidates = [b0 - 1, b0 + 1, b0 - board.width, b0 + board.width];
  let alt = candidates.find((c) => c >= 0 && c < board.terrain.length && (board.terrain[c] === "floor" || board.terrain[c] === "goal") && !occupied.has(c));
  if (alt === undefined) {
    alt = board.terrain.findIndex((t, i) => (t === "floor" || t === "goal") && !occupied.has(i));
  }
  if (alt === undefined || alt < 0) return base;
  const boxes = [alt, ...base.boxes.slice(1)].sort((a, b) => a - b);
  return { player: base.player, boxes };
}

/**
 * 第 1 课：问题建模（先自由玩再悟「为什么能建图」，再循序渐进掌握「怎么建模」）
 *  Step 0: 自由走动推箱 → 实时把每步变成「顶点 --动作边--> 顶点」→ 搞懂【为什么推箱子能建模成图】
 *  Step 1: 继续自由试推观察变化 → 划分【静与动】→ 触发全盘（含墙壁）统一编号动画
 *  Step 2: 亲手推箱生成【顶点局面卡】+ 互动辨析【同位异箱】
 *  Step 3: 亲手四向试探连出局部【状态转移图】，自然衔接下一课「回溯法」
 */
export function mountModelLesson(ctx: LessonCtx): LessonInstance {
  const board = ctx.entryLevel.board;
  const levelLabel = ctx.entryLevel.shortName;
  let step = 0;
  let curState: State = board.initial;
  let hops: PlayHop[] = [{ state: board.initial, dir: null, pushed: false }];
  let visited = new Map<string, { state: State; id: number }>([[stateKey(board.initial), { state: board.initial, id: 0 }]]);
  let playerMoves = 0;
  let boxPushes = 0;
  let whyGraphSolved = false;
  let splitSolved = false;
  let showCoords = false;
  let sameSpotSolved = false;
  let probedDirs = new Set<Direction>();
  let animTimer = 0;

  const clearTimer = () => {
    if (animTimer) { window.clearInterval(animTimer); animTimer = 0; }
  };
  ctx.onDestroy(clearTimer);

  const stepNav = h("div", { class: "ls-substeps ls-substeps--4" });
  const leftCol = h("div", { class: "ls-col ls-col--board" });
  const rightCol = h("div", { class: "ls-col ls-col--inspector" });
  const grid = h("div", { class: "ls-split" }, leftCol, rightCol);
  const foot = h("div", { class: "ls-foot" });
  ctx.stage.append(stepNav, grid, foot);

  const qb = new QuestBoard(leftCol, board, { tile: "clamp(46px, 5.8vw, 66px)", enable3D: true, height3D: 370 });
  ctx.onDestroy(() => qb.destroy());
  const boardCaption = h("p", { class: "ls-caption" });
  const padWrap = h("div", { class: "ls-pad-wrap" });
  leftCol.append(boardCaption, padWrap);

  const resetBoardBtn = button("↻ 复原棋盘", () => {
    curState = board.initial;
    hops = [{ state: board.initial, dir: null, pushed: false }];
    probedDirs.clear();
    sfx("click");
    renderAll();
  }, "q-btn q-btn--ghost");
  const pad = makeMovePad((d) => handleStepMove(d), () => handleUndo(), "↩ 撤销");
  padWrap.append(pad.el, resetBoardBtn);

  const stepsMeta = [
    { title: "1. 为何能建「图」", tag: "先玩再懂" },
    { title: "2. 划分「静」与「动」", tag: "怎么建模①" },
    { title: "3. 定义「顶点局面」", tag: "怎么建模②" },
    { title: "4. 连出「状态转移图」", tag: "怎么建模③" },
  ];

  const renderNav = () => {
    stepNav.replaceChildren(...stepsMeta.map((s, i) =>
      button(
        [h("strong", null, s.title), h("small", null, s.tag)],
        () => { clearTimer(); step = i; sfx("click"); renderAll(); },
        `ls-substep${i === step ? " is-active" : ""}${i < step ? " is-done" : ""}`,
      ),
    ));
  };

  /** 为整张棋盘（含墙壁、地板、目标点）生成统一编号装饰。 */
  const buildAllCoordDeco = (state: State): Map<number, CellDeco> => {
    const deco = new Map<number, CellDeco>();
    for (let i = 0; i < board.terrain.length; i++) {
      if (board.terrain[i] === "void") continue;
      const isWall = board.terrain[i] === "wall";
      const isDyn = i === state.player || state.boxes.includes(i);
      deco.set(i, {
        cls: isWall ? "ls-coord-tile is-wall" : isDyn ? "ls-coord-tile is-dyn" : "ls-coord-tile",
        label: String(i),
      });
    }
    return deco;
  };

  // ---- Step 0: 先自由试玩 → 看清游戏如何与「图」产生联系 → 懂【为什么可以建模】 ----
  const paintStep0 = () => {
    padWrap.hidden = false;
    pad.setRewind(hops.length > 1);
    qb.setState(curState, false);
    qb.decorate(new Map());
    boardCaption.textContent = playerMoves === 0
      ? `先用方向键 / WASD 或点击相邻格，在「${levelLabel}」里随便走两步、推推箱子！`
      : `已走动 ${playerMoves} 步（推箱 ${boxPushes} 次）· 观察右侧每一步如何变成图上的「点」与「边」`;

    const recentHops = hops.slice(-4);
    const chainItems: HTMLElement[] = [];
    recentHops.forEach((hop, idx) => {
      const globalIdx = hops.length - recentHops.length + idx;
      if (idx > 0 && hop.dir) {
        chainItems.push(h("div", { class: "ls-chain-edge" },
          h("span", null, `${ARROW[hop.dir]}${DIR_NAME[hop.dir]}${hop.pushed ? "推" : ""}`),
          h("i", { "aria-hidden": "true" }, "→")));
      }
      chainItems.push(h("div", { class: `ls-chain-node${idx === recentHops.length - 1 ? " is-cur" : ""}` },
        miniMap(board, hop.state, { cell: 5 }),
        h("small", null, globalIdx === 0 ? "起点" : `画面#${globalIdx}`)));
    });

    const card = h("div", { class: "ls-card" },
      h("div", { class: "ls-card-head-row" },
        h("div", null,
          h("span", { class: "ls-eyebrow" }, "第一步 · 先玩再懂「为什么能建图」"),
          h("h3", null, "推箱子和「图（Graph）」有什么关系？"))),
      h("div", { class: "ls-live-graph-box" },
        h("div", { class: "ls-live-graph-head" },
          h("strong", null, "✨ 你刚走出的「画面 → 动作 → 新画面」链条"),
          h("span", null, `已产生 ${visited.size} 个不同顶点 · ${Math.max(0, hops.length - 1)} 条动作边`)),
        h("div", { class: "ls-live-graph-chain" }, ...chainItems),
        playerMoves === 0
          ? h("small", { class: "ls-live-graph-tip" }, "👈 试着在左侧按方向键走两步或推一次箱子，看看这里会怎么生长！")
          : null),
      h("div", { class: "ls-why-grid" },
        h("div", { class: "ls-why-item" },
          h("strong", null, "① 画面有限 → 图的顶点"),
          h("p", null, "人、箱子只能停在有限的整数格中，所有可能画面构成有限个「顶点」。")),
        h("div", { class: "ls-why-item" },
          h("strong", null, "② 动作明确 → 图的边"),
          h("p", null, "每步最多「上下左右」4 种操作，合法动作把旧画面连向新画面。")),
        h("div", { class: "ls-why-item" },
          h("strong", null, "③ 通关 = 图上找路径"),
          h("p", null, "赢游戏等价于：找一条从「起点」到「箱子全入位」的路径！"))),
    );

    if (!whyGraphSolved) {
      card.append(quizBox({
        eyebrow: "确认直觉 · 为什么能建模成图",
        question: "把推箱子建模成一张「图」时，图里的【顶点】和【边】分别对应什么？",
        choices: [
          {
            id: "grid",
            label: "顶点 = 棋盘上的每个格子，边 = 相邻格子",
            reply: "只记格子就丢掉了箱子在哪！推一次箱子看看：真正变化并连起来的是「整个游戏画面」。",
          },
          {
            id: "state-graph",
            label: "🌐 顶点 = 某一刻的完整画面，边 = 一次合法移动或推箱动作",
            correct: true,
            reply: "完全正确！因为画面有限、动作规则确定，推箱子就能严格建模成一张「状态转移图」！",
          },
        ],
        onCorrect: () => { whyGraphSolved = true; if (step === 0) renderAll(); },
      }));
    } else {
      card.append(h("p", { class: "ls-ok-note" }, "✓ 已打通核心联系：推箱子 = 在状态转移图上找从起点到终点的路径！下一步看看「怎么高效表示一个顶点」。"));
    }

    rightCol.replaceChildren(card);
    foot.replaceChildren(
      h("span", { class: "ls-foot-hint" }, whyGraphSolved ? "✓ 已理解为何能建图" : "先试走两步并完成右侧小确认"),
      button("下一步：划分「静」与「动」 →", () => { clearTimer(); step = 1; sfx("click"); renderAll(); }, "q-btn q-btn--primary"),
    );
  };

  // ---- Step 1: 怎么建模① — 先自由走动观察什么在变、什么不变 → 划分「静与动」→ 全盘（含墙）编号动画 ----
  const playCoordAnim = () => {
    clearTimer();
    showCoords = false;
    const allIdx = board.terrain.map((t, i) => (t !== "void" ? i : -1)).filter((i) => i >= 0);
    let reveal = 0;
    animTimer = window.setInterval(() => {
      reveal++;
      const m = new Map<number, CellDeco>();
      for (let k = 0; k < Math.min(reveal, allIdx.length); k++) {
        const idx = allIdx[k];
        const isWall = board.terrain[idx] === "wall";
        const isDyn = idx === curState.player || curState.boxes.includes(idx);
        const cls = isWall
          ? k === reveal - 1 ? "ls-coord-tile is-wall is-dyn" : "ls-coord-tile is-wall"
          : isDyn || k === reveal - 1 ? "ls-coord-tile is-dyn" : "ls-coord-tile";
        m.set(idx, { cls, label: String(idx) });
      }
      qb.decorate(m);
      sfx("step");
      if (reveal >= allIdx.length) {
        clearTimer();
        showCoords = true;
        sfx("good");
        renderAll();
      }
    }, 35);
  };

  const paintStep1 = () => {
    padWrap.hidden = false;
    pad.setRewind(hops.length > 1);
    qb.setState(curState, false);
    qb.decorate(showCoords ? buildAllCoordDeco(curState) : new Map());
    boardCaption.textContent = splitSolved
      ? "整张棋盘（含墙壁）已统一编号：墙与目标点固定（静），人物与箱子移动（动）。"
      : "继续自由走动、推推箱子，留意哪些元素在变、哪些纹丝不动！";

    const changeMeter = h("div", { class: "ls-change-meter" },
      h("div", { class: "ls-meter-pill is-static" },
        h("small", null, "🧱 墙 / 地板 / 目标格"),
        h("strong", null, "变化 0 次（恒定）")),
      h("div", { class: "ls-meter-pill is-dyn" },
        h("small", null, "🧑 人物位置"),
        h("strong", null, `已移动 ${playerMoves} 次`)),
      h("div", { class: "ls-meter-pill is-dyn" },
        h("small", null, "📦 箱子位置"),
        h("strong", null, `已推动 ${boxPushes} 次`)));

    const card = h("div", { class: "ls-card" },
      h("span", { class: "ls-eyebrow" }, "怎么建模 ① · 压缩每个顶点的存储"),
      h("h3", null, "怎么把一个画面装进计算机？先分清「静」与「动」"),
      changeMeter);

    if (!splitSolved) {
      card.append(quizBox({
        eyebrow: "结合刚刚自由探索的观察",
        question: "棋盘上有墙、地板、目标点、人物、箱子，存进计算机时哪种划分最省空间、最清晰？",
        choices: [
          { id: "color", label: "🎨 按颜色深浅分", reply: "颜色不决定移动规则，看看上面的变化计数器：什么变了、什么始终没变？" },
          { id: "static-dynamic", label: "⚡ 按会不会动分（静态地形 / 动态棋子）", correct: true, reply: "正确！墙和目标点存一份静态地图并统一编号；图的每个顶点只需记录人物和箱子的编号！" },
          { id: "shape", label: "🔷 按图形形状分", reply: "箱子和墙都是方的，但箱子会动、墙永远不动哦。" },
        ],
        onCorrect: () => {
          splitSolved = true;
          if (step === 1) playCoordAnim();
        },
      }));
    } else {
      card.append(
        h("div", { class: "ls-duo-cards" },
          h("div", { class: "ls-mini-box ls-mini-box--static" },
            h("strong", null, "🧱 静态地形（全局存一次）"),
            h("p", null, "墙壁、地板、目标点固定不变，整张棋盘每个格统一编号。")),
          h("div", { class: "ls-mini-box ls-mini-box--dynamic" },
            h("strong", null, "✨ 动态棋子（顶点只存这俩）"),
            h("p", null, `当前顶点只需记：人 ${curState.player} 号格 · 箱 ${curState.boxes.join("、")} 号格`))),
        h("div", { class: "ls-inline-actions" },
          button("↻ 重播编号动画", playCoordAnim, "q-btn q-btn--ghost"),
          codePeekBtn("查看代码", "Board 与 State", `interface Board {\n  width: number; height: number;\n  terrain: ("wall" | "floor" | "goal")[];\n  goals: number[];\n}\n\ninterface State {\n  player: number;  // ${curState.player}\n  boxes: number[]; // [${curState.boxes.join(", ")}]\n}`, "静态地形存一份，搜索每步只需保存轻量的 State 顶点。")));
    }

    rightCol.replaceChildren(card);
    foot.replaceChildren(
      button("← 上一步", () => { clearTimer(); step = 0; sfx("click"); renderAll(); }, "q-btn q-btn--ghost"),
      button("下一步：定义「顶点局面」 →", () => { clearTimer(); splitSolved = true; showCoords = true; step = 2; sfx("click"); renderAll(); }, "q-btn q-btn--primary"),
    );
  };

  // ---- Step 2: 怎么建模② — 亲手推箱拍「顶点局面卡」+ 同位异箱互动判断 ----
  const paintStep2 = () => {
    padWrap.hidden = false;
    pad.setRewind(hops.length > 1);
    qb.setState(curState, false);
    qb.decorate(buildAllCoordDeco(curState));
    boardCaption.textContent = "用方向键走两步、推一次箱子，观察右侧顶点局面标签变化。";

    const key = stateKey(curState);
    const demoA: State = board.initial;
    const demoB: State = makeAltBoxState(board);

    const card = h("div", { class: "ls-card" },
      h("div", { class: "ls-card-head-row" },
        h("div", null, h("span", { class: "ls-eyebrow" }, "怎么建模 ② · 顶点唯一标识"), h("h3", null, "每动一步，就生成一张「局面顶点卡」")),
        codePeekBtn("查看代码", "局面指纹 stateKey()", `function stateKey(state: State): string {\n  // 把人物编号与所有箱子编号拼成唯一标签\n  return \`\${state.player}|\${state.boxes.join(",")}\`;\n}\n// 当前顶点标签："${key}"`, "用唯一字符串标签就能瞬间查出这个顶点以前来没来过。")),
      h("div", { class: "ls-state-visual" },
        miniMap(board, curState, { cell: 8 }),
        h("div", { class: "ls-state-fields" },
          h("div", { class: "ls-field-pill" }, h("small", null, "🧑 人物位置"), h("strong", null, `${curState.player} 号格（${coordLabel(board.width, curState.player)}）`)),
          h("div", { class: "ls-field-pill" }, h("small", null, "📦 箱子位置"), h("strong", null, `${curState.boxes.join("、")} 号格`)),
          h("div", { class: "ls-field-pill is-key" }, h("small", null, "🏷️ 顶点标签"), h("strong", null, `${curState.player} | ${curState.boxes.join(",")}`)))),
      h("div", { class: "ls-seen-wrap" },
        h("small", null, `已发现 ${visited.size} 个不同顶点（${playerMoves > 0 ? "✓ 已走动" : "请先走一步"} · ${boxPushes > 0 ? "✓ 已推箱" : "再推一次箱子"}）：`),
        h("div", { class: "ls-seen-list" }, [...visited.entries()].slice(-4).map(([k, item]) =>
          h("div", { class: `ls-seen-chip${k === key ? " is-now" : ""}` },
            miniMap(board, item.state, { cell: 5 }),
            h("div", null, h("strong", null, `顶点 #${item.id}`), h("small", null, `人${item.state.player}·箱${item.state.boxes.join(",")}`)))))));

    // 同位异箱互动判断
    const compareBlock = h("div", { class: "ls-compare-strip" },
      h("div", { class: "ls-same-spot" },
        h("div", { class: "ls-spot-card" }, miniMap(board, demoA, { cell: 6 }), h("strong", null, "顶点 A"), h("small", null, `人在 ${demoA.player} 格 · 箱在 ${demoA.boxes.join(",")} 格`)),
        h("span", { class: "ls-neq" }, sameSpotSolved ? "≠" : "vs"),
        h("div", { class: "ls-spot-card" }, miniMap(board, demoB, { cell: 6 }), h("strong", null, "顶点 B"), h("small", null, `人在 ${demoB.player} 格 · 箱在 ${demoB.boxes.join(",")} 格`))),
    );

    if (!sameSpotSolved) {
      compareBlock.append(quizBox({
        eyebrow: "考考你的直觉",
        question: `上面两个画面里，人物都站在 ${demoA.player} 号格，但箱子位置不同——在图里该算同一个顶点吗？`,
        choices: [
          { id: "same", label: "算同一个顶点，因为人物坐标没变", reply: "如果把它们当成同一个顶点，箱子推到位了算法还以为没变化呢！再想想箱子是不是也在变？" },
          { id: "diff", label: "算两个不同的顶点！因为「人物 + 箱子」合起来才决定后续走法", correct: true, reply: "完全正确！这就是推箱子和普通走迷宫最大的区别：图的顶点 = 人物位置 + 所有箱子位置！" },
        ],
        onCorrect: () => { sameSpotSolved = true; if (step === 2) renderAll(); },
      }));
    } else {
      compareBlock.append(h("p", { class: "ls-ok-note" }, "✓ 已确认：即使人站在同一格，只要箱子位置不同，就是图里的全新顶点！"));
    }
    card.append(compareBlock);
    rightCol.replaceChildren(card);

    foot.replaceChildren(
      button("← 上一步", () => { clearTimer(); step = 1; sfx("click"); renderAll(); }, "q-btn q-btn--ghost"),
      button("下一步：连出「状态转移图」 →", () => { clearTimer(); step = 3; sfx("click"); renderAll(); }, "q-btn q-btn--primary"),
    );
  };

  // ---- Step 3: 怎么建模③ — 玩家亲手点 4 个方向试探，连出状态转移图 ----
  const paintStep3 = () => {
    padWrap.hidden = true;
    qb.setState(curState, true);

    const outcomes = ORDER.map((dir) => ({ dir, move: move(board, curState, dir) }));
    const deco = new Map<number, CellDeco>();
    deco.set(curState.player, { cls: "q-foot is-head", label: "现" });
    for (const o of outcomes) {
      if (probedDirs.has(o.dir) && o.move) {
        deco.set(o.move.state.player, {
          cls: isWon(board, o.move.state) ? "q-layer q-layer--0 q-pathmark" : "q-layer q-layer--1 q-waiting",
          label: `${ARROW[o.dir]}${o.move.pushed ? "推" : ""}`,
        });
      }
    }
    qb.decorate(deco);
    boardCaption.textContent = "点击右侧 4 个方向（或直接点棋盘相邻格），连出相邻顶点。";

    const probeOne = (dir: Direction) => {
      probedDirs.add(dir);
      const o = outcomes.find((x) => x.dir === dir)!;
      sfx(o.move ? "card" : "bump");
      if (!o.move) qb.bump(dir);
      if (probedDirs.size === 4) { ctx.onComplete(); sfx("good"); }
      renderAll();
    };

    const dirButtons = h("div", { class: "ls-inline-actions" },
      ...ORDER.map((dir) => {
        const done = probedDirs.has(dir);
        return button(
          `${done ? "✓ " : ""}${ARROW[dir]} 试探「${DIR_NAME[dir]}」`,
          () => probeOne(dir),
          done ? "q-btn q-btn--green" : "q-btn q-btn--primary",
        );
      }),
      button("↺ 回到初始顶点", () => { curState = board.initial; probedDirs.clear(); sfx("click"); renderAll(); }, "q-btn q-btn--ghost"),
    );

    const branches = h("div", { class: "ls-fan-branches" }, outcomes.map((o) => {
      if (!probedDirs.has(o.dir)) {
        return h("div", { class: "ls-branch-item is-pending" }, `${ARROW[o.dir]} ${DIR_NAME[o.dir]}：等你点击试探…`);
      }
      if (!o.move) {
        return h("div", { class: "ls-branch-item is-blocked" },
          h("span", null, `${ARROW[o.dir]} ${DIR_NAME[o.dir]}`),
          h("small", null, "× 撞墙或推不动（无法连边）"));
      }
      const won = isWon(board, o.move.state);
      return button([
        miniMap(board, o.move.state, { cell: 5 }),
        h("div", null,
          h("strong", null, `${ARROW[o.dir]} ${DIR_NAME[o.dir]}${o.move.pushed ? "（推箱）" : ""}`),
          h("small", null, `→ 人物${o.move.state.player} · 箱子${o.move.state.boxes.join(",")}`),
          won ? h("span", { class: "ls-win-tag" }, "★ 通关顶点！") : h("span", { class: "ls-click-tip" }, "点此跳到这个顶点继续连")),
      ], () => {
        curState = o.move!.state;
        probedDirs.clear();
        sfx(o.move!.pushed ? "push" : "step");
        renderAll();
      }, `ls-branch-item is-open${won ? " is-win" : ""}`);
    }));

    rightCol.replaceChildren(
      h("div", { class: "ls-card" },
        h("div", { class: "ls-card-head-row" },
          h("div", null, h("span", { class: "ls-eyebrow" }, "怎么建模 ③ · 顶点连成图"), h("h3", null, "亲自试探 4 个方向，连出「状态转移图」")),
          codePeekBtn("查看代码", "如何由一个顶点生成邻居顶点", `for (const dir of ["up", "down", "left", "right"]) {\n  const next = move(board, currentState, dir);\n  if (next !== null) neighbors.push(next.state);\n}`, "算法对每个顶点做的事完全一样：按固定顺序试探 4 个方向，连出所有合法邻居顶点。")),
        dirButtons,
        h("div", { class: "ls-graph-fan" },
          h("div", { class: "ls-fan-root" },
            miniMap(board, curState, { cell: 6 }),
            h("div", null, h("strong", null, "当前顶点"), h("small", null, `人物 ${curState.player} 号格 · 箱子 ${curState.boxes.join(",")} 号格（已试探 ${probedDirs.size}/4）`))),
          branches),
        probedDirs.size === 4
          ? h("div", { class: "ls-takeaway" },
              h("strong", null, "🎉 建模完成！你已亲手把推箱子变成算法能看懂的「状态转移图」！"),
              h("p", null, `下一课直接进入「${levelLabel}」，亲手体验「回溯法」与「分支定界法」如何在这张图里找出通关路径！`))
          : null),
    );

    foot.replaceChildren(
      button("← 上一步", () => { clearTimer(); step = 2; sfx("click"); renderAll(); }, "q-btn q-btn--ghost"),
      button(`第 02 课：用「${levelLabel}」边玩边学回溯法 →`, () => { ctx.onComplete(); ctx.goNext(); }, "q-btn q-btn--primary"),
    );
  };

  const handleStepMove = (dir: Direction) => {
    if (step === 3) return;
    const m = move(board, curState, dir);
    if (!m) { sfx("bump"); qb.bump(dir); return; }
    curState = m.state;
    hops.push({ state: curState, dir, pushed: m.pushed });
    playerMoves++;
    if (m.pushed) boxPushes++;
    const k = stateKey(curState);
    if (!visited.has(k)) visited.set(k, { state: curState, id: visited.size });
    sfx(m.pushed ? "push" : "step");
    renderAll();
  };

  const handleUndo = () => {
    if (step === 3 || hops.length <= 1) return;
    hops.pop();
    curState = hops[hops.length - 1].state;
    sfx("pop");
    renderAll();
  };

  qb.onCellClick((cell) => {
    const d = dirBetween(board, curState.player, cell);
    if (!d) return;
    if (step < 3) {
      handleStepMove(d);
    } else {
      probedDirs.add(d);
      const m = move(board, curState, d);
      sfx(m ? "card" : "bump");
      if (!m) qb.bump(d);
      if (probedDirs.size === 4) ctx.onComplete();
      renderAll();
    }
  });

  const renderAll = () => {
    renderNav();
    if (step === 0) paintStep0();
    else if (step === 1) paintStep1();
    else if (step === 2) paintStep2();
    else paintStep3();
  };

  renderAll();

  return {
    onKey(e) {
      if (step === 3) return false;
      const k = e.key.toLowerCase();
      if (KEY_TO_DIR[k]) { handleStepMove(KEY_TO_DIR[k]); return true; }
      if (k === "z" || k === "backspace") { handleUndo(); return true; }
      if (k === "r") {
        curState = board.initial;
        hops = [{ state: board.initial, dir: null, pushed: false }];
        sfx("click");
        renderAll();
        return true;
      }
      return false;
    },
  };
}
