import type { Direction } from "../../core/model.ts";
import { button, h } from "./dom.ts";

export const KEY_TO_DIR: Record<string, Direction> = {
  arrowup: "up", arrowdown: "down", arrowleft: "left", arrowright: "right",
  w: "up", s: "down", a: "left", d: "right",
};

export interface MovePad {
  el: HTMLElement;
  rewindBtn: HTMLButtonElement | null;
  setRewind(enabled: boolean, highlight?: boolean): void;
  setDisabled(disabled: boolean): void;
}

/** 方向键小面板 + 可选的「时光回溯」按钮，复用原游戏的方向键习惯。 */
export function makeMovePad(
  onMove: (dir: Direction) => void,
  onRewind?: () => void,
  rewindLabel = "⏳ 时光回溯",
): MovePad {
  const dirs: [Direction, string, string][] = [
    ["up", "↑", "向上"],
    ["left", "←", "向左"],
    ["down", "↓", "向下"],
    ["right", "→", "向右"],
  ];
  const btns = dirs.map(([d, arrow, label]) =>
    button(arrow, () => onMove(d), `q-dpad-btn q-dpad--${d}`, { "aria-label": label }),
  );
  const pad = h("div", { class: "q-dpad", role: "group", "aria-label": "方向移动" }, ...btns);
  const rewindBtn = onRewind
    ? button([rewindLabel, h("kbd", null, "Z")], onRewind, "q-btn q-btn--rewind")
    : null;
  const el = h("div", { class: "q-move-controls" }, pad, rewindBtn);
  return {
    el,
    rewindBtn,
    setRewind(enabled, highlight = false) {
      if (!rewindBtn) return;
      rewindBtn.disabled = !enabled;
      rewindBtn.classList.toggle("is-pulse", highlight && enabled);
    },
    setDisabled(disabled) {
      for (const b of btns) b.disabled = disabled;
      if (rewindBtn && disabled) rewindBtn.disabled = true;
    },
  };
}
