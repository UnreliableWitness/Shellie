// handlers tests, part 4 of 6 (split so CI can run them on several machines at once).
import { withSettings } from '../test-helpers/writeGuard';
import { rulesIn } from '../test-helpers/opencodeRules';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { LEAK_IN_BRANCH, LEAK_UNCHECKED } from '../../shared/secrets';
import type { CreateTaskInput } from '../../shared/types';
import { fakeCrypto } from '../test-helpers/fakeCrypto';
import { adoClientOf } from '../test-helpers/trackerParts';
import { GitAuthError, GitClient } from '../services/GitClient';
import { TaskStore } from '../services/TaskStore';
import { NoopTelemetry } from '../telemetry/AppInsightsClient';
import { ExitError } from '../agents/run';
import type { WorkspaceDetector } from '../workspaces/WorkspaceDetector';
import { addOrigin, commitFile, git, makeRepo } from '../test-helpers/gitRepo';
import {
  AdoError,
  CODE_WRITE_DENIED,
  type AdoClient,
} from '../services/AdoClient';
import { TrackerError } from '../trackers/TrackerError';
import { prTitle } from '../services/azureRepos';
import { type Services } from './handlers';
import {
  brainServices,
  expectTerminalsKept,
  harness,
  linkedTask,
  realGit,
  telemetryEvents,
  realGitFor,
} from './handlersHarness';

// real git: the prompt holds the branch's log and diff as git writes them
realGitFor('prDrafts:write (headless)');
// real git: the brain is a git repository of its own, read and written through the same GitClient
realGitFor('handlers: finish with a brain');

