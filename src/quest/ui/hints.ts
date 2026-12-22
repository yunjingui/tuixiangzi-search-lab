import type { Board } from "../../core/model.ts";
import { parseQuestMap } from "../core/maps.ts";
import { QuestBoard, type CellDeco } from "./board.ts";
import { button, h } from "./dom.ts";
import { modal } from "./overlay.ts";
import type { Lumi } from "./lumi.ts";
import { sfx } from "./sound.ts";

/** 四级提示中的「规则回顾」：用与当前关卡不同的微型例子，逐帧（玩家点击）重温规则。 */
export type DemoId = "dfs" | "stack" | "bfs" | "queue" | "visited" | "trace" | "state";

interface Frame {
  text: string;
  marks: [number, number, CellDeco][];
  player?: [number, number];
  boxes?: [number, number][];
  strip?: string;
}

interface Demo {
  title: string;
  rows: string[];
  frames: Frame[];
}

const F = (cls: string, label = "", dir?: CellDeco["dir"]): CellDeco => ({ cls, label, dir });

const DEMOS: Record<DemoId, Demo> = {
  dfs: {
    title: "小例子：一条路走到底",
    rows: ["#######", "#  @ E#", "#######"],
    frames: [
      { text: "站在岔路口，左右各有一条路。", marks: [[3, 1, F("q-foot")]], player: [3, 1], strip: "背包：[起点]" },
      { text: "先挑一边，一直走到不能再走。", marks: [[3, 1, F("q-foot")], [2, 1, F("q-foot", "", "left")], [1, 1, F("q-foot q-dead", "", "left")]], player: [1, 1], strip: "背包：[起点][左1][左2]" },
      { text: "走不通了，就一步一步退回岔路口。", marks: [[3, 1, F("q-foot")], [2, 1, F("q-trail")], [1, 1, F("q-trail q-dead")]], player: [3, 1], strip: "背包：[起点]（左2、左1 依次被取出）" },
      { text: "再走另一条还没去过的路。", marks: [[3, 1, F("q-foot")], [2, 1, F("q-trail")], [1, 1, F("q-trail q-dead")], [4, 1, F("q-foot", "", "right")], [5, 1, F("q-foot", "", "right")]], player: [5, 1], strip: "背包：[起点][右1][右2]" },
    ],
  },
  stack: {
    title: "小例子：叠盘子",
    rows: ["#####", "#@  #", "#####"],
    frames: [
      { text: "往背包里放卡片，就像往上叠盘子。", marks: [[1, 1, F("q-foot", "A")]], player: [1, 1], strip: "[A]" },
      { text: "又放进 B 和 C，C 在最上面。", marks: [[1, 1, F("q-foot", "A")], [2, 1, F("q-foot", "B")], [3, 1, F("q-foot", "C")]], player: [3, 1], strip: "[A][B][C] ← 最上面" },
      { text: "拿走一张：只能先拿最上面的 C。", marks: [[1, 1, F("q-foot", "A")], [2, 1, F("q-foot", "B")], [3, 1, F("q-trail", "C")]], player: [2, 1], strip: "[A][B] ← 最上面（C 已取出）" },
    ],
  },
  bfs: {
    title: "小例子：水波一圈圈扩散",
    rows: ["#######", "#     #", "#  @  #", "#     #", "#######"],
    frames: [
      { text: "从起点出发，它的编号是 0。", marks: [[3, 2, F("q-layer q-layer--0", "0")]], player: [3, 2] },
      { text: "先找出所有走 1 步就能到的地方。", marks: [[3, 2, F("q-layer q-layer--0", "0")], [3, 1, F("q-layer q-layer--1", "1")], [3, 3, F("q-layer q-layer--1", "1")], [2, 2, F("q-layer q-layer--1", "1")], [4, 2, F("q-layer q-layer--1", "1")]], player: [3, 2] },
      { text: "1 号全部探完，才轮到 2 步能到的地方。", marks: [[3, 2, F("q-layer q-layer--0", "0")], [3, 1, F("q-layer q-layer--1", "1")], [3, 3, F("q-layer q-layer--1", "1")], [2, 2, F("q-layer q-layer--1", "1")], [4, 2, F("q-layer q-layer--1", "1")], [2, 1, F("q-layer q-layer--2", "2")], [4, 1, F("q-layer q-layer--2", "2")], [2, 3, F("q-layer q-layer--2", "2")], [4, 3, F("q-layer q-layer--2", "2")], [1, 2, F("q-layer q-layer--2", "2")], [5, 2, F("q-layer q-layer--2", "2")]], player: [3, 2] },
    ],
  },
  queue: {
    title: "小例子：食堂排队",
    rows: ["#######", "#     #", "#######"],
    frames: [
      { text: "先来的同学排在前面。", marks: [[1, 1, F("q-queue", "A")], [2, 1, F("q-queue", "B")]], strip: "队伍：A B" },
      { text: "后来的 C 排到队尾。", marks: [[1, 1, F("q-queue", "A")], [2, 1, F("q-queue", "B")], [3, 1, F("q-queue", "C")]], strip: "队伍：A B C ← 队尾" },
      { text: "打饭时，队首的 A 先走。", marks: [[1, 1, F("q-trail", "A")], [2, 1, F("q-queue", "B")], [3, 1, F("q-queue", "C")]], strip: "队首 → B C" },
    ],
  },
  visited: {
    title: "小例子：绕圈圈",
    rows: ["#####", "#   #", "# # #", "#@  #", "#####"],
    frames: [
      { text: "沿着回廊一直走……", marks: [[1, 3, F("q-foot")], [1, 2, F("q-foot", "", "up")], [1, 1, F("q-foot", "", "up")], [2, 1, F("q-foot", "", "right")], [3, 1, F("q-foot", "", "right")]], player: [3, 1] },
      { text: "继续走，又快回到起点了。", marks: [[1, 3, F("q-foot q-glow")], [1, 2, F("q-foot", "", "up")], [1, 1, F("q-foot", "", "up")], [2, 1, F("q-foot", "", "right")], [3, 1, F("q-foot", "", "right")], [3, 2, F("q-foot", "", "down")], [3, 3, F("q-foot", "", "down")], [2, 3, F("q-foot", "", "left")]], player: [2, 3] },
      { text: "做个记号：来过的地方不再进去，就不会永远绕圈。", marks: [[1, 3, F("q-foot q-visited-x", "✓")], [1, 2, F("q-foot", "✓")], [1, 1, F("q-foot", "✓")], [2, 1, F("q-foot", "✓")], [3, 1, F("q-foot", "✓")], [3, 2, F("q-foot", "✓")], [3, 3, F("q-foot", "✓")], [2, 3, F("q-foot", "✓")]], player: [2, 3] },
    ],
  },
  trace: {
    title: "小例子：顺着箭头回家",
    rows: ["#######", "#@    #", "#######"],
    frames: [
      { text: "每个格子都记着“我是从哪来的”。", marks: [[1, 1, F("q-layer q-layer--0", "0")], [2, 1, { cls: "q-layer q-layer--1", label: "1", arrow: "left" }], [3, 1, { cls: "q-layer q-layer--2", label: "2", arrow: "left" }], [4, 1, { cls: "q-layer q-layer--3", label: "3", arrow: "left" }], [5, 1, { cls: "q-layer q-layer--4 q-glow", label: "4", arrow: "left" }]], player: [1, 1] },
      { text: "从终点出发，跟着箭头一格格往回走，就回到了起点。", marks: [[1, 1, F("q-layer q-layer--0 q-pathmark", "0")], [2, 1, { cls: "q-layer q-pathmark", label: "1", arrow: "left" }], [3, 1, { cls: "q-layer q-pathmark", label: "2", arrow: "left" }], [4, 1, { cls: "q-layer q-pathmark", label: "3", arrow: "left" }], [5, 1, { cls: "q-layer q-pathmark", label: "4", arrow: "left" }]], player: [1, 1] },
    ],
  },
  state: {
    title: "小例子：同一个位置，不同的局面",
    rows: ["######", "#    #", "#@ $.#", "######"],
    frames: [
      { text: "人站在这里，箱子在中间。", marks: [], player: [1, 2], boxes: [[3, 2]], strip: "卡片①：人(1,2) + 箱子(3,2)" },
      { text: "人还站在同一格，但箱子被推走过——这是另一张卡片！", marks: [], player: [1, 2], boxes: [[4, 2]], strip: "卡片②：人(1,2) + 箱子(4,2)" },
    ],
  },
};

