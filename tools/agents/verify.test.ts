import { describe, expect, it } from 'vitest';
import { parseConfig } from './config.mjs';
import { parseStatus, renderStatus } from './state.mjs';
import {
  VERIFY_ALLOWED_TOOLS,
  parseVerifyResult,
  runPublishVerify,
} from './verify.mjs';
import { NOT_RUN_QUESTION } from './verify-io.mjs';

const bot = 'shellie-agents[bot]';
const now = new Date('2026-12-17T12:00:00Z');

type C = { id: number; user: { login: string }; body: string };

/** The PR's status comment and the activity issue, like the fake of pr.test.ts. */
function fake(prState: Record<string, unknown> = {}) {
  let nextId = 5000;
  const writes: string[] = [];
  const comments: Record<number, C[]> = {
    9: [
      {
        id: 2,
        user: { login: bot },
        body: renderStatus(
          {
            v: 1,
            kind: 'pr',
            issue: 4,
            reviews: { h1: { verdict: 'approve', items: [] } },
            verifyRunning: { sha: 'h1', at: '2026-12-17T10:30:00Z' },
            ...prState,
          },
          'x',
        ),
      },
    ],
  };
  const gh = {
    writes,
    comments,
    failComment: false,
    async listComments(n: number) {
      return comments[n] ?? [];
    },
    async comment(n: number, body: string) {
      if (gh.failComment && n === 9) throw new Error('GitHub said 502');
      writes.push(`comment #${n}`);
      const c = { id: nextId++, user: { login: bot }, body };
      (comments[n] ??= []).push(c);
      return c;
    },
    async editComment(id: number, body: string) {
      writes.push(`edit ${id}`);
      for (const l of Object.values(comments))
        for (const c of l) if (c.id === id) c.body = body;
    },
    /** The PR as it is now: its head may have moved on since the verified commit. */
    liveHead: 'h1',
    async getPull(n: number) {
      return { number: n, head: { sha: gh.liveHead } };
    },
    async findIssueByLabel(label: string) {
      return label === 'agent:activity' ? { number: 900, body: '' } : null;
    },
    async createIssue() {
      return { number: 900, body: '' };
    },
    async editIssueBody() {},
  };
  return gh;
}

const stateOf = (gh: ReturnType<typeof fake>) => {
  const c = [...gh.comments[9]]
    .reverse()
    .find((x) => x.user.login === bot && parseStatus(x.body))!;
  return { state: parseStatus(c.body) as Record<string, any>, body: c.body };
};
/** Comments on the PR other than the status comment. */
const posted = (gh: ReturnType<typeof fake>) =>
  gh.comments[9].filter((c) => !parseStatus(c.body)).map((c) => c.body);

const task = {
  pr: 9,
  issue: 4,
  headSha: 'h1',
  branch: 'agent/issues/4-breaks',
  title: 'Fix (#4)',
  body: 'Fixes #4',
  spec: null,
  reasons: ['high risk'],
  reviewText: '',
  files: ['src/a.ts'],
  appHelper: '',
};
const finding = {
  file: 'src/a.ts',
  line: 3,
  severity: 'important',
  problem: 'Throws on an empty list',
  scenario: 'node -e ... threw',
};
const answer = (over: Record<string, unknown> = {}) => ({
  verdict: 'pass',
  summary: 'Ran the tests and the app.',
  reasons: [
    { reason: 'high risk', verdict: 'pass', checked: 'ran a script; fine' },
  ],
  findings: [],
  ...over,
});
const result = (output: unknown, over: Record<string, unknown> = {}) => ({
  agent: { ok: true, tokens: 10, limited: false, output, ...over },
});

async function publish(
  gh: ReturnType<typeof fake>,
  res: unknown,
  o: { verifier?: string; task?: typeof task } = {},
) {
  const lines: string[] = [];
  await runPublishVerify({
    gh,
    config: parseConfig(`verifier: ${o.verifier ?? 'live'}\n`),
    task: o.task ?? task,
    result: res,
    now,
    summary: (l: string) => lines.push(l),
  } as never);
  return lines;
}

