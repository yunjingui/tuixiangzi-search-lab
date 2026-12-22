import type { Direction, State } from "../../core/model.ts";
import { move } from "../../core/model.ts";
import { ORDER, OPPOSITE } from "./maps.ts";
import type { Space } from "./engine.ts";

/**
 * 玩家亲手执行的“一探到底”（深度优先）探索记录。
 *
 * - stack：当前路线（探索背包），栈底是起点，栈顶是玩家所在状态。
 * - 走进一个新状态 = 入栈；时光回溯 / 走回上一步 = 出栈。
 * - visited：所有到过的状态。出栈时如果它的所有邻居都已处理完，就记为“彻底探索完”。
 * - 玩家允许提前回头；提前回头的状态记为“未探索完”，之后可以重新进入。
 * - 推箱子时状态 = 人物位置 + 所有箱子位置，所以同一格在不同箱子布局下是不同状态。
 */
export interface Frame {
  state: State;
  key: string;
  dir: Direction | null;
  pushed: boolean;
}

export type SuccStatus = "new" | "resume" | "parent" | "on-path" | "complete";

export interface SuccInfo {
  dir: Direction;
  state: State;
  key: string;
  pushed: boolean;
  status: SuccStatus;
}

export type MoveOutcome =
  | { kind: "wall"; dir: Direction }
  | { kind: "push-blocked"; dir: Direction }
  | { kind: "enter"; dir: Direction; pushed: boolean; resume: boolean; frame: Frame }
  | { kind: "back"; early: boolean; popped: Frame }
  | { kind: "visited"; dir: Direction; reason: "on-path" | "complete"; succ: SuccInfo };

export interface ExploreEvent {
  t: "enter" | "back";
  key: string;
  parent: string | null;
  cell: number;
  depth: number;
  resume?: boolean;
  early?: boolean;
  dead?: boolean;
}

export class Explorer {
  readonly space: Space;
  readonly stack: Frame[] = [];
  readonly visited = new Map<string, State>();
  readonly complete = new Set<string>();
  readonly events: ExploreEvent[] = [];
  /** 在“走不通”的状态上回溯过的格子（用于画 × 标记）。 */
  readonly deadCells = new Set<number>();
  readonly deadKeys = new Set<string>();
  backtracks = 0;
  earlyBacks = 0;
  repeats = 0;
  totalMoves = 0;

  constructor(space: Space) {
    this.space = space;
    const key = space.key(space.start);
    this.stack.push({ state: space.start, key, dir: null, pushed: false });
    this.visited.set(key, space.start);
    this.events.push({ t: "enter", key, parent: null, cell: space.start.player, depth: 0 });
  }

  top(): Frame { return this.stack[this.stack.length - 1]; }
  parent(): Frame | null { return this.stack.length > 1 ? this.stack[this.stack.length - 2] : null; }
  depth(): number { return this.stack.length - 1; }

  succInfo(state: State = this.top().state): SuccInfo[] {
    if (this.space.isDead(state)) return [];
    const parentKey = state === this.top().state ? this.parent()?.key ?? null : null;
    const onPath = new Set(this.stack.map((f) => f.key));
    return this.space.successors(state).map((s) => {
      const key = this.space.key(s.state);
      let status: SuccStatus;
      if (key === parentKey) status = "parent";
      else if (onPath.has(key)) status = "on-path";
      else if (!this.visited.has(key)) status = "new";
      else if (this.complete.has(key)) status = "complete";
      else status = "resume";
      return { dir: s.dir, state: s.state, key, pushed: s.pushed, status };
    });
  }

  /** 还能继续深入的方向（新状态或曾经提前离开、尚未探索完的状态）。 */
  openDirs(state?: State): SuccInfo[] {
    return this.succInfo(state).filter((s) => s.status === "new" || s.status === "resume");
  }

  isGoal(): boolean { return this.space.isGoal(this.top().state); }
  isDeadState(): boolean { return this.space.isDead(this.top().state); }
  /** 走投无路：当前状态没有可继续深入的方向（且不是目标）。 */
  isDeadEnd(): boolean { return !this.isGoal() && this.openDirs().length === 0; }

