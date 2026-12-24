import type { Board, Direction, State } from "../../core/model.ts";
import { Board3D, getSavedViewMode, onViewModeChange, setSavedViewMode, type Board3DDeco, type ViewMode } from "../../board-3d.ts";
import { ARROW } from "../core/maps.ts";
import { h, replay } from "./dom.ts";

/** 每个格子上的教学装饰（足迹、编号、来源箭头等），按差异更新，避免重复播放动画。 */
export interface CellDeco {
  cls?: string;
  label?: string;
  /** 来源标记：指向“我是从哪个格子来的”。 */
  arrow?: Direction | null;
  /** 足迹朝向。 */
  dir?: Direction;
  title?: string;
}

interface OverlaySlot {
  el: HTMLElement;
  label: HTMLElement;
  arrow: HTMLElement;
  key: string;
}

export interface QuestBoardOptions {
  target?: number | null;
  shards?: readonly number[];
  tile?: string;           // CSS --tile-size
  className?: string;
  ariaLabel?: string;
  enable3D?: boolean;
  height3D?: number;
}

export class QuestBoard {
  readonly shell: HTMLElement;
  readonly el: HTMLElement;
  readonly board: Board;
  private tiles: HTMLElement[] = [];
  private slots = new Map<number, OverlaySlot>();
  private fogEls: HTMLElement[] = [];
  private fogKeys: string[] = [];
  private boxes = new Map<number, HTMLElement>();
  private player: HTMLElement;
  private core: HTMLElement | null = null;
  private shardEls = new Map<number, HTMLElement>();
  private clickHandlers: ((cell: number) => void)[] = [];
  private state: State | null = null;
  private board3d: Board3D | null = null;
  private modeBtn: HTMLButtonElement | null = null;
  private unsubMode: (() => void) | null = null;
  private use3D = false;
  private lastDeco: Map<number, CellDeco> | null = null;

