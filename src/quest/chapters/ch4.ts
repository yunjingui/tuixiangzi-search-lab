import type { Direction } from "../../core/model.ts";
import { QUEST_MAPS } from "../levels.ts";
import { BfsStepper, DfsStepper, bfsLayers, mazeSpace, runToEnd, sokobanSpace } from "../core/engine.ts";
import { Explorer } from "../core/explorer.ts";
import { deadSquares, dirBetween, parseQuestMap } from "../core/maps.ts";
import { Ripple } from "../core/ripple.ts";
import type { SceneCtx, SceneDef, SceneInstance } from "../scene.ts";
import { Backpack } from "../ui/backpack.ts";
import { QuestBoard, type CellDeco } from "../ui/board.ts";
import { KEY_TO_DIR, makeMovePad } from "../ui/controls.ts";
import { button, h } from "../ui/dom.ts";
import { miniMap } from "../ui/minimap.ts";
import { QueueDock } from "../ui/queue.ts";
import { sfx } from "../ui/sound.ts";

// ============================================================================
// 4-1 轨迹侦探与预言家：1. 看轨迹辨算法  2. 看栈/队列预测下一个探索的状态
// ============================================================================
const scene41: SceneDef = {
  id: "4-1",
  chapter: 4,
  code: "4-1",
  title: "轨迹侦探与预言家",
  subtitle: "先从神秘足迹认出是哪位机器人留下的，再根据背包或队伍预言下一步！",
  icon: "🕵️",
  mount(ctx: SceneCtx): SceneInstance {
    let round = 0; // 0,1 = 轨迹侦探; 2,3 = 下一步预言
    let timer = 0;
    const stopTimer = () => { if (timer) { window.clearInterval(timer); timer = 0; } };
    ctx.onDestroy(stopTimer);

    const progressBar = h("div", { class: "q-stats-strip" });
    const body = h("div", { class: "q-stage-col" }, progressBar);
    ctx.stage.append(body);

    const setStepPill = (step: number, label: string) => {
      progressBar.replaceChildren(
        h("span", { class: "q-stat-pill" }, h("small", null, "进度"), h("strong", null, `第 ${step} / 4 题`)),
        h("span", { class: "q-stat-pill" }, h("small", null, "任务"), h("strong", null, label)),
      );
    };

    const runTraceRound = (idx: number, algo: "dfs" | "bfs", mapId: "m22" | "d1") => {
      stopTimer();
      ctx.side(null);
      ctx.actions.replaceChildren();
      body.replaceChildren(progressBar);
      setStepPill(idx + 1, "观察神秘足迹，判断算法");
      ctx.setGoal(`观察动画轨迹，判断使用的是哪一种算法（${idx + 1} / 4）`);

      const qm = parseQuestMap(QUEST_MAPS[mapId].rows);
      const sp = mazeSpace(qm.board, qm.board.initial.player, qm.target!);
      const runner = runToEnd(algo === "dfs" ? new DfsStepper(sp) : new BfsStepper(sp));
      const order = runner.order().map((k) => runner.stateOf(k)!.player);

      const qb = new QuestBoard(body, qm.board, { target: qm.target, tile: "clamp(34px, 4.6vw, 52px)" });
      qb.showPlayer(false);

      let cursor = 0;
      const playTrace = () => {
        stopTimer();
        cursor = 0;
        const paint = () => {
          cursor = Math.min(order.length, cursor + 1);
          const map = new Map<number, CellDeco>();
          for (let i = 0; i < cursor; i++) {
            map.set(order[i], { cls: `q-mystery${i === cursor - 1 ? " is-head" : ""}`, label: String(i + 1) });
          }
          qb.decorate(map);
          if (cursor >= order.length) stopTimer();
        };
        paint();
        timer = window.setInterval(paint, 260);
      };
      ctx.actions.append(button("↻ 重播轨迹", playTrace, "q-btn q-btn--ghost"));
      playTrace();

      void ctx.ask(
        idx === 0
          ? "数字 1, 2, 3… 是神秘机器人的访问顺序。仔细看它的扩散形状——这是哪一种算法？"
          : "再来一题！看看数字编号是「一路扎向深处」，还是「从起点一圈圈扩散」？",
        [
          {
            id: "dfs",
            label: "🔦 深度优先搜索（DFS）",
            correct: algo === "dfs",
            reply: algo === "dfs"
              ? "眼力超群！数字顺着一条通路一路递增到底，走不通才跳回岔路口，典型的 DFS！"
              : "再看数字 1 旁边的数字：起点周围近处的格子先都被标上了小数字，这是一圈圈扩散哦！",
          },
          {
            id: "bfs",
            label: "🌊 广度优先搜索（BFS）",
            correct: algo === "bfs",
            reply: algo === "bfs"
              ? "判断准确！数字像水波一样从起点由近及远一圈圈排开，正是 BFS！"
              : "看看编号顺序：它一头扎进了一条走廊一直往里标号，没有先探完起点周围所有近处哦！",
          },
        ],
      ).then(() => {
        if (!ctx.alive) return;
        stopTimer();
        if (idx === 0) runTraceRound(1, "dfs", "d1");
        else {
          ctx.achieve("detective");
          runPredictRound(2, "stack");
        }
      });
    };

    const runPredictRound = (idx: number, mode: "stack" | "queue") => {
      stopTimer();
      ctx.actions.replaceChildren();
      body.replaceChildren(progressBar);
      setStepPill(idx + 1, mode === "stack" ? "根据栈预测下一个取出的状态" : "根据队列预测下一个探索的状态");
      ctx.setGoal(
        mode === "stack" ? "点击探索背包中「下一个会被取出」的卡片！" : "点击候车区中「下一个会出发」的卡片！",
      );

      const qm = parseQuestMap(QUEST_MAPS.m22.rows);
      const sp = mazeSpace(qm.board, qm.board.initial.player, qm.target!);
      const qb = new QuestBoard(body, qm.board, { target: qm.target, tile: "clamp(42px, 5.4vw, 62px)" });
      qb.showPlayer(false);

      if (mode === "stack") {
        const stepper = new DfsStepper(sp);
        for (let i = 0; i < 4; i++) stepper.step();
        const frames = stepper.frontier();
        const map = new Map<number, CellDeco>();
        frames.forEach((s, i) => map.set(s.player, { cls: `q-foot${i === frames.length - 1 ? " is-head" : ""}`, label: `#${i + 1}` }));
        qb.decorate(map);

        const side = ctx.side("当前探索背包（栈）", "🎒");
        const pack = new Backpack(side, qm.board, { target: qm.target, cell: 5, title: "栈（请点击下一张出栈卡片）" });
        pack.sync(frames.map((s, i) => ({ key: `f${i}`, state: s })));
        ctx.say("机器人正在回溯！请直接在右侧背包里，点击【下一个会被取出】的那张卡片！", "think");
        pack.setPredict((pickedIdx) => {
          if (pickedIdx === frames.length - 1) {
            sfx("good");
            pack.mark(pickedIdx, "is-right");
            pack.setPredict(null);
            ctx.say("没错！栈是「后进先出」，永远先取出最上面那张最后放进去的卡片！", "wow");
            window.setTimeout(() => { if (ctx.alive) runPredictRound(3, "queue"); }, 1100);
          } else {
            sfx("soft");
            pack.mark(pickedIdx, "is-wrong");
            ctx.hints.struggle(1);
            ctx.say("这张卡片还压在下面呢！想想叠盘子，哪一张在最上面？", "think");
          }
        });
      } else {
        const rip = new Ripple(sp);
        rip.expand(rip.queue[0]); // 展开 0
        rip.expand(rip.queue[0]); // 展开第一个 1
        const waiting = rip.waiting();
        const map = new Map<number, CellDeco>();
        for (const n of rip.nodes.values()) {
          map.set(n.state.player, { cls: `q-layer q-layer--${n.depth % 6}${rip.isWaiting(n.key) ? " q-waiting" : " q-done-tile"}`, label: String(n.depth) });
        }
        qb.decorate(map);

        const side = ctx.side("当前候车区（队列）", "🚏");
        const dock = new QueueDock(side, qm.board, {
          target: qm.target,
          cell: 5,
          title: "队列（请点击下一位出发者）",
          onDispatch: (key) => {
            if (key === waiting[0].key) {
              sfx("good");
              dock.mark(key, "is-right");
              ctx.achieve("prophet");
              ctx.say("预言成功！队列是「先进先出」，永远由最前面的队首率先出发！", "cheer");
              window.setTimeout(() => {
                if (!ctx.alive) return;
                ctx.complete({
                  found: [
                    "沿着一条支路数字连续递增到底的是 DFS；围绕起点一圈圈数字逐层变大的是 BFS。",
                    "栈（DFS）永远从最顶部取出最后放进的状态；队列（BFS）永远从最前端取出最早排队的状态。",
                  ],
                });
              }, 900);
            } else {
              sfx("soft");
              dock.mark(key, "is-wrong");
              ctx.hints.struggle(1);
              ctx.say("它后面才来排队呢！想想食堂排队，谁先出发？", "think");
            }
          },
        });
        dock.sync(waiting.map((n) => ({ key: n.key, state: n.state, depth: n.depth })));
        ctx.say("最后一题！在右侧候车区（队列）里，请点击【下一个会被探索】的机器人卡片！", "think");
      }
    };

    ctx.setHints({
      think: () => round < 2
        ? "观察编号 1、2、3、4 的位置：全都挤在起点周围一圈是 BFS，一条直线拐弯走远是 DFS。"
        : "栈看最上面（后进先出），队列看最前面（先进先出）。",
      visual: () => "可以点击「重播轨迹」慢慢看清前 5 步的顺序！",
      demo: "queue",
    });

    runTraceRound(0, "bfs", "m22");
    return {};
  },
};

