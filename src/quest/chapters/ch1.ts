import type { Direction } from "../../core/model.ts";
import { QUEST_MAPS } from "../levels.ts";
import { mazeSpace, sokobanSpace } from "../core/engine.ts";
import { Explorer } from "../core/explorer.ts";
import { cellNeighbors, deadSquares, dirBetween, parseQuestMap } from "../core/maps.ts";
import type { SceneCtx, SceneDef, SceneInstance } from "../scene.ts";
import { Backpack } from "../ui/backpack.ts";
import { QuestBoard, type CellDeco } from "../ui/board.ts";
import { KEY_TO_DIR, makeMovePad } from "../ui/controls.ts";
import { button, h } from "../ui/dom.ts";
import { modal } from "../ui/overlay.ts";
import { sfx } from "../ui/sound.ts";
import { ExploreTree } from "../ui/tree.ts";

function buildMazeDeco(exp: Explorer, highlightForks = false, showVisitedX = false): Map<number, CellDeco> {
  const map = new Map<number, CellDeco>();
  const pathKeys = new Set(exp.stack.map((f) => f.key));
  const forkSet = highlightForks ? new Set(exp.unfinishedForks()) : null;

  for (const s of exp.visited.values()) {
    const c = s.player;
    map.set(c, { cls: exp.deadCells.has(c) ? "q-trail q-dead" : "q-trail", label: exp.deadCells.has(c) ? "×" : showVisitedX ? "✓" : "" });
  }
  for (let i = 0; i < exp.stack.length; i++) {
    const f = exp.stack[i];
    const c = f.state.player;
    const isTop = i === exp.stack.length - 1;
    const isFork = forkSet?.has(c);
    map.set(c, {
      cls: `q-foot${isTop ? " is-head" : ""}${isFork ? " q-fork-glow" : ""}${exp.isDeadEnd() && isTop ? " q-dead" : ""}`,
      dir: f.dir ?? undefined,
      label: isFork ? "?" : "",
    });
  }
  // 已经完整探索完的岔口枝条上不再重复标记
  void pathKeys;
  return map;
}

function visibleAround(exp: Explorer): { clear: Set<number>; near: Set<number> } {
  const board = exp.space.board;
  const clear = new Set<number>();
  const near = new Set<number>();
  for (const s of exp.visited.values()) {
    clear.add(s.player);
    for (const n of cellNeighbors(board, s.player)) clear.add(n.cell);
    // 点亮周边墙体，让走廊轮廓自然浮现
    const x = s.player % board.width, y = Math.floor(s.player / board.width);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= board.width || ny >= board.height) continue;
        const c = ny * board.width + nx;
        if (board.terrain[c] === "wall") clear.add(c);
        else if (!clear.has(c)) near.add(c);
      }
    }
  }
  return { clear, near };
}

function makeStatsStrip(): { el: HTMLElement; set(items: [string, string | number][]): void } {
  const el = h("div", { class: "q-stats-strip" });
  return {
    el,
    set(items) {
      el.replaceChildren(...items.map(([k, v]) => h("span", { class: "q-stat-pill" }, h("small", null, k), h("strong", null, String(v)))));
    },
  };
}

