import { isWon, move, stateKey, type Board, type Direction, type State } from "../../core/model.ts";
import { ORDER, isDeadlocked } from "./maps.ts";

/**
 * 探险模式通用的“搜索空间”。
 * - 迷宫：状态就是人物所在格（箱子列表为空）。
 * - 推箱子：状态 = 人物位置 + 全部箱子位置（与原游戏 State 完全一致）。
 * 每条边代价都为 1（走一步或推一步都记一次移动），因此普通 BFS 可以得到最少移动步数。
 */
export interface Successor {
  dir: Direction;
  state: State;
  pushed: boolean;
}

export interface Space {
  readonly board: Board;
  readonly start: State;
  readonly kind: "maze" | "sokoban";
  key(state: State): string;
  successors(state: State): Successor[];
  isGoal(state: State): boolean;
  /** 被剪枝的死局（箱子推进了死角）。迷宫里永远为 false。 */
  isDead(state: State): boolean;
}

export function mazeSpace(board: Board, start: number, target: number): Space {
  return {
    board,
    start: { player: start, boxes: [] },
    kind: "maze",
    key: (s) => String(s.player),
    successors(s) {
      const out: Successor[] = [];
      for (const dir of ORDER) {
        const m = move(board, s, dir);
        if (m) out.push({ dir, state: m.state, pushed: false });
      }
      return out;
    },
    isGoal: (s) => s.player === target,
    isDead: () => false,
  };
}

export function sokobanSpace(board: Board, start: State, dead: Set<number>): Space {
  return {
    board,
    start,
    kind: "sokoban",
    key: stateKey,
    successors(s) {
      const out: Successor[] = [];
      for (const dir of ORDER) {
        const m = move(board, s, dir);
        if (m) out.push({ dir, state: m.state, pushed: m.pushed });
      }
      return out;
    },
    isGoal: (s) => isWon(board, s),
    isDead: (s) => isDeadlocked(dead, s),
  };
}

// ---------------------------------------------------------------------------
// 机器人的逐步搜索（用于对决、预测与积木运行）。每调用一次 step() 只做一个最小动作，
// 方便玩家暂停、单步、预测。
// ---------------------------------------------------------------------------

export type StepKind = "start" | "enter" | "back" | "expand" | "discover" | "found" | "exhausted";

export interface StepEvent {
  kind: StepKind;
  /** 本步聚焦的状态（DFS：栈顶 / BFS：刚出队的状态或新发现的状态）。 */
  state: State;
  key: string;
  /** BFS expand 时一次性发现的新状态。 */
  discovered?: State[];
}

export interface Metrics {
  explored: number;      // 已探索（已标记访问）的状态数
  depth: number;         // 当前深度：DFS 为栈中路径长度，BFS 为当前出队层数
  waiting: number;       // 正在等待的状态数（栈 / 队列长度）
  peak: number;          // 搜索中最多同时保存在栈 / 队列里的状态数
  pathLength: number | null;
  backtracks: number;
  steps: number;
}

export interface Stepper {
  readonly algorithm: "dfs" | "bfs";
  readonly space: Space;
  readonly done: boolean;
  readonly found: boolean;
  metrics(): Metrics;
  step(): StepEvent;
  /** 预测用：下一步将要“探索”的状态 key；DFS 若下一步是回溯则返回 "back"。 */
  peekNext(): string | null;
  /** 当前栈/队列中的状态（DFS 栈底→栈顶；BFS 队首→队尾）。 */
  frontier(): State[];
  visitedKeys(): ReadonlySet<string>;
  parentOf(key: string): string | null;
  depthOf(key: string): number | undefined;
  stateOf(key: string): State | undefined;
  path(): State[];
  /** 访问顺序（每个状态第一次被标记访问的次序）。 */
  order(): string[];
}

interface Frame { state: State; key: string; next: number; succ: Successor[] | null }

export class DfsStepper implements Stepper {
  readonly algorithm = "dfs" as const;
  readonly space: Space;
  private stack: Frame[] = [];
  private visited = new Set<string>();
  private parents = new Map<string, string | null>();
  private states = new Map<string, State>();
  private depths = new Map<string, number>();
  private visitOrder: string[] = [];
  private backtracks = 0;
  private peak = 1;
  private steps = 0;
  private finished = false;
  private success = false;
  private useVisited: boolean;
  private stepCap: number;

