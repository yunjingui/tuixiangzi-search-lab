const { chromium } = require("C:/Users/kaze/AppData/Local/Temp/sokoban-browser-qa/node_modules/playwright-core");
const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs/promises");

const project = "D:/AITools/sokoban-web";
const output = path.join(project, "report/.build/v2-assets");
const manifest = [];

(async () => {
  await fs.mkdir(output, { recursive: true });
  const server = spawn(process.execPath, [
    path.join(project, "node_modules/vite/bin/vite.js"),
    "preview", "--host", "127.0.0.1", "--port", "4195", "--strictPort",
  ], { cwd: project, stdio: ["ignore", "pipe", "pipe"] });
  let browser;
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Preview startup timed out")), 15000);
      server.stdout.on("data", data => {
        if (String(data).includes("4195")) { clearTimeout(timer); resolve(); }
      });
      server.stderr.on("data", data => process.stderr.write(data));
      server.on("error", reject);
      server.on("exit", code => { clearTimeout(timer); reject(new Error("Preview exited " + code)); });
    });

    browser = await chromium.launch({
      executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
      headless: true,
    });

    const page = await browser.newPage({
      viewport: { width: 1440, height: 960 },
      deviceScaleFactor: 2,
    });
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));

    await page.goto("http://127.0.0.1:4195/", { waitUntil: "networkidle" });
    await page.locator(".piece--player").waitFor();

    const shot = async (name, selector, fullPage = false) => {
      const file = path.join(output, name + ".png");
      if (selector) {
        await page.locator(selector).first().screenshot({ path: file, animations: "disabled" });
      } else {
        await page.screenshot({ path: file, fullPage, animations: "disabled" });
      }
      manifest.push({ name, file });
    };

    // 图 2: game-overview.png (1440x960 full viewport)
    await shot("game-overview", null, false);

    // 图 1a & 图 3: level-01.png & level-01-board.png
    await shot("level-01", ".board-shell");
    await shot("level-01-board", ".board-shell");

    // 图 1b: level-02.png
    await page.locator(".level-tab").nth(1).click();
    await page.waitForTimeout(150);
    await shot("level-02", ".board-shell");

    // 图 1c: level-03.png
    await page.locator(".level-tab").nth(2).click();
    await page.waitForTimeout(150);
    await shot("level-03", ".board-shell");

    // 图 5: bfs-level3-solved.png (第三关 BFS 求解完成)
    await page.locator('[data-algorithm="bfs"]').click();
    await page.locator("#solve").click();
    await page.waitForFunction(() => document.querySelector("#stat-path").textContent === "26 步");
    await page.locator("#motion-end").click();
    await page.waitForTimeout(150);
    await shot("bfs-level3-solved", ".workspace");

    // 图 6: iddfs-level3-limit.png (第三关 IDDFS 200K 达限)
    await page.locator("#restart").click();
    await page.waitForTimeout(100);
    await page.locator("#optimal").click();
    await page.locator("#retry-optimal").waitFor({ state: "visible" });
    await page.waitForTimeout(150);
    await shot("iddfs-level3-limit", ".workspace");

    // 图 4: dfs-trace-retreat.png (第一关随机回溯 -> 观察搜索 -> 停在撤回分支)
    await page.locator("#restart").click();
    await page.locator(".level-tab").nth(0).click();
    await page.locator('[data-algorithm="dfs"]').click();
    await page.locator("#search-trace").click();
    await page.locator("#motion-controls").waitFor({ state: "visible" });
    let foundRetreat = false;
    for (let i = 0; i < 300; i++) {
      const desc = await page.locator("#motion-description").textContent();
      if (desc && desc.includes("撤回分支")) {
        foundRetreat = true;
        break;
      }
      if (await page.locator("#motion-next").isDisabled()) break;
      await page.locator("#motion-next").click();
    }
    if (!foundRetreat) throw new Error("DFS trace did not hit 撤回分支");
    await page.waitForTimeout(150);
    await shot("dfs-trace-retreat", ".workspace");

    // 图 7a: clear-manual-card.png (第一关手动走 left -> 撤销 -> right -> up -> left -> left)
    await page.locator("#cancel").click();
    await page.locator("#restart").click();
    await page.waitForTimeout(100);
    await page.locator('[data-move="left"]').click();
    await page.locator("#undo").click();
    await page.locator('[data-move="right"]').click();
    await page.locator('[data-move="up"]').click();
    await page.locator('[data-move="left"]').click();
    await page.locator('[data-move="left"]').click();
    await page.locator("#clear-summary").waitFor({ state: "visible" });
    await page.waitForTimeout(200);
    await shot("clear-manual-card", "#clear-summary");

    // 解第二关以便实验对比页有丰富数据，然后截取图 7b: lab-summary-page.png
    await page.locator(".level-tab").nth(1).click();
    await page.locator('[data-algorithm="bfs"]').click();
    await page.locator("#solve").click();
    await page.waitForFunction(() => document.querySelector("#stat-path").textContent === "12 步");
    await page.locator("#nav-lab").click();
    await page.locator("#benchmark-results").waitFor({ state: "visible" });
    await page.waitForTimeout(250);
    await shot("lab-summary-page", "#experiment-page .experiment-chart");

    // 图 8: random-level-mini.png
    await page.locator("#nav-game").click();
    await page.locator(".level-tab").nth(3).click();
    await page.waitForTimeout(150);
    await shot("random-level-mini", ".board-shell");

    if (errors.length) throw new Error(errors.join("\n"));
    await fs.writeFile(path.join(output, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
    console.log("Captured", manifest.length, "screenshots successfully.");
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
