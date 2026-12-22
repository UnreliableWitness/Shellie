/**
 * Importing this makes the tests of the file use the in-memory git of fakeGit.ts: `makeRepo` makes fake repositories,
 * and every GitClient runs its commands in them against the fake (real git everywhere else). A test or describe that
 * needs real git calls `realGit()` first; a describe is named in `realGitFor`. A test that ran a command the fake
 * does not know fails, also when the app swallowed the error.
 */
import { afterAll, afterEach, beforeEach, expect } from 'vitest';
import {
  fakeGitMode,
  installFakeGit,
  resetFakeGit,
  unknownCommands,
} from './fakeGit';

/** Names of describes (or tests) whose tests run real git. */
const realFor = new Set<string>();

installFakeGit();
// registered when the file imports this module, so before any hook of the file that makes a repository
beforeEach((ctx) => {
  let real = false;
  for (
    let t: { name: string; suite?: unknown } | undefined = ctx.task;
    t;
    t = t.suite as typeof t
  )
    real ||= realFor.has(t.name);
  fakeGitMode.on = !real;
});
afterEach(() => {
  const unknown = unknownCommands.splice(0);
  fakeGitMode.on = true;
  resetFakeGit();
  expect(unknown, 'git commands the fake does not know').toEqual([]);
});

/** The tests in describes (or tests) of these names run real git, also in the file's own hooks. Call at the top level. */
export function realGitFor(...names: string[]) {
  for (const n of names) realFor.add(n);
}

/** This test runs real git from here on: call it before making repositories. */
export function realGit() {
  fakeGitMode.on = false;
}

// what ran after the file's last test ended (a late call of a watcher or timer) is held to the same rule
afterAll(() => {
  expect(
    unknownCommands.splice(0),
    'git commands the fake does not know, after the last test',
  ).toEqual([]);
});
