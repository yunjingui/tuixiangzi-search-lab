import type { Direction } from "../../core/model.ts";
import { QUEST_MAPS } from "../levels.ts";
import { bfsLayers, mazeSpace, sokobanSpace } from "../core/engine.ts";
import { Explorer } from "../core/explorer.ts";
import { OPPOSITE, cellDistances, deadSquares, dirBetween, parseQuestMap } from "../core/maps.ts";
import { Ripple, type RNode } from "../core/ripple.ts";
import type { SceneCtx, SceneDef, SceneInstance } from "../scene.ts";
import { QuestBoard, type CellDeco } from "../ui/board.ts";
import { KEY_TO_DIR, makeMovePad } from "../ui/controls.ts";
import { button, h } from "../ui/dom.ts";
import { miniMap } from "../ui/minimap.ts";
import { modal } from "../ui/overlay.ts";
import { QueueDock } from "../ui/queue.ts";
import { sfx } from "../ui/sound.ts";
import { ExploreTree } from "../ui/tree.ts";

function makeStatsStrip(): { el: HTMLElement; set(items: [string, string | number][]): void } {
  const el = h("div", { class: "q-stats-strip" });
  return {
    el,
    set(items) {
      el.replaceChildren(...items.map(([k, v]) => h("span", { class: "q-stat-pill" }, h("small", null, k), h("strong", null, String(v)))));
    },
  };
}

/** 把 Ripple 的格子状态转成棋盘装饰。 */
function rippleMazeDeco(
  rip: Ripple,
  opts: { showArrows?: boolean; highlightMin?: boolean; trace?: readonly string[]; focusKey?: string | null } = {},
): Map<number, CellDeco> {
  const map = new Map<number, CellDeco>();
  const minD = rip.currentLayer();
  const traceSet = new Set(opts.trace ?? []);
  for (const n of rip.nodes.values()) {
    const waiting = rip.isWaiting(n.key);
    const wrong = (rip.trueDist.get(n.key) ?? n.depth) < n.depth;
    const isMin = waiting && n.depth === minD;
    const cls = [
      "q-layer",
      `q-layer--${n.depth % 6}`,
      waiting ? "q-waiting" : "q-done-tile",
      opts.highlightMin && isMin ? "q-fork-glow" : "",
      wrong ? "q-wrong-depth" : "",
      traceSet.has(n.key) ? "q-pathmark" : "",
      opts.focusKey === n.key ? "q-glow" : "",
    ].filter(Boolean).join(" ");
    map.set(n.state.player, {
      cls,
      label: String(n.depth),
      arrow: opts.showArrows && n.dir ? OPPOSITE[n.dir] : null,
      title: wrong
        ? `当前记为第 ${n.depth} 步（因为跳过了更近的格子，其实还可以更短）`
        : `从起点需要 ${n.depth} 步`,
    });
  }
  return map;
}

