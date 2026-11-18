export const DIRECTIONS = ["up", "down", "left", "right"] as const;
export type Direction = typeof DIRECTIONS[number];
export type Terrain = "wall" | "floor" | "goal" | "void";

export interface State {
  readonly player: number;
  readonly boxes: readonly number[];
}

export interface Board {
  readonly width: number;
  readonly height: number;
  readonly terrain: readonly Terrain[];
  readonly goals: readonly number[];
  readonly initial: State;
}

export interface Move {
  state: State;
  pushed: boolean;
}

export interface ReplayFrame {
  state: State;
  moves: number;
  pushes: number;
  direction: Direction | null;
}

function adjacent(
  width: number, height: number, position: number, direction: Direction,
): number {
  const x = position % width;
  switch (direction) {
    case "up": return position >= width ? position - width : -1;
    case "down": return position + width < width * height ? position + width : -1;
    case "left": return x > 0 ? position - 1 : -1;
    case "right": return x < width - 1 ? position + 1 : -1;
  }
}

export function parseBoard(rows: readonly string[]): Board {
  const height = rows.length;
  const width = rows.reduce((maximum, row) => Math.max(maximum, row.length), 0);
  if (width === 0 || height === 0) throw new Error("地图不能为空");

  const terrain: Terrain[] = [];
  const goals: number[] = [];
  const boxes: number[] = [];
  const boundary: number[] = [];
  let player = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = y * width + x;
      const character = rows[y][x] ?? " ";
      if (!" #.$@*+".includes(character)) {
        throw new Error(`地图字符无效（第 ${y + 1} 行，第 ${x + 1} 列）`);
      }
      if (character === "#") {
        terrain.push("wall");
        continue;
      }
      const goal = ".*+".includes(character);
      terrain.push(goal ? "goal" : "floor");
      if (goal) goals.push(cell);
      if ("$*".includes(character)) boxes.push(cell);
      if ("@+".includes(character)) {
        if (player !== -1) throw new Error("地图只能有一个玩家");
        player = cell;
      }
      if (character === " " && (y === 0 || x === 0 || y === height - 1 || x === width - 1)) {
        terrain[cell] = "void";
        boundary.push(cell);
      }
    }
  }
  if (player === -1) throw new Error("地图缺少玩家");
  if (goals.length !== boxes.length) throw new Error("箱子和目标数量必须相同");

  // 从边界沿空白扩张，将未封闭的外部空白与室内地板区分。
  for (let head = 0; head < boundary.length; head++) {
    for (const direction of DIRECTIONS) {
      const next = adjacent(width, height, boundary[head], direction);
      if (next < 0 || terrain[next] !== "floor") continue;
      const character = rows[Math.floor(next / width)][next % width] ?? " ";
      if (character !== " ") continue;
      terrain[next] = "void";
      boundary.push(next);
    }
  }
  return { width, height, terrain, goals, initial: { player, boxes } };
}

export function stateKey(state: State): string {
  return `${state.player}|${state.boxes.join(",")}`;
}

function passable(board: Board, position: number): boolean {
  const tile = board.terrain[position];
  return tile === "floor" || tile === "goal";
}

export function move(board: Board, state: State, direction: Direction): Move | null {
  const target = adjacent(board.width, board.height, state.player, direction);
  if (!passable(board, target)) return null;
  const box = state.boxes.indexOf(target);
  if (box < 0) {
    return { state: { player: target, boxes: state.boxes }, pushed: false };
  }
  const destination = adjacent(board.width, board.height, target, direction);
  if (!passable(board, destination) || state.boxes.includes(destination)) return null;
  const boxes = [...state.boxes];
  boxes[box] = destination;
  boxes.sort((left, right) => left - right);
  return { state: { player: target, boxes }, pushed: true };
}

export function isWon(board: Board, state: State): boolean {
  return state.boxes.length === board.goals.length
    && state.boxes.every((box, index) => box === board.goals[index]);
}

export function replay(
  board: Board, start: State, path: readonly Direction[],
): ReplayFrame[] {
  const frames: ReplayFrame[] = [{ state: start, moves: 0, pushes: 0, direction: null }];
  let state = start;
  let pushes = 0;
  for (const direction of path) {
    const next = move(board, state, direction);
    if (!next) throw new Error(`第 ${frames.length} 步无法执行`);
    state = next.state;
    if (next.pushed) pushes++;
    frames.push({ state, moves: frames.length, pushes, direction });
  }
  return frames;
}
