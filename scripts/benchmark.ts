import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, release } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { LEVELS } from '../src/core/levels.ts';
import { DIRECTIONS, isWon, replay } from '../src/core/model.ts';
import { DEFAULT_SEARCH_OPTIONS, solve, type Algorithm } from '../src/core/search.ts';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const { values } = parseArgs({
  options: {
    repeats: { type: 'string', default: '7' },
    out: { type: 'string', default: join(projectRoot, 'public', 'experiment') },
  },
});
const repeats = Number(values.repeats);
assert(Number.isSafeInteger(repeats) && repeats >= 1, '--repeats must be a positive integer');
const out = resolve(values.out);

const limits = { ...DEFAULT_SEARCH_OPTIONS, traceLimit: 0 };
const strategies: readonly Algorithm[] = ['bfs', 'dfs', 'iddfs'];
const statuses = ['solved', 'unsolvable', 'expansion-limit', 'timeout', 'depth-limit', 'cancelled'] as const;
const environment = {
  runtime: `Node.js ${process.version}`,
  platform: `${platform()} ${release()}`,
  arch: arch(),
  cpu: cpus()[0]?.model ?? 'unknown',
};

function median(values: readonly number[]): number {
  assert(values.length > 0);
  const ordered = [...values].sort((first, second) => first - second);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function csvValue(value: unknown): string {
  const formatted = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(formatted) ? `"${formatted.replaceAll('"', '""')}"` : formatted;
}

function writeCsv(name: string, rows: readonly Record<string, unknown>[]): void {
  const columns = Object.keys(rows[0]);
  const lines = rows.map(row => columns.map(column => csvValue(row[column])).join(','));
  // BOM 让常见电子表格程序直接识别中文 UTF-8 字段。
  writeFileSync(join(out, name), `\uFEFF${[columns.join(','), ...lines].join('\r\n')}\r\n`, 'utf8');
}

function trial(level: typeof LEVELS[number], algorithm: Algorithm, run: number, sequence: number, seed?: number) {
  const result = solve(level.board, level.board.initial, algorithm, seed === undefined ? limits : { ...limits, seed });
  if (result.status === 'solved') {
    const frames = replay(level.board, level.board.initial, result.path);
    assert.equal(frames.length, result.path.length + 1, 'replay must include the starting state');
    assert(isWon(level.board, frames.at(-1)!.state), `${level.id}: replay did not reach a goal`);
  }
  assert.equal(result.trace.length, 0, 'search trace must stay disabled while collecting timings');
  return {
    levelId: level.id,
    levelName: level.name,
    algorithm,
    run,
    sequence,
    seed: seed ?? null,
    status: result.status,
    pathLength: result.status === 'solved' ? result.path.length : null,
    elapsedMs: result.elapsedMs,
    expanded: result.expanded,
    generated: result.generated,
    frontierPeak: result.peakFrontier,
    retainedPeak: result.peakRetained,
    depth: result.depth,
  };
}

const raw: ReturnType<typeof trial>[] = [];
for (const [levelIndex, level] of LEVELS.entries()) {
  const seedBase = 1_000_000 + levelIndex * 100_000;
  for (const strategy of strategies) {
    const warmup = strategy === 'dfs' ? { ...limits, seed: seedBase } : limits;
    solve(level.board, level.board.initial, strategy, warmup);
  }
  for (let run = 1; run <= repeats; run++) {
    const offset = (run - 1 + levelIndex) % strategies.length;
    const order = [...strategies.slice(offset), ...strategies.slice(0, offset)];
    order.forEach((strategy, index) => {
      const seed = strategy === 'dfs' ? seedBase + run : undefined;
      raw.push(trial(level, strategy, run, index + 1, seed));
    });
  }
}

const rows = LEVELS.flatMap(level => {
  const levelTrials = raw.filter(row => row.levelId === level.id);
  const certified = new Set(
    levelTrials.filter(row => row.algorithm !== 'dfs' && row.pathLength !== null).map(row => row.pathLength!),
  );
  assert(certified.size <= 1, `${level.id}: BFS and IDDFS disagree on shortest path length`);
  const optimum = certified.values().next().value ?? null;
  return strategies.map(algorithm => {
    const trials = levelTrials.filter(row => row.algorithm === algorithm);
    const statusCounts = Object.fromEntries(statuses.map(status => [status, trials.filter(row => row.status === status).length]));
    const lengths = trials.flatMap(row => row.pathLength === null ? [] : [row.pathLength]);
    if (optimum !== null) {
      assert(lengths.every(length => length >= optimum), `${level.id}: a result contradicts the certified optimum`);
    }
    const elapsed = trials.map(row => row.elapsedMs);
    return {
      levelId: level.id,
      levelName: level.name,
      algorithm,
      runs: trials.length,
      solved: statusCounts.solved,
      unsolvable: statusCounts.unsolvable,
      limited: statusCounts['expansion-limit'] + statusCounts.timeout + statusCounts['depth-limit'],
      shortestGuaranteed: algorithm !== 'dfs',
      pathLength: lengths.length ? median(lengths) : null,
      pathLengthMin: lengths.length ? Math.min(...lengths) : null,
      pathLengthMax: lengths.length ? Math.max(...lengths) : null,
      optimalRuns: optimum === null ? null : lengths.filter(length => length === optimum).length,
      elapsedMsMedian: median(elapsed),
      elapsedMsMin: Math.min(...elapsed),
      elapsedMsMax: Math.max(...elapsed),
      expandedMedian: median(trials.map(row => row.expanded)),
      generatedMedian: median(trials.map(row => row.generated)),
      frontierPeakMedian: median(trials.map(row => row.frontierPeak)),
      retainedPeakMedian: median(trials.map(row => row.retainedPeak)),
      depthMedian: median(trials.map(row => row.depth)),
      statusCounts,
    };
  });
});

mkdirSync(out, { recursive: true });
writeCsv('runs.csv', raw);
writeCsv('summary.csv', rows.map(({ statusCounts, ...row }) => ({ ...row, ...statusCounts })));
const summary = {
  schemaVersion: 1,
  environment,
  configuration: { repeats, limits, directions: DIRECTIONS, randomizedStrategy: 'dfs' },
  rows,
};
writeFileSync(join(out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
console.table(rows.map(row => ({
  level: row.levelId,
  strategy: row.algorithm,
  solved: `${row.solved}/${row.runs}`,
  moves: row.pathLength ?? '—',
  expanded: row.expandedMedian,
  timeMs: row.elapsedMsMedian.toFixed(2),
})));
console.log(`Recorded ${raw.length} runs in ${out}`);
