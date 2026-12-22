import { parseQuestMap } from "./core/maps.ts";
import { ACHIEVEMENTS, KNOWLEDGE, type AchievementId, type KnowledgeId, type Progress } from "./core/progress.ts";
import { button, h } from "./ui/dom.ts";
import { traceMap } from "./ui/minimap.ts";
import { modal } from "./ui/overlay.ts";
import { sfx } from "./ui/sound.ts";

interface QaCard {
  req: KnowledgeId;
  q: string;
  a: string;
}

const QA_CARDS: QaCard[] = [
  {
    req: "dfs",
    q: "什么是深度优先搜索（DFS）？",
    a: "遇到岔路时，先挑一条路一直往深处探到底；走不通时再退回上一个选择点换另一条路，直到找到目标或探遍所有可能。",
  },
  {
    req: "bfs",
    q: "什么是广度优先搜索（BFS）？",
    a: "像水波一样从起点逐层向外扩散：先把距离 1 步的状态全探完，再探距离 2 步的，依此类推，由近及远推进。",
  },
  {
    req: "backtrack",
    q: "什么是回溯？",
    a: "当当前路线走不通（遇到死胡同或箱子卡死）时，撤销刚才的操作，把人物和箱子一起恢复到上一个还能选方向的状态。",
  },
  {
    req: "visited",
    q: "为什么需要记录已经访问过的状态？",
    a: "仓库里常常存在环形走廊或能互相走回的局面。记录来过的状态后，遇到重复局面直接跳过，就不会原地打转死循环。",
  },
  {
    req: "queue",
    q: "栈和队列有什么区别？",
    a: "栈（探索背包）是「后进先出」，像叠盘子，最后放进去的最先拿出来；队列（候车区）是「先进先出」，像排队，最先排队的先出发。",
  },
  {
    req: "stack",
    q: "为什么 DFS 通常使用栈？",
    a: "因为深入一条路后走不通时，最需要退回的是「最近一次经过的岔路口」，栈的「后进先出」正好按倒序把我们带回去。",
  },
  {
    req: "bfs",
    q: "为什么 BFS 通常使用队列？",
    a: "因为要保证距离更近的一层全部探完，才轮到更远的下一层。队列「先进先出」，早发现的近层状态永远排在远层前面。",
  },
  {
    req: "shortest",
    q: "为什么 BFS 在等代价搜索中可以找到最短路径？",
    a: "当每走一步的代价都相同时，按层号 0 → 1 → 2 → … 扩展，第一次发现目标时，所有步数更少的状态都已经全部检查过，不可能存在更短的路。",
  },
  {
    req: "compare",
    q: "面对不同的问题，应该如何选择搜索方式？",
    a: "需要等代价最短路径（如最少总移动步数）或目标离起点近时，选 BFS；地图分支极宽、内存有限、或只要尽快找到任意一条深处可行解时，选 DFS。",
  },
];

interface CodeLine {
  pseudo: string;
  code: string;
  game: string;
}

const DFS_LINES: CodeLine[] = [
  { pseudo: "把起点放进探索背包（栈），并记为已访问", code: "stack = [start]; visited.add(key(start));", game: "你踏进仓库，把「起点卡片」塞进空背包，并留下发光脚印。" },
  { pseudo: "只要背包还没空，就继续探索：", code: "while (stack.length > 0) {", game: "只要还有没走完的岔路，探险就继续。" },
  { pseudo: "  取出背包最上面那张状态卡（后进先出）", code: "  const cur = stack.pop();", game: "查看当前脚下状态；走不通时从背包顶部抽走卡片。" },
  { pseudo: "  如果所有箱子都已就位 → 救援成功！", code: "  if (isGoal(cur)) return buildPath(cur);", game: "箱子推进绿色目标格，点亮能量核心！" },
  { pseudo: "  查看上、下、左、右可以走或推的新局面：", code: "  for (const next of successors(cur)) {", game: "抬头观察四周哪条路通畅、哪个箱子能推动。" },
  { pseudo: "    如果这个局面还没来过：", code: "    if (!visited.has(key(next))) {", game: "避开打着 ✓ 的淡色足迹，不重复兜圈。" },
  { pseudo: "      记下已访问，并把新卡片叠到背包最上面", code: "      visited.add(key(next)); stack.push(next);", game: "迈出新的一步，背包顶部多出一张新状态快照！" },
];

