import { DIRECTIONS, isWon, move, stateKey, type Board, type Direction, type Move, type State } from "./model.ts";

export type Algorithm = "bfs" | "dfs";
export type SearchStatus =
  | "solved" | "unsolvable" | "expansion-limit" | "timeout" | "cancelled";
export type TraceKind = "expand" | "enter" | "retreat" | "solved" | "unsolvable";

export type DirectionOutcome =
  | "wall"
  | "blocked"
  | "visited"
  | "tried"
  | "enqueued"
  | "chosen"
  | "pending";

export interface DirectionCheck {
  direction: Direction;
  outcome: DirectionOutcome;
  targetCell: number;
  pushed: boolean;
  boxDestCell: number | null;
  nextState: State | null;
  targetNodeId: number | null;
}

export interface FrontierItem {
  id: number;
  state: State;
  depth: number;
  direction: Direction | null;
  role: "current" | "new" | "waiting" | "popped" | "path";
}

export type GraphNodeStatus = "current" | "new" | "active" | "waiting" | "dead" | "popped" | "solved";
export type GraphEdgeKind = "tree" | "active" | "new" | "backtrack" | "visited";

export interface GraphNodeSnap {
  id: number;
  parentId: number | null;
  direction: Direction | null;
  depth: number;
  status: GraphNodeStatus;
}

export interface GraphEdgeSnap {
  from: number;
  to: number;
  direction: Direction;
  kind: GraphEdgeKind;
}

export interface GraphSnapshot {
  nodes: GraphNodeSnap[];
  edges: GraphEdgeSnap[];
  focusNodeId: number;
  totalDiscovered: number;
  windowed: boolean;
}

export interface TraceEvent {
  kind: TraceKind;
  algorithm: Algorithm;
  state: State;
  depth: number;
  sequence: number;
  checks: DirectionCheck[];
  chosenDirection: Direction | null;
  nextState: State | null;
  fromState: State | null;
  frontierSize: number;
  visitedCount: number;
  frontierPreview: FrontierItem[];
  frontierTruncated: boolean;
  graph: GraphSnapshot;
  pseudoLines: number[];
  headline: string;
  whatNext: string;
  whyReason: string;
}

export interface SearchProgress {
  expanded: number;
  generated: number;
  peakFrontier: number;
  peakRetained: number;
  elapsedMs: number;
  depth: number;
  traceTotal: number;
}

export interface SearchOptions {
  maxExpanded?: number;
  maxTimeMs?: number;
  traceLimit?: number;
  onProgress?: (progress: SearchProgress) => void;
  shouldCancel?: () => boolean;
}

export interface SearchResult extends SearchProgress {
  algorithm: Algorithm;
  status: SearchStatus;
  path: Direction[];
  trace: TraceEvent[];
}

export const DEFAULT_SEARCH_OPTIONS = {
  maxExpanded: 200_000,
  maxTimeMs: 5_000,
  traceLimit: 500,
} as const;

const DIR_NAME: Record<Direction, string> = {
  up: "向上",
  down: "向下",
  left: "向左",
  right: "向右",
};

const DIR_SHORT: Record<Direction, string> = {
  up: "上",
  down: "下",
  left: "左",
  right: "右",
};

function adjacentCell(board: Board, position: number, direction: Direction): number {
  const x = position % board.width;
  switch (direction) {
    case "up": return position >= board.width ? position - board.width : -1;
    case "down": return position + board.width < board.width * board.height ? position + board.width : -1;
    case "left": return x > 0 ? position - 1 : -1;
    case "right": return x < board.width - 1 ? position + 1 : -1;
  }
}

function classifyInvalid(board: Board, state: State, direction: Direction): DirectionCheck {
  const targetCell = adjacentCell(board, state.player, direction);
  if (targetCell < 0) {
    return { direction, outcome: "wall", targetCell: -1, pushed: false, boxDestCell: null, nextState: null, targetNodeId: null };
  }
  const tile = board.terrain[targetCell];
  if (tile !== "floor" && tile !== "goal") {
    return { direction, outcome: "wall", targetCell, pushed: false, boxDestCell: null, nextState: null, targetNodeId: null };
  }
  const hasBox = state.boxes.includes(targetCell);
  if (hasBox) {
    const boxDestCell = adjacentCell(board, targetCell, direction);
    return {
      direction,
      outcome: "blocked",
      targetCell,
      pushed: true,
      boxDestCell: boxDestCell >= 0 ? boxDestCell : null,
      nextState: null,
      targetNodeId: null,
    };
  }
  return { direction, outcome: "wall", targetCell, pushed: false, boxDestCell: null, nextState: null, targetNodeId: null };
}