// ============================================================================
// 1-1 勇敢向前：岔路与死胡同、发光脚印、迷雾点亮（绝不出现 DFS 字眼）
// ============================================================================
const scene11: SceneDef = {
  id: "1-1",
  chapter: 1,
  code: "1-1",
  title: "勇敢向前",
  subtitle: "提着小灯走进黑暗走廊，沿着一条路大胆走下去。",
  icon: "🔦",
  mount(ctx: SceneCtx): SceneInstance {
    const qm = parseQuestMap(QUEST_MAPS.m11.rows);
    const space = mazeSpace(qm.board, qm.board.initial.player, qm.target!);
    const exp = new Explorer(space);
    let highlightForks = false;
    let sawDead = false;
    let sawForkReturn = false;
    let finished = false;

    ctx.setGoal("点亮走廊，找到遗失的能量核心", "沿着选好的路一直走，看看尽头有什么");
    const stats = makeStatsStrip();
    const wrap = h("div", { class: "q-stage-col" }, stats.el);
    ctx.stage.append(wrap);
    const qb = new QuestBoard(wrap, qm.board, { target: qm.target, tile: "clamp(34px, 4.8vw, 56px)" });

    const sync = (snap = false) => {
      qb.setState(exp.top().state, snap);
      const { clear, near } = visibleAround(exp);
      qb.fog(clear, near);
      qb.decorate(buildMazeDeco(exp, highlightForks));
      const dead = exp.isDeadEnd();
      qb.setMood("is-dim", dead);
      stats.set([
        ["当前深入", `${exp.depth()} 步`],
        ["已点亮", `${exp.visited.size} 格`],
        ["回头次数", exp.backtracks],
      ]);
      pad.setRewind(exp.stack.length > 1, dead);
    };

    const doMove = (dir: Direction) => {
      if (finished) return;
      highlightForks = false;
      const wasAtForkAfterBack = sawDead && exp.openDirs().length >= 1 && exp.backtracks > 0;
      const out = exp.tryMove(dir);
      if (out.kind === "wall" || out.kind === "push-blocked") {
        sfx("bump");
        qb.bump(dir);
        ctx.hints.struggle(1);
        return;
      }
      if (out.kind === "visited") {
        sfx("soft");
        qb.bump(dir);
        ctx.say("这条岔路刚才已经走到头啦，不用再重复走进去哦。", "think");
        return;
      }
      if (out.kind === "back") {
        sfx("rewind");
        qb.flash("is-rewind", 420);
        if (exp.openDirs().length > 0 && sawDead) {
          ctx.say("回到岔路口啦！看看还有哪条没点亮的路？", "happy");
        }
        sync();
        return;
      }
      sfx("step");
      ctx.hints.progress();
      if (wasAtForkAfterBack && !sawForkReturn) {
        sawForkReturn = true;
        ctx.achieve("return");
      }
      sync();

      if (exp.isGoal()) {
        finished = true;
        qb.setCoreLit(true);
        qb.fog(null);
        qb.ripple(qm.target!, "gold");
        ctx.achieve("brave");
        ctx.say("太棒了！你一路点亮黑暗，顺利找到了能量核心！", "cheer");
        ctx.complete({
          found: [
            "遇到岔路时，先挑一条路一直往前走，把路都点亮。",
            "前面走不通时，顺着脚印退回上一个岔路口，再换另一条路。",
            "已经探索过的路留下淡色足迹，不用白跑第二遍。",
          ],
          journal: {
            mapRows: QUEST_MAPS.m11.rows,
            visitOrder: exp.visitOrderCells(),
            path: exp.pathCells(),
            notes: ["我先选了一条路走到底，遇到死胡同再退回岔路口。"],
            stats: { "探索格数": exp.visited.size, "最终路径": `${exp.depth()} 步`, "回头次数": exp.backtracks },
          },
        });
        return;
      }
      if (exp.isDeadEnd()) {
        sawDead = true;
        sfx("dead");
        ctx.achieve("brave");
        ctx.say("前面好像走不通了……还记得上一个可以选择方向的地方吗？", "worry");
      } else if (exp.openDirs().length >= 2) {
        ctx.say("这里出现了岔路！你打算先探索哪一条呢？", "think", true);
      }
    };

    const doRewind = () => {
      if (finished || exp.stack.length <= 1) return;
      highlightForks = false;
      const res = exp.rewind();
      if (!res) return;
      sfx("rewind");
      qb.flash("is-rewind", 420);
      if (res.early) {
        ctx.say("这条路前面还能继续走哦，不想再往里探探吗？", "think", true);
      } else if (exp.openDirs().length > 0) {
        ctx.say("退回岔路口啦，试试另一个还没走过的方向吧！", "happy");
      }
      sync();
    };

    const pad = makeMovePad(doMove, doRewind, "↩ 退回一步");
    ctx.actions.append(pad.el);
    qb.onCellClick((cell) => {
      const d = dirBetween(qm.board, exp.top().state.player, cell);
      if (d) doMove(d);
    });

    ctx.setHints({
      encourage: ["慢慢走，黑暗里每一步都在帮你画出地图。", "走错了也没关系，退回岔路口换一条就好。"],
      think: () => exp.isDeadEnd()
        ? "前面已经到头了，试着一步一步退回到刚才经过的岔路口吧。"
        : "沿着当前这条通道继续走，或者退回到还有未亮方向的岔路口看看。",
      visual: () => {
        highlightForks = true;
        sync();
        const forks = exp.unfinishedForks();
        return forks.length
          ? "我在地图上用「?」轻轻标出了还有路没走完的岔路口，退回去看看吧。"
          : "当前路径上没有遗漏的岔路，继续顺着还没走过的方向前进！";
      },
      demo: "dfs",
    });

    sync(true);
    ctx.say("仓库停电了！提着小灯选一条路一直往前走，找找遗失的能量核心吧。", "happy");

    return {
      onKey(e) {
        const k = e.key.toLowerCase();
        if (KEY_TO_DIR[k]) { doMove(KEY_TO_DIR[k]); return true; }
        if (k === "z" || k === "backspace") { doRewind(); return true; }
        return false;
      },
    };
  },
};

