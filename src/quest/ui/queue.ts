import type { Board, State } from "../../core/model.ts";
import { button, h } from "./dom.ts";
import { miniMap } from "./minimap.ts";

export interface QueueCard {
  key: string;
  state: State;
  depth: number;
  label?: string;
  dead?: boolean;
  reason?: string;
}

export interface QueueDockOptions {
  target?: number | null;
  cell?: number;
  title?: string;
  /** 开启“出发台”拖拽区，支持把机器人卡片拖进去派遣。 */
  draggable?: boolean;
  /** 是否显示底部的「派遣队首出发」快捷按钮（默认显示）。 */
  showDispatchBtn?: boolean;
  onDispatch?: (key: string) => void;
  onInspect?: (item: QueueCard | null) => void;
}

/**
 * 探索候车区（队列）：新发现的状态以小机器人卡片排到队尾，优先从队首出发。
 * 支持点击卡片、点击「派队首出发」按钮、或拖拽卡片到出发台。
 */
export class QueueDock {
  readonly el: HTMLElement;
  private list: HTMLElement;
  private countEl: HTMLElement;
  private titleEl: HTMLElement;
  private pad: HTMLElement | null = null;
  private dispatchBtn: HTMLButtonElement | null = null;
  private cards = new Map<string, HTMLElement>();
  private dividers: HTMLElement[] = [];
  private order: string[] = [];
  private board: Board;
  private opts: QueueDockOptions;
  private draggingKey: string | null = null;

  constructor(host: HTMLElement, board: Board, opts: QueueDockOptions = {}) {
    this.board = board;
    this.opts = opts;
    this.titleEl = h("span", { class: "q-dock-name" }, opts.title ?? "探索候车区");
    this.countEl = h("span", { class: "q-pack-count" }, "0 队");
    this.list = h("ol", { class: "q-queue-list", "aria-label": "候车区队伍，最前面是等待最久的" });

    const head = h("div", { class: "q-pack-head" },
      h("span", { class: "q-pack-icon", "aria-hidden": "true" }, "🚏"),
      this.titleEl,
      this.countEl);

    const hintRow = h("div", { class: "q-queue-flow", "aria-hidden": "true" },
      h("span", { class: "q-flow-front" }, "← 队首出发"),
      h("span", { class: "q-flow-rear" }, "新发现排这里 ←"));

    if (opts.onDispatch && opts.showDispatchBtn !== false) {
      this.dispatchBtn = button("🚀 派遣队首出发", () => {
        if (this.order.length) this.opts.onDispatch?.(this.order[0]);
      }, "q-btn q-btn--blue q-queue-go");
    }

    if (opts.draggable && opts.onDispatch) {
      this.pad = h("div", { class: "q-launch-pad" },
        h("span", { class: "q-launch-icon", "aria-hidden": "true" }, "📡"),
        h("span", null, "拖到这里派遣，或直接点卡片"));
      this.pad.addEventListener("dragover", (e) => {
        e.preventDefault();
        this.pad?.classList.add("is-over");
      });
      this.pad.addEventListener("dragleave", () => this.pad?.classList.remove("is-over"));
      this.pad.addEventListener("drop", (e) => {
        e.preventDefault();
        this.pad?.classList.remove("is-over");
        const key = e.dataTransfer?.getData("text/plain") || this.draggingKey;
        this.draggingKey = null;
        if (key) this.opts.onDispatch?.(key);
      });
    }

    this.el = h("div", { class: "q-queue-dock" }, head, hintRow, this.pad, this.list, this.dispatchBtn);
    host.append(this.el);
  }

  setTitle(text: string): void { this.titleEl.textContent = text; }

