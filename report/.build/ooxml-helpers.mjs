import fs from "node:fs";
import path from "node:path";

export const EMU = 914400;
export const inToEmu = (inches) => Math.round(inches * EMU);
export const ptToSz = (pt) => Math.round(pt * 100);

export const COLORS = {
  primary: "972A2A",     // 贵大绛红
  accentRed: "C00000",   // 高亮强调红
  softPink: "E8D0D0",    // 辅助浅粉红
  palePink: "F8F1F1",    // 极浅粉底
  white: "FFFFFF",
  ink: "1F1F1F",
  text: "333333",
  muted: "666666",
  codeBg: "F6F4F2",
  codeBorder: "DDD5D5",
  bfs: "2E6F5E",         // 深黛青绿
  dfs: "3B6285",         // 学院灰蓝
  iddfs: "972A2A",       // 贵大绛红
  human: "D65D0E",       // 暖信号橙
  greenOk: "2E6F5E",
  border: "DCD4D4",
};

export const NAV_SECTIONS = [
  "算法入门",
  "第1关：求解实战",
  "第2关：双箱延伸",
  "第3关：时空分析",
  "总结与演示",
];

export function escXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function readPngSize(filePath) {
  const buf = fs.readFileSync(filePath);
  // PNG IHDR starts at byte 16: width (4B BE), height (4B BE)
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { width, height };
}

export function makePara(runs, { align = "l", spaceAfter = 0, spaceBefore = 0, lineSpacing = null } = {}) {
  const spAfterXml = spaceAfter ? `<a:spcAft><a:spcPts val="${Math.round(spaceAfter * 100)}"/></a:spcAft>` : "";
  const spBeforeXml = spaceBefore ? `<a:spcBef><a:spcPts val="${Math.round(spaceBefore * 100)}"/></a:spcBef>` : "";
  const lnSpcXml = lineSpacing ? `<a:lnSpc><a:spcPct val="${Math.round(lineSpacing * 100000)}"/></a:lnSpc>` : "";
  const runsXml = runs.map((r) => {
    const font = r.font || "Microsoft YaHei";
    const sz = ptToSz(r.size || 11);
    const bold = r.bold ? ` b="1"` : ` b="0"`;
    const italic = r.italic ? ` i="1"` : "";
    const color = r.color || COLORS.text;
    return `<a:r><a:rPr lang="zh-CN" altLang="en-US" sz="${sz}"${bold}${italic} dirty="0"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="${font}"/><a:ea typeface="${font}"/><a:cs typeface="${font}"/></a:rPr><a:t>${escXml(r.text)}</a:t></a:r>`;
  }).join("");
  return `<a:p><a:pPr algn="${align}">${lnSpcXml}${spBeforeXml}${spAfterXml}</a:pPr>${runsXml}</a:p>`;
}

export class SlideBuilder {
  constructor(baseXml, baseRelsXml, mediaCopyFn, slideNum) {
    this.xml = baseXml;
    this.relsXml = baseRelsXml;
    this.copyMedia = mediaCopyFn;
    this.slideNum = slideNum;
    this.nextId = 500;
    this.nextRelNum = this._maxRelNum() + 1;
    this.extraShapes = [];
  }

  _maxRelNum() {
    const matches = [...this.relsXml.matchAll(/Id="rId(\d+)"/g)].map((m) => Number(m[1]));
    return matches.length ? Math.max(...matches) : 10;
  }

  _allocId() {
    return this.nextId++;
  }

  _allocRel(type, target) {
    const rId = `rId${this.nextRelNum++}`;
    const relTag = `<Relationship Id="${rId}" Type="${type}" Target="${target}"/>`;
    this.relsXml = this.relsXml.replace("</Relationships>", `${relTag}</Relationships>`);
    return rId;
  }

  addRect(x, y, w, h, { fill = null, border = null, borderWidth = 1, radius = 0, dash = false } = {}) {
    const id = this._allocId();
    const geom = radius > 0
      ? `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.round(radius * 10000)}"/></a:avLst></a:prstGeom>`
      : `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`;
    const fillXml = fill
      ? `<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill>`
      : `<a:noFill/>`;
    const lineXml = border
      ? `<a:ln w="${Math.round(borderWidth * 12700)}"><a:solidFill><a:srgbClr val="${border}"/></a:solidFill>${dash ? '<a:prstDash val="dash"/>' : ""}</a:ln>`
      : `<a:ln><a:noFill/></a:ln>`;
    const sp = `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Rect_${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${inToEmu(x)}" y="${inToEmu(y)}"/><a:ext cx="${inToEmu(w)}" cy="${inToEmu(h)}"/></a:xfrm>${geom}${fillXml}${lineXml}</p:spPr><p:txBody><a:bodyPr wrap="square" rtlCol="0" anchor="ctr"/><a:lstStyle/><a:p><a:endParaRPr lang="zh-CN"/></a:p></p:txBody></p:sp>`;
    this.extraShapes.push(sp);
  }

