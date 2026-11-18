import { DIRECTIONS, isWon, move, stateKey, type Board, type Direction, type State } from "./model.ts";

export type Algorithm = "bfs" | "dfs" | "iddfs";
export type SearchStatus =
  | "solved" | "unsolvable" | "expansion-limit" | "timeout" | "depth-limit" | "cancelled";
export type TraceKind = "expand" | "enter" | "retreat" | "round" | "solved";

export interface TraceEvent {
  kind: TraceKind;
  state: State;
  depth: number;
  limit: number | null;
  sequence: number;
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
  maxDepth?: number;
  traceLimit?: number;
  seed?: number;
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
  maxDepth: 100,
  traceLimit: 480,
} as const;

/** 保留开头与轮次切换，对其余事件抽样，并额外保留最后一帧。 */
class SearchTrace {
  private readonly capacity: number;
  private readonly earlySize: number;
  private readonly roundSize: number;
  private readonly early: TraceEvent[] = [];
  private readonly rounds: TraceEvent[] = [];
  private sampled: TraceEvent[] = [];
  private stride = 1;
  private last: TraceEvent | undefined;
  total = 0;

  constructor(capacity: number, algorithm: Algorithm) {
    this.capacity = capacity;
    this.earlySize = Math.min(60, Math.floor(Math.max(0, capacity - 1) / 3));
    this.roundSize = algorithm === "iddfs" ? Math.floor(capacity / 5) : 0;
  }

  add(kind: TraceKind, state: State, depth: number, limit: number | null): void {
    if (!this.capacity) return;
    const sequence = ++this.total;
    const event = { kind, state, depth, limit, sequence };
    this.last = event;
    if (this.early.length < this.earlySize) {
      this.early.push(event);
      return;
    }
    if (kind === "round" && this.roundSize > 0) {
      if (this.rounds.length === this.roundSize) this.rounds.shift();
      this.rounds.push(event);
      return;
    }
    const slots = this.capacity - this.earlySize - this.roundSize - 1;
    if (slots < 1 || sequence % this.stride !== 0) return;
    this.sampled.push(event);
    if (this.sampled.length > slots) {
      this.stride *= 2;
      this.sampled = this.sampled.filter((sample) => sample.sequence % this.stride === 0);
    }
  }

  events(): TraceEvent[] {
    const result = [...this.early, ...this.rounds, ...this.sampled];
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
  readonly maxDepth: number;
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
    this.maxDepth = limitValue(options.maxDepth, DEFAULT_SEARCH_OPTIONS.maxDepth);
    const traceLimit = limitValue(options.traceLimit, DEFAULT_SEARCH_OPTIONS.traceLimit);
    this.trace = new SearchTrace(traceLimit, algorithm);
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
  state: State;
  depth: number;
  parent: BfsNode | null;
  direction: Direction | null;
}

function breadthFirst(board: Board, start: State, run: SearchRun): SearchResult {
  const queue: (BfsNode | undefined)[] = [{ state: start, depth: 0, parent: null, direction: null }];
  const seen = new Set([stateKey(start)]);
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
      run.trace.add("solved", node.state, node.depth, null);
      return run.finish("solved", path.reverse());
    }
    if (run.expanded >= run.maxExpanded) return run.finish("expansion-limit");
    run.expanded++;
    run.trace.add("expand", node.state, node.depth, null);
    for (const direction of DIRECTIONS) {
      const next = move(board, node.state, direction);
      if (!next) continue;
      run.generated++;
      const key = stateKey(next.state);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ state: next.state, depth: node.depth + 1, parent: node, direction });
    }
    run.measureStorage(queue.length - head - 1, seen.size);
  }
  return run.finish("unsolvable");
}

interface DfsFrame {
  state: State;
  depth: number;
  direction: Direction | null;
  next: number;
}

function randomSource(seed: number | undefined): () => number {
  if (seed === undefined) return Math.random;
  if (!Number.isSafeInteger(seed)) throw new RangeError("随机种子必须是安全整数");
  // xorshift32 要求初始值非零。
  let value = (seed >>> 0) || 0x9e3779b9;
  return () => {
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    return (value >>> 0) / 0x100000000;
  };
}

interface RandomFrame extends DfsFrame {
  directions: Direction[];
}

