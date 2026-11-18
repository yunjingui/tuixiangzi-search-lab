import { solve } from "./core/search.ts";
import type { Algorithm, SearchProgress, SearchResult } from "./core/search.ts";
import type { Board, State } from "./core/model.ts";

export type SearchRequest = {
  board: Board;
  start: State;
  algorithms: readonly Algorithm[];
  traceLimit: number;
  maxExpanded: number;
  maxTimeMs: number;
};

export type SearchMessage =
  | { type: "progress"; algorithm: Algorithm; progress: SearchProgress }
  | { type: "started"; algorithm: Algorithm }
  | { type: "result"; result: SearchResult }
  | { type: "done" }
  | { type: "error" };

const worker = globalThis as unknown as DedicatedWorkerGlobalScope;

worker.onmessage = ({ data }: MessageEvent<SearchRequest>) => {
  const report = (message: SearchMessage) => worker.postMessage(message);
  try {
    for (const algorithm of data.algorithms) {
      report({ type: "started", algorithm });
      const result = solve(data.board, data.start, algorithm, {
        traceLimit: data.traceLimit,
        maxExpanded: data.maxExpanded,
        maxTimeMs: data.maxTimeMs,
        onProgress: (progress) => report({ type: "progress", algorithm, progress }),
      });
      report({ type: "result", result });
    }
    report({ type: "done" });
  } catch (error) {
    console.error(error);
    report({ type: "error" });
  }
};