describe('VERIFY_ALLOWED_TOOLS', () => {
  it('lets the verifier run checks and read git, never edit or commit', () => {
    expect(VERIFY_ALLOWED_TOOLS).not.toContain('Edit');
    expect(VERIFY_ALLOWED_TOOLS).not.toContain('Bash');
    for (const t of VERIFY_ALLOWED_TOOLS)
      if (t.startsWith('Bash')) expect(t).toMatch(/^Bash\(.+:\*\)$/);
    for (const banned of ['git add', 'git commit', 'git push', 'git rm'])
      expect(VERIFY_ALLOWED_TOOLS.some((t) => t.includes(banned))).toBe(false);
    expect(VERIFY_ALLOWED_TOOLS).toEqual(
      expect.arrayContaining([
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
      ]),
    );
  });
});

describe('parseVerifyResult', () => {
  it('reads an object with an agent, and nothing else', () => {
    expect(parseVerifyResult(JSON.stringify(result(answer())))).toEqual(
      result(answer()),
    );
    for (const text of [
      'not json',
      '[]',
      '[{"agent":{"ok":true}}]',
      '{}',
      '{"agent":null}',
      '{"agent":[1]}',
      '{"agent":"ok"}',
      'null',
      '42',
      '',
    ])
      expect(parseVerifyResult(text)).toBeNull();
  });
});