  addLine(x1, y1, x2, y2, { color = COLORS.primary, width = 1.5, dash = false, arrowEnd = false } = {}) {
    const id = this._allocId();
    const x = Math.min(x1, x2);
    const y = Math.min(y1, y2);
    const w = Math.max(Math.abs(x2 - x1), 0.01);
    const h = Math.max(Math.abs(y2 - y1), 0.01);
    const flipH = x2 < x1 ? ' flipH="1"' : "";
    const flipV = y2 < y1 ? ' flipV="1"' : "";
    const tailEnd = arrowEnd ? '<a:tailEnd type="triangle" w="med" len="med"/>' : "";
    const dashXml = dash ? '<a:prstDash val="dash"/>' : "";
    const sp = `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="Line_${id}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm${flipH}${flipV}><a:off x="${inToEmu(x)}" y="${inToEmu(y)}"/><a:ext cx="${inToEmu(w)}" cy="${inToEmu(h)}"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="${Math.round(width * 12700)}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill>${dashXml}${tailEnd}</a:ln></p:spPr></p:cxnSp>`;
    this.extraShapes.push(sp);
  }

  addText(x, y, w, h, paragraphs, { valign = "t", marginX = 0.04, marginY = 0.02, fill = null, border = null, borderWidth = 1, radius = 0 } = {}) {
    const id = this._allocId();
    const anchorMap = { t: "t", ctr: "ctr", b: "b" };
    const anchor = anchorMap[valign] || "t";
    const lIns = inToEmu(marginX);
    const rIns = inToEmu(marginX);
    const tIns = inToEmu(marginY);
    const bIns = inToEmu(marginY);
    const geom = radius > 0
      ? `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.round(radius * 10000)}"/></a:avLst></a:prstGeom>`
      : `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`;
    const fillXml = fill ? `<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill>` : `<a:noFill/>`;
    const lineXml = border ? `<a:ln w="${Math.round(borderWidth * 12700)}"><a:solidFill><a:srgbClr val="${border}"/></a:solidFill></a:ln>` : `<a:ln><a:noFill/></a:ln>`;
    const pList = Array.isArray(paragraphs) ? paragraphs : [makePara([{ text: String(paragraphs) }])];
    const sp = `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text_${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${inToEmu(x)}" y="${inToEmu(y)}"/><a:ext cx="${inToEmu(w)}" cy="${inToEmu(h)}"/></a:xfrm>${geom}${fillXml}${lineXml}</p:spPr><p:txBody><a:bodyPr wrap="square" lIns="${lIns}" tIns="${tIns}" rIns="${rIns}" bIns="${bIns}" rtlCol="0" anchor="${anchor}"/><a:lstStyle/>${pList.join("")}</p:txBody></p:sp>`;
    this.extraShapes.push(sp);
  }

  addCard(x, y, w, h, title, bodyParas, { accentColor = COLORS.primary, bg = COLORS.white, border = COLORS.border, titleSize = 11.5 } = {}) {
    this.addRect(x, y, w, h, { fill: bg, border, borderWidth: 1, radius: 0.4 });
    this.addRect(x, y, 0.06, h, { fill: accentColor });
    const titleP = makePara([{ text: title, size: titleSize, bold: true, color: accentColor }], { spaceAfter: 3 });
    this.addText(x + 0.12, y + 0.06, w - 0.18, h - 0.12, [titleP, ...bodyParas], { marginX: 0.02, marginY: 0.02 });
  }

  addCodeBlock(x, y, w, h, title, codeLines, { fontSize = 8.4, highlightLines = [] } = {}) {
    this.addRect(x, y, w, h, { fill: COLORS.codeBg, border: COLORS.codeBorder, borderWidth: 1, radius: 0.2 });
    this.addRect(x, y, w, 0.26, { fill: COLORS.primary });
    this.addText(x + 0.10, y + 0.02, w - 0.20, 0.22, [
      makePara([{ text: title, size: 9.5, bold: true, color: COLORS.white, font: "Consolas" }]),
    ], { valign: "ctr", marginX: 0, marginY: 0 });
    const paras = codeLines.map((line, idx) => {
      const isHl = highlightLines.includes(idx);
      return makePara([{
        text: line || " ",
        size: fontSize,
        font: "Consolas",
        bold: isHl,
        color: isHl ? COLORS.accentRed : COLORS.ink,
      }], { lineSpacing: 1.15, spaceAfter: 1 });
    });
    this.addText(x + 0.08, y + 0.30, w - 0.16, h - 0.34, paras, { marginX: 0.03, marginY: 0.02 });
  }