export function showDemo(id: DemoId): void {
  const demo = DEMOS[id];
  const qm = parseQuestMap(demo.rows);
  const board: Board = qm.board;
  const host = h("div", { class: "q-demo" });
  const qb = new QuestBoard(host, board, { tile: "44px", className: "q-board-shell--demo" });
  const text = h("p", { class: "q-demo-text" });
  const strip = h("p", { class: "q-demo-strip" });
  const count = h("span", { class: "q-demo-count" });
  host.append(text, strip);
  let i = 0;
  const cellOf = ([x, y]: [number, number]) => y * board.width + x;
  const render = () => {
    const f = demo.frames[i];
    qb.decorate(new Map(f.marks.map(([x, y, d]) => [cellOf([x, y]), d])));
    qb.showPlayer(Boolean(f.player));
    qb.setState({ player: f.player ? cellOf(f.player) : board.initial.player, boxes: (f.boxes ?? []).map(cellOf) }, true);
    text.textContent = f.text;
    strip.textContent = f.strip ?? "";
    strip.hidden = !f.strip;
    count.textContent = `${i + 1} / ${demo.frames.length}`;
    prev.disabled = i === 0;
    next.textContent = i === demo.frames.length - 1 ? "明白了" : "下一步 →";
  };
  const m = modal(host, { title: demo.title, className: "q-modal--demo" });
  const prev = button("← 上一步", () => { i = Math.max(0, i - 1); sfx("click"); render(); }, "q-btn q-btn--ghost");
  const next = button("下一步 →", () => {
    if (i === demo.frames.length - 1) { m.close(); return; }
    i++;
    sfx("click");
    render();
  }, "q-btn q-btn--primary");
  m.foot.append(count, prev, next);
  render();
}