  tryMove(dir: Direction, opts: { allowRevisit?: boolean } = {}): MoveOutcome {
    const top = this.top();
    const m = move(this.space.board, top.state, dir);
    if (!m) {
      // 区分“撞墙”和“箱子推不动”
      const w = this.space.board.width;
      const delta = dir === "up" ? -w : dir === "down" ? w : dir === "left" ? -1 : 1;
      return top.state.boxes.includes(top.state.player + delta) ? { kind: "push-blocked", dir } : { kind: "wall", dir };
    }
    if (this.space.isDead(top.state)) {
      // 死局：箱子已经卡死，继续走动也没有意义。仍允许退回上一步。
      const key = this.space.key(m.state);
      if (key !== this.parent()?.key) {
        return { kind: "visited", dir, reason: "complete", succ: { dir, state: m.state, key, pushed: m.pushed, status: "complete" } };
      }
    }
    const info = this.succInfo().find((s) => s.dir === dir)!;
    if (info.status === "parent") {
      // 往回走一步：等同于一次时光回溯（推过箱子则不是“回到上一状态”，不会进入这里）。
      const res = this.rewind()!;
      return { kind: "back", early: res.early, popped: res.popped };
    }
    if ((info.status === "on-path" || info.status === "complete") && !opts.allowRevisit) {
      return { kind: "visited", dir, reason: info.status, succ: info };
    }
    if (info.status === "on-path" || info.status === "complete") this.repeats++;
    const resume = info.status !== "new";
    const frame: Frame = { state: info.state, key: info.key, dir, pushed: info.pushed };
    const parentKey = top.key;
    this.stack.push(frame);
    this.visited.set(info.key, info.state);
    this.totalMoves++;
    this.events.push({ t: "enter", key: info.key, parent: parentKey, cell: info.state.player, depth: this.depth(), resume });
    return { kind: "enter", dir, pushed: info.pushed, resume, frame };
  }

  /** 时光回溯：取出背包最上面的卡片，恢复上一个完整状态（人物 + 箱子）。 */
  rewind(): { early: boolean; popped: Frame } | null {
    if (this.stack.length <= 1) return null;
    const open = this.openDirs();
    const early = open.length > 0;
    const popped = this.stack.pop()!;
    if (!early) {
      this.complete.add(popped.key);
      if (this.space.kind === "maze" || this.space.isDead(popped.state)) {
        // 迷宫里只有真正的尽头才画 ×；推箱时只给卡死的局面画 ×
        const isLeaf = this.space.kind === "maze"
          ? this.space.successors(popped.state).length <= 1
          : true;
        if (isLeaf) { this.deadCells.add(popped.state.player); this.deadKeys.add(popped.key); }
      }
    } else {
      this.earlyBacks++;
    }
    this.backtracks++;
    this.totalMoves++;
    const now = this.top();
    this.events.push({ t: "back", key: now.key, parent: null, cell: now.state.player, depth: this.depth(), early, dead: !early });
    return { early, popped };
  }

  /** 所有到过的格子（迷宫用）。 */
  visitedCells(): Set<number> {
    const out = new Set<number>();
    for (const s of this.visited.values()) out.add(s.player);
    return out;
  }

  /** 当前箱子布局下到过的格子（推箱用：推动箱子后，脚印重新开始）。 */
  visitedCellsSameBoxes(): Set<number> {
    const boxes = this.top().state.boxes.join(",");
    const out = new Set<number>();
    for (const s of this.visited.values()) if (s.boxes.join(",") === boxes) out.add(s.player);
    return out;
  }

  /** 当前路线上，还有方向没有探索完的“岔路口”（用于三级视觉提示，不指明该走哪边）。 */
  unfinishedForks(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.stack.length - 1; i++) {
      const f = this.stack[i];
      const next = this.stack[i + 1];
      const open = this.succInfo(f.state).filter((s) => (s.status === "new" || s.status === "resume") && s.key !== next.key);
      if (open.length > 0) out.push(f.state.player);
    }
    return out;
  }

  /** 访问顺序（去重后的格子序列，供手册绘制）。 */
  visitOrderCells(): number[] {
    const seen = new Set<number>();
    const out: number[] = [];
    for (const e of this.events) if (e.t === "enter" && !seen.has(e.cell)) { seen.add(e.cell); out.push(e.cell); }
    return out;
  }

  pathCells(): number[] { return this.stack.map((f) => f.state.player); }
}

export { ORDER, OPPOSITE };