// ============================================================================
// 1-2 学会回头：三岔仓区收集 3 块能量碎片，体验「时光回溯」与「访问标记」
// ============================================================================
const scene12: SceneDef = {
  id: "1-2",
  chapter: 1,
  code: "1-2",
  title: "学会回头",
  subtitle: "三块能量碎片藏在不同的死胡同里，用「时光回溯」有条理地找齐它们。",
  icon: "⏳",
  mount(ctx: SceneCtx): SceneInstance {
    const qm = parseQuestMap(QUEST_MAPS.m12.rows);
    const space = mazeSpace(qm.board, qm.board.initial.player, -1);
    const exp = new Explorer(space);
    const remaining = new Set<number>(qm.shards);
    let highlightForks = false;
    let finished = false;
    let askedVisited = false;

    ctx.setGoal(`找齐全部能量碎片（0 / ${qm.shards.length}）`, "走到底拿到碎片，再用「时光回溯」退回岔路");
    const stats = makeStatsStrip();
    const wrap = h("div", { class: "q-stage-col" }, stats.el);
    ctx.stage.append(wrap);
    const qb = new QuestBoard(wrap, qm.board, { shards: qm.shards, tile: "clamp(34px, 4.8vw, 56px)" });

    const sync = (snap = false) => {
      qb.setState(exp.top().state, snap);
      qb.decorate(buildMazeDeco(exp, highlightForks, true));
      const dead = exp.isDeadEnd();
      qb.setMood("is-dim", dead);
      const got = qm.shards.length - remaining.size;
      ctx.setGoal(`找齐全部能量碎片（${got} / ${qm.shards.length}）`, dead ? "这条路已到底，试试 ⏳ 时光回溯" : "沿着一条路走到底，不遗漏岔路");
      stats.set([
        ["已收集", `${got} / ${qm.shards.length}`],
        ["当前路径", `${exp.depth()} 步`],
        ["时光回溯", `${exp.backtracks} 次`],
      ]);
      pad.setRewind(exp.stack.length > 1, dead);
    };

    const doMove = (dir: Direction) => {
      if (finished) return;
      highlightForks = false;
      const out = exp.tryMove(dir);
      if (out.kind === "wall" || out.kind === "push-blocked") {
        sfx("bump"); qb.bump(dir); ctx.hints.struggle(1); return;
      }
      if (out.kind === "visited") {
        sfx("soft"); qb.bump(dir);
        if (!askedVisited) {
          askedVisited = true;
          ctx.learn("visited");
        }
        ctx.say("这个地方好像来过了，里面已经探索完，有必要再探索一次吗？", "think");
        return;
      }
      if (out.kind === "back") {
        sfx("rewind"); qb.flash("is-rewind", 420); sync(); return;
      }
      sfx("step");
      ctx.hints.progress();
      const cell = exp.top().state.player;
      if (remaining.has(cell)) {
        remaining.delete(cell);
        qb.collectShard(cell);
        qb.float(cell, "+1 碎片", "gold");
        sfx("good");
        if (remaining.size === 0) {
          finished = true;
          ctx.learn("backtrack");
          ctx.learn("visited");
          ctx.achieve("return");
          sync();
          ctx.say("三块碎片全部找齐！你已经很熟练地用回溯把所有岔路都探遍了。", "cheer");
          ctx.complete({
            found: [
              "「时光回溯」可以把状态一步步退回之前的岔路口。",
              "走完的死胡同留下淡色足迹和 ✓ 标记，避免重复白走。",
              "不断「深入 → 回溯 → 换新方向」，就能把整座仓库探遍不漏。",
            ],
            journal: {
              mapRows: QUEST_MAPS.m12.rows,
              visitOrder: exp.visitOrderCells(),
              path: exp.pathCells(),
              notes: ["我用时光回溯退回岔路口，把三条支路都检查完了。"],
              stats: { "探索格数": exp.visited.size, "回溯次数": exp.backtracks },
            },
          });
          return;
        }
        ctx.say(`拿到一块碎片！还差 ${remaining.size} 块，按 ⏳ 时光回溯退回岔路口吧。`, "wow");
      } else if (exp.isDeadEnd()) {
        sfx("dead");
        ctx.say("走到尽头啦，按 ⏳ 时光回溯（或 Z 键）退回上一个岔路口吧。", "worry");
      }
      sync();
    };

    const doRewind = () => {
      if (finished || exp.stack.length <= 1) return;
      highlightForks = false;
      const res = exp.rewind();
      if (!res) return;
      sfx("rewind");
      qb.flash("is-rewind", 420);
      ctx.learn("backtrack");
      if (exp.openDirs().length > 0) {
        ctx.achieve("return");
        ctx.say("回到岔路口啦！挑一条还没留下足迹的路继续走吧。", "happy", true);
      }
      sync();
    };

    const pad = makeMovePad(doMove, doRewind, "⏳ 时光回溯");
    ctx.actions.append(pad.el);
    qb.onCellClick((cell) => {
      const d = dirBetween(qm.board, exp.top().state.player, cell);
      if (d) doMove(d);
    });

    ctx.setHints({
      think: () => exp.isDeadEnd()
        ? "当前位置没有新路了，连续使用「时光回溯」就能退回到还有新方向的岔路口。"
        : "看看地图上哪块区域还没有淡色足迹，往那边走走看。",
      visual: () => {
        highlightForks = true;
        sync();
        return "我用「?」标出了当前路线上还留着未探索方向的岔路口。";
      },
      demo: "dfs",
    });

    sync(true);
    ctx.say("三块碎片藏在不同岔路的尽头。大胆走到底，再用「时光回溯」回头吧！", "happy");

    return {
      onKey(e) {
        const k = e.key.toLowerCase();
        if (KEY_TO_DIR[k]) { doMove(KEY_TO_DIR[k]); return true; }
        if (k === "z" || k === "backspace") { doRewind(); return true; }
        return false;
      },
    };
  },
};

