/**
 * What Shellie calls a blank task nobody named: things developers say with a smile. Each is its own slug, so it can be
 * a branch and a folder as it is. Nothing rude, and nobody's name.
 */
export const TASK_NAMES: readonly string[] = `
rubber-duck heisenbug yak-shave off-by-one null-island bikeshed stack-overflow race-condition
segfault-sunday works-for-me hello-world foo-bar-baz lorem-ipsum magic-number spaghetti-code rebase-and-pray
merge-conflict detached-head cherry-pick dangling-pointer garbage-day infinite-loop tail-recursion base-case
byte-me bit-flip cosmic-ray kernel-panic blue-screen core-dump stack-trace print-debugging
semicolon-hunt missing-bracket tabs-or-spaces trailing-comma camel-case snake-case kebab-case dark-mode
cache-miss cold-start warm-cache lazy-loading eager-beaver deadlock-dance spin-lock mutex-party
quantum-semicolon schrodingers-test flaky-test green-build red-build friday-deploy hotfix-hero rollback-plan
tech-debt code-smell dead-code god-object singleton-party factory-factory leaky-abstraction duct-tape
binary-star hash-browns salted-hash bloom-filter linked-list balanced-tree red-black-tree heap-of-trouble
big-o small-o-notation halting-problem turing-tarpit dining-philosophers travelling-salesman towers-of-hanoi byzantine-general
sudo-sandwich shebang pipe-dream grep-expectations regex-two-problems cron-job zombie-process orphan-process
fork-bomb-squad exit-vim root-access chmod-seven dot-files home-directory path-not-found permission-denied
teapot-418 not-found-404 bad-gateway ping-pong packet-loss three-way-handshake dns-again localhost
zero-day-cake utf-eight mojibake leap-second unix-epoch time-zones midnight-utc year-2038
coffee-to-code tab-hoarder second-monitor mechanical-keyboard standing-desk todo-later fixme-maybe temporary-fix
final-final-v2 it-compiles undefined-behavior not-a-number truthy-falsy type-any callback-maze promise-land
`
  .trim()
  .split(/\s+/);

/** A name that is not in `taken`; with a number behind it once every name is. */
export function freeTaskName(
  taken: ReadonlySet<string>,
  random: () => number = Math.random,
): string {
  for (let round = 1; ; round++) {
    const free = TASK_NAMES.map((n) =>
      round === 1 ? n : `${n}-${round}`,
    ).filter((n) => !taken.has(n));
    if (free.length > 0) return free[Math.floor(random() * free.length)];
  }
}