  addTable(x, y, w, h, colWidths, rows, { fontSize = 9.5, headerFill = COLORS.primary } = {}) {
    const id = this._allocId();
    const rowH = inToEmu(h / rows.length);
    const gridCols = colWidths.map((cw) => `<a:gridCol w="${inToEmu(cw)}"/>`).join("");
    const trs = rows.map((row, rIdx) => {
      const isHeader = rIdx === 0;
      const bg = isHeader ? headerFill : (rIdx % 2 === 1 ? COLORS.white : COLORS.palePink);
      const tcs = row.map((cell, cIdx) => {
        const txt = typeof cell === "object" ? cell.text : String(cell);
        const color = typeof cell === "object" && cell.color ? cell.color : (isHeader ? COLORS.white : COLORS.ink);
        const bold = typeof cell === "object" && cell.bold !== undefined ? cell.bold : isHeader;
        const align = typeof cell === "object" && cell.align ? cell.align : (cIdx === 0 ? "l" : "ctr");
        const p = makePara([{ text: txt, size: fontSize, bold, color }], { align });
        const bdr = `<a:ln w="12700"><a:solidFill><a:srgbClr val="${COLORS.codeBorder}"/></a:solidFill></a:ln>`;
        return `<a:tc><a:txBody><a:bodyPr wrap="square" lIns="54864" tIns="27432" rIns="54864" bIns="27432" anchor="ctr"/><a:lstStyle/>${p}</a:txBody><a:tcPr anchor="ctr"><a:lnL w="12700"><a:solidFill><a:srgbClr val="${COLORS.codeBorder}"/></a:solidFill></a:lnL><a:lnR w="12700"><a:solidFill><a:srgbClr val="${COLORS.codeBorder}"/></a:solidFill></a:lnR><a:lnT w="12700"><a:solidFill><a:srgbClr val="${COLORS.codeBorder}"/></a:solidFill></a:lnT><a:lnB w="12700"><a:solidFill><a:srgbClr val="${COLORS.codeBorder}"/></a:solidFill></a:lnB><a:solidFill><a:srgbClr val="${bg}"/></a:solidFill></a:tcPr></a:tc>`;
      }).join("");
      return `<a:tr h="${rowH}">${tcs}</a:tr>`;
    }).join("");
    const frame = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table_${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${inToEmu(x)}" y="${inToEmu(y)}"/><a:ext cx="${inToEmu(w)}" cy="${inToEmu(h)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>${gridCols}</a:tblGrid>${trs}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
    this.extraShapes.push(frame);
  }

  addImage(x, y, w, h, srcPath, { border = "D5CECE", borderWidth = 1 } = {}) {
    const { width: pxW, height: pxH } = readPngSize(srcPath);
    const boxRatio = w / h;
    const imgRatio = pxW / pxH;
    let drawW = w;
    let drawH = h;
    let drawX = x;
    let drawY = y;
    if (imgRatio > boxRatio) {
      drawH = w / imgRatio;
      drawY = y + (h - drawH) / 2;
    } else {
      drawW = h * imgRatio;
      drawX = x + (w - drawW) / 2;
    }
    const mediaName = this.copyMedia(srcPath);
    const rId = this._allocRel(
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
      `../media/${mediaName}`
    );
    const id = this._allocId();
    const lnXml = border
      ? `<a:ln w="${Math.round(borderWidth * 12700)}"><a:solidFill><a:srgbClr val="${border}"/></a:solidFill></a:ln>`
      : "";
    const pic = `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Img_${id}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${inToEmu(drawX)}" y="${inToEmu(drawY)}"/><a:ext cx="${inToEmu(drawW)}" cy="${inToEmu(drawH)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${lnXml}</p:spPr></p:pic>`;
    this.extraShapes.push(pic);
    return { x: drawX, y: drawY, w: drawW, h: drawH };
  }

  addBarChart(x, y, w, h, { title, categories, series, logScale = false, maxVal = null, unit = "" }) {
    this.addRect(x, y, w, h, { fill: COLORS.white, border: COLORS.border, borderWidth: 1, radius: 0.25 });
    // Title on row 1, Legend on row 2 (zero collision)
    this.addText(x + 0.12, y + 0.05, w - 0.24, 0.22, [
      makePara([{ text: title, size: 10, bold: true, color: COLORS.primary }]),
    ], { marginX: 0, marginY: 0 });

    let lx = x + w - 0.12;
    for (let s = series.length - 1; s >= 0; s--) {
      const label = series[s].name;
      const lw = label.length * 0.105 + 0.24;
      lx -= lw;
      this.addRect(lx, y + 0.28, 0.10, 0.10, { fill: series[s].color });
      this.addText(lx + 0.13, y + 0.24, lw - 0.12, 0.18, [
        makePara([{ text: label, size: 8, color: COLORS.muted }]),
      ], { marginX: 0, marginY: 0 });
    }

    const plotX = x + 0.56;
    const plotY = y + 0.50;
    const plotW = w - 0.72;
    const plotH = h - 0.88;

    const allVals = series.flatMap((s) => s.values.filter((v) => v > 0));
    const peak = maxVal || Math.max(...allVals);
    const valToRatio = (v) => {
      if (v <= 0) return 0;
      if (!logScale) return Math.min(1, v / peak);
      const maxLog = Math.log10(peak * 1.6);
      return Math.min(1, Math.max(0.05, Math.log10(Math.max(v, 1)) / maxLog));
    };

    // Gridlines
    const ticks = logScale ? [1, 10, 100, 1000, Math.round(peak)] : [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(peak * t));
    ticks.forEach((tv) => {
      const r = tv === 0 ? 0 : valToRatio(tv);
      const gy = plotY + plotH - r * plotH;
      this.addLine(plotX, gy, plotX + plotW, gy, { color: "EAE4E4", width: 0.75 });
      const lbl = tv >= 1000 ? `${(tv / 1000).toFixed(tv % 1000 === 0 ? 0 : 1)}k` : String(tv);
      this.addText(x + 0.04, gy - 0.10, 0.48, 0.20, [
        makePara([{ text: lbl, size: 7.5, color: COLORS.muted, font: "Consolas" }], { align: "r" }),
      ], { marginX: 0, marginY: 0 });
    });

    // Baseline
    this.addLine(plotX, plotY + plotH, plotX + plotW, plotY + plotH, { color: "B8AEAE", width: 1 });

    const catW = plotW / categories.length;
    const barGap = 0.05;
    const groupPad = catW * 0.18;
    const barW = Math.min(0.36, (catW - groupPad * 2 - barGap * (series.length - 1)) / series.length);

    categories.forEach((cat, cIdx) => {
      const cx = plotX + cIdx * catW + (catW - (series.length * barW + (series.length - 1) * barGap)) / 2;
      series.forEach((ser, sIdx) => {
        const val = ser.values[cIdx];
        const bx = cx + sIdx * (barW + barGap);
        if (val > 0) {
          const bh = Math.max(0.06, valToRatio(val) * plotH);
          const by = plotY + plotH - bh;
          this.addRect(bx, by, barW, bh, { fill: ser.color });
          const valText = ser.labels ? ser.labels[cIdx] : (val >= 1000 ? val.toLocaleString("en-US") : `${val}${unit}`);
          this.addText(bx - 0.28, by - 0.24, barW + 0.56, 0.22, [
            makePara([{ text: valText, size: 7.3, bold: true, color: ser.color, font: "Consolas" }], { align: "ctr" }),
          ], { marginX: 0, marginY: 0 });
        } else {
          this.addText(bx - 0.12, plotY + plotH - 0.22, barW + 0.24, 0.18, [
            makePara([{ text: "达限", size: 7.5, bold: true, color: COLORS.accentRed }], { align: "ctr" }),
          ], { marginX: 0, marginY: 0 });
        }
      });
      this.addText(plotX + cIdx * catW, plotY + plotH + 0.04, catW, 0.24, [
        makePara([{ text: cat, size: 8.5, bold: true, color: COLORS.ink }], { align: "ctr" }),
      ], { marginX: 0, marginY: 0 });
    });
  }

  build() {
    if (!this.extraShapes.length) return { xml: this.xml, relsXml: this.relsXml };
    return {
      xml: this.xml.replace("</p:spTree>", `${this.extraShapes.join("")}</p:spTree>`),
      relsXml: this.relsXml,
    };
  }
}

export function buildNotesXml(notesText) {
  const paras = notesText.split("\n").map((line) =>
    makePara([{ text: line, size: 11, color: COLORS.ink }])
  ).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Notes Placeholder"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
        <p:spPr/>
        <p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:notes>`;
}
