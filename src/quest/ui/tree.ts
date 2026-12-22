import type { Board, State } from "../../core/model.ts";
import { h } from "./dom.ts";
import { miniMap } from "./minimap.ts";

export interface TreeNode {
  key: string;
  parent: string | null;
  state: State;
  dead?: boolean;
  goal?: boolean;
  reason?: string;
}

const SVG = "http://www.w3.org/2000/svg";
function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

/**
 * 动态生长的探索树：每个节点是一个状态（局面），连线表示“从哪个局面走过来”。
 * 当前路线（背包里的卡片）高亮显示；悬停节点会在角落显示它的局面快照，
 * 帮助玩家把“地图上的足迹”和“状态树上的分支”对应起来。
 */
export class ExploreTree {
  readonly el: HTMLElement;
  private svg: SVGSVGElement;
  private preview: HTMLElement;
  private nodes = new Map<string, TreeNode>();
  private order: string[] = [];
  private board: Board;
  private target: number | null;
  onHover: ((node: TreeNode | null) => void) | null = null;

  constructor(host: HTMLElement, board: Board, target: number | null = null) {
    this.board = board;
    this.target = target;
    this.svg = s("svg", { class: "q-tree-svg", role: "img", "aria-label": "探索树" });
    this.preview = h("div", { class: "q-tree-preview", hidden: true });
    this.el = h("div", { class: "q-tree" }, this.svg, this.preview);
    host.append(this.el);
  }

  add(node: TreeNode): void {
    if (this.nodes.has(node.key)) {
      Object.assign(this.nodes.get(node.key)!, { dead: node.dead ?? this.nodes.get(node.key)!.dead, goal: node.goal });
      return;
    }
    this.nodes.set(node.key, node);
    this.order.push(node.key);
  }

  markDead(key: string): void { const n = this.nodes.get(key); if (n) n.dead = true; }
  markGoal(key: string): void { const n = this.nodes.get(key); if (n) n.goal = true; }
  clear(): void { this.nodes.clear(); this.order = []; }
  size(): number { return this.nodes.size; }

  render(path: readonly string[], focus: string | null = null, labels?: Map<string, string>): void {
    const children = new Map<string, string[]>();
    let root: string | null = null;
    for (const key of this.order) {
      const n = this.nodes.get(key)!;
      if (n.parent === null || !this.nodes.has(n.parent)) { root ??= key; continue; }
      const list = children.get(n.parent) ?? [];
      list.push(key);
      children.set(n.parent, list);
    }
    this.svg.replaceChildren();
    if (!root) return;
    // 简单的“叶子依次排开、父节点居中”的树形布局
    const pos = new Map<string, { x: number; y: number }>();
    let leaf = 0;
    let maxDepth = 0;
    const place = (key: string, depth: number): number => {
      maxDepth = Math.max(maxDepth, depth);
      const kids = children.get(key) ?? [];
      let x: number;
      if (!kids.length) x = leaf++;
      else {
        const xs = kids.map((k) => place(k, depth + 1));
        x = (xs[0] + xs[xs.length - 1]) / 2;
      }
      pos.set(key, { x, y: depth });
      return x;
    };
    place(root, 0);
    const gapX = 22, gapY = 26, pad = 14;
    const width = Math.max(1, leaf) * gapX + pad * 2;
    const height = (maxDepth + 1) * gapY + pad * 2;
    this.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    this.svg.style.aspectRatio = `${width} / ${height}`;
    const onPath = new Set(path);
    const P = (k: string) => ({ x: pad + pos.get(k)!.x * gapX + gapX / 2, y: pad + pos.get(k)!.y * gapY + 8 });
    for (const [parent, kids] of children) {
      for (const k of kids) {
        const a = P(parent), b = P(k);
        this.svg.append(s("path", {
          d: `M${a.x},${a.y} C${a.x},${(a.y + b.y) / 2} ${b.x},${(a.y + b.y) / 2} ${b.x},${b.y}`,
          class: `q-tree-edge${onPath.has(k) && onPath.has(parent) ? " is-path" : ""}`,
        }));
      }
    }
    for (const key of this.order) {
      if (!pos.has(key)) continue;
      const n = this.nodes.get(key)!;
      const p = P(key);
      const g = s("g", { class: `q-tree-node${onPath.has(key) ? " is-path" : ""}${n.dead ? " is-dead" : ""}${n.goal ? " is-goal" : ""}${key === focus ? " is-focus" : ""}`, transform: `translate(${p.x},${p.y})`, tabindex: 0 });
      if (n.goal) g.append(s("path", { d: "M0,-8 L2.4,-2.6 8,-2.4 3.6,1.2 5,7 0,3.8 -5,7 -3.6,1.2 -8,-2.4 -2.4,-2.6Z" }));
      else if (n.dead) {
        g.append(s("rect", { x: -5.5, y: -5.5, width: 11, height: 11, rx: 2 }));
        g.append(s("path", { d: "M-3,-3 L3,3 M3,-3 L-3,3", class: "q-tree-x" }));
      } else g.append(s("circle", { r: key === focus ? 7 : 5.5 }));
      const label = labels?.get(key);
      if (label) {
        const t = s("text", { y: 3.5, "text-anchor": "middle" });
        t.textContent = label;
        g.append(t);
      }
      g.addEventListener("mouseenter", () => this.showPreview(n));
      g.addEventListener("focus", () => this.showPreview(n));
      g.addEventListener("mouseleave", () => this.showPreview(null));
      g.addEventListener("blur", () => this.showPreview(null));
      this.svg.append(g);
    }
  }

  private showPreview(node: TreeNode | null): void {
    this.onHover?.(node);
    if (!node) { this.preview.hidden = true; return; }
    this.preview.hidden = false;
    this.preview.replaceChildren(
      miniMap(this.board, node.state, { target: this.target, cell: 7, dead: node.dead }),
      h("div", null,
        h("small", null, node.dead ? "⚠️ 卡死的局面" : node.goal ? "★ 目标局面" : "这个节点的局面"),
        node.reason ? h("p", { class: "q-tree-reason" }, node.reason) : null),
    );
  }
}
