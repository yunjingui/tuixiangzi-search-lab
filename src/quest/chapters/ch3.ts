import { QUEST_MAPS, type QuestMapId } from "../levels.ts";
import { BfsStepper, DfsStepper, mazeSpace, sokobanSpace, type Metrics, type Space } from "../core/engine.ts";
import { deadSquares, parseQuestMap } from "../core/maps.ts";
import type { SceneCtx, SceneDef, SceneInstance } from "../scene.ts";
import { QuestBoard, type CellDeco } from "../ui/board.ts";
import { button, h } from "../ui/dom.ts";
import { sfx } from "../ui/sound.ts";

interface ArenaDef {
  id: QuestMapId;
  title: string;
  tag: string;
  intro: string;
  keyQuestion: string;
  choices: { id: string; label: string; correct?: boolean; reply: string }[];
  takeaway: string;
}

const ARENAS: ArenaDef[] = [
  {
    id: "d1",
    title: "近在咫尺",
    tag: "BFS 优势场",
    intro: "核心就在出发点右边 2 步！先猜猜看：按固定方向（上→下→左→右）出发，哪位机器人会先找到？",
    keyQuestion: "为什么左侧的 DFS 机器人明明离目标只有 2 步，却一直在往深处走？",
    choices: [
      { id: "blind", label: "因为 DFS 先选了「向上」，就会沿着那条路一路深入到底、走完才回头", correct: true, reply: "一针见血！DFS 像一根针往深处扎，选错第一条路就会在深处绕一大圈。" },
      { id: "broken", label: "因为 DFS 坏掉了，看不到目标", reply: "它没坏哦！只是它严格遵守「一条路走到底，走不通再回溯」的规矩。" },
    ],
    takeaway: "当目标离起点很近时，BFS 逐层扩展很快就能碰到，而 DFS 可能先一头扎进远离目标的深分支。",
  },
  {
    id: "d2",
    title: "深井宝藏",
    tag: "DFS 优势场",
    intro: "这一次，核心藏在上方一条细长的深井尽头，下方是一大片空地。你觉得哪位机器人会先找到？",
    keyQuestion: "为什么右侧的 BFS 机器人身后排着这么长的队伍、探索了这么多格子？",
    choices: [
      { id: "wide", label: "因为 BFS 必须把周围宽敞空地里更近的每一层都探完，才轮到深井尽头", correct: true, reply: "太准确了！遇到宽阔地图时，BFS 的候车区队伍会迅速变长；而选对方向的 DFS 直接一条直线冲到了终点！" },
      { id: "slow", label: "因为 BFS 走得比 DFS 慢", reply: "两位机器人每步速度一样哦，关键在于 BFS 要把所有同层近处都先排队探完。" },
    ],
    takeaway: "并不是 BFS 永远更好！在分支很宽、目标很深的场景里，DFS 往往探索更少状态、占用的队列/栈空间也更小。",
  },
  {
    id: "d3",
    title: "先到不一定最短",
    tag: "核心辨析场",
    intro: "看看这座回廊：绕上方大圈和走下方通道都能到核心。先猜猜谁会先到，再看看谁的路更短！",
    keyQuestion: "DFS 先找到了目标（18 步），BFS 后找到目标（12 步）——先找到目标，就一定走得最短吗？",
    choices: [
      { id: "no", label: "不一定！DFS 找到的只是「第一条可行路」，BFS 才保证等代价下的「最短路」", correct: true, reply: "这就是最核心的区别！先撞见终点不代表路线最短。" },
      { id: "yes", label: "先找到的一定更短", reply: "再对比一下两位机器人的「最终路径长度」数字：18 步 vs 12 步哦！" },
    ],
    takeaway: "「找到得快」和「路线最短」是两回事：DFS 追求先找到可行解，BFS 在等代价下保证最短解。",
  },
  {
    id: "d4",
    title: "初入仓库（推箱子）",
    tag: "推箱实战场",
    intro: "回到我们熟悉的推箱子第一关！看两位机器人在「人物 + 箱子」状态空间里正面交锋。",
    keyQuestion: "在推箱子中，为什么 DFS 找出的路线有 34 步，而 BFS 只需要 4 步？",
    choices: [
      { id: "state", label: "DFS 在庞大的状态空间里一路深入绕了远路；BFS 按总步数逐层扩展，第 4 层就命中目标", correct: true, reply: "完全掌握！推箱子里每移动一步都是新状态，BFS 层层搜索能在 4 步精准锁定最短解。" },
      { id: "push", label: "因为 DFS 不能推箱子", reply: "DFS 也推到目标啦，只是它先沿着其他走法深入，绕了一条 34 步的长路。" },
    ],
    takeaway: "在真实推箱子中，两种算法操作的都是「人物 + 箱子」状态，差异会比迷宫更明显！",
  },
];

