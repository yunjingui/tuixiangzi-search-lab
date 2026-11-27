const { chromium } = require("C:/Users/kaze/AppData/Local/Temp/sokoban-browser-qa/node_modules/playwright-core");
const path = require("node:path");
const fs = require("node:fs/promises");

const outDir = "D:/AITools/sokoban-web/report/.build/v2-assets";

// Helper: draw Level 1 (6x6) mini Sokoban board
function miniBoardL1(ox, oy, s, px, py, bx, by, { won = false, dead = false, badge = "" } = {}) {
  let g = `<g transform="translate(${ox},${oy})">`;
  const W = 6 * s, H = 6 * s;
  const borderColor = won ? "#2E6F5E" : dead ? "#C00000" : "#504945";
  const borderW = won || dead ? 3 : 1.5;
  g += `<rect x="-3" y="-3" width="${W + 6}" height="${H + 6}" rx="6" fill="#282828" stroke="${borderColor}" stroke-width="${borderW}"/>`;
  for (let y = 0; y < 6; y++) {
    for (let x = 0; x < 6; x++) {
      const tx = x * s, ty = y * s;
      const isWall = x === 0 || y === 0 || x === 5 || y === 5;
      if (isWall) {
        g += `<rect x="${tx + 1}" y="${ty + 1}" width="${s - 2}" height="${s - 2}" rx="2" fill="#504945" stroke="#665C54" stroke-width="0.8"/>`;
      } else {
        g += `<rect x="${tx + 0.5}" y="${ty + 0.5}" width="${s - 1}" height="${s - 1}" fill="#1D2021" stroke="#32302F" stroke-width="0.6"/>`;
      }
      if (x === 1 && y === 2) {
        g += `<circle cx="${tx + s / 2}" cy="${ty + s / 2}" r="${s * 0.28}" fill="none" stroke="#98971A" stroke-width="2"/>`;
        g += `<circle cx="${tx + s / 2}" cy="${ty + s / 2}" r="${s * 0.09}" fill="#B8BB26"/>`;
      }
    }
  }
  const btx = bx * s, bty = by * s;
  const boxFill = won ? "#98971A" : dead ? "#CC241D" : "#D79921";
  const boxStroke = won ? "#B8BB26" : dead ? "#FB4934" : "#FABD2F";
  g += `<rect x="${btx + 2.5}" y="${bty + 2.5}" width="${s - 5}" height="${s - 5}" rx="3" fill="${boxFill}" stroke="${boxStroke}" stroke-width="1.5"/>`;
  if (won) {
    g += `<polyline points="${btx + s * 0.28},${bty + s * 0.52} ${btx + s * 0.45},${bty + s * 0.68} ${btx + s * 0.74},${bty + s * 0.34}" fill="none" stroke="#1D2021" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;
  } else {
    g += `<line x1="${btx + 5}" y1="${bty + s - 5}" x2="${btx + s - 5}" y2="${bty + 5}" stroke="#3C3836" stroke-width="1.3"/>`;
  }
  const ptx = px * s + s / 2, pty = py * s + s / 2;
  g += `<rect x="${ptx - s * 0.32}" y="${pty - s * 0.26}" width="${s * 0.64}" height="${s * 0.52}" rx="${s * 0.22}" fill="#EBDBB2"/>`;
  g += `<rect x="${ptx - s * 0.20}" y="${pty - s * 0.12}" width="${s * 0.40}" height="${s * 0.24}" rx="${s * 0.08}" fill="#282828"/>`;
  g += `<circle cx="${ptx - s * 0.08}" cy="${pty}" r="${s * 0.05}" fill="#FE8019"/>`;
  g += `<circle cx="${ptx + s * 0.08}" cy="${pty}" r="${s * 0.05}" fill="#FE8019"/>`;
  if (badge) {
    const bg = won ? "#2E6F5E" : dead ? "#C00000" : "#972A2A";
    g += `<rect x="-6" y="${H + 7}" width="${W + 12}" height="22" rx="11" fill="${bg}"/>`;
    g += `<text x="${W / 2}" y="${H + 22}" text-anchor="middle" fill="#FFFFFF" font-family="Microsoft YaHei" font-size="11.5" font-weight="700">${badge}</text>`;
  }
  g += `</g>`;
  return g;
}

// Helper: draw Level 2 (8x7 crossing-aisles) mini Sokoban board
const L2_ROWS = [
  "########",
  "#      #",
  "# . #  #",
  "# $$   #",
  "#    . #",
  "#  @   #",
  "########",
];
function miniBoardL2(ox, oy, s, px, py, boxes, { won = false, title = "", sub = "" } = {}) {
  let g = `<g transform="translate(${ox},${oy})">`;
  const W = 8 * s, H = 7 * s;
  const borderColor = won ? "#2E6F5E" : "#504945";
  g += `<rect x="-3" y="-3" width="${W + 6}" height="${H + 6}" rx="6" fill="#282828" stroke="${borderColor}" stroke-width="${won ? 3 : 1.5}"/>`;
  const goals = [[2, 2], [5, 4]];
  for (let y = 0; y < 7; y++) {
    for (let x = 0; x < 8; x++) {
      const tx = x * s, ty = y * s;
      const isWall = L2_ROWS[y][x] === "#";
      if (isWall) {
        g += `<rect x="${tx + 1}" y="${ty + 1}" width="${s - 2}" height="${s - 2}" rx="2" fill="#504945" stroke="#665C54" stroke-width="0.8"/>`;
      } else {
        g += `<rect x="${tx + 0.5}" y="${ty + 0.5}" width="${s - 1}" height="${s - 1}" fill="#1D2021" stroke="#32302F" stroke-width="0.6"/>`;
      }
      if (goals.some(([gx, gy]) => gx === x && gy === y)) {
        g += `<circle cx="${tx + s / 2}" cy="${ty + s / 2}" r="${s * 0.28}" fill="none" stroke="#98971A" stroke-width="2"/>`;
        g += `<circle cx="${tx + s / 2}" cy="${ty + s / 2}" r="${s * 0.09}" fill="#B8BB26"/>`;
      }
    }
  }
  for (const [bx, by] of boxes) {
    const onGoal = goals.some(([gx, gy]) => gx === bx && gy === by);
    const btx = bx * s, bty = by * s;
    g += `<rect x="${btx + 2.5}" y="${bty + 2.5}" width="${s - 5}" height="${s - 5}" rx="3" fill="${onGoal ? "#98971A" : "#D79921"}" stroke="${onGoal ? "#B8BB26" : "#FABD2F"}" stroke-width="1.5"/>`;
    if (onGoal) {
      g += `<polyline points="${btx + s * 0.28},${bty + s * 0.52} ${btx + s * 0.45},${bty + s * 0.68} ${btx + s * 0.74},${bty + s * 0.34}" fill="none" stroke="#1D2021" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;
    } else {
      g += `<line x1="${btx + 5}" y1="${bty + s - 5}" x2="${btx + s - 5}" y2="${bty + 5}" stroke="#3C3836" stroke-width="1.3"/>`;
    }
  }
  const ptx = px * s + s / 2, pty = py * s + s / 2;
  g += `<rect x="${ptx - s * 0.32}" y="${pty - s * 0.26}" width="${s * 0.64}" height="${s * 0.52}" rx="${s * 0.22}" fill="#EBDBB2"/>`;
  g += `<rect x="${ptx - s * 0.20}" y="${pty - s * 0.12}" width="${s * 0.40}" height="${s * 0.24}" rx="${s * 0.08}" fill="#282828"/>`;
  g += `<circle cx="${ptx - s * 0.08}" cy="${pty}" r="${s * 0.05}" fill="#FE8019"/>`;
  g += `<circle cx="${ptx + s * 0.08}" cy="${pty}" r="${s * 0.05}" fill="#FE8019"/>`;

  if (title) {
    const bg = won ? "#2E6F5E" : "#972A2A";
    g += `<rect x="-2" y="${H + 9}" width="${W + 4}" height="24" rx="12" fill="${bg}"/>`;
    g += `<text x="${W / 2}" y="${H + 25}" text-anchor="middle" fill="#FFFFFF" font-family="Microsoft YaHei" font-size="12" font-weight="700">${title}</text>`;
  }
  if (sub) {
    g += `<text x="${W / 2}" y="${H + 50}" text-anchor="middle" fill="#333333" font-family="Microsoft YaHei" font-size="11.5" font-weight="600">${sub}</text>`;
  }
  g += `</g>`;
  return g;
}

// 1. Backtracking (NOT equal to plain DFS!) Concept Diagram
const backtrackHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
body { margin:0; background:#FFFFFF; font-family:'Microsoft YaHei',sans-serif; }
</style></head><body>
<svg width="680" height="440" viewBox="0 0 680 440" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrBlue" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L7,3 L0,6 Z" fill="#3B6285"/></marker>
    <marker id="arrRed" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L7,3 L0,6 Z" fill="#C00000"/></marker>
    <marker id="arrGreen" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L7,3 L0,6 Z" fill="#2E6F5E"/></marker>
  </defs>
  <rect x="4" y="4" width="672" height="432" rx="14" fill="#FAFAFA" stroke="#E2DADA" stroke-width="1.5"/>
  <text x="24" y="34" font-size="15.5" font-weight="700" fill="#3B6285">回溯法核心三步：试探选择 → 约束剪枝 → 撤销恢复现场</text>

  <!-- Edges -->
  <line x1="205" y1="108" x2="122" y2="162" stroke="#3B6285" stroke-width="2.5" marker-end="url(#arrBlue)"/>
  <line x1="220" y1="110" x2="220" y2="160" stroke="#2E6F5E" stroke-width="2.5" marker-end="url(#arrGreen)"/>
  <line x1="235" y1="108" x2="318" y2="162" stroke="#BBBBBB" stroke-width="2" stroke-dasharray="5,4"/>

  <!-- Pruned subtree under Branch A -->
  <line x1="100" y1="210" x2="76" y2="262" stroke="#C00000" stroke-width="2" stroke-dasharray="4,3"/>
  <line x1="118" y1="210" x2="142" y2="262" stroke="#CCCCCC" stroke-width="1.8" stroke-dasharray="4,3"/>
  <!-- Red cross over pruned branch -->
  <line x1="62" y1="250" x2="90" y2="274" stroke="#C00000" stroke-width="3"/>
  <line x1="90" y1="250" x2="62" y2="274" stroke="#C00000" stroke-width="3"/>

  <!-- Backtrack curved arrow from A back to Root -->
  <path d="M 136 172 Q 168 134 198 102" fill="none" stroke="#C00000" stroke-width="2.4" stroke-dasharray="5,3" marker-end="url(#arrRed)"/>
  <text x="114" y="124" font-size="11.5" font-weight="700" fill="#C00000">撤销回退!</text>

  <!-- B -> B1 -> Goal -->
  <line x1="220" y1="210" x2="220" y2="262" stroke="#2E6F5E" stroke-width="2.5" marker-end="url(#arrGreen)"/>
  <line x1="220" y1="312" x2="220" y2="338" stroke="#2E6F5E" stroke-width="2.5" marker-end="url(#arrGreen)"/>

  <!-- Nodes -->
  <g font-family="Microsoft YaHei" text-anchor="middle">
    <circle cx="220" cy="86" r="24" fill="#3B6285"/>
    <text x="220" y="91" fill="#FFF" font-size="13.5" font-weight="700">起点</text>

    <!-- Branch A pruned -->
    <circle cx="110" cy="186" r="24" fill="#FDE8E8" stroke="#C00000" stroke-width="2.2"/>
    <text x="110" y="184" fill="#C00000" font-size="11.5" font-weight="700">不满足</text>
    <text x="110" y="198" fill="#C00000" font-size="11.5" font-weight="700">约束✖</text>
    <text x="108" y="294" fill="#C00000" font-size="11.5" font-weight="700">整棵子树直接剪枝！</text>
    <text x="108" y="311" fill="#888" font-size="10.5">（不再白费力气遍历）</text>

    <!-- Branch B -->
    <circle cx="220" cy="186" r="24" fill="#E6F4F0" stroke="#2E6F5E" stroke-width="2"/>
    <text x="220" y="184" fill="#1F1F1F" font-size="11.5" font-weight="700">合法</text>
    <text x="220" y="198" fill="#2E6F5E" font-size="11.5" font-weight="700">试探✓</text>

    <circle cx="220" cy="286" r="24" fill="#E6F4F0" stroke="#2E6F5E" stroke-width="2"/>
    <text x="220" y="291" fill="#1F1F1F" font-size="12" font-weight="700">继续选</text>

    <rect x="166" y="344" width="108" height="34" rx="17" fill="#2E6F5E"/>
    <text x="220" y="366" fill="#FFF" font-size="12.5" font-weight="700">找到可行解★</text>

    <!-- Branch C unvisited -->
    <circle cx="332" cy="186" r="23" fill="#F3F3F3" stroke="#AAAAAA" stroke-width="1.8" stroke-dasharray="4,3"/>
    <text x="332" y="190" fill="#888" font-size="11.5">其余分支</text>
    <text x="332" y="226" fill="#888" font-size="10.5">找到首个解即停</text>
  </g>

  <!-- Right side: Clear DFS vs Backtracking Box -->
  <rect x="430" y="64" width="230" height="346" rx="10" fill="#FFFFFF" stroke="#D8D2D2" stroke-width="1.5"/>
  <rect x="430" y="64" width="230" height="34" rx="10" fill="#972A2A"/>
  <text x="545" y="86" text-anchor="middle" fill="#FFFFFF" font-size="13" font-weight="700">辨析：回溯法 ≠ 普通 DFS</text>

  <rect x="444" y="112" width="202" height="82" rx="8" fill="#F4F6F9" stroke="#C7D3DF"/>
  <text x="456" y="132" font-size="12" font-weight="700" fill="#3B6285">DFS（深度优先搜索）</text>
  <text x="456" y="152" font-size="11" fill="#333">是一种图/树的「遍历顺序」：</text>
  <text x="456" y="170" font-size="11" fill="#333">对已知图按深度优先访问节点。</text>

  <rect x="444" y="206" width="202" height="114" rx="8" fill="#FFF6F6" stroke="#E5C5C5"/>
  <text x="456" y="226" font-size="12" font-weight="700" fill="#972A2A">回溯法（Backtracking）</text>
  <text x="456" y="246" font-size="11" fill="#333">是一种「求解问题的算法思想」：</text>
  <text x="456" y="266" font-size="11" font-weight="700" fill="#C00000">1. 边搜索边动态构造解空间树</text>
  <text x="456" y="286" font-size="11" font-weight="700" fill="#C00000">2. 用约束/判重剪枝，不走死路</text>
  <text x="456" y="306" font-size="11" font-weight="700" fill="#C00000">3. 失败后撤销选择、恢复现场</text>

  <text x="545" y="346" text-anchor="middle" font-size="11.5" font-weight="700" fill="#2E6F5E">关系总结：</text>
  <text x="545" y="366" text-anchor="middle" font-size="11" fill="#333">回溯法采用深度优先的策略，</text>
  <text x="545" y="384" text-anchor="middle" font-size="11" fill="#333">但核心在「动态构造 + 剪枝 + 撤销」</text>

  <!-- Bottom formula bar -->
  <rect x="20" y="392" width="394" height="30" rx="8" fill="#EEF4FA" stroke="#C5D5E4"/>
  <text x="217" y="412" text-anchor="middle" font-size="12" font-weight="700" fill="#3B6285">回溯法 = 深度优先试探 + 约束/判重剪枝 + 撤销恢复现场</text>
</svg>
</body></html>`;

// 2. Level 2 Exact 12-Step Solution Key Frames Diagram!
const level2StepsHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
body { margin:0; background:#FFFFFF; font-family:'Microsoft YaHei',sans-serif; }
</style></head><body>
<svg width="1100" height="270" viewBox="0 0 1100 270" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrG2" markerWidth="9" markerHeight="9" refX="7" refY="3.5" orient="auto"><path d="M0,0 L8,3.5 L0,7 Z" fill="#2E6F5E"/></marker>
  </defs>
  <rect x="4" y="4" width="1092" height="262" rx="14" fill="#FAFAFA" stroke="#E2DADA" stroke-width="1.5"/>
  <text x="24" y="32" font-size="15.5" font-weight="700" fill="#972A2A">第 2 关「交叉通道」BFS 12 步最优协同调度全过程（4 个关键帧）</text>

  <!-- Step 0: p(3,5), boxes [2,3],[3,3] -->
  ${miniBoardL2(28, 52, 20, 3, 5, [[2,3],[3,3]], { title: "起点（第 0 步）", sub: "双箱紧挨，不可乱推右箱" })}
  <line x1="196" y1="122" x2="278" y2="122" stroke="#2E6F5E" stroke-width="3" marker-end="url(#arrG2)"/>
  <rect x="202" y="92" width="70" height="22" rx="6" fill="#E3F2ED" stroke="#2E6F5E"/>
  <text x="237" y="107" text-anchor="middle" font-size="11.5" font-weight="700" fill="#2E6F5E">↑ ← ↑</text>

  <!-- Step 3: p(2,3), boxes [2,2],[3,3] -->
  ${miniBoardL2(292, 52, 20, 2, 3, [[2,2],[3,3]], { title: "第 3 步：左箱先归位", sub: "同时腾出 (2,3) 站位！" })}
  <line x1="460" y1="122" x2="542" y2="122" stroke="#2E6F5E" stroke-width="3" marker-end="url(#arrG2)"/>
  <rect x="470" y="92" width="62" height="22" rx="6" fill="#E3F2ED" stroke="#2E6F5E"/>
  <text x="501" y="107" text-anchor="middle" font-size="11.5" font-weight="700" fill="#2E6F5E">→ →</text>

  <!-- Step 5: p(4,3), boxes [2,2],[5,3] -->
  ${miniBoardL2(556, 52, 20, 4, 3, [[2,2],[5,3]], { title: "第 5 步：右箱推至上方", sub: "将右箱推到目标正上方" })}
  <line x1="724" y1="122" x2="806" y2="122" stroke="#2E6F5E" stroke-width="3" marker-end="url(#arrG2)"/>
  <rect x="726" y="92" width="76" height="22" rx="6" fill="#E3F2ED" stroke="#2E6F5E"/>
  <text x="764" y="107" text-anchor="middle" font-size="11.5" font-weight="700" fill="#2E6F5E">绕 6 步 + ↓</text>

  <!-- Step 12: p(5,3), boxes [2,2],[5,4] WON -->
  ${miniBoardL2(820, 52, 20, 5, 3, [[2,2],[5,4]], { won: true, title: "★ 第 12 步：双箱通关", sub: "从上方推入 (5,4) 最短解" })}
</svg>
</body></html>`;

(async () => {
  await fs.mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({
    executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
  });
  try {
    const shots = [
      { name: "backtrack-concept.png", html: backtrackHtml, w: 680, h: 440 },
      { name: "level2-solution-steps.png", html: level2StepsHtml, w: 1100, h: 270 },
    ];
    for (const s of shots) {
      const page = await browser.newPage({ viewport: { width: s.w, height: s.h }, deviceScaleFactor: 2 });
      await page.setContent(s.html, { waitUntil: "load" });
      await page.screenshot({ path: path.join(outDir, s.name) });
      await page.close();
    }
    console.log("Rendered backtrack-concept.png and level2-solution-steps.png cleanly.");
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