describe('runPublishVerify', () => {
  it('takes off only the mark of its own task, not a later one for the same commit', async () => {
    // a late run: decide gave it up and handed out a new verification of h1 at 11:45
    const gh = fake({
      verifyRunning: { sha: 'h1', at: '2026-12-17T11:45:00Z' },
    });
    const lines = await publish(gh, null, {
      task: { ...task, markedAt: '2026-12-17T08:00:00Z' } as typeof task,
    });
    expect(stateOf(gh).state.verifyRunning).toEqual({
      sha: 'h1',
      at: '2026-12-17T11:45:00Z',
    });
    expect(stateOf(gh).state.verifyAttempts).toBeUndefined();
    expect(lines.join('\n')).toContain('was not used');
  });

  it('takes off its own mark when the moment matches', async () => {
    const gh = fake();
    await publish(gh, result(answer()), {
      task: { ...task, markedAt: '2026-12-17T10:30:00Z' } as typeof task,
    });
    expect(stateOf(gh).state.verifyRunning).toBeUndefined();
    expect(stateOf(gh).state.verify.h1).toMatchObject({ verdict: 'pass' });
  });

  it('on a usage limit pauses the agents, clears the run and counts no attempt', async () => {
    const gh = fake();
    await publish(gh, result(undefined, { ok: false, limited: true }));
    const { state, body } = stateOf(gh);
    expect(state.verifyRunning).toBeUndefined();
    expect(state.verifyAttempts).toBeUndefined();
    expect(state.verify).toBeUndefined();
    expect(body).toContain(
      'paused for a usage limit; the verification is tried again after the pause.',
    );
    const activity = gh.comments[900].map((c) => parseStatus(c.body));
    expect(activity.at(-1)).toMatchObject({
      poller: 'pr-task',
      pausedUntil: '2026-12-17T13:00:00.000Z',
    });
  });

  it('counts a run without a result and lets it be tried once more', async () => {
    const gh = fake();
    await publish(gh, null);
    const { state, body } = stateOf(gh);
    expect(state.verifyAttempts).toEqual({ h1: 1 });
    expect(state.verifyRunning).toBeUndefined();
    expect(state.verify).toBeUndefined();
    expect(body).toContain(
      'the verification did not finish; it is tried once more.',
    );
    expect(posted(gh)).toEqual([]);
  });

  it('treats a result that is not an object with an agent as no result', async () => {
    for (const res of [[result(answer())], { agent: 'ok' }, 'pass', {}]) {
      const gh = fake();
      await publish(gh, res);
      expect(stateOf(gh).state.verifyAttempts).toEqual({ h1: 1 });
      expect(stateOf(gh).state.verify).toBeUndefined();
    }
  });

  it('counts a failed agent and an invalid answer', async () => {
    const gh = fake();
    await publish(gh, result(undefined, { ok: false, error: 'timeout' }));
    expect(stateOf(gh).state.verifyAttempts).toEqual({ h1: 1 });
    const gh2 = fake();
    await publish(gh2, result({ verdict: 'pass' }));
    expect(stateOf(gh2).state.verifyAttempts).toEqual({ h1: 1 });
    expect(stateOf(gh2).state.verify).toBeUndefined();
  });

  it('at the second run without a judgement stores the not-run result and says so on the PR', async () => {
    const gh = fake({ verifyAttempts: { h1: 1 } });
    await publish(gh, null);
    const { state } = stateOf(gh);
    expect(state.verifyAttempts).toEqual({ h1: 2 });
    expect(state.verifyRunning).toBeUndefined();
    expect(state.verify.h1).toEqual({
      verdict: 'unsure',
      notRun: true,
      question: NOT_RUN_QUESTION,
      summary: NOT_RUN_QUESTION,
      items: [],
      at: now.toISOString(),
    });
    expect(posted(gh)).toEqual([NOT_RUN_QUESTION]);
  });

  it('stores a live pass, posts the verdict without the shadow line', async () => {
    const gh = fake();
    await publish(gh, result(answer()));
    const { state, body } = stateOf(gh);
    expect(state.verify.h1).toEqual({
      verdict: 'pass',
      at: now.toISOString(),
      summary: 'Ran the tests and the app.',
      items: [],
    });
    expect(state.verifyRunning).toBeUndefined();
    expect(state.timerOff).toBeUndefined();
    expect(body).toContain('verified, merging');
    const [comment] = posted(gh);
    expect(comment).toContain('Agent verification: Passed');
    expect(comment).not.toContain('Shadow mode');
  });

  it('in shadow mode posts the shadow line and says only what was found', async () => {
    const gh = fake();
    await publish(gh, result(answer()), { verifier: 'shadow' });
    expect(stateOf(gh).state.verify.h1.verdict).toBe('pass');
    expect(stateOf(gh).body).toContain('verified (pass)');
    expect(posted(gh)[0]).toContain(
      'Shadow mode: nothing merges because of this verdict.',
    );
  });

  it('passes the held reasons: a pass that leaves one unanswered is stored as unsure', async () => {
    const gh = fake();
    await publish(
      gh,
      result(
        answer({
          reasons: [{ reason: 'other', verdict: 'pass', checked: 'x' }],
          question: 'Was the risky part tested?',
        }),
      ),
    );
    expect(stateOf(gh).state.verify.h1).toMatchObject({
      verdict: 'unsure',
      question: 'Was the risky part tested?',
    });
    expect(stateOf(gh).body).toContain('verified (unsure)');
  });

  it('a live fail with blocking findings goes to the fixer and stops the timer for good', async () => {
    const gh = fake();
    await publish(
      gh,
      result(
        answer({
          verdict: 'fail',
          reasons: [{ reason: 'high risk', verdict: 'fail', checked: 'x' }],
          findings: [finding],
        }),
      ),
    );
    const { state, body } = stateOf(gh);
    expect(state.verify.h1).toMatchObject({
      verdict: 'fail',
      items: [finding],
    });
    expect(state.timerOff).toBe('failed');
    expect(body).toContain('verification failed; the fixer takes it');
  });

  it('a fail in shadow mode also stops the timer; a fail without blocking findings says its verdict', async () => {
    const failed = answer({
      verdict: 'fail',
      findings: [{ ...finding, severity: 'minor' }],
    });
    const gh = fake();
    await publish(gh, result(failed), { verifier: 'shadow' });
    expect(stateOf(gh).state.timerOff).toBe('failed');
    expect(stateOf(gh).body).toContain('verified (fail)');
    const gh2 = fake({ timerOff: 'owner' });
    await publish(gh2, result(failed));
    expect(stateOf(gh2).state.timerOff).toBe('owner');
    expect(stateOf(gh2).body).toContain('verified (fail)');
  });

  it('stores under the verified commit, never the PR head (Review Focus 2)', async () => {
    const gh = fake({ verifyRunning: { sha: 'h1', at: 'x' } });
    // the PR moved on to h2 while h1 was verified: code that reads the live head would store under h2
    gh.liveHead = 'h2';
    await publish(gh, result(answer()), { task: { ...task, headSha: 'h1' } });
    const { state } = stateOf(gh);
    expect(Object.keys(state.verify)).toEqual(['h1']);
    expect(state.verify.h2).toBeUndefined();
  });

  it('writes its own fields on top of the state as it is now', async () => {
    const gh = fake({
      fixRounds: 2,
      timer: { forSha: 'h0', startedAt: 'y' },
      verify: { h0: { verdict: 'unsure', items: [], summary: 's', at: 'z' } },
    });
    await publish(gh, result(answer()));
    const { state } = stateOf(gh);
    expect(state).toMatchObject({
      issue: 4,
      fixRounds: 2,
      reviews: { h1: { verdict: 'approve' } },
      timer: { forSha: 'h0', startedAt: 'y' },
    });
    expect(Object.keys(state.verify).sort()).toEqual(['h0', 'h1']);
  });

  it('leaves the run marker of another commit alone, and stores nothing for a commit the state does not know', async () => {
    const gh = fake({ verifyRunning: { sha: 'h2', at: 'later' } });
    const before = gh.comments[9][0].body;
    const lines = await publish(gh, null);
    const { state } = stateOf(gh);
    expect(state.verifyRunning).toEqual({ sha: 'h2', at: 'later' });
    expect(state.verifyAttempts).toBeUndefined();
    expect(gh.comments[9][0].body).toBe(before);
    expect(lines.join('\n')).toContain('not used');
  });

  it('changes nothing and posts nothing for a result of a commit with no run mark and no entry', async () => {
    for (const verifyRunning of [undefined, { sha: 'h0', at: 'x' }]) {
      const gh = fake({ verifyRunning });
      const before = gh.comments[9][0].body;
      const lines = await publish(
        gh,
        result(
          answer({
            verdict: 'fail',
            reasons: [{ reason: 'high risk', verdict: 'fail', checked: 'x' }],
            findings: [finding],
          }),
        ),
      );
      expect(gh.comments[9][0].body).toBe(before);
      expect(gh.writes).toEqual([]);
      expect(posted(gh)).toEqual([]);
      expect(lines.join('\n')).toContain(
        'PR #9: a verification of h1 was not used: no verification of it was running',
      );
    }
    // a usage limit still pauses the agents (that is about the account), but the PR's state is left alone
    const gh = fake({ verifyRunning: undefined });
    const before = gh.comments[9][0].body;
    await publish(gh, result(undefined, { ok: false, limited: true }));
    expect(gh.comments[9][0].body).toBe(before);
    expect(parseStatus(gh.comments[900].at(-1)!.body)).toMatchObject({
      pausedUntil: '2026-12-17T13:00:00.000Z',
    });
  });

  it('throws unless the task names its held reasons', async () => {
    for (const reasons of [
      undefined,
      [],
      [''],
      ['  '],
      ['high risk', 3],
      'high risk',
    ])
      await expect(
        publish(fake(), result(answer()), {
          task: { ...task, reasons } as never,
        }),
      ).rejects.toThrow('the verify task names no held reasons');
  });

  it('treats a result that claims both an answer and a usage limit as a normal result', async () => {
    const gh = fake();
    await publish(gh, result(answer(), { ok: true, limited: true }));
    const { state } = stateOf(gh);
    expect(state.verify.h1.verdict).toBe('pass');
    expect(gh.comments[900]).toBeUndefined();
  });

  it('a late valid fail replaces any result that is not a fail, stops the timer and is posted', async () => {
    const failed = answer({
      verdict: 'fail',
      reasons: [{ reason: 'high risk', verdict: 'fail', checked: 'x' }],
      findings: [finding],
    });
    const real = { verdict: 'unsure', question: 'q', summary: 's', items: [] };
    const pass = { verdict: 'pass', summary: 's', items: [] };
    for (const existing of [real, pass]) {
      const gh = fake({
        verifyRunning: undefined,
        verify: { h1: existing },
        timer: { forSha: 'h1', startedAt: '2026-12-16T00:00:00Z' },
      });
      await publish(gh, result(failed));
      const { state } = stateOf(gh);
      expect(state.verify.h1).toMatchObject({
        verdict: 'fail',
        items: [finding],
      });
      expect(state.timerOff).toBe('failed');
      expect(state.timer).toBeUndefined();
      expect(posted(gh)).toHaveLength(1);
      expect(posted(gh)[0]).toContain('Agent verification: Failed');
    }
    // the copy carried over a merge of main fails with it, so a carried pass cannot merge the PR
    const gh3 = fake({
      verifyRunning: undefined,
      verify: { h1: pass, h3: { ...pass, carriedFrom: 'h1' } },
    });
    await publish(gh3, result(failed));
    expect(stateOf(gh3).state.verify.h3).toEqual({
      verdict: 'fail',
      at: now.toISOString(),
      items: [finding],
      carriedFrom: 'h1',
    });
    // a fail already on record stays as it is
    const first = { verdict: 'fail', summary: 'first', items: [finding] };
    const gh = fake({ verifyRunning: undefined, verify: { h1: first } });
    await publish(gh, result({ ...failed, summary: 'second' }));
    expect(stateOf(gh).state.verify.h1).toEqual(first);
    expect(posted(gh)).toEqual([]);
  });

  it('a valid late result replaces the not-run result and restarts its timer', async () => {
    const notRun = {
      verdict: 'unsure',
      notRun: true,
      question: NOT_RUN_QUESTION,
      summary: NOT_RUN_QUESTION,
      items: [],
      at: 'earlier',
    };
    const gh = fake({
      verifyRunning: undefined,
      verifyAttempts: { h1: 2 },
      verify: { h1: notRun },
      timer: { forSha: 'h1', startedAt: '2026-12-16T00:00:00Z' },
    });
    await publish(
      gh,
      result(
        answer({
          verdict: 'unsure',
          question: 'Is the import right?',
          reasons: [{ reason: 'high risk', verdict: 'unsure', checked: 'x' }],
        }),
      ),
    );
    const { state } = stateOf(gh);
    expect(state.verify.h1).toMatchObject({
      verdict: 'unsure',
      question: 'Is the import right?',
    });
    expect(state.verify.h1.notRun).toBeUndefined();
    expect(state.verifyAttempts).toEqual({ h1: 2 });
    expect(state.timer).toBeUndefined();
    expect(posted(gh)).toHaveLength(1);
  });

  it('a late result that is not valid, or that meets a real verdict, changes nothing', async () => {
    const notRun = {
      verdict: 'unsure',
      notRun: true,
      question: NOT_RUN_QUESTION,
      summary: NOT_RUN_QUESTION,
      items: [],
      at: 'earlier',
    };
    const gh = fake({
      verifyRunning: undefined,
      verifyAttempts: { h1: 2 },
      verify: { h1: notRun },
    });
    await publish(gh, null);
    expect(stateOf(gh).state.verify.h1).toEqual(notRun);
    expect(stateOf(gh).state.verifyAttempts).toEqual({ h1: 2 });
    expect(posted(gh)).toEqual([]);

    const real = { verdict: 'unsure', question: 'q', summary: 's', items: [] };
    const gh2 = fake({ verifyRunning: undefined, verify: { h1: real } });
    await publish(gh2, result(answer()));
    expect(stateOf(gh2).state.verify.h1).toEqual(real);
    expect(posted(gh2)).toEqual([]);
  });

  it('stores the result even when posting the verdict fails, and says so', async () => {
    const gh = fake();
    gh.failComment = true;
    const lines = await publish(gh, result(answer()));
    expect(stateOf(gh).state.verify.h1.verdict).toBe('pass');
    expect(stateOf(gh).state.verifyRunning).toBeUndefined();
    expect(lines.join('\n')).toContain('GitHub said 502');
  });
});