function randomizedDepthFirst(
  board: Board, start: State, run: SearchRun, seed: number | undefined,
): SearchResult {
  const random = randomSource(seed);
  const frame = (state: State, direction: Direction | null, depth: number): RandomFrame => {
    const directions: Direction[] = [...DIRECTIONS];
    for (let index = directions.length - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [directions[index], directions[other]] = [directions[other], directions[index]];
    }
    return { state, direction, depth, directions, next: -1 };
  };
  const stack = [frame(start, null, 0)];
  // 普通回溯无需按深度重复搜索。同一局面的可选动作与到达路线无关。
  const seen = new Set([stateKey(start)]);
  run.measureStorage(1, 1);
  while (stack.length > 0) {
    const stopped = run.interrupted();
    if (stopped) return run.finish(stopped);
    const current = stack[stack.length - 1];
    if (current.next === -1) {
      run.depth = Math.max(run.depth, current.depth);
      if (isWon(board, current.state)) {
        const path = stack.slice(1).map((node) => node.direction!);
        run.trace.add("solved", current.state, current.depth, null);
        return run.finish("solved", path);
      }
      if (run.expanded >= run.maxExpanded) return run.finish("expansion-limit");
      run.expanded++;
      run.trace.add("enter", current.state, current.depth, null);
      current.next = 0;
    }
    if (current.next === current.directions.length) {
      stack.pop();
      const restored = stack[stack.length - 1];
      if (restored) run.trace.add("retreat", restored.state, restored.depth, null);
      continue;
    }
    const direction = current.directions[current.next++];
    const next = move(board, current.state, direction);
    if (!next) continue;
    run.generated++;
    const key = stateKey(next.state);
    if (seen.has(key)) continue;
    seen.add(key);
    stack.push(frame(next.state, direction, current.depth + 1));
    run.measureStorage(stack.length, seen.size);
  }
  return run.finish("unsolvable");
}

function iterativeDeepening(board: Board, start: State, run: SearchRun): SearchResult {
  const startKey = stateKey(start);
  for (let limit = 0; limit <= run.maxDepth; limit++) {
    run.depth = limit;
    const stack: DfsFrame[] = [{ state: start, depth: 0, direction: null, next: -1 }];
    // 同一轮中，某局面只有在剩余步数变多时才有必要再次探索。
    const bestRemaining = new Map([[startKey, limit]]);
    let boundaryCount = limit === 0 ? 1 : 0;
    run.measureStorage(1, 1);
    run.trace.add("round", start, 0, limit);

    while (stack.length > 0) {
      const stopped = run.interrupted();
      if (stopped) return run.finish(stopped);
      const current = stack[stack.length - 1];
      if (current.next === -1) {
        if (isWon(board, current.state)) {
          const path = stack.slice(1).map((frame) => frame.direction!);
          run.trace.add("solved", current.state, current.depth, limit);
          return run.finish("solved", path);
        }
        if (current.depth === limit) {
          run.trace.add("enter", current.state, current.depth, limit);
          current.next = DIRECTIONS.length;
        } else {
          if (run.expanded >= run.maxExpanded) return run.finish("expansion-limit");
          run.expanded++;
          run.trace.add("enter", current.state, current.depth, limit);
          current.next = 0;
        }
      }

      if (current.next === DIRECTIONS.length) {
        stack.pop();
        const restored = stack[stack.length - 1] ?? current;
        run.trace.add("retreat", restored.state, restored.depth, limit);
        continue;
      }
      const direction = DIRECTIONS[current.next++];
      const next = move(board, current.state, direction);
      if (!next) continue;
      run.generated++;
      const key = stateKey(next.state);
      const depth = current.depth + 1;
      const remaining = limit - depth;
      const previous = bestRemaining.get(key);
      if (previous !== undefined && previous >= remaining) continue;
      if (remaining === 0) boundaryCount++;
      else if (previous === 0) boundaryCount--;
      bestRemaining.set(key, remaining);
      stack.push({ state: next.state, depth, direction, next: -1 });
      run.measureStorage(stack.length, bestRemaining.size);
    }
    // 没有局面仅在深度边界被发现时，所有可达局面的合法后继都已检查。
    if (boundaryCount === 0) return run.finish("unsolvable");
  }
  return run.finish("depth-limit");
}

export function solve(
  board: Board, start: State, algorithm: Algorithm, options: SearchOptions = {},
): SearchResult {
  const run = new SearchRun(algorithm, options);
  if (algorithm === "bfs") return breadthFirst(board, start, run);
  if (algorithm === "dfs") return randomizedDepthFirst(board, start, run, options.seed);
  return iterativeDeepening(board, start, run);
}
