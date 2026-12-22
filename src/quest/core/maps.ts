import { parseBoard, type Board, type Direction, type State } from "../../core/model.ts";

/** 探险模式统一的方向顺序：上 → 下 → 左 → 右（与原游戏的求解器保持一致）。 */
export const ORDER: readonly Direction[] = ["up", "down", "left", "right"];
export const ARROW: Record<Direction, string> = { up: "↑", down: "↓", left: "←", right: "→" };
export const DIR_NAME: Record<Direction, string> = { up: "上", down: "下", left: "左", right: "右" };
export const OPPOSITE: Record<Direction, Direction> = { up: "down", down: "up", left: "right", right: "left" };

export interface QuestMap {
  readonly rows: readonly string[];
  readonly board: Board;
  /** 迷宫关卡里“能量核心”所在格；推箱关卡为 null（以箱子全部就位为目标）。 */
  readonly target: number | null;
  /** 需要收集的能量碎片（迷宫用）。 */
  readonly shards: readonly number[];
}

/**
 * 解析探险地图。在原地图字符基础上额外支持：
 * `E` 能量核心（迷宫的目标格）、`k` 能量碎片（需全部收集）。
 * 迷宫本质上就是“没有箱子的推箱子”，因此可以直接复用原游戏的移动规则。
 */
export function parseQuestMap(rows: readonly string[]): QuestMap {
  const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
  let target: number | null = null;
  const shards: number[] = [];
  const clean = rows.map((row, y) => {
    let out = "";
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === "E") { target = y * width + x; out += " "; }
      else if (ch === "k") { shards.push(y * width + x); out += " "; }
      else out += ch;
    }
    return out;
  });
  return { rows, board: parseBoard(clean), target, shards };
}

export function stepCell(board: Board, cell: number, dir: Direction): number {
  const x = cell % board.width;
  switch (dir) {
    case "up": return cell >= board.width ? cell - board.width : -1;
    case "down": return cell + board.width < board.width * board.height ? cell + board.width : -1;
    case "left": return x > 0 ? cell - 1 : -1;
    case "right": return x < board.width - 1 ? cell + 1 : -1;
  }
}

export function isOpen(board: Board, cell: number): boolean {
  if (cell < 0) return false;
  const t = board.terrain[cell];
  return t === "floor" || t === "goal";
}

export function cellNeighbors(board: Board, cell: number): { dir: Direction; cell: number }[] {
  const out: { dir: Direction; cell: number }[] = [];
  for (const dir of ORDER) {
    const next = stepCell(board, cell, dir);
    if (isOpen(board, next)) out.push({ dir, cell: next });
  }
  return out;
}

export function dirBetween(board: Board, from: number, to: number): Direction | null {
  for (const dir of ORDER) if (stepCell(board, from, dir) === to) return dir;
  return null;
}

export function openCells(board: Board): number[] {
  const out: number[] = [];
  for (let i = 0; i < board.terrain.length; i++) if (isOpen(board, i)) out.push(i);
  return out;
}

/** 无箱迷宫中，从起点出发到每一格的最少步数（标准 BFS，仅用于校验玩家结果，绝不直接展示路线）。 */
export function cellDistances(board: Board, start: number): Map<number, number> {
  const dist = new Map<number, number>([[start, 0]]);
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    for (const { cell } of cellNeighbors(board, cur)) {
      if (dist.has(cell)) continue;
      dist.set(cell, dist.get(cur)! + 1);
      queue.push(cell);
    }
  }
  return dist;
}

/**
 * 预先计算“死格”：箱子一旦被推到这些格子上，就再也推不到任何目标格。
 * 做法：从每个目标格出发做“反向拉箱”搜索，能被拉到的格子都不是死格。
 * 对单箱关卡这是精确判断；多箱时是“必死”的充分条件（不会误判活局面为死局）。
 */
export function deadSquares(board: Board): Set<number> {
  const alive = new Set<number>();
  const queue: number[] = [];
  for (const g of board.goals) { alive.add(g); queue.push(g); }
  for (let head = 0; head < queue.length; head++) {
    const box = queue[head];
    for (const dir of ORDER) {
      // 箱子从 prev 被推到 box：需要 prev 可站箱子、prev 再往后一格可站人。
      const back = OPPOSITE[dir];
      const prev = stepCell(board, box, back);
      const pusher = prev >= 0 ? stepCell(board, prev, back) : -1;
      if (!isOpen(board, prev) || !isOpen(board, pusher) || alive.has(prev)) continue;
      alive.add(prev);
      queue.push(prev);
    }
  }
  const dead = new Set<number>();
  for (const c of openCells(board)) if (!alive.has(c)) dead.add(c);
  return dead;
}

