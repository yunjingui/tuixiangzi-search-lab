import { move, type Board, type Direction, type Move, type State } from "./core/model.ts";
import type { DirectionOutcome, TraceEvent } from "./core/search.ts";
import type { TutorialSnapshot } from "./core/tutorial.ts";

const arrows: Record<Direction, string> = { up: "↑", down: "↓", left: "←", right: "→" };

const outcomeSymbol: Record<DirectionOutcome, string> = {
  chosen: "✓",
  enqueued: "+",
  visited: "↺",
  wall: "×",
  blocked: "×",
  tried: "·",
  pending: "?",
};

const outcomeTitle: Record<DirectionOutcome, string> = {
  chosen: "DFS 选中，立刻压栈深入",
  enqueued: "BFS 合法新局面，加入队尾",
  visited: "以前访问过，去重跳过",
  wall: "撞墙，不可通行",
  blocked: "箱子前方被挡住，推不动",
  tried: "此前已试过该分支",
  pending: "排在后面，暂缓试探",
};

export class BoardView {
  readonly boardElement: HTMLElement;
  readonly shell: HTMLElement;
  private board: Board | null = null;
  private tiles: HTMLElement[] = [];
  private boxes: Map<number, HTMLElement> = new Map();
  private player: HTMLElement;
  private hint: HTMLElement | null = null;
  private teachMarkers: HTMLElement[] = [];
  private assistMarkers: HTMLElement[] = [];

  constructor(boardElement: HTMLElement, shell: HTMLElement) {
    this.boardElement = boardElement;
    this.shell = shell;
    this.player = this.piece("player");
  }

  private piece(kind: "box" | "player"): HTMLElement {
    const piece = document.createElement("span");
    piece.className = `piece piece--${kind}`;
    piece.setAttribute("aria-hidden", "true");
    piece.append(document.createElement("i"));
    this.boardElement.append(piece);
    return piece;
  }

  private position(piece: HTMLElement, square: number, width: number): void {
    piece.style.setProperty("--x", String(square % width));
    piece.style.setProperty("--y", String(Math.floor(square / width)));
  }

  render(board: Board, state: State, from: State | null = null): void {
    if (this.board !== board) {
      this.board = board;
      this.boxes.clear();
      this.hint = null;
      this.teachMarkers = [];
      this.assistMarkers = [];
      this.boardElement.style.setProperty("--cols", String(board.width));
      this.boardElement.style.setProperty("--rows", String(board.height));
      this.shell.style.setProperty("--aspect", String(board.width / board.height));
      this.boardElement.replaceChildren();
      this.tiles = board.terrain.map((terrain) => {
        const tile = document.createElement("span");
        tile.className = `tile tile--${terrain}`;
        tile.setAttribute("aria-hidden", "true");
        this.boardElement.append(tile);
        return tile;
      });
      this.player = this.piece("player");
    }
    const removed = [...this.boxes.keys()].filter((square) => !state.boxes.includes(square));
    const added = state.boxes.filter((square) => !this.boxes.has(square));
    if (from && removed.length === 1 && added.length === 1) {
      const piece = this.boxes.get(removed[0])!;
      this.boxes.delete(removed[0]);
      this.boxes.set(added[0], piece);
    } else {
      for (const square of removed) {
        this.boxes.get(square)?.remove();
        this.boxes.delete(square);
      }
      for (const square of added) this.boxes.set(square, this.piece("box"));
    }
    this.boardElement.classList.toggle("board--snap", from === null);
    for (const [square, piece] of this.boxes) {
      this.position(piece, square, board.width);
      piece.classList.toggle("piece--placed", board.goals.includes(square));
    }
    this.position(this.player, state.player, board.width);
    this.shell.classList.toggle("is-won", board.goals.every((square) => state.boxes.includes(square)));
    const position = (cell: number) =>
      `第 ${Math.floor(cell / board.width) + 1} 行第 ${cell % board.width + 1} 列`;
    this.boardElement.setAttribute(
      "aria-label",
      `玩家在${position(state.player)}。箱子在${state.boxes.map(position).join("、")}。`,
    );
  }

