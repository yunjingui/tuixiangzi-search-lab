import { isWon, stateKey, type Direction, type State } from "../core/model.ts";
import { LEVELS } from "../core/levels.ts";
import { sokobanSpace } from "../quest/core/engine.ts";
import { Explorer } from "../quest/core/explorer.ts";
import { deadSquares, dirBetween, explainDeadlock, openCells } from "../quest/core/maps.ts";
import { QuestBoard, type CellDeco } from "../quest/ui/board.ts";
import { KEY_TO_DIR, makeMovePad } from "../quest/ui/controls.ts";
import { button, h } from "../quest/ui/dom.ts";
import { miniMap } from "../quest/ui/minimap.ts";
import { confetti } from "../quest/ui/overlay.ts";
import { sfx } from "../quest/ui/sound.ts";
import type { LessonCtx, LessonInstance } from "./stage-model.ts";
import { codePeekBtn, quizBox } from "./widgets.ts";

function comb(n: number, k: number): number {
  if (k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - i + 1)) / i;
  return Math.round(r);
}

const MULTI_CODE = `// 1 箱 -> 多箱：只需把箱子位置改成有序数组
interface State {
  player: number;
  boxes: number[]; // 1箱: [15] -> 2箱: [26, 27]
}

boxes.sort((a, b) => a - b); // 排序去重
const key = \`\${state.player}|\${boxes.join(",")}\`;`;

/**
 * 第 4 课：一关 → 二关（从 1 箱拓展到 2 箱 + 排序去重）
 */
