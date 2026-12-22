import { button, h } from "../quest/ui/dom.ts";
import { choiceGroup, modal, type Choice } from "../quest/ui/overlay.ts";
import { sfx } from "../quest/ui/sound.ts";

/**
 * 必要处才提供的小型「查看代码」按钮：默认不展示代码，点击后在弹窗中查看代码与中文对照。
 */
export function codePeekBtn(label: string, title: string, code: string, note?: string): HTMLButtonElement {
  return button([h("span", { class: "ls-code-icon", "aria-hidden": "true" }, "</>"), ` ${label}`], () => {
    sfx("click");
    const m = modal([
      note ? h("p", { class: "ls-code-note" }, note) : null,
      h("pre", { class: "ls-code-box" }, h("code", null, code)),
    ].filter(Boolean) as Node[], { title, className: "q-modal--code" });
    m.foot.append(button("收起代码", () => m.close(), "q-btn q-btn--primary"));
  }, "q-btn q-btn--ghost ls-code-peek");
}

/**
 * 轻量内联互动选择题卡片：先让玩家思考选择，答错温和启发，答对立即触发回调与动画。
 */
export function quizBox(opts: {
  eyebrow: string;
  question: string;
  choices: Choice[];
  onCorrect: (pickedId: string) => void;
}): HTMLElement {
  const reply = h("p", { class: "q-choice-reply", "aria-live": "polite" });
  const group = choiceGroup(opts.choices, (text, ok) => {
    reply.textContent = text;
    reply.dataset.tone = ok ? "good" : "hint";
  });
  void group.done.then((id) => opts.onCorrect(id));
  return h("div", { class: "ls-quiz-card" },
    h("span", { class: "ls-eyebrow" }, opts.eyebrow),
    h("p", { class: "ls-quiz-q" }, opts.question),
    group.el,
    reply);
}