function makeMoveCheck(
  board: Board,
  state: State,
  direction: Direction,
  next: Move,
  outcome: "visited" | "enqueued" | "chosen",
  targetNodeId: number | null,
): DirectionCheck {
  const targetCell = next.state.player;
  const boxDestCell = next.pushed ? adjacentCell(board, targetCell, direction) : null;
  return {
    direction,
    outcome,
    targetCell,
    pushed: next.pushed,
    boxDestCell: boxDestCell !== null && boxDestCell >= 0 ? boxDestCell : null,
    nextState: next.state,
    targetNodeId,
  };
}

function makePlaceholderCheck(
  board: Board,
  state: State,
  direction: Direction,
  outcome: "tried" | "pending",
): DirectionCheck {
  const targetCell = adjacentCell(board, state.player, direction);
  const pushed = targetCell >= 0 && state.boxes.includes(targetCell);
  const boxDestCell = pushed ? adjacentCell(board, targetCell, direction) : null;
  return {
    direction,
    outcome,
    targetCell,
    pushed,
    boxDestCell: boxDestCell !== null && boxDestCell >= 0 ? boxDestCell : null,
    nextState: null,
    targetNodeId: null,
  };
}

function describeSkippedSummary(checks: readonly DirectionCheck[]): string {
  const skipped: string[] = [];
  for (const check of checks) {
    if (check.outcome === "wall") skipped.push(`${DIR_SHORT[check.direction]}方是墙`);
    else if (check.outcome === "blocked") skipped.push(`${DIR_SHORT[check.direction]}方箱子推不动`);
    else if (check.outcome === "visited") {
      skipped.push(check.targetNodeId !== null ? `${DIR_SHORT[check.direction]}方回到#${check.targetNodeId}` : `${DIR_SHORT[check.direction]}方已访问过`);
    } else if (check.outcome === "tried") skipped.push(`${DIR_SHORT[check.direction]}方之前已试过`);
  }
  return skipped.join("，");
}

interface RecordedNode {
  id: number;
  parentId: number | null;
  direction: Direction | null;
  depth: number;
  children: number[];
}

/** 仅在教学模式下启用，轻量维护搜索状态图并生成聚焦窗口快照。 */
class TraceGraphRecorder {
  private readonly nodes: RecordedNode[] = [];
  private readonly keyToId = new Map<string, number>();

  constructor(startKey: string) {
    this.nodes.push({ id: 0, parentId: null, direction: null, depth: 0, children: [] });
    this.keyToId.set(startKey, 0);
  }

  getId(key: string): number | null {
    return this.keyToId.get(key) ?? null;
  }

  addNode(key: string, parentId: number, direction: Direction, depth: number): number {
    const id = this.nodes.length;
    this.nodes.push({ id, parentId, direction, depth, children: [] });
    this.nodes[parentId].children.push(id);
    this.keyToId.set(key, id);
    return id;
  }

