import fs from "node:fs";
const xml = fs.readFileSync("d:/AITools/sokoban-web/report/.build/template_unpack/ppt/slides/slide4.xml", "utf8");
const blocks = xml.match(/<p:sp>[\s\S]*?<\/p:sp>/g) || [];
blocks.slice(-11).forEach((b, i) => {
  const name = b.match(/name="([^"]*)"/)?.[1];
  const fills = [...b.matchAll(/<(?:a:srgbClr|a:schemeClr) val="([^"]*)"/g)].map(m => m[1]);
  const text = [...b.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]).join("");
  console.log(i, name, "colors:", fills, "text:", text);
});
