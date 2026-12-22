import { h, button } from "./dom.ts";
import { sfx } from "./sound.ts";

let toastHost: HTMLElement | null = null;

export function toast(text: string, tone: "good" | "info" | "warn" | "gold" = "info", icon = ""): void {
  if (!toastHost) {
    toastHost = h("div", { class: "q-toasts", "aria-live": "polite" });
    document.body.append(toastHost);
  }
  const el = h("div", { class: `q-toast q-toast--${tone}` }, icon ? h("span", { class: "q-toast-icon" }, icon) : null, h("span", null, text));
  toastHost.append(el);
  window.setTimeout(() => el.classList.add("is-out"), 2600);
  window.setTimeout(() => el.remove(), 3100);
}

export interface ModalOptions {
  title?: string;
  className?: string;
  dismissible?: boolean;
  onClose?: () => void;
}

export interface ModalHandle {
  el: HTMLElement;
  body: HTMLElement;
  foot: HTMLElement;
  close(): void;
}

export function modal(content: Node | Node[], opts: ModalOptions = {}): ModalHandle {
  const body = h("div", { class: "q-modal-body" });
  body.append(...(Array.isArray(content) ? content : [content]));
  const foot = h("div", { class: "q-modal-foot" });
  const card = h("div", { class: `q-modal ${opts.className ?? ""}`, role: "dialog", "aria-modal": "true" },
    opts.title ? h("h2", { class: "q-modal-title" }, opts.title) : null, body, foot);
  const backdrop = h("div", { class: "q-backdrop" }, card);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.classList.add("is-out");
    window.removeEventListener("keydown", onKey, true);
    window.setTimeout(() => backdrop.remove(), 220);
    opts.onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && opts.dismissible !== false) { e.stopPropagation(); close(); }
  };
  if (opts.dismissible !== false) {
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
    card.prepend(button("×", close, "q-modal-x", { "aria-label": "关闭" }));
  }
  window.addEventListener("keydown", onKey, true);
  document.body.append(backdrop);
  window.setTimeout(() => (card.querySelector("button:not(.q-modal-x)") as HTMLElement | null)?.focus(), 50);
  return { el: card, body, foot, close };
}

export interface Choice {
  id: string;
  label: string;
  /** 选中后给出的温和反馈（无论对错都不扣分）。 */
  reply?: string;
  correct?: boolean;
}

/**
 * 内联小问题：显示一组选项按钮。答错时给出启发式反馈并允许再选，答对后 resolve。
 * 若所有选项都没有 correct 标记，则任意选择都会 resolve（用于竞猜/偏好类问题）。
 */
export function choiceGroup(
  choices: Choice[],
  onReply: (text: string, correct: boolean) => void,
): { el: HTMLElement; done: Promise<string> } {
  const hasAnswer = choices.some((c) => c.correct);
  let resolve!: (id: string) => void;
  const done = new Promise<string>((r) => { resolve = r; });
  const el = h("div", { class: "q-choices", role: "group" });
  let finished = false;
  for (const c of choices) {
    const b = button(c.label, () => {
      if (finished) return;
      const ok = !hasAnswer || Boolean(c.correct);
      b.classList.add(ok ? "is-right" : "is-wrong");
      if (ok) {
        finished = true;
        sfx(hasAnswer ? "good" : "click");
        for (const other of el.querySelectorAll("button")) (other as HTMLButtonElement).disabled = other !== b;
        onReply(c.reply ?? "", true);
        resolve(c.id);
      } else {
        sfx("soft");
        b.disabled = true;
        onReply(c.reply ?? "再想想看？", false);
      }
    }, "q-choice");
    el.append(b);
  }
  return { el, done };
}

export function confetti(host: HTMLElement = document.body, count = 36): void {
  const layer = h("div", { class: "q-confetti", "aria-hidden": "true" });
  const colors = ["#fabd2f", "#8ec07c", "#83a598", "#fe8019", "#d3869b", "#b8bb26"];
  for (let i = 0; i < count; i++) {
    const p = h("i");
    p.style.setProperty("--x", `${Math.random() * 100}%`);
    p.style.setProperty("--d", `${0.9 + Math.random() * 1.2}s`);
    p.style.setProperty("--r", `${Math.random() * 720 - 360}deg`);
    p.style.setProperty("--c", colors[i % colors.length]);
    p.style.animationDelay = `${Math.random() * 0.25}s`;
    if (i % 3 === 0) p.classList.add("is-round");
    layer.append(p);
  }
  host.append(layer);
  window.setTimeout(() => layer.remove(), 2800);
}
