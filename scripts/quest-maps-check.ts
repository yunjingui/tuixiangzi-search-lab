// 开发辅助：校验探险模式地图的结构（树形 / 环路、岔路、死胡同、最短距离、推箱状态规模）。
// 运行：node --experimental-strip-types scripts/quest-maps-check.ts
import { parseQuestMap, cellNeighbors, openCells, cellDistances, deadSquares } from "../src/quest/core/maps.ts";
import { mazeSpace, sokobanSpace, DfsStepper, BfsStepper, runToEnd, bfsLayers } from "../src/quest/core/engine.ts";
import { QUEST_MAPS } from "../src/quest/levels.ts";

for (const [id, def] of Object.entries(QUEST_MAPS)) {
  const qm = parseQuestMap(def.rows);
  const b = qm.board;
  const cells = openCells(b);
  console.log(`\n=== ${id} (${b.width}x${b.height}) ===`);
  console.log(def.rows.join("\n"));
  if (b.initial.boxes.length === 0) {
    let edges = 0;
    const forks: number[] = [];
    const ends: number[] = [];
    for (const c of cells) {
      const n = cellNeighbors(b, c).length;
      edges += n;
      if (n >= 3) forks.push(c);
      if (n === 1) ends.push(c);
    }
    edges /= 2;
    const dist = cellDistances(b, b.initial.player);
    const fmt = (c: number) => `(${c % b.width},${Math.floor(c / b.width)})`;
    console.log(`cells=${cells.length} edges=${edges} ${edges === cells.length - 1 ? "TREE" : `LOOPS=${edges - cells.length + 1}`} connected=${dist.size === cells.length}`);
    console.log(`forks=${forks.map(fmt).join(" ")} ends=${ends.map(fmt).join(" ")}`);
    if (qm.target !== null) {
      console.log(`target ${fmt(qm.target)} dist=${dist.get(qm.target)}`);
      const sp = mazeSpace(b, b.initial.player, qm.target);
      const d = runToEnd(new DfsStepper(sp));
      const f = runToEnd(new BfsStepper(sp));
      console.log("DFS", JSON.stringify(d.metrics()));
      console.log("BFS", JSON.stringify(f.metrics()));
      const layers: number[] = [];
      for (const v of dist.values()) layers[v] = (layers[v] ?? 0) + 1;
      console.log("layers", layers.join(","));
    }
    if (qm.shards.length) console.log(`shards ${qm.shards.map((s) => `${fmt(s)}:${dist.get(s)}${ends.includes(s) ? "(end)" : ""}`).join(" ")}`);
  } else {
    const dead = deadSquares(b);
    const sp = sokobanSpace(b, b.initial, dead);
    const L = bfsLayers(sp);
    const fmt = (c: number) => `(${c % b.width},${Math.floor(c / b.width)})`;
    console.log(`dead squares: ${[...dead].map(fmt).join(" ")}`);
    console.log(`reachable states=${L.dist.size} optimal moves=${L.goalDepth} layers=${L.layers.join(",")}`);
    const d = runToEnd(new DfsStepper(sp));
    const f = runToEnd(new BfsStepper(sp));
    console.log("DFS", JSON.stringify(d.metrics()));
    console.log("BFS", JSON.stringify(f.metrics()));
  }
}
