import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe.runIf(process.platform === 'darwin' || process.platform === 'win32')(
  'Platform.spawnDetached',
  () => {
    it('spawnDetached starts a process that outlives its parent process', async () => {
      dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-detached-'));
      const flag = path.join(dir, 'flag');
      // The outer child loads this OS's Platform (TypeScript, through jiti), starts the grandchild and exits at once.
      const outer = path.join(dir, 'outer.cjs');
      writeFileSync(
        outer,
        [
          `const jiti = require(${JSON.stringify(createRequire(import.meta.url).resolve('jiti'))})(__filename);`,
          `const { createPlatform } = jiti(${JSON.stringify(path.join(import.meta.dirname, 'index.ts'))});`,
          `const script = "setTimeout(() => require('fs').writeFileSync(" + JSON.stringify(${JSON.stringify(flag)}) + ", 'ok'), 1500)";`,
          `createPlatform().spawnDetached(process.execPath, ['-e', script], { cwd: ${JSON.stringify(dir)}, env: process.env });`,
          'process.exit(0);',
        ].join('\n'),
      );
      const r = spawnSync(process.execPath, [outer], { timeout: 10_000 });
      expect(r.status, String(r.stderr)).toBe(0);
      expect(existsSync(flag)).toBe(false);
      await new Promise((resolve) => setTimeout(resolve, 3000));
      expect(existsSync(flag)).toBe(true);
    }, 20_000);
  },
);