  snapshot(options: {
    focusId: number;
    currentId: number;
    newIds: readonly number[];
    activeIds: ReadonlySet<number>;
    waitingIds?: ReadonlySet<number>;
    poppedId?: number | null;
    solvedId?: number | null;
    backtrackToId?: number | null;
    visitedLinks?: readonly { from: number; to: number; direction: Direction }[];
  }): GraphSnapshot {
    const maxWindow = 24;
    const total = this.nodes.length;
    const selected = new Set<number>();

    if (total <= maxWindow) {
      for (let i = 0; i < total; i++) selected.add(i);
    } else {
      const addAncestors = (startId: number, maxHops: number) => {
        let cur: number | null = startId;
        let hops = 0;
        while (cur !== null && hops <= maxHops) {
          selected.add(cur);
          cur = this.nodes[cur].parentId;
          hops++;
        }
      };

      addAncestors(options.focusId, 4);
      addAncestors(options.currentId, 4);
      for (const id of options.newIds) addAncestors(id, 3);
      if (options.poppedId !== undefined && options.poppedId !== null) addAncestors(options.poppedId, 3);
      if (options.solvedId !== undefined && options.solvedId !== null) addAncestors(options.solvedId, 5);

      // 补充焦点和当前节点的子节点与兄弟节点，保留网状分支上下文
      const expandNeighborhood = (id: number) => {
        const node = this.nodes[id];
        for (const child of node.children) {
          if (selected.size >= maxWindow) break;
          selected.add(child);
        }
        if (node.parentId !== null) {
          for (const sib of this.nodes[node.parentId].children) {
            if (selected.size >= maxWindow) break;
            selected.add(sib);
          }
        }
      };
      expandNeighborhood(options.currentId);
      if (options.focusId !== options.currentId) expandNeighborhood(options.focusId);

      // 确保窗口内连通：补全所有已选节点到窗口最低公共层以上的直接父节点（最多补到 maxWindow + 2）
      const snapshotList = [...selected];
      for (const id of snapshotList) {
        const parent = this.nodes[id].parentId;
        if (parent !== null && !selected.has(parent) && selected.size < maxWindow + 2) {
          selected.add(parent);
        }
      }
    }

    const newSet = new Set(options.newIds);
    const orderedIds = [...selected].sort((a, b) => a - b);

    const nodes: GraphNodeSnap[] = orderedIds.map((id) => {
      const rec = this.nodes[id];
      let status: GraphNodeStatus = "dead";
      if (options.solvedId === id) status = "solved";
      else if (options.poppedId === id) status = "popped";
      else if (newSet.has(id)) status = "new";
      else if (options.currentId === id) status = "current";
      else if (options.activeIds.has(id)) status = "active";
      else if (options.waitingIds?.has(id)) status = "waiting";

      return {
        id: rec.id,
        parentId: rec.parentId !== null && selected.has(rec.parentId) ? rec.parentId : null,
        direction: rec.direction,
        depth: rec.depth,
        status,
      };
    });

    const edges: GraphEdgeSnap[] = [];
    for (const node of nodes) {
      if (node.parentId === null || node.direction === null) continue;
      let kind: GraphEdgeKind = "tree";
      if (newSet.has(node.id)) kind = "new";
      else if (options.poppedId === node.id && options.backtrackToId === node.parentId) kind = "backtrack";
      else if (
        (options.activeIds.has(node.id) || options.currentId === node.id || options.solvedId === node.id)
        && (options.activeIds.has(node.parentId) || options.currentId === node.parentId)
      ) {
        kind = "active";
      }
      edges.push({ from: node.parentId, to: node.id, direction: node.direction, kind });
    }

    if (options.visitedLinks) {
      const seenCross = new Set<string>();
      for (const link of options.visitedLinks) {
        if (!selected.has(link.from) || !selected.has(link.to) || link.from === link.to) continue;
        // 若两者已有树边且方向相反（刚走过来又回头看父节点），仍保留一条虚线回边帮助初学者理解去重
        const sig = `${link.from}->${link.to}`;
        if (seenCross.has(sig)) continue;
        seenCross.add(sig);
        edges.push({ from: link.from, to: link.to, direction: link.direction, kind: "visited" });
      }
    }

    return {
      nodes,
      edges,
      focusNodeId: options.focusId,
      totalDiscovered: total,
      windowed: total > selected.size,
    };
  }
}

type TracePayload = Omit<TraceEvent, "sequence">;

/** 保留开头连续教学步，对超长轨迹进行等距抽样，并始终保留最终事件。 */
class SearchTrace {
  private readonly capacity: number;
  private readonly earlySize: number;
  private readonly early: TraceEvent[] = [];
  private sampled: TraceEvent[] = [];
  private stride = 1;
  private last: TraceEvent | undefined;
  total = 0;

  constructor(capacity: number) {
    this.capacity = capacity;
    this.earlySize = Math.min(120, Math.floor(Math.max(0, capacity - 1) / 3));
  }

  get enabled(): boolean {
    return this.capacity > 0;
  }

  record(build: () => TracePayload, forceKeep = false): void {
    if (!this.capacity) return;
    const sequence = ++this.total;
    const slots = this.capacity - this.earlySize - 1;
    const inEarly = this.early.length < this.earlySize;
    const inSample = !inEarly && slots >= 1 && sequence % this.stride === 0;
    if (!inEarly && !inSample && !forceKeep) return;

    const event: TraceEvent = { ...build(), sequence };
    this.last = event;
    if (inEarly) {
      this.early.push(event);
      return;
    }
    if (!inSample) return;
    this.sampled.push(event);
    if (this.sampled.length > slots) {
      this.stride *= 2;
      this.sampled = this.sampled.filter((sample) => sample.sequence % this.stride === 0);
    }
  }

