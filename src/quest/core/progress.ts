/** 探险进度、成就、知识解锁与「冒险探索手册」记录。保存在 localStorage。 */
const KEY = "sokoban-quest-v1";

export const ACHIEVEMENTS = {
  brave: { icon: "🚀", name: "勇往直前", desc: "第一次沿着一条路一直走到尽头。" },
  return: { icon: "🧭", name: "迷途知返", desc: "第一次退回岔路口，并走进新的方向。" },
  backpack: { icon: "🎒", name: "背包达人", desc: "发现了探索背包「最后放进的最先拿出」。" },
  timetravel: { icon: "⏳", name: "时间旅行者", desc: "用时光回溯把卡死的箱子救了回来。" },
  dfs: { icon: "🔦", name: "一探到底", desc: "揭晓了第一种探索方法：深度优先搜索。" },
  ripple: { icon: "🌊", name: "涟漪使者", desc: "第一次派出探索波纹。" },
  orderly: { icon: "🚏", name: "井然有序", desc: "严格按排队顺序派遣了一整轮机器人。" },
  shortest: { icon: "📏", name: "最短路线发现者", desc: "亲手追溯并验证了一条最短路线。" },
  bfs: { icon: "🌐", name: "层层推进", desc: "揭晓了第二种探索方法：广度优先搜索。" },
  splitter: { icon: "🪞", name: "平行宇宙", desc: "在推箱子里同时保管了多个互不影响的局面。" },
  commentator: { icon: "🎙️", name: "对决解说员", desc: "看完并解说了全部对决。" },
  detective: { icon: "🕵️", name: "轨迹侦探", desc: "从轨迹认出了探索方法。" },
  prophet: { icon: "🔮", name: "预言家", desc: "准确预言了背包和队伍的下一步。" },
  nolost: { icon: "🗺️", name: "绝不迷路", desc: "在环形迷城里一次都没有重复探索。" },
  strategist: { icon: "♟️", name: "策略家", desc: "为不同任务选对了探索方法。" },
  builder: { icon: "🧩", name: "算法建筑师", desc: "用积木亲手拼出 DFS 和 BFS。" },
  master: { icon: "👑", name: "探索大师", desc: "不靠提示，独立完成了陌生仓库的全部挑战。" },
} as const;
export type AchievementId = keyof typeof ACHIEVEMENTS;

export const KNOWLEDGE = {
  backtrack: { name: "回溯", chapter: 1 },
  visited: { name: "访问记录", chapter: 1 },
  stack: { name: "栈（后进先出）", chapter: 1 },
  dfs: { name: "深度优先搜索 DFS", chapter: 1 },
  state: { name: "搜索状态", chapter: 1 },
  layer: { name: "分层探索", chapter: 2 },
  queue: { name: "队列（先进先出）", chapter: 2 },
  bfs: { name: "广度优先搜索 BFS", chapter: 2 },
  shortest: { name: "等代价最短路径", chapter: 2 },
  compare: { name: "两种方法的取舍", chapter: 3 },
  code: { name: "伪代码与程序", chapter: 4 },
} as const;
export type KnowledgeId = keyof typeof KNOWLEDGE;

/** 手册中一条地图记录：玩家亲手留下的轨迹。 */
export interface JournalEntry {
  sceneId: string;
  title: string;
  mapRows: string[];
  /** 迷宫：访问顺序的格子；推箱：人物格子序列。 */
  visitOrder: number[];
  /** 最终路线上的格子。 */
  path: number[];
  /** BFS 关卡：每格的层号。 */
  layers?: Record<number, number>;
  notes: string[];
  stats: Record<string, number | string>;
  at: number;
}

export interface QuestSave {
  completed: Record<string, { at: number; hints: number; skipped?: boolean }>;
  achievements: Partial<Record<AchievementId, number>>;
  knowledge: Partial<Record<KnowledgeId, number>>;
  journal: Record<string, JournalEntry>;
  /** 玩家自己总结的规律（揭晓环节的选择）。 */
  rules: Record<string, string[]>;
  /** BFS 关卡中玩家的来源标记，供“追溯最短路”使用。 */
  bfsParents?: Record<string, number | null>;
  /** 玩家对“谁会先找到”的竞猜记录。 */
  duelBets?: Record<string, { bet: string; winner: string }>;
  introSeen?: boolean;
}

function empty(): QuestSave {
  return { completed: {}, achievements: {}, knowledge: {}, journal: {}, rules: {} };
}

type Listener = (kind: "achievement" | "knowledge" | "complete", id: string) => void;

export class Progress {
  data: QuestSave;
  private listeners: Listener[] = [];

  constructor() {
    try {
      const raw = localStorage.getItem(KEY);
      this.data = raw ? { ...empty(), ...JSON.parse(raw) } : empty();
    } catch {
      this.data = empty();
    }
  }

  onChange(fn: Listener): void { this.listeners.push(fn); }
  private emit(kind: Parameters<Listener>[0], id: string): void { for (const l of this.listeners) l(kind, id); }

  save(): void {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* 存储满或隐私模式时忽略 */ }
  }

  reset(): void {
    this.data = empty();
    this.save();
  }

  isDone(sceneId: string): boolean { return sceneId in this.data.completed; }

  complete(sceneId: string, hints: number, skipped = false): void {
    const first = !this.isDone(sceneId);
    const prev = this.data.completed[sceneId];
    this.data.completed[sceneId] = { at: Date.now(), hints, skipped: skipped && (!prev || prev.skipped) };
    this.save();
    if (first) this.emit("complete", sceneId);
  }

  achieve(id: AchievementId): boolean {
    if (this.data.achievements[id]) return false;
    this.data.achievements[id] = Date.now();
    this.save();
    this.emit("achievement", id);
    return true;
  }

  has(id: AchievementId): boolean { return Boolean(this.data.achievements[id]); }

  learn(id: KnowledgeId): void {
    if (this.data.knowledge[id]) return;
    this.data.knowledge[id] = Date.now();
    this.save();
    this.emit("knowledge", id);
  }

  knows(id: KnowledgeId): boolean { return Boolean(this.data.knowledge[id]); }

  record(entry: Omit<JournalEntry, "at">): void {
    this.data.journal[entry.sceneId] = { ...entry, at: Date.now() };
    this.save();
  }

  setRules(key: string, rules: string[]): void {
    this.data.rules[key] = rules;
    this.save();
  }
}
