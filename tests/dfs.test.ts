import assert from "node:assert/strict";
import { test } from "node:test";
import { LEVELS } from "../src/core/levels.ts";
import { isWon, parseBoard, replay } from "../src/core/model.ts";
import { solve, type SearchProgress } from "../src/core/search.ts";

test("deterministic DFS follows fixed up->down->left->right order and is fully reproducible", () => {
  const board = LEVELS[0].board;
  const first = solve(board, board.initial, "dfs");
  const again = solve(board, board.initial, "dfs");
  const shortest = solve(board, board.initial, "bfs");

  assert.equal(first.status, "solved");
  assert.deepEqual(first.path, again.path);
  assert.deepEqual(first.trace, again.trace);
  assert.equal(first.path.length, 34);
  assert.equal(first.expanded, 171);
  assert.ok(first.path.length > shortest.path.length);
  assert.equal(first.trace[0].chosenDirection, "up");
  assert.equal(first.path[0], "down");
  assert.ok(isWon(board, replay(board, board.initial, first.path).at(-1)!.state));
  assert.equal(first.trace.at(-1)!.kind, "solved");
  assert.equal(first.trace.at(-1)!.depth, first.path.length);
  assert.equal(first.trace.length, first.traceTotal);
});

test("teaching trace captures four-direction checks, backtracking and stack previews", () => {
  const board = parseBoard(["#######", "#$ @ .#", "#######"]);
  const result = solve(board, board.initial, "dfs", { traceLimit: 100 });
  assert.equal(result.status, "unsolvable");
  assert.equal(result.expanded, 4);
  assert.equal(result.peakRetained, 4);
  assert.ok(result.trace.some((event) => event.kind === "retreat"));

  const firstEnter = result.trace[0];
  assert.equal(firstEnter.kind, "enter");
  assert.equal(firstEnter.checks.length, 4);
  assert.equal(firstEnter.checks[0].outcome, "wall");
  assert.equal(firstEnter.checks[1].outcome, "wall");
  assert.equal(firstEnter.checks[2].outcome, "chosen");
  assert.equal(firstEnter.checks[3].outcome, "pending");
  assert.equal(firstEnter.chosenDirection, "left");
  assert.ok(firstEnter.frontierPreview.length >= 2);
  assert.equal(firstEnter.frontierPreview[0].id, 0);
  assert.equal(firstEnter.frontierPreview[1].id, 1);
  assert.ok(firstEnter.graph.nodes.some((n) => n.id === 0 && n.status === "current"));
  assert.ok(firstEnter.graph.nodes.some((n) => n.id === 1 && n.status === "new"));
  assert.ok(firstEnter.graph.edges.some((e) => e.from === 0 && e.to === 1 && e.kind === "new"));
  assert.ok(firstEnter.pseudoLines.includes(8));
  assert.ok(firstEnter.whatNext.length > 0 && firstEnter.whyReason.length > 0);

  const retreat = result.trace.find((event) => event.kind === "retreat")!;
  assert.ok(retreat.graph.nodes.some((n) => n.status === "popped"));
  assert.ok(retreat.graph.edges.some((e) => e.kind === "backtrack"));

  const finalEvent = result.trace.at(-1)!;
  assert.equal(finalEvent.kind, "unsolvable");
  assert.equal(finalEvent.frontierSize, 0);
  assert.ok(result.generated > result.expanded);
});

test("DFS distinguishes resource boundaries and reports its final work", () => {
  const board = LEVELS[1].board;
  let progress: SearchProgress | undefined;
  const result = solve(board, board.initial, "dfs", {
    maxExpanded: 10,
    onProgress: (snapshot) => { progress = snapshot; },
  });
  assert.equal(result.status, "expansion-limit");
  assert.equal(result.expanded, 10);
  assert.equal(progress?.expanded, 10);
  assert.deepEqual(result.path, []);
  assert.equal(solve(board, board.initial, "dfs", { maxTimeMs: 0 }).status, "timeout");
  assert.equal(solve(board, board.initial, "dfs", { shouldCancel: () => true }).status, "cancelled");

  const done = parseBoard(["#####", "#@* #", "#####"]);
  const solved = solve(done, done.initial, "dfs", { maxExpanded: 0 });
  assert.equal(solved.status, "solved");
  assert.deepEqual(solved.path, []);
  assert.equal(solved.trace.at(-1)!.kind, "solved");
});
