import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "release");
const outFile = path.join(outDir, "推箱实验室-双击直接玩.html");

function escapeForInlineScript(code) {
  return code
    .replace(/<\/(script)/gi, "<\\/$1")
    .replace(/<!--/g, "<\\!--");
}

function escapeForInlineStyle(css) {
  return css.replace(/<\/(style)/gi, "<\\/$1");
}

function toBase64DataUrl(filePath, mime) {
  const buf = fs.readFileSync(filePath);
  return `data:${mime};base64,${buf.toString("base64")}`;
}

function collectOutput(result) {
  const outputs = Array.isArray(result) ? result : [result];
  let js = "";
  let css = "";
  for (const item of outputs) {
    if (!item || !("output" in item)) continue;
    for (const chunk of item.output) {
      if (chunk.type === "chunk" && chunk.isEntry) {
        js += chunk.code;
      } else if (chunk.type === "asset" && chunk.fileName.endsWith(".css")) {
        css += typeof chunk.source === "string" ? chunk.source : Buffer.from(chunk.source).toString("utf8");
      }
    }
  }
  return { js, css };
}

async function main() {
  console.log("1/3 正在编译后台搜索 Worker（离线内联版）…");
  const workerRes = await build({
    root,
    configFile: false,
    logLevel: "warn",
    define: { __STANDALONE_HTML__: "true" },
    build: {
      write: false,
      minify: true,
      sourcemap: false,
      lib: {
        entry: path.join(root, "src/worker.ts"),
        name: "SokobanWorker",
        formats: ["iife"],
        fileName: () => "worker.iife.js",
      },
    },
  });
  const { js: workerCode } = collectOutput(workerRes);
  if (!workerCode) throw new Error("Worker 编译输出为空");

  console.log("2/3 正在编译主应用与全部样式（单文件 IIFE，无需 HTTP 服务器）…");
  const appRes = await build({
    root,
    configFile: false,
    logLevel: "warn",
    define: { __STANDALONE_HTML__: "true" },
    build: {
      write: false,
      minify: true,
      sourcemap: false,
      cssCodeSplit: false,
      lib: {
        entry: path.join(root, "src/app.ts"),
        name: "SokobanApp",
        formats: ["iife"],
        fileName: () => "app.iife.js",
      },
    },
  });
  const { js: appCode, css: appCss } = collectOutput(appRes);
  if (!appCode) throw new Error("主应用编译输出为空");

  console.log("3/3 正在组装离线单文件 HTML…");
  let html = fs.readFileSync(path.join(root, "index.html"), "utf8");

  // 内联图标与 CSS（使用回调避免 String.replace 解析 $` / $& / $' 特殊符号）
  const faviconPath = path.join(root, "public/favicon.svg");
  if (fs.existsSync(faviconPath)) {
    const iconUrl = toBase64DataUrl(faviconPath, "image/svg+xml");
    html = html.replace(
      /<link\s+rel="icon"\s+href="\.\/favicon\.svg"\s+type="image\/svg\+xml"\s*>/i,
      () => `<link rel="icon" href="${iconUrl}" type="image/svg+xml">\n    <style>${escapeForInlineStyle(appCss)}</style>`,
    );
  } else {
    html = html.replace("</head>", () => `    <style>${escapeForInlineStyle(appCss)}</style>\n  </head>`);
  }

  // 内联 CSV 下载链接（保证离线点击下载也能用）
  const runsCsv = path.join(root, "public/experiment/runs.csv");
  const summaryCsv = path.join(root, "public/experiment/summary.csv");
  if (fs.existsSync(runsCsv)) {
    html = html.replace('href="./experiment/runs.csv"', () => `href="${toBase64DataUrl(runsCsv, "text/csv;charset=utf-8")}" download="runs.csv"`);
  }
  if (fs.existsSync(summaryCsv)) {
    html = html.replace('href="./experiment/summary.csv"', () => `href="${toBase64DataUrl(summaryCsv, "text/csv;charset=utf-8")}" download="summary.csv"`);
  }

  // 内联基准数据 summary.json（避免 file:// 下 fetch 跨域失败）
  const summaryJsonPath = path.join(root, "public/experiment/summary.json");
  const benchmarkSnippet = fs.existsSync(summaryJsonPath)
    ? `window.__SOKOBAN_BENCHMARK__=${escapeForInlineScript(fs.readFileSync(summaryJsonPath, "utf8").trim())};`
    : "";

  const bootstrapSnippet = [
    benchmarkSnippet,
    `window.__SOKOBAN_WORKER_CODE__=${escapeForInlineScript(JSON.stringify(workerCode))};`,
    escapeForInlineScript(appCode),
  ].filter(Boolean).join("\n");

  const scriptTagRegex = /<script\s+type="module"\s+src="\/src\/app\.ts"\s*><\/script>/i;
  if (!scriptTagRegex.test(html)) {
    throw new Error("未在 index.html 中找到主入口 script 标签");
  }
  html = html.replace(scriptTagRegex, () => `<script>\n${bootstrapSnippet}\n</script>`);

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outFile, html, "utf8");

  const sizeKb = (fs.statSync(outFile).size / 1024).toFixed(1);
  console.log(`\n✓ 离线单文件打包完成：${outFile} (${sizeKb} KB)`);
  console.log("  无需 Python / Node / 安装任何环境，直接发给别人双击浏览器打开即可游玩！");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
