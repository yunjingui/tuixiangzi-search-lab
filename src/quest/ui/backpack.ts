import type { Board, State } from "../../core/model.ts";
import { h } from "./dom.ts";
import { miniMap } from "./minimap.ts";

export interface CardItem {
  key: string;
  state: State;
  dead?: boolean;
  label?: string;
  reason?: string;
}

/**
 * 探索背包（栈）。栈顶显示在最上方：新卡片从上方落下，回溯时最上面的卡片飞出。
 */
export class Backpack {
  readonly el: HTMLElement;
  private list: HTMLElement;
  private countEl: HTMLElement;
  private moreEl: HTMLElement;
  private titleEl: HTMLElement;
  private cards: HTMLElement[] = [];
  private keys: string[] = [];
  private board: Board;
  private opts: { target?: number | null; shards?: readonly number[]; cell?: number };
  private predictHandler: ((index: number) => void) | null = null;
  private showAll = false;
  static readonly VISIBLE = 9;

  constructor(host: HTMLElement, board: Board, opts: { target?: number | null; shards?: readonly number[]; cell?: number; title?: string } = {}) {
    this.board = board;
    this.opts = opts;
    this.titleEl = h("span", { class: "q-pack-name" }, opts.title ?? "探索背包");
    this.countEl = h("span", { class: "q-pack-count" });
    this.list = h("ol", { class: "q-pack-list", "aria-label": "背包中的卡片，最上面是最后放进去的" });
    this.moreEl = h("p", { class: "q-pack-more" });
    this.el = h("div", { class: "q-pack" },
      h("div", { class: "q-pack-head" }, h("span", { class: "q-pack-icon", "aria-hidden": "true" }, "🎒"), this.titleEl, this.countEl),
      h("div", { class: "q-pack-mouth", "aria-hidden": "true" }, "↓ 放进 · 取出 ↑"),
      this.list, this.moreEl);
    host.append(this.el);
  }

  setTitle(text: string): void { this.titleEl.textContent = text; }

  private makeCard(item: CardItem, index: number): HTMLElement {
    const mini = miniMap(this.board, item.state, { target: this.opts.target, shards: this.opts.shards, cell: this.opts.cell ?? 5, dead: item.dead });
    const hasMeta = Boolean(item.label || item.reason);
    const card = hasMeta
      ? h("li", { class: `q-card q-card--rich${item.dead ? " is-dead" : ""}`, "data-key": item.key, title: item.reason ?? null },
          mini,
          h("div", { class: "q-card-meta" },
            h("div", { class: "q-card-toprow" },
              h("span", { class: "q-card-no" }, index === 0 ? "栈底 · 起点" : `第 ${index} 步`),
              item.label ? h("span", { class: "q-card-tag" }, item.label) : null),
            item.reason ? h("small", { class: "q-card-reason" }, item.reason) : null))
      : h("li", { class: `q-card${item.dead ? " is-dead" : ""}`, "data-key": item.key },
          mini,
          h("span", { class: "q-card-no" }, index === 0 ? "起点" : `#${index + 1}`));
    card.addEventListener("click", () => {
      if (this.predictHandler) this.predictHandler(this.cards.indexOf(card));
    });
    return card;
  }

