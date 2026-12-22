import type { Level } from "./levels.ts";
import { DIRECTIONS, parseBoard, type Board, type Direction } from "./model.ts";
import { solve } from "./search.ts";

export type RandomBoxCount = 1 | 2 | 3;

const size = 7;
const maxAttempts = 24;
const innerCells = Array.from({ length: 25 }, (_, i) => (1 + Math.floor(i / 5)) * size + 1 + i % 5);
const centerCells = innerCells.filter((cell) => {
  const x = cell % size;
  const y = Math.floor(cell / size);
  return x >= 2 && x <= 4 && y >= 2 && y <= 4;
});

function randomSource(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

function pick(cells: number[], random: () => number): number {
  return cells.splice(Math.floor(random() * cells.length), 1)[0];
}

function grid(walls: Iterable<number>, player: number, box: number, goal: number): string[] {
  const symbols = Array.from({ length: size * size }, () => "#");
  for (const cell of innerCells) symbols[cell] = " ";
  for (const wall of walls) symbols[wall] = "#";
  symbols[player] = "@";
  symbols[box] = "$";
  symbols[goal] = ".";
  return Array.from({ length: size }, (_, row) => symbols.slice(row * size, row * size + size).join(""));
}

function candidate(random: () => number): Board {
  const middle = [...centerCells];
  const wallCount = 2 + Math.floor(random() * 3);
  const walls = Array.from({ length: wallCount }, () => pick(middle, random));
  const box = pick(middle, random);
  const remaining = innerCells.filter((cell) => cell !== box && !walls.includes(cell));
  const goal = pick(remaining, random);
  const player = pick(remaining, random);
  return parseBoard(grid(walls, player, box, goal));
}

function fallback(random: () => number): Board {
  const player = 31;
  const box = 24;
  const goal = 22;
  // 保留向右绕位并向左推两格的通道，其余位置和布局朝向仍可随机变化。
  const reserved = [player, box, goal, 32, 25, 23];
  const available = innerCells.filter((cell) => !reserved.includes(cell));
  const walls = Array.from({ length: 2 + Math.floor(random() * 3) }, () => pick(available, random));
  let rows = grid(walls, player, box, goal);
  if (random() < 0.5) rows.reverse();
  if (random() < 0.5) rows = rows.map((row) => [...row].reverse().join(""));
  if (random() < 0.5) rows = rows.map((_, x) => rows.map((row) => row[x]).join(""));
  return parseBoard(rows);
}

// ============================================================================
// 多箱随机关卡生成器（2 箱 / 3 箱）：反向拉箱法 + BFS 真实校验，保证 100% 可解
// ============================================================================

function stepIndex(w: number, h: number, cell: number, dir: Direction): number {
  const x = cell % w;
  const y = Math.floor(cell / w);
  if (dir === "up") return y > 0 ? cell - w : -1;
  if (dir === "down") return y + 1 < h ? cell + w : -1;
  if (dir === "left") return x > 0 ? cell - 1 : -1;
  return x + 1 < w ? cell + 1 : -1;
}

function renderMultiGrid(
  w: number, h: number, walls: Set<number>, goals: number[], boxes: number[], player: number,
): string[] {
  const out: string[] = [];
  const goalSet = new Set(goals);
  const boxSet = new Set(boxes);
  for (let y = 0; y < h; y++) {
    let row = "";
    for (let x = 0; x < w; x++) {
      const c = y * w + x;
      if (walls.has(c)) { row += "#"; continue; }
      const isG = goalSet.has(c);
      const isB = boxSet.has(c);
      const isP = c === player;
      if (isP && isG) row += "+";
      else if (isP) row += "@";
      else if (isB && isG) row += "*";
      else if (isB) row += "$";
      else if (isG) row += ".";
      else row += " ";
    }
    out.push(row);
  }
  return out;
}

function transformRows(rows: string[], random: () => number): string[] {
  let out = [...rows];
  if (random() < 0.5) out.reverse();
  if (random() < 0.5) out = out.map((r) => [...r].reverse().join(""));
  return out;
}

function canReach(w: number, h: number, walls: Set<number>, boxes: number[], from: number, to: number): boolean {
  if (from === to) return true;
  const blocked = new Set<number>(boxes);
  const seen = new Set<number>([from]);
  const q = [from];
  for (let head = 0; head < q.length; head++) {
    const cur = q[head];
    for (const dir of DIRECTIONS) {
      const next = stepIndex(w, h, cur, dir);
      if (next < 0 || walls.has(next) || blocked.has(next) || seen.has(next)) continue;
      if (next === to) return true;
      seen.add(next);
      q.push(next);
    }
  }
  return false;
}

function tryMultiCandidate(boxCount: 2 | 3, random: () => number): Board | null {
  const w = 8;
  const h = boxCount === 2 ? 7 : 8;
  const walls = new Set<number>();
  const interior: number[] = [];
  const mid: number[] = [];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = y * w + x;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) walls.add(c);
      else {
        interior.push(c);
        if (x >= 2 && x <= w - 3 && y >= 2 && y <= h - 3) mid.push(c);
      }
    }
  }

  const wallPool = [...mid];
  const innerWalls = boxCount === 2 ? 3 + Math.floor(random() * 2) : 4 + Math.floor(random() * 2);
  for (let i = 0; i < innerWalls && wallPool.length > 0; i++) walls.add(pick(wallPool, random));

  const open = interior.filter((c) => !walls.has(c));
  if (open.length < boxCount + 5) return null;
  const goals: number[] = [];
  const goalPool = [...open];
  for (let i = 0; i < boxCount; i++) goals.push(pick(goalPool, random));

  const boxes = [...goals];
  const playerPool = open.filter((c) => !boxes.includes(c));
  let player = pick(playerPool, random);

  const pullSteps = boxCount === 2 ? 10 : 14;
  let pulledCount = 0;
  for (let step = 0; step < pullSteps * 3 && pulledCount < pullSteps; step++) {
    const bIdx = Math.floor(random() * boxes.length);
    const boxCell = boxes[bIdx];
    const dirs = [...DIRECTIONS];
    while (dirs.length) {
      const dir = dirs.splice(Math.floor(random() * dirs.length), 1)[0];
      const p1 = stepIndex(w, h, boxCell, dir);
      const p2 = p1 >= 0 ? stepIndex(w, h, p1, dir) : -1;
      if (p1 < 0 || p2 < 0 || walls.has(p1) || walls.has(p2)) continue;
      if (boxes.includes(p1) || boxes.includes(p2)) continue;
      if (!canReach(w, h, walls, boxes, player, p1)) continue;
      boxes[bIdx] = p1;
      player = p2;
      pulledCount++;
      break;
    }
  }

  const allOnGoal = boxes.every((b) => goals.includes(b));
  if (allOnGoal || pulledCount < boxCount + 1) return null;

  return parseBoard(renderMultiGrid(w, h, walls, goals, boxes, player));
}