// ============================================================================
// 2-1 能量告急：多条可行路线，让玩家自然产生“寻找更短路线”的需求
// ============================================================================
const scene21: SceneDef = {
  id: "2-1",
  chapter: 2,
  code: "2-1",
  title: "能量告急",
  subtitle: "这座环形仓库有好几条路都能到达目标——走远了，能量可就不够啦。",
  icon: "🔋",
  mount(ctx: SceneCtx): SceneInstance {
    const qm = parseQuestMap(QUEST_MAPS.m21.rows);
    const optimal = cellDistances(qm.board, qm.board.initial.player).get(qm.target!)!;
    const space = mazeSpace(qm.board, qm.board.initial.player, qm.target!);
    let exp = new Explorer(space);
    let reachedOnce = false;
    let bestSteps: number | null = null;
    let finished = false;

    ctx.setGoal("找到能量核心，留意你一共走了多少步", `能量补给目标：尽量接近最少步数`);
    const stats = makeStatsStrip();
    const wrap = h("div", { class: "q-stage-col" }, stats.el);
    ctx.stage.append(wrap);
    const qb = new QuestBoard(wrap, qm.board, { target: qm.target, tile: "clamp(30px, 4.3vw, 48px)" });

    const sync = (snap = false) => {
      qb.setState(exp.top().state, snap);
      const map = new Map<number, CellDeco>();
      for (const s of exp.visited.values()) map.set(s.player, { cls: "q-trail" });
      for (let i = 0; i < exp.stack.length; i++) {
        const f = exp.stack[i];
        map.set(f.state.player, { cls: `q-foot${i === exp.stack.length - 1 ? " is-head" : ""}`, dir: f.dir ?? undefined });
      }
      qb.decorate(map);
      const energy = Math.max(0, optimal - exp.depth());
      stats.set([
        ["当前步数", `${exp.depth()} 步`],
        ["理想能量", reachedOnce ? `${optimal} 步以内` : `${energy} 格`],
        ["最好记录", bestSteps === null ? "—" : `${bestSteps} 步`],
      ]);
      pad.setRewind(exp.stack.length > 1);
    };

    const doneScene = () => {
      if (finished) return;
      finished = true;
      ctx.complete({
        found: [
          "当仓库里存在多条路和环路时，「一路走到黑」虽然能到达终点，但常常会绕远路。",
          `这座仓库从起点到核心最少只需要 ${optimal} 步，可光靠一条路深入很难保证一次找到它。`,
          "如果要稳稳找到最少步数的路线，我们需要一种全新的探索顺序！",
        ],
        journal: {
          mapRows: QUEST_MAPS.m21.rows,
          visitOrder: exp.visitOrderCells(),
          path: exp.pathCells(),
          notes: [`我体会到了多条路线下的绕路问题（本关最少 ${optimal} 步，我的记录是 ${bestSteps ?? exp.depth()} 步）。`],
          stats: { "我的步数": bestSteps ?? exp.depth(), "最短步数": optimal },
        },
      });
    };

    const doMove = (dir: Direction) => {
      if (finished) return;
      const out = exp.tryMove(dir, { allowRevisit: false });
      if (out.kind === "wall" || out.kind === "push-blocked") { sfx("bump"); qb.bump(dir); return; }
      if (out.kind === "visited") {
        sfx("soft"); qb.bump(dir);
        ctx.say("那里刚刚走过啦！如果想走另一条路线，可以按 Z 退回岔路口或点重开。", "think", true);
        return;
      }
      if (out.kind === "back") { sfx("rewind"); sync(); return; }
      sfx("step");
      ctx.hints.progress();
      sync();

      if (exp.isGoal()) {
        const steps = exp.depth();
        bestSteps = bestSteps === null ? steps : Math.min(bestSteps, steps);
        reachedOnce = true;
        qb.setCoreLit(true);
        qb.ripple(qm.target!, "gold");
        sfx("good");
        sync();
        if (steps > optimal) {
          ctx.say(`到达核心了！不过这一趟走了 ${steps} 步，其实有条只需要 ${optimal} 步的近路。如果我们希望步数更少，可以怎么安排探索顺序呢？`, "think");
          const bar = h("div", { class: "q-choices" },
            button("🔄 再试着找找更短的路", () => {
              exp = new Explorer(space);
              qb.setCoreLit(false);
              ctx.lumi.attach(null);
              sync(true);
              ctx.say("加油！留意每个岔路口，看看哪条路绕得更少。", "happy");
            }, "q-btn q-btn--ghost"),
            button("✨ 带着问题进入下一关 →", doneScene, "q-btn q-btn--primary"),
          );
          ctx.lumi.attach(bar);
        } else {
          ctx.say(`厉害！你正好只用了 ${steps} 步就找到了最短路线！不过换一座更复杂的仓库，怎样才能每次都稳稳保证最少步数呢？`, "wow");
          const bar = h("div", { class: "q-choices" },
            button("✨ 探索更稳妥的方法 →", doneScene, "q-btn q-btn--primary"),
          );
          ctx.lumi.attach(bar);
        }
      }
    };

    const doRewind = () => {
      if (finished || exp.stack.length <= 1) return;
      if (!exp.rewind()) return;
      sfx("rewind");
      sync();
    };

    const pad = makeMovePad(doMove, doRewind, "↩ 退回一步");
    ctx.actions.append(pad.el);
    qb.onCellClick((cell) => {
      const d = dirBetween(qm.board, exp.top().state.player, cell);
      if (d) doMove(d);
    });

    ctx.setHints({
      think: () => "这座仓库有好几条相通的走廊，先成功走到核心看看自己用了几步，再想想能不能少走几步。",
      visual: () => "发光脚印是你当前的路线，淡色足迹是你已经试过的格子。",
      demo: "dfs",
    });

    sync(true);
    ctx.say("这座仓库四通八达，但我们的能量很宝贵！先试试走到能量核心，看看用了多少步吧。", "happy");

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
// 2-2 探索波纹：派出探测机器人，逐层 0 → 1 → 2 → 3 向外扩展
// ============================================================================
const scene22: SceneDef = {
  id: "2-2",
  chapter: 2,
  code: "2-2",
  title: "探索波纹",
  subtitle: "点击发光的格子，派出小探测机器人，一圈一圈地往外探路！",
  icon: "🌊",
  mount(ctx: SceneCtx): SceneInstance {
    const qm = parseQuestMap(QUEST_MAPS.m22.rows);
    const space = mazeSpace(qm.board, qm.board.initial.player, qm.target!);
    const rip = new Ripple(space);
    let highlightMin = false;
    let firstRipple = false;
    let warnedSkip = false;
    let finished = false;

    ctx.setGoal("逐层派出探测波纹，发现能量核心", "先探完数字最小的格子，再探下一层");
    const stats = makeStatsStrip();
    const wrap = h("div", { class: "q-stage-col" }, stats.el);
    ctx.stage.append(wrap);
    const qb = new QuestBoard(wrap, qm.board, { target: qm.target, tile: "clamp(44px, 6vw, 68px)" });
    qb.showPlayer(false);

    const undoBtn = button("↩ 撤销上次派遣", () => {
      if (finished || !rip.undo()) return;
      sfx("pop");
      sync();
      ctx.say("已撤销！重新挑数字最小的发光格子派出波纹吧。", "happy");
    }, "q-btn q-btn--ghost");
    ctx.actions.append(undoBtn);

    const sync = () => {
      qb.decorate(rippleMazeDeco(rip, { showArrows: false, highlightMin }));
      const curL = rip.currentLayer();
      const waitingInLayer = rip.waiting().filter((n) => n.depth === curL).length;
      stats.set([
        ["当前探索层", curL >= 0 ? `第 ${curL} 层` : "完成"],
        ["本层待探", `${waitingInLayer} 格`],
        ["已发现", `${rip.nodes.size} 格`],
      ]);
      undoBtn.disabled = !rip.canUndo() || finished;
    };

    const dispatchCell = (cell: number) => {
      if (finished) return;
      const key = String(cell);
      const node = rip.nodes.get(key);
      if (!node) {
        sfx("soft");
        ctx.say("那里还没被波纹照亮呢，点一个正在呼吸发光的数字格子吧！", "think", true);
        return;
      }
      if (node.expanded) {
        sfx("soft");
        ctx.say("这一格已经派出过探测机器人啦，换一个还在发光的格子吧。", "think", true);
        return;
      }
      highlightMin = false;
      const res = rip.expand(key);
      if (!res) return;
      if (!firstRipple) {
        firstRipple = true;
        ctx.achieve("ripple");
      }
      sfx("ripple");
      qb.ripple(cell, "blue");
      for (const d of res.discovered) qb.sendBot(cell, d.state.player, "blue");

      if (res.skippedCloser) {
        ctx.hints.struggle(1);
        if (!warnedSkip || res.wrongLabels.length > 0) {
          warnedSkip = true;
          ctx.say(
            res.wrongLabels.length > 0
              ? `哎呀！因为跳过了更近的格子，有格子被标成了偏大的步数！可以点「撤销上次派遣」看看区别。`
              : "还有更近的地方没有探索完，现在就去更远的地方，会发生什么呢？",
            "worry",
          );
        }
      } else {
        ctx.hints.progress();
        if (res.discovered.length > 0) {
          ctx.say(`从第 ${node.depth} 层派出机器人，发现了 ${res.discovered.length} 个第 ${node.depth + 1} 层的新位置！`, "happy", true);
        } else {
          ctx.say("周围都已经发现过了，继续处理这一层剩下的格子吧。", "happy", true);
        }
      }
      sync();

      if (res.goal) {
        const goalTrue = rip.trueDist.get(res.goal.key)!;
        if (res.goal.depth > goalTrue) {
          ctx.say(`虽然碰到了核心，但因为前面跳层了，算出的步数是 ${res.goal.depth} 步，其实 ${goalTrue} 步就能到！点「撤销」按由近到远再试试吧。`, "worry");
          return;
        }
        finished = true;
        qb.setCoreLit(true);
        qb.ripple(qm.target!, "gold");
        ctx.learn("layer");
        ctx.say(`太漂亮了！波纹像水圈一样一圈圈扩出去，在第 ${res.goal.depth} 层稳稳发现了能量核心！`, "cheer");
        ctx.complete({
          found: [
            "从起点 0 出发，先把距离 1 步的地方全找到，再找距离 2 步的，像水波一样逐层扩散。",
            "每个格子上的数字，正好表示从起点到达它需要的最少步数。",
            "如果跳过更近的格子先探更远的，就可能给后面的格子标出偏大的步数！",
          ],
          journal: {
            mapRows: QUEST_MAPS.m22.rows,
            visitOrder: [...rip.nodes.values()].map((n) => n.state.player),
            path: rip.pathTo(res.goal.key).map((n) => n.state.player),
            layers: Object.fromEntries([...rip.nodes.values()].map((n) => [n.state.player, n.depth])),
            notes: [`我用探索波纹逐层扩散，在第 ${res.goal.depth} 层找到了能量核心。`],
            stats: { "探索层数": res.goal.depth, "发现格数": rip.nodes.size },
          },
        });
      }
    };

    qb.onCellClick(dispatchCell);

    ctx.setHints({
      think: () => {
        const minD = rip.currentLayer();
        return `现在还有数字为「${minD}」的格子在呼吸发光，先把所有「${minD}」都点完，再点「${minD + 1}」吧！`;
      },
      visual: () => {
        highlightMin = true;
        sync();
        return `我把当前距离最近（第 ${rip.currentLayer()} 层）的待探索格子轻轻点亮了。`;
      },
      demo: "bfs",
    });

    sync();
    ctx.say("小灯带来了新本领——「探索波纹」！先点击标着「0」的起点，看看会发生什么吧。", "happy");

    return {
      onKey(e) {
        if (e.key.toLowerCase() === "z") { undoBtn.click(); return true; }
        return false;
      },
    };
  },
};

// ============================================================================
// 2-3 排队出发与追溯最短路：候车区队列（拖拽/点击）+ 亲手回溯拼最短路 + 揭晓 BFS
// ============================================================================
const scene23: SceneDef = {
  id: "2-3",
  chapter: 2,
  code: "2-3",
  title: "排队出发与最短路",
  subtitle: "管理候车区的小机器人排队出发；找到目标后，顺着来源箭头亲手拼出最短路！",
  icon: "🚏",
  mount(ctx: SceneCtx): SceneInstance {
    const qm = parseQuestMap(QUEST_MAPS.m23.rows);
    const space = mazeSpace(qm.board, qm.board.initial.player, qm.target!);
    const rip = new Ripple(space);
    let phase: "explore" | "trace" | "verify" | "done" = "explore";
    let highlightMin = false;
    let traced: string[] = [];
    let verifyIndex = 0;
    let verifyPath: number[] = [];
    let goalNode: RNode | null = null;
    let focusKey: string | null = null;

    ctx.setGoal("管理候车区队伍，按顺序派遣小机器人", "可以点队首卡片、把卡片拖到出发台，或直接点棋盘");
    const stats = makeStatsStrip();
    const wrap = h("div", { class: "q-stage-col" }, stats.el);
    ctx.stage.append(wrap);
    const qb = new QuestBoard(wrap, qm.board, { target: qm.target, tile: "clamp(38px, 5vw, 56px)" });
    qb.showPlayer(false);

    const side = ctx.side("探索候车区", "🚏");
    const dock = new QueueDock(side, qm.board, {
      target: qm.target,
      cell: 4,
      title: "探索候车区",
      draggable: true,
      onDispatch: (key) => dispatchKey(key),
      onInspect: (item) => { focusKey = item?.key ?? null; sync(); },
    });
    const sideNote = h("p", { class: "q-side-note" }, "新发现的状态排到队尾，等待最久的排在队首。拖动卡片到出发台或直接点击就能派遣！");
    side.append(sideNote);

    const undoBtn = button("↩ 撤销派遣", () => {
      if (phase !== "explore" || !rip.undo()) return;
      sfx("pop");
      sync();
    }, "q-btn q-btn--ghost");
    const stepVerifyBtn = button("👣 沿着路线前进一步", () => advanceVerify(), "q-btn q-btn--primary");
    stepVerifyBtn.hidden = true;
    const movePad = makeMovePad((dir) => handleVerifyDir(dir));
    movePad.el.hidden = true;
    ctx.actions.append(undoBtn, movePad.el, stepVerifyBtn);

    const sync = () => {
      qb.decorate(rippleMazeDeco(rip, {
        showArrows: phase !== "explore" || rip.nodes.size > 1,
        highlightMin,
        trace: traced,
        focusKey,
      }));
      dock.sync(rip.waiting().map((n) => ({ key: n.key, state: n.state, depth: n.depth })));
      undoBtn.hidden = phase !== "explore";
      undoBtn.disabled = !rip.canUndo();
      movePad.el.hidden = phase !== "verify";
      stepVerifyBtn.hidden = phase !== "verify";

      if (phase === "explore") {
        const curL = rip.currentLayer();
        stats.set([
          ["当前层", curL >= 0 ? `第 ${curL} 层` : "—"],
          ["候车排队", `${rip.queue.length} 队`],
          ["已发现", `${rip.nodes.size} 格`],
        ]);
      } else if (phase === "trace") {
        stats.set([
          ["正在追溯", `已连 ${traced.length} 格`],
          ["目标步数", `${goalNode?.depth ?? 0} 步`],
          ["提示", "顺着箭头往起点点"],
        ]);
      } else if (phase === "verify") {
        stats.set([
          ["亲自验证", `${verifyIndex} / ${verifyPath.length - 1} 步`],
          ["起点 → 核心", "一步步走过去验证！"],
        ]);
      }
    };

    const dispatchKey = (key: string) => {
      if (phase !== "explore") return;
      const node = rip.nodes.get(key);
      if (!node || !rip.isWaiting(key)) return;
      highlightMin = false;
      const res = rip.expand(key);
      if (!res) return;
      sfx("ripple");
      qb.ripple(node.state.player, "blue");
      for (const d of res.discovered) qb.sendBot(node.state.player, d.state.player, "blue");

      if (res.skippedCloser) {
        ctx.hints.struggle(1);
        ctx.say("还有更近的地方没有探索完，现在就去更远的地方，会发生什么呢？", "worry");
      } else if (!res.wasFront) {
        ctx.say("同层先走哪格都行，不过严格从队首拿会更有条理哦！", "think", true);
      } else {
        ctx.hints.progress();
      }
      sync();

      if (res.goal) {
        const trueD = rip.trueDist.get(res.goal.key)!;
        if (res.goal.depth > trueD) {
          ctx.say(`发现目标时记了 ${res.goal.depth} 步，因为之前跳过前面排队的啦（其实 ${trueD} 步就能到）。撤销几步再试试吧！`, "worry");
          return;
        }
        goalNode = res.goal;
        if (rip.outOfOrder === 0) ctx.achieve("orderly");
        qb.setCoreLit(true);
        qb.ripple(qm.target!, "gold");
        sfx("good");
        phase = "trace";
        traced = [goalNode.key];
        ctx.setGoal("亲手拼出最短路线！", `从终点（${goalNode.depth}）顺着小箭头一步步点回起点（0）`);
        ctx.say(`在第 ${goalNode.depth} 层发现核心了！我不直接画答案——请顺着格子角落的来源箭头，从终点一步步点回「0」！`, "wow");
        sideNote.textContent = "现在是追溯阶段：每个格子的小箭头都指向「我是从哪一格来的」。";
        sync();
      }
    };

    const handleTraceClick = (cell: number) => {
      const tipKey = traced[traced.length - 1];
      const tip = rip.nodes.get(tipKey)!;
      if (tip.parent === String(cell)) {
        traced.push(String(cell));
        sfx("card");
        ctx.hints.progress();
        sync();
        if (tip.parent === String(qm.board.initial.player)) {
          // 追溯完成，进入亲自验证阶段
          verifyPath = [...traced].reverse().map(Number);
          verifyIndex = 0;
          phase = "verify";
          qb.showPlayer(true);
          qb.setState({ player: verifyPath[0], boxes: [] }, true);
          ctx.setGoal("亲自走一遍你拼出的路线，验证步数！", `按方向键或点「前进一步」走完 ${verifyPath.length - 1} 步`);
          ctx.say(`拼出来了！一共 ${verifyPath.length - 1} 步。现在亲自沿着这条路走一遍，验证一下吧！`, "cheer");
          sync();
        }
      } else {
        sfx("soft");
        ctx.hints.struggle(1);
        ctx.say("看看当前高亮格子角落的小箭头，它指着自己是从哪一格过来的哦！", "think");
      }
    };

    const advanceVerify = () => {
      if (phase !== "verify" || verifyIndex >= verifyPath.length - 1) return;
      verifyIndex++;
      qb.setState({ player: verifyPath[verifyIndex], boxes: [] });
      sfx("step");
      sync();
      if (verifyIndex === verifyPath.length - 1) void openBfsReveal();
    };

    const handleVerifyDir = (dir: Direction) => {
      if (phase !== "verify" || verifyIndex >= verifyPath.length - 1) return;
      const expected = dirBetween(qm.board, verifyPath[verifyIndex], verifyPath[verifyIndex + 1]);
      if (dir === expected) advanceVerify();
      else {
        sfx("soft");
        qb.bump(dir);
        ctx.say("偏离刚才拼好的最短路线啦，顺着高亮的路线走走看！", "think", true);
      }
    };

    const openBfsReveal = async () => {
      phase = "done";
      ctx.achieve("shortest");
      sfx("win");
      await ctx.ask(
        "验证成功！先考考你的观察：在候车区里，新发现的排在队尾，每次最先出发的是谁？",
        [
          { id: "rear", label: "刚刚排到队尾的那一个", reply: "如果拿最后放进去的，就又变成背包（栈）啦！回想一下我们是怎么排队的？" },
          { id: "front", label: "排在最前面、等得最久的那一个（先进先出）", correct: true, reply: "没错！先排队先出发，这种「先进先出」的队伍就叫做【队列（Queue）】！" },
        ],
      );
      if (!ctx.alive) return;
      ctx.learn("queue");
      dock.setTitle("探索候车区 · 队列（先进先出）");

      await ctx.ask(
        "那再想想：每走一步消耗相同（都是 1 步），为什么按层探索时，第一次碰到目标就一定是最少步数？",
        [
          { id: "luck", label: "因为运气好，刚好猜中了近路", reply: "可不只是运气哦！想想在碰到第 10 层之前，我们把第 1～9 层都怎么处理了？" },
          { id: "allcloser", label: "因为所有步数更少的位置都已经探完了，不可能还有更近的路", correct: true, reply: "太透彻了！只要每一步代价相同，一层一层探完再进下一层，第一次找到的目标必然是最短的！" },
        ],
      );
      if (!ctx.alive) return;
      ctx.learn("bfs");
      ctx.learn("shortest");
      ctx.achieve("bfs");
      ctx.progress.setRules("bfs", [
        "新发现的状态排到候车区队尾，每次从队首取出最先到的状态（队列 / 先进先出）。",
        "先探完所有距离为 k 步的状态，再探索 k+1 步的状态（逐层扩展）。",
        "当每步代价相同时，第一次发现目标就一定是最少步数（最短路径）。",
      ]);

      const m = modal(
        h("div", { class: "q-reveal-card q-reveal--bfs" },
          h("p", { class: "q-reveal-eyebrow" }, "第二篇章 · 秘密揭晓"),
          h("h3", null, "广度优先搜索（BFS）"),
          h("p", { class: "q-reveal-sub" }, "Breadth-First Search"),
          h("p", null, "你刚刚亲手掌握了第二种经典探索方法——广度优先搜索！"),
          h("ul", { class: "q-reveal-list" },
            h("li", null, h("strong", null, "层层推进："), "像水波一样从 0 → 1 → 2 → … 由近及远扩展。"),
            h("li", null, h("strong", null, "队列（候车区）："), "先进先出，保证更近的层一定先探完。"),
            h("li", null, h("strong", null, "等代价最短路："), "每步代价相同时，首次发现目标必是最少步数。"),
            h("li", null, h("strong", null, "来源标记："), "记下每个状态是从哪来的，就能从终点倒推回起点。"))),
        { title: "🌊 揭晓你的新算法", dismissible: false, className: "q-modal--reveal" },
      );
      m.foot.append(button("收进冒险手册！", () => {
        m.close();
        ctx.complete({
          found: [
            "候车区「先排队的先出发（先进先出）」的结构叫做「队列（Queue）」。",
            "利用队列逐层扩展的方法叫做「广度优先搜索（BFS）」。",
            "在每步代价相同的前提下，BFS 第一次找到目标时，沿来源箭头倒推出来的路线一定是最短的！",
          ],
          journal: {
            mapRows: QUEST_MAPS.m23.rows,
            visitOrder: [...rip.nodes.values()].map((n) => n.state.player),
            path: verifyPath,
            layers: Object.fromEntries([...rip.nodes.values()].map((n) => [n.state.player, n.depth])),
            notes: [`我用队列管理候车区，亲自追溯并验证了 ${verifyPath.length - 1} 步最短路线，揭晓了 BFS！`],
            stats: { "最短步数": verifyPath.length - 1, "发现格数": rip.nodes.size, "插队次数": rip.outOfOrder },
          },
        });
      }, "q-btn q-btn--primary"));
    };

    qb.onCellClick((cell) => {
      if (phase === "explore") dispatchKey(String(cell));
      else if (phase === "trace") handleTraceClick(cell);
      else if (phase === "verify") {
        const d = dirBetween(qm.board, verifyPath[verifyIndex], cell);
        if (d) handleVerifyDir(d);
      }
    });

    ctx.setHints({
      think: () => {
        if (phase === "explore") return "看看右侧候车区排在最前面（队首）的机器人，把它拖到出发台或点它出发吧！";
        if (phase === "trace") return "观察当前亮着黄框的格子角落的小箭头，点击箭头指着的那个相邻格子。";
        return "按方向键或点「沿着路线前进一步」，亲自把拼好的路线走完！";
      },
      visual: () => {
        if (phase === "explore") {
          highlightMin = true;
          dock.glow(true);
          window.setTimeout(() => dock.glow(false), 1800);
          sync();
          return "我点亮了候车区以及当前最近一层的待探索格子。";
        }
        return "顺着格子角落的来源箭头一步步往回点就行！";
      },
      demo: () => (phase === "trace" ? "trace" : "queue"),
    });

    sync();
    ctx.say("欢迎来到候车区！新发现的位置都会排队等在右边。把队首机器人派出去吧（也可以按空格键）！", "happy");

    return {
      onKey(e) {
        const k = e.key.toLowerCase();
        if (phase === "explore" && (k === " " || k === "enter")) {
          if (rip.queue.length) dispatchKey(rip.queue[0]);
          return true;
        }
        if (phase === "explore" && k === "z") { undoBtn.click(); return true; }
        if (phase === "verify" && KEY_TO_DIR[k]) { handleVerifyDir(KEY_TO_DIR[k]); return true; }
        if (phase === "verify" && (k === " " || k === "enter")) { advanceVerify(); return true; }
        return false;
      },
    };
  },
};

// ============================================================================
// 2-4 分身货仓：真实推箱子中的 BFS 独立分支状态 + 探索树 + 步数 vs 推箱次数
// ============================================================================
const scene24: SceneDef = {
  id: "2-4",
  chapter: 2,
  code: "2-4",
  title: "平行分身货仓",
  subtitle: "推箱子里的 BFS：每个排队卡片都存着独立的「人物 + 箱子」快照，分支之间互不干扰！",
  icon: "🪞",
  mount(ctx: SceneCtx): SceneInstance {
    const qm = parseQuestMap(QUEST_MAPS.s25.rows);
    const dead = deadSquares(qm.board);
    const space = sokobanSpace(qm.board, qm.board.initial, dead);
    const optimal = bfsLayers(space).goalDepth!;
    const rip = new Ripple(space);
    let phase: "explore" | "trace" | "verify" | "done" = "explore";
    let sideTab: "queue" | "tree" = "queue";
    let shownKey = rip.queue[0];
    let goalNode: RNode | null = null;
    let traced: RNode[] = [];
    let verifyIndex = 0;
    let verifyNodes: RNode[] = [];
    let manualDispatches = 0;
    let sawParallelBoxes = false;

    ctx.setGoal("用队列逐层扩展推箱局面，找到最少移动步数", "每移动或推箱 1 次计 1 步（等代价），悬停卡片可预览独立局面");
    const stats = makeStatsStrip();
    const traceStrip = h("div", { class: "q-trace-cards", hidden: true });
    const wrap = h("div", { class: "q-stage-col" }, stats.el);
    ctx.stage.append(wrap);
    const qb = new QuestBoard(wrap, qm.board, { tile: "clamp(46px, 6vw, 66px)" });
    wrap.append(traceStrip);

    const side = ctx.side("候车区（队列）与状态树", "🪞");
    const tabQ = button("🚏 候车区", () => setTab("queue"), "q-tab is-active");
    const tabT = button("🌿 搜索树", () => setTab("tree"), "q-tab");
    const qBox = h("div");
    const tBox = h("div", { hidden: true });
    side.append(h("div", { class: "q-tabs" }, tabQ, tabT), qBox, tBox);

    const dock = new QueueDock(qBox, qm.board, {
      cell: 6,
      title: "平行局面队列",
      draggable: true,
      onDispatch: (k) => dispatchKey(k),
      onInspect: (item) => {
        if (item) {
          qb.setState(item.state, true);
          stats.set([
            ["正在预览", `第 ${item.depth} 层分身局面`],
            ["候车队列", `${rip.queue.length} 个独立局面`],
            ["已发现", `${rip.nodes.size} 个局面`],
          ]);
        } else sync();
      },
    });
    qBox.append(h("p", { class: "q-side-note" }, "提示：这里以「最少移动步数」为目标，走一步和推箱一步代价都是 1，所以普通 BFS 保证最少步数；若要算「最少推箱次数」，空走代价为 0、推箱为 1，边代价不同就不能直接用普通 BFS。"));

    const tree = new ExploreTree(tBox, qm.board);
    tBox.append(h("p", { class: "q-side-note" }, "每个节点是一个完整的「人物 + 箱子」状态，分支之间箱子位置互不影响！"));
    tree.add({ key: shownKey, parent: null, state: qm.board.initial });

    const setTab = (next: "queue" | "tree") => {
      sideTab = next;
      tabQ.classList.toggle("is-active", next === "queue");
      tabT.classList.toggle("is-active", next === "tree");
      qBox.hidden = next !== "queue";
      tBox.hidden = next !== "tree";
      if (next === "tree") renderTree();
    };

    const renderTree = () => {
      const labels = new Map<string, string>();
      for (const n of rip.nodes.values()) labels.set(n.key, String(n.depth));
      tree.render(traced.map((n) => n.key), shownKey, labels);
    };

    const layerBtn = button("🌊 依次派完当前层", () => {
      if (phase !== "explore" || !rip.queue.length) return;
      const curD = rip.currentLayer();
      while (rip.queue.length && rip.nodes.get(rip.queue[0])!.depth === curD && phase === "explore") {
        dispatchKey(rip.queue[0], true);
      }
    }, "q-btn q-btn--ghost");
    layerBtn.hidden = true;

    const undoBtn = button("↩ 撤销派遣", () => {
      if (phase !== "explore" || !rip.undo()) return;
      sfx("pop");
      shownKey = rip.queue[0] ?? shownKey;
      sync();
    }, "q-btn q-btn--ghost");

    const stepVerifyBtn = button("▶ 执行下一步验证", () => advanceVerify(), "q-btn q-btn--primary");
    stepVerifyBtn.hidden = true;
    ctx.actions.append(undoBtn, layerBtn, stepVerifyBtn);

    const sync = () => {
      const node = rip.nodes.get(shownKey) ?? rip.front() ?? [...rip.nodes.values()][0];
      if (node) qb.setState(node.state, true);
      dock.sync(rip.waiting().map((n) => ({
        key: n.key,
        state: n.state,
        depth: n.depth,
        dead: n.dead,
        label: n.dead ? "死角" : undefined,
      })));
      if (sideTab === "tree") renderTree();
      undoBtn.hidden = phase !== "explore";
      undoBtn.disabled = !rip.canUndo();
      layerBtn.hidden = phase !== "explore" || manualDispatches < 4;
      stepVerifyBtn.hidden = phase !== "verify";
      traceStrip.hidden = phase !== "trace" && phase !== "verify";

      if (phase === "explore") {
        stats.set([
          ["当前搜索层", `第 ${rip.currentLayer()} 层`],
          ["排队局面", `${rip.queue.length} 个`],
          ["已见过局面", `${rip.nodes.size} 个`],
        ]);
      } else if (phase === "trace") {
        stats.set([
          ["追溯状态链", `${traced.length} / ${(goalNode?.depth ?? 0) + 1}`],
          ["操作", "点选它的「来源局面」卡片"],
        ]);
      } else if (phase === "verify") {
        stats.set([
          ["验证最短推箱", `${verifyIndex} / ${verifyNodes.length - 1} 步`],
          ["最少步数", `${optimal} 步`],
        ]);
      }
    };

    const renderTracePicker = () => {
      traceStrip.replaceChildren();
      const tip = traced[traced.length - 1];
      const chain = h("div", { class: "q-chain" },
        traced.map((n) => h("span", { class: "q-chain-chip" }, `第${n.depth}层`)));
      traceStrip.append(h("p", { class: "q-trace-title" }, `当前在「第 ${tip.depth} 层」局面——下面哪张卡片是它的上一步来源？`), chain);

      if (tip.parent === null) return;
      // 展示同层（depth - 1）最多 3 张候选卡片，其中包含真正的 parent，让玩家对照箱子和人物位置亲手认出来！
      const parentNode = rip.nodes.get(tip.parent)!;
      const decoys = [...rip.nodes.values()].filter((n) => n.depth === parentNode.depth && n.key !== parentNode.key).slice(0, 2);
      const candidates = [parentNode, ...decoys].sort((a, b) => a.order - b.order);
      const row = h("div", { class: "q-cand-row" });
      for (const cand of candidates) {
        const card = button([
          miniMap(qm.board, cand.state, { cell: 8 }),
          h("small", null, `第 ${cand.depth} 层局面`),
        ], () => {
          if (cand.key === tip.parent) {
            sfx("card");
            traced.push(cand);
            shownKey = cand.key;
            if (cand.parent === null) {
              verifyNodes = [...traced].reverse();
              verifyIndex = 0;
              phase = "verify";
              shownKey = verifyNodes[0].key;
              ctx.setGoal("亲自一步步验证你的最短推箱路线！", `一共只需 ${verifyNodes.length - 1} 步`);
              ctx.say(`状态链拼好了！从起点到箱子就位正好 ${verifyNodes.length - 1} 步，点按钮一步步验证吧！`, "cheer");
              sync();
            } else {
              sync();
              renderTracePicker();
            }
          } else {
            sfx("soft");
            ctx.hints.struggle(1);
            ctx.say("比比看人物和箱子的位置：这一张离当前局面不止一步之遥哦，再挑一张看看！", "think");
          }
        }, "q-cand-card");
        row.append(card);
      }
      traceStrip.append(row);
    };

    const dispatchKey = (key: string, silent = false) => {
      if (phase !== "explore") return;
      const node = rip.nodes.get(key);
      if (!node || !rip.isWaiting(key)) return;
      const res = rip.expand(key);
      if (!res) return;
      manualDispatches++;
      shownKey = node.key;
      for (const d of res.discovered) {
        tree.add({ key: d.key, parent: node.key, state: d.state, dead: d.dead, goal: space.isGoal(d.state) });
      }
      if (!silent) {
        sfx(node.dead ? "soft" : "ripple");
        if (node.dead) {
          ctx.say("这个分支里箱子已经卡死，直接剪掉不展开——而且不影响队伍里其他分支的箱子！", "wow");
        } else if (res.skippedCloser) {
          ctx.say("队伍前面还有步数更少的局面等着呢，按队首顺序展开才能保证最短步数哦。", "worry");
        } else {
          // 检测队伍里是否同时存在不同箱子位置的分支
          const distinctBoxes = new Set(rip.waiting().map((w) => w.state.boxes.join(",")));
          if (distinctBoxes.size >= 2 && !sawParallelBoxes) {
            sawParallelBoxes = true;
            ctx.achieve("splitter");
            ctx.say("看右边队列！不同分支保存着不同的箱子位置，彼此像平行宇宙一样互不影响！", "wow");
          }
        }
      }

      if (res.goal) {
        const trueD = rip.trueDist.get(res.goal.key)!;
        if (res.goal.depth > trueD) {
          sync();
          ctx.say(`这一步找到了目标但用了 ${res.goal.depth} 步（因为跳了队，其实 ${trueD} 步就能完成）。撤销一下按顺序展开吧！`, "worry");
          return;
        }
        goalNode = res.goal;
        shownKey = goalNode.key;
        phase = "trace";
        traced = [goalNode];
        sfx("good");
        ctx.achieve("splitter");
        ctx.setGoal("从通关局面一步步追溯回起点", "对照人物和箱子的位置，选出上一步来源");
        ctx.say(`在第 ${goalNode.depth} 层找到了箱子就位的局面！请从这张卡片一步步倒推回起点！`, "wow");
        sync();
        renderTracePicker();
        return;
      }
      if (rip.queue.length) shownKey = rip.queue[0];
      sync();
    };

    const advanceVerify = () => {
      if (phase !== "verify" || verifyIndex >= verifyNodes.length - 1) return;
      verifyIndex++;
      qb.setState(verifyNodes[verifyIndex].state, false);
      sfx(verifyNodes[verifyIndex].state.boxes.join(",") !== verifyNodes[verifyIndex - 1].state.boxes.join(",") ? "push" : "step");
      sync();
      if (verifyIndex === verifyNodes.length - 1) {
        phase = "done";
        ctx.complete({
          found: [
            "推箱子里的 BFS，队列里存的不是人物坐标，而是完整的「人物 + 所有箱子」独立快照。",
            "一个分支把箱子推歪了，不会影响其他分支保存的箱子位置。",
            "只有在每步代价相同时（如每走或推一次都计 1 步），普通 BFS 才直接保证最少步数。",
          ],
          journal: {
            mapRows: QUEST_MAPS.s25.rows,
            visitOrder: [...rip.nodes.values()].map((n) => n.state.player),
            path: verifyNodes.map((n) => n.state.player),
            notes: [`我在推箱子里用队列保管平行分支，找到了 ${optimal} 步的最短解！`],
            stats: { "最少移动步数": optimal, "探索局面数": rip.nodes.size },
          },
        });
      }
    };

    ctx.setHints({
      think: () => phase === "explore"
        ? "点候车区最前面的卡片（或按空格）逐层展开局面；悬停在卡片上可以在棋盘上预览它的箱子位置。"
        : phase === "trace"
          ? "只走一步能变成当前局面的卡片，人物一定紧挨着现在的位置哦！"
          : "点「执行下一步验证」把拼出的最短推箱路线走完。",
      visual: () => {
        setTab("tree");
        return "我为你切换到了「搜索树」视图：每一层节点排在同一高度，清晰对应地图上的不同箱子状态。";
      },
      demo: "state",
    });

    sync();
    ctx.say("推箱子也能用 BFS！每张排队卡片都独立保存人物和箱子的位置。先派出队首试试吧（空格键也可）！", "happy");

    return {
      onKey(e) {
        const k = e.key.toLowerCase();
        if (phase === "explore" && (k === " " || k === "enter")) {
          if (rip.queue.length) dispatchKey(rip.queue[0]);
          return true;
        }
        if (phase === "explore" && k === "z") { undoBtn.click(); return true; }
        if (phase === "verify" && (k === " " || k === "enter")) { advanceVerify(); return true; }
        return false;
      },
    };
  },
};

export const CH2_SCENES: SceneDef[] = [scene21, scene22, scene23, scene24];