  /** 与当前栈同步：多出的卡片做“放入”动画，少了的做“取出”动画。 */
  sync(items: CardItem[]): void {
    // 公共前缀保持 DOM 不重建，但同步更新标签与说明（如「栈顶」变化或进入回放模式）
    let common = 0;
    while (common < items.length && common < this.keys.length && items[common].key === this.keys[common]) {
      const card = this.cards[common];
      const item = items[common];
      const tagEl = card.querySelector<HTMLElement>(".q-card-tag");
      if (tagEl && item.label !== undefined) tagEl.textContent = item.label;
      const reasonEl = card.querySelector<HTMLElement>(".q-card-reason");
      if (reasonEl && item.reason !== undefined) reasonEl.textContent = item.reason;
      common++;
    }
    for (let i = this.cards.length - 1; i >= common; i--) {
      const card = this.cards[i];
      card.classList.add("is-leaving");
      card.style.pointerEvents = "none";
      window.setTimeout(() => card.remove(), 420);
    }
    this.cards.length = common;
    this.keys.length = common;
    for (let i = common; i < items.length; i++) {
      const card = this.makeCard(items[i], i);
      card.classList.add("is-entering");
      window.setTimeout(() => card.classList.remove("is-entering"), 450);
      this.list.prepend(card);
      this.cards.push(card);
      this.keys.push(items[i].key);
    }
    this.cards.forEach((c, i) => {
      c.classList.toggle("is-top", i === this.cards.length - 1);
      c.classList.toggle("is-buried", !this.showAll && this.cards.length - 1 - i >= Backpack.VISIBLE);
    });
    this.countEl.textContent = `${items.length} 张`;
    const hidden = this.showAll ? 0 : Math.max(0, items.length - Backpack.VISIBLE);
    this.moreEl.textContent = hidden ? `……下面还压着 ${hidden} 张` : "";
  }

  /** 是否完整展示栈中全部卡片（用于回看解路线的完整倒序栈）。 */
  setShowAll(on: boolean): void {
    if (this.showAll === on) return;
    this.showAll = on;
    this.cards.forEach((c, i) => {
      c.classList.toggle("is-buried", !this.showAll && this.cards.length - 1 - i >= Backpack.VISIBLE);
    });
    const hidden = this.showAll ? 0 : Math.max(0, this.cards.length - Backpack.VISIBLE);
    this.moreEl.textContent = hidden ? `……下面还压着 ${hidden} 张` : "";
  }

  /** 高亮回放中对应的某一张栈卡片（index=0 为栈底）。 */
  highlightIndex(idx: number | null): void {
    this.cards.forEach((c, i) => {
      c.classList.toggle("is-review-cur", idx !== null && i === idx);
    });
  }

  /** 预测模式：卡片可点击，回调参数是卡片在栈中的下标（0 = 栈底）。 */
  setPredict(handler: ((index: number) => void) | null): void {
    this.predictHandler = handler;
    this.el.classList.toggle("is-predict", handler !== null);
    for (const c of this.cards) {
      if (handler) { c.setAttribute("tabindex", "0"); c.setAttribute("role", "button"); }
      else { c.removeAttribute("tabindex"); c.removeAttribute("role"); }
    }
  }

  mark(index: number, cls: string): void { this.cards[index]?.classList.add(cls); }
  clearMarks(cls: string): void { for (const c of this.cards) c.classList.remove(cls); }
  glow(on: boolean): void { this.el.classList.toggle("is-glow", on); }
  size(): number { return this.cards.length; }

  /** 获取栈中指定 key 卡片小棋盘的屏幕坐标（用于压栈/弹栈飞行动画）。 */
  getCardRect(key: string): DOMRect | null {
    const idx = this.keys.lastIndexOf(key);
    const card = idx >= 0 ? this.cards[idx] : null;
    if (!card) return null;
    const mini = card.querySelector<HTMLElement>(".q-mini") ?? card;
    const r = mini.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return r;
    const lr = this.list.getBoundingClientRect();
    return lr.width > 0 ? new DOMRect(lr.left + 12, lr.top + 8, 48, 48) : null;
  }

  prepareIncoming(key: string): void {
    const idx = this.keys.lastIndexOf(key);
    if (idx >= 0) this.cards[idx]?.classList.add("is-fly-incoming");
  }

  landCard(key: string): void {
    const idx = this.keys.lastIndexOf(key);
    const card = idx >= 0 ? this.cards[idx] : null;
    if (!card) return;
    card.classList.remove("is-fly-incoming");
    card.classList.remove("is-fly-landed");
    void card.offsetWidth;
    card.classList.add("is-fly-landed");
    window.setTimeout(() => card.classList.remove("is-fly-landed"), 700);
  }
}
