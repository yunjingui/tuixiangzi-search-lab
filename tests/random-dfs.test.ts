import assert from "node:assert/strict";
import { test } from "node:test";
import { LEVELS } from "../src/core/levels.ts";
import { isWon, parseBoard, replay } from "../src/core/model.ts";
import { solve, type SearchProgress } from "../src/core/search.ts";

test("randomized backtracking returns its first valid route, with reproducible differences by seed", () => {
  const board = LEVELS[0].board;
  const first = solve(board, board.initial, "dfs", { seed: 1 });
  const again = solve(board, board.initial, "dfs", { seed: 1 });
  const different = solve(board, board.initial, "dfs", { seed: 2 });
  const shortest = solve(board, board.initial, "bfs");
  assert.equal(first.status, "solved");
  assert.equal(different.status, "solved");
  assert.deepEqual(first.path, again.path);
  assert.deepEqual(first.trace, again.trace);
  assert.notDeepEqual(first.path, different.path);
  assert.ok(first.path.length > shortest.path.length);
  for (const result of [first, different]) {
    assert.ok(isWon(board, replay(board, board.initial, result.path).at(-1)!.state));
    assert.equal(result.trace.at(-1)!.kind, "solved");
    assert.equal(result.trace.at(-1)!.depth, result.path.length);
    assert.ok(result.trace.every((event) => event.limit === null));
  }
});

test("a failed randomized branch restores its parent in the search replay", () => {
  const board = parseBoard(["#######", "#$ @ .#", "#######"]);
  const result = solve(board, board.initial, "dfs", { seed: 3, traceLimit: 100 });
  assert.equal(result.status, "unsolvable");
  assert.equal(result.expanded, 4);
  assert.equal(result.peakRetained, 4);
  const parent = result.trace.at(-1)!;
  assert.equal(parent.kind, "retreat");
  assert.equal(parent.depth, 0);
  assert.deepEqual(parent.state, board.initial);
  assert.ok(result.generated > result.expanded);
});

test("ordinary backtracking can solve level three beyond the iterative-deepening depth bound", () => {
  const board = LEVELS[2].board;
  const result = solve(board, board.initial, "dfs", { seed: 5, maxDepth: 0, traceLimit: 32, maxTimeMs: 20_000 });
  assert.equal(result.status, "solved");
  assert.ok(result.path.length > 100);
  assert.ok(isWon(board, replay(board, board.initial, result.path).at(-1)!.state));
  assert.ok(result.traceTotal > result.trace.length);
  assert.ok(result.trace.length <= 32);
  assert.equal(result.trace.at(-1)!.kind, "solved");
  assert.equal(result.trace.at(-1)!.sequence, result.traceTotal);
  assert.ok(result.peakRetained >= result.peakFrontier);
});

test("ordinary backtracking distinguishes resource boundaries and reports its final work", () => {
  const board = LEVELS[2].board;
  let progress: SearchProgress | undefined;
  const result = solve(board, board.initial, "dfs", {
    seed: 7,
    maxExpanded: 10,
    onProgress: (snapshot) => { progress = snapshot; },
  });
  assert.equal(result.status, "expansion-limit");
  assert.equal(result.expanded, 10);
  assert.equal(progress?.expanded, 10);
  assert.deepEqual(result.path, []);
  assert.equal(solve(board, board.initial, "dfs", { maxTimeMs: 0 }).status, "timeout");
  assert.equal(solve(board, board.initial, "dfs", { shouldCancel: () => true }).status, "cancelled");
  assert.throws(() => solve(board, board.initial, "dfs", { seed: 1.5 }), /随机种子/);
  const done = parseBoard(["#####", "#@* #", "#####"]);
  const solved = solve(done, done.initial, "dfs", { maxExpanded: 0 });
  assert.equal(solved.status, "solved");
  assert.deepEqual(solved.path, []);
});
