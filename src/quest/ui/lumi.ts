import { h } from "./dom.ts";

export type Mood = "happy" | "think" | "wow" | "worry" | "cheer" | "sleep" | "focus";

/**
 * 探索助手「小灯」：一只装着灯泡的小箱子机器人。
 * 只负责提问、鼓励、解释玩家刚刚的行为；所有台词控制在两句话以内。
 */
export class Lumi {
  readonly el: HTMLElement;
  private bubble: HTMLElement;
  private text: HTMLElement;
  private extra: HTMLElement;
  private lastAt = 0;
  private lastText = "";
  /** 玩家顺利时降低“可选台词”的频率，避免打断。 */
  quietMode = false;

  constructor() {
    this.text = h("p", { class: "q-lumi-text", "aria-live": "polite" });
    this.extra = h("div", { class: "q-lumi-extra" });
    this.bubble = h("div", { class: "q-lumi-bubble" }, this.text, this.extra);
    this.el = h("div", { class: "q-lumi", "data-mood": "happy" },
      h("div", { class: "q-lumi-bot", "aria-hidden": "true" },
        h("span", { class: "q-lumi-antenna" }),
        h("span", { class: "q-lumi-head" }, h("span", { class: "q-lumi-face" }, h("i"), h("i"), h("b"))),
        h("span", { class: "q-lumi-name" }, "小灯")),
      this.bubble);
  }

  say(text: string, mood: Mood = "happy", opts: { optional?: boolean } = {}): void {
    const now = Date.now();
    if (opts.optional && (this.quietMode || now - this.lastAt < 3500)) return;
    if (text === this.lastText && now - this.lastAt < 1500) return;
    this.lastAt = now;
    this.lastText = text;
    this.el.dataset.mood = mood;
    this.text.textContent = text;
    this.extra.replaceChildren();
    this.bubble.classList.remove("is-new");
    void this.bubble.offsetWidth;
    this.bubble.classList.add("is-new");
  }

  mood(mood: Mood): void { this.el.dataset.mood = mood; }

  /** 在气泡下方挂一个交互区（问题选项等）。 */
  attach(node: Node | null): void {
    this.extra.replaceChildren();
    if (node) this.extra.append(node);
  }

  current(): string { return this.lastText; }
}