const BFS_LINES: CodeLine[] = [
  { pseudo: "把起点排进候车区（队列），记层号 0 和已访问", code: "queue = [start]; dist.set(key(start), 0);", game: "站在起点标上「0」，让第一位小机器人进候车区。" },
  { pseudo: "只要候车区还有机器人在排队：", code: "while (queue.length > 0) {", game: "只要还有呼吸发光的待探索格子，波纹就继续扩散。" },
  { pseudo: "  让排在最前面的机器人出发（先进先出）", code: "  const cur = queue.shift();", game: "点击或拖动队首卡片到出发台，先处理最近的一层！" },
  { pseudo: "  如果这就是目标局面 → 最短路找到！", code: "  if (isGoal(cur)) return traceParent(cur);", game: "首次碰到目标！顺着来源箭头从终点倒推回起点。" },
  { pseudo: "  向四周派出探测机器人，寻找所有 1 步可达局面：", code: "  for (const next of successors(cur)) {", game: "一圈蓝色水波散开，小机器人跑向四面八方。" },
  { pseudo: "    只收下还没被发现过的全新状态：", code: "    if (!dist.has(key(next))) {", game: "已经标过数字的格子不再覆写，保住最少步数！" },
  { pseudo: "      记下层号 +1 和来源箭头，排到队尾", code: "      dist.set(key(next), d + 1); parent.set(next, cur); queue.push(next);", game: "新发现的独立局面快照，整齐排在候车区最后面！" },
];

type TabId = "journal" | "knowledge" | "code" | "achievements";

