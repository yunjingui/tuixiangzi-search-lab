import { runSearchRequest } from "./worker-runner.ts";
import type { SearchMessage, SearchRequest } from "./worker-runner.ts";

export type { AssistBranch, AssistBranchOutcome, SearchMessage, SearchRequest } from "./worker-runner.ts";

const worker = globalThis as unknown as DedicatedWorkerGlobalScope;

worker.onmessage = ({ data }: MessageEvent<SearchRequest>) => {
  runSearchRequest(data, (message: SearchMessage) => worker.postMessage(message));
};