  events(): TraceEvent[] {
    const result = [...this.early, ...this.sampled];
    if (this.last && !result.includes(this.last)) result.push(this.last);
    return result.sort((a, b) => a.sequence - b.sequence);
  }
}

function limitValue(value: number | undefined, fallback: number, integer = true): number {
  if (value === undefined) return fallback;
  if (value < 0 || !Number.isFinite(value) || (integer && !Number.isSafeInteger(value))) {
    throw new RangeError("搜索预算必须为非负有限数值，计数型预算必须是整数");
  }
  return value;
}

class SearchRun {
  private readonly start = performance.now();
  private lastUpdate = this.start;
  private readonly algorithm: Algorithm;
  private readonly options: SearchOptions;
  readonly maxExpanded: number;
  readonly maxTimeMs: number;
  readonly trace: SearchTrace;
  expanded = 0;
  generated = 0;
  peakFrontier = 0;
  peakRetained = 0;
  depth = 0;

  constructor(algorithm: Algorithm, options: SearchOptions) {
    this.algorithm = algorithm;
    this.options = options;
    this.maxExpanded = limitValue(options.maxExpanded, DEFAULT_SEARCH_OPTIONS.maxExpanded);
    this.maxTimeMs = limitValue(options.maxTimeMs, DEFAULT_SEARCH_OPTIONS.maxTimeMs, false);
    const traceLimit = limitValue(options.traceLimit, DEFAULT_SEARCH_OPTIONS.traceLimit);
    this.trace = new SearchTrace(traceLimit);
  }

  private progress(now: number): SearchProgress {
    return {
      expanded: this.expanded,
      generated: this.generated,
      peakFrontier: this.peakFrontier,
      peakRetained: this.peakRetained,
      elapsedMs: now - this.start,
      depth: this.depth,
      traceTotal: this.trace.total,
    };
  }

  interrupted(): "cancelled" | "timeout" | null {
    if (this.options.shouldCancel?.()) return "cancelled";
    const now = performance.now();
    if (now - this.start >= this.maxTimeMs) return "timeout";
    if (this.options.onProgress && now - this.lastUpdate >= 60) {
      this.options.onProgress(this.progress(now));
      this.lastUpdate = now;
    }
    return null;
  }

  measureStorage(frontier: number, retained: number): void {
    this.peakFrontier = Math.max(this.peakFrontier, frontier);
    this.peakRetained = Math.max(this.peakRetained, retained);
  }

  finish(status: SearchStatus, path: Direction[] = []): SearchResult {
    const progress = this.progress(performance.now());
    this.options.onProgress?.(progress);
    return { algorithm: this.algorithm, status, path, ...progress, trace: this.trace.events() };
  }
}

interface BfsNode {
  id: number;
  state: State;
  depth: number;
  parent: BfsNode | null;
  direction: Direction | null;
}

function buildBfsQueuePreview(
  queue: readonly (BfsNode | undefined)[],
  head: number,
  current: BfsNode,
  newlyAddedCount: number,
): { items: FrontierItem[]; truncated: boolean } {
  const remainingStart = head + 1;
  const remainingCount = queue.length - remainingStart;
  const newStart = queue.length - newlyAddedCount;
  const items: FrontierItem[] = [{
    id: current.id,
    state: current.state,
    depth: current.depth,
    direction: current.direction,
    role: "current",
  }];

  const maxRemaining = 7;
  if (remainingCount <= maxRemaining) {
    for (let i = remainingStart; i < queue.length; i++) {
      const node = queue[i]!;
      items.push({
        id: node.id,
        state: node.state,
        depth: node.depth,
        direction: node.direction,
        role: i >= newStart ? "new" : "waiting",
      });
    }
    return { items, truncated: false };
  }

  const headSlots = Math.max(2, maxRemaining - Math.min(newlyAddedCount, 4));
  const tailStart = Math.max(remainingStart + headSlots, queue.length - Math.max(newlyAddedCount, 2));
  for (let i = remainingStart; i < remainingStart + headSlots; i++) {
    const node = queue[i]!;
    items.push({
      id: node.id,
      state: node.state,
      depth: node.depth,
      direction: node.direction,
      role: i >= newStart ? "new" : "waiting",
    });
  }
  for (let i = tailStart; i < queue.length; i++) {
    const node = queue[i]!;
    items.push({
      id: node.id,
      state: node.state,
      depth: node.depth,
      direction: node.direction,
      role: i >= newStart ? "new" : "waiting",
    });
  }
  return { items, truncated: tailStart > remainingStart + headSlots };
}