export interface HintSet {
  /** 一级：情绪鼓励（可选，缺省用通用台词）。 */
  encourage?: string[];
  /** 二级：启发思考，可根据当前局面生成问题。 */
  think: () => string;
  /** 三级：视觉辅助。执行高亮并返回一句说明（绝不标出正确答案）。 */
  visual: () => string;
  /** 四级：规则回顾的微型示例。 */
  demo: DemoId | (() => DemoId);
}

const CHEERS = [
  "别着急，探险家都是一步一步来的。",
  "试试看有没有遗漏的地方？",
  "走错也没关系，时光回溯随时可以用。",
  "深呼吸～你已经做得很好了。",
];

const LEVELS = [
  { level: 1, icon: "💛", name: "给我打打气", desc: "情绪鼓励" },
  { level: 2, icon: "💭", name: "给我一点思路", desc: "启发思考" },
  { level: 3, icon: "🔍", name: "帮我看清楚", desc: "高亮探索记录，不标答案" },
  { level: 4, icon: "📘", name: "换个小例子", desc: "用迷你示例重温规则" },
];

/** 分级提示：玩家主动选择；遇到困难时按钮会轻轻发光，但不会强行弹出。 */
export class HintSystem {
  readonly button: HTMLButtonElement;
  private set: HintSet | null = null;
  private unlocked = 1;
  used = 0;
  private struggleScore = 0;
  private lastActive = Date.now();
  private idleTimer = 0;
  private nudged = 0;
  private disabled = false;
  private pop: HTMLElement | null = null;
  private lumi: Lumi;

