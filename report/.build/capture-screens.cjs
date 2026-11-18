const { chromium } = require("C:/Users/kaze/AppData/Local/Temp/sokoban-browser-qa/node_modules/playwright-core");
const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs/promises");

const project = "D:/AITools/sokoban-web";
const output = path.join(project, "report/.build/assets");
const manifest = [];

(async () => {
  await fs.mkdir(output, { recursive: true });
  const server = spawn(process.execPath, [
    path.join(project, "node_modules/vite/bin/vite.js"),
    "preview", "--host", "127.0.0.1", "--port", "4193", "--strictPort",
  ], { cwd: project, stdio: ["ignore", "pipe", "pipe"] });
  let browser;
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Preview startup timed out")), 12000);
      server.stdout.on("data", data => {
        if (String(data).includes("4193")) { clearTimeout(timer); resolve(); }
      });
      server.stderr.on("data", data => process.stderr.write(data));
      server.on("error", reject);
      server.on("exit", code => { clearTimeout(timer); reject(new Error("Preview exited " + code)); });
    });
    browser = await chromium.launch({
      executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
      headless: true,
    });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1050 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));
    await page.goto("http://127.0.0.1:4193/", { waitUntil: "networkidle" });
    await page.locator(".piece--player").waitFor();

    const shot = async (name, selector, state) => {
      const file = path.join(output, name + ".png");
      if (selector) await page.locator(selector).screenshot({ path: file, animations: "disabled" });
      else await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
      manifest.push({ name, file, state, stats: {
        moves: await page.locator("#game-moves").textContent(),
        expanded: await page.locator("#stat-expanded").textContent(),
        description: await page.locator("#motion-description").textContent(),
      } });
    };
    await shot("game-first", null, "First level at its initial state, default random backtracking selected.");
    await shot("first-board", ".board-shell", "First level initial board alone.");
    await page.locator(".level-tab").nth(2).click();
    await shot("game-third", null, "Third built-in level at initial state. No solver result or replay active.");
    await shot("game", null, "Third level initial game view.");
    await shot("cover-board", ".board-shell", "Third level board shell alone, actual game content for cover.");
    await shot("board-third", ".board-panel", "Third-level board and controls at initial state.");
    await page.locator("#optimal").click();
    await page.locator("#retry-optimal").waitFor();
    await shot("third-budget", ".workspace", "Third level IDDFS completed default budget and reports expansion-limit, 200000 expansions, depth 24, retry button available.");
    await shot("limit", ".lab-panel", "Third-level IDDFS budget feedback and retry button.");
    await page.locator("#retry-optimal").click();
    await page.waitForFunction(() => document.querySelector("#stat-path").textContent === "26 步");
    await page.locator("#motion-end").click();
    await shot("third-optimal-win", ".workspace", "Third IDDFS higher-budget retry returned 26-step solution, final frame shows all three boxes on goals.");
    await page.locator("#restart").click();
    await page.locator(".level-tab").nth(0).click();
    await page.locator('[data-algorithm="bfs"]').click();
    await page.locator("#search-trace").click();
    await page.locator("#motion-controls").waitFor();
    for (let i = 0; i < 30; i++) {
      const desc = await page.locator("#motion-description").textContent();
      if (desc.includes("深度 2")) break;
      await page.locator("#motion-next").click();
    }
    await shot("bfs-trace", ".workspace", "BFS first-level trace, expanded state at depth 2, each trace frame is a whole player-and-box configuration.");
    await shot("bfs-trace-controls", ".lab-panel", "BFS actual trace controls and measured stats.");
    await page.locator("#cancel").click();
    await page.locator('[data-algorithm="dfs"]').click();
    await page.locator("#search-trace").click();
    await page.locator("#motion-controls").waitFor();
    for (let i = 0; i < 200; i++) {
      const desc = await page.locator("#motion-description").textContent();
      if (desc.includes("进入局面") && /深度 [4-9]/.test(desc)) break;
      if (await page.locator("#motion-next").isDisabled()) break;
      await page.locator("#motion-next").click();
    }
    await shot("dfs-enter", ".workspace", "Random DFS first-level trace while entering a deeper branch.");
    for (let i = 0; i < 240; i++) {
      const desc = await page.locator("#motion-description").textContent();
      if (desc.includes("撤回分支")) break;
      if (await page.locator("#motion-next").isDisabled()) break;
      await page.locator("#motion-next").click();
    }
    const retreat = await page.locator("#motion-description").textContent();
    if (!retreat.includes("撤回分支")) throw new Error("Random trace did not expose a retreat frame.");
    await shot("dfs-retreat", ".workspace", "Random DFS retreat trace restores its parent configuration, random result in screenshot is one live run.");
    await shot("dfs-trace", ".workspace", "Random DFS actual retreat trace on first level.");
    await page.locator("#cancel").click();
    await page.locator(".level-tab").nth(3).click();
    await shot("random-one-box", ".workspace", "Generated 7x7 single-box puzzle after BFS solvability validation.");
    await shot("random-board", ".board-panel", "One generated level board and regenerate control.");
    await shot("random", ".board-panel", "Single-box random playable level after validation.");
    await page.locator(".level-tab").nth(1).click();
    await page.locator("#compare").click();
    await page.waitForFunction(() =>
      document.querySelectorAll(".comparison-card").length === 3 &&
      document.querySelectorAll(".experiment-table tbody tr").length === 9);
    await shot("live-comparison", ".live-experiment", "Second-level live comparison between BFS, random DFS and IDDFS on identical initial state.");
    await shot("benchmark-table", ".experiment-chart:last-child", "Static 63-run benchmark table with nine groups and fixed seeded DFS.");
    await shot("comparison-page", null, "Experiment page with live current-state comparison and static 63-run benchmark.");
    if (errors.length) throw new Error(errors.join("\n"));
    await fs.writeFile(path.join(output, "capture-manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
    console.log(JSON.stringify(manifest.map(({name, file, state})=>({name,file,state})), null, 2));
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