function bfsAncestorSet(node: BfsNode): Set<number> {
  const ids = new Set<number>();
  for (let cur: BfsNode | null = node; cur; cur = cur.parent) ids.add(cur.id);
  return ids;
}

function breadthFirst(board: Board, start: State, run: SearchRun): SearchResult {
  const startKey = stateKey(start);
  const queue: (BfsNode | undefined)[] = [{ id: 0, state: start, depth: 0, parent: null, direction: null }];
  const seen = new Set([startKey]);
  const graph = run.trace.enabled ? new TraceGraphRecorder(startKey) : null;
  let nextId = 1;
  run.measureStorage(1, 1);

  for (let head = 0; head < queue.length; head++) {
    const stopped = run.interrupted();
    if (stopped) return run.finish(stopped);
    const node = queue[head]!;
    queue[head] = undefined;
    run.depth = node.depth;

    if (isWon(board, node.state)) {
      const path: Direction[] = [];
      for (let current = node; current.parent; current = current.parent) {
        path.push(current.direction!);
      }
      path.reverse();
      if (graph) {
        run.trace.record(() => {
          const preview = buildBfsQueuePreview(queue, head, node, 0);
          const waitingIds = new Set<number>();
          for (let i = head + 1; i < Math.min(queue.length, head + 25); i++) waitingIds.add(queue[i]!.id);
          return {
            kind: "solved",
            algorithm: "bfs",
            state: node.state,
            depth: node.depth,
            checks: [],
            chosenDirection: null,
            nextState: null,
            fromState: node.parent?.state ?? null,
            frontierSize: queue.length - head - 1,
            visitedCount: seen.size,
            frontierPreview: preview.items,
            frontierTruncated: preview.truncated,
            graph: graph.snapshot({
              focusId: node.id,
              currentId: node.id,
              newIds: [],
              activeIds: bfsAncestorSet(node),
              waitingIds,
              solvedId: node.id,
            }),
            pseudoLines: [4, 5],
            headline: node.depth === 0 ? "起点已通关" : `找到最短解（共 ${path.length} 步）`,
            whatNext: node.depth === 0
              ? "所有箱子已在目标点，直接结束搜索。"
              : `沿父指针从 #${node.id} 倒推回起点 #0，输出 ${path.length} 步最短路线。`,
            whyReason: node.depth === 0
              ? "检查队首（起点 #0）即满足通关条件，无需继续扩展。"
              : `所有少于 ${node.depth} 步的局面都已提前查完且未通关，所以首次遇到的通关节点 #${node.id} 必为最短解。`,
          };
        }, true);
      }
      return run.finish("solved", path);
    }

    if (run.expanded >= run.maxExpanded) return run.finish("expansion-limit");
    run.expanded++;

    const checks: DirectionCheck[] | null = graph ? [] : null;
    const enqueuedDirs: { id: number; direction: Direction; pushed: boolean }[] = [];
    const visitedLinks: { from: number; to: number; direction: Direction }[] = [];

    for (const direction of DIRECTIONS) {
      const next = move(board, node.state, direction);
      if (!next) {
        if (checks) checks.push(classifyInvalid(board, node.state, direction));
        continue;
      }
      run.generated++;
      const key = stateKey(next.state);
      if (seen.has(key)) {
        if (checks && graph) {
          const existingId = graph.getId(key);
          checks.push(makeMoveCheck(board, node.state, direction, next, "visited", existingId));
          if (existingId !== null) visitedLinks.push({ from: node.id, to: existingId, direction });
        }
        continue;
      }
      seen.add(key);
      const childId = graph ? graph.addNode(key, node.id, direction, node.depth + 1) : nextId++;
      queue.push({ id: childId, state: next.state, depth: node.depth + 1, parent: node, direction });
      if (checks) {
        checks.push(makeMoveCheck(board, node.state, direction, next, "enqueued", childId));
        enqueuedDirs.push({ id: childId, direction, pushed: next.pushed });
      }
    }

    const frontierSize = queue.length - head - 1;
    run.measureStorage(frontierSize, seen.size);

    if (checks && graph) {
      const nextQueued = head + 1 < queue.length ? queue[head + 1]! : null;
      run.trace.record(() => {
        const preview = buildBfsQueuePreview(queue, head, node, enqueuedDirs.length);
        const waitingIds = new Set<number>();
        for (let i = head + 1; i < Math.min(queue.length, head + 25); i++) waitingIds.add(queue[i]!.id);
        const addedLabels = enqueuedDirs.map((item) =>
          item.pushed ? `#${item.id}(${DIR_NAME[item.direction]}推箱)` : `#${item.id}(${DIR_NAME[item.direction]})`,
        );
        const skippedText = describeSkippedSummary(checks);
        const headline = enqueuedDirs.length > 0
          ? `扩展 #${node.id} · 新增 ${enqueuedDirs.length} 个节点入队`
          : `扩展 #${node.id} · 无新节点入队`;
        const whatNext = nextQueued
          ? (enqueuedDirs.length > 0
            ? `把 ${addedLabels.join("、")} 排入队尾（第 ${node.depth + 1} 层）；下一步从队首取出 #${nextQueued.id}（第 ${nextQueued.depth} 层）。`
            : `本步无新节点入队；下一步直接从队首取出 #${nextQueued.id}（第 ${nextQueued.depth} 层）。`)
          : "队列已清空，下一步将判定当前局面无解。";
        const whyReason = enqueuedDirs.length > 0
          ? `队列遵循「先进先出」：#${node.id} 排在队首（第 ${node.depth} 层），必须先看完它；新发现的节点挂到网状图下一层并排到队尾，确保逐层向外搜索。`
          : `从 #${node.id} 试探四个方向均不可行或已访问（${skippedText || "无合法后继"}），不产生新节点，继续看队首下一位。`;
        return {
          kind: "expand",
          algorithm: "bfs",
          state: node.state,
          depth: node.depth,
          checks,
          chosenDirection: null,
          nextState: nextQueued?.state ?? null,
          fromState: node.parent?.state ?? null,
          frontierSize,
          visitedCount: seen.size,
          frontierPreview: preview.items,
          frontierTruncated: preview.truncated,
          graph: graph.snapshot({
            focusId: node.id,
            currentId: node.id,
            newIds: enqueuedDirs.map((e) => e.id),
            activeIds: bfsAncestorSet(node),
            waitingIds,
            visitedLinks,
          }),
          pseudoLines: enqueuedDirs.length > 0 ? [7, 8] : [3, 6],
          headline,
          whatNext,
          whyReason,
        };
      });
    }
  }

  if (graph) {
    run.trace.record(() => ({
      kind: "unsolvable",
      algorithm: "bfs",
      state: start,
      depth: run.depth,
      checks: [],
      chosenDirection: null,
      nextState: null,
      fromState: null,
      frontierSize: 0,
      visitedCount: seen.size,
      frontierPreview: [],
      frontierTruncated: false,
      graph: graph.snapshot({ focusId: 0, currentId: 0, newIds: [], activeIds: new Set() }),
      pseudoLines: [2, 9],
      headline: "队列为空 · 证明当前局面无解",
      whatNext: "所有从起点出发可能到达的局面都已排查完毕，可以撤销几步或重新开始。",
      whyReason: `BFS 共检查完全部 ${seen.size} 个可达局面，队列已经完全清空仍未出现通关状态，因此可以 100% 确定当前局面无解。`,
    }), true);
  }
  return run.finish("unsolvable");
}

