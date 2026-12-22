import type { Board, State } from "../core/model.ts";
import { h } from "../quest/ui/dom.ts";
import { miniMap } from "../quest/ui/minimap.ts";

export type FlyTone = "bfs-in" | "bfs-out" | "dfs-in" | "dfs-out";

export interface FlyCardOptions {
  board: Board;
  state: State;
  fromRect: DOMRect;
  toRect: DOMRect;
  badge: string;
  tone: FlyTone;
  dead?: boolean;
  delayMs?: number;
  durationMs?: number;
  onLand?: () => void;
}

const activeFlyers = new Set<HTMLElement>();

/** 清理全部仍在飞行中的局面卡片（切课或重置时调用）。 */
export function clearAllFlyCards(): void {
  for (const el of activeFlyers) el.remove();
  activeFlyers.clear();
}

/**
 * 局面卡片抛物线飞行动画：
 * - 入队 / 压栈（*-in）：从搜索树新节点的大尺寸平滑缩小，弧线飞入右侧队列/栈中的对应位置；
 * - 出队 / 弹栈（*-out）：从右侧队首/栈顶的小尺寸飞出并逐渐放大，落位到搜索树上的对应棋盘位置。
 */
export function flyStateCard(opts: FlyCardOptions): void {
  const { board, state, fromRect, toRect, badge, tone, dead } = opts;
  if (!fromRect || !toRect || fromRect.width <= 0 || toRect.width <= 0) return;

  const isIn = tone.endsWith("-in");
  const maxDim = Math.max(board.width, board.height);
  const cell = Math.max(10, Math.min(18, Math.floor(110 / maxDim)));
  const mini = miniMap(board, state, { cell, dead });

  const flyer = h("div", {
    class: `ls-fly-card ls-fly--${tone}${dead ? " is-dead" : ""}`,
    "aria-hidden": "true",
  },
    h("span", { class: "ls-fly-badge" }, badge),
    mini);

  document.body.append(flyer);
  activeFlyers.add(flyer);

  const fBox = flyer.getBoundingClientRect();
  const baseW = Math.max(48, fBox.width);
  const baseH = Math.max(48, fBox.height);

  const startCx = fromRect.left + fromRect.width / 2;
  const startCy = fromRect.top + fromRect.height / 2;
  const endCx = toRect.left + toRect.width / 2;
  const endCy = toRect.top + toRect.height / 2;

  // 入队/压栈：大→小；出队/弹栈：小→大
  const startScale = isIn
    ? Math.max(0.85, Math.min(1.55, fromRect.width / baseW))
    : Math.max(0.42, Math.min(0.82, (fromRect.width * 0.95) / baseW));
  const endScale = isIn
    ? Math.max(0.38, Math.min(0.74, (toRect.width * 0.92) / baseW))
    : Math.max(0.9, Math.min(1.5, toRect.width / baseW));
  const midScale = (startScale + endScale) / 2;

  const midCx = (startCx + endCx) / 2;
  const arcLift = Math.min(68, Math.max(26, Math.abs(endCx - startCx) * 0.14));
  const midCy = Math.min(startCy, endCy) - arcLift;

  const dx0 = startCx - baseW / 2;
  const dy0 = startCy - baseH / 2;
  const dx1 = midCx - baseW / 2;
  const dy1 = midCy - baseH / 2;
  const dx2 = endCx - baseW / 2;
  const dy2 = endCy - baseH / 2;

  flyer.style.left = "0px";
  flyer.style.top = "0px";
  flyer.style.transform = `translate3d(${dx0}px, ${dy0}px, 0) scale(${startScale})`;

  const duration = opts.durationMs ?? 580;
  const delay = opts.delayMs ?? 0;

  if (typeof flyer.animate !== "function") {
    flyer.remove();
    activeFlyers.delete(flyer);
    opts.onLand?.();
    return;
  }

  const anim = flyer.animate(
    [
      {
        transform: `translate3d(${dx0}px, ${dy0}px, 0) scale(${startScale})`,
        opacity: 0.98,
        offset: 0,
      },
      {
        transform: `translate3d(${dx1}px, ${dy1}px, 0) scale(${midScale})`,
        opacity: 1,
        offset: 0.45,
      },
      {
        transform: `translate3d(${dx2}px, ${dy2}px, 0) scale(${endScale})`,
        opacity: 0.92,
        offset: 0.92,
      },
      {
        transform: `translate3d(${dx2}px, ${dy2}px, 0) scale(${endScale * 0.92})`,
        opacity: 0,
        offset: 1,
      },
    ],
    {
      duration,
      delay,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      fill: "both",
    },
  );

  const finish = () => {
    flyer.remove();
    activeFlyers.delete(flyer);
    opts.onLand?.();
  };
  anim.onfinish = finish;
  anim.oncancel = () => {
    flyer.remove();
    activeFlyers.delete(flyer);
  };
}
