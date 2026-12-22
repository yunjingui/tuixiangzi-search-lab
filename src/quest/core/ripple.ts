import type { Direction, State } from "../../core/model.ts";
import type { Space } from "./engine.ts";
import { bfsLayers } from "./engine.ts";

/**
 * 玩家亲手执行的“层层推进”（广度优先）探索。
 * 玩家可以自由选择先派遣哪个等待中的状态——包括“插队”。
 * 插队不会被禁止，但可能让某些格子记下偏大的步数，这正是需要发现的问题。
 */
export interface RNode {
  key: string;
  state: State;
  depth: number;
  parent: string | null;
  dir: Direction | null;
  order: number;
  expanded: boolean;
  dead: boolean;
}

export interface ExpandResult {
  node: RNode;
  discovered: RNode[];
  duplicates: { key: string; state: State; dir: Direction }[];
  goal: RNode | null;
  wasFront: boolean;
  /** 派遣时队伍里还有比它更近（层号更小）的状态。 */
  skippedCloser: boolean;
  /** 因为插队，被记上偏大数字的新状态。 */
  wrongLabels: RNode[];
}

interface Snapshot {
  nodes: Map<string, RNode>;
  queue: string[];
  expanded: string[];
  goal: string | null;
  outOfOrder: number;
}

export class Ripple {
  readonly space: Space;
  nodes = new Map<string, RNode>();
  queue: string[] = [];
  expanded: string[] = [];
  goal: string | null = null;
  outOfOrder = 0;
  readonly trueDist: Map<string, number>;
  private history: Snapshot[] = [];
  private seq = 0;

  constructor(space: Space) {
    this.space = space;
    this.trueDist = bfsLayers(space).dist;
    const key = space.key(space.start);
    this.nodes.set(key, { key, state: space.start, depth: 0, parent: null, dir: null, order: this.seq++, expanded: false, dead: false });
    this.queue.push(key);
  }

  front(): RNode | null { return this.queue.length ? this.nodes.get(this.queue[0])! : null; }
  waiting(): RNode[] { return this.queue.map((k) => this.nodes.get(k)!); }
  minWaitingDepth(): number { return Math.min(...this.waiting().map((n) => n.depth)); }
  isWaiting(key: string): boolean { return this.queue.includes(key); }

  /** 当前正在处理的层：队伍里最小的层号。 */
  currentLayer(): number { return this.queue.length ? this.minWaitingDepth() : -1; }

  /** 预览：派遣某个状态会发现哪些新状态（不修改记录，供动画用）。 */
  preview(key: string): { dir: Direction; state: State; key: string; isNew: boolean }[] {
    const node = this.nodes.get(key);
    if (!node || this.space.isDead(node.state)) return [];
    return this.space.successors(node.state).map((s) => {
      const k = this.space.key(s.state);
      return { dir: s.dir, state: s.state, key: k, isNew: !this.nodes.has(k) };
    });
  }

  expand(key: string): ExpandResult | null {
    const node = this.nodes.get(key);
    if (!node || node.expanded || !this.queue.includes(key)) return null;
    this.history.push(this.snapshot());
    const wasFront = this.queue[0] === key;
    const skippedCloser = this.waiting().some((n) => n.depth < node.depth);
    if (skippedCloser) this.outOfOrder++;
    this.queue.splice(this.queue.indexOf(key), 1);
    node.expanded = true;
    this.expanded.push(key);
    const discovered: RNode[] = [];
    const duplicates: ExpandResult["duplicates"] = [];
    const wrongLabels: RNode[] = [];
    let goal: RNode | null = null;
    node.dead = this.space.isDead(node.state);
    if (!node.dead) {
      for (const s of this.space.successors(node.state)) {
        const k = this.space.key(s.state);
        if (this.nodes.has(k)) { duplicates.push({ key: k, state: s.state, dir: s.dir }); continue; }
        const child: RNode = { key: k, state: s.state, depth: node.depth + 1, parent: key, dir: s.dir, order: this.seq++, expanded: false, dead: this.space.isDead(s.state) };
        this.nodes.set(k, child);
        this.queue.push(k);
        discovered.push(child);
        if ((this.trueDist.get(k) ?? child.depth) < child.depth) wrongLabels.push(child);
        if (!goal && this.space.isGoal(s.state)) goal = child;
      }
    }
    if (goal && !this.goal) this.goal = goal.key;
    return { node, discovered, duplicates, goal, wasFront, skippedCloser, wrongLabels };
  }

  canUndo(): boolean { return this.history.length > 0; }

  undo(): boolean {
    const snap = this.history.pop();
    if (!snap) return false;
    this.nodes = snap.nodes;
    this.queue = snap.queue;
    this.expanded = snap.expanded;
    this.goal = snap.goal;
    this.outOfOrder = snap.outOfOrder;
    return true;
  }

  private snapshot(): Snapshot {
    const nodes = new Map<string, RNode>();
    for (const [k, n] of this.nodes) nodes.set(k, { ...n });
    return { nodes, queue: [...this.queue], expanded: [...this.expanded], goal: this.goal, outOfOrder: this.outOfOrder };
  }

  /** 记下的数字比真正最少步数大的状态。 */
  wrongNodes(): RNode[] {
    return [...this.nodes.values()].filter((n) => (this.trueDist.get(n.key) ?? n.depth) < n.depth);
  }

  pathTo(key: string): RNode[] {
    const out: RNode[] = [];
    for (let k: string | null = key; k !== null; k = this.nodes.get(k)?.parent ?? null) out.push(this.nodes.get(k)!);
    return out.reverse();
  }
}
