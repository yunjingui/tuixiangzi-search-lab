import { DIRECTIONS, isWon, move, parseBoard, stateKey } from "./model.ts";
import type { Board, Direction, State } from "./model.ts";
import type { Level } from "./levels.ts";
import type {
  Algorithm,
  DirectionCheck,
  DirectionOutcome,
  FrontierItem,
  GraphEdgeKind,
  GraphEdgeSnap,
  GraphNodeSnap,
  GraphNodeStatus,
  GraphSnapshot,
} from "./search.ts";

export const TUTORIAL_LEVEL: Level = {
  id: "tutorial-intro",
  name: "引导微关 · 认识搜索",
  description: "专为零基础设计的迷你房间：亲手扮演 DFS 或 BFS，体验入栈回溯与逐层入队。",
  difficulty: "引导",
  board: parseBoard([
    "#######",
    "## # ##",
    "##@  ##",
    "## # ##",
    "## $. #",
    "#######",
  ]),
};

export type TutorialPhase =
  | "dfs-pick"        // DFS: 等待玩家按 上→下→左→右 选出第一个未访问合法方向
  | "dfs-backtrack"   // DFS: 当前节点四方向无新路，等待玩家亲手弹栈回溯
  | "dfs-free"        // 真实关卡自主实操：玩家自由推箱，栈与网状图实时跟随
  | "bfs-enqueue"     // BFS: 等待玩家把当前队首节点的所有未访问合法邻居加入队尾
  | "bfs-dequeue"     // BFS: 等待玩家按「先进先出」点击队列最上方的队首节点
  | "won"             // 通关
  | "unsolvable";     // 穷尽无解

export interface TutorialFeedback {
  tone: "neutral" | "success" | "hint" | "warning";
  text: string;
}

export type TileMarkStatus = "current" | "in-stack" | "popped" | "queued" | "visited" | "solved";

export interface TutorialTileMark {
  cell: number;
  nodeId: number;
  depth: number;
  status: TileMarkStatus;
  label: string;
  sublabel: string;
  clickableDequeue: boolean;
  isExpectedFront: boolean;
}

export interface TutorialSnapshot {
  algorithm: Algorithm;
  isGuidedMap: boolean;
  phase: TutorialPhase;
  stepCount: number;
  guidedProgress: number;
  guidedTarget: number;
  canTakeOver: boolean;
  boxMovedNotice: boolean;
  state: State;
  activeNodeId: number;
  depth: number;
  expectedDirection: Direction | null;
  expectedDequeueId: number | null;
  pendingBfsDirections: Direction[];
  clickableCells: { cell: number; direction: Direction; pushed: boolean; state: "open" | "checked" | "visited" | "done" }[];
  tileMarks: TutorialTileMark[];
  checks: DirectionCheck[];
  frontierSize: number;
  visitedCount: number;
  frontierPreview: FrontierItem[];
  frontierTruncated: boolean;
  graph: GraphSnapshot;
  pseudoLines: number[];
  lessonBadge: string;
  taskTitle: string;
  taskPrompt: string;
  conceptTip: string;
  feedback: TutorialFeedback;
}

const DIR_NAME: Record<Direction, string> = { up: "向上", down: "向下", left: "向左", right: "向右" };
const DIR_SHORT: Record<Direction, string> = { up: "上", down: "下", left: "左", right: "右" };

function adjacentCell(board: Board, position: number, direction: Direction): number {
  const x = position % board.width;
  switch (direction) {
    case "up": return position >= board.width ? position - board.width : -1;
    case "down": return position + board.width < board.width * board.height ? position + board.width : -1;
    case "left": return x > 0 ? position - 1 : -1;
    case "right": return x < board.width - 1 ? position + 1 : -1;
  }
}

interface LiveNode {
  id: number;
  state: State;
  parentId: number | null;
  direction: Direction | null;
  depth: number;
  children: number[];
}

class LiveGraph {
  readonly nodes: LiveNode[] = [];
  readonly keyToId = new Map<string, number>();

  constructor(start: State) {
    this.nodes.push({ id: 0, state: start, parentId: null, direction: null, depth: 0, children: [] });
    this.keyToId.set(stateKey(start), 0);
  }

  getId(state: State): number | null {
    return this.keyToId.get(stateKey(state)) ?? null;
  }

