import fs from "node:fs";
import path from "node:path";
import {
  COLORS,
  NAV_SECTIONS,
  SlideBuilder,
  buildNotesXml,
  escXml,
  inToEmu,
  makePara,
  ptToSz,
} from "./ooxml-helpers.mjs";

const ROOT = "d:/AITools/sokoban-web";
const TEMPLATE_DIR = path.join(ROOT, "report/.build/template_unpack");
const BUILD_DIR = path.join(ROOT, "report/.build/deck_build");
const ASSETS_DIR = path.join(ROOT, "report/.build/v2-assets");
const OUTPUT_PPTX = path.join(ROOT, "report/output/推箱实验室_20分钟算法课汇报.pptx");

const TOTAL_SLIDES = 20;

function img(name) {
  return path.join(ASSETS_DIR, name);
}

if (fs.existsSync(BUILD_DIR)) fs.rmSync(BUILD_DIR, { recursive: true, force: true });
fs.cpSync(TEMPLATE_DIR, BUILD_DIR, { recursive: true });
fs.mkdirSync(path.join(BUILD_DIR, "ppt/notesSlides/_rels"), { recursive: true });
fs.mkdirSync(path.dirname(OUTPUT_PPTX), { recursive: true });

for (const f of fs.readdirSync(path.join(BUILD_DIR, "ppt/slides"))) {
  if (f.endsWith(".xml")) fs.rmSync(path.join(BUILD_DIR, "ppt/slides", f));
}
for (const f of fs.readdirSync(path.join(BUILD_DIR, "ppt/slides/_rels"))) {
  if (f.endsWith(".rels")) fs.rmSync(path.join(BUILD_DIR, "ppt/slides/_rels", f));
}

let mediaCounter = 1;
const mediaCache = new Map();
function copyMedia(srcPath) {
  if (mediaCache.has(srcPath)) return mediaCache.get(srcPath);
  const ext = path.extname(srcPath) || ".png";
  const name = `v2_img_${mediaCounter++}${ext}`;
  fs.copyFileSync(srcPath, path.join(BUILD_DIR, "ppt/media", name));
  mediaCache.set(srcPath, name);
  return name;
}

function readTplSlide(num) {
  return {
    xml: fs.readFileSync(path.join(TEMPLATE_DIR, `ppt/slides/slide${num}.xml`), "utf8"),
    rels: fs.readFileSync(path.join(TEMPLATE_DIR, `ppt/slides/_rels/slide${num}.xml.rels`), "utf8"),
  };
}

function replaceShapeText(xml, shapeName, newText, { fontSize = null, color = null, bold = null, align = null, x = null, y = null, w = null, h = null } = {}) {
  return xml.replace(/<p:sp>(?:(?!<p:sp>)[\s\S])*?<\/p:sp>/g, (block) => {
    if (!block.includes(`name="${shapeName}"`)) return block;
    let out = block;
    if (x !== null && y !== null && w !== null && h !== null) {
      out = out.replace(/<a:off x="[^"]*" y="[^"]*"\/>/, `<a:off x="${inToEmu(x)}" y="${inToEmu(y)}"/>`);
      out = out.replace(/<a:ext cx="[^"]*" cy="[^"]*"\/>/, `<a:ext cx="${inToEmu(w)}" cy="${inToEmu(h)}"/>`);
    }
    const szAttr = fontSize ? ` sz="${ptToSz(fontSize)}"` : "";
    const bAttr = bold === true ? ` b="1"` : bold === false ? ` b="0"` : "";
    const clrXml = color ? `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>` : "";
    const algn = align || "l";
    const newTxBody = `<p:txBody><a:bodyPr wrap="square" lIns="36576" tIns="18288" rIns="36576" bIns="18288" rtlCol="0" anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="${algn}"/><a:r><a:rPr lang="zh-CN" altLang="en-US"${szAttr}${bAttr} dirty="0">${clrXml}<a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface="Microsoft YaHei"/></a:rPr><a:t>${escXml(newText)}</a:t></a:r></a:p></p:txBody>`;
    return out.replace(/<p:txBody>[\s\S]*?<\/p:txBody>/, newTxBody);
  });
}

function removeShapeOrPic(xml, name) {
  return xml.replace(/<p:(?:sp|pic)>(?:(?!<p:(?:sp|pic)>)[\s\S])*?<\/p:(?:sp|pic)>/g, (block) => {
    return block.includes(`name="${name}"`) ? "" : block;
  });
}

function prepareContentBase(slideTitle, activeSecIdx, slideNum) {
  const tpl = readTplSlide(4);
  let xml = tpl.xml;
  const toRemove = [
    "图片 7", "图片 12", "图片 13",
    "文本框 8", "文本框 9", "文本框 10", "文本框 11", "文本框 14",
    "圆角矩形 31", "圆角矩形 29", "圆角矩形 32", "圆角矩形 36", "圆角矩形 38",
    "文本框 28", "文本框 30", "文本框 35", "文本框 37", "文本框 39",
  ];
  for (const name of toRemove) {
    xml = removeShapeOrPic(xml, name);
  }

  const sb = new SlideBuilder(xml, tpl.rels, copyMedia, slideNum);

  const navXs = [2.87, 4.28, 5.70, 7.12, 8.52];
  navXs.forEach((nx, idx) => {
    const isActive = idx === activeSecIdx;
    sb.addRect(nx, 0.12, 1.35, 0.56, {
      fill: isActive ? COLORS.accentRed : COLORS.white,
      radius: 0.25,
    });
    sb.addText(nx, 0.12, 1.35, 0.56, [
      makePara([{
        text: NAV_SECTIONS[idx],
        size: 9.2,
        bold: isActive,
        color: isActive ? COLORS.white : COLORS.text,
      }], { align: "ctr" }),
    ], { valign: "ctr", marginX: 0.02, marginY: 0 });
  });

  sb.addText(0.80, 0.80, 8.85, 0.36, [
    makePara([{ text: slideTitle, size: 13.5, bold: true, color: COLORS.primary }]),
  ], { valign: "ctr", marginX: 0, marginY: 0 });

  sb.addText(9.12, 5.34, 0.72, 0.22, [
    makePara([{ text: `${String(slideNum).padStart(2, "0")} / ${TOTAL_SLIDES}`, size: 8.5, color: COLORS.muted, font: "Consolas" }], { align: "r" }),
  ], { marginX: 0, marginY: 0 });
  return sb;
}

const slides = [];
function pushSlide(num, xml, rels, notes) {
  slides.push({ num, xml, rels, notes });
}

// ==================== P01: 封面页 ====================
{
  const tpl = readTplSlide(1);
  let xml = tpl.xml;
  xml = replaceShapeText(xml, "文本框 12", "推箱子自动求解：回溯法与 BFS 从单箱到多箱的演进", {
    fontSize: 20.5,
    color: COLORS.primary,
    bold: true,
    align: "ctr",
    x: 0.85,
    y: 1.92,
    w: 8.30,
    h: 0.72,
  });
  xml = removeShapeOrPic(xml, "文本框 8");
  xml = removeShapeOrPic(xml, "文本框 9");
  xml = removeShapeOrPic(xml, "文本框 2");
  const sb = new SlideBuilder(xml, tpl.rels, copyMedia, 1);
  sb.addRect(1.30, 2.74, 7.40, 0.36, { fill: COLORS.primary, radius: 0.5 });
  sb.addText(1.30, 2.74, 7.40, 0.36, [
    makePara([{
      text: "《算法设计与分析》课程项目汇报   |   汇报人：XXX   |   导师：XXX   |   2026 年 11 月",
      size: 10.5,
      bold: true,
      color: COLORS.white,
    }], { align: "ctr" }),
  ], { valign: "ctr", marginX: 0, marginY: 0 });
  const built = sb.build();
  pushSlide(1, built.xml, built.relsXml,
    "各位老师、同学大家好！今天我汇报的题目是《推箱子自动求解：回溯法与 BFS 从单箱到多箱的演进》。接下来我会先用两页把回溯法和 BFS 的本质讲清楚（特别区分回溯法与普通 DFS 的差异），然后沿着第 1 关、第 2 关、第 3 关层层递进，把数据结构设计、逐步解题过程、双箱改造和时空代价讲透。"
  );
}