export function openHandbook(progress: Progress, initialTab: TabId = "journal"): void {
  let tab: TabId = initialTab;
  const nav = h("div", { class: "q-hb-tabs", role: "tablist" });
  const content = h("div", { class: "q-hb-content" });
  const root = h("div", { class: "q-handbook" }, nav, content);

  const tabs: [TabId, string][] = [
    ["journal", "🗺️ 探险足迹"],
    ["knowledge", "💡 知识与规律"],
    ["code", "📜 算法与代码对照"],
    ["achievements", "🏅 成就徽章"],
  ];

  const render = () => {
    nav.replaceChildren(...tabs.map(([id, label]) =>
      button(label, () => { tab = id; sfx("click"); render(); }, `q-tab${tab === id ? " is-active" : ""}`, { role: "tab", "aria-selected": String(tab === id) }),
    ));

    if (tab === "journal") {
      const entries = Object.values(progress.data.journal).sort((a, b) => a.sceneId.localeCompare(b.sceneId));
      if (!entries.length) {
        content.replaceChildren(h("p", { class: "q-hb-empty" }, "你还没有记录下任何探险地图哦！完成第一关「勇敢向前」，这里就会绘出你的第一张亲手探索图。"));
        return;
      }
      const grid = h("div", { class: "q-journal-grid" });
      for (const e of entries) {
        const qm = parseQuestMap(e.mapRows);
        const canvas = traceMap(qm.board, e.visitOrder, e.path, { cell: 12, layers: e.layers, target: qm.target });
        const stats = h("div", { class: "q-journal-stats" },
          Object.entries(e.stats).map(([k, v]) => h("span", null, `${k}：`, h("strong", null, String(v)))));
        grid.append(
          h("article", { class: "q-journal-card" },
            h("header", null, h("strong", null, e.title)),
            h("div", { class: "q-journal-body" }, canvas, h("div", null, stats, h("ul", null, e.notes.map((n) => h("li", null, n)))))));
      }
      content.replaceChildren(grid);
      return;
    }

    if (tab === "knowledge") {
      const unlockedCount = Object.keys(KNOWLEDGE).filter((k) => progress.knows(k as KnowledgeId)).length;
      const summary = h("p", { class: "q-hb-lead" }, `已亲手解锁 ${unlockedCount} / ${Object.keys(KNOWLEDGE).length} 项核心概念（随着探险推进自动点亮，绝不提前剧透）。`);
      const rulesBlock = (progress.data.rules.dfs?.length || progress.data.rules.bfs?.length)
        ? h("div", { class: "q-hb-rules" },
            h("h3", null, "✨ 你自己总结的规律"),
            progress.data.rules.dfs?.length ? h("div", { class: "q-rule-box q-tone-orange" }, h("strong", null, "深度优先搜索（DFS）"), h("ul", null, progress.data.rules.dfs.map((r) => h("li", null, r)))) : null,
            progress.data.rules.bfs?.length ? h("div", { class: "q-rule-box q-tone-blue" }, h("strong", null, "广度优先搜索（BFS）"), h("ul", null, progress.data.rules.bfs.map((r) => h("li", null, r)))) : null)
        : null;

      const qaList = h("div", { class: "q-qa-list" }, QA_CARDS.map((item) => {
        const open = progress.knows(item.req);
        const ch = KNOWLEDGE[item.req].chapter;
        return h("details", { class: `q-qa-card${open ? " is-open" : " is-locked"}`, open },
          h("summary", null, h("span", null, open ? "🔓" : "🔒"), h("strong", null, item.q)),
          h("p", null, open ? item.a : `完成第 ${ch} 篇章的相关探索后，你会亲手揭开这个答案！`));
      }));
      content.replaceChildren(summary, ...(rulesBlock ? [rulesBlock] : []), qaList);
      return;
    }

    if (tab === "code") {
      const hasDfs = progress.knows("dfs");
      const hasBfs = progress.knows("bfs");
      const hasCode = progress.knows("code");
      let showTs = hasCode;
      const renderCodeBlock = (title: string, tone: string, unlocked: boolean, chapterHint: string, lines: CodeLine[]) => {
        if (!unlocked) {
          return h("section", { class: "q-code-lock" },
            h("h3", null, `🔒 ${title}`),
            h("p", null, `先去${chapterHint}亲手走完探索过程，再来对照这组正式算法与代码吧！`));
        }
        return h("section", { class: `q-code-section q-tone-${tone}` },
          h("h3", null, title),
          h("table", { class: "q-code-table" },
            h("thead", null, h("tr", null,
              h("th", null, showTs ? "TypeScript / 程序逻辑" : "中文伪代码"),
              h("th", null, "对应你在游戏里的操作"))),
            h("tbody", null, lines.map((l) => h("tr", null,
              h("td", null, h("code", null, showTs ? l.code : l.pseudo)),
              h("td", null, l.game))))));
      };

      const toggleRow = (hasDfs || hasBfs)
        ? h("div", { class: "q-code-toggle" },
            button("中文伪代码", () => { showTs = false; paintCode(); }, `q-tab${!showTs ? " is-active" : ""}`),
            button(hasCode ? "编程实现（TypeScript）" : "编程实现（完成 4-3 积木工坊解锁）", () => {
              if (!hasCode) { sfx("soft"); return; }
              showTs = true;
              paintCode();
            }, `q-tab${showTs ? " is-active" : ""}`))
        : null;

      const box = h("div", { class: "q-code-wrap" });
      const paintCode = () => {
        if (toggleRow) {
          const btns = toggleRow.querySelectorAll("button");
          btns[0]?.classList.toggle("is-active", !showTs);
          btns[1]?.classList.toggle("is-active", showTs);
        }
        box.replaceChildren(
          renderCodeBlock("🔦 深度优先搜索（DFS）对照表", "orange", hasDfs, "第一篇章（1-4）", DFS_LINES),
          renderCodeBlock("🌊 广度优先搜索（BFS）对照表", "blue", hasBfs, "第二篇章（2-3）", BFS_LINES),
        );
      };
      paintCode();
      content.replaceChildren(
        h("p", { class: "q-hb-lead" }, "原来你刚刚一直在亲手运行算法！看看每一行算法逻辑，怎么和你刚才的游戏动作一一对应："),
        ...(toggleRow ? [toggleRow] : []),
        box,
      );
      return;
    }

    // achievements
    const allIds = Object.keys(ACHIEVEMENTS) as AchievementId[];
    const earned = allIds.filter((id) => progress.has(id)).length;
    const grid = h("div", { class: "q-ach-grid" }, allIds.map((id) => {
      const a = ACHIEVEMENTS[id];
      const ok = progress.has(id);
      return h("div", { class: `q-ach-card${ok ? " is-earned" : " is-locked"}` },
        h("span", { class: "q-ach-icon", "aria-hidden": "true" }, ok ? a.icon : "❔"),
        h("div", null, h("strong", null, a.name), h("small", null, a.desc)));
    }));
    content.replaceChildren(h("p", { class: "q-hb-lead" }, `已收集 ${earned} / ${allIds.length} 枚趣味成就徽章。`), grid);
  };

  const m = modal(root, { title: "📖 我的冒险探索手册", className: "q-modal--handbook" });
  m.foot.append(button("继续探险", () => m.close(), "q-btn q-btn--primary"));
  render();
}
