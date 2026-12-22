import assert from "node:assert/strict";
import { test } from "node:test";
import { LEVELS } from "../src/core/levels.ts";
import {
  DIRECTIONS, isWon, move, parseBoard, replay, stateKey, type Board, type State,
} from "../src/core/model.ts";
import { solve, type Algorithm } from "../src/core/search.ts";

const strategies: Algorithm[] = ["bfs", "dfs"];

function solvedIn(board: Board, algorithm: Algorithm, steps: number, start: State = board.initial) {
  const result = solve(board, start, algorithm, { traceLimit: 0 });
  assert.equal(result.status, "solved");
  assert.equal(result.path.length, steps);
  assert.equal(result.traceTotal, 0);
  assert.deepEqual(result.trace, []);
  const end = replay(board, start, result.path).at(-1)!;
  assert.equal(end.moves, steps);
  assert.equal(isWon(board, end.state), true);
}

test("parses the original maps without conflating walls, goals and outside space", () => {
  assert.deepEqual(LEVELS.map(({ board }) => [board.width, board.height, board.goals.length]), [
    [6, 6, 1], [8, 7, 2],
  ]);
  const irregular = parseBoard(["  #####", "  #@$.#", "  #####", ""]);
  assert.equal(irregular.terrain[0], "void");
  assert.equal(irregular.terrain[7], "void");
  assert.equal(irregular.terrain[10], "floor");
  assert.equal(irregular.terrain[12], "goal");
  assert.equal(move(irregular, irregular.initial, "left"), null);
  assert.equal(isWon(irregular, move(irregular, irregular.initial, "right")!.state), true);
});

test("validates symbols, player count and matching box and goal counts", () => {
  assert.throws(() => parseBoard([]), /地图不能为空/);
  assert.throws(() => parseBoard(["###", "# #", "###"]), /缺少玩家/);
  assert.throws(() => parseBoard(["####", "#@@#", "####"]), /只能有一个/);
  assert.throws(() => parseBoard(["#####", "#@$ #", "#####"]), /数量必须相同/);
  assert.throws(() => parseBoard(["####", "#@?#", "####"]), /地图字符无效/);
});

test("implements pushes and walks with independent counts and immutable input state", () => {
  const board = LEVELS[0].board;
  const snapshot = structuredClone(board.initial);
  const frames = replay(board, board.initial, ["right", "up", "left", "left"]);
  assert.deepEqual(frames.map((frame) => [frame.moves, frame.pushes]), [
    [0, 0], [1, 0], [2, 0], [3, 1], [4, 2],
  ]);
  assert.equal(isWon(board, frames.at(-1)!.state), true);
  assert.deepEqual(board.initial, snapshot);
  const compact = parseBoard(["######", "#@$$.#", "###.##", "######"]);
  assert.equal(move(compact, compact.initial, "right"), null);
  assert.throws(() => replay(compact, compact.initial, ["right"]), /第 1 步无法执行/);
  const edge = parseBoard(["@#", "##"]);
  assert.equal(move(edge, edge.initial, "left"), null);
});

test("state identity includes player location and keeps boxes in row-major order", () => {
  const board = parseBoard(["#######", "#     #", "# @$ .#", "# $.  #", "#######"]);
  assert.equal(move(board, board.initial, "down"), null);
  const walking = move(board, board.initial, "left")!;
  assert.notEqual(stateKey(walking.state), stateKey(board.initial));
  assert.equal(walking.state.boxes, board.initial.boxes);
  const pushed = move(board, board.initial, "right")!;
  assert.equal(pushed.pushed, true);
  assert.deepEqual(pushed.state.boxes, [...pushed.state.boxes].sort((a, b) => a - b));
});

test("BFS solves all original maps in the known minimum number of moves", () => {
  for (const [index, expected] of [4, 12].entries()) {
    solvedIn(LEVELS[index].board, "bfs", expected);
  }
});

test("deterministic DFS solves all original maps reproducibly in fixed direction order", () => {
  for (const [index, expected] of [34, 258].entries()) {
    solvedIn(LEVELS[index].board, "dfs", expected);
  }
});

test("classifies timed out jobs, cancellations, expansion limits and proven failure separately", () => {
  const board = LEVELS[0].board;
  const blocked = parseBoard(["######", "#$ @.#", "######"]);
  for (const algorithm of strategies) {
    assert.equal(solve(board, board.initial, algorithm, { maxTimeMs: 0 }).status, "timeout");
    assert.equal(solve(board, board.initial, algorithm, { shouldCancel: () => true }).status, "cancelled");
    assert.equal(solve(board, board.initial, algorithm, { maxExpanded: 0 }).status, "expansion-limit");
    assert.equal(solve(blocked, blocked.initial, algorithm).status, "unsolvable");
  }
});

test("handles an already solved map with zero expanded-state budget", () => {
  const board = parseBoard(["#####", "#@* #", "#####"]);
  for (const algorithm of strategies) {
    const result = solve(board, board.initial, algorithm, { maxExpanded: 0 });
    assert.equal(result.status, "solved");
    assert.equal(result.path.length, 0);
    assert.equal(result.expanded, 0);
    assert.equal(result.trace.at(-1)!.kind, "solved");
  }
});

test("samples long teaching traces within their budget and retains ordered early and final events", () => {
  const board = LEVELS[1].board;
  for (const algorithm of strategies) {
    const result = solve(board, board.initial, algorithm, { traceLimit: 41 });
    assert.equal(result.status, "solved");
    assert.ok(result.trace.length <= 41);
    assert.ok(result.traceTotal > result.trace.length);
    assert.equal(result.trace[0].sequence, 1);
    assert.equal(result.trace.at(-1)!.sequence, result.traceTotal);
    assert.equal(result.trace.at(-1)!.kind, "solved");
    assert.ok(result.trace.every((event, index) => index === 0 || event.sequence > result.trace[index - 1].sequence));
    assert.ok(result.peakFrontier > 0 && result.peakRetained >= result.peakFrontier);
  }
  const bfs = solve(LEVELS[0].board, LEVELS[0].board.initial, "bfs");
  assert.ok(bfs.trace.every((event, index) => index === 0 || event.depth >= bfs.trace[index - 1].depth));
  assert.equal(bfs.trace.length, bfs.traceTotal);
  const firstBfs = bfs.trace[0];
  assert.equal(firstBfs.checks.length, 4);
  assert.ok(firstBfs.whatNext.length > 0 && firstBfs.whyReason.length > 0);
  assert.ok(firstBfs.pseudoLines.length > 0);
});

test("BFS and DFS agree on solvability over a deterministic sample of live positions", () => {
  const board = LEVELS[0].board;
  let seed = 19;
  let state = board.initial;
  for (let trial = 0; trial < 35; trial++) {
    seed = (seed * 48271) % 2147483647;
    const direction = DIRECTIONS[seed % DIRECTIONS.length];
    state = move(board, state, direction)?.state ?? state;
    const options = { traceLimit: 0 };
    const a = solve(board, state, "bfs", options);
    const b = solve(board, state, "dfs", options);
    assert.equal(a.status, b.status);
    if (a.status === "solved") assert.ok(b.path.length >= a.path.length);
    if (isWon(board, state) || a.status === "unsolvable") state = board.initial;
  }
});
