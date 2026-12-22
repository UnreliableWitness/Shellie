// The verifier (a risky agent PR that waits for the owner, tested for real), as steps of .github/workflows/agents-pr-task.yml:
//   run      (Claude token only)  the verify agent on the PR head, detached; writes verify-result.json and nothing else
//   publish  (App token)          on a fresh machine: store the verdict in the PR's state and post it on the PR
// The run step executes the PR's code, so publish trusts nothing it hands over: the result is checked for shape, the
// answer is validated against the held reasons, and only the PR and commit named in the (trusted) task are touched.
import { execFile as execFileCb } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { recordPause } from './activity.mjs';
import { TASK_POLLER, loadActivity, saveActivity } from './activityStore.mjs';
import { runClaude } from './claude.mjs';
import { parseConfig } from './config.mjs';
import { createGitHub, readTokenFile } from './github.mjs';
import { workDir } from './implement.mjs';
import { statusOf, writeStatus } from './pr.mjs';
import {
  NOT_RUN_QUESTION,
  buildVerifyPrompt,
  validateVerification,
  verifyComment,
} from './verify-io.mjs';

const execFile = promisify(execFileCb);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/**
 * The verifier reads, runs the project's checks and scripts, and reads git. It has no Edit tool and no git add, commit
 * or push; it is told to change no tracked file, and nothing it writes leaves the machine except the result file.
 */
export const VERIFY_ALLOWED_TOOLS = [
  'Read',
  'Write',
  'Glob',
  'Grep',
  'Agent',
  'Bash(npm test:*)',
  'Bash(npm run typecheck:*)',
  'Bash(npm run lint:*)',
  'Bash(npx vitest:*)',
  'Bash(node:*)',
  'Bash(git status:*)',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
];

const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

/**
 * The run step's result file, which comes from the machine that ran the PR's code.
 * @param {string} text
 * @returns {{ agent: Record<string, unknown> } | null} null for anything but an object with an `agent` object
 */
export function parseVerifyResult(text) {
  let x;
  try {
    x = JSON.parse(text);
  } catch {
    return null;
  }
  return isObject(x) && isObject(x.agent) ? x : null;
}

/**
 * The verify agent on the PR head. Its instructions, schema and app helper come from main's checkout, copied before
 * the PR's tree replaces it. Commits nothing, bundles nothing, and runs nothing after the agent ends.
 * @param {{ config: any, task: import('./pr.mjs').VerifyTask }} o
 */
