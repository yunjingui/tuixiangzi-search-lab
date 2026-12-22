import { ACHIEVEMENTS, KNOWLEDGE, type AchievementId, type JournalEntry, type KnowledgeId, type Progress } from "./core/progress.ts";
import { append, button, h } from "./ui/dom.ts";
import { HintSystem, type HintSet } from "./ui/hints.ts";
import { Lumi, type Mood } from "./ui/lumi.ts";
import { choiceGroup, confetti, modal, type Choice } from "./ui/overlay.ts";
import { isMuted, setMuted, sfx } from "./ui/sound.ts";

export type Chapter = 1 | 2 | 3 | 4;

export const CHAPTERS: Record<Chapter, { name: string; tag: string; color: string; blurb: string }> = {
  1: { name: "一探到底", tag: "第一篇章", color: "orange", blurb: "提着小灯走进黑暗仓库，学会勇敢深入、聪明回头。" },
  2: { name: "层层推进", tag: "第二篇章", color: "blue", blurb: "能量有限！派出探测机器人，一圈一圈找到最近的路。" },
  3: { name: "两种探索的对决", tag: "第三篇章", color: "purple", blurb: "让两位机器人在同一座仓库里比赛，看看谁更厉害。" },
  4: { name: "成为探索大师", tag: "第四篇章", color: "green", blurb: "提示越来越少，用你自己的理解解开陌生仓库。" },
};

export interface CompleteInfo {
  found: string[];
  journal?: Omit<JournalEntry, "at" | "sceneId" | "title">;
}

export interface SceneCtx {
  readonly def: SceneDef;
  readonly progress: Progress;
  readonly lumi: Lumi;
  readonly hints: HintSystem;
  readonly stage: HTMLElement;
  readonly actions: HTMLElement;
  setGoal(text: string, detail?: string): void;
  /** 打开右侧面板并返回其内容区。title 为 null 时隐藏。 */
  side(title: string | null, icon?: string): HTMLElement;
  setHints(set: HintSet | null): void;
  say(text: string, mood?: Mood, optional?: boolean): void;
  /** 小灯提问；答错时给出温和的引导并允许再选。 */
  ask(question: string, choices: Choice[], mood?: Mood): Promise<string>;
  achieve(id: AchievementId): void;
  learn(id: KnowledgeId): void;
  complete(info: CompleteInfo): void;
  restart(): void;
  readonly alive: boolean;
  sleep(ms: number): Promise<void>;
  /** 注册在场景销毁时执行的清理函数。 */
  onDestroy(fn: () => void): void;
}

export interface SceneInstance {
  onKey?(e: KeyboardEvent): boolean;
}

export interface SceneDef {
  id: string;
  chapter: Chapter;
  code: string;
  title: string;
  subtitle: string;
  icon: string;
  noHints?: boolean;
  mount(ctx: SceneCtx): SceneInstance | void;
}

export interface RunnerHooks {
  onExit(): void;
  onNext(def: SceneDef): void;
  openHandbook(): void;
  next(def: SceneDef): SceneDef | null;
}

/** 负责一个关卡的外框、生命周期与通关庆祝。 */
export class SceneRunner {
  readonly root: HTMLElement;
  private def: SceneDef;
  private progress: Progress;
  private hooks: RunnerHooks;
  private lumi = new Lumi();
  private hints: HintSystem;
  private stage!: HTMLElement;
  private actions!: HTMLElement;
  private sideEl!: HTMLElement;
  private sideTitle!: HTMLElement;
  private sideBody!: HTMLElement;
  private goalEl!: HTMLElement;
  private instance: SceneInstance | void = undefined;
  private cleanups: (() => void)[] = [];
  private alive = true;
  private finished = false;
  private sessionAchievements: AchievementId[] = [];
  private keyHandler: (e: KeyboardEvent) => void;

  constructor(host: HTMLElement, def: SceneDef, progress: Progress, hooks: RunnerHooks) {
    this.def = def;
    this.progress = progress;
    this.hooks = hooks;
    this.hints = new HintSystem(this.lumi);
    this.root = h("div", { class: `q-scene q-chapter-${def.chapter}` });
    host.append(this.root);
    this.keyHandler = (e) => this.handleKey(e);
    window.addEventListener("keydown", this.keyHandler);
    this.mount();
  }

  private buildFrame(): void {
    const chapter = CHAPTERS[this.def.chapter];
    const sound = button(isMuted() ? "🔇" : "🔊", () => {
      setMuted(!isMuted());
      sound.textContent = isMuted() ? "🔇" : "🔊";
      sfx("click");
    }, "q-top-btn q-top-btn--icon", { "aria-label": "音效开关", title: "音效开关" });
    const menu = h("details", { class: "q-menu" },
      h("summary", { class: "q-top-btn q-top-btn--icon", "aria-label": "更多操作", title: "更多" }, "⋯"),
      h("div", { class: "q-menu-pop" },
        button("↻ 重新开始本关", () => { menu.open = false; this.restart(); }, "q-menu-item"),
        button("⏭ 我已掌握，跳过本关", () => { menu.open = false; this.skip(); }, "q-menu-item")));
    this.goalEl = h("div", { class: "q-goal", "aria-live": "polite" });
    const top = h("header", { class: "q-topbar" },
      button("← 地图", () => this.hooks.onExit(), "q-top-btn q-back"),
      h("div", { class: "q-crumb" },
        h("span", { class: `q-crumb-tag q-tone-${chapter.color}` }, `${chapter.tag} · ${this.def.code}`),
        h("strong", null, `${this.def.icon} ${this.def.title}`)),
      this.goalEl,
      h("div", { class: "q-top-tools" }, h("div", { class: "q-hint-wrap" }, this.hints.button),
        button("📖 手册", () => this.hooks.openHandbook(), "q-top-btn"), sound, menu));
    this.stage = h("section", { class: "q-stage" });
    this.sideTitle = h("h3", { class: "q-side-title" });
    this.sideBody = h("div", { class: "q-side-body" });
    this.sideEl = h("aside", { class: "q-side", hidden: true }, this.sideTitle, this.sideBody);
    this.actions = h("div", { class: "q-actions" });
    const dock = h("footer", { class: "q-dock" }, this.lumi.el, this.actions);
    this.root.append(top, h("div", { class: "q-scene-body" }, this.stage, this.sideEl), dock);
    this.hints.setDisabled(Boolean(this.def.noHints));
  }

