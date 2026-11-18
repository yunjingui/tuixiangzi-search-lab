import type { Board, Direction, Move, State } from "./core/model.ts";

const arrows: Record<Direction, string> = { up: "↑", down: "↓", left: "←", right: "→" };

export class BoardView {
  readonly boardElement: HTMLElement;
  readonly shell: HTMLElement;
  private board: Board | null = null;
  private tiles: HTMLElement[] = [];
  private boxes: Map<number, HTMLElement> = new Map();
  private player: HTMLElement;
  private hint: HTMLElement | null = null;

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
}