describe('handlers: finish with a pull request', () => {
  const PR_URL = 'https://dev.azure.com/contoso/P/_git/R/pullrequest/7';
  const finishWithPr = {
    closeTerminals: true,
    removeWorktree: true,
    deleteBranch: true,
    createPullRequest: true,
    // The copied .env is untracked: confirmed, as Finish's danger button does (#244).
    confirmDiscardUnsaved: true,
  };

  async function prHarness(
    remote = 'https://dev.azure.com/contoso/P/_git/R',
    over: Partial<CreateTaskInput> = {},
    services: Partial<Services> = {},
  ) {
    const hx = await harness(fakeCrypto(), services);
    const bare = addOrigin(hx.repo);
    const c = await hx.connections.save({
      organizationUrl: 'https://dev.azure.com/contoso',
      project: 'P',
      pat: 'p',
    });
    await hx.h['repos:setConnection'](hx.added.id, c.id);
    vi.spyOn(hx.services.git, 'remoteUrl').mockResolvedValue(remote);
    const client = adoClientOf(hx.services.trackers, c.id);
    const repositoryId = vi
      .spyOn(client, 'repositoryId')
      .mockResolvedValue('repo-1');
    const findActive = vi
      .spyOn(client, 'findActivePullRequest')
      .mockResolvedValue(null);
    const create = vi.spyOn(client, 'createPullRequest').mockResolvedValue({
      pullRequestId: 7,
      status: 'active',
      isDraft: true,
    });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({ baseRef: 'origin/main', openShell: false, ...over }),
    );
    await done;
    return { ...hx, bare, c, client, repositoryId, findActive, create, t };
  }

  it('reports availability with the target branch', async () => {
    const hx = await prHarness();
    expect(await hx.h['tasks:prAvailability'](hx.t.id)).toEqual({
      available: true,
      reason: null,
      target: 'main',
    });
    vi.mocked(hx.services.git.remoteUrl).mockResolvedValue(
      'https://github.com/contoso/R.git',
    );
    expect(await hx.h['tasks:prAvailability'](hx.t.id)).toEqual({
      available: false,
      reason: 'origin is not an Azure Repos URL',
      target: null,
    });
  });

  it('tells telemetry to scrub the project and repo of the Azure Repos remote', async () => {
    const hx = await prHarness(
      'git@ssh.dev.azure.com:v3/contoso/Other%20Project/azure-repo',
    );
    const seen: string[] = [];
    hx.services.rememberSensitive = (values) => seen.push(...values);
    await hx.h['tasks:prAvailability'](hx.t.id);
    expect(seen).toEqual(
      expect.arrayContaining(['Other Project', 'azure-repo']),
    );
  });

  it('pushes, creates a draft PR linked to the work item, opens it, then cleans up', async () => {
    const hx = await prHarness();
    commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
    await hx.h['tasks:finish'](hx.t.id, finishWithPr);
    expect(git(hx.bare, 'branch', '--list', hx.t.branch).trim()).toContain(
      hx.t.branch,
    );
    expect(hx.repositoryId).toHaveBeenCalledWith('P', 'R');
    expect(hx.findActive).toHaveBeenCalledWith('P', 'repo-1', hx.t.branch);
    expect(hx.create).toHaveBeenCalledWith(
      'P',
      'repo-1',
      expect.objectContaining({
        source: hx.t.branch,
        target: 'main',
        title: prTitle(hx.t),
        workItemId: 48231,
      }),
    );
    const description = hx.create.mock.calls[0][2].description;
    expect(description).toContain('Add the feature');
    expect(description).not.toContain('AI cost');
    expect(hx.opened).toEqual([PR_URL]);
    const [view] = await hx.h['tasks:list']();
    expect(view.status).toBe('done');
    expect(view.pullRequest).toEqual({
      id: 7,
      url: PR_URL,
      repositoryId: 'repo-1',
      project: 'P',
      repo: 'R',
      status: 'active',
      isDraft: true,
    });
    expect(existsSync(hx.t.worktreePath)).toBe(false);
  });

  it('puts the written summary in the PR description above the commits', async () => {
    const hx = await prHarness();
    commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
    await hx.h['tasks:finish'](hx.t.id, {
      ...finishWithPr,
      prSummaries: { home: '## What changed\n- The feature\n\n## Why\nAsked.' },
    });
    const description: string = hx.create.mock.calls[0][2].description;
    expect(description).toMatch(
      /^User Story 48231: Show estimated delivery date\n\n## What changed\n- The feature\n\n## Why\nAsked\.\n\n## Commits\n- [0-9a-f]+ Add the feature/,
    );
  });

  it('refuses to push a branch that adds a stored value unless Finish confirms it', async () => {
    // real git: the leak scan streams a diff from a git process of its own (secrets/leakScan.ts)
    realGit();
    const hx = await prHarness();
    await hx.services.secrets.save({
      scope: 'all',
      name: 'PROD_DB',
      givenTo: ['run'],
      values: { production: { value: 'prod-db-password-9f2c' } },
    });
    commitFile(
      hx.t.worktreePath,
      'config.txt',
      'db=prod-db-password-9f2c\n',
      'Add config',
    );
    const push = vi.spyOn(hx.services.git, 'push');
    const error = await hx.h['tasks:finish'](hx.t.id, finishWithPr).then(
      () => null,
      (e: Error) => e.message,
    );
    expect(error).toContain(LEAK_IN_BRANCH);
    expect(error).not.toMatch(/PROD_DB|prod-db/);
    expect(push).not.toHaveBeenCalled();
    expect(hx.store.state.tasks[0].status).toBe('ready');
    await hx.h['tasks:finish'](hx.t.id, { ...finishWithPr, confirmLeak: true });
    expect(push).toHaveBeenCalledTimes(1);
    expect(hx.store.state.tasks[0].status).toBe('done');
  });

  it('reports a push refused for a stored value with its environment (telemetry)', async () => {
    // real git: the leak scan streams a diff from a git process of its own (secrets/leakScan.ts)
    realGit();
    const tel = telemetryEvents();
    const hx = await prHarness(undefined, undefined, {
      telemetry: tel.telemetry,
    });
    await hx.services.secrets.save({
      scope: 'all',
      name: 'PROD_DB',
      givenTo: ['run'],
      values: { production: { value: 'prod-db-password-9f2c' } },
    });
    commitFile(
      hx.t.worktreePath,
      'config.txt',
      'db=prod-db-password-9f2c\n',
      'Add config',
    );
    await hx.h['tasks:finish'](hx.t.id, finishWithPr).catch(() => undefined);
    expect(tel.named('secrets.leakDetected')).toEqual([
      [
        'secrets.leakDetected',
        { where: 'push', environment: 'production' },
        undefined,
      ],
    ]);
  });

  it('refuses a value one commit added and a later one removed: the push sends the history', async () => {
    // real git: the leak scan streams a diff from a git process of its own (secrets/leakScan.ts)
    realGit();
    const hx = await prHarness();
    await hx.services.secrets.save({
      scope: 'all',
      name: 'PROD_DB',
      givenTo: ['run'],
      values: { production: { value: 'prod-db-password-9f2c' } },
    });
    commitFile(
      hx.t.worktreePath,
      'config.txt',
      'db=prod-db-password-9f2c\n',
      'Add',
    );
    commitFile(hx.t.worktreePath, 'config.txt', 'db=from-env\n', 'Remove');
    const push = vi.spyOn(hx.services.git, 'push');
    await expect(hx.h['tasks:finish'](hx.t.id, finishWithPr)).rejects.toThrow(
      LEAK_IN_BRANCH,
    );
    expect(push).not.toHaveBeenCalled();
  });

  it('refuses a branch it cannot check (no base, or git failing) unless confirmed', async () => {
    // real git: the leak scan streams a diff from a git process of its own (secrets/leakScan.ts); on the fake every base would fail, so the second half would pass vacuously
    realGit();
    const hx = await prHarness();
    await hx.services.secrets.save({
      scope: 'all',
      name: 'PROD_DB',
      givenTo: ['run'],
      values: { production: { value: 'prod-db-password-9f2c' } },
    });
    commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
    const push = vi.spyOn(hx.services.git, 'push');
    const base = vi.spyOn(hx.services.git, 'resolveBase');
    base.mockResolvedValue(null);
    await expect(hx.h['tasks:finish'](hx.t.id, finishWithPr)).rejects.toThrow(
      LEAK_UNCHECKED,
    );
    // A base git does not know: `git log` fails.
    base.mockResolvedValue('0'.repeat(40));
    await expect(hx.h['tasks:finish'](hx.t.id, finishWithPr)).rejects.toThrow(
      LEAK_UNCHECKED,
    );
    expect(push).not.toHaveBeenCalled();
    await hx.h['tasks:finish'](hx.t.id, { ...finishWithPr, confirmLeak: true });
    expect(push).toHaveBeenCalledTimes(1);
    expect(hx.store.state.tasks[0].status).toBe('done');
  });

  it("writes the answer in the agent tab's folder and types one line, or says why not", async () => {
    const hx = await prHarness();
    await hx.store.update((st) => {
      st.tasks[0].terminals.push({
        id: 'c1',
        kind: 'claude',
        label: 'Claude Code',
      });
    });
    const typed: [string, string][] = [];
    const noted: [string, string][] = [];
    hx.services.onTerminalInput = (id, data) => {
      noted.push([id, data]);
    };
    let view = { state: 'done' as const, typed: false, quietFor: 60_000 };
    hx.services.tabActivity = {
      view: () => view,
      onState: () => () => undefined,
    };
    hx.services.terminals.isRunning = () => true;
    hx.services.terminals.write = (id: string, data: string) => {
      typed.push([id, data]);
    };

    expect(
      await hx.h['brain:sendAnswer'](
        hx.t.id,
        'What was decided?',
        'Semicolons.',
      ),
    ).toEqual({ ok: true, terminalId: 'c1' });
    const file = path.join(hx.t.worktreePath, '.shellie', 'brain-answer-1.md');
    expect(readFileSync(file, 'utf8')).toContain('Semicolons.');
    // The typed line counts as text in the prompt: the next pick must not type over it.
    expect(noted).toEqual([['c1', typed[0]?.[1]]]);
    expect(typed).toEqual([
      [
        'c1',
        'Read .shellie/brain-answer-1.md: what the project\'s brain says about "What was decided?"',
      ],
    ]);

    await hx.h['brain:sendAnswer'](hx.t.id, 'Again?', 'Yes.');
    expect(
      existsSync(path.join(hx.t.worktreePath, '.shellie', 'brain-answer-2.md')),
    ).toBe(true);

    view = { ...view, typed: true };
    expect(await hx.h['brain:sendAnswer'](hx.t.id, 'Q', 'A')).toEqual({
      ok: false,
      reason: 'typing',
    });
    expect(typed).toHaveLength(2);
    expect(
      existsSync(path.join(hx.t.worktreePath, '.shellie', 'brain-answer-3.md')),
    ).toBe(false);
  });

  describe('prDrafts:write (headless)', () => {
    const result = (text: string) =>
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: text,
      });

    it("asks Claude Code with the branch, the work item and the developer's requests", async () => {
      const events: [string, unknown, unknown][] = [];
      const hx = await prHarness(undefined, undefined, {
        telemetry: {
          ...NoopTelemetry,
          event: (name, props, m) => events.push([name, props, m]),
        },
      });
      commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
      const sessions = mkdtempSync(path.join(os.tmpdir(), 'shellie-sess-'));
      const log = path.join(sessions, 'abc.jsonl');
      writeFileSync(
        log,
        `${JSON.stringify({ type: 'user', message: { content: 'Show the delivery date on the PDP' } })}\n`,
      );
      hx.services.claudeSessionFile = (id) => (id === 'abc' ? log : null);
      await hx.store.update((st) => {
        st.tasks[0].terminals.push({
          id: 'c1',
          kind: 'claude',
          label: 'Claude Code',
          sessionId: 'abc',
        });
      });
      const calls: {
        args: string[];
        cwd: string;
        input: string;
        env?: Record<string, string>;
      }[] = [];
      hx.services.runAgent = async (cmd, o) => {
        calls.push({ args: cmd.args, cwd: o.cwd, input: o.input, env: o.env });
        return result('```markdown\n## What changed\n- Dates\n```');
      };
      const r = await hx.h['prDrafts:write'](hx.t.id, 'home');
      expect(r).toMatchObject({
        status: 'ready',
        source: 'headless',
        text: '## What changed\n- Dates',
        error: null,
      });
      expect(calls).toHaveLength(1);
      expect(calls[0].cwd).toBe(hx.t.worktreePath);
      expect(calls[0].args.join(' ')).toContain('-p');
      expect(calls[0].input).toContain(
        'User Story 48231: Show estimated delivery date',
      );
      expect(calls[0].input).toContain('Show the delivery date on the PDP');
      expect(calls[0].input).toContain('Add the feature');
      expect(calls[0].input).toContain('+a');
      // The run's usage counts for the task.
      expect(calls[0].env?.OTEL_RESOURCE_ATTRIBUTES).toBe(
        `shellie.task.id=${hx.t.id},shellie.source=pr-summary`,
      );
      expect(calls[0].env?.CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBe('1');
      expect(events).toContainEqual([
        'pr.summary',
        { ok: true, source: 'headless', reason: 'no-tab', agent: 'claude' },
        expect.objectContaining({ chars: 23 }),
      ]);
    });

    it('drafts a work item from what was done, as the task’s cost, also once its folder is gone', async () => {
      const hx = await prHarness();
      commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
      const calls: { cwd: string; input: string; env?: object }[] = [];
      hx.services.runAgent = async (_cmd, o) => {
        calls.push({ cwd: o.cwd, input: o.input, env: o.env });
        // It can read where it stands, and nothing of the task's is there.
        expect(existsSync(o.cwd)).toBe(true);
        return result('Show the date\n\nThe page says when it comes.');
      };
      const draft = {
        title: 'Show the date',
        text: 'The page says when it comes.',
      };
      expect(await hx.h['tasks:draftItem'](hx.t.id)).toEqual(draft);
      expect(calls[0].cwd).toBe(hx.t.worktreePath);
      expect(calls[0].input).toContain('Add the feature');
      expect(calls[0].env).toMatchObject({
        OTEL_RESOURCE_ATTRIBUTES: `shellie.task.id=${hx.t.id},shellie.source=pr-summary`,
      });
      await hx.store.update((st) => {
        st.tasks[0].status = 'done';
        st.tasks[0].worktreePath = path.join(hx.t.worktreePath, 'gone');
        st.tasks[0].summary = {
          commits: [{ sha: 'a1b2c3d', subject: 'Add the date' }],
          commitCount: 1,
          filesChanged: 1,
          insertions: 1,
          deletions: 0,
          pushed: true,
          upstream: null,
          baseKnown: true,
        };
      });
      expect(await hx.h['tasks:draftItem'](hx.t.id)).toEqual(draft);
      expect(calls[1].input).toContain('Add the date');
      expect(calls[1].cwd).not.toContain(hx.t.worktreePath);
      expect(existsSync(calls[1].cwd)).toBe(false);
      hx.services.runAgent = async () => result('No idea');
      expect(await hx.h['tasks:draftItem'](hx.t.id)).toEqual({
        error: 'The agent gave no title and text',
      });
    });

    it.each(['tasks:finish', 'tasks:discard'] as const)(
      'stops a running draft and waits for its agent before %s removes the folder',
      async (how) => {
        const hx = await prHarness();
        commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
        let started = () => {};
        const runs = new Promise<void>((r) => {
          started = r;
        });
        let wasThere: boolean | null = null;
        hx.services.runAgent = (_cmd, o) =>
          new Promise((_r, no) => {
            o.signal!.addEventListener('abort', () =>
              setTimeout(() => {
                wasThere = existsSync(hx.t.worktreePath);
                no(new Error('stopped'));
              }, 50),
            );
            started();
          });
        const draft = hx.h['tasks:draftItem'](hx.t.id);
        await runs;
        if (how === 'tasks:discard') await hx.h[how](hx.t.id, true);
        else
          await hx.h[how](hx.t.id, {
            closeTerminals: true,
            removeWorktree: true,
            deleteBranch: false,
            confirmDiscardUnsaved: true,
          });
        expect(wasThere).toBe(true);
        expect(await draft).toBeNull();
        expect(existsSync(hx.t.worktreePath)).toBe(false);
      },
    );

    describe('the text for the invoice', () => {
      const opts = {
        closeTerminals: true,
        removeWorktree: true,
        deleteBranch: false,
        confirmDiscardUnsaved: true,
      };
      const textOf = (hx: Awaited<ReturnType<typeof prHarness>>) =>
        hx.store.state.tasks.find((t) => t.id === hx.t.id)?.invoice;

      it('is drafted beside Finish, which does not wait for it, and lands on the finished task', async () => {
        const hx = await prHarness();
        commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
        let answer!: (out: string) => void;
        const runs: { cwd: string; input: string }[] = [];
        hx.services.runAgent = (_cmd, o) => {
          runs.push({ cwd: o.cwd, input: o.input });
          return new Promise((r) => (answer = r));
        };
        expect(await hx.h['invoice:open'](hx.t.id)).toMatchObject({
          asked: true,
          state: 'writing',
          language: 'English',
        });
        // At once: what it is written from is still being gathered in the folder that goes.
        await hx.h['tasks:finish'](hx.t.id, opts);
        expect(existsSync(hx.t.worktreePath)).toBe(false);
        await vi.waitFor(() => expect(runs).toHaveLength(1));
        expect(runs[0].input).toContain('Add the feature');
        expect(runs[0].cwd).not.toContain(hx.t.worktreePath);
        answer(result('Visitors see the date.'));
        await vi.waitFor(() =>
          expect(textOf(hx)).toMatchObject({
            text: 'Visitors see the date.',
            read: false,
          }),
        );
        expect(await hx.h['invoice:read'](hx.t.id)).toMatchObject({
          read: true,
          state: 'drafted',
        });
      });

      it('is what stood on the page, and read', async () => {
        const hx = await prHarness();
        commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
        hx.services.runAgent = async () => result('Visitors see the date.');
        await hx.h['invoice:open'](hx.t.id);
        await vi.waitFor(() => expect(textOf(hx)?.text).toBeTruthy());
        await hx.h['tasks:finish'](hx.t.id, {
          ...opts,
          invoiceText: 'Visitors see the day.',
        });
        expect(textOf(hx)).toMatchObject({
          text: 'Visitors see the day.',
          read: true,
          typed: true,
        });
      });

      it('is on the list of what the export leaves out until a person read it', async () => {
        const hx = await prHarness();
        commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
        hx.services.runAgent = async () => result('Visitors see the date.');
        const q = {
          from: new Date(Date.now() - 86_400_000).toISOString(),
          to: new Date(Date.now() + 86_400_000).toISOString(),
          groupBy: 'customer' as const,
          billableOnly: true,
        };
        await hx.h['invoice:open'](hx.t.id);
        expect(await hx.h['invoice:unread'](q)).toEqual([]);
        await hx.h['tasks:finish'](hx.t.id, opts);
        await vi.waitFor(async () =>
          expect(await hx.h['invoice:unread'](q)).toEqual([
            { taskId: hx.t.id, name: expect.any(String), hasText: true },
          ]),
        );
        await hx.h['invoice:read'](hx.t.id);
        expect(await hx.h['invoice:unread'](q)).toEqual([]);
      });

      it('takes a language for the project', async () => {
        const hx = await prHarness(undefined, {}, { locale: () => 'nl-BE' });
        expect((await hx.h['invoice:get'](hx.t.id)).language).toBe('Dutch');
        expect(
          (await hx.h['invoice:language'](hx.t.id, 'french')).language,
        ).toBe('French');
        expect(hx.connections.get(hx.c.id).invoiceLanguage).toBe('French');
      });
    });

    it('asks no agent for a work item when nothing was said or done', async () => {
      const hx = await prHarness();
      let asked = 0;
      hx.services.runAgent = async () => {
        asked++;
        return result('A\n\nB');
      };
      expect(await hx.h['tasks:draftItem'](hx.t.id)).toEqual({
        error: 'Shellie found nothing yet to draft it from',
      });
      expect(asked).toBe(0);
    });

    it('denies Claude the secret files and masks stored values in the prompt and the text', async () => {
      const hx = await prHarness();
      const value = 'sk_live_abcdefghijkl0b3d';
      await hx.services.secrets.save({
        scope: { repoId: hx.added.id },
        name: 'STRIPE_KEY',
        givenTo: ['run'],
        values: { development: { value } },
      });
      commitFile(
        hx.t.worktreePath,
        'feature.txt',
        `key=${value}\n`,
        'Add the feature',
      );
      writeFileSync(
        path.join(hx.t.worktreePath, '.env'),
        `STRIPE_KEY=${value}\n`,
      );
      let call: { settings: string; input: string } | null = null;
      hx.services.runAgent = async (cmd, o) => {
        // Quoted for the platform's shell. The file is there while Claude Code runs.
        const [file] = /[^\s'"]+settings\.json/.exec(cmd.args.join(' '))!;
        call = { settings: readFileSync(file, 'utf8'), input: o.input };
        return result(`## What changed\n- Uses ${value}`);
      };
      const r = await hx.h['prDrafts:write'](hx.t.id, 'home');
      expect(call!.input).not.toContain(value);
      expect(call!.input).toContain('[STRIPE_KEY]');
      expect(r.text).not.toContain(value);
      expect(r.text).toContain('[STRIPE_KEY]');
      expect(JSON.parse(call!.settings).permissions.deny).toContain(
        'Read(./.env)',
      );
    });

    it("adds the repo's style file to the prompt", async () => {
      const hx = await prHarness();
      commitFile(
        hx.t.worktreePath,
        '.shellie-pr.md',
        'Always end with a Testing section.\n',
        'Add the style',
      );
      let input = '';
      hx.services.runAgent = async (_cmd, o) => {
        input = o.input;
        return result('ok');
      };
      await hx.h['prDrafts:write'](hx.t.id, 'home');
      expect(input).toContain('Always end with a Testing section.');
    });

    it('gives the reason, never throws, when the writer fails', async () => {
      const events: [string, unknown][] = [];
      const hx = await prHarness(undefined, undefined, {
        telemetry: {
          ...NoopTelemetry,
          event: (name, props) => events.push([name, props]),
        },
      });
      commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
      hx.services.runAgent = async () => {
        throw new ExitError('Claude Code (claude) was not found', 127, '');
      };
      expect(await hx.h['prDrafts:write'](hx.t.id, 'home')).toMatchObject({
        status: 'failed',
        text: '',
        error: 'Neither Claude Code nor OpenCode was found',
      });
      hx.services.runAgent = async () => {
        throw new Error('timed out after 120 s');
      };
      await hx.h['prDrafts:write'](hx.t.id, 'home');
      hx.services.runAgent = async () => result('   ');
      expect((await hx.h['prDrafts:write'](hx.t.id, 'home')).status).toBe(
        'failed',
      );
      expect(
        events.filter((e) => e[0] === 'pr.summary').map((e) => e[1]),
      ).toEqual([
        {
          ok: false,
          source: 'headless',
          reason: 'no-tab',
          failure: 'no-agent',
        },
        {
          ok: false,
          source: 'headless',
          reason: 'no-tab',
          agent: 'claude',
          failure: 'timeout',
        },
        {
          ok: false,
          source: 'headless',
          reason: 'no-tab',
          agent: 'claude',
          failure: 'empty',
        },
      ]);
    });

    it('writes with OpenCode when Claude Code is not installed, reading only', async () => {
      const hx = await prHarness();
      commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
      writeFileSync(path.join(hx.t.worktreePath, '.env'), 'X=1\n');
      const calls: {
        command: string;
        args: string[];
        input: string;
        env?: Record<string, string>;
      }[] = [];
      hx.services.runAgent = withSettings(async (cmd, o) => {
        calls.push({
          command: cmd.command,
          args: cmd.args,
          input: o.input,
          env: o.env,
        });
        if (calls.length === 1)
          throw new ExitError('Claude Code (claude) was not found', 127, '');
        return [
          JSON.stringify({ type: 'step_start', sessionID: 'ses_1' }),
          JSON.stringify({
            type: 'text',
            sessionID: 'ses_1',
            part: { type: 'text', text: '## What changed\n- OpenCode' },
          }),
        ].join('\n');
      });
      const r = await hx.h['prDrafts:write'](hx.t.id, 'home');
      expect(r).toMatchObject({
        status: 'ready',
        text: '## What changed\n- OpenCode',
      });
      expect(calls).toHaveLength(2);
      expect([calls[1].command, ...calls[1].args].join(' ')).toMatch(
        /opencode.*run.*--format.*json.*Shellie PR description/,
      );
      expect(calls[1].input).toContain('Add the feature');
      const permission = rulesIn(calls[1].env!.OPENCODE_CONFIG_CONTENT);
      expect(permission).toMatchObject({
        edit: 'deny',
        bash: 'deny',
        webfetch: 'deny',
      });
      expect(Object.keys(permission.read ?? {})).toEqual(
        expect.arrayContaining(['*']),
      );
    });

    it("feeds the work item text and the agent's answers, not Shellie's own requests", async () => {
      const hx = await prHarness();
      commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
      mkdirSync(path.join(hx.t.worktreePath, '.shellie'), { recursive: true });
      writeFileSync(
        path.join(hx.t.worktreePath, '.shellie', 'task.md'),
        '## Work item\n\n### Acceptance criteria\n\nThe date shows under the price.\n',
      );
      const sessions = mkdtempSync(path.join(os.tmpdir(), 'shellie-sess-'));
      const log = path.join(sessions, 'abc.jsonl');
      const line = (type: string, content: unknown) =>
        JSON.stringify({ type, message: { content } });
      writeFileSync(
        log,
        [
          line('user', 'Show the delivery date'),
          line('assistant', [
            {
              type: 'text',
              text: 'I read it from the stock API and cache it for 5 minutes.',
            },
          ]),
          line(
            'user',
            'Shellie: write the pull request description as asked in .shellie/pr-request-1.md',
          ),
          line('assistant', [{ type: 'text', text: 'OLD REPLY' }]),
        ].join('\n') + '\n',
      );
      hx.services.claudeSessionFile = (id) => (id === 'abc' ? log : null);
      await hx.store.update((st) => {
        st.tasks[0].terminals.push({
          id: 'c1',
          kind: 'claude',
          label: 'Claude Code',
          sessionId: 'abc',
        });
      });
      let input = '';
      hx.services.runAgent = async (_cmd, o) => {
        input = o.input;
        return result('ok');
      };
      await hx.h['prDrafts:write'](hx.t.id, 'home');
      expect(input).toContain('The date shows under the price.');
      expect(input).toContain('Agent: I read it from the stock API');
      expect(input).not.toContain('OLD REPLY');
      expect(input).not.toContain('pr-request-1.md');
    });

    it('keeps drafts for the page, and Skip ends one', async () => {
      const hx = await prHarness();
      commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
      hx.services.runAgent = async () => result('Text');
      await hx.h['prDrafts:write'](hx.t.id, 'home');
      expect(await hx.h['prDrafts:get'](hx.t.id)).toEqual({
        home: expect.objectContaining({ status: 'ready', text: 'Text' }),
      });
      await hx.h['prDrafts:edit'](hx.t.id, 'home', 'Mine');
      expect((await hx.h['prDrafts:get'](hx.t.id)).home.text).toBe('Mine');
      await hx.h['prDrafts:skip'](hx.t.id, 'home');
      expect((await hx.h['prDrafts:get'](hx.t.id)).home.status).toBe('skipped');
    });
  });

  it('records the branch as pushed in the Done summary, since the PR pushed it', async () => {
    const hx = await prHarness();
    commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
    await hx.h['tasks:finish'](hx.t.id, finishWithPr);
    const [view] = await hx.h['tasks:list']();
    expect(view.summary).toMatchObject({
      pushed: true,
      upstream: `origin/${hx.t.branch}`,
      commitCount: 1,
    });
  });

  it('links an existing active PR instead of creating another', async () => {
    const hx = await prHarness();
    hx.findActive.mockResolvedValue({
      pullRequestId: 3,
      status: 'active',
      isDraft: false,
    });
    await hx.h['tasks:finish'](hx.t.id, finishWithPr);
    expect(hx.create).not.toHaveBeenCalled();
    const [view] = await hx.h['tasks:list']();
    expect(view.pullRequest).toMatchObject({ id: 3, isDraft: false });
    expect(hx.opened).toEqual([
      'https://dev.azure.com/contoso/P/_git/R/pullrequest/3',
    ]);
  });

  it('stops Finish before cleanup when the push is rejected', async () => {
    // real git: clones the repository with git
    realGit();
    const hx = await prHarness('https://dev.azure.com/contoso/P/_git/R', {
      openShell: true,
    });
    commitFile(hx.t.worktreePath, 'mine.txt', 'a\n', 'Mine');
    git(hx.t.worktreePath, 'push', '-q', 'origin', hx.t.branch);
    const other = path.join(path.dirname(hx.bare), 'other');
    git(
      path.dirname(hx.bare),
      'clone',
      '-q',
      '-b',
      hx.t.branch,
      hx.bare,
      'other',
    );
    git(other, 'config', 'user.email', 'tests@shellie.local');
    git(other, 'config', 'user.name', 'Shellie tests');
    commitFile(other, 'theirs.txt', 'b\n', 'Theirs');
    git(other, 'push', '-q', 'origin', hx.t.branch);
    git(hx.t.worktreePath, 'commit', '-q', '--amend', '-m', 'Mine again');
    const kill = vi.spyOn(hx.terminals, 'kill');
    await expect(hx.h['tasks:finish'](hx.t.id, finishWithPr)).rejects.toThrow(
      /^Pull request not created: [^]*rejected/,
    );
    expect(hx.store.state.tasks[0].status).toBe('ready');
    expect(hx.store.state.tasks[0].pullRequest).toBeNull();
    expect(existsSync(hx.t.worktreePath)).toBe(true);
    expect(kill).not.toHaveBeenCalled();
    expectTerminalsKept(hx.store, hx.terminals, hx.t.id, 1);
    expect(hx.create).not.toHaveBeenCalled();
    expect(hx.opened).toEqual([]);
    kill.mockRestore();
    await hx.terminals.killAllForTask(hx.t.id);
  });

  it('stops Finish before cleanup when the push hangs past its timeout', async () => {
    // real git: a pre-push hook makes git hang
    realGit();
    const hx = await prHarness();
    commitFile(hx.t.worktreePath, 'mine.txt', 'a\n', 'Mine');
    const hook = path.join(hx.repo, '.git', 'hooks', 'pre-push');
    writeFileSync(hook, '#!/bin/sh\nsleep 10\n');
    chmodSync(hook, 0o755);
    (hx.services.git as { pushTimeoutMs: number }).pushTimeoutMs = 300;
    await expect(hx.h['tasks:finish'](hx.t.id, finishWithPr)).rejects.toThrow(
      'Pull request not created: git push timed out after 0.3 s (a credential prompt may be waiting)',
    );
    expect(hx.store.state.tasks[0].status).toBe('ready');
    expect(existsSync(hx.t.worktreePath)).toBe(true);
    expect(hx.create).not.toHaveBeenCalled();
  });

  it('stops Finish before cleanup when the PR call fails', async () => {
    const hx = await prHarness();
    hx.create.mockRejectedValue(
      new AdoError('unauthorized', '_apis/git', CODE_WRITE_DENIED, 403),
    );
    await expect(hx.h['tasks:finish'](hx.t.id, finishWithPr)).rejects.toThrow(
      'Pull request not created: The token cannot create pull requests (needs Code: Read & write)',
    );
    expect(hx.store.state.tasks[0].status).toBe('ready');
    expect(existsSync(hx.t.worktreePath)).toBe(true);
  });

  it('names a target branch gone from origin before asking Azure DevOps (#342)', async () => {
    const hx = await prHarness();
    commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
    git(hx.bare, 'update-ref', '-d', 'refs/heads/main');
    await expect(hx.h['tasks:finish'](hx.t.id, finishWithPr)).rejects.toThrow(
      'Pull request not created: target branch main no longer exists on origin; pick another base branch',
    );
    expect(hx.create).not.toHaveBeenCalled();
    expect(hx.store.state.tasks[0].status).toBe('ready');
    expect(existsSync(hx.t.worktreePath)).toBe(true);
  });

  it('names the missing branch when Azure DevOps rejects the PR for it, with status and code (#342)', async () => {
    const tel = telemetryEvents();
    const hx = await prHarness(undefined, undefined, {
      telemetry: tel.telemetry,
    });
    commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
    hx.create.mockImplementation(async () => {
      // The branch went away between the check and the POST.
      git(hx.bare, 'update-ref', '-d', 'refs/heads/main');
      throw new AdoError(
        'http',
        '_apis/git/repositories/repo-1/pullrequests',
        'Azure DevOps returned 400: TF401398: The pull request cannot be activated because the source and/or the target branch no longer exists, or the requested refs are not branches',
        400,
      );
    });
    await expect(hx.h['tasks:finish'](hx.t.id, finishWithPr)).rejects.toThrow(
      'Pull request not created: target branch main no longer exists on origin; pick another base branch',
    );
    expect(hx.store.state.tasks[0].status).toBe('ready');
    expect(tel.named('pr.failed')).toEqual([
      ['pr.failed', { kind: 'http', status: 400, code: 'TF401398' }, undefined],
    ]);
  });

  it('records a tracker error by its kind and status, not as git', async () => {
    const tel = telemetryEvents();
    const hx = await prHarness(undefined, undefined, {
      telemetry: tel.telemetry,
    });
    commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
    hx.create.mockRejectedValue(
      new TrackerError('unauthorized', 'Sign in to GitHub again.', 401),
    );
    await expect(hx.h['tasks:finish'](hx.t.id, finishWithPr)).rejects.toThrow();
    expect(tel.named('pr.failed')).toEqual([
      ['pr.failed', { kind: 'unauthorized', status: 401 }, undefined],
    ]);
  });

  it('names both branches when Azure DevOps says one is gone and origin has both (#342)', async () => {
    const hx = await prHarness();
    hx.create.mockRejectedValue(
      new AdoError(
        'http',
        '_apis/git',
        'Azure DevOps returned 400: TF401398: The pull request cannot be activated because the source and/or the target branch no longer exists',
        400,
      ),
    );
    await expect(hx.h['tasks:finish'](hx.t.id, finishWithPr)).rejects.toThrow(
      `Pull request not created: Azure DevOps says source branch ${hx.t.branch} or target branch main no longer exists`,
    );
  });

  it('refuses a PR when pull requests are unavailable, and cleans up nothing', async () => {
    const hx = await prHarness('https://github.com/contoso/R.git');
    const push = vi.spyOn(hx.services.git, 'push');
    await expect(hx.h['tasks:finish'](hx.t.id, finishWithPr)).rejects.toThrow(
      'Pull request not created: origin is not an Azure Repos URL',
    );
    expect(push).not.toHaveBeenCalled();
    expect(hx.store.state.tasks[0].status).toBe('ready');
    expect(existsSync(hx.t.worktreePath)).toBe(true);
    expect(await new GitClient().branchExists(hx.repo, hx.t.branch)).toBe(true);
  });

  it('refreshes the PR status, keeping the stored ref when the refresh fails', async () => {
    const hx = await prHarness();
    expect(await hx.h['tasks:prStatus'](hx.t.id)).toBeNull();
    await hx.h['tasks:finish'](hx.t.id, finishWithPr);
    const refresh = vi.spyOn(hx.client, 'pullRequest').mockResolvedValue({
      pullRequestId: 7,
      status: 'completed',
      isDraft: false,
    });
    const next = await hx.h['tasks:prStatus'](hx.t.id);
    expect(refresh).toHaveBeenCalledWith('P', 'repo-1', 7);
    expect(next).toMatchObject({ id: 7, status: 'completed', isDraft: false });
    expect(hx.store.state.tasks[0].pullRequest).toEqual(next);
    refresh.mockRejectedValue(new Error('offline'));
    expect(await hx.h['tasks:prStatus'](hx.t.id)).toEqual(next);
  });

  it('refreshes and stores an extra workspace PR', async () => {
    const hx = await prHarness();
    const pr = {
      id: 8,
      url: 'u',
      repositoryId: 'rid2',
      project: 'P',
      repo: 'api',
      status: 'active' as const,
      isDraft: true,
    };
    await hx.store.update((st) => {
      st.tasks[0].extraWorkspaces.push({
        id: 'x1',
        repoId: hx.t.repoId!,
        branch: 'feature/x',
        worktreePath: '/w/x',
        baseRef: 'origin/main',
        baseSha: null,
        source: 'detected',
        summary: null,
        pullRequest: pr,
        reopen: null,
        dropped: false,
      });
    });
    const refresh = vi.spyOn(hx.client, 'pullRequest').mockResolvedValue({
      pullRequestId: 8,
      status: 'completed',
      isDraft: false,
    });
    const next = await hx.h['tasks:prStatus'](hx.t.id, 'x1');
    expect(refresh).toHaveBeenCalledWith('P', 'rid2', 8);
    expect(next).toMatchObject({ id: 8, status: 'completed' });
    expect(hx.store.state.tasks[0].extraWorkspaces[0].pullRequest).toEqual(
      next,
    );
    expect(hx.store.state.tasks[0].pullRequest).toBeNull();
  });

  it('refreshes a workspace PR through its own repo connection, not the task one', async () => {
    const hx = await prHarness();
    const other = await hx.connections.save({
      organizationUrl: 'https://dev.azure.com/other',
      project: 'Q',
      pat: 'p',
    });
    const pr = {
      id: 8,
      url: 'u',
      repositoryId: 'rid2',
      project: 'P',
      repo: 'api',
      status: 'active' as const,
      isDraft: true,
    };
    await hx.store.update((st) => {
      st.tasks[0].connectionId = other.id;
      st.tasks[0].extraWorkspaces.push({
        id: 'x1',
        repoId: hx.t.repoId!,
        branch: 'feature/x',
        worktreePath: '/w/x',
        baseRef: 'origin/main',
        baseSha: null,
        source: 'detected',
        summary: null,
        pullRequest: pr,
        reopen: null,
        dropped: false,
      });
    });
    const own = vi.spyOn(hx.client, 'pullRequest').mockResolvedValue({
      pullRequestId: 8,
      status: 'completed',
      isDraft: false,
    });
    const taskClient = vi.spyOn(
      adoClientOf(hx.services.trackers, other.id),
      'pullRequest',
    );
    await hx.h['tasks:prStatus'](hx.t.id, 'x1');
    expect(own).toHaveBeenCalledWith('P', 'rid2', 8);
    expect(taskClient).not.toHaveBeenCalled();
  });

  it('pulse:get returns the snapshot alone, with nothing about when a task was last active', async () => {
    const hx = await prHarness();
    await hx.services.time.addActive(hx.t.id, [1000, 2000]);
    expect(await hx.h['pulse:get']()).toEqual({
      tasks: {},
      error: null,
      checkedAt: null,
    });
  });

  it('pulse:refresh finds the PR, links it on the workspace and broadcasts', async () => {
    const hx = await prHarness();
    vi.spyOn(hx.client, 'me').mockResolvedValue('me-1');
    vi.spyOn(hx.client, 'pullRequestsForBranch').mockResolvedValue([
      {
        pullRequestId: 7,
        projectId: 'pid',
        status: 'active',
        isDraft: false,
        webUrl: 'https://dev.azure.com/contoso/P/_git/R/pullrequest/7',
        creationDate: new Date(Date.now() + 60_000).toISOString(),
        createdBy: 'me-1',
        reviewers: [],
      },
    ] as never);
    vi.spyOn(hx.client, 'policyEvaluations').mockResolvedValue([]);
    vi.spyOn(hx.client, 'pullRequestStatuses').mockResolvedValue([]);
    vi.spyOn(hx.client, 'pullRequestThreads').mockResolvedValue([]);
    const view = await hx.h['pulse:refresh']();
    expect(view.tasks[hx.t.id]).toHaveLength(1);
    expect(hx.store.state.tasks[0].pullRequest).toMatchObject({ id: 7 });
    expect(hx.broadcasts.some((b) => b.event === 'tasks:changed')).toBe(true);
    expect(hx.broadcasts.some((b) => b.event === 'pulse:changed')).toBe(true);
  });

  it('pulse:refresh has no target for a workspace without an Azure Repos remote', async () => {
    const hx = await prHarness('https://github.com/contoso/R.git');
    const me = vi.spyOn(hx.client, 'me');
    const view = await hx.h['pulse:refresh']();
    expect(me).not.toHaveBeenCalled();
    expect(view.tasks[hx.t.id] ?? []).toEqual([]);
  });

  it('finishChecks still reports unpushed commits as a count', async () => {
    const hx = await prHarness();
    commitFile(hx.t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
    const checks = await hx.h['tasks:finishChecks'](hx.t.id);
    expect(checks.unpushed).toBe(1);
    expect(checks.runningTerminals).toBe(0);
  });
});