// ============================================================================
// 4-2 卡片排演与回环防迷路：3. 亲自排列状态卡片模拟执行  4. 环路中避免重复探索
// ============================================================================
const scene42: SceneDef = {
  id: "4-2",
  chapter: 4,
  code: "4-2",
  title: "卡片排演与回环迷城",
  subtitle: "先亲手排列状态卡片模拟算法顺序，再去有环路的迷城里学会绝不绕圈！",
  icon: "🗺️",
  mount(ctx: SceneCtx): SceneInstance {
    let phase: "cards" | "loop" | "done" = "cards";
    let timer = 0;
    const stopTimer = () => { if (timer) { window.clearInterval(timer); timer = 0; } };
    ctx.onDestroy(stopTimer);

    const wrap = h("div", { class: "q-stage-col" });
    ctx.stage.append(wrap);

    // ---- 第一阶段：亲手排列状态卡片模拟执行顺序 ----
    const startCardSimulation = () => {
      phase = "cards";
      ctx.side(null);
      ctx.actions.replaceChildren();
      ctx.setGoal("亲手排列 5 张状态卡片，模拟 BFS 的探索顺序", "按「由近到远、同层按上→下→左→右」依次点击卡片加入序列");

      // 简单的十字形微地图，起点在中心 (2,2)，A=上(2,1), B=右(3,2), C=上上(2,0)不可达 -> 用 5x5 清晰小图
      const rows = [
        "#######",
        "#  #  #",
        "#  @  #",
        "#  #  #",
        "#######",
      ];
      // 起点 S=(3,2)；1步：左 L=(2,2)、右 R=(4,2)；2步：左左 LL=(1,2)、右右 RR=(5,2)
      const qm = parseQuestMap(rows);
      const cell = (x: number, y: number) => y * qm.board.width + x;
      const cards = [
        { id: "S", name: "起点 (0层)", state: { player: cell(3, 2), boxes: [] }, depth: 0 },
        { id: "L", name: "左1 (1层)", state: { player: cell(2, 2), boxes: [] }, depth: 1 },
        { id: "R", name: "右1 (1层)", state: { player: cell(4, 2), boxes: [] }, depth: 1 },
        { id: "LL", name: "左2 (2层)", state: { player: cell(1, 2), boxes: [] }, depth: 2 },
        { id: "RR", name: "右2 (2层)", state: { player: cell(5, 2), boxes: [] }, depth: 2 },
      ];
      // 打乱卡片池
      const poolOrder = [cards[3], cards[1], cards[0], cards[4], cards[2]];
      let picked: typeof cards = [];

      const qb = new QuestBoard(wrap, qm.board, { tile: "46px" });
      qb.showPlayer(false);
      qb.decorate(new Map([
        [cell(3, 2), { cls: "q-layer q-layer--0", label: "S" }],
        [cell(2, 2), { cls: "q-layer q-layer--1", label: "左1" }],
        [cell(4, 2), { cls: "q-layer q-layer--1", label: "右1" }],
        [cell(1, 2), { cls: "q-layer q-layer--2", label: "左2" }],
        [cell(5, 2), { cls: "q-layer q-layer--2", label: "右2" }],
      ]));

      const slotsEl = h("div", { class: "q-seq-slots" });
      const poolEl = h("div", { class: "q-seq-pool" });
      const msg = h("p", { class: "q-side-note" }, "提示：点击下方卡片，按 BFS「先 0 层 → 再全部 1 层 → 最后全部 2 层」排成一列！");
      wrap.append(msg, slotsEl, poolEl);

      const renderCards = () => {
        slotsEl.replaceChildren(...Array.from({ length: 5 }, (_, i) => {
          const item = picked[i];
          if (!item) return h("div", { class: "q-slot is-empty" }, `第 ${i + 1} 位`);
          return button([
            miniMap(qm.board, item.state, { cell: 6 }),
            h("small", null, `${i + 1}. ${item.name}`),
          ], () => {
            picked = picked.filter((x) => x.id !== item.id);
            sfx("pop");
            renderCards();
          }, "q-slot is-filled");
        }));

        poolEl.replaceChildren(...poolOrder.map((item) => {
          const used = picked.some((p) => p.id === item.id);
          const b = button([
            miniMap(qm.board, item.state, { cell: 6 }),
            h("small", null, item.name),
          ], () => {
            if (used) return;
            picked.push(item);
            sfx("card");
            renderCards();
          }, `q-cand-card${used ? " is-used" : ""}`);
          b.disabled = used;
          return b;
        }));
      };

      const checkBtn = button("✓ 检查我的卡片顺序", () => {
        if (picked.length < 5) {
          sfx("soft");
          ctx.say("还有卡片没排进队列里呢，把 5 张都排好再检查吧！", "think");
          return;
        }
        const depths = picked.map((p) => p.depth);
        const ok = depths[0] === 0 && depths[1] === 1 && depths[2] === 1 && depths[3] === 2 && depths[4] === 2;
        if (ok) {
          sfx("good");
          ctx.say("排得太工整了！0 层 → 全部 1 层 → 全部 2 层，完美模拟了 BFS！接下来进入「回环迷城」！", "wow");
          window.setTimeout(() => { if (ctx.alive) startLoopStage(); }, 1000);
        } else {
          sfx("soft");
          ctx.hints.struggle(1);
          ctx.say("仔细看看层数顺序：BFS 必须把所有 1 层的卡片都处理完，才会轮到 2 层哦！点已排好的卡片可以拿下来重排。", "worry");
        }
      }, "q-btn q-btn--primary");
      const resetCards = button("↺ 清空重排", () => { picked = []; sfx("click"); renderCards(); }, "q-btn q-btn--ghost");
      ctx.actions.append(checkBtn, resetCards);
      renderCards();
      ctx.say("小热身：假设我们要用 BFS 探索这条走廊，请把下面 5 张状态卡片按「探索先后顺序」排好！", "happy");
    };

    // ---- 第二阶段：回环迷城，先见识“不记访问会绕圈”，再零重复收集 3 块碎片 ----
    let exp: Explorer | null = null;
    let doMoveRef: ((d: Direction) => void) | null = null;
    let doRewindRef: (() => void) | null = null;

    const startLoopStage = () => {
      phase = "loop";
      wrap.replaceChildren();
      ctx.actions.replaceChildren();

      const qm = parseQuestMap(QUEST_MAPS.m43.rows);
      const space = mazeSpace(qm.board, qm.board.initial.player, -1);
      exp = new Explorer(space);
      const remaining = new Set<number>(qm.shards);
      let demoRunning = false;
      let triedRepeat = 0;

      ctx.setGoal(`回环迷城：不重复探索，找齐碎片（0 / ${qm.shards.length}）`, "地图里有很多环形通道，留意访问标记！");
      const stats = h("div", { class: "q-stats-strip" });
      wrap.append(stats);
      const qb = new QuestBoard(wrap, qm.board, { shards: qm.shards, tile: "clamp(30px, 4.3vw, 48px)" });

      const side = ctx.side("访问记录本", "🗺️");
      const demoBtn = button("🌀 看看「不记访问」会发生什么", () => runLoopDemo(), "q-btn q-btn--ghost");
      side.append(
        h("p", { class: "q-side-note" }, "这座仓库到处都是环形走廊。如果不记下「来过哪里」，机器人会一直兜圈子！"),
        demoBtn,
      );

      const sync = (snap = false) => {
        if (!exp) return;
        qb.setState(exp.top().state, snap);
        const map = new Map<number, CellDeco>();
        for (const s of exp.visited.values()) map.set(s.player, { cls: "q-trail", label: "✓" });
        for (let i = 0; i < exp.stack.length; i++) {
          const f = exp.stack[i];
          map.set(f.state.player, { cls: `q-foot${i === exp.stack.length - 1 ? " is-head" : ""}`, dir: f.dir ?? undefined });
        }
        qb.decorate(map);
        const got = qm.shards.length - remaining.size;
        stats.replaceChildren(
          h("span", { class: "q-stat-pill" }, h("small", null, "已收集"), h("strong", null, `${got} / ${qm.shards.length}`)),
          h("span", { class: "q-stat-pill" }, h("small", null, "已标记格子"), h("strong", null, `${exp.visited.size} 格`)),
          h("span", { class: "q-stat-pill" }, h("small", null, "撞上重复"), h("strong", null, `${triedRepeat} 次`)),
        );
        pad.setRewind(exp.stack.length > 1, exp.isDeadEnd());
      };

      const runLoopDemo = () => {
        if (demoRunning) return;
        demoRunning = true;
        stopTimer();
        const bugBot = new DfsStepper(space, { useVisited: false, stepCap: 18 });
        let n = 0;
        ctx.say("瞧！关掉访问记录后，机器人会在环形走廊里一圈又一圈地死循环！", "worry");
        timer = window.setInterval(() => {
          if (!ctx.alive || bugBot.done || n >= 16) {
            stopTimer();
            demoRunning = false;
            sync(true);
            ctx.say("看到了吧！所以遇到环路时，访问记录（✓）绝对不能少。现在换你亲自出发吧！", "happy");
            return;
          }
          const ev = bugBot.step();
          n++;
          qb.setState(ev.state, false);
          qb.float(ev.state.player, `绕圈#${n}`, "red");
          sfx("step");
        }, 240);
      };

      const doMove = (dir: Direction) => {
        if (phase !== "loop" || demoRunning || !exp) return;
        const out = exp.tryMove(dir);
        if (out.kind === "wall" || out.kind === "push-blocked") { sfx("bump"); qb.bump(dir); return; }
        if (out.kind === "visited") {
          triedRepeat++;
          sfx("soft"); qb.bump(dir);
          ctx.say("那里打着 ✓ 标记，已经来过啦！绕开它或按 Z 回溯，绝不在环路里白转圈！", "think");
          sync();
          return;
        }
        if (out.kind === "back") { sfx("rewind"); sync(); return; }
        sfx("step");
        ctx.hints.progress();
        const cell = exp.top().state.player;
        if (remaining.has(cell)) {
          remaining.delete(cell);
          qb.collectShard(cell);
          qb.float(cell, "+1 碎片", "gold");
          sfx("good");
          if (remaining.size === 0) {
            phase = "done";
            if (triedRepeat === 0) ctx.achieve("nolost");
            else ctx.achieve("nolost");
            sync();
            ctx.complete({
              found: [
                "你亲手排列状态卡片模拟了 BFS 的逐层顺序。",
                "在存在环路的地图里，如果没有访问记录，搜索会永远原地绕圈。",
                "加上「已访问 ✓」标记后，每个状态最多进入一次，既安全又省力！",
              ],
              journal: {
                mapRows: QUEST_MAPS.m43.rows,
                visitOrder: exp.visitOrderCells(),
                path: exp.pathCells(),
                notes: ["我在环形迷城里用访问标记避开绕圈，收集齐了 3 块碎片。"],
                stats: { "探索格数": exp.visited.size, "回溯次数": exp.backtracks },
              },
            });
            return;
          }
        }
        sync();
      };

      const doRewind = () => {
        if (phase !== "loop" || demoRunning || !exp || exp.stack.length <= 1) return;
        if (!exp.rewind()) return;
        sfx("rewind");
        sync();
      };

      doMoveRef = doMove;
      doRewindRef = doRewind;
      const pad = makeMovePad(doMove, doRewind, "⏳ 回溯");
      ctx.actions.append(pad.el);
      qb.onCellClick((c) => {
        if (!exp) return;
        const d = dirBetween(qm.board, exp.top().state.player, c);
        if (d) doMove(d);
      });
      sync(true);
      ctx.say("欢迎来到回环迷城！先可以点右边按钮看看「不记访问」会怎样，再亲手集齐 3 块碎片吧。", "happy");
    };

    ctx.setHints({
      think: () => phase === "cards"
        ? "先放 0 层（起点），再放所有 1 层（左右各一步），最后放 2 层。"
        : "环路里碰到打着 ✓ 的格子就停下或回溯，不要反复绕圈。",
      visual: () => phase === "cards"
        ? "地图上已经标出了每个位置对应的名称和颜色层数。"
        : "所有走过的格子都留着淡色足迹和 ✓，未走过的区域还空着。",
      demo: "visited",
    });

    startCardSimulation();

    return {
      onKey(e) {
        if (phase !== "loop") return false;
        const k = e.key.toLowerCase();
        if (KEY_TO_DIR[k]) { doMoveRef?.(KEY_TO_DIR[k]); return true; }
        if (k === "z" || k === "backspace") { doRewindRef?.(); return true; }
        return false;
      },
    };
  },
};

