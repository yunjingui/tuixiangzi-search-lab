import "./quest.css";
import { CH1_SCENES } from "./chapters/ch1.ts";
import { CH2_SCENES } from "./chapters/ch2.ts";
import { CH3_SCENES } from "./chapters/ch3.ts";
import { CH4_SCENES } from "./chapters/ch4.ts";
import { ACHIEVEMENTS, KNOWLEDGE, Progress, type AchievementId, type KnowledgeId } from "./core/progress.ts";
import { openHandbook } from "./handbook.ts";
import { CHAPTERS, SceneRunner, type Chapter, type SceneDef } from "./scene.ts";
import { button, h } from "./ui/dom.ts";
import { modal, toast } from "./ui/overlay.ts";
import { sfx } from "./ui/sound.ts";

export const ALL_SCENES: SceneDef[] = [...CH1_SCENES, ...CH2_SCENES, ...CH3_SCENES, ...CH4_SCENES];

/**
 * 仓库救援探险模式总控：负责在「冒险大地图」与「具体教学关卡」之间切换。
 * 与原有游戏/旧教学模式完全隔离，可随时切回原游戏进行对比。
 */
export class QuestShell {
  readonly host: HTMLElement;
  readonly progress = new Progress();
  private runner: SceneRunner | null = null;
  private onBackToGame: () => void;
  private onSceneChange?: (sceneId: string | null) => void;

  constructor(host: HTMLElement, opts: { onBackToGame: () => void; onSceneChange?: (sceneId: string | null) => void }) {
    this.host = host;
    this.onBackToGame = opts.onBackToGame;
    this.onSceneChange = opts.onSceneChange;

    this.progress.onChange((kind, id) => {
      if (kind === "achievement") {
        const a = ACHIEVEMENTS[id as AchievementId];
        sfx("achieve");
        toast(`解锁成就「${a.name}」`, "gold", a.icon);
      } else if (kind === "knowledge") {
        const k = KNOWLEDGE[id as KnowledgeId];
        toast(`手册已收录：${k.name}`, "info", "📘");
      }
    });
  }

  open(sceneId?: string | null): void {
    const target = sceneId ? ALL_SCENES.find((s) => s.id === sceneId) : null;
    if (target) this.startScene(target);
    else this.renderHub();
  }

  close(): void {
    this.runner?.destroy();
    this.runner = null;
  }

  private renderHub(): void {
    this.close();
    this.onSceneChange?.(null);
    this.host.replaceChildren();

    const doneCount = ALL_SCENES.filter((s) => this.progress.isDone(s.id)).length;
    const achCount = Object.keys(this.progress.data.achievements).length;
    const nextScene = ALL_SCENES.find((s) => !this.progress.isDone(s.id)) ?? ALL_SCENES[0];

    const hero = h("header", { class: "q-hub-hero" },
      h("div", { class: "q-hub-hero-copy" },
        h("p", { class: "eyebrow" }, "WAREHOUSE RESCUE / INTERACTIVE QUEST"),
        h("h1", null, "仓库救援探险", h("span", null, ".")),
        h("p", { class: "q-hub-lead" }, "不背术语、不看代码！和小机器人「小灯」一起走进神秘仓库，先亲手探索、犯错、回溯、排队，再恍然大悟：原来你一直在运行经典算法。"),
        h("div", { class: "q-hub-cta" },
          button(doneCount === 0 ? "🚀 开始第一关：勇敢向前" : `▶ 继续探险：${nextScene.code} ${nextScene.title}`, () => this.startScene(nextScene), "q-btn q-btn--primary"),
          button(`📖 冒险探索手册（${doneCount}/${ALL_SCENES.length}）`, () => openHandbook(this.progress), "q-btn"),
          button("← 返回原游戏 / 旧教学对比", () => this.onBackToGame(), "q-btn q-btn--ghost"))),
      h("div", { class: "q-hub-stats" },
        h("div", { class: "q-hub-stat" }, h("small", null, "探险进度"), h("strong", null, `${doneCount} / ${ALL_SCENES.length}`)),
        h("div", { class: "q-hub-stat" }, h("small", null, "已获成就"), h("strong", null, `${achCount} / ${Object.keys(ACHIEVEMENTS).length}`)),
        h("div", { class: "q-hub-stat" }, h("small", null, "解锁概念"), h("strong", null, `${Object.keys(this.progress.data.knowledge).length} / ${Object.keys(KNOWLEDGE).length}`))));

    const chaptersWrap = h("div", { class: "q-chapters" });
    const chapters: Chapter[] = [1, 2, 3, 4];
    for (const ch of chapters) {
      const info = CHAPTERS[ch];
      const scenes = ALL_SCENES.filter((s) => s.chapter === ch);
      const chDone = scenes.filter((s) => this.progress.isDone(s.id)).length;
      const cards = h("div", { class: "q-scene-cards" }, scenes.map((s) => {
        const done = this.progress.isDone(s.id);
        const skipped = this.progress.data.completed[s.id]?.skipped;
        const isNext = s.id === nextScene.id;
        return button([
          h("div", { class: "q-sc-top" },
            h("span", { class: "q-sc-icon", "aria-hidden": "true" }, s.icon),
            h("span", { class: "q-sc-code" }, s.code),
            done ? h("span", { class: "q-sc-badge is-done" }, skipped ? "已跳过" : "✓ 已完成")
              : isNext ? h("span", { class: "q-sc-badge is-next" }, "推荐") : null),
          h("strong", { class: "q-sc-title" }, s.title),
          h("p", { class: "q-sc-sub" }, s.subtitle),
        ], () => this.startScene(s), `q-scene-card${done ? " is-done" : ""}${isNext ? " is-next" : ""}`);
      }));

      chaptersWrap.append(
        h("section", { class: `q-chapter-card q-tone-${info.color}` },
          h("header", { class: "q-chapter-head" },
            h("div", null,
              h("span", { class: "q-chapter-tag" }, info.tag),
              h("h2", null, info.name),
              h("p", null, info.blurb)),
            h("span", { class: "q-chapter-prog" }, `${chDone} / ${scenes.length}`)),
          cards));
    }

    const foot = h("footer", { class: "q-hub-foot" },
      h("span", null, "所有关卡均可自由选择、重复游玩或随时跳过；你的探索轨迹与总结会自动保存在「冒险探索手册」中。"),
      doneCount > 0 ? button("重置探险进度", () => {
        const m = modal(h("p", null, "确定要清空探险进度、成就和探索手册吗？可以重新从零体验全部剧情。"), { title: "重置探险进度" });
        m.foot.append(
          button("取消", () => m.close(), "q-btn q-btn--ghost"),
          button("确定重置", () => { this.progress.reset(); m.close(); this.renderHub(); }, "q-btn q-btn--primary"),
        );
      }, "q-link-btn") : null);

    this.host.append(h("div", { class: "q-hub" }, hero, chaptersWrap, foot));
  }

  private startScene(def: SceneDef): void {
    this.close();
    this.host.replaceChildren();
    this.onSceneChange?.(def.id);
    sfx("click");
    this.runner = new SceneRunner(this.host, def, this.progress, {
      onExit: () => this.renderHub(),
      onNext: (nextDef) => this.startScene(nextDef),
      openHandbook: () => openHandbook(this.progress),
      next: (cur) => {
        const i = ALL_SCENES.findIndex((s) => s.id === cur.id);
        return i >= 0 && i + 1 < ALL_SCENES.length ? ALL_SCENES[i + 1] : null;
      },
    });
  }
}
