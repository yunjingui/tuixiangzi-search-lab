import "./lesson.css";
import { LEVELS } from "../core/levels.ts";
import { button, h } from "../quest/ui/dom.ts";
import { sfx } from "../quest/ui/sound.ts";
import { mountBfsLesson, mountDfsLesson } from "./stage-algos.ts";
import { mountLevel2Lesson } from "./stage-levels.ts";
import { mountModelLesson, type EntryLevelInfo, type LessonCtx, type LessonInstance } from "./stage-model.ts";

export function defaultEntryLevel(): EntryLevelInfo {
  return {
    id: LEVELS[0].id,
    name: `第一关 · ${LEVELS[0].name}`,
    shortName: "第一关",
    board: LEVELS[0].board,
    isFirstLevel: true,
  };
}

interface LessonDef {
  id: string;
  num: string;
  title(entry: EntryLevelInfo): string;
  tag: string;
  mount(ctx: LessonCtx): LessonInstance;
}

const LESSONS: LessonDef[] = [
  {
    id: "model",
    num: "01",
    title: () => "问题建模",
    tag: "为何建图 · 动静 · 局面",
    mount: mountModelLesson,
  },
  {
    id: "dfs",
    num: "02",
    title: (e) => `${e.shortName}学回溯法`,
    tag: "栈 · 深入与回溯",
    mount: mountDfsLesson,
  },
  {
    id: "bfs",
    num: "03",
    title: (e) => `${e.shortName}学分支定界法`,
    tag: "队列 · 分层扩展",
    mount: mountBfsLesson,
  },
  {
    id: "level2",
    num: "04",
    title: () => "一关 → 二关",
    tag: "双箱 · 排序去重",
    mount: mountLevel2Lesson,
  },
];

const SAVE_KEY = "sokoban-lesson-done-v2";

function loadDone(): Set<string> {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

function saveDone(done: Set<string>): void {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify([...done])); } catch { /* ignore */ }
}

/**
 * 「边玩边学」课堂总控。
 */
export class LessonShell {
  readonly host: HTMLElement;
  private done = loadDone();
  private curIdx = 0;
  private entryLevel: EntryLevelInfo = defaultEntryLevel();
  private instance: LessonInstance | null = null;
  private cleanups: (() => void)[] = [];
  private onBackToGame: () => void;
  private onLessonChange?: (id: string) => void;
  private keyHandler: (e: KeyboardEvent) => void;
  private active = false;

  constructor(host: HTMLElement, opts: { onBackToGame: () => void; onLessonChange?: (id: string) => void }) {
    this.host = host;
    this.onBackToGame = opts.onBackToGame;
    this.onLessonChange = opts.onLessonChange;
    this.keyHandler = (e) => {
      if (!this.active) return;
      if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      if (document.querySelector(".q-backdrop:not(.is-out)")) return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;
      if (this.instance?.onKey?.(e)) e.preventDefault();
    };
    window.addEventListener("keydown", this.keyHandler);
  }

  private visibleLessons(): LessonDef[] {
    return this.entryLevel.isFirstLevel ? LESSONS : LESSONS.slice(0, 3);
  }

  open(lessonId?: string | null, entryLevel?: EntryLevelInfo): void {
    this.active = true;
    if (entryLevel) this.entryLevel = entryLevel;
    const visible = this.visibleLessons();
    const normalized = lessonId === "level1" ? "dfs" : lessonId;
    const found = normalized ? visible.findIndex((l) => l.id === normalized) : -1;
    this.curIdx = found >= 0 ? found : 0;
    this.render();
  }

  close(): void {
    this.active = false;
    this.teardown();
  }

  private teardown(): void {
    for (const fn of this.cleanups.splice(0)) {
      try { fn(); } catch { /* ignore */ }
    }
    this.instance = null;
  }

  private select(idx: number): void {
    const visible = this.visibleLessons();
    this.curIdx = Math.max(0, Math.min(visible.length - 1, idx));
    sfx("click");
    this.render();
  }

  private render(): void {
    this.teardown();
    const visible = this.visibleLessons();
    if (this.curIdx >= visible.length) this.curIdx = 0;
    const def = visible[this.curIdx];
    const entry = this.entryLevel;
    this.onLessonChange?.(def.id);

    const header = h("header", { class: "ls-header" },
      h("div", { class: "ls-header-title" },
        h("h1", null, `第 ${def.num} 课 · ${def.title(entry)}`),
        !entry.isFirstLevel ? h("span", { class: "ls-entry-pill" }, entry.name) : null),
      h("div", { class: "ls-header-actions" },
        !entry.isFirstLevel
          ? button("↺ 切回第一关", () => { this.entryLevel = defaultEntryLevel(); sfx("click"); this.render(); }, "q-btn q-btn--gold")
          : null,
        button("🧭 探索模式", () => this.onBackToGame(), "q-btn q-btn--ghost")));

    const stepper = h("nav", { class: `ls-stepper ls-stepper--${visible.length}`, "aria-label": "课程导航" },
      visible.map((l, i) => {
        const isDone = this.done.has(l.id);
        return button([
          h("span", { class: "ls-step-num" }, isDone ? "✓" : l.num),
          h("span", { class: "ls-step-copy" }, h("strong", null, l.title(entry)), h("small", null, l.tag)),
        ], () => this.select(i), `ls-step-tab${i === this.curIdx ? " is-active" : ""}${isDone ? " is-done" : ""}`);
      }));

    const stage = h("div", { class: "ls-stage" });
    this.host.replaceChildren(h("div", { class: "ls-shell" }, header, stepper, stage));

    this.instance = def.mount({
      stage,
      entryLevel: entry,
      hasNext: this.curIdx + 1 < visible.length,
      onComplete: () => {
        if (!this.done.has(def.id)) {
          this.done.add(def.id);
          saveDone(this.done);
          const tab = stepper.children[this.curIdx];
          if (tab) {
            tab.classList.add("is-done");
            const numEl = tab.querySelector(".ls-step-num");
            if (numEl) numEl.textContent = "✓";
          }
        }
      },
      onDestroy: (fn) => this.cleanups.push(fn),
      goNext: () => {
        if (this.curIdx + 1 < visible.length) this.select(this.curIdx + 1);
      },
      onBackToGame: () => this.onBackToGame(),
    });
  }
}