describe('handlers: finish with a brain', () => {
  const ISO = '\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d\\.\\d{3}Z';
  const finish = {
    closeTerminals: true,
    removeWorktree: true,
    deleteBranch: true,
    // The copied .env is untracked: confirmed, as Finish's danger button does (#244).
    confirmDiscardUnsaved: true,
  };

  async function brainTask(
    over: Partial<Services> = {},
    templatesVersion?: number,
  ) {
    const b = await brainServices();
    const hx = await harness(fakeCrypto(), { brain: b.brain, ...over });
    const c = await hx.connections.save({
      organizationUrl: 'https://dev.azure.com/contoso',
      project: 'P',
      pat: 'p',
    });
    await hx.h['repos:setConnection'](hx.added.id, c.id);
    // The work item cannot be read here, so the task's project is the connection's.
    vi.spyOn(
      adoClientOf(hx.services.trackers, c.id),
      'workItemDetails',
    ).mockRejectedValue(new Error('offline'));
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ openShell: false }));
    await done;
    const brain = await b.add({
      connectionId: c.id,
      project: 'P',
      templatesVersion,
    });
    const log = () => readFileSync(path.join(brain.path, 'log.md'), 'utf8');
    const sources = () =>
      readdirSync(path.join(brain.path, 'sources')).filter((f) =>
        f.endsWith('.md'),
      );
    return { ...hx, b, c, t, brain, log, sources };
  }

  it("finish sends how much the task's agent used the brain, as counts only", async () => {
    const events: [string, unknown, unknown][] = [];
    const hx = await brainTask({
      telemetry: {
        ...NoopTelemetry,
        event: (name, props, m) => events.push([name, props, m]),
      },
    });
    const sessions = mkdtempSync(path.join(os.tmpdir(), 'shellie-sess-'));
    const log = path.join(sessions, 'abc.jsonl');
    const page = path.join(hx.brain.path, 'wiki', 'scope.md');
    writeFileSync(
      log,
      [
        {
          type: 'assistant',
          message: {
            content: [
              {
                type: 'tool_use',
                id: 't1',
                name: 'Read',
                input: { file_path: page },
              },
              {
                type: 'tool_use',
                id: 't2',
                name: 'Agent',
                input: { subagent_type: 'shellie:brain', prompt: 'Why?' },
              },
            ],
          },
        },
        {
          type: 'user',
          message: {
            content: [
              {
                type: 'tool_result',
                tool_use_id: 't1',
                content: 'x'.repeat(800),
              },
            ],
          },
        },
      ]
        .map((l) => JSON.stringify(l))
        .join('\n'),
    );
    hx.services.claudeSessionFile = (id) => (id === 'abc' ? log : null);
    await hx.store.update((st) => {
      st.tasks[0].terminals.push({
        id: 'c1',
        kind: 'claude',
        label: 'Claude Code',
        sessionId: 'abc',
      });
    });
    await hx.h['tasks:finish'](hx.t.id, finish);
    const sent = events.filter(([name]) => name === 'task.brain.use');
    expect(sent).toEqual([
      [
        'task.brain.use',
        { used: true, canRead: true },
        { asks: 1, files: 1, reads: 1, searches: 0, tokens: 200, sessions: 1 },
      ],
    ]);
    // No file name, question or brain name in it.
    expect(JSON.stringify(sent)).not.toMatch(/scope|Why|wiki/);
  });

  it('finish logs the close line and captures task.md when asked', async () => {
    const hx = await brainTask();
    const taskMd = readFileSync(
      path.join(hx.t.worktreePath, '.shellie', 'task.md'),
      'utf8',
    );
    await hx.h['tasks:finish'](hx.t.id, { ...finish, captureTaskMd: true });
    expect(hx.store.state.tasks[0].status).toBe('done');
    expect(hx.log()).toMatch(
      new RegExp(
        `^# Log\\n\\n- ${ISO} task #48231 closed: Show estimated delivery date \\(${hx.t.branch}\\)\\n`,
      ),
    );
    expect(
      (
        await hx.services.git.run(hx.brain.path, ['log', '-1', '--format=%s'])
      ).trim(),
    ).toBe('Brain: task closed');
    const [source] = hx.sources();
    expect(source).toMatch(/task-md\.md$|task\.md$/);
    const text = readFileSync(
      path.join(hx.brain.path, 'sources', source),
      'utf8',
    );
    expect(text).toContain('content_type: task');
    expect(text).toContain(taskMd.split('\n')[0]);
    expect(hx.b.enqueue).toHaveBeenCalledWith(
      hx.brain.id,
      'capture',
      `sources/${source}`,
    );
    expect(existsSync(hx.t.worktreePath)).toBe(false);
  });

  it('captures task.md without its Context section', async () => {
    const hx = await brainTask();
    const file = path.join(hx.t.worktreePath, '.shellie', 'task.md');
    const own = readFileSync(file, 'utf8');
    appendFileSync(
      file,
      "\n## Context: Acme\nThe project's brain is at /x.\n\n- [Scope](wiki/scope.md)\n",
    );
    await hx.h['tasks:finish'](hx.t.id, { ...finish, captureTaskMd: true });
    const [source] = hx.sources();
    const text = readFileSync(
      path.join(hx.brain.path, 'sources', source),
      'utf8',
    );
    expect(text).toContain(own.trim().split('\n').at(-1));
    expect(text).not.toContain('## Context');
    expect(text).not.toContain('wiki/scope.md');
  });

  /** A task with one Claude tab, one bot's tab and one tab of the Implementer's build, and one OpenCode tab. */
  async function waysTask(over: Partial<Services>, templatesVersion = 23) {
    const asked: { dirs: string[]; since: number }[] = [];
    const hx = await brainTask(
      {
        opencodeSessionIds: (dirs, since) => {
          asked.push({ dirs: [...dirs], since });
          return ['oc-mine', 'oc-bot', 'oc-build'];
        },
        buildSessions: () => ['built', 'oc-build'],
        ...over,
      },
      templatesVersion,
    );
    await hx.store.update((st) => {
      st.tasks[0].botSessions = ['bot', 'oc-bot'];
      st.tasks[0].terminals.push(
        ...['mine', 'bot', 'built'].map((id) => ({
          id: `t-${id}`,
          kind: 'claude' as const,
          label: 'Claude Code',
          sessionId: id,
        })),
        { id: 't-oc', kind: 'opencode' as const, label: 'OpenCode' },
      );
    });
    return { ...hx, asked };
  }

  it("finish queues the task's own sessions to learn ways of working from", async () => {
    const learnWays = vi.fn(async () => {});
    const hx = await waysTask({ learnWays });
    await hx.h['tasks:finish'](hx.t.id, { ...finish, learnWays: true });
    expect(learnWays.mock.calls).toEqual([
      [
        {
          brainId: hx.brain.id,
          work: 'item-48231',
          title: 'Show estimated delivery date',
          from: 'finish',
          sessions: [
            { agent: 'claude', id: 'mine' },
            { agent: 'opencode', id: 'oc-mine' },
          ],
          repoIds: [hx.added.id],
          taskId: hx.t.id,
        },
      ],
    ]);
    expect(hx.asked).toHaveLength(1);
    expect(hx.asked[0].dirs).toContain(hx.t.worktreePath);
    expect(hx.asked[0].since).toBe(Date.parse(hx.t.createdAt));
  });

  it('finish says which ways the task was given', async () => {
    const learnWays = vi.fn(async (_w: { given?: unknown }) => {});
    const hx = await waysTask({ learnWays });
    const ways = [{ page: 'wiki/way-ask.md', steps: 2 }];
    await hx.store.update((st) => {
      st.tasks[0].ways = ways;
    });
    await hx.h['tasks:finish'](hx.t.id, { ...finish, learnWays: true });
    expect(learnWays.mock.calls[0]?.[0].given).toEqual(ways);
  });

  it("finish still learns from Claude Code's sessions when OpenCode's cannot be read", async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const learnWays = vi.fn(async (_w: { sessions: unknown }) => {});
    const hx = await waysTask({
      learnWays,
      opencodeSessionIds: () => {
        throw new Error('database is locked');
      },
    });
    await hx.h['tasks:finish'](hx.t.id, { ...finish, learnWays: true });
    expect(learnWays.mock.calls[0]?.[0].sessions).toEqual([
      { agent: 'claude', id: 'mine' },
    ]);
    logged.mockRestore();
  });

  it('finish names the work of a task without a work item after its branch', async () => {
    const learnWays = vi.fn(async (_w: { work: string }) => {});
    const hx = await waysTask({ learnWays });
    await hx.store.update((st) => {
      st.tasks[0].workItem = null;
      st.tasks[0].name = 'Tidy the Dates';
      st.tasks[0].branch = 'chore/Tidy_the.Dates';
    });
    await hx.h['tasks:finish'](hx.t.id, { ...finish, learnWays: true });
    expect(learnWays.mock.calls[0]?.[0]).toMatchObject({
      work: 'branch-chore-tidy-the-dates',
      title: 'Tidy the Dates',
    });
  });

  it('finish learns nothing unasked, or with a brain whose skills do not know ways of working', async () => {
    const unasked = vi.fn(async () => {});
    const hx = await waysTask({ learnWays: unasked });
    await hx.h['tasks:finish'](hx.t.id, finish);
    expect(unasked).not.toHaveBeenCalled();

    const older = vi.fn(async () => {});
    const old = await waysTask({ learnWays: older }, 22);
    await old.h['tasks:finish'](old.t.id, { ...finish, learnWays: true });
    expect(older).not.toHaveBeenCalled();
  });

  it('finish says when a person left learning unticked, and only then', async () => {
    const dontLearn = vi.fn(async () => {});
    const hx = await waysTask({ dontLearn });
    await hx.h['tasks:finish'](hx.t.id, { ...finish, learnWays: false });
    expect(dontLearn.mock.calls).toEqual([
      [expect.objectContaining({ id: hx.t.id }), hx.brain.id],
    ]);
    expect(hx.store.state.tasks[0].status).toBe('done');
    for (const o of [finish, { ...finish, learnWays: true }]) {
      const other = vi.fn(async () => {});
      const t = await waysTask({ dontLearn: other });
      await t.h['tasks:finish'](t.t.id, o);
      expect(other).not.toHaveBeenCalled();
    }
  });

  it('finish goes on when learning fails, and logs the reason only', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const hx = await waysTask({
      learnWays: async () => {
        throw new Error('disk full');
      },
    });
    await hx.h['tasks:finish'](hx.t.id, { ...finish, learnWays: true });
    expect(hx.store.state.tasks[0].status).toBe('done');
    expect(logged).toHaveBeenCalledWith(
      '[brain] ways of working not queued at finish:',
      'disk full',
    );
    logged.mockRestore();
  });

  it('only logs the close line when task.md is not captured', async () => {
    const hx = await brainTask();
    await hx.h['tasks:finish'](hx.t.id, finish);
    expect(hx.log()).toContain(
      `task #48231 closed: Show estimated delivery date (${hx.t.branch})`,
    );
    expect(hx.sources()).toEqual([]);
    expect(hx.b.enqueue).not.toHaveBeenCalled();
  });

  it('a brain that fails never fails the finish', async () => {
    const hx = await brainTask();
    rmSync(hx.brain.path, { recursive: true, force: true });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await hx.h['tasks:finish'](hx.t.id, { ...finish, captureTaskMd: true });
    expect(hx.store.state.tasks[0].status).toBe('done');
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe('handlers: task-level connection', () => {
  it('stores the repo connection on the task when it is created', async () => {
    const hx = await harness();
    const { t } = await linkedTask(hx);
    expect(t.connectionId).toBe(
      hx.services.repos.get(hx.added.id).connectionId,
    );
    expect(t.connectionId).not.toBeNull();
  });

  it('refreshes the PR status through the task connection', async () => {
    const hx = await harness();
    const { t } = await linkedTask(hx);
    const client = adoClientOf(hx.services.trackers, t.connectionId!);
    const refresh = vi.spyOn(client, 'pullRequest').mockResolvedValue({
      pullRequestId: 7,
      status: 'completed',
      isDraft: false,
    });
    await hx.store.update((st) => {
      st.tasks[0].pullRequest = {
        id: 7,
        url: 'u',
        repositoryId: 'repo-1',
        project: 'P',
        repo: 'R',
        status: 'active',
        isDraft: true,
      };
    });
    await hx.h['repos:setConnection'](hx.added.id, null);
    expect(await hx.h['tasks:prStatus'](t.id)).toMatchObject({
      status: 'completed',
    });
    expect(refresh).toHaveBeenCalled();
  });
});

describe('handlers: finish every workspace of a task', () => {
  const HOME_REMOTE = 'https://dev.azure.com/contoso/P/_git/Web';
  const opts = {
    closeTerminals: true,
    removeWorktree: true,
    deleteBranch: true,
  };

  /** A task in `webshop` (home, origin Web) plus worktrees on its branch in more repos, joined by a scan. */
  async function multiHarness(
    extras: { name: string; org?: string }[],
    over: Partial<CreateTaskInput> = {},
    services: Partial<Services> = {},
  ) {
    const hx = await harness(fakeCrypto(), services);
    commitFile(hx.repo, '.gitignore', '.env\n');
    addOrigin(hx.repo);
    const c = await hx.connections.save({
      organizationUrl: 'https://dev.azure.com/contoso',
      project: 'P',
      pat: 'p',
    });
    await hx.h['repos:setConnection'](hx.added.id, c.id);
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({
        baseRef: 'origin/main',
        openShell: false,
        // The copied .env is ignored, as in a real repo; no generated files.
        commands: [],
        ...over,
      }),
    );
    await done;
    const remotes = new Map<string, string>([[hx.repo, HOME_REMOTE]]);
    const repos: {
      name: string;
      path: string;
      wt: string;
      bare: string;
      connectionId: string;
    }[] = [];
    for (const e of extras) {
      const p = makeRepo(e.name);
      const bare = addOrigin(p);
      const org = e.org ?? 'contoso';
      const conn =
        org === 'contoso'
          ? c
          : await hx.connections.save({
              organizationUrl: `https://dev.azure.com/${org}`,
              project: 'P',
              pat: 'p',
            });
      const added = await hx.h['repos:add'](p);
      await hx.h['repos:setConnection'](added.id, conn.id);
      remotes.set(p, `https://dev.azure.com/${org}/P/_git/${e.name}`);
      const wt = path.join(path.dirname(p), `${e.name}-wt`);
      git(p, 'worktree', 'add', '-q', '-b', t.branch, wt, 'origin/main');
      repos.push({ name: e.name, path: p, wt, bare, connectionId: conn.id });
    }
    vi.spyOn(hx.services.git, 'remoteUrl').mockImplementation(
      async (cwd) => remotes.get(cwd) ?? null,
    );
    await hx.h['tasks:scanWorkspaces'](t.id);
    const ids = hx.store.state.tasks[0].extraWorkspaces.map((w) => w.id);
    expect(ids).toHaveLength(extras.length);
    // One fake Azure Repos per connection: PRs it created are found again as active.
    const created: { connectionId: string; repo: string; args: unknown }[] = [];
    const clients = new Map<string, AdoClient>();
    for (const id of new Set([c.id, ...repos.map((r) => r.connectionId)])) {
      const client = adoClientOf(hx.services.trackers, id);
      clients.set(id, client);
      vi.spyOn(client, 'repositoryId').mockImplementation(
        async (_p, name) => `id-${name}`,
      );
      vi.spyOn(client, 'findActivePullRequest').mockImplementation(
        async (_p, repositoryId) => {
          const n = created.findIndex(
            (x) => x.connectionId === id && `id-${x.repo}` === repositoryId,
          );
          return n < 0
            ? null
            : { pullRequestId: 100 + n, status: 'active', isDraft: true };
        },
      );
      vi.spyOn(client, 'createPullRequest').mockImplementation(
        async (_p, repositoryId, args) => {
          created.push({
            connectionId: id,
            repo: repositoryId.slice(3),
            args,
          });
          return {
            pullRequestId: 100 + created.length - 1,
            status: 'active',
            isDraft: true,
          };
        },
      );
    }
    const updates: { id: number; repo: string; description: string }[] = [];
    for (const [, client] of clients)
      vi.spyOn(client, 'updatePullRequestDescription').mockImplementation(
        async (_p, repositoryId, id, description) => {
          updates.push({ id, repo: repositoryId.slice(3), description });
        },
      );
    const push = vi.spyOn(hx.services.git, 'push');
    return { ...hx, c, t, repos, ids, created, clients, push, updates };
  }

  const ws = (hx: { store: TaskStore }, id: string) =>
    hx.store.state.tasks[0].extraWorkspaces.find((w) => w.id === id)!;

  it('checks every workspace: changes, PR target and whether the PR links the work item', async () => {
    const hx = await multiHarness([
      { name: 'api' },
      { name: 'docs', org: 'fabrikam' },
    ]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    const checks = await hx.h['tasks:finishChecks'](hx.t.id);
    expect(checks.workspaces.map((w) => w.workspaceId)).toEqual([
      'home',
      ...hx.ids,
    ]);
    expect(checks.workspaces[0]).toMatchObject({
      repoName: 'webshop',
      branch: hx.t.branch,
      missing: false,
      commits: 0,
      pr: { available: true, target: 'main', linksWorkItem: true },
    });
    expect(checks.workspaces[1]).toMatchObject({
      repoName: 'api',
      commits: 1,
      unpushed: 1,
      pr: { available: true, target: 'main', linksWorkItem: true },
    });
    expect(checks.workspaces[2].pr).toMatchObject({
      available: true,
      linksWorkItem: false,
    });
    expect(await hx.h['tasks:prAvailability'](hx.t.id, hx.ids[0])).toEqual({
      available: true,
      reason: null,
      target: 'main',
    });
  });

  it('logs the close line with the home PR and captures task.md in the brain', async () => {
    // real git: the brain is a git repository of its own
    realGit();
    const b = await brainServices();
    const hx = await multiHarness([{ name: 'api' }], {}, { brain: b.brain });
    const brain = await b.add({ connectionId: hx.c.id, project: 'P' });
    commitFile(hx.t.worktreePath, 'web.txt', 'w\n', 'Web change');
    await hx.h['tasks:finish'](hx.t.id, {
      ...opts,
      captureTaskMd: true,
      workspaces: [
        { workspaceId: 'home', action: 'pr' },
        { workspaceId: hx.ids[0], action: 'keep' },
      ],
    });
    expect(hx.store.state.tasks[0].status).toBe('done');
    const pr = hx.store.state.tasks[0].pullRequest;
    expect(pr).not.toBeNull();
    const log = readFileSync(path.join(brain.path, 'log.md'), 'utf8');
    expect(log).toContain(
      `task #48231 closed: Show estimated delivery date (${pr!.url})`,
    );
    expect(b.enqueue).toHaveBeenCalledWith(
      brain.id,
      'capture',
      expect.stringMatching(/^sources\//),
    );
  });

  it('refreshes the pulse after a multi-repo Finish succeeds, not when it fails', async () => {
    const refresh = vi.fn().mockResolvedValue({});
    const pulse = { refresh, get: vi.fn(), lastRefreshAt: () => null };
    const hx = await multiHarness(
      [{ name: 'api' }],
      {},
      { pulse: pulse as never },
    );
    commitFile(hx.t.worktreePath, 'web.txt', 'w\n', 'Web change');
    await hx.h['tasks:finish'](hx.t.id, {
      ...opts,
      confirmDiscardUnsaved: false,
      workspaces: [
        { workspaceId: 'home', action: 'pr' },
        { workspaceId: hx.ids[0], action: 'keep' },
      ],
    });
    expect(hx.store.state.tasks[0].status).toBe('done');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('books the Time spent once for a multi-repo Finish', async () => {
    const hx = await multiHarness([{ name: 'api' }]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    await hx.h['tasks:finish'](hx.t.id, {
      ...opts,
      bookedSeconds: 7200,
      workspaces: [
        { workspaceId: 'home', action: 'drop' },
        { workspaceId: hx.ids[0], action: 'push' },
      ],
    });
    const task = hx.store.state.tasks[0];
    expect(task.status).toBe('done');
    expect(task.time).toMatchObject({ bookedSeconds: 7200 });
    expect(task.openPeriods.at(-1)?.end).toBe(task.finishedAt);
  });

  it('refuses to push a repo whose branch adds a stored value, per row, unless confirmed', async () => {
    // real git: the leak scan streams a diff from a git process of its own (secrets/leakScan.ts)
    realGit();
    const hx = await multiHarness([{ name: 'api' }]);
    await hx.services.secrets.save({
      scope: 'all',
      name: 'UAT_KEY',
      givenTo: ['run'],
      values: { uat: { value: 'uat-api-key-77aa0c' } },
    });
    commitFile(hx.repos[0].wt, 'api.txt', 'key=uat-api-key-77aa0c\n', 'API');
    const finish = (confirmLeak?: boolean) =>
      hx.h['tasks:finish'](hx.t.id, {
        ...opts,
        // The page-wide flag is the single-repo one: a row is confirmed on its own.
        confirmLeak: true,
        workspaces: [
          { workspaceId: 'home', action: 'drop' },
          {
            workspaceId: hx.ids[0],
            action: 'push',
            ...(confirmLeak ? { confirmLeak } : {}),
          },
        ],
      });
    await expect(finish()).rejects.toThrow(LEAK_IN_BRANCH);
    expect(hx.push).not.toHaveBeenCalled();
    const row = (await hx.h['tasks:finishResults'](hx.t.id))!.find(
      (r) => r.workspaceId === hx.ids[0],
    )!;
    expect(row).toMatchObject({ ok: false, leak: 'found', pushed: false });
    expect(row.error).toContain(LEAK_IN_BRANCH);
    expect(JSON.stringify(row)).not.toMatch(/UAT_KEY|uat-api/);
    await finish(true);
    expect(hx.push).toHaveBeenCalledTimes(1);
    expect(hx.store.state.tasks[0].status).toBe('done');
  });

  it('books nothing when a multi-repo Finish fails, and once on its retry', async () => {
    const hx = await multiHarness([{ name: 'api' }]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    const push = hx.push.mockRejectedValueOnce(new Error('rejected'));
    const finish = () =>
      hx.h['tasks:finish'](hx.t.id, {
        ...opts,
        bookedSeconds: 3600,
        workspaces: [
          { workspaceId: 'home', action: 'drop' },
          { workspaceId: hx.ids[0], action: 'push' },
        ],
      });
    await expect(finish()).rejects.toThrow('rejected');
    expect(hx.store.state.tasks[0].status).toBe('ready');
    expect(hx.store.state.tasks[0].time).toBeNull();
    expect(hx.store.state.tasks[0].openPeriods.at(-1)?.end).toBeNull();
    await finish();
    expect(push).toHaveBeenCalledTimes(2);
    expect(hx.store.state.tasks[0]).toMatchObject({
      status: 'done',
      time: { bookedSeconds: 3600 },
    });
  });

  it('drops the home without a push and opens a PR for the repo with changes', async () => {
    const hx = await multiHarness([{ name: 'api' }]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    // The copied .env is gitignored, so the home still counts as unchanged.
    expect(existsSync(path.join(hx.t.worktreePath, '.env'))).toBe(true);
    await hx.h['tasks:finish'](hx.t.id, {
      ...opts,
      deleteBranch: false,
      removeWorktree: false,
      workspaces: [
        { workspaceId: 'home', action: 'drop' },
        { workspaceId: hx.ids[0], action: 'pr' },
      ],
      prSummaries: { [hx.ids[0]]: '## Why\nThe API needed it.' },
    });
    expect(hx.push.mock.calls.map((c) => c[0])).toEqual([hx.repos[0].wt]);
    const task = hx.store.state.tasks[0];
    expect(task.status).toBe('done');
    expect(task.homeDropped).toBe(true);
    // A dropped workspace is always removed, whatever the global options say.
    expect(existsSync(hx.t.worktreePath)).toBe(false);
    expect(await new GitClient().branchExists(hx.repo, hx.t.branch)).toBe(
      false,
    );
    expect(existsSync(hx.repos[0].wt)).toBe(true);
    expect(git(hx.repos[0].bare, 'branch', '--list', hx.t.branch)).toContain(
      hx.t.branch,
    );
    expect(hx.created).toHaveLength(1);
    expect(hx.created[0]).toMatchObject({
      repo: 'api',
      args: { source: hx.t.branch, target: 'main', workItemId: 48231 },
    });
    expect(
      (hx.created[0].args as { description: string }).description,
    ).not.toContain('AI cost');
    // The row's own summary heads its PR.
    expect(
      (hx.created[0].args as { description: string }).description,
    ).toContain('\n\n## Why\nThe API needed it.\n\n## Commits\n');
    expect(ws(hx, hx.ids[0]).pullRequest).toMatchObject({
      id: 100,
      repo: 'api',
      url: 'https://dev.azure.com/contoso/P/_git/api/pullrequest/100',
    });
    expect(ws(hx, hx.ids[0]).summary).toMatchObject({
      pushed: true,
      commitCount: 1,
    });
    expect(task.pullRequest).toBeNull();
    expect(hx.opened).toEqual([
      'https://dev.azure.com/contoso/P/_git/api/pullrequest/100',
    ]);
  });

  it("never removes a worktree that is not on the task's branch, nor deletes its branch", async () => {
    const hx = await multiHarness([{ name: 'api' }]);
    const tools = makeRepo('tools');
    const toolsWt = path.join(path.dirname(tools), 'tools-dev');
    git(tools, 'worktree', 'add', '-q', '-b', 'dev', toolsWt);
    const dev = await hx.h['tasks:addWorkspace'](hx.t.id, toolsWt);
    expect(dev.branch).toBe('dev');
    const rows = (action: 'drop' | 'keep') => ({
      ...opts,
      workspaces: [
        { workspaceId: 'home', action: 'keep' as const },
        { workspaceId: hx.ids[0], action: 'keep' as const },
        { workspaceId: dev.id, action },
      ],
    });
    await expect(hx.h['tasks:finish'](hx.t.id, rows('drop'))).rejects.toThrow(
      "tools is not on this task's branch (dev): it is kept as is",
    );
    expect(hx.store.state.tasks[0].status).toBe('ready');
    expect(existsSync(toolsWt)).toBe(true);

    // Remove worktrees and delete branches is on: the task's own go, `dev` stays.
    await hx.h['tasks:finish'](hx.t.id, rows('keep'));
    expect(hx.store.state.tasks[0].status).toBe('done');
    expect(existsSync(hx.t.worktreePath)).toBe(false);
    expect(existsSync(hx.repos[0].wt)).toBe(false);
    expect(existsSync(toolsWt)).toBe(true);
    expect(await new GitClient().branchExists(tools, 'dev')).toBe(true);
  });

  it('keeps where a push could not sign in on the failed row', async () => {
    const hx = await multiHarness([{ name: 'api' }]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    const hint = {
      host: 'dev.azure.com',
      connectionId: hx.c.id,
      path: hx.repos[0].wt,
    };
    hx.push.mockImplementation(async () => {
      throw new GitAuthError(
        "fatal: could not read Password for 'https://dev.azure.com/contoso': terminal prompts disabled",
        'fatal: could not read Password',
        hint,
      );
    });
    await expect(
      hx.h['tasks:finish'](hx.t.id, {
        ...opts,
        workspaces: [
          { workspaceId: 'home', action: 'drop' },
          { workspaceId: hx.ids[0], action: 'pr' },
        ],
      }),
    ).rejects.toThrow(/could not read Password/);
    const rows = await hx.h['tasks:finishResults'](hx.t.id);
    expect(rows?.find((r) => r.workspaceId === hx.ids[0])).toMatchObject({
      ok: false,
      auth: hint,
    });
    expect(rows?.find((r) => r.workspaceId === 'home')?.auth).toBeUndefined();
  });

  it('pushes a workspace branch for the Push button through the authenticated git push', async () => {
    const hx = await multiHarness([{ name: 'api' }]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    hx.push.mockResolvedValue(undefined);
    await expect(hx.h['tasks:pushBranch'](hx.t.id, hx.ids[0])).resolves.toEqual(
      { error: null },
    );
    // GitClient.push adds the token header from the project's connection; nothing else goes in the arguments.
    expect(hx.push).toHaveBeenCalledTimes(1);
    expect(hx.push.mock.calls[0]).toEqual([
      hx.repos[0].wt,
      'origin',
      ws(hx, hx.ids[0]).branch,
    ]);
    await hx.h['tasks:pushBranch'](hx.t.id);
    expect(hx.push.mock.calls[1][0]).toBe(hx.t.worktreePath);
  });

  it('returns the push failure with where it could not sign in, without throwing', async () => {
    const hx = await multiHarness([{ name: 'api' }]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    const hint = {
      host: 'dev.azure.com',
      connectionId: hx.c.id,
      path: hx.repos[0].wt,
    };
    hx.push.mockRejectedValue(
      new GitAuthError('could not read Username', 'could not read', hint),
    );
    await expect(hx.h['tasks:pushBranch'](hx.t.id, hx.ids[0])).resolves.toEqual(
      { error: 'could not read Username', auth: hint },
    );
    hx.push.mockRejectedValue(new Error('rejected'));
    await expect(hx.h['tasks:pushBranch'](hx.t.id, hx.ids[0])).resolves.toEqual(
      { error: 'rejected' },
    );
  });

  it('refuses a plain Push for a stored value, names it as a leak, and pushes once confirmed', async () => {
    // real git: the leak scan streams a diff from a git process of its own (secrets/leakScan.ts)
    realGit();
    const hx = await multiHarness([{ name: 'api' }]);
    await hx.services.secrets.save({
      scope: 'all',
      name: 'PROD_DB',
      givenTo: ['run'],
      values: { production: { value: 'prod-db-password-9f2c' } },
    });
    commitFile(
      hx.repos[0].wt,
      'config.txt',
      'db=prod-db-password-9f2c\n',
      'Add config',
    );
    hx.push.mockResolvedValue(undefined);
    const refused = await hx.h['tasks:pushBranch'](hx.t.id, hx.ids[0]);
    expect(refused.leak).toBe('found');
    expect(refused.error).toContain(LEAK_IN_BRANCH);
    expect(hx.push).not.toHaveBeenCalled();
    await expect(
      hx.h['tasks:pushBranch'](hx.t.id, hx.ids[0], true),
    ).resolves.toEqual({ error: null });
    expect(hx.push).toHaveBeenCalledTimes(1);
  });

  it('stops before cleanup when one PR fails, and a retry neither pushes again nor duplicates the PR', async () => {
    const hx = await multiHarness([{ name: 'api' }, { name: 'docs' }]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    commitFile(hx.repos[1].wt, 'docs.txt', 'a\n', 'Docs change');
    const realPush = GitClient.prototype.push;
    let failDocs = true;
    hx.push.mockImplementation(async function (
      this: GitClient,
      cwd,
      remote,
      branch,
    ) {
      if (failDocs && cwd === hx.repos[1].wt)
        throw new Error('! [rejected] (fetch first)');
      return realPush.call(this, cwd, remote, branch);
    });
    const finishAll = {
      ...opts,
      workspaces: [
        { workspaceId: 'home', action: 'drop' as const },
        { workspaceId: hx.ids[0], action: 'pr' as const },
        { workspaceId: hx.ids[1], action: 'pr' as const },
      ],
    };
    await expect(hx.h['tasks:finish'](hx.t.id, finishAll)).rejects.toThrow(
      /^Pull request not created for docs: [^]*rejected/,
    );
    const failed = hx.store.state.tasks[0];
    expect(failed.status).toBe('ready');
    expect(failed.homeDropped).toBe(false);
    expect(ws(hx, hx.ids[0]).pullRequest).toMatchObject({ repo: 'api' });
    expect(ws(hx, hx.ids[1]).pullRequest).toBeNull();
    expect(existsSync(hx.t.worktreePath)).toBe(true);
    expect(existsSync(hx.repos[0].wt)).toBe(true);
    expect(existsSync(hx.repos[1].wt)).toBe(true);
    expect(hx.opened).toEqual([
      'https://dev.azure.com/contoso/P/_git/api/pullrequest/100',
    ]);
    expect(await hx.h['tasks:finishResults'](hx.t.id)).toEqual([
      {
        workspaceId: 'home',
        action: 'drop',
        ok: true,
        pushed: false,
        pullRequest: null,
        error: null,
      },
      {
        workspaceId: hx.ids[0],
        action: 'pr',
        ok: true,
        pushed: true,
        pullRequest: {
          id: 100,
          url: 'https://dev.azure.com/contoso/P/_git/api/pullrequest/100',
          linked: false,
        },
        error: null,
      },
      {
        workspaceId: hx.ids[1],
        action: 'pr',
        ok: false,
        pushed: false,
        pullRequest: null,
        error: '! [rejected] (fetch first)',
      },
    ]);

    failDocs = false;
    hx.push.mockClear();
    // The api PR was completed meanwhile: the retry keeps the stored one instead of making a second.
    const findActive = vi.mocked(
      hx.clients.get(hx.c.id)!.findActivePullRequest,
    );
    findActive.mockClear();
    await hx.h['tasks:finish'](hx.t.id, finishAll);
    expect(findActive.mock.calls.map((c) => c[1])).toEqual(['id-docs']);
    expect(hx.push.mock.calls.map((c) => c[0])).toEqual([hx.repos[1].wt]);
    expect(hx.created.map((x) => x.repo)).toEqual(['api', 'docs']);
    expect(ws(hx, hx.ids[0]).pullRequest).toMatchObject({ id: 100 });
    expect(ws(hx, hx.ids[1]).pullRequest).toMatchObject({ id: 101 });
    const task = hx.store.state.tasks[0];
    expect(task.status).toBe('done');
    expect(task.homeDropped).toBe(true);
    expect(existsSync(hx.repos[1].wt)).toBe(false);
  });

  const twoPrs = (hx: { ids: string[] }) => ({
    ...opts,
    workspaces: [
      { workspaceId: 'home', action: 'drop' as const },
      { workspaceId: hx.ids[0], action: 'pr' as const },
      { workspaceId: hx.ids[1], action: 'pr' as const },
    ],
  });

  it('links the pull requests of one task: each new one lists the other', async () => {
    const hx = await multiHarness([{ name: 'api' }, { name: 'docs' }]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    commitFile(hx.repos[1].wt, 'docs.txt', 'a\n', 'Docs change');
    const out = await hx.h['tasks:finish'](hx.t.id, twoPrs(hx));
    expect(out).toEqual({ warnings: [] });
    expect(hx.created.map((x) => x.repo)).toEqual(['api', 'docs']);
    expect(hx.updates.map((u) => [u.repo, u.id])).toEqual([
      ['api', 100],
      ['docs', 101],
    ]);
    const api = hx.updates[0].description;
    expect(api).toContain('Also in this task:');
    expect(api).toContain(
      '- docs: https://dev.azure.com/contoso/P/_git/docs/pullrequest/101',
    );
    expect(api).not.toContain('- api:');
    expect(hx.updates[1].description).toContain(
      '- api: https://dev.azure.com/contoso/P/_git/api/pullrequest/100',
    );
    expect(hx.updates[1].description).toContain('## Commits');
  });

  it('leaves a pull request that existed before alone, and does not link a lone one', async () => {
    const hx = await multiHarness([{ name: 'api' }, { name: 'docs' }]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    commitFile(hx.repos[1].wt, 'docs.txt', 'a\n', 'Docs change');
    // The api branch has an open pull request already.
    hx.created.push({ connectionId: hx.c.id, repo: 'api', args: {} });
    await hx.h['tasks:finish'](hx.t.id, twoPrs(hx));
    expect(hx.created.map((x) => x.repo)).toEqual(['api', 'docs']);
    expect(hx.updates.map((u) => u.repo)).toEqual(['docs']);
    expect(hx.updates[0].description).toContain('- api: ');
  });

  it('does not link a single pull request', async () => {
    const hx = await multiHarness([{ name: 'api' }]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    await hx.h['tasks:finish'](hx.t.id, {
      ...opts,
      workspaces: [
        { workspaceId: 'home', action: 'drop' as const },
        { workspaceId: hx.ids[0], action: 'pr' as const },
      ],
    });
    expect(hx.updates).toEqual([]);
  });

  it('warns when a description could not be linked, and still finishes', async () => {
    const hx = await multiHarness([{ name: 'api' }, { name: 'docs' }]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    commitFile(hx.repos[1].wt, 'docs.txt', 'a\n', 'Docs change');
    vi.mocked(
      hx.clients.get(hx.c.id)!.updatePullRequestDescription,
    ).mockRejectedValueOnce(new Error('nope'));
    const out = await hx.h['tasks:finish'](hx.t.id, twoPrs(hx));
    const warnings = (out as { warnings: string[] }).warnings;
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(
      /^The pull request descriptions could not be linked: api: nope/,
    );
    // The other pull request was still rewritten.
    expect(hx.updates.map((u) => u.repo)).toEqual(['docs']);
    expect(hx.store.state.tasks[0].status).toBe('done');
  });

  it('keeps a link warning in the error when another pull request failed', async () => {
    const hx = await multiHarness([
      { name: 'api' },
      { name: 'docs' },
      { name: 'site' },
    ]);
    for (const [i, r] of hx.repos.entries())
      commitFile(r.wt, `f${i}.txt`, 'a\n', 'Change');
    const client = hx.clients.get(hx.c.id)!;
    vi.mocked(client.createPullRequest).mockRejectedValueOnce(
      new Error('boom'),
    );
    vi.mocked(client.updatePullRequestDescription).mockRejectedValueOnce(
      new Error('nope'),
    );
    const err = await hx.h['tasks:finish'](hx.t.id, {
      ...opts,
      workspaces: [
        { workspaceId: 'home', action: 'drop' as const },
        ...hx.ids.map((id) => ({ workspaceId: id, action: 'pr' as const })),
      ],
    }).then(
      () => null,
      (e: unknown) => (e as Error).message,
    );
    expect(err).toContain('Pull request not created for api: boom');
    expect(err).toContain(
      'The pull request descriptions could not be linked: docs: nope',
    );
  });

  it('finishes without the PR for the failed row only', async () => {
    const hx = await multiHarness([{ name: 'api' }, { name: 'docs' }]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    commitFile(hx.repos[1].wt, 'docs.txt', 'a\n', 'Docs change');
    vi.mocked(hx.clients.get(hx.c.id)!.createPullRequest).mockRejectedValueOnce(
      new Error('boom'),
    );
    const rows = (api: 'pr' | 'keep') => ({
      ...opts,
      workspaces: [
        { workspaceId: 'home', action: 'drop' as const },
        { workspaceId: hx.ids[0], action: api },
        { workspaceId: hx.ids[1], action: 'pr' as const },
      ],
    });
    await expect(hx.h['tasks:finish'](hx.t.id, rows('pr'))).rejects.toThrow(
      'Pull request not created for api: boom',
    );
    expect(ws(hx, hx.ids[1]).pullRequest).toMatchObject({ repo: 'docs' });
    // Finish without PR keeps api; docs' PR exists already, so it is linked, not created again.
    await hx.h['tasks:finish'](hx.t.id, rows('keep'));
    expect(hx.created.map((x) => x.repo)).toEqual(['docs']);
    const task = hx.store.state.tasks[0];
    expect(task.status).toBe('done');
    expect(ws(hx, hx.ids[0]).pullRequest).toBeNull();
    expect(existsSync(hx.repos[0].wt)).toBe(false);
    expect(existsSync(hx.repos[1].wt)).toBe(false);
  });

  it('refuses to drop a repo that got changes after the checks, and cleans up nothing', async () => {
    const hx = await multiHarness([{ name: 'api' }]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    const checks = await hx.h['tasks:finishChecks'](hx.t.id);
    expect(checks.workspaces[0]).toMatchObject({ commits: 0, uncommitted: [] });
    // Claude keeps working while the Finish page is open.
    commitFile(hx.t.worktreePath, 'late.txt', 'a\n', 'Late change');
    await expect(
      hx.h['tasks:finish'](hx.t.id, {
        ...opts,
        workspaces: [
          { workspaceId: 'home', action: 'drop' },
          { workspaceId: hx.ids[0], action: 'push' },
        ],
      }),
    ).rejects.toThrow('webshop has changes now; reload Finish');
    const task = hx.store.state.tasks[0];
    expect(task.status).toBe('ready');
    expect(task.homeDropped).toBe(false);
    expect(existsSync(hx.t.worktreePath)).toBe(true);
    expect(existsSync(hx.repos[0].wt)).toBe(true);
    expect(await new GitClient().branchExists(hx.repo, hx.t.branch)).toBe(true);
    // Uncommitted files count as changes too.
    git(hx.t.worktreePath, 'reset', '-q', '--hard', 'HEAD~1');
    writeFileSync(path.join(hx.t.worktreePath, 'draft.txt'), 'x');
    await expect(
      hx.h['tasks:finish'](hx.t.id, {
        ...opts,
        workspaces: [{ workspaceId: 'home', action: 'drop' }],
      }),
    ).rejects.toThrow('webshop has changes now; reload Finish');
    expect(existsSync(path.join(hx.t.worktreePath, 'draft.txt'))).toBe(true);
  });

  it.each([
    ['was dirty before the push', true],
    ['was written during the push', false],
  ])(
    'refuses to drop a repo when a file that %s is committed while another repo is pushed',
    async (_when, dirtyBefore) => {
      const hx = await multiHarness([{ name: 'api' }]);
      commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
      if (dirtyBefore)
        writeFileSync(path.join(hx.t.worktreePath, 'late.txt'), 'late\n');
      hx.push.mockImplementationOnce(async () => {
        commitFile(hx.t.worktreePath, 'late.txt', 'late\n', 'Late change');
      });
      await expect(
        hx.h['tasks:finish'](hx.t.id, {
          ...opts,
          workspaces: [
            { workspaceId: 'home', action: 'drop' },
            { workspaceId: hx.ids[0], action: 'push' },
          ],
        }),
      ).rejects.toThrow('Not removed: webshop has changes now; reload Finish');
      expect(hx.push).toHaveBeenCalledTimes(1);
      const task = hx.store.state.tasks[0];
      expect(task.status).toBe('ready');
      expect(task.homeDropped).toBe(false);
      expect(existsSync(path.join(hx.t.worktreePath, 'late.txt'))).toBe(true);
      expect(git(hx.repo, 'log', '-1', '--format=%s', hx.t.branch).trim()).toBe(
        'Late change',
      );
    },
  );

  it('a folder that cannot be removed yet waits for the background cleanup; the rest finishes (#115)', async () => {
    const hx = await multiHarness([{ name: 'api' }]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    vi.spyOn(hx.services.git, 'worktreeRemove').mockRejectedValueOnce(
      new Error('folder locked'),
    );
    await hx.h['tasks:finish'](hx.t.id, {
      ...opts,
      workspaces: [
        { workspaceId: 'home', action: 'keep' },
        { workspaceId: hx.ids[0], action: 'push' },
      ],
    });
    const task = hx.store.state.tasks[0];
    expect(task.status).toBe('done');
    expect(task.pendingCleanup).toEqual([
      expect.objectContaining({
        workspaceId: 'home',
        worktreePath: hx.t.worktreePath,
        error: 'folder locked',
        code: 'other',
      }),
    ]);
    expect(existsSync(hx.repos[0].wt)).toBe(false);
    expect(task.summary).toMatchObject({ commitCount: 0 });
    expect(ws(hx, hx.ids[0]).summary).toMatchObject({
      commitCount: 1,
      pushed: true,
    });
  });

  it('a PR stored by an earlier Finish (before a Reopen) is looked up again, not kept', async () => {
    const hx = await multiHarness([{ name: 'api' }]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    await hx.store.update((st) => {
      st.tasks[0].extraWorkspaces[0].pullRequest = {
        id: 3,
        url: 'https://dev.azure.com/contoso/P/_git/api/pullrequest/3',
        repositoryId: 'id-api',
        project: 'P',
        repo: 'api',
        status: 'completed',
        isDraft: false,
      };
    });
    const findActive = vi.mocked(
      hx.clients.get(hx.c.id)!.findActivePullRequest,
    );
    await hx.h['tasks:finish'](hx.t.id, {
      ...opts,
      workspaces: [
        { workspaceId: 'home', action: 'drop' },
        { workspaceId: hx.ids[0], action: 'pr' },
      ],
    });
    expect(findActive.mock.calls.map((c) => c[1])).toEqual(['id-api']);
    expect(hx.created.map((x) => x.repo)).toEqual(['api']);
    expect(ws(hx, hx.ids[0]).pullRequest).toMatchObject({
      id: 100,
      status: 'active',
    });
  });

  it('a branch whose base cannot be found is never "no changes", and is not dropped', async () => {
    const hx = await multiHarness([{ name: 'api' }]);
    await hx.store.update((st) => {
      st.tasks[0].extraWorkspaces[0].baseRef = 'no-such-base';
      st.tasks[0].extraWorkspaces[0].baseSha = null;
    });
    const checks = await hx.h['tasks:finishChecks'](hx.t.id);
    expect(checks.workspaces[0].baseKnown).toBe(true);
    expect(checks.workspaces[1]).toMatchObject({
      baseKnown: false,
      uncommitted: [],
    });
    await expect(
      hx.h['tasks:finish'](hx.t.id, {
        ...opts,
        workspaces: [
          { workspaceId: 'home', action: 'keep' },
          { workspaceId: hx.ids[0], action: 'drop' },
        ],
      }),
    ).rejects.toThrow('api has changes now; reload Finish');
    expect(existsSync(hx.repos[0].wt)).toBe(true);
  });

  it('a scan error does not break the Finish checks', async () => {
    const hx = await harness(fakeCrypto(), {
      workspaces: {
        scan: async () => {
          throw new Error('scan exploded');
        },
      } as unknown as WorkspaceDetector,
    });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ openShell: false }));
    await done;
    const checks = await hx.h['tasks:finishChecks'](t.id);
    expect(checks.workspaces.map((w) => w.workspaceId)).toEqual(['home']);
  });

  it('a push-only row pushes without a PR, and records it as pushed', async () => {
    const hx = await multiHarness([{ name: 'api' }]);
    commitFile(hx.repos[0].wt, 'api.txt', 'a\n', 'API change');
    await hx.h['tasks:finish'](hx.t.id, {
      ...opts,
      workspaces: [
        { workspaceId: 'home', action: 'drop' },
        { workspaceId: hx.ids[0], action: 'push' },
      ],
    });
    expect(hx.created).toEqual([]);
    expect(git(hx.repos[0].bare, 'branch', '--list', hx.t.branch)).toContain(
      hx.t.branch,
    );
    expect(ws(hx, hx.ids[0]).summary).toMatchObject({ pushed: true });
    expect(hx.store.state.tasks[0].status).toBe('done');
  });

  it('a worktree removed by hand is reported missing and skipped by Finish', async () => {
    const hx = await multiHarness([{ name: 'api' }]);
    commitFile(hx.t.worktreePath, 'web.txt', 'a\n', 'Web change');
    rmSync(hx.repos[0].wt, { recursive: true, force: true });
    const checks = await hx.h['tasks:finishChecks'](hx.t.id);
    expect(checks.workspaces[1]).toMatchObject({
      workspaceId: hx.ids[0],
      missing: true,
      uncommitted: [],
      commits: 0,
    });
    const view = (await hx.h['tasks:list']())[0];
    expect(view.extraWorkspaces.map((w) => w.id)).toEqual(hx.ids);
    await hx.h['tasks:finish'](hx.t.id, {
      ...opts,
      workspaces: [
        { workspaceId: 'home', action: 'pr' },
        { workspaceId: hx.ids[0], action: 'pr' },
      ],
    });
    expect(hx.push.mock.calls.map((c) => c[0])).toEqual([hx.t.worktreePath]);
    expect(hx.created.map((x) => x.repo)).toEqual(['Web']);
    expect(hx.store.state.tasks[0].status).toBe('done');
  });

  it('a repo in another organization gets a PR without the work item link, naming it instead', async () => {
    const hx = await multiHarness([{ name: 'docs', org: 'fabrikam' }], {
      workItem: {
        id: '48231',
        type: 'User Story',
        title: 'Show estimated delivery date',
        url: 'https://dev.azure.com/contoso/P/_workitems/edit/48231',
        project: null,
      },
    });
    commitFile(hx.repos[0].wt, 'docs.txt', 'a\n', 'Docs change');
    await hx.h['tasks:finish'](hx.t.id, {
      ...opts,
      workspaces: [
        { workspaceId: 'home', action: 'drop' },
        { workspaceId: hx.ids[0], action: 'pr' },
      ],
    });
    expect(hx.created).toHaveLength(1);
    expect(hx.created[0].connectionId).toBe(hx.repos[0].connectionId);
    const args = hx.created[0].args as {
      workItemId: number | null;
      description: string;
    };
    expect(args.workItemId).toBeNull();
    expect(args.description).toContain(
      'Work item: https://dev.azure.com/contoso/P/_workitems/edit/48231',
    );
    expect(ws(hx, hx.ids[0]).pullRequest).toMatchObject({
      url: 'https://dev.azure.com/fabrikam/P/_git/docs/pullrequest/100',
    });
  });
});

describe('handlers: usage:costs', () => {
  it('usage:costs sums billable EUR per task and skips unknown ids', async () => {
    const hx = await harness();
    const add = (id: string, taskId: string, sessionId: string) =>
      hx.usage.add({
        id,
        taskId,
        tool: 'claude-code',
        sessionId,
        model: 'claude-opus-5-5',
        at: '2026-10-14T10:00:00.000Z',
        inputTokens: 1_000_000,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        fast: false,
      });
    await add('a', 'ta', 's1');
    await add('b', 'ta', 's2');
    await add('c', 'tb', 's3');
    await hx.h['usage:setBillable']('ta', 's2', false);
    const costs = await hx.h['usage:costs'](['ta', 'tb', 'nope']);
    expect(Object.keys(costs).sort()).toEqual(['ta', 'tb']);
    expect(costs['ta']).toBeCloseTo(3.68, 5);
    expect(costs['tb']).toBeCloseTo(3.68, 5);
  });
});
