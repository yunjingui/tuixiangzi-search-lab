import fs from "node:fs";
import path from "node:path";

const base = "d:/AITools/sokoban-web/report/.build/template_unpack/ppt";
const pres = fs.readFileSync(path.join(base, "presentation.xml"), "utf8");
const sldSz = pres.match(/<p:sldSz[^>]*>/);
console.log("sldSz:", sldSz && sldSz[0]);
for (let i = 1; i <= 23; i++) {
  const xml = fs.readFileSync(path.join(base, "slides", `slide${i}.xml`), "utf8");
  const texts = [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]).filter(Boolean);
  const pics = (xml.match(/<p:pic>/g) || []).length;
  const sp = (xml.match(/<p:sp>/g) || []).length;
  const rels = fs.readFileSync(path.join(base, "slides/_rels", `slide${i}.xml.rels`), "utf8");
  const layout = (rels.match(/slideLayout\d+\.xml/) || ["?"])[0];
  console.log(`Slide ${String(i).padStart(2,"0")} (${layout}): sp=${sp} pic=${pics} | ${texts.slice(0, 14).join(" | ")}`);
}