  constructor(host: HTMLElement, board: Board, opts: QuestBoardOptions = {}) {
    this.board = board;
    this.shell = h("div", { class: `q-board-shell ${opts.className ?? ""}` });
    if (opts.tile) this.shell.style.setProperty("--tile-size", opts.tile);
    this.el = h("div", { class: "board q-board", role: "img", "aria-label": opts.ariaLabel ?? "探险棋盘" });
    this.el.style.setProperty("--cols", String(board.width));
    this.el.style.setProperty("--rows", String(board.height));
    this.shell.append(this.el);
    host.append(this.shell);

    if (opts.enable3D) {
      const b3d = new Board3D(this.shell, {
        height: opts.height3D ?? 380,
        onCellClick: (cell) => {
          for (const fn of this.clickHandlers) fn(cell);
        },
      });
      if (b3d.available) {
        this.board3d = b3d;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "b3d-mode-pill";
        btn.title = "切换 3D 立体 / 2D 平面视角";
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          setSavedViewMode(this.use3D ? "2d" : "3d");
        });
        this.modeBtn = btn;
        this.shell.append(btn);
        this.applyMode(getSavedViewMode());
        this.unsubMode = onViewModeChange((mode) => this.applyMode(mode));
      } else {
        b3d.dispose();
      }
    }

    this.tiles = board.terrain.map((t) => {
      const tile = h("span", { class: `tile tile--${t}`, "aria-hidden": "true" });
      this.el.append(tile);
      return tile;
    });
    if (opts.target !== null && opts.target !== undefined) {
      this.core = this.sprite("q-core", opts.target);
      this.core.append(h("i"));
    }
    for (const s of opts.shards ?? []) {
      const el = this.sprite("q-shard", s);
      el.append(h("i"));
      this.shardEls.set(s, el);
    }
    this.player = this.sprite("piece piece--player", board.initial.player);
    this.player.append(h("i"));
    for (let i = 0; i < board.terrain.length; i++) {
      const fog = h("span", { class: "q-fog is-clear", "aria-hidden": "true" });
      this.place(fog, i);
      this.el.append(fog);
      this.fogEls.push(fog);
      this.fogKeys.push("clear");
    }
    this.el.addEventListener("click", (event) => {
      const rect = this.el.getBoundingClientRect();
      const x = Math.floor(((event.clientX - rect.left) / rect.width) * board.width);
      const y = Math.floor(((event.clientY - rect.top) / rect.height) * board.height);
      if (x < 0 || y < 0 || x >= board.width || y >= board.height) return;
      const cell = y * board.width + x;
      for (const fn of this.clickHandlers) fn(cell);
    });
  }

  private applyMode(mode: ViewMode): void {
    if (!this.board3d) return;
    this.use3D = mode === "3d";
    this.el.hidden = this.use3D;
    this.board3d.el.hidden = !this.use3D;
    this.shell.classList.toggle("is-3d", this.use3D);
    if (this.modeBtn) {
      this.modeBtn.textContent = this.use3D ? "🧊 3D" : "📐 2D";
      this.modeBtn.setAttribute("aria-pressed", String(this.use3D));
    }
    if (this.use3D) {
      if (this.state) this.board3d.render(this.board, this.state, true);
      if (this.lastDeco) this.syncDeco3D(this.lastDeco);
      this.board3d.syncSize();
    }
  }

  private syncDeco3D(map: Map<number, CellDeco>): void {
    if (!this.board3d) return;
    const mapped = new Map<number, Board3DDeco>();
    for (const [cell, d] of map) {
      const arrowText = d.arrow ? ARROW[d.arrow] : "";
      const label = [d.label ?? "", arrowText].filter(Boolean).join(" ").trim();
      mapped.set(cell, { cls: d.cls, label: label || undefined });
    }
    this.board3d.decorate(mapped);
  }

  private place(el: HTMLElement, cell: number): void {
    el.style.setProperty("--x", String(cell % this.board.width));
    el.style.setProperty("--y", String(Math.floor(cell / this.board.width)));
  }

  private sprite(cls: string, cell: number): HTMLElement {
    const el = h("span", { class: cls, "aria-hidden": "true" });
    this.place(el, cell);
    this.el.append(el);
    return el;
  }

  onCellClick(fn: (cell: number) => void): void {
    this.clickHandlers.push(fn);
    this.el.classList.add("is-clickable");
  }

  /** 摆放人物与箱子。snap=true 时瞬间到位（用于读取另一个分支的局面快照）。 */
  setState(state: State, snap = false): void {
    const prev = this.state;
    this.state = state;
    const removed = [...this.boxes.keys()].filter((c) => !state.boxes.includes(c));
    const added = state.boxes.filter((c) => !this.boxes.has(c));
    if (!snap && prev && removed.length === 1 && added.length === 1) {
      const piece = this.boxes.get(removed[0])!;
      this.boxes.delete(removed[0]);
      this.boxes.set(added[0], piece);
    } else {
      for (const c of removed) { this.boxes.get(c)?.remove(); this.boxes.delete(c); }
      for (const c of added) {
        const box = this.sprite("piece piece--box", c);
        box.append(h("i"));
        this.boxes.set(c, box);
      }
    }
    this.el.classList.toggle("board--snap", snap || prev === null);
    for (const [cell, piece] of this.boxes) {
      this.place(piece, cell);
      piece.classList.toggle("piece--placed", this.board.goals.includes(cell));
    }
    this.place(this.player, state.player);
    if (this.board3d && this.use3D) {
      this.board3d.render(this.board, state, snap || prev === null);
    }
    if (snap && prev) replay(this.shell, "is-snapshot");
  }

  showPlayer(on: boolean): void { this.player.hidden = !on; }

  /** 声明式更新所有格子的装饰。未出现在 map 中的格子会被清空。 */
  decorate(map: Map<number, CellDeco>): void {
    this.lastDeco = map;
    if (this.board3d && this.use3D) this.syncDeco3D(map);
    for (const [cell, slot] of this.slots) {
      if (!map.has(cell) && slot.key !== "") this.applySlot(slot, {});
    }
    for (const [cell, deco] of map) {
      let slot = this.slots.get(cell);
      if (!slot) {
        const el = h("span", { class: "q-ov", "aria-hidden": "true" });
        const label = h("span", { class: "q-ov-label" });
        const arrow = h("span", { class: "q-ov-arrow" });
        el.append(label, arrow);
        this.place(el, cell);
        this.el.append(el);
        slot = { el, label, arrow, key: "" };
        this.slots.set(cell, slot);
      }
      this.applySlot(slot, deco);
    }
  }

  private applySlot(slot: OverlaySlot, deco: CellDeco): void {
    const key = `${deco.cls ?? ""}|${deco.label ?? ""}|${deco.arrow ?? ""}|${deco.dir ?? ""}|${deco.title ?? ""}`;
    if (key === slot.key) return;
    slot.key = key;
    slot.el.className = `q-ov ${deco.cls ?? ""}`;
    if (deco.dir) slot.el.dataset.dir = deco.dir; else delete slot.el.dataset.dir;
    slot.label.textContent = deco.label ?? "";
    slot.arrow.textContent = deco.arrow ? ARROW[deco.arrow] : "";
    slot.arrow.dataset.dir = deco.arrow ?? "";
    if (deco.title) slot.el.title = deco.title; else slot.el.removeAttribute("title");
  }

  /** 迷雾：visible 中的格子完全可见，near 中的格子半可见，其余漆黑。null 表示没有迷雾。 */
  fog(visible: ReadonlySet<number> | null, near: ReadonlySet<number> = new Set()): void {
    for (let i = 0; i < this.fogEls.length; i++) {
      const key = visible === null || visible.has(i) ? "clear" : near.has(i) ? "near" : "dark";
      if (this.fogKeys[i] === key) continue;
      this.fogKeys[i] = key;
      this.fogEls[i].className = `q-fog is-${key}`;
    }
  }

  collectShard(cell: number): void {
    const el = this.shardEls.get(cell);
    if (!el) return;
    el.classList.add("is-collected");
    this.shardEls.delete(cell);
    window.setTimeout(() => el.remove(), 700);
  }

  resetShards(cells: readonly number[]): void {
    for (const el of this.shardEls.values()) el.remove();
    this.shardEls.clear();
    for (const s of cells) {
      const el = this.sprite("q-shard", s);
      el.append(h("i"));
      this.shardEls.set(s, el);
    }
  }

  setCoreLit(on: boolean): void { this.core?.classList.toggle("is-lit", on); }

  ripple(cell: number, tone = "blue"): void {
    if (this.board3d && this.use3D) {
      const t = tone === "gold" || tone === "green" || tone === "red" ? tone : "blue";
      this.board3d.ripple(cell, t);
    }
    const el = this.sprite(`q-ripple q-ripple--${tone}`, cell);
    el.addEventListener("animationend", () => el.remove(), { once: true });
    window.setTimeout(() => el.remove(), 1500);
  }

  /** 小探测机器人从 from 走到 to（纯表现）。 */
  sendBot(from: number, to: number, tone = "blue"): void {
    const bot = this.sprite(`q-bot q-bot--${tone}`, from);
    bot.append(h("i"));
    requestAnimationFrame(() => requestAnimationFrame(() => this.place(bot, to)));
    window.setTimeout(() => bot.classList.add("is-arrived"), 380);
    window.setTimeout(() => bot.remove(), 900);
  }

  float(cell: number, text: string, tone = "yellow"): void {
    const el = this.sprite(`q-float q-float--${tone}`, cell);
    el.textContent = text;
    window.setTimeout(() => el.remove(), 1300);
  }

  bump(dir: Direction): void {
    if (this.board3d && this.use3D) this.board3d.bump(dir);
    this.player.dataset.bump = dir;
    replay(this.player, "is-bump");
  }

  flash(cls: string, ms = 700): void {
    this.shell.classList.add(cls);
    window.setTimeout(() => this.shell.classList.remove(cls), ms);
  }

  setMood(cls: string, on: boolean): void { this.shell.classList.toggle(cls, on); }

  tile(cell: number): HTMLElement { return this.tiles[cell]; }

  destroy(): void {
    this.unsubMode?.();
    this.unsubMode = null;
    this.board3d?.dispose();
    this.board3d = null;
    this.shell.remove();
  }
}
