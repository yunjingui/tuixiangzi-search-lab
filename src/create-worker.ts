import { runSearchRequest, type SearchMessage, type SearchRequest } from "./worker-runner.ts";

declare const __STANDALONE_HTML__: boolean;

/**
 * 统一的搜索 Worker 工厂：
 * - 开发/标准构建：使用 Vite 原生模块 Worker；
 * - 离线单文件 HTML：优先使用内联 Blob Worker（支持双击 file:// 打开，无需 Python/Node 服务器），
 *   若极个别浏览器安全策略禁止 file:// 创建 Blob Worker，则自动退化为异步主线程模拟 Worker，保证全部功能可用。
 */
export function createSearchWorker(): Worker {
  const standalone = typeof __STANDALONE_HTML__ !== "undefined" && __STANDALONE_HTML__;
  if (!standalone) {
    return new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  }

  const inlineCode = (globalThis as { __SOKOBAN_WORKER_CODE__?: string }).__SOKOBAN_WORKER_CODE__;
  if (inlineCode && typeof Worker !== "undefined" && typeof Blob !== "undefined" && typeof URL !== "undefined") {
    try {
      const blobUrl = URL.createObjectURL(new Blob([inlineCode], { type: "text/javascript" }));
      const w = new Worker(blobUrl);
      const origTerminate = w.terminate.bind(w);
      w.terminate = () => {
        try { URL.revokeObjectURL(blobUrl); } catch { /* ignore */ }
        origTerminate();
      };
      return w;
    } catch {
      // 某些受限环境可能禁止 file:// 创建 Worker，下面平滑回退到异步模拟 Worker
    }
  }

  let terminated = false;
  let timer = 0;
  const fallback: Partial<Worker> = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(data: SearchRequest) {
      timer = window.setTimeout(() => {
        if (terminated) return;
        runSearchRequest(data, (msg: SearchMessage) => {
          if (terminated) return;
          fallback.onmessage?.call(fallback as Worker, { data: msg } as MessageEvent<SearchMessage>);
        });
      }, 0);
    },
    terminate() {
      terminated = true;
      if (timer) { window.clearTimeout(timer); timer = 0; }
    },
  };
  return fallback as Worker;
}
