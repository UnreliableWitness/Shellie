import { noCodexDeps } from '../test-helpers/codex';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrainJob } from '../../shared/brain';
import { GitClient } from '../services/GitClient';
import {
  isPersonFree,
  MAIL_DECISIONS_MESSAGE,
  parseJobSubject,
} from './brainCommits';
import { BrainJobRunner, type BrainJobDeps } from './jobs';
import {
  addressOf,
  createMailDecisionsHooks,
  splitDecisionsLine,
  MAIL_DECISIONS_FILE,
  readMailDecisions,
} from './mailDecisions';
import { scaffoldBrain } from './scaffold';
import { renderSource } from './sourceFile';

// real git: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const NOISE = 'Takeaways:\n- one\n- {not json}\n';

describe('the decisions of splitDecisionsLine', () => {
  it('reads the last line that is a JSON object with a decisions list, with noise around it', () => {
    const result = `${NOISE}{"decisions": [{"page": "wiki/old.md", "by": "x@example.com"}]}\n- more\n\`{"decisions": [{"page": "wiki/decision-2026-12-14-go-live.md", "by": "Ann@Customer.example"}, {"page": 3}]}\`\n{"other": 1}\n`;
    expect(splitDecisionsLine(result).decisions).toEqual([
      {
        page: 'wiki/decision-2026-12-14-go-live.md',
        by: 'Ann@Customer.example',
      },
    ]);
  });

  it('is null when the line is missing or malformed, and empty for an empty list', () => {
    expect(splitDecisionsLine(NOISE).decisions).toBeNull();
    expect(splitDecisionsLine(null).decisions).toBeNull();
    expect(
      splitDecisionsLine('{"decisions": [{"page": "wiki/a.md"').decisions,
    ).toBeNull();
    expect(splitDecisionsLine('{"decisions": "none"}').decisions).toBeNull();
    expect(splitDecisionsLine(`${NOISE}{"decisions": []}`).decisions).toEqual(
      [],
    );
  });
});

describe('splitDecisionsLine', () => {
  it('takes the line out and keeps the takeaways around it', () => {
    const r = splitDecisionsLine(
      '- one\n- two\n\n{"decisions": [{"page": "wiki/decision-a.md", "by": "a@example.com"}]}\n',
    );
    expect(r.decisions).toEqual([
      { page: 'wiki/decision-a.md', by: 'a@example.com' },
    ]);
    expect(r.rest).toBe('- one\n- two');
    expect(splitDecisionsLine(NOISE)).toEqual({
      decisions: null,
      rest: NOISE,
    });
  });

  it('takes a ```json fence left empty out with the line, and leaves a fence that holds more', () => {
    const line =
      '{"decisions": [{"page": "wiki/decision-a.md", "by": "a@example.com"}]}';
    const fenced = splitDecisionsLine(`- one\n\n\`\`\`json\n${line}\n\`\`\`\n`);
    expect(fenced.decisions).toHaveLength(1);
    expect(fenced.rest).toBe('- one');
    const shared = splitDecisionsLine(
      `- one\n\n\`\`\`json\n{"other": 1}\n${line}\n\`\`\``,
    );
    expect(shared.rest).toBe('- one\n\n```json\n{"other": 1}\n```');
  });
});

describe('addressOf', () => {
  it('takes the address out of a name and address, or a bare address, in lower case', () => {
    expect(addressOf('Ann Peeters <Ann@Customer.example>')).toBe(
      'ann@customer.example',
    );
    expect(addressOf(' bob@example.com ')).toBe('bob@example.com');
    expect(addressOf('Ann Peeters')).toBeNull();
    expect(addressOf('the product owner')).toBeNull();
  });
});

describe('the commit subject', () => {
  it('starts with Brain:, is no job and loses no person’s text', () => {
    expect(MAIL_DECISIONS_MESSAGE).toBe('Brain: mail decisions noted');
    expect(parseJobSubject(MAIL_DECISIONS_MESSAGE)).toBeNull();
    expect(isPersonFree(MAIL_DECISIONS_MESSAGE)).toBe(true);
  });
});