  showHint(direction?: Direction, next?: Move | null): void {
    if (this.hint) {
      this.hint.textContent = "";
      this.hint.classList.remove("tile--hint");
      this.hint = null;
    }
    if (direction && next) {
      this.hint = this.tiles[next.state.player];
      this.hint.classList.add("tile--hint");
      this.hint.textContent = arrows[direction];
    }
  }

  showTeaching(board: Board, event: TraceEvent | null): void {
    for (const node of this.teachMarkers) node.remove();
    this.teachMarkers = [];
    this.shell.classList.toggle("is-teaching", event !== null);
    if (!event) return;

    for (const check of event.checks) {
      if (check.targetCell < 0) continue;
      const marker = document.createElement("span");
      marker.className = `teach-marker teach-marker--${check.outcome}`;
      marker.setAttribute("aria-hidden", "true");
      marker.title = outcomeTitle[check.outcome];
      this.position(marker, check.targetCell, board.width);

      const arrow = document.createElement("span");
      arrow.className = "teach-marker-arrow";
      arrow.textContent = arrows[check.direction];
      const badge = document.createElement("span");
      badge.className = "teach-marker-badge";
      badge.textContent = outcomeSymbol[check.outcome];
      marker.append(arrow, badge);
      this.boardElement.append(marker);
      this.teachMarkers.push(marker);

      if (check.pushed && check.boxDestCell !== null && (check.outcome === "chosen" || check.outcome === "enqueued")) {
        const dest = document.createElement("span");
        dest.className = `teach-push-dest teach-push-dest--${check.outcome}`;
        dest.setAttribute("aria-hidden", "true");
        dest.title = "推箱目标格";
        this.position(dest, check.boxDestCell, board.width);
        const tag = document.createElement("span");
        tag.textContent = "推";
        dest.append(tag);
        this.boardElement.append(dest);
        this.teachMarkers.push(dest);
      }
    }
  }

  showTutorial(
    board: Board,
    snap: TutorialSnapshot | null,
    onPickDirection?: (dir: Direction) => void,
    onDequeueNode?: (nodeId: number) => void,
  ): void {
    for (const node of this.teachMarkers) node.remove();
    this.teachMarkers = [];
    this.shell.classList.toggle("is-teaching", snap !== null);
    this.shell.classList.toggle("is-teach-deadend", snap?.phase === "dfs-backtrack");
    if (!snap) return;

    // 1. Floor-tile status stamps ("已入栈", "当前栈顶", "已回溯", "已入队", "已访问")
    const clickableCellSet = new Set(snap.clickableCells.map((c) => c.cell));
    for (const mark of snap.tileMarks) {
      const clickable = mark.clickableDequeue && onDequeueNode !== undefined;
      const stamp = document.createElement(clickable ? "button" : "span");
      if (stamp instanceof HTMLButtonElement) {
        stamp.type = "button";
        stamp.addEventListener("click", () => onDequeueNode?.(mark.nodeId));
      } else {
        stamp.setAttribute("aria-hidden", "true");
      }
      stamp.className = `floor-stamp floor-stamp--${mark.status}${clickable ? " floor-stamp--clickable" : ""}${mark.isExpectedFront ? " floor-stamp--front" : ""}${clickableCellSet.has(mark.cell) ? " floor-stamp--under-pick" : ""}`;
      this.position(stamp, mark.cell, board.width);

      const top = document.createElement("span");
      top.className = "floor-stamp-id";
      top.textContent = mark.sublabel;

      const bottom = document.createElement("span");
      bottom.className = "floor-stamp-label";
      bottom.textContent = mark.label;

      stamp.append(top, bottom);
      this.boardElement.append(stamp);
      this.teachMarkers.push(stamp);
    }

    // 2. Clickable direction buttons around player for picking next move / enqueuing neighbor
    for (const item of snap.clickableCells) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `teach-pick-btn teach-pick-btn--${item.state}`;
      btn.setAttribute("aria-label", `选择方向：${arrows[item.direction]}`);
      this.position(btn, item.cell, board.width);

      const arrow = document.createElement("span");
      arrow.className = "teach-pick-arrow";
      arrow.textContent = arrows[item.direction];
      btn.append(arrow);

      const sub = document.createElement("span");
      sub.className = "teach-pick-sub";
      sub.textContent = item.state === "done"
        ? "已入队"
        : item.state === "visited"
          ? "↺ 已来过"
          : item.pushed
            ? "点此推箱"
            : "点此试探";
      btn.append(sub);

      if (onPickDirection) {
        btn.addEventListener("click", () => onPickDirection(item.direction));
      }
      this.boardElement.append(btn);
      this.teachMarkers.push(btn);
    }

