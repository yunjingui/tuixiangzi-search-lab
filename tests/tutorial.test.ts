import assert from "node:assert/strict";
import { test } from "node:test";
import { LEVELS } from "../src/core/levels.ts";
import { TUTORIAL_LEVEL, TutorialSession } from "../src/core/tutorial.ts";

test("DFS guided micro-level teaches fixed order, deduplication, backtracking and winning in 5 moves", () => {
  const session = new TutorialSession(TUTORIAL_LEVEL.board, TUTORIAL_LEVEL.board.initial, "dfs", true);
  let snap = session.snapshot();
  assert.equal(snap.phase, "dfs-pick");
  assert.equal(snap.graph.nodes.length, 1);

  // Skipping "up" to press "down" triggers gentle order hint without moving
  snap = session.handleDirection("down");
  assert.equal(snap.phase, "dfs-pick");
  assert.equal(snap.feedback.tone, "hint");
  assert.equal(snap.stepCount, 0);

  // Step 1: pick "up" -> enters dead-end #1 and triggers backtrack task
  snap = session.handleDirection("up");
  assert.equal(snap.phase, "dfs-backtrack");
  assert.equal(snap.activeNodeId, 1);
  assert.equal(snap.frontierSize, 2);
  assert.equal(snap.boxMovedNotice, false);
  // Floor stamps should mark #0 as in-stack and #1 as current stack top
  assert.ok(snap.tileMarks.some((m) => m.nodeId === 0 && m.status === "in-stack"));
  assert.ok(snap.tileMarks.some((m) => m.nodeId === 1 && m.status === "current"));

  // Step 2: player pops stack to backtrack back to #0
  snap = session.handleBacktrack();
  assert.equal(snap.phase, "dfs-pick");
  assert.equal(snap.activeNodeId, 0);
  assert.equal(snap.frontierSize, 1);
  assert.ok(snap.graph.edges.some((e) => e.kind === "backtrack"));
  // #1 should now carry the "popped" (刚回溯) floor stamp while #0 is current again
  assert.ok(snap.tileMarks.some((m) => m.nodeId === 1 && m.status === "popped"));
  assert.ok(snap.tileMarks.some((m) => m.nodeId === 0 && m.status === "current"));

  // Steps 3-5: down -> down -> right (push box onto goal) -> won!
  snap = session.handleDirection("down");
  assert.equal(snap.phase, "dfs-pick");
  // Trying to go back up to visited #0 is caught with visited feedback
  const visitedAttempt = session.handleDirection("up");
  assert.equal(visitedAttempt.feedback.tone, "hint");
  assert.equal(visitedAttempt.activeNodeId, snap.activeNodeId);

  snap = session.handleDirection("down");
  assert.equal(snap.phase, "dfs-pick");
  snap = session.handleDirection("right");
  assert.equal(snap.phase, "won");
  assert.equal(snap.depth, 3);
  assert.equal(snap.boxMovedNotice, true);
  // After pushing the box to a new box configuration, floor marks reset to the winning node
  assert.equal(snap.tileMarks.length, 1);
  assert.equal(snap.tileMarks[0].status, "solved");
});

test("BFS guided micro-level teaches enqueuing all neighbors, FIFO dequeue and optimal victory", () => {
  const session = new TutorialSession(TUTORIAL_LEVEL.board, TUTORIAL_LEVEL.board.initial, "bfs", true);
  let snap = session.snapshot();
  assert.equal(snap.phase, "bfs-enqueue");
  assert.deepEqual(snap.pendingBfsDirections, ["up", "down", "right"]);

  // Enqueue all 3 neighbors of #0
  session.handleDirection("up");
  session.handleDirection("down");
  snap = session.handleDirection("right");
  assert.equal(snap.phase, "bfs-dequeue");
  assert.equal(snap.expectedDequeueId, 1);
  // Floor stamps in bfs-dequeue should mark #1..#3 as clickable queued tiles with #1 as expected front
  const frontMark = snap.tileMarks.find((m) => m.nodeId === 1);
  assert.ok(frontMark && frontMark.status === "queued" && frontMark.clickableDequeue && frontMark.isExpectedFront);
  const laterMark = snap.tileMarks.find((m) => m.nodeId === 3);
  assert.ok(laterMark && laterMark.status === "queued" && laterMark.clickableDequeue && !laterMark.isExpectedFront);

  // Clicking non-front node #3 is gently rejected (FIFO rule)
  const wrongDequeue = session.handleDequeue(3);
  assert.equal(wrongDequeue.phase, "bfs-dequeue");
  assert.equal(wrongDequeue.feedback.tone, "warning");
  assert.equal(wrongDequeue.expectedDequeueId, 1);

  // Dequeue #1 (dead end, no new neighbors -> stays in bfs-dequeue for #2)
  snap = session.handleDequeue(1);
  assert.equal(snap.phase, "bfs-dequeue");
  assert.equal(snap.expectedDequeueId, 2);

  // Dequeue #2 -> enqueue down (#4)
  snap = session.handleDequeue(2);
  assert.equal(snap.phase, "bfs-enqueue");
  snap = session.handleDirection("down");
  assert.equal(snap.phase, "bfs-dequeue");

  // Dequeue #3 -> enqueue right (#5)
  snap = session.handleDequeue(3);
  snap = session.handleDirection("right");
  assert.equal(snap.phase, "bfs-dequeue");

  // Dequeue #4 -> enqueue right (push onto goal #6)
  snap = session.handleDequeue(4);
  snap = session.handleDirection("right");
  assert.equal(snap.phase, "bfs-dequeue");

  // Dequeue #5 -> enqueue up (#7) and down (#8)
  snap = session.handleDequeue(5);
  session.handleDirection("up");
  snap = session.handleDirection("down");
  assert.equal(snap.phase, "bfs-dequeue");
  assert.equal(snap.expectedDequeueId, 6);

  // Dequeue #6 -> WIN at layer 3!
  snap = session.handleDequeue(6);
  assert.equal(snap.phase, "won");
  assert.equal(snap.depth, 3);
});

test("real-level tutorial supports guided start and smooth transition to free practice", () => {
  const board = LEVELS[0].board;
  const session = new TutorialSession(board, board.initial, "dfs", false);
  let snap = session.snapshot();
  assert.equal(snap.isGuidedMap, false);
  assert.equal(snap.canTakeOver, true);

  snap = session.enableFreePractice();
  assert.equal(snap.phase, "dfs-free");
  // In free practice, player can immediately push box in any legal direction (e.g. right -> up -> left -> left)
  session.handleDirection("right");
  session.handleDirection("up");
  session.handleDirection("left");
  snap = session.handleDirection("left");
  assert.equal(snap.phase, "won");
  assert.equal(snap.depth, 4);
});
