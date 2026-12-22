import assert from "node:assert/strict";
import { test } from "node:test";
import { QUEST_MAPS } from "../src/quest/levels.ts";
import { BfsStepper, DfsStepper, bfsLayers, mazeSpace, runToEnd, sokobanSpace } from "../src/quest/core/engine.ts";
import { Explorer } from "../src/quest/core/explorer.ts";
import { cellDistances, deadSquares, diagnoseMoveBlock, explainDeadlock, openCells, parseQuestMap } from "../src/quest/core/maps.ts";
import { Ripple } from "../src/quest/core/ripple.ts";

test("all quest maps parse cleanly and are connected and solvable", () => {
  for (const [id, def] of Object.entries(QUEST_MAPS)) {
    const qm = parseQuestMap(def.rows);
    const b = qm.board;
    assert.ok(b.width > 0 && b.height > 0, `${id} has valid dimensions`);
    if (b.initial.boxes.length === 0) {
      const dist = cellDistances(b, b.initial.player);
      assert.equal(dist.size, openCells(b).length, `${id} maze should be connected`);
      if (qm.target !== null) assert.ok(dist.has(qm.target), `${id} target reachable`);
      for (const s of qm.shards) assert.ok(dist.has(s), `${id} shard reachable`);
    } else {
      const sp = sokobanSpace(b, b.initial, deadSquares(b));
      const layers = bfsLayers(sp);
      assert.ok(layers.goalDepth !== null && layers.goalDepth > 0, `${id} sokoban should be solvable`);
    }
  }
});

test("Explorer tracks stack, backtracking, visited dedup and Sokoban state restoration", () => {
  const qm = parseQuestMap(QUEST_MAPS.s14.rows);
  const dead = deadSquares(qm.board);
  const sp = sokobanSpace(qm.board, qm.board.initial, dead);
  const exp = new Explorer(sp);

  const initialBox = exp.top().state.boxes[0];
  // Push box up into a dead corner: from (3,3) left -> (2,3) -> up pushes box from (2,2) to (2,1) which is dead
  assert.equal(exp.tryMove("left").kind, "enter");
  const pushRes = exp.tryMove("up");
  assert.equal(pushRes.kind, "enter");
  assert.equal(pushRes.pushed, true);
  assert.equal(exp.isDeadState(), true);
  assert.notEqual(exp.top().state.boxes[0], initialBox);

  // Rewind restores BOTH player and box positions!
  const back = exp.rewind();
  assert.ok(back !== null);
  assert.equal(exp.isDeadState(), false);
  assert.equal(exp.top().state.boxes[0], initialBox);
  assert.equal(exp.stack.length, 2);
});

test("Ripple enforces layer distances, detects skipping closer layers, and supports undo", () => {
  const qm = parseQuestMap(QUEST_MAPS.m22.rows);
  const sp = mazeSpace(qm.board, qm.board.initial.player, qm.target!);
  const rip = new Ripple(sp);

  // Expand layer 0
  const r0 = rip.expand(rip.queue[0])!;
  assert.equal(r0.wasFront, true);
  assert.equal(r0.skippedCloser, false);
  assert.equal(r0.discovered.length, 2);

  // Expand first layer-1 node -> discovers a layer-2 node
  const r1 = rip.expand(rip.queue[0])!;
  assert.equal(r1.skippedCloser, false);

  // Now queue has [remaining layer-1, new layer-2]. Expanding the layer-2 node first triggers skippedCloser!
  const layer2Key = rip.waiting().find((n) => n.depth === 2)!.key;
  const skipped = rip.expand(layer2Key)!;
  assert.equal(skipped.skippedCloser, true);
  assert.equal(rip.outOfOrder, 1);

  // Undo restores clean state
  assert.equal(rip.undo(), true);
  assert.equal(rip.outOfOrder, 0);
});