// ==================== P02: 目录页 ====================
{
  const tpl = readTplSlide(2);
  let xml = tpl.xml;
  xml = replaceShapeText(xml, "文本框 4", "01  算法入门：回溯法与 BFS", { fontSize: 14.5, color: COLORS.ink, bold: true, x: 3.31, y: 0.86, w: 3.15, h: 0.43 });
  xml = replaceShapeText(xml, "文本框 7", "02  第 1 关：建模与逐步求解", { fontSize: 14.5, color: COLORS.accentRed, bold: true });
  xml = replaceShapeText(xml, "文本框 10", "03  第 2 关：找不同与双箱解题", { fontSize: 14.5, color: COLORS.ink, bold: true });
  xml = replaceShapeText(xml, "文本框 13", "04  第 3 关：延伸复用与时空分析", { fontSize: 14.5, color: COLORS.ink, bold: true });
  xml = replaceShapeText(xml, "文本框 19", "05  总结、人机启示与现场演示", { fontSize: 14.5, color: COLORS.ink, bold: true });
  pushSlide(2, xml, tpl.rels,
    "汇报分为五个部分：第一部分花两页讲清楚回溯法（以及它与 DFS 的区别）和 BFS；第二部分以第 1 关为例，从建模、画搜索树到逐行推演两个算法的解题全过程；第三部分进入第 2 关，剖析从 1 箱到 2 箱的差异、代码调整与双箱协同调度过程；第四部分进入第 3 关，说明延伸复用并拆解时间与空间代价；最后总结与现场演示。"
  );
}

// ==================== P03: 算法入门① 什么是回溯法（明确回溯法 ≠ DFS）(Sec 0) ====================
{
  const sb = prepareContentBase("算法入门①：什么是回溯法？（注意：回溯法 ≠ 普通 DFS）", 0, 3);
  sb.addImage(0.48, 1.28, 5.80, 3.88, img("backtrack-concept.png"), { border: null });

  sb.addCard(6.42, 1.28, 3.12, 1.24, "1. 回溯法的核心三步", [
    makePara([{ text: "① 试探选择：在当前局面向前尝试一个候选动作；\n② 约束剪枝：不合法或已访问，直接砍掉整棵子树；\n③ 撤销恢复：无路可走就撤回上一步、换下一候选。", size: 9.1, color: COLORS.text, lineSpacing: 1.18 }]),
  ], { accentColor: COLORS.dfs });

  sb.addCard(6.42, 2.62, 3.12, 1.26, "2. 为什么回溯法 ≠ DFS？", [
    makePara([{ text: "• DFS 只是图/树的「遍历顺序」；\n• 回溯法是「问题求解思想」：在隐式状态空间中边构造节点、边做合法性/判重剪枝，并在失败时撤销现场。", size: 9.1, color: COLORS.primary, bold: true, lineSpacing: 1.18 }]),
  ], { accentColor: COLORS.primary, bg: COLORS.palePink });

  sb.addCard(6.42, 3.98, 3.12, 1.18, "3. 特点与局限", [
    makePara([{ text: "✔ 用栈维护当前尝试链，撞见可行解立刻返回；\n✖ 找到第一条解即停，不保证步数最少。", size: 9.2, color: COLORS.accentRed, bold: true, lineSpacing: 1.18 }]),
  ], { accentColor: COLORS.accentRed });

  pushSlide(3, sb.build().xml, sb.build().relsXml,
    "先介绍第一个核心方法：回溯法。这里要特别厘清一个概念：回溯法并不等同于普通 DFS！DFS 只是针对已知图/树的深度优先遍历顺序；而回溯法是一种求解组合与状态空间问题的算法设计思想——它采用深度优先的试探策略，在隐式状态空间树上动态生成节点，边走边用约束和判重条件做剪枝，走不通就撤销选择、恢复现场退回上一层。它的优点是只维护当前路径，缺点是找到第一个可行解就停，不保证步数最少。"
  );
}