function multiFallback(boxCount: 2 | 3, random: () => number): Board {
  const templates: Record<2 | 3, string[][]> = {
    2: [
      [
        "########",
        "#      #",
        "# . #  #",
        "# $$   #",
        "#    . #",
        "#  @   #",
        "########",
      ],
      [
        "########",
        "#  .   #",
        "#  $#  #",
        "#  @ $ #",
        "#   # .#",
        "#      #",
        "########",
      ],
    ],
    3: [
      [
        "########",
        "# .  . #",
        "#  $$  #",
        "#  #@  #",
        "#  $   #",
        "#   .  #",
        "#      #",
        "########",
      ],
      [
        "########",
        "# .    #",
        "# $ # .#",
        "# @ $  #",
        "#   #$ #",
        "#   .  #",
        "#      #",
        "########",
      ],
    ],
  };
  const pool = templates[boxCount];
  const picked = pool[Math.floor(random() * pool.length)];
  return parseBoard(transformRows(picked, random));
}

export function generateRandomLevel(
  seed = Math.floor(Math.random() * 0x1_0000_0000),
  boxCount: RandomBoxCount = 1,
): Level {
  const key = seed >>> 0;
  const random = randomSource(key);
  if (boxCount === 1) {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const board = candidate(random);
      // 单箱棋盘最多 25 × 24 个状态。接受前以真实规则验证最短解与难度。
      const result = solve(board, board.initial, "bfs", { maxExpanded: 600, traceLimit: 0 });
      if (result.status === "solved" && result.path.length >= 4 && result.path.length <= 18) {
        return level(key, board, 1);
      }
    }
    return level(key, fallback(random), 1);
  }

  const budget = boxCount === 2 ? 4000 : 12000;
  const minPath = boxCount === 2 ? 6 : 8;
  const maxPath = boxCount === 2 ? 22 : 28;
  for (let attempt = 0; attempt < 28; attempt++) {
    const board = tryMultiCandidate(boxCount, random);
    if (!board) continue;
    const result = solve(board, board.initial, "bfs", { maxExpanded: budget, maxTimeMs: 400, traceLimit: 0 });
    if (result.status === "solved" && result.path.length >= minPath && result.path.length <= maxPath) {
      return level(key, board, boxCount);
    }
  }
  return level(key, multiFallback(boxCount, random), boxCount);
}

function level(key: number, board: Board, boxCount: RandomBoxCount): Level {
  return {
    id: boxCount === 1 ? `random-${key.toString(36)}` : `random-${boxCount}b-${key.toString(36)}`,
    name: "随机仓库",
    description: boxCount === 1
      ? "把唯一的箱子推到目标。可以重新生成一张可解棋盘。"
      : `把全部 ${boxCount} 个箱子推到目标格。可随时切换箱子数或换一关。`,
    difficulty: "随机",
    board,
  };
}
