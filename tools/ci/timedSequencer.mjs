// vitest's sequencer for CI: `--shard=i/n` takes part i of splitByTime (tools/ci/shards.mjs) instead of every n-th
// file, and each part starts its longest files first, so a long file does not start last and hold the part up.
import { readFileSync } from 'node:fs';
import { BaseSequencer } from 'vitest/node';
import { relativePath, splitByTime, timingsFor } from './shards.mjs';

function loadSeconds() {
  try {
    const table = JSON.parse(
      readFileSync(new URL('./test-timings.json', import.meta.url), 'utf8'),
    );
    return timingsFor(table, process.platform);
  } catch {
    // no table: every file counts the same, which spreads them by count
    return {};
  }
}

export class TimedSequencer extends BaseSequencer {
  seconds = loadSeconds();

  /** @param {import('vitest/node').TestSpecification} spec */
  path(spec) {
    return relativePath(this.ctx.config.root, spec.moduleId);
  }

  /** @param {import('vitest/node').TestSpecification[]} files */
  async shard(files) {
    const { index, count } = this.ctx.config.shard;
    const parts = splitByTime(
      files.map((s) => this.path(s)),
      this.seconds,
      count,
    );
    const mine = new Set(parts[index - 1]);
    return files.filter((s) => mine.has(this.path(s)));
  }

  /** @param {import('vitest/node').TestSpecification[]} files */
  async sort(files) {
    const guess = Math.max(0, ...Object.values(this.seconds));
    const cost = (s) => this.seconds[this.path(s)] ?? guess;
    return [...files].sort((a, b) => {
      const group =
        a.project.config.sequence.groupOrder -
        b.project.config.sequence.groupOrder;
      if (group) return group;
      if (a.project.name !== b.project.name)
        return a.project.name < b.project.name ? -1 : 1;
      return cost(b) - cost(a) || (a.moduleId < b.moduleId ? -1 : 1);
    });
  }
}
