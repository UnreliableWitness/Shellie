import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { clean, ownTemp } from './ownTemp.mjs';

let base: string;
beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'own-temp-'));
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

it('gives a run a folder of its own, and takes it away with all that is in it', async () => {
  const env: Record<string, string | undefined> = {};
  const done = ownTemp(base, env);
  const [name] = fs.readdirSync(base);
  const own = path.join(base, name);
  expect(env).toEqual({ TMPDIR: own, TEMP: own, TMP: own });
  fs.mkdirSync(path.join(own, 'left', 'behind'), { recursive: true });
  fs.writeFileSync(path.join(own, 'left', 'a.json'), '{}');
  await done();
  expect(fs.readdirSync(base)).toEqual([]);
});

it('cleans up after a run that was stopped, not after one that goes on, and touches nothing else', async () => {
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  const runs = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)']);
  const mine = path.join(base, `st-${gone}-abcdef`);
  const kept = [`st-${runs.pid}-abcdef`, 'st-notes', `x-st-${gone}-abcdef`];
  try {
    for (const p of [mine, ...kept.map((n) => path.join(base, n))])
      fs.mkdirSync(p);
    await clean(base);
    expect(fs.readdirSync(base).sort()).toEqual([...kept].sort());
  } finally {
    runs.kill();
  }
});

it('is where this very test runs', () => {
  expect(path.basename(os.tmpdir())).toMatch(/^st-\d+-/);
});