export function isDeadlocked(dead: Set<number>, state: State): boolean {
  return state.boxes.some((b) => dead.has(b));
}

export interface DeadlockReason {
  box: number;
  title: string;
  detail: string;
}

/**
 * 为每一个卡死的局面生成具体、易懂的几何原因（墙角死锁 / 贴墙死边 / 不可达死格）。
 */
export function explainDeadlock(board: Board, state: State, dead: Set<number>): DeadlockReason | null {
  const stuckBox = state.boxes.find((b) => dead.has(b));
  if (stuckBox === undefined) return null;

  const isWall = (dir: Direction) => {
    const nxt = stepCell(board, stuckBox, dir);
    return nxt < 0 || board.terrain[nxt] === "wall";
  };

  const wUp = isWall("up");
  const wDown = isWall("down");
  const wLeft = isWall("left");
  const wRight = isWall("right");

  // 1. 墙角死锁（相邻两面是墙且非目标格）
  if ((wUp || wDown) && (wLeft || wRight)) {
    const vName = wUp ? "上方" : "下方";
    const hName = wLeft ? "左侧" : "右侧";
    return {
      box: stuckBox,
      title: `墙角死锁（${stuckBox} 号格）`,
      detail: `箱子被推进了${vName}墙与${hName}墙夹成的死角，人物再也无法绕到背面把它推出来，且这里不是目标点，必然无解。`,
    };
  }

  // 2. 贴墙死边（紧贴一面墙，且沿该墙面可滑行的方向上没有目标点）
  if (wUp || wDown || wLeft || wRight) {
    const side = wUp ? "上方" : wDown ? "下方" : wLeft ? "左侧" : "右侧";
    const slide = wUp || wDown ? "左右平行滑动、再也推不离这面墙" : "上下平行滑动、再也推不离这面墙";
    return {
      box: stuckBox,
      title: `贴墙死边（${stuckBox} 号格）`,
      detail: `箱子紧贴${side}墙壁，以后只能沿墙${slide}；而沿这面墙这一排没有任何目标格，因此再也推不到终点，必然无解。`,
    };
  }

  return {
    box: stuckBox,
    title: `不可达死格（${stuckBox} 号格）`,
    detail: `箱子落入 ${stuckBox} 号格后，从任何方向都无法再把它推向目标点，后续展开全是无效状态。`,
  };
}

export type BlockKind = "wall" | "two-boxes" | "box-wall";

export interface MoveBlockReason {
  kind: BlockKind;
  short: string;
  detail: string;
}

/**
 * 精准诊断为什么某个方向不能走：
 * 1. 碰到墙壁了；2. 一次推了两个箱子；3. 往这个方向推箱子直接撞墙了。
 */
export function diagnoseMoveBlock(board: Board, state: State, dir: Direction): MoveBlockReason | null {
  const next = stepCell(board, state.player, dir);
  if (!isOpen(board, next)) {
    return {
      kind: "wall",
      short: "撞墙",
      detail: `🧱 碰到墙壁了！向「${DIR_NAME[dir]}」是实心石墙，人物无法穿过。`,
    };
  }
  if (state.boxes.includes(next)) {
    const behind = stepCell(board, next, dir);
    if (state.boxes.includes(behind)) {
      return {
        kind: "two-boxes",
        short: "连推两箱",
        detail: `📦📦 一次推了两个箱子！向「${DIR_NAME[dir]}」推时，这个箱子后面还顶着另一个箱子，一次只能推一个。`,
      };
    }
    if (!isOpen(board, behind)) {
      return {
        kind: "box-wall",
        short: "推箱撞墙",
        detail: `🧱📦 往「${DIR_NAME[dir]}」方向推箱子直接撞墙了！箱子背后就是墙壁，推不动。`,
      };
    }
  }
  return null;
}

export function cellName(board: Board, cell: number): string {
  return `第${Math.floor(cell / board.width) + 1}行第${(cell % board.width) + 1}列`;
}
