import type { Level } from "./levels.ts";
import { parseBoard, type Board } from "./model.ts";
import { solve } from "./search.ts";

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

export function generateRandomLevel(seed = Math.floor(Math.random() * 0x1_0000_0000)): Level {
  const key = seed >>> 0;
  const random = randomSource(key);
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const board = candidate(random);
    // 单箱棋盘最多 25 × 24 个状态。接受前以真实规则验证最短解与难度。
    const result = solve(board, board.initial, "bfs", { maxExpanded: 600, traceLimit: 0 });
    if (result.status === "solved" && result.path.length >= 4 && result.path.length <= 18) {
      return level(key, board);
    }
  }
  return level(key, fallback(random));
}

function level(key: number, board: Board): Level {
  return {
    id: `random-${key.toString(36)}`,
    name: "随机仓库",
    description: "把唯一的箱子推到目标。可以重新生成一张可解棋盘。",
    difficulty: "随机",
    board,
  };
}