// ============================================================================
// 4-3 策略指挥官与算法积木工坊：5. 选策略  6. 拖拽/点击逻辑积木组装 DFS & BFS 并真实运行
// ============================================================================
interface BlockDef {
  id: string;
  slot: "container" | "pop" | "visited" | "push";
  label: string;
  tone: "orange" | "blue" | "green" | "gray";
}

const BLOCKS: BlockDef[] = [
  { id: "stack", slot: "container", label: "🎒 使用探索背包（栈）", tone: "orange" },
  { id: "queue", slot: "container", label: "🚏 使用候车区（队列）", tone: "blue" },
  { id: "pop-top", slot: "pop", label: "⬆ 从最上面取出（后进先出）", tone: "orange" },
  { id: "pop-front", slot: "pop", label: "➡ 从最前面取出（先进先出）", tone: "blue" },
  { id: "check-yes", slot: "visited", label: "✓ 检查访问记录：来过就跳过", tone: "green" },
  { id: "check-no", slot: "visited", label: "🌀 不查访问记录：直接进去", tone: "gray" },
  { id: "push-neighbors", slot: "push", label: "➕ 把相邻未访问状态放进容器", tone: "green" },
];

const scene43: SceneDef = {
  id: "4-3",
  chapter: 4,
  code: "4-3",
  title: "策略选择与算法积木",
  subtitle: "先为不同任务挑选更合适的策略，再用逻辑积木亲手拼出 DFS 和 BFS 并运行验证！",
  icon: "🧩",
  mount(ctx: SceneCtx): SceneInstance {
    let phase: "strategy" | "blocks" | "done" = "strategy";
    let builtDfs = false;
    let builtBfs = false;
    let timer = 0;
    const stopTimer = () => { if (timer) { window.clearInterval(timer); timer = 0; } };
    ctx.onDestroy(stopTimer);

    const wrap = h("div", { class: "q-stage-col" });
    ctx.stage.append(wrap);

    // ---- 第一部分：根据任务目标自主选择策略 ----
    const missions = [
      {
        title: "任务一：救援电量只够走最少步数",
        desc: "仓库里每走一步消耗 1 格电，多走一步就会没电。你应该派谁出发？",
        answer: "bfs",
        why: "每步代价相同且需要保证最少步数，必须用逐层扩展的 BFS！",
      },
      {
        title: "任务二：内存极小的微型探测仪",
        desc: "仓库是一张巨大的树状矿洞，分支特别宽，但探测仪只能同时记住几十张卡片，只需要尽快找到任意一条通往出口的路。",
        answer: "dfs",
        why: "分支极宽时 BFS 的候车队列会爆满；DFS 只需存当前一条路径，非常省空间！",
      },
      {
        title: "任务三：推箱子寻找最少总移动步数",
        desc: "空走一步和推箱一步都记 1 步，要求找出总移动步数最少的推箱方案。",
        answer: "bfs",
        why: "每条搜索边代价都是 1，普通 BFS 第一次碰到箱子全部就位时，就是最少移动步数！",
      },
    ];

    const runStrategy = async () => {
      phase = "strategy";
      ctx.side(null);
      ctx.actions.replaceChildren();
      ctx.setGoal("根据任务目标，自主选择更合适的搜索策略");

      for (let i = 0; i < missions.length; i++) {
        if (!ctx.alive) return;
        const m = missions[i];
        wrap.replaceChildren(
          h("div", { class: "q-mission-card" },
            h("span", { class: "q-mission-tag" }, `策略判断 ${i + 1} / ${missions.length}`),
            h("h3", null, m.title),
            h("p", null, m.desc)),
        );
        await ctx.ask("你会为这个任务选择哪一种探索方式？", [
          { id: "dfs", label: "🔦 深度优先搜索（DFS）", correct: m.answer === "dfs", reply: m.answer === "dfs" ? m.why : "再想想看这个任务最在意的是什么（最短步数还是省空间）？" },
          { id: "bfs", label: "🌊 广度优先搜索（BFS）", correct: m.answer === "bfs", reply: m.answer === "bfs" ? m.why : "想想分支很宽时，BFS 的候车队伍会排多长？" },
        ]);
      }
      if (!ctx.alive) return;
      ctx.achieve("strategist");
      runBlocksWorkshop();
    };

    // ---- 第二部分：拖拽 / 点击逻辑积木组装 DFS 和 BFS ----
    const runBlocksWorkshop = () => {
      phase = "blocks";
      wrap.replaceChildren();
      ctx.actions.replaceChildren();
      ctx.setGoal("用逻辑积木分别拼出 DFS 和 BFS，并点击运行验证！", "可以拖拽积木进槽位，也可以直接点积木填入");

      const qm = parseQuestMap(QUEST_MAPS.m45.rows);
      const sp = mazeSpace(qm.board, qm.board.initial.player, qm.target!);

      const slots: Record<BlockDef["slot"], BlockDef | null> = {
        container: null,
        pop: null,
        visited: null,
        push: null,
      };
      let draggingId: string | null = null;

      const statusRow = h("div", { class: "q-stats-strip" });
      const workshop = h("div", { class: "q-workshop" });
      const slotsCol = h("div", { class: "q-slots-col" });
      const boardCol = h("div", { class: "q-workshop-board" });
      workshop.append(slotsCol, boardCol);
      wrap.append(statusRow, workshop);

      const qb = new QuestBoard(boardCol, qm.board, { target: qm.target, tile: "42px" });
      qb.showPlayer(false);

      const side = ctx.side("逻辑积木盒", "🧩");
      const palette = h("div", { class: "q-block-palette" });
      side.append(h("p", { class: "q-side-note" }, "把积木拖到左侧对应的程序槽位（或直接点击积木），拼好后点击下方「▶ 运行我的积木」！"), palette);

      const slotMeta: { key: BlockDef["slot"]; title: string; step: string }[] = [
        { key: "container", title: "1. 准备容器", step: "把起点放进：" },
        { key: "pop", title: "2. 取出状态", step: "每次循环时：" },
        { key: "visited", title: "3. 防绕圈判断", step: "处理状态前：" },
        { key: "push", title: "4. 扩展新状态", step: "继续探索：" },
      ];

      const renderWorkshop = () => {
        statusRow.replaceChildren(
          h("span", { class: `q-stat-pill${builtDfs ? " is-done" : ""}` }, h("small", null, "目标 1"), h("strong", null, builtDfs ? "✓ 已拼出 DFS" : "待拼出 DFS")),
          h("span", { class: `q-stat-pill${builtBfs ? " is-done" : ""}` }, h("small", null, "目标 2"), h("strong", null, builtBfs ? "✓ 已拼出 BFS" : "待拼出 BFS")),
        );

        slotsCol.replaceChildren(...slotMeta.map((m) => {
          const cur = slots[m.key];
          const el = h("div", { class: `q-prog-slot${cur ? ` is-filled q-tone-${cur.tone}` : ""}` },
            h("small", null, `${m.title} · ${m.step}`),
            cur
              ? button([cur.label, h("span", { class: "q-slot-x" }, "×")], () => { slots[m.key] = null; sfx("pop"); renderWorkshop(); }, "q-placed-block")
              : h("span", { class: "q-slot-placeholder" }, "拖入或点击右侧积木"));
          el.addEventListener("dragover", (e) => { e.preventDefault(); el.classList.add("is-over"); });
          el.addEventListener("dragleave", () => el.classList.remove("is-over"));
          el.addEventListener("drop", (e) => {
            e.preventDefault();
            el.classList.remove("is-over");
            const id = e.dataTransfer?.getData("text/plain") || draggingId;
            const blk = BLOCKS.find((b) => b.id === id);
            if (!blk) return;
            if (blk.slot !== m.key) {
              sfx("soft");
              ctx.say(`这块积木更适合放在「${slotMeta.find((x) => x.key === blk.slot)!.title}」槽位里哦！`, "think");
              return;
            }
            slots[m.key] = blk;
            sfx("card");
            renderWorkshop();
          });
          return el;
        }));

        palette.replaceChildren(...BLOCKS.map((blk) => {
          const placed = slots[blk.slot]?.id === blk.id;
          const b = button(blk.label, () => {
            slots[blk.slot] = blk;
            sfx("card");
            renderWorkshop();
          }, `q-block q-block--${blk.tone}${placed ? " is-active" : ""}`, { draggable: "true" });
          b.addEventListener("dragstart", (e) => {
            draggingId = blk.id;
            e.dataTransfer?.setData("text/plain", blk.id);
          });
          b.addEventListener("dragend", () => { draggingId = null; });
          return b;
        }));
      };

      const runProgram = () => {
        stopTimer();
        if (!slots.container || !slots.pop || !slots.visited || !slots.push) {
          sfx("soft");
          ctx.say("还有空的程序槽位呢！把 4 个步骤都填满再运行吧。", "think");
          return;
        }
        // 检查容器与取出方式是否自洽
        const isStack = slots.container.id === "stack";
        const isLifo = slots.pop.id === "pop-top";
        if (isStack !== isLifo) {
          sfx("soft");
          ctx.hints.struggle(1);
          ctx.say(
            isStack
              ? "等等！探索背包（栈）只能从「最上面」后进先出，没法从最前面取哦，改一下第 2 块积木吧！"
              : "等等！候车区（队列）讲究从「最前面」先进先出，拿最上面的就乱套啦，改一下第 2 块积木吧！",
            "worry",
          );
          return;
        }
        const useVisited = slots.visited.id === "check-yes";
        const mode: "dfs" | "bfs" = isStack ? "dfs" : "bfs";
        const runner = mode === "dfs"
          ? new DfsStepper(sp, { useVisited, stepCap: 18 })
          : new BfsStepper(sp);

        if (!useVisited && mode === "bfs") {
          ctx.say("如果不查访问记录，候车区会不断塞进重复的格子，队伍很快就会爆炸哦！试试把第 3 块换回「检查访问记录」。", "worry");
          sfx("dead");
          return;
        }

        qb.setCoreLit(false);
        qb.decorate(new Map());
        let stepNum = 0;
        ctx.say(
          !useVisited
            ? "运行中……注意看！因为没放「检查访问记录」，机器人开始在环路里绕圈了！"
            : `正在运行你亲手拼出的 ${mode.toUpperCase()} 程序！`,
          "focus",
        );

        timer = window.setInterval(() => {
          if (!ctx.alive) { stopTimer(); return; }
          const ev = runner.step();
          stepNum++;
          const map = new Map<number, CellDeco>();
          if (mode === "dfs") {
            for (const k of runner.visitedKeys()) {
              const s = runner.stateOf(k);
              if (s) map.set(s.player, { cls: "q-trail" });
            }
            runner.path().forEach((s, i, arr) => map.set(s.player, { cls: `q-foot${i === arr.length - 1 ? " is-head" : ""}` }));
          } else {
            for (const k of runner.visitedKeys()) {
              const s = runner.stateOf(k)!;
              const d = runner.depthOf(k) ?? 0;
              map.set(s.player, { cls: `q-layer q-layer--${d % 6}`, label: String(d) });
            }
          }
          qb.decorate(map);
          sfx("step");

          if (runner.done || stepNum >= 18) {
            stopTimer();
            if (!useVisited) {
              sfx("dead");
              ctx.say("果然绕圈停不下来啦！把第 3 块积木换成「✓ 检查访问记录」再运行一次吧。", "worry");
              return;
            }
            if (runner.found) {
              qb.setCoreLit(true);
              qb.ripple(qm.target!, "gold");
              sfx("good");
              if (mode === "dfs") builtDfs = true; else builtBfs = true;
              renderWorkshop();
              if (builtDfs && builtBfs) {
                phase = "done";
                ctx.achieve("builder");
                ctx.learn("code");
                ctx.say("太不可思议了！你亲手拼出了 DFS 和 BFS 两套算法，而且只换了两块积木——容器和取出方式！", "cheer");
                window.setTimeout(() => {
                  if (!ctx.alive) return;
                  ctx.complete({
                    found: [
                      "你根据不同场景的代价与空间限制，选对了最合适的搜索策略。",
                      "DFS 与 BFS 的程序骨架竟然几乎一模一样——核心区别只是「栈（后进先出）」与「队列（先进先出）」！",
                      "冒险手册的「正式算法与代码对照」现已完全解锁！",
                    ],
                  });
                }, 900);
              } else {
                const need = builtDfs ? "BFS（广度优先）" : "DFS（深度优先）";
                ctx.say(`成功运行了你拼出的 ${mode.toUpperCase()}！现在只需换掉其中两块积木，再拼出 ${need} 试试看！`, "wow");
              }
            }
          }
        }, 230);
      };

      ctx.actions.append(
        button("▶ 运行我的积木", runProgram, "q-btn q-btn--primary"),
        button("↺ 清空槽位", () => {
          stopTimer();
          slots.container = slots.pop = slots.visited = slots.push = null;
          renderWorkshop();
        }, "q-btn q-btn--ghost"),
      );
      renderWorkshop();
      ctx.say("太棒了！现在来当一回算法建筑师：把右侧的逻辑积木拼进 4 个槽位，分别组装出 DFS 和 BFS 并运行！", "happy");
    };

    ctx.setHints({
      think: () => phase === "strategy"
        ? "要找等代价最少步数就选 BFS；树极宽、内存很紧且只要可行解就选 DFS。"
        : "DFS = 栈 + 从最上面取出 + 检查访问 + 放入邻居；BFS = 队列 + 从最前面取出 + 检查访问 + 放入邻居。",
      visual: () => "积木的颜色也能帮你配对：橙色属于 DFS，蓝色属于 BFS，绿色是两者共用的！",
      demo: "stack",
    });

    void runStrategy();
    return {};
  },
};

