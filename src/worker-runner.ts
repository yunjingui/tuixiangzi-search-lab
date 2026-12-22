import { DIRECTIONS, move } from "./core/model.ts";
import type { Board, Direction, State } from "./core/model.ts";
import { solve } from "./core/search.ts";
import type { Algorithm, SearchProgress, SearchResult } from "./core/search.ts";

export type AssistBranchOutcome = "recommended" | "solvable" | "deadend" | "wall" | "blocked" | "unknown";

export interface AssistBranch {
  direction: Direction;
  pushed: boolean;
  outcome: AssistBranchOutcome;
  totalSteps: number | null;
  deltaSteps: number | null;
  expanded: number;
}

export type SearchRequest = {
  board: Board;
  start: State;
  algorithms: readonly Algorithm[];
  traceLimit: number;
  maxExpanded: number;
  maxTimeMs: number;
  assistAnalyze?: boolean;
  committedPath?: readonly Direction[];
};

export type SearchMessage =
  | { type: "progress"; algorithm: Algorithm; progress: SearchProgress }
  | { type: "started"; algorithm: Algorithm }
  | { type: "result"; result: SearchResult }
  | { type: "assist-branches"; algorithm: Algorithm; branches: AssistBranch[] }
  | { type: "done" }
  | { type: "error" };

function adjacentCell(board: Board, pos: number, dir: Direction): number {
  const x = pos % board.width;
  switch (dir) {
    case "up": return pos >= board.width ? pos - board.width : -1;
    case "down": return pos + board.width < board.width * board.height ? pos + board.width : -1;
    case "left": return x > 0 ? pos - 1 : -1;
    case "right": return x < board.width - 1 ? pos + 1 : -1;
  }
}

function analyzeAssistBranches(
  board: Board,
  start: State,
  algorithm: Algorithm,
  primary: SearchResult | null,
  committedPath?: readonly Direction[],
): AssistBranch[] {
  const activePath = committedPath && committedPath.length > 0
    ? committedPath
    : (primary?.status === "solved" ? primary.path : []);
  const recDir = activePath.length > 0 ? activePath[0] : null;
  const recSteps = activePath.length > 0 ? activePath.length : null;
  const isUnsolvable = !committedPath && primary?.status === "unsolvable";
  const branches: AssistBranch[] = [];

  for (const direction of DIRECTIONS) {
    const step = move(board, start, direction);
    if (!step) {
      const target = adjacentCell(board, start.player, direction);
      const isBox = target >= 0 && start.boxes.includes(target);
      branches.push({
        direction,
        pushed: isBox,
        outcome: isBox ? "blocked" : "wall",
        totalSteps: null,
        deltaSteps: null,
        expanded: 0,
      });
      continue;
    }

    if (direction === recDir && recSteps !== null) {
      branches.push({
        direction,
        pushed: step.pushed,
        outcome: "recommended",
        totalSteps: recSteps,
        deltaSteps: 0,
        expanded: primary?.expanded ?? 0,
      });
      continue;
    }

    if (isUnsolvable) {
      branches.push({
        direction,
        pushed: step.pushed,
        outcome: "deadend",
        totalSteps: null,
        deltaSteps: null,
        expanded: 0,
      });
      continue;
    }

    const sub = solve(board, step.state, algorithm, {
      maxExpanded: 35_000,
      maxTimeMs: 320,
      traceLimit: 0,
    });

    if (sub.status === "solved") {
      const total = sub.path.length + 1;
      branches.push({
        direction,
        pushed: step.pushed,
        outcome: "solvable",
        totalSteps: total,
        deltaSteps: recSteps !== null ? total - recSteps : null,
        expanded: sub.expanded,
      });
    } else if (sub.status === "unsolvable") {
      branches.push({
        direction,
        pushed: step.pushed,
        outcome: "deadend",
        totalSteps: null,
        deltaSteps: null,
        expanded: sub.expanded,
      });
    } else {
      branches.push({
        direction,
        pushed: step.pushed,
        outcome: "unknown",
        totalSteps: null,
        deltaSteps: null,
        expanded: sub.expanded,
      });
    }
  }

  return branches;
}

export function runSearchRequest(data: SearchRequest, report: (message: SearchMessage) => void): void {
  try {
    for (const algorithm of data.algorithms) {
      if (data.assistAnalyze && data.committedPath && data.committedPath.length > 0) {
        const branches = analyzeAssistBranches(data.board, data.start, algorithm, null, data.committedPath);
        report({ type: "assist-branches", algorithm, branches });
        continue;
      }
      report({ type: "started", algorithm });
      const result = solve(data.board, data.start, algorithm, {
        traceLimit: data.traceLimit,
        maxExpanded: data.maxExpanded,
        maxTimeMs: data.maxTimeMs,
        onProgress: (progress) => report({ type: "progress", algorithm, progress }),
      });
      report({ type: "result", result });
      if (data.assistAnalyze) {
        const branches = analyzeAssistBranches(data.board, data.start, algorithm, result);
        report({ type: "assist-branches", algorithm, branches });
      }
    }
    report({ type: "done" });
  } catch (error) {
    console.error(error);
    report({ type: "error" });
  }
}
