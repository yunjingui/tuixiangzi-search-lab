const { chromium } = require("C:/Users/kaze/AppData/Local/Temp/sokoban-browser-qa/node_modules/playwright-core");
const path = require("node:path");
const fs = require("node:fs/promises");

const outDir = "D:/AITools/sokoban-web/report/.build/v2-assets";

// Helper: draw a crisp 6x6 Level 1 mini Sokoban board SVG at (ox, oy) with tile size s
// Goal is always at (1, 2). Walls on outer ring.
function miniBoardSvg(ox, oy, s, px, py, bx, by, { won = false, dead = false, badge = "" } = {}) {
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
      // Goal at (1, 2)
      if (x === 1 && y === 2) {
        g += `<circle cx="${tx + s / 2}" cy="${ty + s / 2}" r="${s * 0.28}" fill="none" stroke="#98971A" stroke-width="2"/>`;
        g += `<circle cx="${tx + s / 2}" cy="${ty + s / 2}" r="${s * 0.09}" fill="#B8BB26"/>`;
      }
    }
  }
  // Box
  const btx = bx * s, bty = by * s;
  const boxFill = won ? "#98971A" : dead ? "#CC241D" : "#D79921";
  const boxStroke = won ? "#B8BB26" : dead ? "#FB4934" : "#FABD2F";
  g += `<rect x="${btx + 2.5}" y="${bty + 2.5}" width="${s - 5}" height="${s - 5}" rx="3" fill="${boxFill}" stroke="${boxStroke}" stroke-width="1.5"/>`;
  if (won) {
    g += `<polyline points="${btx + s * 0.28},${bty + s * 0.52} ${btx + s * 0.45},${bty + s * 0.68} ${btx + s * 0.74},${bty + s * 0.34}" fill="none" stroke="#1D2021" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;
  } else {
    g += `<line x1="${btx + 5}" y1="${bty + s - 5}" x2="${btx + s - 5}" y2="${bty + 5}" stroke="#3C3836" stroke-width="1.3"/>`;
  }
  // Player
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

const dfsHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
body { margin:0; background:#FFFFFF; font-family:'Microsoft YaHei',sans-serif; }
</style></head><body>
<svg width="680" height="440" viewBox="0 0 680 440" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrBlue" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L7,3 L0,6 Z" fill="#3B6285"/></marker>
    <marker id="arrRed" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L7,3 L0,6 Z" fill="#C00000"/></marker>
    <marker id="arrGreen" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L7,3 L0,6 Z" fill="#2E6F5E"/></marker>
  </defs>
  <rect x="4" y="4" width="672" height="432" rx="14" fill="#FAFAFA" stroke="#E2DADA" stroke-width="1.5"/>
  <text x="26" y="34" font-size="16" font-weight="700" fill="#3B6285">回溯法（DFS）走树示意：一路钻到底，撞死再退回</text>

  <!-- Tree edges -->
  <!-- Root (220,90) -> L1: A(110,190), B(220,190), C(330,190) -->
  <line x1="205" y1="112" x2="128" y2="168" stroke="#3B6285" stroke-width="2.5" marker-end="url(#arrBlue)"/>
  <line x1="220" y1="114" x2="220" y2="166" stroke="#3B6285" stroke-width="2.5" marker-end="url(#arrBlue)"/>
  <line x1="235" y1="112" x2="312" y2="168" stroke="#BBBBBB" stroke-width="2" stroke-dasharray="5,4"/>

  <!-- A(110,190) -> A1(70,305) dead end -->
  <line x1="100" y1="214" x2="78" y2="280" stroke="#3B6285" stroke-width="2.5" marker-end="url(#arrBlue)"/>
  <!-- Backtrack curved dashed arrow from A1 back to A and Root -->
  <path d="M 96 292 Q 150 250 132 204" fill="none" stroke="#C00000" stroke-width="2.2" stroke-dasharray="5,3" marker-end="url(#arrRed)"/>
  <path d="M 134 176 Q 170 138 198 106" fill="none" stroke="#C00000" stroke-width="2.2" stroke-dasharray="5,3" marker-end="url(#arrRed)"/>
  <text x="122" y="258" font-size="12" font-weight="700" fill="#C00000">走不通，撤回!</text>

  <!-- B(220,190) -> B1(220,305) -> B2(220,385) Goal -->
  <line x1="220" y1="214" x2="220" y2="280" stroke="#2E6F5E" stroke-width="2.5" marker-end="url(#arrGreen)"/>
  <line x1="220" y1="329" x2="220" y2="365" stroke="#2E6F5E" stroke-width="2.5" marker-end="url(#arrGreen)"/>

  <!-- C(330,190) -> C1(365,305) shorter goal (not visited!) -->
  <line x1="336" y1="214" x2="358" y2="280" stroke="#BBBBBB" stroke-width="2" stroke-dasharray="5,4"/>

  <!-- Nodes -->
  <g font-family="Microsoft YaHei" text-anchor="middle">
    <!-- Root -->
    <circle cx="220" cy="90" r="24" fill="#3B6285"/>
    <text x="220" y="95" fill="#FFF" font-size="14" font-weight="700">起点</text>
    <text x="220" y="58" fill="#3B6285" font-size="12" font-weight="700">①</text>

    <!-- A -->
    <circle cx="110" cy="190" r="22" fill="#E6EEF5" stroke="#3B6285" stroke-width="2"/>
    <text x="110" y="195" fill="#1F1F1F" font-size="13" font-weight="700">分支A</text>
    <text x="76" y="185" fill="#3B6285" font-size="12" font-weight="700">②</text>

    <!-- A1 dead -->
    <circle cx="70" cy="305" r="22" fill="#FDE8E8" stroke="#C00000" stroke-width="2.2"/>
    <text x="70" y="310" fill="#C00000" font-size="13" font-weight="700">死路✖</text>
    <text x="36" y="302" fill="#C00000" font-size="12" font-weight="700">③</text>

    <!-- B -->
    <circle cx="220" cy="190" r="22" fill="#E6F4F0" stroke="#2E6F5E" stroke-width="2"/>
    <text x="220" y="195" fill="#1F1F1F" font-size="13" font-weight="700">分支B</text>
    <text x="253" y="188" fill="#2E6F5E" font-size="12" font-weight="700">④</text>

    <!-- B1 -->
    <circle cx="220" cy="305" r="22" fill="#E6F4F0" stroke="#2E6F5E" stroke-width="2"/>
    <text x="220" y="310" fill="#1F1F1F" font-size="13" font-weight="700">继续钻</text>
    <text x="255" y="305" fill="#2E6F5E" font-size="12" font-weight="700">⑤</text>

    <!-- B2 Goal (3 steps) -->
    <rect x="168" y="370" width="104" height="36" rx="18" fill="#2E6F5E"/>
    <text x="220" y="393" fill="#FFF" font-size="13" font-weight="700">⑥ 终点★(3步)</text>

    <!-- C (unvisited) -->
    <circle cx="330" cy="190" r="22" fill="#F3F3F3" stroke="#AAAAAA" stroke-width="1.8" stroke-dasharray="4,3"/>
    <text x="330" y="195" fill="#888" font-size="12">分支C</text>
    <rect x="315" y="284" width="110" height="36" rx="18" fill="#F3F3F3" stroke="#AAAAAA" stroke-width="1.8" stroke-dasharray="4,3"/>
    <text x="370" y="307" fill="#888" font-size="12">更近终点(2步)</text>
    <text x="370" y="336" fill="#999" font-size="11">还没走到就已停下!</text>
  </g>

  <!-- Right side: Stack visual -->
  <rect x="460" y="70" width="196" height="334" rx="10" fill="#FFFFFF" stroke="#D8D2D2" stroke-width="1.5"/>
  <rect x="460" y="70" width="196" height="34" rx="10" fill="#3B6285"/>
  <text x="558" y="92" text-anchor="middle" fill="#FFFFFF" font-size="13.5" font-weight="700">核心工具：栈（后进先出）</text>

  <!-- Stack bucket -->
  <path d="M 492 140 L 492 320 L 624 320 L 624 140" fill="none" stroke="#3B6285" stroke-width="3"/>
  <rect x="502" y="276" width="112" height="34" rx="6" fill="#E6EEF5" stroke="#3B6285"/>
  <text x="558" y="298" text-anchor="middle" font-size="12.5" font-weight="700" fill="#1F1F1F">起点</text>
  <rect x="502" y="234" width="112" height="34" rx="6" fill="#E6F4F0" stroke="#2E6F5E"/>
  <text x="558" y="256" text-anchor="middle" font-size="12.5" font-weight="700" fill="#1F1F1F">分支 B</text>
  <rect x="502" y="192" width="112" height="34" rx="6" fill="#E6F4F0" stroke="#2E6F5E"/>
  <text x="558" y="214" text-anchor="middle" font-size="12.5" font-weight="700" fill="#1F1F1F">继续钻</text>
  <rect x="502" y="150" width="112" height="34" rx="6" fill="#2E6F5E"/>
  <text x="558" y="172" text-anchor="middle" font-size="12.5" font-weight="700" fill="#FFFFFF">终点 ★ (栈顶)</text>

  <text x="558" y="352" text-anchor="middle" font-size="12" fill="#333333">• 走不通 → 弹出栈顶(pop)</text>
  <text x="558" y="374" text-anchor="middle" font-size="12" fill="#2E6F5E" font-weight="700">• 撞见终点 → 栈里即为答案</text>
  <text x="558" y="394" text-anchor="middle" font-size="11.5" fill="#C00000" font-weight="700">• 缺点：不保证步数最少</text>
</svg>
</body></html>`;

const bfsHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
body { margin:0; background:#FFFFFF; font-family:'Microsoft YaHei',sans-serif; }
</style></head><body>
<svg width="680" height="440" viewBox="0 0 680 440" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arrG" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L7,3 L0,6 Z" fill="#2E6F5E"/></marker>
    <marker id="arrOrange" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L7,3 L0,6 Z" fill="#D65D0E"/></marker>
  </defs>
  <rect x="4" y="4" width="672" height="432" rx="14" fill="#FAFAFA" stroke="#E2DADA" stroke-width="1.5"/>
  <text x="26" y="34" font-size="16" font-weight="700" fill="#2E6F5E">广度优先（BFS）走树示意：按层横扫，第一次命中必最短</text>

  <!-- Layer horizontal bands -->
  <rect x="20" y="62" width="420" height="56" rx="8" fill="#EFF7F4" stroke="#CBE3DC"/>
  <text x="32" y="95" font-size="12" font-weight="700" fill="#2E6F5E">第0层</text>

  <rect x="20" y="156" width="420" height="68" rx="8" fill="#E3F2ED" stroke="#A7D3C5"/>
  <text x="32" y="195" font-size="12" font-weight="700" fill="#2E6F5E">第1层</text>

  <rect x="20" y="264" width="420" height="78" rx="8" fill="#D4ECE4" stroke="#79BCA8"/>
  <text x="32" y="308" font-size="12" font-weight="700" fill="#2E6F5E">第2层</text>

  <!-- Edges -->
  <line x1="205" y1="112" x2="128" y2="168" stroke="#2E6F5E" stroke-width="2.2" marker-end="url(#arrG)"/>
  <line x1="220" y1="114" x2="220" y2="166" stroke="#2E6F5E" stroke-width="2.2" marker-end="url(#arrG)"/>
  <line x1="235" y1="112" x2="312" y2="168" stroke="#2E6F5E" stroke-width="2.2" marker-end="url(#arrG)"/>
  <line x1="110" y1="214" x2="110" y2="278" stroke="#2E6F5E" stroke-width="2" marker-end="url(#arrG)"/>
  <line x1="220" y1="214" x2="220" y2="278" stroke="#2E6F5E" stroke-width="2" marker-end="url(#arrG)"/>
  <line x1="330" y1="214" x2="352" y2="278" stroke="#D65D0E" stroke-width="2.8" marker-end="url(#arrOrange)"/>

  <!-- Parent traceback curved arrow -->
  <path d="M 380 282 Q 396 220 356 190" fill="none" stroke="#D65D0E" stroke-width="2" stroke-dasharray="4,3" marker-end="url(#arrOrange)"/>
  <path d="M 345 168 Q 312 118 248 94" fill="none" stroke="#D65D0E" stroke-width="2" stroke-dasharray="4,3" marker-end="url(#arrOrange)"/>
  <text x="392" y="236" font-size="11.5" font-weight="700" fill="#D65D0E">顺便签</text>
  <text x="392" y="252" font-size="11.5" font-weight="700" fill="#D65D0E">倒推路!</text>

  <!-- Nodes -->
  <g font-family="Microsoft YaHei" text-anchor="middle">
    <circle cx="220" cy="90" r="24" fill="#2E6F5E"/>
    <text x="220" y="95" fill="#FFF" font-size="12.5" font-weight="700">①起点</text>

    <circle cx="110" cy="190" r="25" fill="#FFFFFF" stroke="#2E6F5E" stroke-width="2"/>
    <text x="110" y="194" fill="#1F1F1F" font-size="11" font-weight="700">②分支A</text>

    <circle cx="220" cy="190" r="25" fill="#FFFFFF" stroke="#2E6F5E" stroke-width="2"/>
    <text x="220" y="194" fill="#1F1F1F" font-size="11" font-weight="700">③分支B</text>

    <circle cx="330" cy="190" r="25" fill="#FFF4EB" stroke="#D65D0E" stroke-width="2.2"/>
    <text x="330" y="194" fill="#D65D0E" font-size="11" font-weight="700">④分支C</text>

    <circle cx="110" cy="303" r="24" fill="#FDE8E8" stroke="#C00000" stroke-width="1.8"/>
    <text x="110" y="307" fill="#C00000" font-size="11" font-weight="700">⑤死路</text>

    <circle cx="220" cy="303" r="24" fill="#FFFFFF" stroke="#2E6F5E" stroke-width="1.8"/>
    <text x="220" y="307" fill="#1F1F1F" font-size="11">⑥继续</text>

    <rect x="302" y="284" width="118" height="38" rx="19" fill="#2E6F5E"/>
    <text x="361" y="308" fill="#FFF" font-size="12.5" font-weight="700">⑦ 终点★(2步)</text>
  </g>

  <text x="230" y="376" text-anchor="middle" font-size="12.5" font-weight="700" fill="#2E6F5E">第0、1层全排查完毕才看第2层 → 首次命中绝对最短!</text>
  <text x="230" y="400" text-anchor="middle" font-size="11.5" fill="#666666">（不必走更深的第3层分支，直接锁定 2 步最优解）</text>

  <!-- Right side: Queue visual -->
  <rect x="460" y="70" width="196" height="334" rx="10" fill="#FFFFFF" stroke="#D8D2D2" stroke-width="1.5"/>
  <rect x="460" y="70" width="196" height="34" rx="10" fill="#2E6F5E"/>
  <text x="558" y="92" text-anchor="middle" fill="#FFFFFF" font-size="13.5" font-weight="700">核心工具：队列（先进先出）</text>

  <!-- Queue pipe -->
  <text x="558" y="130" text-anchor="middle" font-size="11.5" font-weight="700" fill="#2E6F5E">队头先出（步数最少）↑</text>
  <line x1="494" y1="142" x2="494" y2="294" stroke="#2E6F5E" stroke-width="3"/>
  <line x1="622" y1="142" x2="622" y2="294" stroke="#2E6F5E" stroke-width="3"/>

  <rect x="502" y="148" width="112" height="30" rx="6" fill="#E6F4F0" stroke="#2E6F5E"/>
  <text x="558" y="168" text-anchor="middle" font-size="12" font-weight="700" fill="#1F1F1F">② 分支A (1步)</text>
  <rect x="502" y="184" width="112" height="30" rx="6" fill="#E6F4F0" stroke="#2E6F5E"/>
  <text x="558" y="204" text-anchor="middle" font-size="12" font-weight="700" fill="#1F1F1F">③ 分支B (1步)</text>
  <rect x="502" y="220" width="112" height="30" rx="6" fill="#FFF4EB" stroke="#D65D0E"/>
  <text x="558" y="240" text-anchor="middle" font-size="12" font-weight="700" fill="#D65D0E">④ 分支C (1步)</text>
  <rect x="502" y="256" width="112" height="30" rx="6" fill="#2E6F5E"/>
  <text x="558" y="276" text-anchor="middle" font-size="12" font-weight="700" fill="#FFFFFF">⑦ 终点★ (2步)</text>
  <text x="558" y="314" text-anchor="middle" font-size="11.5" font-weight="700" fill="#666666">新节点排到队尾 ↑</text>

  <text x="558" y="346" text-anchor="middle" font-size="11.8" fill="#333333">• 严格按步数由近到远排队</text>
  <text x="558" y="368" text-anchor="middle" font-size="11.8" fill="#D65D0E" font-weight="700">• 靠 parent 便签倒推路径</text>
  <text x="558" y="390" text-anchor="middle" font-size="11.5" fill="#972A2A" font-weight="700">• 代价：队列要存一整层</text>
</svg>
</body></html>`;

// Level 1 Real Mini-Board Search Tree!
// Start: player(3,3), box(3,2), goal(1,2)
const treeHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
body { margin:0; background:#FFFFFF; font-family:'Microsoft YaHei',sans-serif; }
</style></head><body>
<svg width="1120" height="500" viewBox="0 0 1120 500" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="aGray" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L7,3 L0,6 Z" fill="#7C7474"/></marker>
    <marker id="aRed" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L7,3 L0,6 Z" fill="#C00000"/></marker>
    <marker id="aGreen" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L7,3 L0,6 Z" fill="#2E6F5E"/></marker>
  </defs>

  <rect x="4" y="4" width="1112" height="492" rx="14" fill="#FAFAFA" stroke="#E2DADA" stroke-width="1.5"/>

  <!-- Left Layer Labels -->
  <g font-family="Microsoft YaHei" font-size="13" font-weight="700">
    <rect x="18" y="36" width="84" height="30" rx="15" fill="#972A2A"/><text x="60" y="56" text-anchor="middle" fill="#FFF">第 0 层</text>
    <rect x="18" y="206" width="84" height="30" rx="15" fill="#3B6285"/><text x="60" y="226" text-anchor="middle" fill="#FFF">第 1 层</text>
    <rect x="18" y="382" width="84" height="30" rx="15" fill="#2E6F5E"/><text x="60" y="402" text-anchor="middle" fill="#FFF">第 2→4 层</text>
  </g>

  <!-- Subtle horizontal dividers -->
  <line x1="115" y1="142" x2="1095" y2="142" stroke="#EAE2E2" stroke-width="1.2" stroke-dasharray="6,4"/>
  <line x1="115" y1="324" x2="1095" y2="324" stroke="#EAE2E2" stroke-width="1.2" stroke-dasharray="6,4"/>

  <!-- Layer 0 Root: S0 at (455, 14), size s=15 -> 90x90 -->
  ${miniBoardSvg(455, 14, 15, 3, 3, 3, 2, { badge: "起点 S0" })}

  <!-- Arrows from Root bottom-center (500, 134) cleanly fanned out to y=176 -->
  <path d="M 470 132 L 210 174" fill="none" stroke="#C00000" stroke-width="2.4" marker-end="url(#aRed)"/>
  <rect x="275" y="142" width="66" height="22" rx="6" fill="#FDE8E8" stroke="#C00000"/>
  <text x="308" y="157" text-anchor="middle" font-size="11.5" font-weight="700" fill="#C00000">↑ 推箱</text>

  <path d="M 490 134 L 415 174" fill="none" stroke="#7C7474" stroke-width="2" marker-end="url(#aGray)"/>
  <rect x="424" y="142" width="44" height="22" rx="6" fill="#F0EEEE" stroke="#999"/>
  <text x="446" y="157" text-anchor="middle" font-size="11.5" font-weight="700" fill="#444">↓ 走</text>

  <path d="M 510 134 L 605 174" fill="none" stroke="#7C7474" stroke-width="2" marker-end="url(#aGray)"/>
  <rect x="546" y="142" width="44" height="22" rx="6" fill="#F0EEEE" stroke="#999"/>
  <text x="568" y="157" text-anchor="middle" font-size="11.5" font-weight="700" fill="#444">← 走</text>

  <path d="M 530 132 L 810 174" fill="none" stroke="#2E6F5E" stroke-width="3" marker-end="url(#aGreen)"/>
  <rect x="688" y="142" width="64" height="23" rx="6" fill="#E3F2ED" stroke="#2E6F5E"/>
  <text x="720" y="158" text-anchor="middle" font-size="12" font-weight="700" fill="#2E6F5E">① → 走</text>

  <!-- Layer 1 Boards at y=180 -->
  ${miniBoardSvg(160, 180, 15, 3, 2, 3, 1, { dead: true, badge: "顶上墙·死路!" })}
  ${miniBoardSvg(365, 180, 15, 3, 4, 3, 2, { badge: "空走下" })}
  ${miniBoardSvg(565, 180, 15, 2, 3, 3, 2, { badge: "空走左" })}
  ${miniBoardSvg(770, 180, 15, 4, 3, 3, 2, { badge: "绕向右侧 ✓" })}

  <text x="205" y="314" text-anchor="middle" font-size="11.5" font-weight="700" fill="#C00000">箱子再也推不到目标 → 回溯在此碰壁撤回!</text>
  <text x="410" y="314" text-anchor="middle" font-size="11.5" fill="#888">… 继续分叉 …</text>
  <text x="610" y="314" text-anchor="middle" font-size="11.5" fill="#888">… 继续分叉 …</text>

  <!-- Clean green connector from Layer 1 RIGHT (815, 300) down to y=336, left to 355, down to 356 -->
  <path d="M 815 299 L 815 336 L 355 336 L 355 354" fill="none" stroke="#2E6F5E" stroke-width="2.8" marker-end="url(#aGreen)"/>
  <rect x="520" y="324" width="132" height="23" rx="6" fill="#E3F2ED" stroke="#2E6F5E"/>
  <text x="586" y="340" text-anchor="middle" font-size="12" font-weight="700" fill="#2E6F5E">② ↑ 绕到箱子右边</text>

  <!-- Layer 2 -> 3 -> 4 Winning Chain at y=360 -->
  ${miniBoardSvg(310, 360, 15, 4, 2, 3, 2, { badge: "第 2 层 (2步)" })}

  <line x1="410" y1="405" x2="555" y2="405" stroke="#2E6F5E" stroke-width="3" marker-end="url(#aGreen)"/>
  <rect x="438" y="378" width="90" height="23" rx="6" fill="#E3F2ED" stroke="#2E6F5E"/>
  <text x="483" y="394" text-anchor="middle" font-size="12" font-weight="700" fill="#2E6F5E">③ ← 推箱</text>

  ${miniBoardSvg(565, 360, 15, 3, 2, 2, 2, { badge: "第 3 层 (3步)" })}

  <line x1="665" y1="405" x2="810" y2="405" stroke="#2E6F5E" stroke-width="3" marker-end="url(#aGreen)"/>
  <rect x="693" y="378" width="90" height="23" rx="6" fill="#E3F2ED" stroke="#2E6F5E"/>
  <text x="738" y="394" text-anchor="middle" font-size="12" font-weight="700" fill="#2E6F5E">④ ← 推箱</text>

  ${miniBoardSvg(820, 360, 15, 2, 2, 1, 2, { won: true, badge: "★ 通关！(4步最短)" })}

  <!-- Summary note box at top-right -->
  <rect x="740" y="18" width="350" height="84" rx="10" fill="#FFF8F8" stroke="#E0C4C4" stroke-width="1.5"/>
  <text x="756" y="42" font-size="13.5" font-weight="700" fill="#972A2A">一眼看懂“状态搜索树”：</text>
  <text x="756" y="64" font-size="12" fill="#333333">• 每个节点 = 一张完整的「人+箱子」快照</text>
  <text x="756" y="84" font-size="12" fill="#333333">• 求解推箱子 = 在树里找一条通向 ★ 的路径</text>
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
      { name: "dfs-concept.png", html: dfsHtml, w: 680, h: 440 },
      { name: "bfs-concept.png", html: bfsHtml, w: 680, h: 440 },
      { name: "level1-search-tree.png", html: treeHtml, w: 1120, h: 500 },
    ];
    for (const s of shots) {
      const page = await browser.newPage({ viewport: { width: s.w, height: s.h }, deviceScaleFactor: 2 });
      await page.setContent(s.html, { waitUntil: "load" });
      await page.screenshot({ path: path.join(outDir, s.name) });
      await page.close();
    }
    console.log("Rendered 3 custom diagrams cleanly.");
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