// ============================================================================
// 1-3 发现探索背包：侧边状态卡片堆叠动画，自然发现「后进先出 → 栈」
// ============================================================================
const scene13: SceneDef = {
  id: "1-3",
  chapter: 1,
  code: "1-3",
  title: "发现探索背包",
  subtitle: "每走一步，小灯就往背包顶放一张地图卡；每回溯一步，就从顶部抽走一张。",
  icon: "🎒",
  mount(ctx: SceneCtx): SceneInstance {
    const qm = parseQuestMap(QUEST_MAPS.m13.rows);
    const space = mazeSpace(qm.board, qm.board.initial.player, -1);
    const exp = new Explorer(space);
    const remaining = new Set<number>(qm.shards);
    let highlightForks = false;
    let discoveredStack = false;
    let asking = false;
    let finished = false;

    ctx.setGoal(`观察右侧背包变化，找齐碎片（0 / ${qm.shards.length}）`);
    const stats = makeStatsStrip();
    const wrap = h("div", { class: "q-stage-col" }, stats.el);
    ctx.stage.append(wrap);
    const qb = new QuestBoard(wrap, qm.board, { shards: qm.shards, tile: "clamp(30px, 4.3vw, 48px)" });

    const side = ctx.side("探索背包", "🎒");
    const pack = new Backpack(side, qm.board, { shards: qm.shards, cell: 4, title: "探索背包" });
    const note = h("p", { class: "q-side-note" }, "每往前走一步，背包顶部就多一张卡片；回溯时注意看哪张卡片飞出去了！");
    side.append(note);

    const sync = (snap = false) => {
      qb.setState(exp.top().state, snap);
      qb.decorate(buildMazeDeco(exp, highlightForks, true));
      const dead = exp.isDeadEnd();
      qb.setMood("is-dim", dead);
      pack.sync(exp.stack.map((f) => ({ key: f.key, state: f.state })));
      const got = qm.shards.length - remaining.size;
      stats.set([
        ["已收集", `${got} / ${qm.shards.length}`],
        ["背包卡片", `${exp.stack.length} 张`],
        ["取出次数", exp.backtracks],
      ]);
      pad.setRewind(exp.stack.length > 1, dead);
    };

    const askStackQuestion = async () => {
      if (discoveredStack || asking || !ctx.alive) return;
      asking = true;
      pack.glow(true);
      await ctx.ask(
        "你注意到了吗？每次时光回溯，最先从背包里拿出来的是哪一张卡片？",
        [
          { id: "first", label: "最先放进去（压在最下面）的那张", reply: "再看看背包口——最下面的「起点」一直压在底下，没有先出来哦。" },
          { id: "last", label: "最后放进去（叠在最上面）的那张", correct: true, reply: "完全正确！就像一摞盘子，最后叠上去的最先被拿走。" },
          { id: "any", label: "随机抽一张", reply: "我们刚才每次回溯，都精准退回了上一步，卡片取出顺序是很整齐的哦。" },
        ],
      );
      pack.glow(false);
      asking = false;
      if (!ctx.alive) return;
      discoveredStack = true;
      ctx.achieve("backpack");
      ctx.learn("stack");
      pack.setTitle("探索背包 · 栈（后进先出）");
      note.textContent = "你发现了「后进先出」的规律！这种只从顶部放入和取出的容器，叫做「栈（Stack）」。";
      ctx.say("这种「最后放进去、最先拿出来」的本领，就叫做【栈（后进先出）】！继续找齐剩下的碎片吧。", "wow");
      if (remaining.size === 0) finishScene();
    };

    const finishScene = () => {
      if (finished) return;
      finished = true;
      ctx.complete({
        found: [
          "往前探索时，新状态卡片叠在背包最上面；回溯时，最上面的卡片最先被取出。",
          "这种「后进先出」的存放方式，在计算机科学里叫做「栈（Stack）」。",
          "背包里从底到顶的卡片，正好就是你从起点走到现在的完整路线。",
        ],
        journal: {
          mapRows: QUEST_MAPS.m13.rows,
          visitOrder: exp.visitOrderCells(),
          path: exp.pathCells(),
          notes: ["我发现了探索背包的秘密：最后放进去的卡片，最先被取出来（栈 / 后进先出）。"],
          stats: { "探索格数": exp.visited.size, "回溯取出": `${exp.backtracks} 张` },
        },
      });
    };

    const doMove = (dir: Direction) => {
      if (finished || asking) return;
      highlightForks = false;
      const out = exp.tryMove(dir);
      if (out.kind === "wall" || out.kind === "push-blocked") { sfx("bump"); qb.bump(dir); ctx.hints.struggle(1); return; }
      if (out.kind === "visited") { sfx("soft"); qb.bump(dir); ctx.say("那边已经探索过并收好卡片啦，换条新路看看吧。", "think", true); return; }
      if (out.kind === "back") { sfx("pop"); qb.flash("is-rewind", 420); sync(); maybeAsk(); return; }
      sfx("card");
      ctx.hints.progress();
      const cell = exp.top().state.player;
      if (remaining.has(cell)) {
        remaining.delete(cell);
        qb.collectShard(cell);
        qb.float(cell, "+1 碎片", "gold");
        sfx("good");
      }
      sync();
      if (remaining.size === 0) {
        if (!discoveredStack) void askStackQuestion();
        else finishScene();
        return;
      }
      if (exp.isDeadEnd()) {
        sfx("dead");
        ctx.say("到头啦！点 ⏳ 时光回溯，仔细看看右侧背包里哪张卡片飞出去了。", "think");
      }
    };

    const maybeAsk = () => {
      if (!discoveredStack && exp.backtracks >= 3) void askStackQuestion();
    };

    const doRewind = () => {
      if (finished || asking || exp.stack.length <= 1) return;
      highlightForks = false;
      if (!exp.rewind()) return;
      sfx("pop");
      qb.flash("is-rewind", 420);
      sync();
      maybeAsk();
    };

    const pad = makeMovePad(doMove, doRewind, "⏳ 取出顶部卡片（回溯）");
    ctx.actions.append(pad.el);
    qb.onCellClick((cell) => {
      const d = dirBetween(qm.board, exp.top().state.player, cell);
      if (d) doMove(d);
    });

    ctx.setHints({
      think: () => exp.isDeadEnd()
        ? "前面无路可走，从背包顶部依次取出卡片，退回到还有新方向的岔路口。"
        : "顺着还没留下足迹的走廊走到底，顺便观察背包卡片的增减。",
      visual: () => {
        highlightForks = true;
        sync();
        return "我用「?」标出了还有路没探索完的岔路口，也点亮了背包顶部。";
      },
      demo: "stack",
    });

    sync(true);
    ctx.say("我给你配了一个「探索背包」！边找碎片边观察卡片是怎么进出的吧。", "happy");

    return {
      onKey(e) {
        const k = e.key.toLowerCase();
        if (KEY_TO_DIR[k]) { doMove(KEY_TO_DIR[k]); return true; }
        if (k === "z" || k === "backspace") { doRewind(); return true; }
        return false;
      },
    };
  },
};