export function mountLevel2Lesson(ctx: LessonCtx): LessonInstance {
  const b1 = LEVELS[0].board;
  const b2 = LEVELS[1].board;
  const dead2 = deadSquares(b2);
  const space2 = sokobanSpace(b2, b2.initial, dead2);
  let exp = new Explorer(space2);
  let q1Solved = false;
  let q2Solved = false;
  let pushedCount = 0;

  const open1 = openCells(b1).length;
  const open2 = openCells(b2).length;
  const max1 = open1 * comb(open1 - 1, 1);
  const max2 = open2 * comb(open2 - 1, 2);

  const banner = h("div", { class: "ls-narrator ls-narrator--live" });
  const split = h("div", { class: "ls-split" });
  const leftCol = h("div", { class: "ls-col ls-col--board" });
  const rightCol = h("div", { class: "ls-col ls-col--inspector" });
  split.append(leftCol, rightCol);

  const qb = new QuestBoard(leftCol, b2, { tile: "clamp(40px, 5vw, 56px)", enable3D: true, height3D: 370 });
  ctx.onDestroy(() => qb.destroy());
  const stateCard = h("div", { class: "ls-state-visual ls-state-visual--compact" });
  const pad = makeMovePad((d) => doMove(d), () => doRewind(), "⏳ 回溯");
  const resetBtn = button("↻ 重开", () => { exp = new Explorer(space2); sfx("click"); sync(true); }, "q-btn q-btn--ghost");
  leftCol.append(stateCard, h("div", { class: "ls-pad-wrap" }, pad.el, resetBtn));

  const foot = h("div", { class: "ls-foot" },
    h("div", { class: "ls-inline-actions" },
      codePeekBtn("查看代码", "多箱排序代码", MULTI_CODE, "把单箱字段换成有序数组 boxes[]，回溯法与分支定界法引擎几乎不用改。")),
    button("🧭 完成学习，返回探索模式", () => { ctx.onComplete(); ctx.onBackToGame(); }, "q-btn q-btn--primary"));

  ctx.stage.append(banner, split, foot);

  const renderRight = () => {
    const cards: HTMLElement[] = [];

    if (!q1Solved) {
      cards.push(quizBox({
        eyebrow: "互动 1 / 2",
        question: "第二关变成 2 个箱子了，局面卡片该怎么记录？",
        choices: [
          { id: "nearest", label: "只记离人最近的箱子", reply: "漏记另一个箱子就无法判断能否通关哦。" },
          { id: "list", label: "📦 用列表记下所有箱子位置，如 [26, 27]", correct: true, reply: "正确！用列表即可兼容任意数量箱子。" },
          { id: "avg", label: "记两个箱子编号的平均值", reply: "平均值无法还原各自位置。" },
        ],
        onCorrect: () => { q1Solved = true; sync(); },
      }));
    } else {
      cards.push(h("div", { class: "ls-card ls-card--compact" },
        h("div", { class: "ls-duo-cards" },
          h("div", { class: "ls-mini-box" },
            h("strong", null, "1 箱"),
            h("p", null, "[15]"),
            h("small", null, `约 ${max1.toLocaleString()} 种局面`)),
          h("div", { class: "ls-mini-box ls-mini-box--dynamic" },
            h("strong", null, "2 箱"),
            h("p", null, "[26, 27]"),
            h("small", null, `约 ${max2.toLocaleString()} 种（×${Math.round(max2 / max1)}）`)))));
    }

    const demoState: State = { player: b2.initial.player, boxes: [26, 27] };
    const sortCard = h("div", { class: "ls-card" },
      h("h3", null, "两个箱子一模一样，[26, 27] 和 [27, 26] 怎么去重？"),
      h("div", { class: `ls-sort-pair${q2Solved ? " is-merged" : ""}` },
        h("div", { class: "ls-spot-card" }, miniMap(b2, demoState, { cell: 6 }), h("strong", null, "[26, 27]")),
        h("div", { class: "ls-sort-mid" },
          h("span", { class: "ls-sort-eq" }, q2Solved ? "=" : "≠ ?"),
          h("small", null, q2Solved ? "排序合并" : "顺序不同")),
        h("div", { class: "ls-spot-card" }, miniMap(b2, demoState, { cell: 6 }), h("strong", null, q2Solved ? "[26, 27]" : "[27, 26]"))));

    if (!q2Solved) {
      sortCard.append(quizBox({
        eyebrow: "互动 2 / 2",
        question: "如何避免把 [26, 27] 和 [27, 26] 重复搜索两遍？",
        choices: [
          { id: "name", label: "给箱子编号分开搜", reply: "反而会把同一画面重复搜两遍哦。" },
          { id: "sort", label: "✨ 每次推箱后从小到大排序再记录", correct: true, reply: "正确！排序后统一记作 [26, 27]，直接省去一半重复搜索。" },
        ],
        onCorrect: () => { q2Solved = true; ctx.onComplete(); sync(); },
      }));
    } else {
      sortCard.append(
        h("table", { class: "q-metric-table" },
          h("thead", null, h("tr", null, h("th", null, "关卡"), h("th", null, "分支定界法扩展"), h("th", null, "最短步"), h("th", null, "回溯法扩展"))),
          h("tbody", null,
            h("tr", null, h("td", null, "第一关（1箱）"), h("td", null, "38"), h("td", null, "4 步"), h("td", null, "171")),
            h("tr", null, h("td", null, "第二关（2箱）"), h("td", { class: "is-warn-num" }, "1,771 (×47)"), h("td", null, "12 步"), h("td", { class: "is-warn-num" }, "9,892 (×58)")))));
    }
    cards.push(sortCard);
    rightCol.replaceChildren(...cards);
  };

  const sync = (snap = false) => {
    const top = exp.top();
    qb.setState(top.state, snap);
    const deadInfo = explainDeadlock(b2, top.state, dead2);
    const isDead = deadInfo !== null;
    qb.setMood("is-dim", isDead);
    const deco = new Map<number, CellDeco>();
    if (isDead) {
      for (const b of top.state.boxes) if (dead2.has(b)) deco.set(b, { cls: "q-dead", label: "×" });
    }
    qb.decorate(deco);
    pad.setRewind(exp.stack.length > 1, isDead);

    const placed = top.state.boxes.filter((b) => b2.goals.includes(b)).length;
    const won = isWon(b2, top.state);

    stateCard.replaceChildren(
      miniMap(b2, top.state, { cell: 6 }),
      h("div", { class: "ls-state-fields" },
        h("div", { class: "ls-field-pill" }, h("small", null, "🧑 人物"), h("strong", null, `${top.state.player}`)),
        h("div", { class: "ls-field-pill is-key" }, h("small", null, `📦 双箱 (${placed}/2)`), h("strong", null, `[ ${top.state.boxes.join(", ")} ]`)),
        h("div", { class: "ls-field-pill" }, h("small", null, "🏷️ 指纹"), h("strong", null, stateKey(top.state)))));

    banner.replaceChildren(
      h("strong", null, won
        ? `🎉 第二关通关！用了 ${exp.depth()} 步（最短 12 步）`
        : isDead
          ? `⚠️ ${deadInfo!.title}，按 Z 回溯`
          : pushedCount > 0
            ? `已推箱 ${pushedCount} 次 · 观察有序双箱列表的变化`
            : "试推第二关的两个箱子，并完成右侧两道小题"),
    );
    renderRight();
  };

  const doMove = (dir: Direction) => {
    if (isWon(b2, exp.top().state)) return;
    const out = exp.tryMove(dir, { allowRevisit: true });
    if (out.kind === "wall" || out.kind === "push-blocked" || out.kind === "visited") { sfx("bump"); qb.bump(dir); return; }
    if (out.kind === "back") { sfx("pop"); sync(); return; }
    if (out.pushed) pushedCount++;
    sfx(out.pushed ? "push" : "step");
    sync();
    if (isWon(b2, exp.top().state)) { sfx("win"); confetti(); ctx.onComplete(); }
    else if (exp.isDeadState()) sfx("dead");
  };

  const doRewind = () => {
    if (exp.stack.length <= 1) return;
    exp.rewind();
    sfx("pop");
    sync();
  };

  qb.onCellClick((c) => {
    const d = dirBetween(b2, exp.top().state.player, c);
    if (d) doMove(d);
  });

  sync(true);

  return {
    onKey(e) {
      const k = e.key.toLowerCase();
      if (KEY_TO_DIR[k]) { doMove(KEY_TO_DIR[k]); return true; }
      if (k === "z" || k === "backspace") { doRewind(); return true; }
      if (k === "r") { exp = new Explorer(space2); sync(true); return true; }
      return false;
    },
  };
}
