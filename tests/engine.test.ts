import assert from "node:assert/strict";
import { test } from "node:test";
import { LEVELS } from "../src/core/levels.ts";
import {
  DIRECTIONS, isWon, move, parseBoard, replay, stateKey, type Board, type State,
} from "../src/core/model.ts";
import { solve, type Algorithm } from "../src/core/search.ts";

const strategies: Algorithm[] = ["bfs", "iddfs"];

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
    [6, 6, 1], [8, 7, 2], [9, 8, 3],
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
  for (const [index, expected] of [4, 12, 26].entries()) {
    solvedIn(LEVELS[index].board, "bfs", expected);
  }
});

test("iterative-deepening backtracking matches BFS on first two maps and a mid-game state", () => {
  solvedIn(LEVELS[0].board, "iddfs", 4);
  solvedIn(LEVELS[1].board, "iddfs", 12);
  const board = LEVELS[0].board;
  const current = move(board, board.initial, "right")!.state;
  for (const algorithm of strategies) solvedIn(board, algorithm, 3, current);
});

test("third map reports the shared expansion cutoff and solves with an increased budget", () => {
  const board = LEVELS[2].board;
  const limited = solve(board, board.initial, "iddfs", { maxTimeMs: 20_000, traceLimit: 0 });
  assert.equal(limited.status, "expansion-limit");
  assert.equal(limited.expanded, 200_000);
  assert.deepEqual(limited.path, []);
  const longer = solve(board, board.initial, "iddfs", {
    maxTimeMs: 20_000, maxExpanded: 400_000, traceLimit: 0,
  });
  assert.equal(longer.status, "solved");
  assert.equal(longer.path.length, 26);
  assert.equal(isWon(board, replay(board, board.initial, longer.path).at(-1)!.state), true);
});

test("classifies depth cutoffs, timed out jobs, cancellations and proven failure separately", () => {
  const board = LEVELS[0].board;
  assert.equal(solve(board, board.initial, "iddfs", { maxDepth: 3 }).status, "depth-limit");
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

test("the equivalent-depth check does not suppress a later visit reached with more remaining moves", () => {
  const board = LEVELS[1].board;
  const result = solve(board, board.initial, "iddfs", { traceLimit: 0 });
  assert.equal(result.depth, 12);
  assert.equal(result.path.length, 12);
  assert.equal(result.expanded, 4490);
});

test("samples long traces within their budget and retains ordered early and final events", () => {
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
  const backtrack = solve(board, board.initial, "iddfs");
  const rounds = backtrack.trace.filter(({ kind }) => kind === "round").map(({ limit }) => limit);
  assert.deepEqual(rounds, Array.from({ length: 13 }, (_, index) => index));
  assert.ok(backtrack.trace.some(({ kind }) => kind === "retreat"));
});

test("BFS and backtracking agree over a small deterministic sample of live positions", () => {
  const board = LEVELS[0].board;
  let seed = 19;
  let state = board.initial;
  for (let trial = 0; trial < 35; trial++) {
    seed = (seed * 48271) % 2147483647;
    const direction = DIRECTIONS[seed % DIRECTIONS.length];
    state = move(board, state, direction)?.state ?? state;
    const options = { traceLimit: 0, maxDepth: 24 };
    const a = solve(board, state, "bfs", options);
    const b = solve(board, state, "iddfs", options);
    assert.equal(a.status, b.status);
    assert.equal(a.path.length, b.path.length);
    if (isWon(board, state) || a.status === "unsolvable") state = board.initial;
  }
});