const METRIC_ROWS: [keyof Metrics, string][] = [
  ["explored", "已探索状态数"],
  ["depth", "当前探索深度"],
  ["waiting", "等待探索状态数"],
  ["peak", "最多保存状态数"],
  ["pathLength", "最终路径长度"],
  ["backtracks", "回溯次数"],
];

const scene31: SceneDef = {
  id: "3-1",
  chapter: 3,
  code: "3-1",
  title: "双机器人对决实验室",
  subtitle: "同一张地图、同一个起点，让 DFS 探险号与 BFS 涟漪号同场竞技！",
  icon: "⚔️",
  mount(ctx: SceneCtx): SceneInstance {
    let arenaIdx = 0;
    let playing = false;
    let speed = 1;
    let timer = 0;
    let predicting: "dfs" | "bfs" | null = null;
    let askedKeyQuestion = false;
    let betMade = false;
    let completedArenas = new Set<string>();
    let dfs: DfsStepper | null = null;
    let bfs: BfsStepper | null = null;
    let leftBoard!: QuestBoard;
    let rightBoard!: QuestBoard;
    let curSpace!: Space;
    let curTarget: number | null = null;
    let finishBtn!: HTMLButtonElement;

    ctx.setGoal("体验至少 2 场不同结构的对决，对比 DFS 与 BFS 的特点", "支持暂停、单步、调速与「🔮 预测下一步」");

    const arenaTabs = h("div", { class: "q-arena-tabs", role: "tablist" });
    const leftHost = h("div", { class: "q-duel-col q-duel-col--dfs" });
    const rightHost = h("div", { class: "q-duel-col q-duel-col--bfs" });
    const split = h("div", { class: "q-duel-split" }, leftHost, rightHost);

    const tableBody = h("tbody");
    const table = h("table", { class: "q-metric-table" },
      h("thead", null, h("tr", null,
        h("th", null, "实时指标"),
        h("th", { class: "q-th-dfs" }, "🔦 DFS 探险号（栈）"),
        h("th", { class: "q-th-bfs" }, "🌊 BFS 涟漪号（队列）"))),
      tableBody);

    const wrap = h("div", { class: "q-stage-col q-duel-stage" }, arenaTabs, split, table);
    ctx.stage.append(wrap);

    const playBtn = button("▶ 开始对决", () => togglePlay(), "q-btn q-btn--primary");
    const stepBtn = button("⏭ 单步推进", () => { pause(); stepBoth(); }, "q-btn");
    const resetBtn = button("↻ 重置本场", () => loadArena(arenaIdx), "q-btn q-btn--ghost");
    const predictBtn = button("🔮 预测下一步", () => enterPredict(), "q-btn q-btn--gold");
    const speedSel = h("select", { class: "q-select", "aria-label": "播放速度" },
      h("option", { value: "0.5" }, "0.5× 慢速"),
      h("option", { value: "1", selected: true }, "1× 标准"),
      h("option", { value: "2" }, "2× 加速"),
      h("option", { value: "4" }, "4× 极速")) as HTMLSelectElement;
    speedSel.addEventListener("change", () => { speed = Number(speedSel.value); });
    finishBtn = button("🏆 总结对决，完成第三篇章", () => finishChapter(), "q-btn q-btn--green");
    finishBtn.hidden = true;

    ctx.actions.append(playBtn, stepBtn, predictBtn, speedSel, resetBtn, finishBtn);

    const stopTimer = () => {
      if (timer) { window.clearTimeout(timer); timer = 0; }
    };
    ctx.onDestroy(stopTimer);

    const pause = () => {
      playing = false;
      stopTimer();
      playBtn.textContent = dfs?.done && bfs?.done ? "↻ 重新播放" : "▶ 继续对决";
    };

    const schedule = () => {
      stopTimer();
      if (!playing || !ctx.alive || !dfs || !bfs) return;
      timer = window.setTimeout(() => {
        if (!playing || !ctx.alive || !dfs || !bfs) return;
        stepBoth();
        if (!dfs.done || !bfs.done) schedule();
        else pause();
      }, Math.round(340 / speed));
    };

    const togglePlay = () => {
      if (!dfs || !bfs) return;
      if (predicting) cancelPredict();
      if (dfs.done && bfs.done) {
        loadArena(arenaIdx, true);
        playing = true;
        playBtn.textContent = "⏸ 暂停";
        schedule();
        return;
      }
      if (playing) {
        pause();
      } else {
        playing = true;
        playBtn.textContent = "⏸ 暂停";
        schedule();
      }
    };

    const renderArenaTabs = () => {
      arenaTabs.replaceChildren(...ARENAS.map((a, i) => {
        const done = completedArenas.has(a.id);
        return button(
          [h("strong", null, `${done ? "✓ " : ""}${a.title}`), h("small", null, a.tag)],
          () => loadArena(i),
          `q-arena-tab${i === arenaIdx ? " is-active" : ""}${done ? " is-done" : ""}`,
        );
      }));
    };

    const decorateDuel = () => {
      if (!dfs || !bfs) return;
      const d = dfs;
      const b = bfs;
      const dm = d.metrics();
      const bm = b.metrics();
      // Left: DFS
      const dMap = new Map<number, CellDeco>();
      const curDfs = d.frontier()[d.frontier().length - 1] ?? curSpace.start;
      if (curSpace.kind === "maze") {
        for (const k of d.visitedKeys()) {
          const s = d.stateOf(k);
          if (s) dMap.set(s.player, { cls: "q-trail" });
        }
        const path = d.path();
        path.forEach((s, i) => {
          dMap.set(s.player, { cls: `q-foot${i === path.length - 1 ? " is-head" : ""}${d.found ? " q-pathmark" : ""}` });
        });
      } else {
        // 推箱子显示当前状态
        dMap.set(curDfs.player, { cls: "q-foot is-head" });
      }
      leftBoard.setState(curDfs, curSpace.kind === "sokoban");
      leftBoard.decorate(dMap);
      leftBoard.setCoreLit(d.found);

      // Right: BFS
      const bMap = new Map<number, CellDeco>();
      const bPathSet = new Set(b.found ? b.path().map((s) => curSpace.key(s)) : []);
      const bWaitSet = new Set(b.frontierKeys());
      if (curSpace.kind === "maze") {
        for (const k of b.visitedKeys()) {
          const s = b.stateOf(k)!;
          const dep = b.depthOf(k) ?? 0;
          bMap.set(s.player, {
            cls: `q-layer q-layer--${dep % 6}${bWaitSet.has(k) ? " q-waiting" : " q-done-tile"}${bPathSet.has(k) ? " q-pathmark" : ""}`,
            label: String(dep),
          });
        }
        rightBoard.showPlayer(false);
      } else {
        const curBfsKey = b.currentKey() ?? b.frontierKeys()[0];
        const curBfs = (curBfsKey ? b.stateOf(curBfsKey) : null) ?? curSpace.start;
        rightBoard.showPlayer(true);
        rightBoard.setState(curBfs, true);
        bMap.set(curBfs.player, { cls: "q-layer q-layer--1", label: String(bm.depth) });
      }
      rightBoard.decorate(bMap);
      rightBoard.setCoreLit(b.found);

      // Metrics table
      tableBody.replaceChildren(...METRIC_ROWS.map(([key, label]) => {
        const dv = dm[key];
        const bv = bm[key];
        const fmt = (v: number | null) => v === null ? (key === "pathLength" ? "搜索中…" : "—") : String(v);
        const betterD = dv !== null && bv !== null && dv < bv && key !== "depth";
        const betterB = dv !== null && bv !== null && bv < dv && key !== "depth";
        return h("tr", null,
          h("td", null, label),
          h("td", { class: betterD ? "is-better" : "" }, fmt(dv)),
          h("td", { class: betterB ? "is-better" : "" }, fmt(bv)));
      }));
    };

    const stepBoth = () => {
      if (!dfs || !bfs) return;
      let moved = false;
      if (!dfs.done) {
        const ev = dfs.step();
        moved = true;
        if (ev.kind === "found" && curTarget !== null) { leftBoard.ripple(curTarget, "gold"); sfx("good"); }
      }
      if (!bfs.done) {
        const ev = bfs.step();
        moved = true;
        if (curSpace.kind === "maze") rightBoard.ripple(ev.state.player, ev.kind === "found" ? "gold" : "blue");
        if (ev.kind === "found") sfx("good");
      }
      if (moved) sfx("step");
      decorateDuel();
      if (dfs.done && bfs.done && !askedKeyQuestion) {
        askedKeyQuestion = true;
        pause();
        void askPostRaceQuestion();
      }
    };

    const askPostRaceQuestion = async () => {
      if (!dfs || !bfs) return;
      const arena = ARENAS[arenaIdx];
      const dm = dfs.metrics(), bm = bfs.metrics();
      const firstWinner = dm.steps < bm.steps ? "DFS" : bm.steps < dm.steps ? "BFS" : "平手";
      ctx.progress.data.duelBets ??= {};
      if (ctx.progress.data.duelBets[arena.id]) ctx.progress.data.duelBets[arena.id].winner = firstWinner;
      ctx.progress.save();

      await ctx.ask(arena.keyQuestion, arena.choices);
      if (!ctx.alive) return;
      completedArenas.add(arena.id);
      renderArenaTabs();
      ctx.learn("compare");
      ctx.say(`${arena.takeaway} 试试切换到上面其他场地继续对比吧！`, "cheer");
      if (completedArenas.size >= 2) finishBtn.hidden = false;
      if (completedArenas.size === ARENAS.length) ctx.achieve("commentator");
    };

    const cancelPredict = () => {
      predicting = null;
      leftHost.classList.remove("is-predict-target");
      rightHost.classList.remove("is-predict-target");
      ctx.lumi.attach(null);
    };

    const enterPredict = () => {
      if (!dfs || !bfs) return;
      if (dfs.done && bfs.done) { ctx.say("本场对决已经结束啦，点重置或换个场地再预测吧！", "happy"); return; }
      if (curSpace.kind === "sokoban") {
        ctx.say("推箱子状态空间较复杂，切回前三张迷宫场地可以点击格子精准预测下一步哦！", "think");
        return;
      }
      pause();
      predicting = !bfs.done ? "bfs" : "dfs";
      const targetAlgo = predicting;
      leftHost.classList.toggle("is-predict-target", targetAlgo === "dfs");
      rightHost.classList.toggle("is-predict-target", targetAlgo === "bfs");
      const bar = h("div", { class: "q-choices" },
        !dfs.done ? button("预测左侧 DFS", () => { predicting = "dfs"; leftHost.classList.add("is-predict-target"); rightHost.classList.remove("is-predict-target"); }, "q-btn q-btn--ghost") : null,
        !bfs.done ? button("预测右侧 BFS", () => { predicting = "bfs"; rightHost.classList.add("is-predict-target"); leftHost.classList.remove("is-predict-target"); }, "q-btn q-btn--ghost") : null,
        !dfs.done ? button("DFS 下一步将会回溯 ↩", () => checkPredict("dfs", "back"), "q-btn q-btn--ghost") : null,
        button("取消预测", cancelPredict, "q-btn q-btn--ghost"),
      );
      ctx.say(
        targetAlgo === "bfs"
          ? "🔮 预测挑战：点击右侧棋盘上，BFS 涟漪号下一步会最先展开的格子！"
          : "🔮 预测挑战：点击左侧棋盘上，DFS 探险号下一步会走去的格子（或点「将会回溯」）！",
        "focus",
      );
      ctx.lumi.attach(bar);
    };

    const checkPredict = (algo: "dfs" | "bfs", guessKey: string) => {
      if (predicting !== algo || !dfs || !bfs) return;
      const expected = algo === "dfs" ? dfs.peekNext() : bfs.peekNext();
      if (guessKey === expected) {
        sfx("good");
        ctx.say("🎯 预测神准！你已经摸清它的探索脾气了！继续推进看看吧。", "wow");
        cancelPredict();
        stepBoth();
      } else {
        sfx("soft");
        ctx.say(
          algo === "dfs"
            ? "差一点！记得 DFS 按「上 → 下 → 左 → 右」挑第一个没走过的邻居，没有就回溯哦。"
            : "差一点！BFS 会从候车区队首取出等待最久（层号最小）的那一格哦。",
          "think",
        );
      }
    };

    const loadArena = (idx: number, skipBet = false) => {
      pause();
      cancelPredict();
      arenaIdx = idx;
      askedKeyQuestion = false;
      betMade = skipBet;
      const arena = ARENAS[idx];
      const qm = parseQuestMap(QUEST_MAPS[arena.id].rows);
      curTarget = qm.target;
      curSpace = qm.board.initial.boxes.length
        ? sokobanSpace(qm.board, qm.board.initial, deadSquares(qm.board))
        : mazeSpace(qm.board, qm.board.initial.player, qm.target!);
      dfs = new DfsStepper(curSpace);
      bfs = new BfsStepper(curSpace);

      leftHost.replaceChildren(h("div", { class: "q-duel-head q-duel-head--dfs" }, "🔦 DFS 探险号 · 一探到底"));
      rightHost.replaceChildren(h("div", { class: "q-duel-head q-duel-head--bfs" }, "🌊 BFS 涟漪号 · 层层推进"));
      const tileSize = qm.board.width >= 13 ? "clamp(18px, 2.3vw, 28px)" : qm.board.width >= 11 ? "clamp(22px, 2.7vw, 34px)" : "clamp(32px, 3.8vw, 48px)";
      leftBoard = new QuestBoard(leftHost, qm.board, { target: qm.target, tile: tileSize });
      rightBoard = new QuestBoard(rightHost, qm.board, { target: qm.target, tile: tileSize });
      leftBoard.onCellClick((c) => { if (predicting === "dfs") checkPredict("dfs", String(c)); });
      rightBoard.onCellClick((c) => { if (predicting === "bfs") checkPredict("bfs", String(c)); });

      renderArenaTabs();
      decorateDuel();
      playBtn.textContent = "▶ 开始对决";

      if (!betMade) {
        ctx.say(arena.intro, "think");
        const bar = h("div", { class: "q-choices" },
          button("我猜 🔦 DFS 先到", () => pickBet("DFS"), "q-choice"),
          button("我猜 🌊 BFS 先到", () => pickBet("BFS"), "q-choice"),
          button("直接开跑观察", () => { betMade = true; ctx.lumi.attach(null); togglePlay(); }, "q-btn q-btn--ghost"),
        );
        ctx.lumi.attach(bar);
      }
    };

    const pickBet = (bet: string) => {
      betMade = true;
      ctx.progress.data.duelBets ??= {};
      ctx.progress.data.duelBets[ARENAS[arenaIdx].id] = { bet, winner: "" };
      ctx.progress.save();
      sfx("click");
      ctx.lumi.attach(null);
      ctx.say(`下注「${bet}」成功！发令枪响，随时可以暂停、单步或点 🔮 预测下一步！`, "happy");
      togglePlay();
    };

    const finishChapter = () => {
      pause();
      ctx.achieve("commentator");
      ctx.learn("compare");
      ctx.complete({
        found: [
          "没有「永远最好」的算法：目标近或要找等代价最短路，BFS 更稳；目标在深处且分支极宽、内存有限时，DFS 往往更快更省空间。",
          "先找到目标 ≠ 走得最短：DFS 找到的是第一条可行路，BFS 在每步代价相同时保证最短路。",
          "两种算法的根本差别在于容器：栈（后进先出）让 DFS 一探到底，队列（先进先出）让 BFS 逐层扩散。",
        ],
        journal: {
          mapRows: QUEST_MAPS.d3.rows,
          visitOrder: bfs ? bfs.order().map((k) => bfs!.stateOf(k)!.player) : [],
          path: bfs ? bfs.path().map((s) => s.player) : [],
          notes: [`我对比了 ${completedArenas.size} 场不同地图的 DFS 与 BFS 对决，看到了它们各自的优势与代价。`],
          stats: { "已体验场地": `${completedArenas.size} / ${ARENAS.length}` },
        },
      });
    };

    ctx.setHints({
      think: () => "多切换上面 4 个不同结构的场地看看：第 1 场 BFS 快，第 2 场 DFS 快，第 3 场先到的反而更长！",
      visual: () => "表格中绿色高亮的数字表示该项指标更优；随时可以点「单步推进」细看每一步。",
      demo: "bfs",
    });

    loadArena(0);

    return {
      onKey(e) {
        const k = e.key.toLowerCase();
        if (k === " ") { togglePlay(); return true; }
        if (k === "arrowright") { pause(); stepBoth(); return true; }
        return false;
      },
    };
  },
};

export const CH3_SCENES: SceneDef[] = [scene31];