interface DfsFrame {
  id: number;
  state: State;
  depth: number;
  direction: Direction | null;
  next: number;
}

function buildDfsStackPreview(
  stack: readonly DfsFrame[],
  highlight: { kind: "enter" } | { kind: "retreat"; popped: DfsFrame } | { kind: "solved" },
): { items: FrontierItem[]; truncated: boolean } {
  const maxItems = 8;
  const items: FrontierItem[] = [];
  const total = stack.length;
  const startIdx = Math.max(0, total - (highlight.kind === "retreat" ? maxItems - 1 : maxItems));
  for (let i = startIdx; i < total; i++) {
    const frame = stack[i];
    const isTop = i === total - 1;
    let role: FrontierItem["role"] = "path";
    if (highlight.kind === "enter") {
      if (isTop) role = "new";
      else if (i === total - 2) role = "current";
    } else if (highlight.kind === "retreat") {
      if (isTop) role = "current";
    } else if (isTop) {
      role = "current";
    }
    items.push({
      id: frame.id,
      state: frame.state,
      depth: frame.depth,
      direction: frame.direction,
      role,
    });
  }
  if (highlight.kind === "retreat") {
    items.push({
      id: highlight.popped.id,
      state: highlight.popped.state,
      depth: highlight.popped.depth,
      direction: highlight.popped.direction,
      role: "popped",
    });
  }
  return { items, truncated: startIdx > 0 };
}

