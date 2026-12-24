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
 * 第 1 课：把游戏变成「局面」与「数据结构」（零代码直入，高参与互动）
 *  Step 1: 先让玩家选择如何划分游戏元素（动 vs 静）→ 答对后播放坐标编号与动静分离动画
 *  Step 2: 在当前实例关卡亲手走步和推箱 → 实时拍下中文可视化「局面快照卡」+ 互动辨析「同位异箱」
 *  Step 3: 亲手点击上下左右 4 个方向试探当前关卡 → 亲手连出「状态转移图」
 */
export function mountModelLesson(ctx: LessonCtx): LessonInstance {
  const board = ctx.entryLevel.board;
  const levelLabel = ctx.entryLevel.shortName;
  let step = 0;
  let curState: State = board.initial;
  let history: State[] = [board.initial];
  let visited = new Map<string, { state: State; id: number }>([[stateKey(board.initial), { state: board.initial, id: 0 }]]);
  let splitSolved = false;
  let showCoords = false;
  let movedOnce = false;
  let pushedOnce = false;
  let sameSpotSolved = false;
  let probedDirs = new Set<Direction>();
  let animTimer = 0;

  const clearTimer = () => {
    if (animTimer) { window.clearInterval(animTimer); animTimer = 0; }
  };
  ctx.onDestroy(clearTimer);

  const stepNav = h("div", { class: "ls-substeps" });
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

  const pad = makeMovePad((d) => handleStepMove(d), () => handleUndo(), "↩ 撤销一步");
  padWrap.append(pad.el);

  const stepsMeta = [
    { title: "1. 划分「静」与「动」", tag: "互动分类" },
    { title: "2. 亲手拍下「局面」", tag: "推箱体验" },
    { title: "3. 亲手连出「状态图」", tag: "四向试探" },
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

  // ---- Step 0: 先让用户选择如何划分游戏元素（动 vs 静）----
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
        const isDyn = idx === board.initial.player || board.initial.boxes.includes(idx);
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

  const paintStep0 = () => {
    padWrap.hidden = true;
    qb.setState(board.initial, true);
    const deco = new Map<number, CellDeco>();
    if (showCoords) {
      for (let i = 0; i < board.terrain.length; i++) {
        if (board.terrain[i] === "void") continue;
        const isWall = board.terrain[i] === "wall";
        const isDyn = i === board.initial.player || board.initial.boxes.includes(i);
        deco.set(i, {
          cls: isWall ? "ls-coord-tile is-wall" : isDyn ? "ls-coord-tile is-dyn" : "ls-coord-tile",
          label: String(i),
        });
      }
    }
    qb.decorate(deco);
    boardCaption.textContent = splitSolved
      ? "墙与目标点固定（静）；人物与箱子移动（动）。"
      : `观察「${levelLabel}」棋盘，完成右侧分类。`;

    const card = h("div", { class: "ls-card" },
      h("h3", null, "把棋盘装进计算机，第一步怎么分类？"));

    if (!splitSolved) {
      card.append(quizBox({
        eyebrow: "选择",
        question: "棋盘上有墙、地板、目标点、人物、箱子，哪种划分最合适？",
        choices: [
          { id: "color", label: "🎨 按颜色深浅分", reply: "颜色不决定移动规则，想想什么会变、什么不变？" },
          { id: "static-dynamic", label: "⚡ 按会不会动分（静态地形 / 动态棋子）", correct: true, reply: "正确！墙和目标点不变，每步只需记录人物和箱子位置。" },
          { id: "shape", label: "🔷 按图形形状分", reply: "箱子和墙都是方的，但一个会动、一个不会动哦。" },
        ],
        onCorrect: () => {
          splitSolved = true;
          playCoordAnim();
        },
      }));
    } else {
      card.append(
        h("div", { class: "ls-duo-cards" },
          h("div", { class: "ls-mini-box ls-mini-box--static" },
            h("strong", null, "🧱 静态地形（存一次）"),
            h("p", null, "墙壁、地板、目标点固定不变，整张棋盘每个格统一编号。")),
          h("div", { class: "ls-mini-box ls-mini-box--dynamic" },
            h("strong", null, "✨ 动态棋子（每步更新）"),
            h("p", null, `只需记：人 ${board.initial.player} 号格 · 箱 ${board.initial.boxes.join("、")} 号格`))),
        h("div", { class: "ls-inline-actions" },
          button("↻ 重播编号动画", playCoordAnim, "q-btn q-btn--ghost"),
          codePeekBtn("查看代码", "Board 与 State", `interface Board {\n  width: number; height: number;\n  terrain: ("wall" | "floor" | "goal")[];\n  goals: number[];\n}\n\ninterface State {\n  player: number;  // ${board.initial.player}\n  boxes: number[]; // [${board.initial.boxes.join(", ")}]\n}`, "静态地形存一份，搜索每步只需保存轻量的 State。")));
    }

    rightCol.replaceChildren(card);
    foot.replaceChildren(
      h("span", { class: "ls-foot-hint" }, splitSolved ? "✓ 完成分类" : ""),
      button("下一步：认识「局面」 →", () => { clearTimer(); splitSolved = true; showCoords = true; step = 1; sfx("click"); renderAll(); }, "q-btn q-btn--primary"),
    );
  };

  // ---- Step 1: 亲手在第一关推箱，拍出可视化「局面快照卡」+ 同位异箱互动判断 ----
  const paintStep1 = () => {
    padWrap.hidden = false;
    pad.setRewind(history.length > 1);
    const deco = new Map<number, CellDeco>();
    for (let i = 0; i < board.terrain.length; i++) {
      if (board.terrain[i] === "void") continue;
      const isWall = board.terrain[i] === "wall";
      deco.set(i, {
        cls: isWall
          ? "ls-coord-tile is-wall"
          : i === curState.player || curState.boxes.includes(i) ? "ls-coord-tile is-dyn" : "ls-coord-tile",
        label: String(i),
      });
    }
    qb.setState(curState, false);
    qb.decorate(deco);
    boardCaption.textContent = "用方向键走两步、推一次箱子，观察右侧局面卡片变化。";

    const key = stateKey(curState);
    const demoA: State = board.initial;
    const demoB: State = makeAltBoxState(board);

    const card = h("div", { class: "ls-card" },
      h("div", { class: "ls-card-head-row" },
        h("div", null, h("span", { class: "ls-eyebrow" }, "互动 2 / 3 · 认识「局面」"), h("h3", null, "每动一步，就生成一张「局面卡片」")),
        codePeekBtn("查看代码", "局面指纹 stateKey()", `function stateKey(state: State): string {\n  // 把人物编号与所有箱子编号拼成唯一标签\n  return \`\${state.player}|\${state.boxes.join(",")}\`;\n}\n// 当前局面标签："${key}"`, "用唯一字符串标签就能瞬间查出这个局面以前来没来过。")),
      h("div", { class: "ls-state-visual" },
        miniMap(board, curState, { cell: 8 }),
        h("div", { class: "ls-state-fields" },
          h("div", { class: "ls-field-pill" }, h("small", null, "🧑 人物位置"), h("strong", null, `${curState.player} 号格（${coordLabel(board.width, curState.player)}）`)),
          h("div", { class: "ls-field-pill" }, h("small", null, "📦 箱子位置"), h("strong", null, `${curState.boxes.join("、")} 号格`)),
          h("div", { class: "ls-field-pill is-key" }, h("small", null, "🏷️ 局面标签"), h("strong", null, `${curState.player} | ${curState.boxes.join(",")}`)))),
      h("div", { class: "ls-seen-wrap" },
        h("small", null, `你已走出 ${visited.size} 张不同卡片（${movedOnce ? "✓ 已走动" : "请先走一步"} · ${pushedOnce ? "✓ 已推箱" : "再推一次箱子"}）：`),
        h("div", { class: "ls-seen-list" }, [...visited.entries()].slice(-4).map(([k, item]) =>
          h("div", { class: `ls-seen-chip${k === key ? " is-now" : ""}` },
            miniMap(board, item.state, { cell: 5 }),
            h("div", null, h("strong", null, `局面 #${item.id}`), h("small", null, `人${item.state.player}·箱${item.state.boxes.join(",")}`)))))));

    // 同位异箱互动判断
    const compareBlock = h("div", { class: "ls-compare-strip" },
      h("div", { class: "ls-same-spot" },
        h("div", { class: "ls-spot-card" }, miniMap(board, demoA, { cell: 6 }), h("strong", null, "卡片 A"), h("small", null, `人在 ${demoA.player} 格 · 箱在 ${demoA.boxes.join(",")} 格`)),
        h("span", { class: "ls-neq" }, sameSpotSolved ? "≠" : "vs"),
        h("div", { class: "ls-spot-card" }, miniMap(board, demoB, { cell: 6 }), h("strong", null, "卡片 B"), h("small", null, `人在 ${demoB.player} 格 · 箱在 ${demoB.boxes.join(",")} 格`))),
    );

    if (!sameSpotSolved) {
      compareBlock.append(quizBox({
        eyebrow: "考考你的直觉",
        question: `上面两张卡片里，人物都站在 ${demoA.player} 号格，但箱子位置不同——计算机该把它们算作同一个局面吗？`,
        choices: [
          { id: "same", label: "算同一个，因为人物坐标没变", reply: "如果把它们当成同一个，箱子推到位了算法还以为没变化呢！再想想箱子是不是也在变？" },
          { id: "diff", label: "算两个不同的局面！因为「人物 + 箱子」合起来才决定后续走法", correct: true, reply: "完全正确！这就是推箱子和普通走迷宫最大的区别：局面 = 人物位置 + 所有箱子位置！" },
        ],
        onCorrect: () => { sameSpotSolved = true; renderAll(); },
      }));
    } else {
      compareBlock.append(h("p", { class: "ls-ok-note" }, "✓ 已确认：即使人站在同一格，只要箱子位置不同，就是全新的局面！"));
    }
    card.append(compareBlock);
    rightCol.replaceChildren(card);

    foot.replaceChildren(
      button("← 上一步", () => { clearTimer(); step = 0; sfx("click"); renderAll(); }, "q-btn q-btn--ghost"),
      button("下一步：亲手连出「状态图」 →", () => { clearTimer(); step = 2; sfx("click"); renderAll(); }, "q-btn q-btn--primary"),
    );
  };

  // ---- Step 2: 玩家亲手点 4 个方向试探，连出状态转移图 ----
  const paintStep2 = () => {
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
    boardCaption.textContent = "点击右侧 4 个方向，连出相邻局面。";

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
      button("↺ 回到初始局面", () => { curState = board.initial; probedDirs.clear(); sfx("click"); renderAll(); }, "q-btn q-btn--ghost"),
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
          won ? h("span", { class: "ls-win-tag" }, "★ 通关局面！") : h("span", { class: "ls-click-tip" }, "点此跳到这个局面继续连")),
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
          h("div", null, h("span", { class: "ls-eyebrow" }, "互动 3 / 3 · 局面连成网络图"), h("h3", null, "亲自试探 4 个方向，连出「状态转移图」")),
          codePeekBtn("查看代码", "如何由一个局面生成邻居局面", `for (const dir of ["up", "down", "left", "right"]) {\n  const next = move(board, currentState, dir);\n  if (next !== null) neighbors.push(next.state);\n}`, "算法对每个局面做的事完全一样：按固定顺序试探 4 个方向，收集所有合法新局面。")),
        dirButtons,
        h("div", { class: "ls-graph-fan" },
          h("div", { class: "ls-fan-root" },
            miniMap(board, curState, { cell: 6 }),
            h("div", null, h("strong", null, "当前局面节点"), h("small", null, `人物 ${curState.player} 号格 · 箱子 ${curState.boxes.join(",")} 号格（已试探 ${probedDirs.size}/4）`))),
          branches),
        probedDirs.size === 4
          ? h("div", { class: "ls-takeaway" },
              h("strong", null, "🎉 你已经亲手把推箱子变成了算法能看懂的「图」！"),
              h("p", null, `每个局面是一个圆点，每次合法操作是一条连线。下一课直接进「${levelLabel}」，边玩边学 DFS 是怎么在这张图里探索的！`))
          : null),
    );

    foot.replaceChildren(
      button("← 上一步", () => { clearTimer(); step = 1; sfx("click"); renderAll(); }, "q-btn q-btn--ghost"),
      button(`第 02 课：直接用「${levelLabel}」边玩边学 DFS →`, () => { ctx.onComplete(); ctx.goNext(); }, "q-btn q-btn--primary"),
    );
  };

  const handleStepMove = (dir: Direction) => {
    if (step !== 1) return;
    const m = move(board, curState, dir);
    if (!m) { sfx("bump"); qb.bump(dir); return; }
    curState = m.state;
    history.push(curState);
    movedOnce = true;
    if (m.pushed) pushedOnce = true;
    const k = stateKey(curState);
    if (!visited.has(k)) visited.set(k, { state: curState, id: visited.size });
    sfx(m.pushed ? "push" : "step");
    renderAll();
  };

  const handleUndo = () => {
    if (step !== 1 || history.length <= 1) return;
    history.pop();
    curState = history[history.length - 1];
    sfx("pop");
    renderAll();
  };

  qb.onCellClick((cell) => {
    if (step === 1) {
      const d = dirBetween(board, curState.player, cell);
      if (d) handleStepMove(d);
    } else if (step === 2) {
      const d = dirBetween(board, curState.player, cell);
      if (d) {
        probedDirs.add(d);
        const m = move(board, curState, d);
        sfx(m ? "card" : "bump");
        if (probedDirs.size === 4) ctx.onComplete();
        renderAll();
      }
    }
  });

  const renderAll = () => {
    renderNav();
    if (step === 0) paintStep0();
    else if (step === 1) paintStep1();
    else paintStep2();
  };

  renderAll();

  return {
    onKey(e) {
      if (step !== 1) return false;
      const k = e.key.toLowerCase();
      if (KEY_TO_DIR[k]) { handleStepMove(KEY_TO_DIR[k]); return true; }
      if (k === "z" || k === "backspace") { handleUndo(); return true; }
      return false;
    },
  };
}