describe('noting a mail’s decisions after its capture', () => {
  const git = new GitClient();
  let dir: string;
  const MAIL = 'sources/2026-12-14-go-live.md';
  const DOC = 'sources/2026-12-14-plan.md';
  const PAGE = 'wiki/decision-2026-12-14-go-live.md';
  const OTHER = 'wiki/decision-2026-12-14-hosting.md';
  const NOW = new Date('2026-12-22T12:00:00.000Z');

  const write = async (rel: string, text: string) => {
    const abs = path.join(dir, ...rel.split('/'));
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, text);
  };
  const head = async () =>
    (await git.run(dir, ['log', '-1', '--format=%s'])).trim();
  const headFiles = async () =>
    (await git.run(dir, ['show', '--name-only', '--format=', 'HEAD']))
      .split('\n')
      .filter(Boolean);
  const commits = async () =>
    Number((await git.run(dir, ['rev-list', '--count', 'HEAD'])).trim());
  const source = (type: 'mail' | 'doc') =>
    renderSource(
      {
        title: 'Go-live',
        source_url: 'file://go-live.eml',
        ingested_at: '2026-12-14T10:00:00.000Z',
        content_type: type,
        sha256: 'abc',
        ...(type === 'mail'
          ? {
              from: 'Ann Peeters <Ann@Customer.example>',
              to: ['Bob Janssens <bob@example.com>'],
              cc: ['carl@customer.example'],
              sent: '2026-12-14T09:00:00.000Z',
              subject: 'Go-live',
            }
          : {}),
      },
      'We go live on 2 February.\n',
    );
  const job = (o: Partial<BrainJob> = {}): BrainJob =>
    ({
      id: 'j1',
      brainId: 'b1',
      kind: 'capture',
      source: MAIL,
      status: 'done',
      result: null,
      ...o,
    }) as BrainJob;
  /** The hooks as main calls them: `take` in the job's commit, then `afterJob` when it ends. */
  const hooks = (changed = vi.fn()) => {
    const h = createMailDecisionsHooks({
      git,
      brainDir: () => dir,
      changed,
      now: () => NOW,
    });
    return {
      afterJob: (j: BrainJob) => {
        h.take(j);
        return h.afterJob(j);
      },
    };
  };
  const line = (entries: { page: string; by: string }[]) =>
    `- takeaway\n\nPages: ${PAGE}\n${JSON.stringify({ decisions: entries })}\n`;

  beforeEach(async () => {
    dir = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-mail-decisions-')),
    );
    await scaffoldBrain(git, dir, 'Acme');
    await write(MAIL, source('mail'));
    await write(DOC, source('doc'));
    await write(PAGE, '---\ntitle: Go-live\n---\n# Go-live\n');
    await write(OTHER, '---\ntitle: Hosting\n---\n# Hosting\n');
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', 'Brain: capture sources/x.md']);
  });
  afterEach(async () => {
    // Windows' git can still hold the folder for a moment after the runner's job: retry, as the other git tests do.
    await fs.rm(dir, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    });
  });

  it('keeps the entries whose sender is in the mail and whose page is a decision page, and commits the file alone', async () => {
    const changed = vi.fn();
    const n = await hooks(changed).afterJob(
      job({
        result: line([
          { page: PAGE, by: 'ann@customer.example' },
          // Someone in copy: their address is the mail's too.
          { page: OTHER, by: 'Carl@Customer.example' },
          // Not one of the mail's addresses.
          { page: OTHER, by: 'eve@elsewhere.example' },
          // A name, not an address.
          { page: PAGE, by: 'Ann Peeters' },
          // Not a decision page, or not there.
          { page: 'wiki/subject-go-live.md', by: 'ann@customer.example' },
          {
            page: 'wiki/decision-2026-12-15-gone.md',
            by: 'ann@customer.example',
          },
          { page: 'wiki/../wiki/decision-x.md', by: 'ann@customer.example' },
        ]),
      }),
    );
    expect(n).toBe(2);
    expect(changed).toHaveBeenCalledWith('b1');
    expect(await readMailDecisions(dir)).toEqual({
      version: 1,
      decisions: [
        {
          page: PAGE,
          by: 'ann@customer.example',
          source: MAIL,
          at: NOW.toISOString(),
        },
        {
          page: OTHER,
          by: 'carl@customer.example',
          source: MAIL,
          at: NOW.toISOString(),
        },
      ],
    });
    expect(await head()).toBe('Brain: mail decisions noted');
    expect(await headFiles()).toEqual([MAIL_DECISIONS_FILE]);
  });

  it('replaces the entry of a page a later mail decided again, and keeps the others', async () => {
    await hooks().afterJob(
      job({
        result: line([
          { page: PAGE, by: 'ann@customer.example' },
          { page: OTHER, by: 'bob@example.com' },
        ]),
      }),
    );
    const LATER = 'sources/2026-12-15-go-live-again.md';
    await write(LATER, source('mail'));
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', 'Brain: add source x']);
    await hooks().afterJob(
      job({
        source: LATER,
        result: line([{ page: PAGE, by: 'carl@customer.example' }]),
      }),
    );
    const f = await readMailDecisions(dir);
    expect(f.decisions.map((d) => [d.page, d.by, d.source])).toEqual([
      [PAGE, 'carl@customer.example', LATER],
      [OTHER, 'bob@example.com', MAIL],
    ]);
  });

  it('does nothing for a missing or malformed line, a source that is no mail, or a job that is not a done capture', async () => {
    const before = await commits();
    const good = line([{ page: PAGE, by: 'ann@customer.example' }]);
    const h = hooks();
    expect(await h.afterJob(job({ result: NOISE }))).toBe(0);
    expect(
      await h.afterJob(job({ result: '{"decisions": [{"page": "wiki/' })),
    ).toBe(0);
    expect(await h.afterJob(job({ result: line([]) }))).toBe(0);
    expect(await h.afterJob(job({ source: DOC, result: good }))).toBe(0);
    expect(await h.afterJob(job({ status: 'failed', result: good }))).toBe(0);
    expect(await h.afterJob(job({ kind: 'lint', result: good }))).toBe(0);
    expect(
      await h.afterJob(job({ source: '../outside.md', result: good })),
    ).toBe(0);
    expect(await commits()).toBe(before);
    expect(
      await fs
        .access(path.join(dir, 'brain', 'mail-decisions.json'))
        .then(() => true)
        .catch(() => false),
    ).toBe(false);
  });

  it('in the runner: the result shown and kept has no decisions line and no address, and the file is written', async () => {
    const h = createMailDecisionsHooks({
      git,
      brainDir: () => dir,
      now: () => NOW,
    });
    const shown: (string | null)[] = [];
    const ended: BrainJob[] = [];
    const answer = `- The go-live moves to 2 February.\n\nPages: ${PAGE}\n{"decisions": [{"page": "${PAGE}", "by": "ann@customer.example"}]}`;
    const runner = new BrainJobRunner({
      platform: {
        claudeCommand: (_c, flags) => ({
          command: 'claude',
          args: flags ?? [],
          env: {},
        }),
        codexCommand: noCodexDeps.codexCommand,
        opencodeCommand: (_b, args) => ({
          command: 'opencode',
          args: args ?? [],
          env: {},
        }),
      },
      run: (async () =>
        JSON.stringify({
          type: 'result',
          subtype: 'success',
          result: answer,
          session_id: 's1',
        })) as BrainJobDeps['run'],
      env: () => ({}),
      usedToday: () => 0,
      cap: () => 500_000,
      brainDir: () => dir,
      model: () => 'sonnet',
      agent: () => 'claude',
      opencodeModel: () => null,
      ...noCodexDeps,
      ready: () => true,
      onChange: (_id, jobs) => {
        for (const j of jobs) if (j.kind === 'capture') shown.push(j.result);
      },
      commit: async (_id, _message, job) => {
        h.take(job);
      },
      beforeJob: async () => undefined,
      afterJob: (j) => {
        if (j.kind !== 'capture') return;
        ended.push({ ...j });
        void h.afterJob(j);
      },
    });
    try {
      runner.enqueue('b1', 'capture', MAIL);
      await vi.waitFor(() => expect(ended).toHaveLength(1), {
        timeout: 30_000,
      });
      expect(ended[0].status).toBe('done');
      expect(ended[0].result).toBe(
        `- The go-live moves to 2 February.\n\nPages: ${PAGE}`,
      );
      for (const r of [...shown, ended[0].result]) {
        expect(r ?? '').not.toContain('{"decisions"');
        expect(r ?? '').not.toContain('@');
      }
      await vi.waitFor(
        async () =>
          expect((await readMailDecisions(dir)).decisions).toEqual([
            {
              page: PAGE,
              by: 'ann@customer.example',
              source: MAIL,
              at: NOW.toISOString(),
            },
          ]),
        { timeout: 30_000 },
      );
    } finally {
      runner.stop();
    }
  });

  it('reads an unreadable file as empty, and drops a malformed entry of the file', async () => {
    await write(MAIL_DECISIONS_FILE, 'not json');
    expect(await readMailDecisions(dir)).toEqual({
      version: 1,
      decisions: [],
    });
    await write(
      MAIL_DECISIONS_FILE,
      JSON.stringify({
        version: 1,
        decisions: [
          { page: OTHER, by: 'bob@example.com', source: MAIL, at: 'x' },
          { page: PAGE },
        ],
      }),
    );
    expect((await readMailDecisions(dir)).decisions).toHaveLength(1);
  });
});