function depthFirst(board: Board, start: State, run: SearchRun): SearchResult {
  const startKey = stateKey(start);
  const stack: DfsFrame[] = [{ id: 0, state: start, depth: 0, direction: null, next: -1 }];
  const seen = new Set([startKey]);
  const graph = run.trace.enabled ? new TraceGraphRecorder(startKey) : null;
  let nextId = 1;
  run.measureStorage(1, 1);

  while (stack.length > 0) {
    const stopped = run.interrupted();
    if (stopped) return run.finish(stopped);

    const current = stack[stack.length - 1];
    if (current.next === -1) {
      run.depth = Math.max(run.depth, current.depth);
      if (isWon(board, current.state)) {
        const path = stack.slice(1).map((node) => node.direction!);
        if (graph) {
          run.trace.record(() => {
            const preview = buildDfsStackPreview(stack, { kind: "solved" });
            return {
              kind: "solved",
              algorithm: "dfs",
              state: current.state,
              depth: current.depth,
              checks: [],
              chosenDirection: null,
              nextState: null,
              fromState: stack.length > 1 ? stack[stack.length - 2].state : null,
              frontierSize: stack.length,
              visitedCount: seen.size,
              frontierPreview: preview.items,
              frontierTruncated: preview.truncated,
              graph: graph.snapshot({
                focusId: current.id,
                currentId: current.id,
                newIds: [],
                activeIds: new Set(stack.map((f) => f.id)),
                solvedId: current.id,
              }),
              pseudoLines: [4, 5],
              headline: current.depth === 0 ? "起点已通关" : `找到首条可行解（共 ${path.length} 步）`,
              whatNext: current.depth === 0
                ? "所有箱子已在目标点，直接结束搜索。"
                : `节点 #${current.id} 通关！直接输出当前栈里的 ${path.length} 步路径并停止搜索。`,
              whyReason: current.depth === 0
                ? "检查栈顶（起点 #0）即满足通关条件，无需继续深入。"
                : `DFS 沿分支一路深挖，遇到第一个通关节点 #${current.id} 就立刻返回，因此一定可行，但不保证步数最少。`,
            };
          }, true);
        }
        return run.finish("solved", path);
      }
      if (run.expanded >= run.maxExpanded) return run.finish("expansion-limit");
      run.expanded++;
      current.next = 0;
    }

    const startNext = current.next;
    const checks: DirectionCheck[] | null = graph ? [] : null;
    const visitedLinks: { from: number; to: number; direction: Direction }[] = [];
    if (checks) {
      for (let i = 0; i < startNext; i++) {
        checks.push(makePlaceholderCheck(board, current.state, DIRECTIONS[i], "tried"));
      }
    }

    let pushedChild = false;
    while (current.next < DIRECTIONS.length) {
      const dirIndex = current.next++;
      const direction = DIRECTIONS[dirIndex];
      const next = move(board, current.state, direction);
      if (!next) {
        if (checks) checks.push(classifyInvalid(board, current.state, direction));
        continue;
      }
      run.generated++;
      const key = stateKey(next.state);
      if (seen.has(key)) {
        if (checks && graph) {
          const existingId = graph.getId(key);
          checks.push(makeMoveCheck(board, current.state, direction, next, "visited", existingId));
          if (existingId !== null) visitedLinks.push({ from: current.id, to: existingId, direction });
        }
        continue;
      }
      seen.add(key);
      const childId = graph ? graph.addNode(key, current.id, direction, current.depth + 1) : nextId++;
      const child: DfsFrame = { id: childId, state: next.state, depth: current.depth + 1, direction, next: -1 };
      stack.push(child);
      run.measureStorage(stack.length, seen.size);

      if (checks && graph) {
        checks.push(makeMoveCheck(board, current.state, direction, next, "chosen", childId));
        for (let i = dirIndex + 1; i < DIRECTIONS.length; i++) {
          checks.push(makePlaceholderCheck(board, current.state, DIRECTIONS[i], "pending"));
        }
        const resumed = startNext > 0;
        const pushedBox = next.pushed;
        run.trace.record(() => {
          const preview = buildDfsStackPreview(stack, { kind: "enter" });
          const skippedText = describeSkippedSummary(checks.slice(0, dirIndex));
          const pendingDirs = DIRECTIONS.slice(dirIndex + 1).map((d) => DIR_SHORT[d]);
          const actionText = pushedBox ? `${DIR_NAME[direction]}（推箱）` : DIR_NAME[direction];
          const headline = resumed
            ? `从 #${current.id} 换新分支 → 压入 #${child.id}`
            : `从 #${current.id} 深入「${actionText}」→ 压入 #${child.id}`;
          const whatNext = `网状图从 #${current.id} 向下连出新节点 #${child.id}（${actionText}），同时将 #${child.id} 压入左侧栈顶。`;
          const whyReason = `${resumed ? "上一分支已回溯至此。" : ""}按 上→下→左→右 顺序，${skippedText ? `前面已跳过（${skippedText}），` : ""}「${DIR_NAME[direction]}」是首个未访问新节点，按「栈·后进先出」立刻压栈深入${pendingDirs.length ? `（${pendingDirs.join("、")} 留待回溯再试）` : ""}。`;
          return {
            kind: "enter",
            algorithm: "dfs",
            state: current.state,
            depth: current.depth,
            checks,
            chosenDirection: direction,
            nextState: child.state,
            fromState: stack.length >= 3 ? stack[stack.length - 3].state : null,
            frontierSize: stack.length,
            visitedCount: seen.size,
            frontierPreview: preview.items,
            frontierTruncated: preview.truncated,
            graph: graph.snapshot({
              focusId: child.id,
              currentId: current.id,
              newIds: [child.id],
              activeIds: new Set(stack.map((f) => f.id)),
              visitedLinks,
            }),
            pseudoLines: [7, 8],
            headline,
            whatNext,
            whyReason,
          };
        });
      }

      pushedChild = true;
      break;
    }

    if (!pushedChild) {
      stack.pop();
      const restored = stack[stack.length - 1] ?? null;
      if (checks && graph) {
        const resumed = startNext > 0;
        run.trace.record(() => {
          const preview = buildDfsStackPreview(stack, { kind: "retreat", popped: current });
          const skippedText = describeSkippedSummary(checks);
          const headline = restored
            ? (resumed ? `#${current.id} 分支试完 · 弹栈退回 #${restored.id}` : `#${current.id} 死胡同 · 弹栈回溯至 #${restored.id}`)
            : "起点 #0 已穷尽 · 判定无解";
          const whatNext = restored
            ? `左侧将 #${current.id} 从栈顶弹出，右侧网状图沿回退边返回父节点 #${restored.id}，继续试探剩余方向。`
            : "栈已清空，所有可达局面全部查完，确认当前局面无解。";
          const whyReason = restored
            ? `#${current.id} 四个方向已全部检查完且无新路（${skippedText || "无合法后继"}），按「栈·后进先出」弹出死胡同，退回最近的可分支节点 #${restored.id}。`
            : `起点四个方向（${skippedText || "无合法后继"}）及整棵搜索树均已穷尽仍未通关，因此无解。`;
          return {
            kind: restored ? "retreat" : "unsolvable",
            algorithm: "dfs",
            state: current.state,
            depth: current.depth,
            checks,
            chosenDirection: null,
            nextState: restored?.state ?? null,
            fromState: current.state,
            frontierSize: stack.length,
            visitedCount: seen.size,
            frontierPreview: preview.items,
            frontierTruncated: preview.truncated,
            graph: graph.snapshot({
              focusId: restored ? restored.id : current.id,
              currentId: restored ? restored.id : current.id,
              newIds: [],
              activeIds: new Set(stack.map((f) => f.id)),
              poppedId: current.id,
              backtrackToId: restored?.id ?? null,
              visitedLinks,
            }),
            pseudoLines: restored ? [9, 10] : [2, 10],
            headline,
            whatNext,
            whyReason,
          };
        }, !restored);
      }
    }
  }

  return run.finish("unsolvable");
}

export function solve(
  board: Board, start: State, algorithm: Algorithm, options: SearchOptions = {},
): SearchResult {
  const run = new SearchRun(algorithm, options);
  if (algorithm === "bfs") return breadthFirst(board, start, run);
  return depthFirst(board, start, run);
}