  private mount(): void {
    this.root.replaceChildren();
    this.alive = true;
    this.finished = false;
    this.buildFrame();
    const self = this;
    const ctx: SceneCtx = {
      def: this.def,
      progress: this.progress,
      lumi: this.lumi,
      hints: this.hints,
      stage: this.stage,
      actions: this.actions,
      setGoal: (text, detail) => {
        self.goalEl.replaceChildren(h("span", { class: "q-goal-icon" }, "🎯"), h("span", null, text), ...(detail ? [h("small", null, detail)] : []));
      },
      side: (title, icon = "") => {
        self.sideEl.hidden = title === null;
        self.root.classList.toggle("has-side", title !== null);
        self.sideTitle.textContent = title ? `${icon} ${title}`.trim() : "";
        return self.sideBody;
      },
      setHints: (set) => { if (!self.def.noHints) self.hints.setHints(set); else self.hints.setHints(null); },
      say: (text, mood = "happy", optional = false) => self.lumi.say(text, mood, { optional }),
      ask: (question, choices, mood = "think") => {
        self.lumi.say(question, mood);
        const reply = h("p", { class: "q-choice-reply", "aria-live": "polite" });
        const group = choiceGroup(choices, (text, ok) => {
          reply.textContent = text;
          reply.dataset.tone = ok ? "good" : "hint";
          if (!ok) self.hints.struggle(1); else self.hints.progress();
        });
        self.lumi.attach(h("div", { class: "q-ask" }, group.el, reply));
        return group.done.then(async (id) => {
          await new Promise((r) => window.setTimeout(r, 900));
          return id;
        });
      },
      achieve: (id) => { if (self.progress.achieve(id)) self.sessionAchievements.push(id); },
      learn: (id) => self.progress.learn(id),
      complete: (info) => self.finish(info),
      restart: () => self.restart(),
      get alive() { return self.alive; },
      sleep: (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)),
      onDestroy: (fn) => self.cleanups.push(fn),
    };
    this.instance = this.def.mount(ctx);
  }

  private handleKey(e: KeyboardEvent): void {
    if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    if (document.querySelector(".q-backdrop")) return;
    const target = e.target as HTMLElement | null;
    if (target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;
    this.hints.active();
    if (this.instance && this.instance.onKey?.(e)) e.preventDefault();
  }

  private teardown(): void {
    this.alive = false;
    for (const fn of this.cleanups.splice(0)) {
      try { fn(); } catch { /* 忽略清理异常 */ }
    }
  }

  restart(): void {
    this.teardown();
    this.sessionAchievements = [];
    this.hints.setHints(null);
    this.mount();
  }

  private skip(): void {
    this.progress.complete(this.def.id, this.hints.used, true);
    const next = this.hooks.next(this.def);
    if (next) this.hooks.onNext(next);
    else this.hooks.onExit();
  }

  private finish(info: CompleteInfo): void {
    if (this.finished) return;
    this.finished = true;
    this.progress.complete(this.def.id, this.hints.used);
    if (info.journal) this.progress.record({ ...info.journal, sceneId: this.def.id, title: `${this.def.code} ${this.def.title}` });
    sfx("win");
    window.setTimeout(() => {
      if (!this.alive) return;
      confetti();
      const next = this.hooks.next(this.def);
      const found = h("ul", { class: "q-found" }, info.found.map((f) => h("li", null, f)));
      const ach = this.sessionAchievements.length
        ? h("div", { class: "q-found-ach" }, this.sessionAchievements.map((id) =>
          h("span", { class: "q-badge" }, h("b", null, ACHIEVEMENTS[id].icon), ACHIEVEMENTS[id].name)))
        : null;
      const m = modal([
        h("p", { class: "q-celebrate-lead" }, "🎉 本关完成！"),
        h("p", { class: "q-found-title" }, "这一关，你亲手发现了："),
        found,
        ...(ach ? [ach] : []),
      ], { title: `${this.def.icon} ${this.def.title}`, className: "q-modal--celebrate" });
      append(m.foot, [
        button("回到地图", () => { m.close(); this.hooks.onExit(); }, "q-btn q-btn--ghost"),
        button("再玩一次", () => { m.close(); this.restart(); }, "q-btn q-btn--ghost"),
        next ? button(`下一关：${next.title} →`, () => { m.close(); this.hooks.onNext(next); }, "q-btn q-btn--primary") : null,
      ]);
    }, 500);
  }

  destroy(): void {
    this.teardown();
    this.hints.destroy();
    window.removeEventListener("keydown", this.keyHandler);
    this.root.remove();
  }
}

export function knowledgeName(id: KnowledgeId): string { return KNOWLEDGE[id].name; }