  constructor(space: Space, opts: { useVisited?: boolean; stepCap?: number } = {}) {
    this.space = space;
    this.useVisited = opts.useVisited ?? true;
    this.stepCap = opts.stepCap ?? Infinity;
    const key = space.key(space.start);
    this.stack.push({ state: space.start, key, next: 0, succ: null });
    this.mark(key, space.start, null, 0);
    if (space.isGoal(space.start)) { this.finished = true; this.success = true; }
  }

  private mark(key: string, state: State, parent: string | null, depth: number): void {
    if (!this.visited.has(key)) this.visitOrder.push(key);
    this.visited.add(key);
    this.parents.set(key, parent);
    this.states.set(key, state);
    this.depths.set(key, depth);
  }

  get done() { return this.finished; }
  get found() { return this.success; }

  private nextChild(frame: Frame, commit: boolean): Successor | null {
    if (!frame.succ) frame.succ = this.space.isDead(frame.state) ? [] : this.space.successors(frame.state);
    let i = frame.next;
    while (i < frame.succ.length) {
      const s = frame.succ[i];
      const k = this.space.key(s.state);
      // 不使用访问记录时，只是不立刻走回上一格（否则会原地来回），用于演示在环路里“绕圈”。
      const parentKey = this.stack.length > 1 ? this.stack[this.stack.length - 2].key : null;
      const blocked = this.useVisited ? this.visited.has(k) : k === parentKey;
      if (!blocked) {
        if (commit) frame.next = i + 1;
        return s;
      }
      i++;
    }
    if (commit) frame.next = i;
    return null;
  }

  peekNext(): string | null {
    if (this.finished) return null;
    const top = this.stack[this.stack.length - 1];
    const child = this.nextChild(top, false);
    return child ? this.space.key(child.state) : "back";
  }

  step(): StepEvent {
    if (this.finished) {
      const top = this.stack[this.stack.length - 1];
      return { kind: this.success ? "found" : "exhausted", state: top?.state ?? this.space.start, key: top?.key ?? "" };
    }
    this.steps++;
    const top = this.stack[this.stack.length - 1];
    const child = this.nextChild(top, true);
    if (child) {
      const key = this.space.key(child.state);
      this.mark(key, child.state, top.key, this.stack.length);
      this.stack.push({ state: child.state, key, next: 0, succ: null });
      this.peak = Math.max(this.peak, this.stack.length);
      if (this.space.isGoal(child.state)) {
        this.finished = true;
        this.success = true;
        return { kind: "found", state: child.state, key };
      }
      if (this.steps >= this.stepCap) this.finished = true;
      return { kind: "enter", state: child.state, key };
    }
    this.stack.pop();
    this.backtracks++;
    if (this.stack.length === 0) {
      this.finished = true;
      return { kind: "exhausted", state: top.state, key: top.key };
    }
    const now = this.stack[this.stack.length - 1];
    if (this.steps >= this.stepCap) this.finished = true;
    return { kind: "back", state: now.state, key: now.key };
  }

  metrics(): Metrics {
    return {
      explored: this.visited.size,
      depth: Math.max(0, this.stack.length - 1),
      waiting: this.stack.length,
      peak: this.peak,
      pathLength: this.success ? this.stack.length - 1 : null,
      backtracks: this.backtracks,
      steps: this.steps,
    };
  }

  frontier(): State[] { return this.stack.map((f) => f.state); }
  frontierKeys(): string[] { return this.stack.map((f) => f.key); }
  visitedKeys(): ReadonlySet<string> { return this.visited; }
  parentOf(key: string) { return this.parents.get(key) ?? null; }
  depthOf(key: string) { return this.depths.get(key); }
  stateOf(key: string) { return this.states.get(key); }
  path(): State[] { return this.stack.map((f) => f.state); }
  order(): string[] { return this.visitOrder; }
}

export class BfsStepper implements Stepper {
  readonly algorithm = "bfs" as const;
  readonly space: Space;
  private queue: string[] = [];
  private head = 0;
  private visited = new Set<string>();
  private parents = new Map<string, string | null>();
  private states = new Map<string, State>();
  private depths = new Map<string, number>();
  private visitOrder: string[] = [];
  private current: string | null = null;
  private goalKey: string | null = null;
  private peak = 1;
  private steps = 0;
  private finished = false;
  private success = false;

  constructor(space: Space) {
    this.space = space;
    const key = space.key(space.start);
    this.mark(key, space.start, null, 0);
    this.queue.push(key);
    if (space.isGoal(space.start)) { this.finished = true; this.success = true; this.goalKey = key; }
  }