// ============================================================================
// 4-4 陌生仓库终极挑战：无主动提示，在陌生迷宫与推箱子关卡中独立运用所学
// ============================================================================
const scene44: SceneDef = {
  id: "4-4",
  chapter: 4,
  code: "4-4",
  title: "探索大师终极试炼",
  subtitle: "不再提供主动提示！在全新的陌生仓库里，凭你自己的理解完成巡查与推箱送达。",
  icon: "👑",
  noHints: true,
  mount(ctx: SceneCtx): SceneInstance {
    let stage: "maze" | "sokoban" | "done" = "maze";
    let moveFn: ((d: Direction) => void) | null = null;
    let rewindFn: (() => void) | null = null;
    const wrap = h("div", { class: "q-stage-col" });
    ctx.stage.append(wrap);

    const startMazeTrial = () => {
      stage = "maze";
      wrap.replaceChildren();
      ctx.actions.replaceChildren();

      const qm = parseQuestMap(QUEST_MAPS.m46.rows);
      const space = mazeSpace(qm.board, qm.board.initial.player, -1);
      const exp = new Explorer(space);
      const remaining = new Set<number>(qm.shards);
      const stats = h("div", { class: "q-stats-strip" });
      wrap.append(stats);
      const qb = new QuestBoard(wrap, qm.board, { shards: qm.shards, tile: "clamp(30px, 4.3vw, 48px)" });

      const side = ctx.side("自主探索背包（栈）", "🎒");
      const pack = new Backpack(side, qm.board, { shards: qm.shards, cell: 4, title: "DFS 背包" });

      ctx.setGoal(`终极试炼 1/2：陌生仓库巡查（0 / ${qm.shards.length} 碎片）`, "无提示模式 · 自主运用深入、回溯与访问标记");

      const sync = (snap = false) => {
        qb.setState(exp.top().state, snap);
        const map = new Map<number, CellDeco>();
        for (const s of exp.visited.values()) map.set(s.player, { cls: "q-trail", label: "✓" });
        for (let i = 0; i < exp.stack.length; i++) {
          const f = exp.stack[i];
          map.set(f.state.player, { cls: `q-foot${i === exp.stack.length - 1 ? " is-head" : ""}`, dir: f.dir ?? undefined });
        }
        qb.decorate(map);
        pack.sync(exp.stack.map((f) => ({ key: f.key, state: f.state })));
        const got = qm.shards.length - remaining.size;
        stats.replaceChildren(
          h("span", { class: "q-stat-pill" }, h("small", null, "已收集"), h("strong", null, `${got} / ${qm.shards.length}`)),
          h("span", { class: "q-stat-pill" }, h("small", null, "已探索"), h("strong", null, `${exp.visited.size} 格`)),
          h("span", { class: "q-stat-pill" }, h("small", null, "回溯"), h("strong", null, `${exp.backtracks} 次`)),
        );
        pad.setRewind(exp.stack.length > 1);
      };

      const doMove = (dir: Direction) => {
        if (stage !== "maze") return;
        const out = exp.tryMove(dir);
        if (out.kind === "wall" || out.kind === "push-blocked" || out.kind === "visited") { sfx("bump"); qb.bump(dir); return; }
        if (out.kind === "back") { sfx("pop"); sync(); return; }
        sfx("step");
        const cell = exp.top().state.player;
        if (remaining.has(cell)) {
          remaining.delete(cell);
          qb.collectShard(cell);
          qb.float(cell, "+1", "gold");
          sfx("good");
          if (remaining.size === 0) {
            sync();
            ctx.say("巡查完成！接下来进入终极试炼 2/2：陌生推箱子仓库！", "cheer");
            window.setTimeout(() => { if (ctx.alive) startSokobanTrial(); }, 900);
            return;
          }
        }
        sync();
      };

      const doRewind = () => {
        if (stage !== "maze" || exp.stack.length <= 1) return;
        if (!exp.rewind()) return;
        sfx("pop");
        sync();
      };

      moveFn = doMove;
      rewindFn = doRewind;
      const pad = makeMovePad(doMove, doRewind, "⏳ 回溯");
      ctx.actions.append(pad.el);
      qb.onCellClick((c) => {
        const d = dirBetween(qm.board, exp.top().state.player, c);
        if (d) doMove(d);
      });
      sync(true);
      ctx.say("终极试炼开始！这一关我不再主动提示，完全交给你这位真正的探索大师！", "happy");
    };

    const startSokobanTrial = () => {
      stage = "sokoban";
      wrap.replaceChildren();
      ctx.actions.replaceChildren();

      const qm = parseQuestMap(QUEST_MAPS.s46.rows);
      const dead = deadSquares(qm.board);
      const space = sokobanSpace(qm.board, qm.board.initial, dead);
      const optimal = bfsLayers(space).goalDepth!;
      const exp = new Explorer(space);
      const stats = h("div", { class: "q-stats-strip" });
      wrap.append(stats);
      const qb = new QuestBoard(wrap, qm.board, { tile: "clamp(46px, 6vw, 66px)" });

      const side = ctx.side("工具箱（自主选择）", "🧰");
      const pack = new Backpack(side, qm.board, { cell: 6, title: "状态记录栈" });
      const bfsHelperBtn = button("🌊 切用 BFS 规划最短路", () => switchToBfsPlan(), "q-btn q-btn--blue");
      side.append(h("p", { class: "q-side-note" }, `挑战目标：把箱子送达目标格（最少只需要 ${optimal} 步）。你可以直接手动配合回溯推进，也可以切换 BFS 队列自行展开寻找最短路！`), bfsHelperBtn);

      ctx.setGoal(`终极试炼 2/2：陌生推箱仓库送达（理想 ${optimal} 步）`, "独立运用所学，无主动提示");

      const sync = (snap = false) => {
        qb.setState(exp.top().state, snap);
        qb.setMood("is-dim", exp.isDeadState());
        pack.sync(exp.stack.map((f) => ({ key: f.key, state: f.state, dead: space.isDead(f.state) })));
        stats.replaceChildren(
          h("span", { class: "q-stat-pill" }, h("small", null, "当前步数"), h("strong", null, `${exp.depth()} 步`)),
          h("span", { class: "q-stat-pill" }, h("small", null, "理想最少"), h("strong", null, `${optimal} 步`)),
          h("span", { class: "q-stat-pill" }, h("small", null, "探索局面"), h("strong", null, `${exp.visited.size} 个`)),
        );
        pad.setRewind(exp.stack.length > 1);
      };

      const finishMaster = (steps: number, method: string) => {
        stage = "done";
        ctx.achieve("master");
        ctx.complete({
          found: [
            `你独立完成了陌生仓库巡查与陌生推箱送达（使用 ${method}，${steps} 步完成，理想最短 ${optimal} 步）！`,
            "你已经真正理解了深度优先搜索（DFS）、广度优先搜索（BFS）、栈、队列、回溯、访问记录与推箱子状态空间。",
            "回头翻翻你的「冒险探索手册」吧——原来你刚刚一直在亲手运行经典算法！",
          ],
          journal: {
            mapRows: QUEST_MAPS.s46.rows,
            visitOrder: exp.visitOrderCells(),
            path: exp.pathCells(),
            notes: [`无提示终极试炼通关！用 ${method} 在 ${steps} 步送达能量箱。`],
            stats: { "使用策略": method, "最终步数": steps, "理想最少": optimal },
          },
        });
      };

      const switchToBfsPlan = () => {
        const rip = new Ripple(space);
        side.replaceChildren();
        const dock = new QueueDock(side, qm.board, {
          cell: 6,
          title: "自主 BFS 候车区",
          draggable: true,
          onDispatch: (k) => {
            const res = rip.expand(k);
            if (!res) return;
            sfx("ripple");
            qb.setState(res.node.state, true);
            dock.sync(rip.waiting().map((n) => ({ key: n.key, state: n.state, depth: n.depth, dead: n.dead })));
            stats.replaceChildren(
              h("span", { class: "q-stat-pill" }, h("small", null, "当前层"), h("strong", null, `第 ${rip.currentLayer()} 层`)),
              h("span", { class: "q-stat-pill" }, h("small", null, "候车局面"), h("strong", null, `${rip.queue.length} 个`)),
              h("span", { class: "q-stat-pill" }, h("small", null, "已发现"), h("strong", null, `${rip.nodes.size} 个`)),
            );
            if (res.goal) {
              qb.setState(res.goal.state, true);
              sfx("win");
              finishMaster(res.goal.depth, "自主 BFS 队列");
            }
          },
          onInspect: (item) => { if (item) qb.setState(item.state, true); },
        });
        dock.sync(rip.waiting().map((n) => ({ key: n.key, state: n.state, depth: n.depth })));
        ctx.actions.replaceChildren(button("↩ 切回手动操作", () => startSokobanTrial(), "q-btn q-btn--ghost"));
        moveFn = null;
        rewindFn = null;
      };

      const doMove = (dir: Direction) => {
        if (stage !== "sokoban") return;
        const out = exp.tryMove(dir, { allowRevisit: false });
        if (out.kind === "wall" || out.kind === "push-blocked" || out.kind === "visited") { sfx("bump"); qb.bump(dir); return; }
        if (out.kind === "back") { sfx("pop"); sync(); return; }
        sfx(out.pushed ? "push" : "step");
        sync();
        if (exp.isGoal()) finishMaster(exp.depth(), "自主推箱与回溯");
      };

      const doRewind = () => {
        if (stage !== "sokoban" || exp.stack.length <= 1) return;
        if (!exp.rewind()) return;
        sfx("pop");
        sync();
      };

      moveFn = doMove;
      rewindFn = doRewind;
      const pad = makeMovePad(doMove, doRewind, "⏳ 时光回溯");
      ctx.actions.append(pad.el);
      qb.onCellClick((c) => {
        const d = dirBetween(qm.board, exp.top().state.player, c);
        if (d) doMove(d);
      });
      sync(true);
    };

    startMazeTrial();

    return {
      onKey(e) {
        const k = e.key.toLowerCase();
        if (KEY_TO_DIR[k] && moveFn) { moveFn(KEY_TO_DIR[k]); return true; }
        if ((k === "z" || k === "backspace") && rewindFn) { rewindFn(); return true; }
        return false;
      },
    };
  },
};

export const CH4_SCENES: SceneDef[] = [scene41, scene42, scene43, scene44];
