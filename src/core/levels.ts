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
    description: "将箱子推入目标格。",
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
    description: "推两个箱子到目标格。",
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
];