  private mark(key: string, state: State, parent: string | null, depth: number): void {
    this.visited.add(key);
    this.visitOrder.push(key);
    this.parents.set(key, parent);
    this.states.set(key, state);
    this.depths.set(key, depth);
  }

  get done() { return this.finished; }
  get found() { return this.success; }

  peekNext(): string | null {
    if (this.finished || this.head >= this.queue.length) return null;
    return this.queue[this.head];
  }

  /** 一步 = 让队首出发，一次性把它所有“没来过”的邻居排到队尾（目标在被发现时即确认）。 */
  step(): StepEvent {
    if (this.finished) {
      const key = this.goalKey ?? this.current ?? this.space.key(this.space.start);
      return { kind: this.success ? "found" : "exhausted", state: this.states.get(key)!, key };
    }
    if (this.head >= this.queue.length) {
      this.finished = true;
      return { kind: "exhausted", state: this.space.start, key: this.space.key(this.space.start) };
    }
    this.steps++;
    const key = this.queue[this.head++];
    this.current = key;
    const state = this.states.get(key)!;
    const depth = this.depths.get(key)!;
    const discovered: State[] = [];
    if (!this.space.isDead(state)) {
      for (const s of this.space.successors(state)) {
        const k = this.space.key(s.state);
        if (this.visited.has(k)) continue;
        this.mark(k, s.state, key, depth + 1);
        discovered.push(s.state);
        if (this.space.isGoal(s.state)) {
          this.finished = true;
          this.success = true;
          this.goalKey = k;
          this.queue.push(k);
          this.peak = Math.max(this.peak, this.queue.length - this.head);
          return { kind: "found", state: s.state, key: k, discovered };
        }
        this.queue.push(k);
      }
    }
    this.peak = Math.max(this.peak, this.queue.length - this.head);
    if (this.head >= this.queue.length) this.finished = true;
    return { kind: "expand", state, key, discovered };
  }

  metrics(): Metrics {
    return {
      explored: this.visited.size,
      depth: this.current ? this.depths.get(this.current)! : 0,
      waiting: this.queue.length - this.head,
      peak: this.peak,
      pathLength: this.success && this.goalKey ? this.depths.get(this.goalKey)! : null,
      backtracks: 0,
      steps: this.steps,
    };
  }

  frontier(): State[] { return this.queue.slice(this.head).map((k) => this.states.get(k)!); }
  frontierKeys(): string[] { return this.queue.slice(this.head); }
  currentKey(): string | null { return this.current; }
  visitedKeys(): ReadonlySet<string> { return this.visited; }
  parentOf(key: string) { return this.parents.get(key) ?? null; }
  depthOf(key: string) { return this.depths.get(key); }
  stateOf(key: string) { return this.states.get(key); }
  path(): State[] {
    if (!this.goalKey) return [];
    const out: State[] = [];
    for (let k: string | null = this.goalKey; k !== null; k = this.parents.get(k) ?? null) out.push(this.states.get(k)!);
    return out.reverse();
  }
  order(): string[] { return this.visitOrder; }
}

export function runToEnd(stepper: Stepper, cap = 200000): Stepper {
  let n = 0;
  while (!stepper.done && n++ < cap) stepper.step();
  return stepper;
}

/** 完整 BFS：返回每个状态的最少步数与总状态数，仅用于校验与出题（不向玩家展示路线）。 */
export function bfsLayers(space: Space, cap = 50000): { dist: Map<string, number>; goalDepth: number | null; layers: number[] } {
  const dist = new Map<string, number>();
  const startKey = space.key(space.start);
  dist.set(startKey, 0);
  const queue: State[] = [space.start];
  const layers: number[] = [1];
  let goalDepth: number | null = space.isGoal(space.start) ? 0 : null;
  for (let head = 0; head < queue.length && dist.size < cap; head++) {
    const s = queue[head];
    const d = dist.get(space.key(s))!;
    if (space.isDead(s)) continue;
    for (const n of space.successors(s)) {
      const k = space.key(n.state);
      if (dist.has(k)) continue;
      dist.set(k, d + 1);
      layers[d + 1] = (layers[d + 1] ?? 0) + 1;
      if (goalDepth === null && space.isGoal(n.state)) goalDepth = d + 1;
      queue.push(n.state);
    }
  }
  return { dist, goalDepth, layers };
}

export { stateKey };