  add(state: State, parentId: number, direction: Direction, depth: number): LiveNode {
    const id = this.nodes.length;
    const node: LiveNode = { id, state, parentId, direction, depth, children: [] };
    this.nodes.push(node);
    this.nodes[parentId].children.push(id);
    this.keyToId.set(stateKey(state), id);
    return node;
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
      addAncestors(options.focusId, 5);
      addAncestors(options.currentId, 5);
      for (const id of options.newIds) addAncestors(id, 3);
      if (options.poppedId !== undefined && options.poppedId !== null) addAncestors(options.poppedId, 3);
      if (options.solvedId !== undefined && options.solvedId !== null) addAncestors(options.solvedId, 6);

      const expand = (id: number) => {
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
      expand(options.currentId);
      if (options.focusId !== options.currentId) expand(options.focusId);

      for (const id of [...selected]) {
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

interface DfsStackFrame {
  node: LiveNode;
  triedDirs: Set<Direction>;
}

/**
 * 零基础手把手互动教学会话：
 * 不预求解、不剧透答案，由玩家的每一次选方向、弹栈回溯、入队与出队实时驱动状态机。
 */
export class TutorialSession {
  readonly board: Board;
  readonly algorithm: Algorithm;
  readonly isGuidedMap: boolean;
  readonly guidedTarget: number;

  private readonly graph: LiveGraph;
  private stepCount = 0;
  private guidedProgress = 0;
  private phase: TutorialPhase;
  private feedback: TutorialFeedback;

  // DFS state
  private dfsStack: DfsStackFrame[] = [];
  private lastDfsNewId: number | null = null;
  private lastDfsPopped: LiveNode | null = null;
  private dfsRevealedErrors = new Set<Direction>();

  // BFS state
  private bfsQueue: LiveNode[] = [];
  private bfsActive: LiveNode;
  private bfsCheckedDirs = new Set<Direction>();
  private bfsEnqueuedThisTurn: number[] = [];
  private bfsVisitedLinks: { from: number; to: number; direction: Direction }[] = [];

  // Shared visited links for visual feedback on current node
  private dfsVisitedLinks: { from: number; to: number; direction: Direction }[] = [];
  private boxMovedNotice = false;

  constructor(board: Board, start: State, algorithm: Algorithm, isGuidedMap: boolean) {
    this.board = board;
    this.algorithm = algorithm;
    this.isGuidedMap = isGuidedMap;
    this.guidedTarget = isGuidedMap ? 0 : 4;
    this.graph = new LiveGraph(start);
    const root = this.graph.nodes[0];
    this.bfsActive = root;

    if (isWon(board, start)) {
      this.phase = "won";
      this.feedback = { tone: "success", text: "起始局面所有箱子已经就位，无需继续搜索！" };
      return;
    }

    if (algorithm === "dfs") {
      this.dfsStack = [{ node: root, triedDirs: new Set() }];
      this.phase = this.nextExpectedDfsDirection() ? "dfs-pick" : "dfs-backtrack";
      this.feedback = {
        tone: "neutral",
        text: isGuidedMap
          ? "欢迎来到 DFS 引导微关！按「上 → 下 → 左 → 右」顺序，用方向键或直接点击棋盘相邻格，选出第一个能走的新方向。"
          : "进入真实关卡 DFS 练习：先跟着完成前 4 步核心操作（按顺序深入、去重、回溯），之后即可自由接管推箱！",
      };
    } else {
      this.bfsActive = root;
      this.bfsQueue = [];
      this.phase = this.pendingBfsDirs().length > 0 ? "bfs-enqueue" : "unsolvable";
      this.feedback = {
        tone: "neutral",
        text: isGuidedMap
          ? "欢迎来到 BFS 引导微关！你现在是「队列管理员」：先点击棋盘上（或按方向键）把 #0 周围所有能走的新方向排进队列尾部！"
          : "进入真实关卡 BFS 练习：先亲手完成几轮「扫邻居入队 → 取队首出队」，体会逐层扩散，之后可按层推进或自由实战！",
      };
    }
  }

  private dfsTop(): DfsStackFrame {
    return this.dfsStack[this.dfsStack.length - 1];
  }

  private nextExpectedDfsDirection(): Direction | null {
    if (!this.dfsStack.length) return null;
    const top = this.dfsTop();
    for (const dir of DIRECTIONS) {
      if (top.triedDirs.has(dir)) continue;
      const step = move(this.board, top.node.state, dir);
      if (!step) continue;
      if (this.graph.getId(step.state) !== null) continue;
      return dir;
    }
    return null;
  }

  private pendingBfsDirs(): Direction[] {
    const pending: Direction[] = [];
    for (const dir of DIRECTIONS) {
      if (this.bfsCheckedDirs.has(dir)) continue;
      const step = move(this.board, this.bfsActive.state, dir);
      if (!step) continue;
      if (this.graph.getId(step.state) !== null) continue;
      pending.push(dir);
    }
    return pending;
  }

  /** 玩家在棋盘上按方向键或点击相邻格时调用 */
  handleDirection(direction: Direction): TutorialSnapshot {
    if (this.phase === "won" || this.phase === "unsolvable") return this.snapshot();

    if (this.algorithm === "dfs") {
      return this.handleDfsDirection(direction);
    }
    return this.handleBfsDirection(direction);
  }

  private handleDfsDirection(direction: Direction): TutorialSnapshot {
    if (this.phase === "dfs-backtrack") {
      this.feedback = {
        tone: "warning",
        text: "这里已经进入死胡同（四个方向均撞墙或已来过），不能再往前走了！请点击「弹出栈顶回溯」或按 Z 退回父节点。",
      };
      return this.snapshot();
    }

    const top = this.dfsTop();
    const curState = top.node.state;
    const next = move(this.board, curState, direction);

    if (!next) {
      this.dfsRevealedErrors.add(direction);
      const target = adjacentCell(this.board, curState.player, direction);
      const isBox = target >= 0 && curState.boxes.includes(target);
      this.feedback = {
        tone: "warning",
        text: isBox
          ? `「${DIR_NAME[direction]}」箱子前方被挡住推不动！DFS 会跳过非法动作，换个方向再试试。`
          : `「${DIR_NAME[direction]}」是墙壁走不通！DFS 会跳过非法动作，换个方向再试试。`,
      };
      return this.snapshot();
    }

    const existingId = this.graph.getId(next.state);

    if (this.phase === "dfs-free") {
      // 自主实操模式：允许自由移动，但若走到已访问局面，温柔提示并仍让玩家自主决策（或跳到对应记录）
      if (existingId !== null) {
        this.dfsVisitedLinks.push({ from: top.node.id, to: existingId, direction });
        this.feedback = {
          tone: "hint",
          text: `提示：「${DIR_NAME[direction]}」会绕回你之前来过的 #${existingId}（看网状图虚线回边）。算法搜索中会跳过已访问局面防止兜圈，建议换个新方向或按 Z 回溯！`,
        };
        return this.snapshot();
      }
      return this.commitDfsMove(top, direction, next.state, next.pushed);
    }

    // 严格手把手引导模式（dfs-pick）
    if (existingId !== null) {
      this.dfsRevealedErrors.add(direction);
      this.dfsVisitedLinks.push({ from: top.node.id, to: existingId, direction });
      this.feedback = {
        tone: "hint",
        text: `停一下！「${DIR_NAME[direction]}」会回到之前已经来过的 #${existingId}（网状图已画出虚线回边）。为了防止原地兜圈子，DFS 用「已访问去重表」直接跳过它！请试试其他未访问的方向。`,
      };
      return this.snapshot();
    }

    const expected = this.nextExpectedDfsDirection();
    if (expected && direction !== expected) {
      this.feedback = {
        tone: "hint",
        text: `「${DIR_NAME[direction]}」虽然能走，但为了系统搜索不漏掉任何岔路，DFS 约定按「上 → 下 → 左 → 右」顺序优先试前面的方向。再看看「${DIR_NAME[expected]}」是不是第一个还没来过的新方向？`,
      };
      return this.snapshot();
    }

    return this.commitDfsMove(top, direction, next.state, next.pushed);
  }

  private commitDfsMove(top: DfsStackFrame, direction: Direction, nextState: State, pushed: boolean): TutorialSnapshot {
    // 标记排在前面已跳过的方向及当前选中方向
    for (const d of DIRECTIONS) {
      top.triedDirs.add(d);
      if (d === direction) break;
    }

    const child = this.graph.add(nextState, top.node.id, direction, top.node.depth + 1);
    this.dfsStack.push({ node: child, triedDirs: new Set() });
    this.lastDfsNewId = child.id;
    this.lastDfsPopped = null;
    this.dfsRevealedErrors.clear();
    this.dfsVisitedLinks = [];
    this.boxMovedNotice = pushed;
    this.stepCount += 1;
    if (this.phase === "dfs-pick") this.guidedProgress += 1;

    if (isWon(this.board, child.state)) {
      this.phase = "won";
      this.feedback = {
        tone: "success",
        text: this.isGuidedMap
          ? `🎉 恭喜通关！你亲手扮演 DFS 走完了全部流程：按顺序压栈深入 → 识别已访问去重 → 死胡同弹栈回溯 → 换分支推箱抵达目标 #${child.id}（共 ${child.depth} 步）！`
          : `🎉 恭喜用 DFS 思路亲手通关！当前栈中路径共 ${child.depth} 步，累计探索了 ${this.graph.nodes.length} 个不重复局面。`,
      };
      return this.snapshot();
    }

    // 检查新到达的节点是否有合法未访问后继
    const nextExpected = this.nextExpectedDfsDirection();
    if (!nextExpected && this.phase === "dfs-pick") {
      // 自动把指向已访问节点的回边收集出来，方便小白直观看到为什么是死胡同
      this.collectDfsVisitedLinks(child);
      this.phase = "dfs-backtrack";
      this.feedback = {
        tone: "warning",
        text: `你刚刚把 #${child.id} 压入栈顶，但看看它周围四个方向：要么撞墙，要么会回到已经来过的老局面（死胡同）！请亲手点击「弹出栈顶回溯」（或按 Z）退回父节点 #${top.node.id}。`,
      };
      return this.snapshot();
    }

    const actionWord = pushed ? `${DIR_NAME[direction]}（推箱）` : DIR_NAME[direction];
    this.feedback = {
      tone: "success",
      text: `✅ 选对了！「${actionWord}」到达新节点 #${child.id}，已压入左侧栈顶，网状图向下长出新连线。继续按规则探索下一步吧！`,
    };
    return this.snapshot();
  }

  private collectDfsVisitedLinks(node: LiveNode): void {
    this.dfsVisitedLinks = [];
    for (const dir of DIRECTIONS) {
      const step = move(this.board, node.state, dir);
      if (!step) continue;
      const existing = this.graph.getId(step.state);
      if (existing !== null) this.dfsVisitedLinks.push({ from: node.id, to: existing, direction: dir });
    }
  }

  /** DFS 玩家亲手点击「弹出栈顶回溯」或按 Z */
  handleBacktrack(): TutorialSnapshot {
    if (this.algorithm !== "dfs") return this.snapshot();
    if (this.phase === "won" || this.phase === "unsolvable") return this.snapshot();

    if (this.phase === "dfs-pick") {
      this.feedback = {
        tone: "hint",
        text: "当前节点还有没走过的新方向，按 DFS 规则应该先继续深入，等走到死胡同再弹栈回溯哦！",
      };
      return this.snapshot();
    }

    if (this.dfsStack.length <= 1) {
      this.lastDfsPopped = this.dfsStack.pop()?.node ?? null;
      this.phase = "unsolvable";
      this.feedback = {
        tone: "warning",
        text: "栈已完全清空，所有可达局面全部穷尽仍未通关，因此可以证明当前局面无解。",
      };
      return this.snapshot();
    }

    const popped = this.dfsStack.pop()!;
    this.lastDfsPopped = popped.node;
    this.lastDfsNewId = null;
    this.dfsRevealedErrors.clear();
    this.dfsVisitedLinks = [];
    this.boxMovedNotice = false;
    this.stepCount += 1;
    if (this.phase === "dfs-backtrack") this.guidedProgress += 1;

    const parent = this.dfsTop();
    if (this.phase === "dfs-free") {
      this.feedback = {
        tone: "success",
        text: `↩ 已弹出 #${popped.node.id}，回溯到父节点 #${parent.node.id}。`,
      };
      return this.snapshot();
    }

    const more = this.nextExpectedDfsDirection();
    if (!more) {
      this.collectDfsVisitedLinks(parent.node);
      this.phase = "dfs-backtrack";
      this.feedback = {
        tone: "warning",
        text: `已弹出 #${popped.node.id} 退回 #${parent.node.id}，但 #${parent.node.id} 剩下的方向也都试完或已来过，请继续按 Z 弹出栈顶回溯！`,
      };
    } else {
      this.phase = "dfs-pick";
      this.feedback = {
        tone: "success",
        text: `✅ 回溯成功！死胡同 #${popped.node.id} 已从栈顶弹出，回到路口 #${parent.node.id}。之前试过的方向不再重走，请按顺序选下一个新方向！`,
      };
    }
    return this.snapshot();
  }

  private handleBfsDirection(direction: Direction): TutorialSnapshot {
    if (this.phase === "bfs-dequeue") {
      const front = this.bfsQueue[0];
      this.feedback = {
        tone: "hint",
        text: front
          ? `#${this.bfsActive.id} 的所有邻居已经全部入队！现在请点击左侧队列最上面的队首节点 #${front.id}（或按空格键）把它取出来检查。`
          : "当前节点已扫描完毕。",
      };
      return this.snapshot();
    }

    if (this.bfsCheckedDirs.has(direction)) {
      this.feedback = {
        tone: "hint",
        text: `「${DIR_NAME[direction]}」刚才已经检查过了，再看看其他还没点过的方向！`,
      };
      return this.snapshot();
    }

    const step = move(this.board, this.bfsActive.state, direction);
    this.bfsCheckedDirs.add(direction);

    if (!step) {
      const target = adjacentCell(this.board, this.bfsActive.state.player, direction);
      const isBox = target >= 0 && this.bfsActive.state.boxes.includes(target);
      this.feedback = {
        tone: "warning",
        text: isBox
          ? `「${DIR_NAME[direction]}」箱子推不动，跳过不入队。继续找其他合法的新方向！`
          : `「${DIR_NAME[direction]}」是墙走不通，跳过不入队。继续找其他合法的新方向！`,
      };
      return this.snapshot();
    }

    const existingId = this.graph.getId(step.state);
    if (existingId !== null) {
      this.bfsVisitedLinks.push({ from: this.bfsActive.id, to: existingId, direction });
      this.feedback = {
        tone: "hint",
        text: `「${DIR_NAME[direction]}」会回到之前已经见过的 #${existingId}（网状图已画出虚线回边），BFS 去重跳过不重复入队！`,
      };
      return this.snapshot();
    }

    const child = this.graph.add(step.state, this.bfsActive.id, direction, this.bfsActive.depth + 1);
    this.bfsQueue.push(child);
    this.bfsEnqueuedThisTurn.push(child.id);
    this.stepCount += 1;

    const remaining = this.pendingBfsDirs();
    const actionWord = step.pushed ? `${DIR_NAME[direction]}（推箱）` : DIR_NAME[direction];
    if (remaining.length > 0) {
      this.feedback = {
        tone: "success",
        text: `✅ 发现新节点 #${child.id}（${actionWord}），已排入队列尾部（第 ${child.depth} 层）！#${this.bfsActive.id} 周围还有 ${remaining.length} 个新方向待加入队列，继续点选！`,
      };
    } else {
      this.guidedProgress += 1;
      if (this.bfsQueue.length === 0) {
        this.phase = "unsolvable";
        this.feedback = { tone: "warning", text: "队列为空，确认无解。" };
      } else {
        const front = this.bfsQueue[0];
        this.phase = "bfs-dequeue";
        this.feedback = {
          tone: "success",
          text: `✅ #${child.id} 已入队，#${this.bfsActive.id} 的所有新邻居全部找齐！现在按 BFS「先进先出」规则，请点击左侧队列最上面的队首节点 #${front.id}（第 ${front.depth} 层）继续检查！`,
        };
      }
    }
    return this.snapshot();
  }

  /** BFS 玩家在队列里点击某个节点出队（传 undefined 表示通过快捷键取队首） */
  handleDequeue(clickedId?: number): TutorialSnapshot {
    if (this.algorithm !== "bfs") return this.snapshot();
    if (this.phase === "won" || this.phase === "unsolvable") return this.snapshot();

    if (this.phase === "bfs-enqueue") {
      this.feedback = {
        tone: "hint",
        text: `先把当前节点 #${this.bfsActive.id} 周围还没发现的新方向全部排进队尾，再去队列最上面取下一个节点哦！`,
      };
      return this.snapshot();
    }

    if (this.bfsQueue.length === 0) {
      this.phase = "unsolvable";
      this.feedback = { tone: "warning", text: "队列已经清空，所有可达局面都检查完毕且未通关，证明无解。" };
      return this.snapshot();
    }

    const front = this.bfsQueue[0];
    if (clickedId !== undefined && clickedId !== front.id) {
      this.feedback = {
        tone: "warning",
        text: `等一下！#${clickedId} 排在后面，不能插队。BFS 严格遵循「先进先出」：必须先点击排在最上面的队首 #${front.id}（第 ${front.depth} 层），这样才能保证最先找到的解一定是最短的！`,
      };
      return this.snapshot();
    }

    this.bfsQueue.shift();
    const boxesChanged = front.state.boxes.join(",") !== this.bfsActive.state.boxes.join(",");
    this.bfsActive = front;
    this.bfsCheckedDirs.clear();
    this.bfsEnqueuedThisTurn = [];
    this.bfsVisitedLinks = [];
    this.boxMovedNotice = boxesChanged;
    this.stepCount += 1;

    if (isWon(this.board, front.state)) {
      this.phase = "won";
      this.feedback = {
        tone: "success",
        text: `🎉 通关！你在第 ${front.depth} 层亲手取出了通关节点 #${front.id}！所有步数小于 ${front.depth} 步的局面刚才都已被你逐层查完且未通关，因此这 ${front.depth} 步在数学上必然是最短解！`,
      };
      return this.snapshot();
    }

    // 预先记录指向已访问节点的回边，让小白看清跳过哪些方向
    for (const dir of DIRECTIONS) {
      const step = move(this.board, front.state, dir);
      if (!step) continue;
      const existing = this.graph.getId(step.state);
      if (existing !== null) this.bfsVisitedLinks.push({ from: front.id, to: existing, direction: dir });
    }

    const pending = this.pendingBfsDirs();
    if (pending.length === 0) {
      if (this.bfsQueue.length === 0) {
        this.phase = "unsolvable";
        this.feedback = { tone: "warning", text: "队列已清空仍未通关，当前局面无解。" };
      } else {
        const nextFront = this.bfsQueue[0];
        this.phase = "bfs-dequeue";
        this.feedback = {
          tone: "hint",
          text: `已取出队首 #${front.id}（第 ${front.depth} 层），但它的四个方向全是墙或已访问过（无新节点入队）。请直接继续点击队列最上面的下一个队首 #${nextFront.id}！`,
        };
      }
    } else {
      this.phase = "bfs-enqueue";
      this.feedback = {
        tone: "success",
        text: `✅ 已按「先进先出」取出队首 #${front.id}（第 ${front.depth} 层）！它周围还有 ${pending.length} 个未访问的新方向，请在棋盘上把它们依次加入队尾！`,
      };
    }
    return this.snapshot();
  }

  /** 正式关卡（方案 A）：玩家学会核心规则后，可主动切换自由实操（DFS）或按层推进（BFS） */
  enableFreePractice(): TutorialSnapshot {
    if (this.algorithm === "dfs" && (this.phase === "dfs-pick" || this.phase === "dfs-backtrack")) {
      this.phase = "dfs-free";
      this.feedback = {
        tone: "success",
        text: "已切换为「自由实操」：现在你可以按自己的思路自由移动或按 Z 回溯，右侧的栈和网状图会实时跟着你的每一步生长！",
      };
    }
    return this.snapshot();
  }

  /** 正式关卡 BFS（方案 A）：帮玩家按 BFS 规则推进 1 个队首节点（不直接求完整关，仅推进 1 步避免大地图手点太累） */
  advanceOneBfsNode(): TutorialSnapshot {
    if (this.algorithm !== "bfs" || this.isGuidedMap) return this.snapshot();
    if (this.phase === "won" || this.phase === "unsolvable") return this.snapshot();

    if (this.phase === "bfs-enqueue") {
      for (const dir of [...this.pendingBfsDirs()]) {
        this.handleBfsDirection(dir);
      }
      return this.snapshot();
    }
    return this.handleDequeue();
  }

  private buildChecks(currentState: State): DirectionCheck[] {
    const checks: DirectionCheck[] = [];
    if (this.algorithm === "dfs") {
      const top = this.dfsStack.length > 0 ? this.dfsTop() : null;
      for (const dir of DIRECTIONS) {
        const targetCell = adjacentCell(this.board, currentState.player, dir);
        const step = move(this.board, currentState, dir);
        if (!step) {
          const isBox = targetCell >= 0 && currentState.boxes.includes(targetCell);
          const boxDest = isBox ? adjacentCell(this.board, targetCell, dir) : null;
          // 仅展示已知的撞墙或死胡同，未尝试且在引导模式下保持待试，避免直接剧透答案
          const showInvalid = this.phase === "dfs-backtrack" || this.dfsRevealedErrors.has(dir) || top?.triedDirs.has(dir);
          checks.push({
            direction: dir,
            outcome: showInvalid ? (isBox ? "blocked" : "wall") : "pending",
            targetCell,
            pushed: isBox,
            boxDestCell: boxDest !== null && boxDest >= 0 ? boxDest : null,
            nextState: null,
            targetNodeId: null,
          });
          continue;
        }
        const boxDest = step.pushed ? adjacentCell(this.board, step.state.player, dir) : null;
        const existingId = this.graph.getId(step.state);
        let outcome: DirectionOutcome = "pending";
        if (top?.triedDirs.has(dir)) outcome = "tried";
        else if (existingId !== null && (this.phase === "dfs-backtrack" || this.dfsRevealedErrors.has(dir))) outcome = "visited";
        checks.push({
          direction: dir,
          outcome,
          targetCell: step.state.player,
          pushed: step.pushed,
          boxDestCell: boxDest !== null && boxDest >= 0 ? boxDest : null,
          nextState: step.state,
          targetNodeId: existingId,
        });
      }
      return checks;
    }

    // BFS checks for activeNode
    for (const dir of DIRECTIONS) {
      const targetCell = adjacentCell(this.board, currentState.player, dir);
      const step = move(this.board, currentState, dir);
      const checked = this.bfsCheckedDirs.has(dir) || this.phase === "bfs-dequeue";
      if (!step) {
        const isBox = targetCell >= 0 && currentState.boxes.includes(targetCell);
        const boxDest = isBox ? adjacentCell(this.board, targetCell, dir) : null;
        checks.push({
          direction: dir,
          outcome: checked ? (isBox ? "blocked" : "wall") : "pending",
          targetCell,
          pushed: isBox,
          boxDestCell: boxDest !== null && boxDest >= 0 ? boxDest : null,
          nextState: null,
          targetNodeId: null,
        });
        continue;
      }
      const boxDest = step.pushed ? adjacentCell(this.board, step.state.player, dir) : null;
      const existingId = this.graph.getId(step.state);
      let outcome: DirectionOutcome = "pending";
      if (existingId !== null && this.bfsEnqueuedThisTurn.includes(existingId)) outcome = "enqueued";
      else if (existingId !== null && (checked || this.bfsVisitedLinks.some((l) => l.direction === dir))) outcome = "visited";
      checks.push({
        direction: dir,
        outcome,
        targetCell: step.state.player,
        pushed: step.pushed,
        boxDestCell: boxDest !== null && boxDest >= 0 ? boxDest : null,
        nextState: step.state,
        targetNodeId: existingId,
      });
    }
    return checks;
  }

  private buildClickableCells(currentState: State): TutorialSnapshot["clickableCells"] {
    if (this.phase === "won" || this.phase === "unsolvable" || this.phase === "dfs-backtrack" || this.phase === "bfs-dequeue") {
      return [];
    }
    const items: TutorialSnapshot["clickableCells"] = [];
    for (const dir of DIRECTIONS) {
      const cell = adjacentCell(this.board, currentState.player, dir);
      if (cell < 0) continue;
      const tile = this.board.terrain[cell];
      if (tile !== "floor" && tile !== "goal") continue;
      const step = move(this.board, currentState, dir);
      if (!step) continue;

      if (this.algorithm === "dfs") {
        const top = this.dfsTop();
        const existingId = this.graph.getId(step.state);
        let state: "open" | "checked" | "visited" | "done" = "open";
        if (top.triedDirs.has(dir)) state = "done";
        else if (existingId !== null && this.dfsRevealedErrors.has(dir)) state = "visited";
        items.push({ cell, direction: dir, pushed: step.pushed, state });
      } else {
        const existingId = this.graph.getId(step.state);
        let state: "open" | "checked" | "visited" | "done" = "open";
        if (existingId !== null && this.bfsEnqueuedThisTurn.includes(existingId)) state = "done";
        else if (existingId !== null && (this.bfsCheckedDirs.has(dir) || this.bfsVisitedLinks.some((l) => l.direction === dir))) state = "visited";
        items.push({ cell, direction: dir, pushed: step.pushed, state });
      }
    }
    return items;
  }

  private buildTileMarks(
    activeNode: LiveNode,
    activeIds: ReadonlySet<number>,
    waitingIds?: ReadonlySet<number>,
    expectedDequeueId?: number | null,
  ): TutorialTileMark[] {
    const boxesKey = activeNode.state.boxes.join(",");
    const marks: TutorialTileMark[] = [];

    for (const node of this.graph.nodes) {
      if (node.state.boxes.join(",") !== boxesKey) continue;
      const cell = node.state.player;
      if (this.algorithm === "dfs") {
        let status: TileMarkStatus = "visited";
        let label = "已回溯";
        if (node.id === activeNode.id && this.phase === "won") {
          status = "solved";
          label = "★ 通关";
        } else if (node.id === activeNode.id) {
          status = "current";
          label = "当前栈顶";
        } else if (activeIds.has(node.id)) {
          status = "in-stack";
          label = node.id === 0 ? "栈底·起点" : "已入栈";
        } else if (this.lastDfsPopped?.id === node.id) {
          status = "popped";
          label = "刚回溯";
        }
        marks.push({
          cell,
          nodeId: node.id,
          depth: node.depth,
          status,
          label,
          sublabel: `#${node.id} · 深${node.depth}`,
          clickableDequeue: false,
          isExpectedFront: false,
        });
      } else {
        let status: TileMarkStatus = "visited";
        let label = "已访问";
        const inQueue = waitingIds?.has(node.id) ?? false;
        if (node.id === activeNode.id && this.phase === "won") {
          status = "solved";
          label = "★ 最短解";
        } else if (node.id === activeNode.id) {
          status = "current";
          label = "正在展开";
        } else if (inQueue) {
          status = "queued";
          label = this.phase === "bfs-dequeue" && node.id === expectedDequeueId ? "点我出队" : "已入队";
        }
        marks.push({
          cell,
          nodeId: node.id,
          depth: node.depth,
          status,
          label,
          sublabel: `#${node.id} · 层${node.depth}`,
          clickableDequeue: this.phase === "bfs-dequeue" && inQueue,
          isExpectedFront: this.phase === "bfs-dequeue" && node.id === expectedDequeueId,
        });
      }
    }

    return marks;
  }

  snapshot(): TutorialSnapshot {
    if (this.algorithm === "dfs") {
      const top = this.dfsStack.length > 0 ? this.dfsTop() : null;
      const activeNode = top ? top.node : this.graph.nodes[0];
      const activeIds = new Set(this.dfsStack.map((f) => f.node.id));
      const maxItems = 8;
      const startIdx = Math.max(0, this.dfsStack.length - (this.lastDfsPopped ? maxItems - 1 : maxItems));
      const frontierPreview: FrontierItem[] = [];
      for (let i = startIdx; i < this.dfsStack.length; i++) {
        const f = this.dfsStack[i];
        let role: FrontierItem["role"] = "path";
        if (i === this.dfsStack.length - 1) {
          role = this.lastDfsNewId === f.node.id ? "new" : "current";
        }
        frontierPreview.push({
          id: f.node.id,
          state: f.node.state,
          depth: f.node.depth,
          direction: f.node.direction,
          role,
        });
      }
      if (this.lastDfsPopped) {
        frontierPreview.push({
          id: this.lastDfsPopped.id,
          state: this.lastDfsPopped.state,
          depth: this.lastDfsPopped.depth,
          direction: this.lastDfsPopped.direction,
          role: "popped",
        });
      }

      const graphSnap = this.graph.snapshot({
        focusId: activeNode.id,
        currentId: activeNode.id,
        newIds: this.lastDfsNewId !== null ? [this.lastDfsNewId] : [],
        activeIds,
        poppedId: this.lastDfsPopped?.id ?? null,
        backtrackToId: this.lastDfsPopped ? activeNode.id : null,
        solvedId: this.phase === "won" ? activeNode.id : null,
        visitedLinks: this.dfsVisitedLinks,
      });

      const expected = this.phase === "dfs-pick" ? this.nextExpectedDfsDirection() : null;
      let pseudoLines = [3, 6];
      let lessonBadge = "手把手学 DFS";
      let taskTitle = "选出下一个深入方向";
      let taskPrompt = `当前位于栈顶 #${activeNode.id}。请按「上 → 下 → 左 → 右」顺序，在棋盘上点击（或按方向键）选出第一个能走且未访问的新方向。`;
      let conceptTip = "DFS 用「栈（后进先出）」记录路线：只要有新路就一路往下压栈，走不通才弹出栈顶退回。";

      if (this.phase === "dfs-backtrack") {
        pseudoLines = [9, 10];
        lessonBadge = "关键动作 · 回溯";
        taskTitle = `死胡同！弹出栈顶 #${activeNode.id}`;
        taskPrompt = `#${activeNode.id} 的四个方向全走不通或已来过。请点击下方「弹出栈顶回溯」（或按 Z 键）退回父节点。`;
        conceptTip = "回溯不是重来，而是把栈顶死胡同弹掉，回到最近一个还有分支的路口接着试！";
      } else if (this.phase === "dfs-free") {
        pseudoLines = this.lastDfsPopped ? [9, 10] : [7, 8];
        lessonBadge = "自主实操 · DFS";
        taskTitle = "自由应用 DFS 思路通关";
        taskPrompt = "你已掌握 DFS 核心动作！现在可以自由移动或按 Z 弹栈回溯，观察栈与网状图如何跟随你的每一步生长。";
        conceptTip = "小提醒：尽量别把箱子推进没有目标的死角；绕回老节点时网状图会画出虚线提醒去重。";
      } else if (this.phase === "won") {
        pseudoLines = [4, 5];
        lessonBadge = "学习通关";
        taskTitle = `亲手用 DFS 走通本关（${activeNode.depth} 步）`;
        taskPrompt = this.isGuidedMap
          ? "你已经亲手体验了 DFS 完整工作流程！接下来可以切换上方「BFS」体验广度优先，或切到真实关卡实战。"
          : "恭喜亲手通关！你也可以切换到「BFS」对比两种搜索策略的差异。";
        conceptTip = "DFS 找到第一条可行路径就会停止，不一定是最短步数，但栈空间占用通常较小。";
      } else if (this.phase === "unsolvable") {
        pseudoLines = [2, 10];
        lessonBadge = "无解判定";
        taskTitle = "栈已清空 · 证明无解";
        taskPrompt = "所有可达局面都已探索完毕仍未通关，可以点击重置重新开始。";
        conceptTip = "当整棵搜索树的所有分支都回溯完毕、栈彻底变空时，算法就能 100% 确认无解。";
      } else if (this.lastDfsNewId !== null) {
        pseudoLines = [7, 8];
      }

      return {
        algorithm: "dfs",
        isGuidedMap: this.isGuidedMap,
        phase: this.phase,
        stepCount: this.stepCount,
        guidedProgress: this.guidedProgress,
        guidedTarget: this.guidedTarget,
        canTakeOver: !this.isGuidedMap && (this.phase === "dfs-pick" || this.phase === "dfs-backtrack"),
        boxMovedNotice: this.boxMovedNotice,
        state: activeNode.state,
        activeNodeId: activeNode.id,
        depth: activeNode.depth,
        expectedDirection: expected,
        expectedDequeueId: null,
        pendingBfsDirections: [],
        clickableCells: this.buildClickableCells(activeNode.state),
        tileMarks: this.buildTileMarks(activeNode, activeIds),
        checks: this.phase === "won" ? [] : this.buildChecks(activeNode.state),
        frontierSize: this.dfsStack.length,
        visitedCount: this.graph.nodes.length,
        frontierPreview,
        frontierTruncated: startIdx > 0,
        graph: graphSnap,
        pseudoLines,
        lessonBadge,
        taskTitle,
        taskPrompt,
        conceptTip,
        feedback: this.feedback,
      };
    }

    // BFS snapshot
    const activeNode = this.bfsActive;
    const ancestorIds = new Set<number>();
    for (let cur: LiveNode | null = activeNode; cur; cur = cur.parentId !== null ? this.graph.nodes[cur.parentId] : null) {
      ancestorIds.add(cur.id);
    }
    const waitingIds = new Set(this.bfsQueue.map((n) => n.id));
    const frontierPreview: FrontierItem[] = [
      {
        id: activeNode.id,
        state: activeNode.state,
        depth: activeNode.depth,
        direction: activeNode.direction,
        role: "current",
      },
    ];
    const maxQueued = 7;
    const truncated = this.bfsQueue.length > maxQueued;
    const visibleQueue = truncated
      ? [...this.bfsQueue.slice(0, 4), ...this.bfsQueue.slice(-3)]
      : this.bfsQueue;
    for (const node of visibleQueue) {
      frontierPreview.push({
        id: node.id,
        state: node.state,
        depth: node.depth,
        direction: node.direction,
        role: this.bfsEnqueuedThisTurn.includes(node.id) ? "new" : "waiting",
      });
    }

    const graphSnap = this.graph.snapshot({
      focusId: activeNode.id,
      currentId: activeNode.id,
      newIds: this.bfsEnqueuedThisTurn,
      activeIds: ancestorIds,
      waitingIds,
      solvedId: this.phase === "won" ? activeNode.id : null,
      visitedLinks: this.bfsVisitedLinks,
    });

    const pendingDirs = this.phase === "bfs-enqueue" ? this.pendingBfsDirs() : [];
    const frontNode = this.bfsQueue[0] ?? null;
    let pseudoLines = [6, 7, 8];
    let lessonBadge = "手把手学 BFS";
    let taskTitle = `把 #${activeNode.id} 的新邻居排入队尾`;
    let taskPrompt = `当前正在检查队首 #${activeNode.id}（第 ${activeNode.depth} 层），还有 ${pendingDirs.length} 个未访问的新方向。请点击棋盘相邻格（或按方向键）将它们逐个加入队尾！`;
    let conceptTip = "BFS 用「队列（先进先出）」：先把当前这一层的所有邻居全部排到队尾，再按顺序检查更近的层。";

    if (this.phase === "bfs-dequeue" && frontNode) {
      pseudoLines = [3];
      lessonBadge = "关键动作 · 出队";
      taskTitle = `按「先进先出」取出队首 #${frontNode.id}`;
      taskPrompt = `#${activeNode.id} 的邻居已全部扫描完毕！请在中间的「队列」里点击最上面的队首节点 #${frontNode.id}（第 ${frontNode.depth} 层），或按空格键继续检查它。`;
      conceptTip = "不能插队！每次只取队列最前面最早入队的节点，才能保证第 1 次遇到通关时步数最少。";
    } else if (this.phase === "won") {
      pseudoLines = [4, 5];
      lessonBadge = "学习通关 · 最短解";
      taskTitle = `第 ${activeNode.depth} 层亲手找到最短解！`;
      taskPrompt = this.isGuidedMap
        ? `你亲手逐层扩展了第 0 ~ ${activeNode.depth} 层并找到了 ${activeNode.depth} 步最短解！现在可以切到真实关卡实战，或切回 DFS 对比差异。`
        : `恭喜在第 ${activeNode.depth} 层亲手找到最短解！`;
      conceptTip = `所有少于 ${activeNode.depth} 步的局面刚才都已被逐层排查过且未通关，所以这 ${activeNode.depth} 步必然是最短解！`;
    } else if (this.phase === "unsolvable") {
      pseudoLines = [2, 9];
      lessonBadge = "无解判定";
      taskTitle = "队列已空 · 证明无解";
      taskPrompt = "所有可达状态已全部出队检查完毕，确认无解。";
      conceptTip = "BFS 队列彻底变空意味着起点能到达的所有状态都看完了。";
    }

    return {
      algorithm: "bfs",
      isGuidedMap: this.isGuidedMap,
      phase: this.phase,
      stepCount: this.stepCount,
      guidedProgress: this.guidedProgress,
      guidedTarget: this.guidedTarget,
      canTakeOver: !this.isGuidedMap && (this.phase === "bfs-enqueue" || this.phase === "bfs-dequeue"),
      boxMovedNotice: this.boxMovedNotice,
      state: activeNode.state,
      activeNodeId: activeNode.id,
      depth: activeNode.depth,
      expectedDirection: null,
      expectedDequeueId: this.phase === "bfs-dequeue" ? (frontNode?.id ?? null) : null,
      pendingBfsDirections: pendingDirs,
      clickableCells: this.buildClickableCells(activeNode.state),
      tileMarks: this.buildTileMarks(activeNode, ancestorIds, waitingIds, frontNode?.id ?? null),
      checks: this.phase === "won" ? [] : this.buildChecks(activeNode.state),
      frontierSize: this.bfsQueue.length,
      visitedCount: this.graph.nodes.length,
      frontierPreview,
      frontierTruncated: truncated,
      graph: graphSnap,
      pseudoLines,
      lessonBadge,
      taskTitle,
      taskPrompt,
      conceptTip,
      feedback: this.feedback,
    };
  }
}
