import fs from "node:fs";
import path from "node:path";

const base = "d:/AITools/sokoban-web/report/.build/template_unpack/ppt/slides";
const EMU = 914400;

function inspectSlide(num) {
  const xml = fs.readFileSync(path.join(base, `slide${num}.xml`), "utf8");
  console.log(`\n=== SLIDE ${num} ===`);
  // Match <p:sp> and <p:pic>
  const blocks = xml.match(/<p:(?:sp|pic)>[\s\S]*?<\/p:(?:sp|pic)>/g) || [];
  blocks.forEach((b, idx) => {
    const tag = b.startsWith("<p:pic>") ? "PIC" : "SP";
    const nameMatch = b.match(/name="([^"]*)"/);
    const off = b.match(/<a:off x="(-?\d+)" y="(-?\d+)"\/>/);
    const ext = b.match(/<a:ext cx="(\d+)" cy="(\d+)"\/>/);
    const texts = [...b.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]).join("");
    const pos = off && ext
      ? `x=${(off[1]/EMU).toFixed(2)} y=${(off[2]/EMU).toFixed(2)} w=${(ext[1]/EMU).toFixed(2)} h=${(ext[2]/EMU).toFixed(2)}`
      : "no-xfrm";
    console.log(`  [${idx}] ${tag} (${nameMatch?.[1] || ""}) ${pos} | ${texts.slice(0, 60)}`);
  });
}

[1, 2, 3, 4, 7, 23].forEach(inspectSlide);