    // 3. Wall/blocked badges when inspecting a dead end
    if (snap.phase === "dfs-backtrack") {
      for (const check of snap.checks) {
        if (check.targetCell < 0 || (check.outcome !== "wall" && check.outcome !== "blocked")) continue;
        const marker = document.createElement("span");
        marker.className = `teach-marker teach-marker--${check.outcome}`;
        marker.setAttribute("aria-hidden", "true");
        this.position(marker, check.targetCell, board.width);
        const arrow = document.createElement("span");
        arrow.className = "teach-marker-arrow";
        arrow.textContent = arrows[check.direction];
        const badge = document.createElement("span");
        badge.className = "teach-marker-badge";
        badge.textContent = check.outcome === "blocked" ? "推不动" : "撞墙";
        marker.append(arrow, badge);
        this.boardElement.append(marker);
        this.teachMarkers.push(marker);
      }
    }
  }

  showAssist(board: Board, state: State, path: readonly Direction[] | null, deadEnd = false): void {
    for (const node of this.assistMarkers) node.remove();
    this.assistMarkers = [];
    const active = path !== null || deadEnd;
    this.shell.classList.toggle("is-assisting", active);
    this.shell.classList.toggle("is-assist-deadend", deadEnd);
    if (!path || path.length === 0) return;

    const firstDir = path[0];
    const firstStep = move(board, state, firstDir);
    if (!firstStep) return;

    const marker = document.createElement("span");
    marker.className = firstStep.pushed ? "assist-marker assist-marker--push" : "assist-marker";
    marker.setAttribute("aria-hidden", "true");
    marker.title = firstStep.pushed ? "导航建议：朝此方向推箱" : "导航建议：下一步往这里走";
    this.position(marker, firstStep.state.player, board.width);

    const arrow = document.createElement("span");
    arrow.className = "assist-marker-arrow";
    arrow.textContent = arrows[firstDir];
    marker.append(arrow);

    if (firstStep.pushed) {
      const sub = document.createElement("span");
      sub.className = "assist-marker-sub";
      sub.textContent = "推";
      marker.append(sub);
    }

    this.boardElement.append(marker);
    this.assistMarkers.push(marker);

    // If pushing a box, highlight where the box will land
    if (firstStep.pushed) {
      const dx = firstStep.state.player % board.width - state.player % board.width;
      const dy = Math.floor(firstStep.state.player / board.width) - Math.floor(state.player / board.width);
      const destX = firstStep.state.player % board.width + dx;
      const destY = Math.floor(firstStep.state.player / board.width) + dy;
      if (destX >= 0 && destX < board.width && destY >= 0 && destY < board.height) {
        const destCell = destY * board.width + destX;
        const dest = document.createElement("span");
        dest.className = "assist-push-dest";
        dest.setAttribute("aria-hidden", "true");
        this.position(dest, destCell, board.width);
        this.boardElement.append(dest);
        this.assistMarkers.push(dest);
      }
    }

    // Subtle upcoming route breadcrumbs (steps 2 and 3)
    let cursor = firstStep.state;
    const occupied = new Set<number>([state.player, firstStep.state.player]);
    const previewSteps = Math.min(path.length, 4);
    for (let i = 1; i < previewSteps; i++) {
      const next = move(board, cursor, path[i]);
      if (!next) break;
      cursor = next.state;
      if (occupied.has(cursor.player)) continue;
      occupied.add(cursor.player);
      const crumb = document.createElement("span");
      crumb.className = "assist-crumb";
      crumb.setAttribute("aria-hidden", "true");
      crumb.textContent = String(i + 1);
      this.position(crumb, cursor.player, board.width);
      this.boardElement.append(crumb);
      this.assistMarkers.push(crumb);
    }
  }
}
