import { devNull } from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { TimedSequencer } from './tools/ci/timedSequencer.mjs';

// The Windows CI runner now and then stands still for a minute (2026-11-06, 2026-12-07, 2026-12-09: no test file
// ended for three minutes, and a 0.8 s test without git timed out at 60 s). One more try there; the report marks a
// test that needed it, and a test that is really broken fails twice. The macOS runner too since 2026-12-22: it runs
// three files at once on three cores, and its timing-bound tests failed now and then before that already.
const retry =
  (process.platform === 'win32' || process.platform === 'darwin') &&
  process.env.CI
    ? 1
    : 0;

export default defineConfig({
  test: {
    passWithNoTests: true,
    globalSetup: ['./tools/ci/ownTemp.mjs'],
    // CI's parts (--shard) split by measured time, longest files first (tools/ci/shards.mjs)
    sequence: { sequencer: TimedSequencer },
    projects: [
      {
        test: {
          name: 'main',
          environment: 'node',
          include: [
            'src/main/**/*.test.ts',
            'src/shared/**/*.test.ts',
            'reader/server/**/*.test.ts',
            'tools/art/*.test.ts',
            'tools/forge/*.test.ts',
            'tools/release/*.test.ts',
            'tools/ci/*.test.ts',
            'tools/agents/*.test.ts',
            'tools/wiki/*.test.ts',
          ],
          // tests that run real git are slow on the Windows CI runner (the suite takes ~15 min there, ~4 on macOS);
          // so are the hooks that build their repos (a scaffold is five git calls), which kept vitest's 10 s default
          testTimeout: process.platform === 'win32' ? 60000 : 20000,
          hookTimeout: process.platform === 'win32' ? 60000 : 20000,
          retry,
          // No background git maintenance in test repos: once a repo has 100 loose objects a commit starts one, which
          // writes into .git/objects/pack while the test removes the folder (ENOTEMPTY in afterEach).
          env: {
            GIT_CONFIG_COUNT: '2',
            GIT_CONFIG_KEY_0: 'maintenance.auto',
            GIT_CONFIG_VALUE_0: 'false',
            GIT_CONFIG_KEY_1: 'gc.auto',
            GIT_CONFIG_VALUE_1: '0',
            // Nobody's own settings of Claude Code: a place that cannot be there. The real runs sign in with them.
            ...(Object.keys(process.env).some((k) =>
              k.startsWith('SHELLIE_REAL'),
            )
              ? {}
              : { CLAUDE_CONFIG_DIR: path.join(devNull, 'none') }),
          },
        },
      },
      {
        plugins: [react()],
        test: {
          name: 'renderer',
          environment: 'jsdom',
          include: ['src/renderer/**/*.test.{ts,tsx}'],
          setupFiles: ['src/renderer/test-setup.ts'],
          retry,
          // waitFor allows 5 s per check (test-setup.ts), so a test with a few checks needs more than the default 5 s
          testTimeout: 20000,
        },
      },
      {
        plugins: [react()],
        test: {
          name: 'reader-site',
          environment: 'jsdom',
          include: ['reader/site/**/*.test.{ts,tsx}'],
          setupFiles: ['reader/site/test-setup.ts'],
          retry,
          testTimeout: 20000,
        },
      },
    ],
  },
});