test("Chapter 3 duel arenas demonstrate distinct DFS vs BFS strengths", () => {
  const runMaze = (id: "d1" | "d2" | "d3") => {
    const qm = parseQuestMap(QUEST_MAPS[id].rows);
    const sp = mazeSpace(qm.board, qm.board.initial.player, qm.target!);
    return {
      dfs: runToEnd(new DfsStepper(sp)).metrics(),
      bfs: runToEnd(new BfsStepper(sp)).metrics(),
    };
  };

  // d1: BFS much faster when target is nearby
  const d1 = runMaze("d1");
  assert.ok(d1.bfs.explored < d1.dfs.explored);
  assert.equal(d1.bfs.pathLength, 2);

  // d2: DFS much faster & smaller exploration in a deep shaft above wide open floor
  const d2 = runMaze("d2");
  assert.ok(d2.dfs.explored < d2.bfs.explored);
  assert.ok(d2.dfs.steps < d2.bfs.steps);

  // d3: DFS finds goal FIRST, but with a LONGER path than BFS!
  const d3 = runMaze("d3");
  assert.ok(d3.dfs.steps < d3.bfs.steps, "DFS reaches goal in fewer steps on d3");
  assert.ok(d3.bfs.pathLength! < d3.dfs.pathLength!, "BFS finds a strictly shorter path on d3");

  // d4: Real Sokoban duel — BFS optimal 4 moves vs DFS detour
  const qm4 = parseQuestMap(QUEST_MAPS.d4.rows);
  const sp4 = sokobanSpace(qm4.board, qm4.board.initial, deadSquares(qm4.board));
  const d4Dfs = runToEnd(new DfsStepper(sp4)).metrics();
  const d4Bfs = runToEnd(new BfsStepper(sp4)).metrics();
  assert.equal(d4Bfs.pathLength, 4);
  assert.ok(d4Dfs.pathLength! > d4Bfs.pathLength!);
});

test("explainDeadlock reports clear corner and wall-edge reasons", () => {
  const qm = parseQuestMap(QUEST_MAPS.d4.rows);
  const dead = deadSquares(qm.board);
  // Top wall edge (cell 9, row 1 col 3)
  const edge = explainDeadlock(qm.board, { player: 15, boxes: [9] }, dead);
  assert.ok(edge !== null);
  assert.match(edge.title, /贴墙死边/);
  // Top-left corner (cell 7, row 1 col 1)
  const corner = explainDeadlock(qm.board, { player: 13, boxes: [7] }, dead);
  assert.ok(corner !== null);
  assert.match(corner.title, /墙角死锁/);
  // Initial safe state
  assert.equal(explainDeadlock(qm.board, qm.board.initial, dead), null);
});

test("diagnoseMoveBlock distinguishes wall, box-wall, two-boxes, and legal moves", () => {
  const qm = parseQuestMap(QUEST_MAPS.d4.rows); // 6x6 Level 1
  // Legal move from initial (player=21, box=15) -> right is legal
  assert.equal(diagnoseMoveBlock(qm.board, qm.board.initial, "right"), null);
  // Hitting bottom wall directly: player=27 (row 4, col 3) moving down -> wall (row 5, col 3)
  const hitWall = diagnoseMoveBlock(qm.board, { player: 27, boxes: [15] }, "down");
  assert.equal(hitWall?.kind, "wall");
  assert.match(hitWall!.detail, /碰到墙壁了/);
  // Pushing a box directly into wall: player=15, box=9 (row 1, col 3) moving up -> cell 3 is wall
  const hitBoxWall = diagnoseMoveBlock(qm.board, { player: 15, boxes: [9] }, "up");
  assert.equal(hitBoxWall?.kind, "box-wall");
  assert.match(hitBoxWall!.detail, /推箱子直接撞墙了/);
  // Trying to push two adjacent boxes at once: player=16, boxes=[14, 15] moving left -> two-boxes
  const hitTwo = diagnoseMoveBlock(qm.board, { player: 16, boxes: [14, 15] }, "left");
  assert.equal(hitTwo?.kind, "two-boxes");
  assert.match(hitTwo!.detail, /一次推了两个箱子/);
});