// ==================== P04: 算法入门② 什么是 BFS (Sec 0) ====================
{
  const sb = prepareContentBase("算法入门②：什么是广度优先搜索（BFS）？", 0, 4);
  sb.addImage(0.48, 1.28, 5.80, 3.88, img("bfs-concept.png"), { border: null });

  sb.addCard(6.42, 1.28, 3.12, 1.15, "1. 一句话记牢：按层往外铺", [
    makePara([{ text: "像水面波纹扩散：先把 1 步能到的局面全看完，再看 2 步能到的，绝不贸然往深处乱钻。", size: 9.5, color: COLORS.text, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.bfs });

  sb.addCard(6.42, 2.54, 3.12, 1.22, "2. 核心工具：队列 + parent 便签", [
    makePara([{ text: "• 「队列」（先进先出）：新局面排到队尾，保证步数少的先出队检查。", size: 9.3, color: COLORS.text, lineSpacing: 1.18 }], { spaceAfter: 3 }),
    makePara([{ text: "• 「parent 便签」：每张局面记下“谁带我来的”，通关后倒推路径！", size: 9.3, bold: true, color: COLORS.human }]),
  ], { accentColor: COLORS.human });

  sb.addCard(6.42, 3.87, 3.12, 1.29, "3. 特点与代价", [
    makePara([{ text: "✔ 每步代价均为 1 时，首次命中终点 100% 是最短解；\n✖ 队列里必须同时装下整整一层局面，内存开销大。", size: 9.3, color: COLORS.bfs, bold: true, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.bfs, bg: "F2F9F6" });

  pushSlide(4, sb.build().xml, sb.build().relsXml,
    "再看第二个方法：广度优先搜索 BFS。它不往深处钻，而是用「队列」一层一层横扫：第 0 层起点、第 1 层把所有 1 步局面全看完、第 2 层直接在分支 C 找到 2 步终点！由于队列混着各条分支，每个节点需要贴张 parent 便签记下父节点，通关后倒推回起点。每步代价为 1 时，BFS 首次命中绝对是最短解，代价是队列要存一整层。"
  );
}

// ==================== P05: 引入问题与介绍问题 (Sec 1) ====================
{
  const sb = prepareContentBase("引入问题：怎么教电脑自动解“推箱子”？", 1, 5);
  sb.addImage(0.48, 1.28, 3.70, 2.65, img("level-01.png"), { border: "C5BDBD" });
  sb.addCard(0.48, 4.02, 3.70, 1.14, "从最简单的「第 1 关：初入仓库」入手", [
    makePara([{ text: "6×6 棋盘、1 个箱子、1 个绿色目标点。\n规则：人上下左右移动，每次空走或推箱都算 1 步，箱子只能推不能拉！", size: 9.2, color: COLORS.text, lineSpacing: 1.18 }]),
  ], { accentColor: COLORS.primary, bg: COLORS.palePink });

  sb.addCard(4.36, 1.28, 5.18, 1.56, "关键转折：为什么不能当“普通走迷宫”来搜？", [
    makePara([{ text: "• 普通走迷宫：地形不变，人走过的格子标成“已访问”就不用再踩。", size: 9.6, color: COLORS.text, lineSpacing: 1.2 }], { spaceAfter: 5 }),
    makePara([{ text: "• 推箱子不同：推完箱子后棋盘状态变了！人常常需要反复踩同一个格子去绕到箱子另一侧。", size: 9.6, bold: true, color: COLORS.accentRed, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.accentRed });

  sb.addCard(4.36, 2.96, 5.18, 2.20, "破题思路：把「整张棋盘快照」作为搜索状态！", [
    makePara([{ text: "1. 不再只记「人在哪」，而是记「人在哪 + 箱子在哪」整张棋盘快照；", size: 9.8, color: COLORS.ink, spaceAfter: 6, lineSpacing: 1.2 }]),
    makePara([{ text: "2. 按一次方向键 = 从当前快照动态生成一张合法的新快照；", size: 9.8, color: COLORS.ink, spaceAfter: 6, lineSpacing: 1.2 }]),
    makePara([{ text: "3. 于是推箱子就转化成了在隐式状态空间树上找终点——下面用第 1 关完整走一遍！", size: 9.8, bold: true, color: COLORS.bfs, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.bfs, bg: "F2F9F6" });

  pushSlide(5, sb.build().xml, sb.build().relsXml,
    "现在正式引入推箱子问题。先破除一个常见直觉误区：为什么不能像普通走迷宫那样只标记人走过的格子？因为箱子移动后，人经常需要再次经过同一格绕路！因此，必须把「人位置 + 箱子位置」组成的整张棋盘快照当成状态节点。下面我们从最简单的第 1 关开始解决。"
  );
}

// ==================== P06: 第 1 关 · 设计数据结构与移动规则 (Sec 1) ====================
{
  const sb = prepareContentBase("第 1 关开始 · 设计数据结构与「走一步」规则", 1, 6);
  sb.addCard(0.48, 1.28, 4.45, 2.26, "1. 数据结构设计（3 个核心对象）", [
    makePara([{ text: "• 静态地形 terrain[]：", bold: true, color: COLORS.primary }, { text: "把 6×6 棋盘展平为一维数组，存 wall / floor / goal（全程不变）。" }], { size: 9.4, spaceAfter: 6, lineSpacing: 1.18 }),
    makePara([{ text: "• 动态状态 state：", bold: true, color: COLORS.bfs }, { text: "{ player: 格号, box: 格号 }，代表一张棋盘快照（起点：人(3,3)，箱(3,2)）。" }], { size: 9.4, spaceAfter: 6, lineSpacing: 1.18 }),
    makePara([{ text: "• 判重集合 seen = Set：", bold: true, color: COLORS.accentRed }, { text: "将快照编码为 \"人|箱\" 存入集合，作为剪枝条件之一，彻底杜绝「左→右→左→右」死循环！" }], { size: 9.4, lineSpacing: 1.18 }),
  ], { accentColor: COLORS.primary });

  sb.addCard(0.48, 3.66, 4.45, 1.50, "2. 胜利判断条件 isWon(state)", [
    makePara([{ text: "第 1 关只有一个箱子和目标点 (1,2)：", size: 9.5, color: COLORS.text, spaceAfter: 4 }]),
    makePara([{ text: "return state.box === goal;   // 箱子踩上目标即通关！", font: "Consolas", size: 9.5, bold: true, color: COLORS.bfs }], { spaceAfter: 5 }),
    makePara([{ text: "每合法移动或推箱一次，代价均计 1 步。", size: 9.2, color: COLORS.muted }]),
  ], { accentColor: COLORS.bfs, bg: "F2F9F6" });

  sb.addCodeBlock(5.10, 1.28, 4.44, 3.88, "3. 合法状态转移（约束检查）：move(state, dir)", [
    "function move(board, state, dir) {",
    "  // 第 1 步：算人往 dir 迈一格的相邻格",
    "  const target = adjacent(state.player, dir);",
    "  if (board.terrain[target] === \"wall\") return null;",
    "",
    "  // 第 2 步：前面没箱子 → 人直接空走过去",
    "  if (target !== state.box) {",
    "    return { player: target, box: state.box };",
    "  }",
    "",
    "  // 第 3 步：前面有箱子 → 检查箱子前方约束",
    "  const dest = adjacent(target, dir);",
    "  if (board.terrain[dest] === \"wall\") return null;",
    "  return { player: target, box: dest }; // 推箱成功!",
    "}",
  ], { fontSize: 8.2, highlightLines: [3, 7, 12, 13] });

  pushSlide(6, sb.build().xml, sb.build().relsXml,
    "第 1 关先搭好三个核心数据结构：不动的静态地形 terrain、代表棋盘快照的动态状态 state，以及防止左右横跳死循环的判重集合 seen。右边的 move 函数就是每一步的约束检查与状态转移：撞墙返回 null 直接剪枝；没箱子直接空走；有箱子则检查箱子前方是不是墙，不是墙就同步推箱前进。"
  );
}

// ==================== P07: 第 1 关 · 真实迷你棋盘搜索树 (Sec 1) ====================
{
  const sb = prepareContentBase("第 1 关 · 用 move() 动态展开一棵“棋盘快照搜索树”", 1, 7);
  sb.addImage(0.42, 1.24, 9.16, 4.02, img("level1-search-tree.png"), { border: null });

  pushSlide(7, sb.build().xml, sb.build().relsXml,
    "把 move 函数套在第 1 关起点 S0 上，就能直观看到这棵动态长出来的「棋盘快照搜索树」：第 1 层伸出 4 根树枝，往上推箱直接顶到上墙变成死路；而往右走之后，第 2 层往上绕到箱子右侧，第 3 层、第 4 层连续往左推两步，箱子变绿通关！下面两页我们分别一步步跟踪回溯法和 BFS 在这棵树上的完整解题过程。"
  );
}

// ==================== P08: 第 1 关 · 详细推演① 回溯法逐步求解 (Sec 1) ====================
{
  const sb = prepareContentBase("第 1 关 · 详细推演①：回溯法是如何一步步求出解的？", 1, 8);
  sb.addTable(0.48, 1.26, 5.20, 3.90, [0.68, 1.52, 3.00], [
    ["步骤", "栈顶状态与尝试动作", "剪枝 / 回退 / 结果说明"],
    ["Step 1", "栈=[S0(人3,3,箱3,2)]\n随机先试 ↑ 推箱", "合法且未见过 → 新状态 S1(人3,2,箱3,1) 入栈，记入 seen。（箱子已被顶到上墙！）"],
    ["Step 2", "栈=[S0, S1]\n在 S1 试 ↑ / ↓ / ← / →", "↑ 撞墙剪枝；↓ 虽合法但箱子留在上墙拉不回；←/→ 空走探索完该死角所有可达快照。"],
    ["Step 3", "S1 子树全部走死\n4 个方向均已试完", "触发回溯撤销：连续 stack.pop() 弹出死角快照，恢复现场退回起点 S0！"],
    ["Step 4", "栈=[S0]\n改试剩余随机方向", "假如先试 ←/↓，在左下空地绕行多步；每遇已访问快照均靠 seen.has() 直接剪枝。"],
    ["Step 5", "绕至 (4,2) 位于箱右侧\n连续试探 ← 再 ←", "先推至 (人3,2,箱2,2) 入栈，再推至 (人2,2,箱1,2) 入栈。"],
    ["Step 6", "isWon() === true ★\n箱子落到目标 (1,2)", "立刻终止回溯！直接取出当前栈中记录的方向序列作为可行解交卷（中位 30 步）。"],
  ], { fontSize: 8.3 });

  sb.addCodeBlock(5.82, 1.26, 3.72, 2.74, "回溯法核心实现（随机试探 + 剪枝 + 撤销）", [
    "stack = [{ state: S0, dirs: 洗牌(4向), i: 0 }];",
    "seen = new Set([key(S0)]);",
    "while (stack.length > 0) {",
    "  cur = stack[stack.length - 1];",
    "  if (isWon(cur.state)) return 提取栈路径;",
    "  if (cur.i === 4) { // 4方向穷尽 → 撤销",
    "    stack.pop(); continue;",
    "  }",
    "  next = move(board, cur.state, cur.dirs[cur.i++]);",
    "  // 约束不合法 或 已访问 → 直接剪枝跳过",
    "  if (!next || seen.has(key(next))) continue;",
    "  seen.add(key(next));",
    "  stack.push(新帧(next)); // 做选择，深入下一层",
    "}",
  ], { fontSize: 7.5, highlightLines: [4, 6, 10, 12] });

  sb.addCard(5.82, 4.10, 3.72, 1.06, "回溯三步在代码中的精确对应", [
    makePara([{ text: "• 做选择：stack.push()\n• 约束/判重剪枝：if (!next || seen.has()) continue\n• 撤销恢复现场：stack.pop()", size: 8.8, bold: true, color: COLORS.primary, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.dfs, bg: COLORS.palePink });

  pushSlide(8, sb.build().xml, sb.build().relsXml,
    "这一页详细拆解回溯法在第 1 关的完整解题过程。看左表 6 个步骤：起点 S0 入栈后，假如随机先试「上」，把箱子顶到了上墙 (3,1)；接着在这个死角分支里，不合法和重复快照全被剪枝，4 个方向试完后连续触发 stack.pop 撤销恢复现场，一路退回 S0；然后改试其它方向，绕一圈走到箱子右侧 (4,2) 往左连推两步命中终点，直接把栈里的路径交卷。右下角把回溯三步与代码一一对应，一目了然！"
  );
}

// ==================== P09: 第 1 关 · 详细推演② BFS 逐步求解 (Sec 1) ====================
{
  const sb = prepareContentBase("第 1 关 · 详细推演②：BFS 是如何一层层算出 4 步最短解的？", 1, 9);
  sb.addTable(0.48, 1.26, 5.20, 3.90, [0.76, 1.48, 2.96], [
    ["搜索层", "本层出队的关键快照", "队列入队与 parent 便签追踪"],
    ["第 0 层\n(0 步)", "取出队头：\nS0(人3,3, 箱3,2)", "4 个合法后继依次排入队尾：↑(顶墙)、↓(人3,4)、←(人2,3)、→(人4,3)，均贴便签 parent=S0。"],
    ["第 1 层\n(1 步)", "依次取出 ↑/↓/←/→\n重点看 →(人4,3,箱3,2)", "从 →(人4,3) 试 4 方向：← 回 S0(已见跳过)，↑ 生成 N2(人4,2,箱3,2) 入队，贴便签 parent=→, dir=上。"],
    ["第 2 层\n(2 步)", "排队轮到 N2 出队：\n(人4,2, 箱3,2)", "人已在箱子正右侧！往 ← 推箱生成 N3(人3,2,箱2,2) 入队，贴便签 parent=N2, dir=左。"],
    ["第 3 层\n(3 步)", "排队轮到 N3 出队：\n(人3,2, 箱2,2)", "继续往 ← 推箱生成 N4(人2,2,箱1,2) 入队，贴便签 parent=N3, dir=左。"],
    ["第 4 层\n(4 步)★", "取出 N4(人2,2,箱1,2)\nisWon() === true!", "顺着 parent 便签一路倒推：N4(左) ← N3(左) ← N2(上) ← →(右) ← S0，反转即得「右→上→左→左」4 步最短解！"],
  ], { fontSize: 8.3 });

  sb.addCodeBlock(5.82, 1.26, 3.72, 2.74, "BFS 核心实现（head 游标 + parent 倒推）", [
    "queue = [{ state: S0, parent: null, dir: null }];",
    "seen = new Set([key(S0)]);",
    "for (head = 0; head < queue.length; head++) {",
    "  cur = queue[head]; // 按层从队头取出",
    "  if (isWon(cur.state)) {",
    "    // 沿 parent 便签倒推并反转，还原最短路",
    "    return traceBack(cur).reverse();",
    "  }",
    "  for (dir of [上, 下, 左, 右]) {",
    "    next = move(board, cur.state, dir);",
    "    if (!next || seen.has(key(next))) continue;",
    "    seen.add(key(next)); // 入队前立即标记",
    "    queue.push({ state: next, parent: cur, dir });",
    "  }",
    "}",
  ], { fontSize: 7.5, highlightLines: [3, 6, 11, 12] });

  sb.addCard(5.82, 4.10, 3.72, 1.06, "为什么第 4 层命中就 100% 是最短解？", [
    makePara([{ text: "队列严格按 0→1→2→3→4 步顺序出队：当 N4 出队通关时，所有 ≤3 步的快照已全部检验完毕且无一通关，故绝无更短路！", size: 8.9, bold: true, color: COLORS.bfs, lineSpacing: 1.18 }]),
  ], { accentColor: COLORS.bfs, bg: "F2F9F6" });

  pushSlide(9, sb.build().xml, sb.build().relsXml,
    "再详细跟踪 BFS 在第 1 关的逐层解题过程。第 0 层取出起点 S0，把 4 个 1 步快照排入队尾并贴上 parent=S0；第 1 层依次出队，轮到「向右走到(4,3)」时，把往上走到 (4,2) 的 N2 排进第 2 层；第 2 层 N2 往左推箱生成 N3；第 3 层 N3 再往左推箱生成 N4；第 4 层取出 N4 命中通关！此时顺着 parent 便签倒推并反转，精准还原「右、上、左、左」4 步最短解。"
  );
}

// ==================== P10: 第 1 关 · 效果与小结（第一关结束）(Sec 1) ====================
{
  const sb = prepareContentBase("第 1 关 · 运行效果与小结（第一关结束）", 1, 10);
  const p = sb.addImage(0.48, 1.28, 5.45, 3.88, img("dfs-trace-retreat.png"), { border: "C5BDBD" });
  sb.addRect(p.x + p.w * 0.56, p.y + p.h * 0.74, p.w * 0.42, p.h * 0.16, { border: COLORS.accentRed, borderWidth: 2 });

  sb.addTable(6.10, 1.28, 3.44, 1.85, [1.14, 1.15, 1.15], [
    ["第 1 关实测", "BFS", "随机回溯"],
    ["扩展局面数", { text: "38 个", bold: true, color: COLORS.bfs }, "165 个"],
    ["解步数(中位)", { text: "4 步 (最短)", bold: true, color: COLORS.bfs }, { text: "30 步 (6–40)", color: COLORS.accentRed, bold: true }],
    ["耗时", "0.10 ms", "0.66 ms"],
  ], { fontSize: 9.2 });

  sb.addCard(6.10, 3.26, 3.44, 1.90, "第一关总结", [
    makePara([{ text: "• 左图实拍：平台「观察搜索」清晰捕捉到回溯法走入死角后触发「撤回分支」退回父节点。", size: 9.3, color: COLORS.text, spaceAfter: 6, lineSpacing: 1.2 }]),
    makePara([{ text: "• 1 个箱子时状态树极小，两算法均在 1ms 内完成。那如果再加 1 个箱子，原代码还能直接跑吗？进入第 2 关！", size: 9.4, bold: true, color: COLORS.primary, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.primary, bg: COLORS.palePink });

  pushSlide(10, sb.build().xml, sb.build().relsXml,
    "这是第 1 关的实拍效果：左侧网页截图定格在回溯法触发「撤回分支」的一刻；右侧对比表显示，BFS 仅扩展 38 个局面、0.1 毫秒给出 4 步最短解，而随机回溯扩展 165 次、中位数绕了 30 步。第一关结束，下面进入第 2 关！"
  );
}

// ==================== P11: 第 2 关开始 · 找不同 (Sec 2) ====================
{
  const sb = prepareContentBase("第 2 关开始 · 找不同：从 1 个箱子变成 2 个箱子！", 2, 11);
  sb.addImage(0.48, 1.28, 3.90, 2.75, img("level-02.png"), { border: "C5BDBD" });
  sb.addCard(0.48, 4.12, 3.90, 1.04, "第 2 关「交叉通道」（8×7 · 2 箱）", [
    makePara([{ text: "2 个箱子紧挨着摆在中间，2 个目标一左上、一右下，且地图多了室内隔墙，需要协同调度。", size: 9.2, color: COLORS.text, lineSpacing: 1.18 }]),
  ], { accentColor: COLORS.primary, bg: COLORS.palePink });

  sb.addCard(4.56, 1.28, 4.98, 1.18, "不同①：箱子之间会互相挡路（推箱碰撞约束）", [
    makePara([{ text: "第 1 关只需检查箱子前方是不是墙；第 2 关两箱紧挨在一起，直接往右推左箱会撞到右箱！还必须考虑先后推动顺序。", size: 9.5, color: COLORS.text, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.accentRed });

  sb.addCard(4.56, 2.58, 4.98, 1.25, "不同②：两个箱子无身份区分，互换位置是同一局面！", [
    makePara([{ text: "若用普通列表存箱子，[箱A在10, 箱B在20] 与 [箱A在20, 箱B在10] 画面完全一致，但判重本 seen 会当成两种状态，白白多算 2! = 2 倍！", size: 9.5, color: COLORS.text, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.bfs });

  sb.addCard(4.56, 3.95, 4.98, 1.21, "不同③：搜索树急剧膨胀，深度与宽度双双暴涨", [
    makePara([{ text: "可达棋盘快照从 38 个飙升至 1,771 个（翻了 46 倍）；如果回溯仍用函数递归，深层路径极易引发调用栈溢出！", size: 9.5, bold: true, color: COLORS.primary, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.primary, bg: COLORS.palePink });

  pushSlide(11, sb.build().xml, sb.build().relsXml,
    "进入第 2 关「交叉通道」，先来找不同。从 1 个箱子变成 2 个箱子，出现了三个核心变化：第一，箱子之间会互相挡路，推箱约束变严了；第二，两个箱子长一模一样，互换坐标其实是同一张画面，不处理会白算一倍；第三，状态树规模暴涨 46 倍，回溯深度大幅增加。"
  );
}

// ==================== P12: 第 2 关 · 如何调整（数据结构、判断条件、边界）(Sec 2) ====================
{
  const sb = prepareContentBase("第 2 关 · 如何调整：数据结构、判断条件与边界", 2, 12);

  sb.addCard(0.48, 1.28, 2.90, 3.88, "一、调整数据结构", [
    makePara([{ text: "1. 改存升序数组 boxes：", bold: true, color: COLORS.primary, size: 10 }], { spaceAfter: 4 }),
    makePara([{ text: "state.boxes 从单值改为数组 [b1, b2]，空走零拷贝复用原引用；推箱后浅拷贝并立刻排序：", size: 9.1, color: COLORS.text, lineSpacing: 1.18 }], { spaceAfter: 5 }),
    makePara([{ text: "boxes.sort((a,b) => a - b);", font: "Consolas", size: 8.6, bold: true, color: COLORS.accentRed }], { spaceAfter: 8 }),
    makePara([{ text: "2. 唯一编码 stateKey：", bold: true, color: COLORS.primary, size: 10 }], { spaceAfter: 4 }),
    makePara([{ text: "key = `${player}|${boxes.join(\",\")}`", font: "Consolas", size: 8.3, bold: true, color: COLORS.bfs }], { spaceAfter: 6 }),
    makePara([{ text: "效果：同一物理画面永远生成唯一 key，彻底消除 k! 倍同构重复！", size: 9.1, color: COLORS.text, lineSpacing: 1.18 }]),
  ], { accentColor: COLORS.primary });

  sb.addCard(3.56, 1.28, 2.90, 3.88, "二、调整判断条件", [
    makePara([{ text: "1. 推箱新增“防撞箱”约束：", bold: true, color: COLORS.accentRed, size: 10 }], { spaceAfter: 4 }),
    makePara([{ text: "不仅检查 dest 可通行，还必须检查 dest 上没有另一个箱子：", size: 9.2, color: COLORS.text, lineSpacing: 1.18 }], { spaceAfter: 5 }),
    makePara([{ text: "if (!passable(dest) ||\n    boxes.includes(dest))\n  return null;", font: "Consolas", size: 8.4, bold: true, color: COLORS.accentRed }], { spaceAfter: 8 }),
    makePara([{ text: "2. 胜利判断 isWon()：", bold: true, color: COLORS.bfs, size: 10 }], { spaceAfter: 4 }),
    makePara([{ text: "因 boxes 与 goals 均已升序排列，O(k) 逐位比对全部相等即通关：", size: 9.1, color: COLORS.text, lineSpacing: 1.18 }], { spaceAfter: 4 }),
    makePara([{ text: "boxes.every((b,i) => b===goals[i])", font: "Consolas", size: 8.1, bold: true, color: COLORS.bfs }]),
  ], { accentColor: COLORS.accentRed });

  sb.addCard(6.64, 1.28, 2.90, 3.88, "三、设置边界防线", [
    makePara([{ text: "1. 显式栈替代函数递归：", bold: true, color: COLORS.dfs, size: 10 }], { spaceAfter: 4 }),
    makePara([{ text: "多箱回溯路径深达数百至数千层，用数组栈帧精确掌控压栈与回退，杜绝爆栈。", size: 9.2, color: COLORS.text, lineSpacing: 1.18 }], { spaceAfter: 8 }),
    makePara([{ text: "2. 统一预算与超时边界：", bold: true, color: COLORS.dfs, size: 10 }], { spaceAfter: 4 }),
    makePara([{ text: "• maxExpanded = 200,000 局面\n• maxTimeMs = 5,000 ms (5秒)", font: "Consolas", size: 8.4, bold: true, color: COLORS.ink }], { spaceAfter: 8 }),
    makePara([{ text: "3. 严格区分「达限」与「无解」：", bold: true, color: COLORS.primary, size: 10 }], { spaceAfter: 4 }),
    makePara([{ text: "栈/队列真正走空才报无解；触及预算上限则明确提示达限，避免误判。", size: 9.1, color: COLORS.text, lineSpacing: 1.18 }]),
  ], { accentColor: COLORS.dfs, bg: COLORS.palePink });

  pushSlide(12, sb.build().xml, sb.build().relsXml,
    "针对这三处不同，我们只需微调数据结构、判断条件与边界，而回溯法和 BFS 的搜索主循环一行都不用改！数据结构上把箱子改为升序数组并在推箱后 sort，确保同一画面只有唯一 stateKey；判断条件上加 boxes.includes(dest) 防撞箱，并升级 isWon 全员比对；边界上用显式栈防爆栈，并加上 20 万扩展与 5 秒预算保护。"
  );
}

// ==================== P13: 第 2 关 · 具体解题过程剖析（新增详解页！）(Sec 2) ====================
{
  const sb = prepareContentBase("第 2 关 · 具体解题过程剖析：双箱如何协同调度？", 2, 13);
  sb.addImage(0.46, 1.24, 9.08, 2.26, img("level2-solution-steps.png"), { border: null });

  sb.addCard(0.48, 3.60, 4.44, 1.56, "BFS 如何稳稳找到这 12 步协同路线？", [
    makePara([{ text: "• 第 3 层自动发现「先推左箱归位、顺手腾出 (2,3) 站位」的妙手；\n• 第 5 层将右箱推到目标正上方 (5,3)；\n• 第 6–12 层绕右侧走廊从上方推入 (5,4)，在第 12 层首次命中通关，顺 parent 倒推出全局最短 12 步！", size: 9.0, color: COLORS.bfs, bold: true, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.bfs, bg: "F2F9F6" });

  sb.addCard(5.10, 3.60, 4.44, 1.56, "回溯法为何在第 2 关瞬间绕到 370 步？", [
    makePara([{ text: "• 双箱存在强顺序耦合：若随机回溯先往上推右箱 (3,3)→(3,2)，就会贴死在隔墙旁形成死锁！\n• 回溯法没有“先推哪个”的全局视野，会钻入大量死锁子分支后再层层 pop() 撤销，导致扩展 1 万多次、中位数绕行 370 步！", size: 9.0, color: COLORS.text, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.accentRed, bg: COLORS.palePink });

  pushSlide(13, sb.build().xml, sb.build().relsXml,
    "来看第 2 关真正是怎么解出来的！上方 4 个关键帧展示了 BFS 找到的 12 步最优协同过程：一开始双箱紧挨，绝不能先往上乱推右箱；第 3 步必须先走「上、左、上」把左箱推进目标，同时腾出 (2,3) 的站位；接着第 5 步顺势连推两下把右箱送到 (5,3)；最后绕行 6 步从上方把右箱推入目标！而随机回溯缺乏全局视野，一旦先推错箱子就会在死锁分支里反复试错撤回，最终绕到 370 步。"
  );
}

// ==================== P14: 第 2 关 · 运行效果（第二关结束）(Sec 2) ====================
{
  const sb = prepareContentBase("第 2 关 · 运行效果对比：差距迅速拉开（第二关结束）", 2, 14);
  sb.addTable(0.48, 1.28, 4.55, 2.25, [1.35, 1.55, 1.65], [
    ["关卡对比", "BFS（广度优先）", "随机回溯"],
    ["第 1 关 (1箱)\n38 局面", { text: "4 步\n(38 次 · 0.10 ms)", bold: true, color: COLORS.bfs }, "30 步\n(165 次 · 0.66 ms)"],
    ["第 2 关 (2箱)\n1,771 局面", { text: "12 步\n(1,771 次 · 1.76 ms)", bold: true, color: COLORS.bfs }, { text: "370 步 (30.8×)\n(10,132 次 · 9.47 ms)", color: COLORS.accentRed, bold: true }],
  ], { fontSize: 9.0 });

  sb.addCard(0.48, 3.66, 4.55, 1.50, "第二关结论", [
    makePara([{ text: "• 算法成功延伸：只微调数据结构、判断条件与边界，两种算法均 100% 求通双箱关卡！", size: 9.3, color: COLORS.bfs, bold: true }], { spaceAfter: 5, lineSpacing: 1.18 }),
    makePara([{ text: "• 差距开始爆发：最短解仅从 4 步涨到 12 步（3×），回溯法却暴涨至 370 步（相差 30.8 倍），耗时也达到 BFS 的 5.4 倍！", size: 9.3, color: COLORS.text, lineSpacing: 1.18 }]),
  ], { accentColor: COLORS.primary, bg: COLORS.palePink });

  sb.addBarChart(5.18, 1.28, 4.36, 3.88, {
    title: "1 箱 → 2 箱：解步数与扩展次数对比（对数刻度）",
    categories: ["第 1 关步数", "第 2 关步数", "第 2 关扩展数"],
    logScale: true,
    maxVal: 15000,
    series: [
      { name: "BFS", color: COLORS.bfs, values: [4, 12, 1771], labels: ["4步", "12步", "1,771"] },
      { name: "随机回溯", color: COLORS.dfs, values: [30, 370, 10132], labels: ["30步", "370步", "10,132"] },
    ],
  });

  pushSlide(14, sb.build().xml, sb.build().relsXml,
    "总结第 2 关的运行效果：两算法全部顺利通关，但表现彻底分化——BFS 仅扩展 1,771 次、1.76 毫秒找到 12 步最短解，而随机回溯扩展超过 1 万次、绕行 370 步，相差 30.8 倍。第二关结束，下面进入第 3 关！"
  );
}

// ==================== P15: 第 3 关开始 · 局面延伸与解决方案 (Sec 3) ====================
{
  const sb = prepareContentBase("第 3 关开始 · 局面延伸与直接复用的解决方案", 3, 15);
  sb.addImage(0.48, 1.28, 3.90, 2.75, img("level-03.png"), { border: "C5BDBD" });
  sb.addCard(0.48, 4.12, 3.90, 1.04, "第 3 关「回廊仓区」（9×8 · 3 箱）", [
    makePara([{ text: "地图更深、室内隔墙形成狭窄回廊，3 个箱子必须按严格次序轮流“暂存让位”才能归位。", size: 9.2, color: COLORS.text, lineSpacing: 1.18 }]),
  ], { accentColor: COLORS.primary, bg: COLORS.palePink });

  sb.addCard(4.56, 1.28, 4.98, 1.68, "1. 局面是第 2 关的自然延伸", [
    makePara([{ text: "• 从 2 箱变成 3 箱，移动与碰撞规则完全没有新增类型，只是箱子数量 k = 3；", size: 9.6, color: COLORS.text, spaceAfter: 5, lineSpacing: 1.2 }]),
    makePara([{ text: "• 但组合空间剧烈爆炸：可达快照数从 1,771 飙升至 51,143 个（第 1 关的 1,346 倍）！", size: 9.6, bold: true, color: COLORS.accentRed, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.primary });

  sb.addCard(4.56, 3.10, 4.98, 2.06, "2. 解决方案：零修改直接复用第 2 关框架！", [
    makePara([{ text: "第 2 关建立的是面向任意 k 箱的通用模型，因此第 3 关一行代码无需修改：", size: 9.6, color: COLORS.ink, spaceAfter: 6, lineSpacing: 1.2 }]),
    makePara([{ text: "✔ boxes 升序数组自动消除 3! = 6 倍同构重复；\n✔ boxes.includes(dest) 自动拦截任意两箱相撞；\n✔ 显式栈 + 200K/5s 边界防线直接承接 3 箱规模！", size: 9.5, bold: true, color: COLORS.bfs, lineSpacing: 1.25 }]),
  ], { accentColor: COLORS.bfs, bg: "F2F9F6" });

  pushSlide(15, sb.build().xml, sb.build().relsXml,
    "进入第 3 关「回廊仓区」。这一关有 3 个箱子和狭窄的室内隔墙，规则上是第 2 关的自然延伸，但可达局面数飙升到 51,143 个，是第 1 关的 1,346 倍！好在我们在第 2 关已经抽象出了面向任意 k 个箱子的通用结构，所以第 3 关零修改直接复用运行！"
  );
}

// ==================== P16: 第 3 关 · 运行效果与时间代价分析 (Sec 3) ====================
{
  const sb = prepareContentBase("第 3 关 · 运行效果与时间代价分析", 3, 16);
  sb.addImage(0.48, 1.28, 4.82, 3.88, img("bfs-level3-solved.png"), { border: "C5BDBD" });

  sb.addTable(5.46, 1.28, 4.08, 1.80, [1.18, 1.32, 1.58], [
    ["第 3 关指标", "BFS", "随机回溯 (7次中位)"],
    ["解步数", { text: "26 步 (最短)", bold: true, color: COLORS.bfs }, { text: "4,003 步 (154×)", bold: true, color: COLORS.accentRed }],
    ["步数波动范围", "恒定 26 步", "634 – 5,022 步"],
    ["扩展局面 / 耗时", { text: "51,143 / 50.0ms", bold: true, color: COLORS.bfs }, "74,628 / 76.0ms"],
  ], { fontSize: 8.6 });

  sb.addCard(5.46, 3.22, 4.08, 1.94, "⏱ 时间代价与解质量剖析", [
    makePara([{ text: "• BFS 耗时仅 50.0 ms，在深度 26 层稳定找到唯一最优步数 26 步（推箱 11 次）；", size: 9.3, color: COLORS.bfs, bold: true, spaceAfter: 6, lineSpacing: 1.2 }]),
    makePara([{ text: "• 随机回溯在 3 箱复杂走廊中极易盲目绕远，耗时 76.0 ms（反超 BFS），且步数暴涨至 4,003 步，是最短解的 154 倍！", size: 9.3, color: COLORS.text, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.primary, bg: COLORS.palePink });

  pushSlide(16, sb.build().xml, sb.build().relsXml,
    "看第 3 关的实际运行效果与时间代价。左边是 BFS 求解完成的实拍图：扩展 51,143 个局面、耗时约 50 毫秒，稳稳找到 26 步最短解；而随机回溯不仅多花了时间（76 毫秒、7.4 万次扩展），步数更是飙升到 4,003 步，相差整整 154 倍！那么 BFS 的真正代价藏在哪里？下一页看空间分析。"
  );
}

// ==================== P17: 第 3 关 · 空间代价分析（第三关结束）(Sec 3) ====================
{
  const sb = prepareContentBase("第 3 关 · 空间代价分析：内存瓶颈显现（第三关结束）", 3, 17);
  sb.addBarChart(0.48, 1.28, 4.86, 3.88, {
    title: "三关空间占用演进：队列峰值 vs 查重表记录（对数刻度）",
    categories: ["1箱 初入仓库", "2箱 交叉通道", "3箱 回廊仓区"],
    logScale: true,
    maxVal: 90000,
    series: [
      { name: "BFS队列峰值", color: COLORS.bfs, values: [20, 711, 11253], labels: ["20", "711", "11,253"] },
      { name: "BFS查重表峰值", color: COLORS.dfs, values: [58, 2481, 62396], labels: ["58", "2,481", "62,396"] },
    ],
  });

  sb.addCard(5.52, 1.28, 4.02, 1.88, "💾 BFS 的空间代价：用内存换最短解", [
    makePara([{ text: "• 队列前沿暴涨：1 箱仅 20 → 2 箱 711 → 3 箱飙升至 11,253 个局面同时排队！", size: 9.3, bold: true, color: COLORS.bfs, spaceAfter: 5, lineSpacing: 1.2 }]),
    makePara([{ text: "• 查重表总记录：达到 62,396 条状态字符串；如果箱子增加到 5 个以上，队列与查重表会先于时间把内存撑爆！", size: 9.3, color: COLORS.text, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.bfs, bg: "F2F9F6" });

  sb.addCard(5.52, 3.28, 4.02, 1.88, "💾 回溯法的空间代价：显式栈救了命", [
    makePara([{ text: "• 当前栈峰值：第 3 关达到 4,529 帧（幸好第 2 关改成了显式栈，否则函数递归必爆栈！）。", size: 9.3, color: COLORS.ink, spaceAfter: 5, lineSpacing: 1.2 }]),
    makePara([{ text: "• 全局查重表：为防死循环也保留了 74,629 条记录，因此在图搜索中并非“零内存”。", size: 9.3, color: COLORS.primary, bold: true, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.primary, bg: COLORS.palePink });

  pushSlide(17, sb.build().xml, sb.build().relsXml,
    "左图非常直观地展示了 1 箱到 3 箱的空间暴涨曲线：BFS 的队列峰值从 20 跳到 711 再飙升到 11,253，查重表保留了 62,396 条局面。这就是 BFS 的核心代价——用内存换全局最短解，如果箱子继续增多，内存会先于时间扛不住。同时回溯法第 3 关栈深也高达 4,529 帧，印证了改用显式栈的必要性。到这里，三关剖析全部结束！"
  );
}

// ==================== P18: 人机对比与优化启示 (Sec 4) ====================
{
  const sb = prepareContentBase("拓展思考：人机对比与下一步算法优化方向", 4, 18);
  sb.addImage(0.48, 1.28, 4.45, 1.80, img("clear-manual-card.png"), { border: "C5BDBD" });
  sb.addCard(0.48, 3.16, 4.45, 2.00, "为什么人只要试 5 次，电脑却要试几万次？", [
    makePara([{ text: "• 第 1 关实测：玩家含 1 次撤销仅试 5 次即走出 4 步最短解；BFS 需扩展 38 次，第 3 关更需扩展 51,143 次。", size: 9.4, color: COLORS.text, spaceAfter: 6, lineSpacing: 1.2 }]),
    makePara([{ text: "• 两大优化方向（让电脑学会“像人一样想”）：", bold: true, color: COLORS.human, size: 9.6 }], { spaceAfter: 4 }),
    makePara([{ text: "① 死锁剪枝：提前认出无目标墙角，箱子推入即剪枝；\n② A* 启发式搜索：优先朝目标点推进，将搜索量压缩数个数量级！", size: 9.4, bold: true, color: COLORS.primary, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.human, bg: COLORS.palePink });

  sb.addImage(5.08, 1.28, 4.46, 3.88, img("lab-summary-page.png"), { border: "C5BDBD" });

  pushSlide(18, sb.build().xml, sb.build().relsXml,
    "最后看一眼平台的人机对比：第 1 关人类玩家包含一次撤销只试了 5 次就得出 4 步最优解，而盲目搜索在第 3 关要试 5 万多次。这是因为人脑天然在做「躲死角」和「朝目标推进」两件事——这正好指明了下一步的两大优化方向：死锁剪枝和 A* 启发式搜索。"
  );
}

// ==================== P19: 简单总结与现场演示路线 (Sec 4) ====================
{
  const sb = prepareContentBase("简单总结与课堂现场网页演示路线", 4, 19);
  sb.addTable(0.48, 1.26, 9.06, 1.62, [1.50, 2.45, 2.55, 2.56], [
    ["关卡演进", "核心突破点", "BFS（广度优先）", "随机回溯"],
    ["第 1 关 (1箱)", "棋盘快照建模 + 完整推演两算法", { text: "4 步 · 38 次 · 0.1 ms", bold: true, color: COLORS.bfs }, "30 步 · 165 次 · 0.7 ms"],
    ["第 2 关 (2箱)", "防撞箱 + 排序去重 + 显式栈/边界", { text: "12 步 · 1,771 次 · 1.8 ms", bold: true, color: COLORS.bfs }, "370 步 (31×) · 10,132 次"],
    ["第 3 关 (3箱)", "零改复用 + 揭示时间/空间瓶颈", { text: "26 步 · 51,143 次 · 队列 11K", bold: true, color: COLORS.bfs }, { text: "4,003 步 (154×) · 74,628 次", color: COLORS.accentRed, bold: true }],
  ], { fontSize: 8.8 });

  sb.addCard(0.48, 3.00, 4.40, 2.16, "核心总结（算法选型一句话）", [
    makePara([{ text: "• 回溯法 ≠ DFS：回溯法是在隐式状态空间中「试探选择 + 约束判重剪枝 + 撤销恢复现场」的求解思想，易得可行解但常绕远路；", size: 9.2, color: COLORS.text, spaceAfter: 6, lineSpacing: 1.2 }]),
    makePara([{ text: "• BFS：用队列按层推进 + parent 倒推路径，只要内存装得下，求最少步数首选 BFS！", size: 9.2, bold: true, color: COLORS.bfs, lineSpacing: 1.2 }]),
  ], { accentColor: COLORS.primary });

  sb.addRect(5.06, 3.00, 4.48, 2.16, { fill: "F2F9F6", border: COLORS.border, borderWidth: 1, radius: 0.4 });
  sb.addRect(5.06, 3.00, 0.06, 2.16, { fill: COLORS.bfs });
  sb.addText(5.18, 3.06, 4.28, 0.28, [
    makePara([{ text: "接下来现场网页演示 3 步路线", size: 10.8, bold: true, color: COLORS.bfs }]),
  ], { marginX: 0.02, marginY: 0.02 });
  sb.addText(5.18, 3.38, 2.98, 1.68, [
    makePara([{ text: "1) 第 1 关手动通关 → 弹出人机对比；\n2) 第 2 关看回溯法撤回 vs BFS 12 步协同调度；\n3) 第 3 关实测 26 步秒解 + 生成 7×7 随机关卡邀同学挑战！", size: 9.2, color: COLORS.text, lineSpacing: 1.28 }]),
  ], { marginX: 0.02, marginY: 0.02 });
  sb.addImage(8.20, 3.82, 1.22, 1.22, img("random-level-mini.png"), { border: "C5BDBD" });

  pushSlide(19, sb.build().xml, sb.build().relsXml,
    "用这一页做简单总结：我们澄清了回溯法不等于普通 DFS，沿着 1 箱到 3 箱一步步完成了快照建模、双箱防撞与排序去重、零改复用与时空瓶颈分析。只要内存允许，求最短步数首选 BFS。接下来我切到网页，按右下角 3 步路线现场演示！"
  );
}

// ==================== P20: 致谢与封底 ====================
{
  const tpl = readTplSlide(23);
  let xml = tpl.xml;
  xml = replaceShapeText(xml, "文本框 4", "敬请各位老师批评指导！", { fontSize: 22, color: COLORS.primary, bold: true, align: "ctr" });
  xml = removeShapeOrPic(xml, "文本框 8");
  xml = removeShapeOrPic(xml, "文本框 9");
  xml = removeShapeOrPic(xml, "文本框 2");
  const sb = new SlideBuilder(xml, tpl.rels, copyMedia, 20);
  sb.addRect(1.60, 2.80, 6.80, 0.36, { fill: COLORS.primary, radius: 0.5 });
  sb.addText(1.60, 2.80, 6.80, 0.36, [
    makePara([{
      text: "《推箱实验室》课程汇报   |   汇报人：XXX   |   在线体验：http://localhost:4173",
      size: 10.5,
      bold: true,
      color: COLORS.white,
    }], { align: "ctr" }),
  ], { valign: "ctr", marginX: 0, marginY: 0 });
  const built = sb.build();
  pushSlide(20, built.xml, built.relsXml,
    "以上就是本次汇报的全部内容，感谢各位老师和同学的聆听，敬请批评指正！"
  );
}

// ==================== Write slides, notesSlides, and update manifest XMLs ====================
const sldIdList = [];
const presRelsExtra = [];
const contentTypeOverrides = [];

slides.forEach((s) => {
  const n = s.num;
  const notesXml = buildNotesXml(s.notes);
  fs.writeFileSync(path.join(BUILD_DIR, `ppt/notesSlides/notesSlide${n}.xml`), notesXml, "utf8");
  const notesRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="../slides/slide${n}.xml"/></Relationships>`;
  fs.writeFileSync(path.join(BUILD_DIR, `ppt/notesSlides/_rels/notesSlide${n}.xml.rels`), notesRels, "utf8");

  const maxRel = Math.max(10, ...[...s.rels.matchAll(/Id="rId(\d+)"/g)].map((m) => Number(m[1])));
  const notesRId = `rId${maxRel + 1}`;
  const slideRels = s.rels.replace(
    "</Relationships>",
    `<Relationship Id="${notesRId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${n}.xml"/></Relationships>`
  );

  fs.writeFileSync(path.join(BUILD_DIR, `ppt/slides/slide${n}.xml`), s.xml, "utf8");
  fs.writeFileSync(path.join(BUILD_DIR, `ppt/slides/_rels/slide${n}.xml.rels`), slideRels, "utf8");

  const presRId = `rIdSlide${n}`;
  const sldId = 256 + n;
  sldIdList.push(`<p:sldId id="${sldId}" r:id="${presRId}"/>`);
  presRelsExtra.push(`<Relationship Id="${presRId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${n}.xml"/>`);
  contentTypeOverrides.push(
    `<Override PartName="/ppt/slides/slide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
    `<Override PartName="/ppt/notesSlides/notesSlide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`
  );
});

let presXml = fs.readFileSync(path.join(BUILD_DIR, "ppt/presentation.xml"), "utf8");
presXml = presXml.replace(/<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>/, `<p:sldIdLst>${sldIdList.join("")}</p:sldIdLst>`);
fs.writeFileSync(path.join(BUILD_DIR, "ppt/presentation.xml"), presXml, "utf8");

let presRels = fs.readFileSync(path.join(BUILD_DIR, "ppt/_rels/presentation.xml.rels"), "utf8");
presRels = presRels.replace(/<Relationship[^>]*Type="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/slide"[^>]*\/>/g, "");
presRels = presRels.replace("</Relationships>", `${presRelsExtra.join("")}</Relationships>`);
fs.writeFileSync(path.join(BUILD_DIR, "ppt/_rels/presentation.xml.rels"), presRels, "utf8");

let ctXml = fs.readFileSync(path.join(BUILD_DIR, "[Content_Types].xml"), "utf8");
ctXml = ctXml.replace(/<Override PartName="\/ppt\/slides\/slide\d+\.xml"[^>]*\/>/g, "");
ctXml = ctXml.replace(/<Override PartName="\/ppt\/notesSlides\/notesSlide\d+\.xml"[^>]*\/>/g, "");
ctXml = ctXml.replace("</Types>", `${contentTypeOverrides.join("")}</Types>`);
fs.writeFileSync(path.join(BUILD_DIR, "[Content_Types].xml"), ctXml, "utf8");

console.log(`Built ${slides.length} slides + notesSlides in ${BUILD_DIR}`);
