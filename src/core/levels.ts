import { parseBoard, type Board } from "./model.ts";

export interface Level {
  id: string;
  name: string;
  description: string;
  difficulty: string;
  board: Board;
}

export const LEVELS: readonly Level[] = [
  {
    id: "first-delivery",
    name: "初入仓库",
    description: "绕到箱子右侧，把它推向目标格。",
    difficulty: "入门",
    board: parseBoard([
      "######",
      "#    #",
      "#. $ #",
      "#  @ #",
      "#    #",
      "######",
    ]),
  },
  {
    id: "crossing-aisles",
    name: "交叉通道",
    description: "先留出站位，再把两个箱子分别推到目标格。",
    difficulty: "进阶",
    board: parseBoard([
      "########",
      "#      #",
      "# . #  #",
      "# $$   #",
      "#    . #",
      "#  @   #",
      "########",
    ]),
  },
  {
    id: "storage-labyrinth",
    name: "回廊仓区",
    description: "在隔墙之间调度三个箱子，避开没有目标的墙角。",
    difficulty: "挑战",
    board: parseBoard([
      "#########",
      "# .     #",
      "#   # . #",
      "# $$#   #",
      "##      #",
      "#  #$   #",
      "# .  @  #",
      "#########",
    ]),
  },
];