// ============================================================================
// 1-4 窄门货仓 & 揭晓秘密：真正的推箱子状态搜索 + 探索树 + 揭晓 DFS
// ============================================================================
const scene14: SceneDef = {
  id: "1-4",
  chapter: 1,
  code: "1-4",
  title: "能量箱与揭晓秘密",
  subtitle: "把能量箱推进目标点！小心推入死角——但别怕，时光回溯连箱子也能恢复。",
  icon: "📦",
  mount(ctx: SceneCtx): SceneInstance {
    const qm = parseQuestMap(QUEST_MAPS.s14.rows);
    const dead = deadSquares(qm.board);
    const space = sokobanSpace(qm.board, qm.board.initial, dead);
    const exp = new Explorer(space);
    let sawSameTileDiffBox = false;
    let sawDeadBox = false;
    let rescuedDeadBox = false;
    let finished = false;
    let sideTab: "pack" | "tree" = "pack";

    ctx.setGoal("把能量箱推到绿色目标点", "背包卡片现在同时记录「人物 + 箱子」的位置");
    const stats = makeStatsStrip();
    const wrap = h("div", { class: "q-stage-col" }, stats.el);
    ctx.stage.append(wrap);
    const qb = new QuestBoard(wrap, qm.board, { tile: "clamp(40px, 5.4vw, 62px)" });

    const side = ctx.side("探索背包（栈）与探索树", "📦");
    const tabPack = button("🎒 探索背包", () => setTab("pack"), "q-tab is-active");
    const tabTree = button("🌿 探索树", () => setTab("tree"), "q-tab");
    const packBox = h("div");
    const treeBox = h("div", { hidden: true });
    side.append(h("div", { class: "q-tabs" }, tabPack, tabTree), packBox, treeBox);

    const pack = new Backpack(packBox, qm.board, { cell: 6, title: "探索背包 · 栈" });
    packBox.append(h("p", { class: "q-side-note" }, "注意看小地图快照：人物和箱子的位置一起组成了一张「状态卡片」。"));
    const tree = new ExploreTree(treeBox, qm.board);
    treeBox.append(h("p", { class: "q-side-note" }, "悬停在圆点上，可以看到这个分支对应着怎样的箱子局面！"));
    tree.add({ key: exp.top().key, parent: null, state: exp.top().state });

    const setTab = (next: "pack" | "tree") => {
      sideTab = next;
      tabPack.classList.toggle("is-active", next === "pack");
      tabTree.classList.toggle("is-active", next === "tree");
      packBox.hidden = next !== "pack";
      treeBox.hidden = next !== "tree";
      if (next === "tree") tree.render(exp.stack.map((f) => f.key), exp.top().key);
    };

    const sync = (snap = false) => {
      const top = exp.top();
      qb.setState(top.state, snap);
      const isDead = exp.isDeadState();
      qb.setMood("is-dim", isDead);
      // 当前箱子布局下走过的格子用淡色脚印，当前路径上在相同箱子布局下的步骤用发光脚印
      const map = new Map<number, CellDeco>();
      const curBoxes = top.state.boxes.join(",");
      for (const c of exp.visitedCellsSameBoxes()) map.set(c, { cls: "q-trail" });
      for (const f of exp.stack) {
        if (f.state.boxes.join(",") === curBoxes) {
          map.set(f.state.player, { cls: `q-foot${f.key === top.key ? " is-head" : ""}`, dir: f.dir ?? undefined });
        }
      }
      if (isDead) {
        for (const b of top.state.boxes) if (dead.has(b)) map.set(b, { cls: "q-dead", label: "×" });
      }
      qb.decorate(map);
      pack.sync(exp.stack.map((f) => ({ key: f.key, state: f.state, dead: space.isDead(f.state) })));
      if (sideTab === "tree") tree.render(exp.stack.map((f) => f.key), top.key);
      stats.set([
        ["当前深度", `${exp.depth()} 步`],
        ["见过不同局面", `${exp.visited.size} 个`],
        ["回溯次数", exp.backtracks],
      ]);
      pad.setRewind(exp.stack.length > 1, isDead);
    };

    const openReveal = () => {
      const selected = new Set<string>();
      const options = [
        { id: "deep", text: "遇到岔路时，先挑一条路一直深入下去", ok: true },
        { id: "back", text: "走不通（或箱子卡死）时，从背包顶部取出卡片退回上一个选择点", ok: true },
        { id: "visit", text: "记录已经去过的局面，避免原地打转和重复探索", ok: true },
        { id: "short", text: "这种方法一定能保证第一次找到的就是最短路线", ok: false },
      ];
      const msg = h("p", { class: "q-choice-reply" }, "请勾选你刚才亲身体验到的规律（多选）：");
      const list = h("div", { class: "q-rule-checks" });
      const revealBtn = button("✨ 揭晓方法名称！", () => {
        if (selected.has("short")) {
          sfx("soft");
          msg.textContent = "等等～先走一条路深入，如果先选了绕远的那条路，找到的不一定最短哦！把它取消勾选再试试。";
          msg.dataset.tone = "hint";
          return;
        }
        if (!selected.has("deep") || !selected.has("back") || !selected.has("visit")) {
          sfx("soft");
          msg.textContent = "还有已经体验到的规律没勾选上呢，再回忆一下刚才的过程？";
          msg.dataset.tone = "hint";
          return;
        }
        sfx("win");
        ctx.learn("dfs");
        ctx.learn("state");
        ctx.achieve("dfs");
        ctx.progress.setRules("dfs", options.filter((o) => o.ok).map((o) => o.text));
        m.body.replaceChildren(
          h("div", { class: "q-reveal-card q-reveal--dfs" },
            h("p", { class: "q-reveal-eyebrow" }, "第一篇章 · 秘密揭晓"),
            h("h3", null, "深度优先搜索（DFS）"),
            h("p", { class: "q-reveal-sub" }, "Depth-First Search"),
            h("p", null, "恭喜你！从黑暗走廊到推箱货仓，你亲手使用的正是计算机科学中最经典的搜索方法之一——深度优先搜索！"),
            h("ul", { class: "q-reveal-list" },
              h("li", null, h("strong", null, "一路深入："), "每次选一个方向持续探索到底。"),
              h("li", null, h("strong", null, "栈（探索背包）："), "后进先出，帮我们按顺序退回上一个岔路口（回溯）。"),
              h("li", null, h("strong", null, "完整状态："), "推箱子里「人物 + 所有箱子」合起来才是一个局面。"),
              h("li", null, h("strong", null, "小提醒："), "DFS 能找到可行路线，但不保证找到的一定是最短路线！")),
            h("p", { class: "q-reveal-stats" }, `本次推箱你一共见过 ${exp.visited.size} 个不同局面，回溯了 ${exp.backtracks} 次，最终路线 ${exp.depth()} 步。`)));
        m.foot.replaceChildren(button("收进冒险手册，完成第一篇章！", () => {
          m.close();
          ctx.complete({
            found: [
              "在推箱子里，人物位置 + 所有箱子位置合起来才是一个「搜索状态」。",
              "你刚刚掌握的方法叫做「深度优先搜索（DFS）」：一路深入、遇阻用栈回溯、用访问记录避免重复。",
              "DFS 可以找到一条可行解，但并不保证最短——下一篇章我们来挑战「最短路线」！",
            ],
            journal: {
              mapRows: QUEST_MAPS.s14.rows,
              visitOrder: exp.visitOrderCells(),
              path: exp.pathCells(),
              notes: [
                "推箱子里，人站在同一格但箱子位置不同，属于不同的状态卡片。",
                "我揭晓了第一种算法：深度优先搜索（DFS）。",
              ],
              stats: { "探索局面": exp.visited.size, "最终步数": exp.depth(), "回溯次数": exp.backtracks },
            },
          });
        }, "q-btn q-btn--primary"));
      }, "q-btn q-btn--primary");

      for (const opt of options) {
        const cb = h("input", { type: "checkbox" }) as HTMLInputElement;
        cb.addEventListener("change", () => {
          if (cb.checked) selected.add(opt.id); else selected.delete(opt.id);
        });
        list.append(h("label", { class: "q-rule-item" }, cb, h("span", null, opt.text)));
      }
      const m = modal([
        h("p", null, "箱子稳稳送达！在揭晓名字之前，先用你刚才的亲身经历总结一下规律吧："),
        list,
        msg,
      ], { title: "✨ 揭晓你的探索秘密", dismissible: false, className: "q-modal--reveal" });
      m.foot.append(revealBtn);
    };

    const doMove = (dir: Direction) => {
      if (finished) return;
      const beforeBoxes = exp.top().state.boxes.join(",");
      const beforeKey = exp.top().key;
      const out = exp.tryMove(dir);
      if (out.kind === "wall" || out.kind === "push-blocked") { sfx("bump"); qb.bump(dir); ctx.hints.struggle(1); return; }
      if (out.kind === "visited") {
        sfx("soft"); qb.bump(dir);
        ctx.say(exp.isDeadState()
          ? "箱子已经卡在死角了，按 ⏳ 时光回溯把它退回之前的位置吧！"
          : "一模一样的「人物 + 箱子」局面刚才试过啦，换个走法吧。", "think");
        return;
      }
      if (out.kind === "back") {
        sfx("pop"); qb.flash("is-rewind", 420);
        if (sawDeadBox && !rescuedDeadBox && !exp.isDeadState()) {
          rescuedDeadBox = true;
          ctx.achieve("timetravel");
          ctx.say("时光倒流成功！连箱子都一起回到了之前的位置！", "wow");
        }
        sync();
        return;
      }
      sfx(out.pushed ? "push" : "step");
      ctx.hints.progress();
      const top = exp.top();
      tree.add({ key: top.key, parent: beforeKey, state: top.state, dead: space.isDead(top.state), goal: exp.isGoal() });

      // 发现“人站同一格但箱子不同”= 新状态
      if (!sawSameTileDiffBox && top.state.boxes.join(",") !== beforeBoxes) {
        // 箱子刚刚被推动了
        ctx.learn("state");
      } else if (!sawSameTileDiffBox && [...exp.visited.values()].some((s) => s.player === top.state.player && s.boxes.join(",") !== top.state.boxes.join(","))) {
        sawSameTileDiffBox = true;
        ctx.learn("state");
        ctx.say("咦！你又站回了同一格，但箱子位置变了——在背包里这是一张全新的状态卡片！", "wow");
      }

      sync();
      if (exp.isGoal()) {
        finished = true;
        tree.markGoal(top.key);
        sfx("win");
        window.setTimeout(openReveal, 450);
        return;
      }
      if (exp.isDeadState()) {
        sawDeadBox = true;
        tree.markDead(top.key);
        sfx("dead");
        ctx.say("哎呀，箱子贴墙/卡死，推不到目标了！按 ⏳ 时光回溯把人物和箱子一起恢复吧。", "worry");
      }
    };

    const doRewind = () => {
      if (finished || exp.stack.length <= 1) return;
      const wasDead = exp.isDeadState();
      if (!exp.rewind()) return;
      sfx("pop");
      qb.flash("is-rewind", 420);
      if (wasDead && !rescuedDeadBox && !exp.isDeadState()) {
        rescuedDeadBox = true;
        ctx.achieve("timetravel");
        ctx.say("太好了！时光回溯把箱子也救回来了。试着先绕到箱子另一侧推它吧。", "wow");
      }
      sync();
    };

    const pad = makeMovePad(doMove, doRewind, "⏳ 时光回溯（含箱子）");
    ctx.actions.append(pad.el);
    qb.onCellClick((cell) => {
      const d = dirBetween(qm.board, exp.top().state.player, cell);
      if (d) doMove(d);
    });

    ctx.setHints({
      think: () => exp.isDeadState()
        ? "箱子已经推不出来了，用「时光回溯」退回到推动之前的局面吧。"
        : "想把箱子往右边推，人物应该先走到箱子的哪一侧呢？注意别把箱子推进上下角落。",
      visual: () => {
        setTab("tree");
        return "我帮你打开了右侧的「探索树」：红叉代表已经卡死的局面，悬停节点可以回看每一步的箱子布局。";
      },
      demo: "state",
    });

    sync(true);
    ctx.say("正式任务来啦！把能量箱推到绿色目标点。如果推卡住了，别忘了 ⏳ 时光回溯！", "happy");

    return {
      onKey(e) {
        const k = e.key.toLowerCase();
        if (KEY_TO_DIR[k]) { doMove(KEY_TO_DIR[k]); return true; }
        if (k === "z" || k === "backspace") { doRewind(); return true; }
        return false;
      },
    };
  },
};

export const CH1_SCENES: SceneDef[] = [scene11, scene12, scene13, scene14];