  constructor(lumi: Lumi) {
    this.lumi = lumi;
    this.button = button([h("span", { "aria-hidden": "true" }, "💡"), " 提示"], () => this.toggle(), "q-top-btn q-hint-btn", { "aria-haspopup": "true" });
    this.idleTimer = window.setInterval(() => this.checkIdle(), 5000);
  }

  setHints(set: HintSet | null): void {
    this.set = set;
    this.unlocked = 1;
    this.used = 0;
    this.struggleScore = 0;
    this.nudged = 0;
    this.lastActive = Date.now();
    this.button.classList.remove("is-glow");
    this.close();
  }

  setDisabled(value: boolean): void {
    this.disabled = value;
    this.button.disabled = value;
    this.button.title = value ? "最终挑战不提供提示，相信你自己！" : "";
    this.close();
  }

  /** 玩家遇到挫折（撞墙、选错、长时间停顿）。 */
  struggle(amount = 1): void {
    this.struggleScore += amount;
    this.lumi.quietMode = false;
    if (this.struggleScore >= 3 && !this.disabled) this.button.classList.add("is-glow");
    if (this.struggleScore >= 5 && !this.disabled && Date.now() - this.nudged > 60000) {
      this.nudged = Date.now();
      this.lumi.say("如果需要，可以点右上角的 💡，提示有好几种哦。", "think", { optional: true });
    }
  }

  /** 玩家取得进展：降低提示频率，让小灯少说话。 */
  progress(): void {
    this.lastActive = Date.now();
    this.struggleScore = Math.max(0, this.struggleScore - 1);
    if (this.struggleScore === 0) {
      this.button.classList.remove("is-glow");
      this.lumi.quietMode = true;
    }
  }

  active(): void { this.lastActive = Date.now(); }

  private checkIdle(): void {
    if (!this.set || this.disabled || !this.button.isConnected) return;
    if (Date.now() - this.lastActive > 35000) {
      this.lastActive = Date.now();
      this.struggle(2);
    }
  }

  private toggle(): void {
    if (this.pop) { this.close(); return; }
    if (!this.set || this.disabled) return;
    sfx("click");
    const pop = h("div", { class: "q-hint-pop", role: "menu" },
      h("p", { class: "q-hint-pop-title" }, "需要哪种帮助？（不会给出答案）"));
    for (const item of LEVELS) {
      const locked = item.level > this.unlocked;
      const b = button([
        h("span", { class: "q-hint-icon" }, locked ? "🔒" : item.icon),
        h("span", { class: "q-hint-copy" }, h("strong", null, `${item.level} 级 · ${item.name}`), h("small", null, locked ? "先试试上一级提示" : item.desc)),
      ], () => this.use(item.level), "q-hint-item", { role: "menuitem" });
      b.disabled = locked;
      pop.append(b);
    }
    this.button.after(pop);
    this.pop = pop;
    const outside = (e: MouseEvent) => {
      if (!pop.contains(e.target as Node) && e.target !== this.button && !this.button.contains(e.target as Node)) {
        this.close();
        document.removeEventListener("click", outside, true);
      }
    };
    document.addEventListener("click", outside, true);
  }

  private close(): void {
    this.pop?.remove();
    this.pop = null;
  }

  use(level: number): void {
    if (!this.set) return;
    this.close();
    this.used++;
    this.unlocked = Math.max(this.unlocked, Math.min(4, level + 1));
    this.button.classList.remove("is-glow");
    this.struggleScore = 0;
    sfx("soft");
    if (level === 1) {
      const pool = this.set.encourage?.length ? [...this.set.encourage, ...CHEERS] : CHEERS;
      this.lumi.say(pool[Math.floor(Math.random() * pool.length)], "cheer");
    } else if (level === 2) {
      this.lumi.say(this.set.think(), "think");
    } else if (level === 3) {
      this.lumi.say(this.set.visual(), "focus");
    } else {
      const demoId = typeof this.set.demo === "function" ? this.set.demo() : this.set.demo;
      showDemo(demoId);
      this.lumi.say("看完小例子，再回来试试吧。", "happy");
    }
  }

  destroy(): void {
    window.clearInterval(this.idleTimer);
    this.close();
  }
}
