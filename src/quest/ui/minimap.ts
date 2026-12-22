import type { Board, State } from "../../core/model.ts";

/** 把一个搜索状态画成小地图快照（状态卡片用）。 */
export interface MiniOptions {
  target?: number | null;
  shards?: readonly number[];
  highlight?: readonly number[];
  cell?: number;
  dead?: boolean;
}

const COLORS = {
  wall: "#58504b",
  floor: "#2f2c2a",
  goal: "#8ec07c",
  box: "#d79921",
  placed: "#98971a",
  player: "#ebdbb2",
  core: "#83a598",
  shard: "#d3869b",
  hl: "rgba(250,189,47,0.45)",
};

export function miniMap(board: Board, state: State, opts: MiniOptions = {}): HTMLCanvasElement {
  const size = opts.cell ?? 6;
  const canvas = document.createElement("canvas");
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = board.width * size * ratio;
  canvas.height = board.height * size * ratio;
  canvas.style.width = `${board.width * size}px`;
  canvas.style.height = `${board.height * size}px`;
  canvas.className = "q-mini";
  const g = canvas.getContext("2d");
  if (!g) return canvas;
  g.scale(ratio, ratio);
  for (let i = 0; i < board.terrain.length; i++) {
    const x = (i % board.width) * size;
    const y = Math.floor(i / board.width) * size;
    const t = board.terrain[i];
    if (t === "void") continue;
    g.fillStyle = t === "wall" ? COLORS.wall : COLORS.floor;
    g.fillRect(x, y, size, size);
    if (opts.highlight?.includes(i)) {
      g.fillStyle = COLORS.hl;
      g.fillRect(x, y, size, size);
    }
    if (t === "goal") {
      g.strokeStyle = COLORS.goal;
      g.lineWidth = Math.max(1, size / 6);
      g.beginPath();
      g.arc(x + size / 2, y + size / 2, size * 0.3, 0, Math.PI * 2);
      g.stroke();
    }
  }
  const dot = (cell: number, color: string, r: number, square = false) => {
    const x = (cell % board.width) * size + size / 2;
    const y = Math.floor(cell / board.width) * size + size / 2;
    g.fillStyle = color;
    if (square) g.fillRect(x - size * r, y - size * r, size * r * 2, size * r * 2);
    else { g.beginPath(); g.arc(x, y, size * r, 0, Math.PI * 2); g.fill(); }
  };
  if (opts.target !== null && opts.target !== undefined) dot(opts.target, COLORS.core, 0.32);
  for (const s of opts.shards ?? []) dot(s, COLORS.shard, 0.25);
  for (const b of state.boxes) dot(b, board.goals.includes(b) ? COLORS.placed : COLORS.box, 0.4, true);
  dot(state.player, COLORS.player, 0.36);
  if (opts.dead) {
    g.strokeStyle = "#fb4934";
    g.lineWidth = Math.max(1.5, size / 4);
    g.beginPath();
    g.moveTo(2, 2); g.lineTo(board.width * size - 2, board.height * size - 2);
    g.moveTo(board.width * size - 2, 2); g.lineTo(2, board.height * size - 2);
    g.stroke();
  }
  return canvas;
}

/** 手册里的轨迹图：按访问顺序上色，路线加粗。 */
export function traceMap(
  board: Board, visitOrder: readonly number[], path: readonly number[], opts: { cell?: number; layers?: Record<number, number>; target?: number | null } = {},
): HTMLCanvasElement {
  const size = opts.cell ?? 12;
  const canvas = miniMap(board, { player: board.initial.player, boxes: board.initial.boxes }, { cell: size, target: opts.target });
  const g = canvas.getContext("2d");
  if (!g) return canvas;
  const n = Math.max(1, visitOrder.length - 1);
  visitOrder.forEach((cell, i) => {
    const x = (cell % board.width) * size;
    const y = Math.floor(cell / board.width) * size;
    g.fillStyle = `rgba(250, 189, 47, ${0.12 + 0.3 * (1 - i / n)})`;
    g.fillRect(x + 1, y + 1, size - 2, size - 2);
    if (opts.layers && opts.layers[cell] !== undefined && size >= 12) {
      g.fillStyle = "#ebdbb2";
      g.font = `${Math.floor(size * 0.55)}px monospace`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(String(opts.layers[cell]), x + size / 2, y + size / 2 + 1);
    }
  });
  if (path.length > 1) {
    g.strokeStyle = "#fe8019";
    g.lineWidth = Math.max(2, size / 4);
    g.lineJoin = "round";
    g.lineCap = "round";
    g.beginPath();
    path.forEach((cell, i) => {
      const x = (cell % board.width) * size + size / 2;
      const y = Math.floor(cell / board.width) * size + size / 2;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    });
    g.stroke();
  }
  return canvas;
}
