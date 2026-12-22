import assert from "node:assert/strict";
import { test } from "node:test";
import { LEVELS } from "../src/core/levels.ts";
import { generateRandomLevel } from "../src/core/random-level.ts";
import { isWon, replay } from "../src/core/model.ts";
import { solve } from "../src/core/search.ts";

test("generates deterministic single-box layouts from an explicit seed", () => {
  const first = generateRandomLevel(42);
  assert.deepEqual(first, generateRandomLevel(42));
  assert.equal(first.id, "random-16");
  assert.equal(first.board.initial.boxes.length, 1);
  assert.equal(first.board.goals.length, 1);
  assert.equal(first.board.width, 7);
  assert.equal(first.board.height, 7);
  assert.notDeepEqual(first.board, generateRandomLevel(43).board);
  assert.equal(LEVELS.length, 2);
});

test("validates the solution and difficulty over a wide sample of generated rooms", () => {
  const layouts = new Set<string>();
  const occupancy = new Set<string>();
  for (let seed = 0; seed < 100; seed++) {
    const { board } = generateRandomLevel(seed);
    const { initial } = board;
    const result = solve(board, initial, "bfs", { traceLimit: 0 });
    assert.equal(initial.boxes.length, 1, `seed ${seed}`);
    assert.equal(board.goals.length, 1, `seed ${seed}`);
    assert.equal(isWon(board, initial), false, `seed ${seed}`);
    assert.equal(result.status, "solved", `seed ${seed}`);
    assert.ok(result.path.length >= 4 && result.path.length <= 18, `seed ${seed}: ${result.path.length}`);
    assert.ok(isWon(board, replay(board, initial, result.path).at(-1)!.state), `seed ${seed}`);
    const terrainKey = board.terrain.join(",");
    layouts.add(terrainKey);
    occupancy.add(`${terrainKey}|${initial.player}|${initial.boxes[0]}`);
  }
  assert.ok(layouts.size >= 50);
  assert.equal(occupancy.size, 100);
});

test("supports configurable 2-box and 3-box solvable random levels", () => {
  for (const boxCount of [2, 3] as const) {
    for (let seed = 1; seed <= 8; seed++) {
      const { board } = generateRandomLevel(seed * 31, boxCount);
      assert.equal(board.initial.boxes.length, boxCount, `${boxCount} boxes seed ${seed}`);
      assert.equal(board.goals.length, boxCount, `${boxCount} goals seed ${seed}`);
      assert.equal(isWon(board, board.initial), false, `${boxCount} not already won seed ${seed}`);
      const res = solve(board, board.initial, "bfs", { maxExpanded: 50_000, traceLimit: 0 });
      assert.equal(res.status, "solved", `${boxCount} solvable seed ${seed}`);
      assert.ok(isWon(board, replay(board, board.initial, res.path).at(-1)!.state));
    }
  }
});