  private makeCard(item: QueueCard): HTMLElement {
    const bot = h("span", { class: "q-qbot", "aria-hidden": "true" }, "🤖");
    const badge = h("span", { class: `q-depth-pill q-layer--${item.depth % 6}` }, `第 ${item.depth} 层`);
    const mini = miniMap(this.board, item.state, { target: this.opts.target, cell: this.opts.cell ?? 5, dead: item.dead });
    const card = h("li", {
      class: `q-qcard${item.dead ? " is-dead" : ""}`,
      "data-key": item.key,
      tabindex: this.opts.onDispatch ? "0" : null,
      role: this.opts.onDispatch ? "button" : null,
      draggable: this.opts.draggable ? "true" : null,
      title: item.reason ?? null,
    },
      h("div", { class: "q-qcard-top" }, bot, badge, item.label ? h("span", { class: "q-qcard-tag" }, item.label) : null),
      mini,
      item.reason ? h("small", { class: "q-qcard-reason" }, item.reason) : null);

    if (this.opts.onDispatch) {
      card.addEventListener("click", () => this.opts.onDispatch?.(item.key));
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.opts.onDispatch?.(item.key); }
      });
    }
    if (this.opts.draggable) {
      card.addEventListener("dragstart", (e) => {
        this.draggingKey = item.key;
        card.classList.add("is-dragging");
        e.dataTransfer?.setData("text/plain", item.key);
      });
      card.addEventListener("dragend", () => {
        card.classList.remove("is-dragging");
        this.draggingKey = null;
      });
    }
    if (this.opts.onInspect) {
      card.addEventListener("mouseenter", () => this.opts.onInspect?.(item));
      card.addEventListener("focus", () => this.opts.onInspect?.(item));
      card.addEventListener("mouseleave", () => this.opts.onInspect?.(null));
      card.addEventListener("blur", () => this.opts.onInspect?.(null));
    }
    return card;
  }

  sync(items: QueueCard[]): void {
    const nextSet = new Set(items.map((i) => i.key));
    for (const [k, el] of this.cards) {
      if (!nextSet.has(k)) {
        el.classList.add("is-leaving");
        el.style.pointerEvents = "none";
        this.cards.delete(k);
        window.setTimeout(() => el.remove(), 340);
      }
    }
    for (const item of items) {
      if (!this.cards.has(item.key)) {
        const el = this.makeCard(item);
        el.classList.add("is-entering");
        window.setTimeout(() => el.classList.remove("is-entering"), 380);
        this.list.append(el);
        this.cards.set(item.key, el);
      }
    }
    for (const d of this.dividers) d.remove();
    this.dividers = [];

    this.order = items.map((i) => i.key);
    this.order.forEach((k, i) => {
      const el = this.cards.get(k);
      if (!el) return;
      el.classList.toggle("is-front", i === 0);
      el.classList.toggle("is-rear", i === this.order.length - 1 && this.order.length > 1);
      el.dataset.pos = i === 0 ? "队首" : i === this.order.length - 1 ? "队尾" : `#${i + 1}`;
    });

    // 在不同层数之间插入清晰分割线，直观展示「队列单调性：本层清零前绝不进入下一层」
    if (items.length > 0) {
      const frontDepth = items[0].depth;
      const depthCounts = new Map<number, number>();
      for (const it of items) depthCounts.set(it.depth, (depthCounts.get(it.depth) ?? 0) + 1);
      let prevDepth = -1;
      for (const it of items) {
        if (it.depth === prevDepth) continue;
        prevDepth = it.depth;
        const firstCard = this.cards.get(it.key);
        if (!firstCard) continue;
        const cnt = depthCounts.get(it.depth) ?? 0;
        const isCurrent = it.depth === frontDepth;
        const div = h("li", {
          class: `q-queue-divider${isCurrent ? " is-current" : " is-next"}`,
          "aria-hidden": "true",
        }, isCurrent
          ? `🌊 第 ${it.depth} 层 · 正在清零（剩 ${cnt} 个）`
          : `🔒 第 ${it.depth} 层 · 等第 ${frontDepth} 层清完才轮到（${cnt} 个）`);
        firstCard.before(div);
        this.dividers.push(div);
      }
    }

    this.countEl.textContent = `${items.length} 队`;
    if (this.dispatchBtn) this.dispatchBtn.disabled = items.length === 0;
  }

  mark(key: string, cls: string): void { this.cards.get(key)?.classList.add(cls); }
  clearMarks(cls: string): void { for (const c of this.cards.values()) c.classList.remove(cls); }
  glow(on: boolean): void { this.el.classList.toggle("is-glow", on); }

  /** 获取队列中指定卡片小棋盘的屏幕坐标（滚动至可见以便精准衔接飞行动画）。 */
  getCardRect(key: string, scrollIntoView = false): DOMRect | null {
    const card = this.cards.get(key);
    if (!card) return null;
    if (scrollIntoView) card.scrollIntoView({ behavior: "auto", block: "nearest" });
    const mini = card.querySelector<HTMLElement>(".q-mini") ?? card;
    const r = mini.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return r;
    const lr = this.list.getBoundingClientRect();
    return lr.width > 0 ? new DOMRect(lr.left + 12, lr.bottom - 52, 48, 48) : null;
  }

  /** 给刚入队落位的卡片播放着陆高亮，并在飞行期间短暂半透明提示「正在飞入」。 */
  prepareIncoming(key: string): void {
    const card = this.cards.get(key);
    if (!card) return;
    card.classList.add("is-fly-incoming");
  }

  landCard(key: string): void {
    const card = this.cards.get(key);
    if (!card) return;
    card.classList.remove("is-fly-incoming");
    card.classList.remove("is-fly-landed");
    void card.offsetWidth;
    card.classList.add("is-fly-landed");
    window.setTimeout(() => card.classList.remove("is-fly-landed"), 700);
  }
}