export async function runVerifyJob({ config, task }) {
  const git = (...args) =>
    execFile('git', args, { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
  const schemaText = readFileSync(
    new URL('./schemas/verify.json', import.meta.url),
    'utf8',
  );
  mkdirSync(workDir(), { recursive: true });
  const skillFile = join(workDir(), 'sdlc-verify.md');
  writeFileSync(
    skillFile,
    readFileSync(
      new URL('../../.claude/skills/sdlc-verify/SKILL.md', import.meta.url),
      'utf8',
    ),
  );
  const helperFile = join(workDir(), 'verify-app.mjs');
  writeFileSync(
    helperFile,
    readFileSync(new URL('./verify-app.mjs', import.meta.url), 'utf8'),
  );
  // the real path: the helper only runs when its own URL equals the path it was started by (no symlinked tmp dirs)
  const prompt = buildVerifyPrompt({
    ...task,
    appHelper: realpathSync(helperFile),
  });
  // npm ci ran on main's checkout; a verifiable PR cannot change package-lock.json (an always-owner file)
  await git('checkout', '--detach', task.headSha);
  const agent = await runClaude({
    prompt,
    cwd: ROOT,
    model: config.models.verify,
    maxTurns: config.maxTurns.verify,
    tools: ['Read', 'Write', 'Glob', 'Grep', 'Bash', 'Agent'],
    allowedTools: VERIFY_ALLOWED_TOOLS,
    schema: schemaText,
    systemPromptFile: skillFile,
    timeoutMs: 80 * 60000,
  });
  return { agent };
}

const BLOCKING = ['critical', 'important'];

/**
 * Stores the verifier's result in the PR's state and posts it on the PR. The state is read fresh here and only the
 * verifier's own fields are written on top of it (the poller may have saved others while the verifier ran).
 * @param {{ gh: any, config: any, task: import('./pr.mjs').VerifyTask, result: unknown, now: Date,
 *   summary: (l: string) => void }} o
 */
export async function runPublishVerify({
  gh,
  config,
  task,
  result,
  now,
  summary,
}) {
  const bot = config.botLogin;
  const n = task?.pr;
  // always the commit that was verified, never the PR's head as it is now
  const sha = task?.headSha;
  if (!Number.isInteger(n) || typeof sha !== 'string' || !sha)
    throw new Error('the verify task names no pull request or commit');
  // without the held reasons a pass could not be checked against them
  if (
    !Array.isArray(task.reasons) ||
    !task.reasons.length ||
    !task.reasons.every((r) => typeof r === 'string' && r.trim())
  )
    throw new Error('the verify task names no held reasons');
  const short = sha.slice(0, 7);
  const res = isObject(result) && isObject(result.agent) ? result : null;
  // a result that claims an answer is handled as one, whatever else it claims
  const limited = res?.agent.ok !== true && res?.agent.limited === true;
  if (limited) {
    const store = await loadActivity(gh, {
      botLogin: bot,
      // its own block: the task runs go outside the PR poller's queue, and decide writes the 'fix' block
      poller: TASK_POLLER,
      now,
      maxPerDay: config.maxAgentRunsPerDay,
    });
    await saveActivity(
      gh,
      store,
      recordPause(store.own, now, config.pauseMinutes),
      { now, maxPerDay: config.maxAgentRunsPerDay },
    );
  }

  const found = await statusOf(gh, n, bot);
  let prState = found.status ?? {
    v: 1,
    kind: 'pr',
    issue: task.issue,
    reviews: {},
  };
  // the poller's mark for this run: this commit, and the moment decide handed this task out (a task from before
  // markedAt existed has only the commit); a mark for another commit, or a later one for the same commit, belongs
  // to another run
  const mark = prState.verifyRunning;
  const ownRun =
    mark?.sha === sha &&
    (task.markedAt === undefined || mark.at === task.markedAt);
  const existing = prState.verify?.[sha];
  // a result for a commit the state knows nothing about (no run mark, no result) changes nothing
  if (!ownRun && !existing) {
    summary(
      `PR #${n}: a verification of ${short} was not used: no verification of it was running`,
    );
    return;
  }
  const clearRun = () => {
    if (ownRun) prState = { ...prState, verifyRunning: undefined };
  };
  const save = (line) =>
    writeStatus(gh, n, found.comment, prState, `**Agent PR status:** ${line}`);
  /** A failed comment still leaves the state stored, so the poller does not verify again. */
  const post = async (body) => {
    try {
      await gh.comment(n, body);
    } catch (e) {
      summary(
        `PR #${n}: the verification comment could not be posted: ${e.message}`,
      );
    }
  };

  if (limited) {
    clearRun();
    await save(
      'paused for a usage limit; the verification is tried again after the pause.',
    );
    summary(`PR #${n}: usage limit; agents paused`);
    return;
  }

  const checked =
    res?.agent.ok === true
      ? validateVerification(res.agent.output, task.reasons)
      : null;
  const value = checked?.ok ? checked.value : null;

  // a result for this commit is already stored (the poller gave the run up as lost, or another run answered): a
  // valid result replaces a not-run one, a valid fail replaces anything but a fail; anything else is left as it is
  const lateFail =
    !!existing && value?.verdict === 'fail' && existing.verdict !== 'fail';
  if (existing && !(existing.notRun && value) && !lateFail) {
    if (ownRun) {
      clearRun();
      await save(`a late verification of \`${short}\` was not used.`);
    }
    summary(`PR #${n}: a late verification of ${short} was not used`);
    return;
  }

  if (!value) {
    const why = !res
      ? 'no result (timeout or crash)'
      : res.agent.ok !== true
        ? `the agent failed: ${String(res.agent.error ?? 'unknown error').slice(0, 300)}`
        : `invalid answer: ${checked?.ok === false ? checked.error : 'unknown'}`;
    const attempts = (prState.verifyAttempts?.[sha] ?? 0) + 1;
    clearRun();
    prState = {
      ...prState,
      verifyAttempts: { ...prState.verifyAttempts, [sha]: attempts },
    };
    if (attempts < 2) {
      await save('the verification did not finish; it is tried once more.');
      summary(`PR #${n}: verification of ${short} did not finish: ${why}`);
      return;
    }
    prState = {
      ...prState,
      verify: {
        ...prState.verify,
        [sha]: {
          verdict: 'unsure',
          notRun: true,
          question: NOT_RUN_QUESTION,
          summary: NOT_RUN_QUESTION,
          items: [],
          at: now.toISOString(),
        },
      },
    };
    await save(NOT_RUN_QUESTION);
    await post(NOT_RUN_QUESTION);
    summary(`PR #${n}: verification of ${short} could not run: ${why}`);
    return;
  }

  const live = config.verifier === 'live';
  clearRun();
  // a late fail also reaches the copies carried over from this commit, so a carried pass cannot merge it
  const carriedFail = Object.fromEntries(
    lateFail
      ? Object.entries(prState.verify ?? {})
          .filter(([, r]) => r?.carriedFrom === sha)
          .map(([k]) => [
            k,
            {
              verdict: 'fail',
              at: now.toISOString(),
              items: value.findings,
              carriedFrom: sha,
            },
          ])
      : [],
  );
  prState = {
    ...prState,
    verify: {
      ...prState.verify,
      ...carriedFail,
      [sha]: {
        verdict: value.verdict,
        at: now.toISOString(),
        summary: value.summary,
        ...(value.question !== undefined && { question: value.question }),
        items: value.findings,
      },
    },
    // set once, never cleared; a shown defect stays shown, in shadow too
    ...(value.verdict === 'fail' &&
      !prState.timerOff && { timerOff: 'failed' }),
    // a timer started on the not-run result this replaces starts over, so the owner reads the real result first
    ...(existing && prState.timer?.forSha === sha && { timer: undefined }),
  };
  await save(
    live && value.verdict === 'pass'
      ? 'verified, merging'
      : live &&
          value.verdict === 'fail' &&
          value.findings.some((f) => BLOCKING.includes(f.severity))
        ? 'verification failed; the fixer takes it'
        : `verified (${value.verdict})`,
  );
  await post(verifyComment(value, sha, { shadow: !live }));
  summary(`PR #${n}: verified ${short}: ${value.verdict}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const step = process.argv[2];
  if (step !== 'run' && step !== 'publish') {
    console.error('usage: verify.mjs run | publish');
    process.exit(2);
  }
  const repo = process.env.GITHUB_REPOSITORY ?? 'UnreliableWitness/Shellie';
  const config = parseConfig(
    readFileSync(
      new URL('../../.github/agents/config.yml', import.meta.url),
      'utf8',
    ),
  );
  const out = process.env.GITHUB_STEP_SUMMARY;
  const summary = (line) => {
    console.log(line);
    if (out) appendFileSync(out, `- ${line}\n`);
  };
  // the task comes from the trusted decide job
  const task = JSON.parse(
    readFileSync(join(workDir(), 'verify-task.json'), 'utf8'),
  );
  if (step === 'run') {
    const result = await runVerifyJob({ config, task });
    writeFileSync(
      join(workDir(), 'verify-result.json'),
      JSON.stringify(result, null, 2),
    );
    summary(
      `PR #${task.pr}: verifier ${result.agent.ok ? 'answered' : `failed (${result.agent.error})`}`,
    );
  } else {
    const file = join(workDir(), 'result', 'verify-result.json');
    await runPublishVerify({
      gh: createGitHub(repo, readTokenFile(process.env.AGENTS_GH_TOKEN_FILE)),
      config,
      task,
      result: existsSync(file)
        ? parseVerifyResult(readFileSync(file, 'utf8'))
        : null,
      now: new Date(),
      summary,
    });
  }
}
