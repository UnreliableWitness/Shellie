import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchState } from '../../shared/projectFetch';
import {
  writeProjectPage,
  writeRepositoryPage,
  type Need,
  type ProjectFacts,
} from '../../shared/projectPages';
import type { ProjectReport, ReportLine } from '../../shared/projectReport';
import type { SetupCheck, SetupReport } from '../../shared/setup';
import type { Repo } from '../../shared/types';
import type { ShelliePages } from '../brain/project/pages';
import type { Platform } from '../platform/Platform';
import type { ProbeRunner } from '../services/agentDetector';
import {
  botHere,
  buildProjectReport,
  createProjectReports,
  reportsHear,
  type BotHere,
  type ProjectReportDeps,
  type RepoSettingsHere,
} from './projectReport';
import { REMOTE_READS_AT_ONCE } from './remotes';

const CONN = 'c1';
const BRAIN = 'b1';
const TODAY = { summary: '', body: '', today: '2026-12-21' };

const projectFacts = (o: Partial<ProjectFacts> = {}): ProjectFacts => ({
  name: 'Shop',
  tracker: { kind: 'azure-devops', organization: 'contoso', project: 'Shop' },
  signIns: [],
  bots: [],
  ...o,
});

const repoPage = (address: string, needs: Need[] = []) =>
  writeRepositoryPage(
    address.split('/').pop()!,
    {
      address,
      role: 'work',
      defaultBranch: 'main',
      needs,
      callsRepository: [],
      dependsOnRepository: [],
      usesRepositoryAsReference: [],
      showsHowToUseRepository: [],
      settings: null,
    },
    TODAY,
  );

const API = 'https://github.com/acme/api';
const WEB = 'https://github.com/acme/web';
const API_ID = 'github.com/acme/api';
const WEB_ID = 'github.com/acme/web';

const pagesOf = (
  project: ProjectFacts | string | null,
  repos: Record<string, string>,
): ShelliePages => ({
  project:
    project === null || typeof project === 'string'
      ? project
      : writeProjectPage(project, TODAY),
  repositories: new Map(Object.entries(repos)),
});

const check = (
  id: SetupCheck['id'],
  state: SetupCheck['state'],
  detail: string | null = null,
): SetupCheck => ({ id, state, detail, needed: false });

const setupWith = (...checks: SetupCheck[]): SetupReport => ({
  checkedAt: '2026-12-21T10:00:00.000Z',
  checks,
});

const goodSetup = () =>
  setupWith(
    check('git', 'ok', '2.45.1'),
    check('claude', 'ok', '1.0.0'),
    check('opencode', 'missing'),
    check('copilot', 'missing'),
    check('node', 'ok', 'Node 22.3.0, npm 10.8.0'),
    check(`ado:${CONN}`, 'ok', 'contoso/Shop'),
  );

/** Tool outputs by command (`program args`); anything else fails as "not found". */
type RunResult = Awaited<ReturnType<ProbeRunner>>;
type Outputs = Record<string, RunResult | Promise<RunResult>>;

/** As Windows says it: the py launcher first, no Apple stand-ins. */
const fakePlatform = {
  toolCommand: (program: string, args: string[]) => ({
    command: program,
    args,
  }),
  pythonVersionArgs: () => [
    ['py', '-3', '--version'],
    ['python', '--version'],
  ],
} as unknown as Platform;

let tmp: string;
const folder = async (name: string) => {
  const f = path.join(tmp, name);
  await fs.mkdir(f, { recursive: true });
  return f;
};

const repo = (o: Partial<Repo> & { id: string; path: string }): Repo => ({
  name: path.basename(o.path),
  baseBranch: 'main',
  connectionId: CONN,
  configFound: false,
  discovered: false,
  managed: false,
  overrides: {},
  ...o,
});

/** One half of `repoSettings`, as a test gives it. */
type Ask<T> = (repo: Repo, brainId: string, pages: ShelliePages) => Promise<T>;

type Setup = {
  pages?: ShelliePages | (() => Promise<ShelliePages>);
  repos?: Repo[];
  remotes?: Record<string, string | null | Promise<string | null> | Error>;
  leftOut?: string[] | (() => Promise<string[]>);
  fetches?: Record<string, FetchState>;
  setup?: SetupReport | null;
  bots?: Record<string, BotHere>;
  recheck?: (id: string) => Promise<SetupReport>;
  commands?: Ask<RepoSettingsHere['wait']>;
  localFiles?: Ask<RepoSettingsHere['localFiles']>;
  outputs?: Outputs;
  brain?: { id: string; path: string; connectionId: string } | null;
};

function deps(s: Setup = {}) {
  const ran: string[] = [];
  const events: { name: string; props: Record<string, number> }[] = [];
  const changed: string[] = [];
  const run = vi.fn(
    async (cmd: { command: string; args: string[] }): Promise<RunResult> => {
      const key = [cmd.command, ...cmd.args].join(' ');
      ran.push(key);
      const out = s.outputs?.[key];
      return out ? await out : { code: 1, stdout: '', stderr: 'not found' };
    },
  );
  const d: ProjectReportDeps = {
    brain: () =>
      s.brain === undefined
        ? { id: BRAIN, path: '/brain', connectionId: CONN }
        : s.brain,
    pages: async () =>
      typeof s.pages === 'function'
        ? s.pages()
        : (s.pages ??
          pagesOf(projectFacts(), {
            'wiki/shellie-repo-api.md': repoPage(API),
          })),
    repos: () => s.repos ?? [],
    remotes: {
      remoteUrl: async (f) => {
        const v = s.remotes?.[path.basename(f)];
        if (v instanceof Error) throw v;
        return v === undefined ? null : await v;
      },
      timeoutMs: 50,
    },
    leftOut: async () =>
      typeof s.leftOut === 'function' ? s.leftOut() : (s.leftOut ?? []),
    fetchStates: () => s.fetches ?? {},
    setup: async () => (s.setup === undefined ? goodSetup() : s.setup),
    bots: vi.fn(async () => s.bots ?? {}),
    ...(s.recheck && { recheckSetup: s.recheck }),
    ...((s.commands || s.localFiles) && {
      repoSettings: async (r, brainId, p) => ({
        wait: s.commands ? await s.commands(r, brainId, p) : null,
        localFiles: s.localFiles ? await s.localFiles(r, brainId, p) : [],
      }),
    }),
    tools: {
      run,
      platform: fakePlatform,
      now: () => 0,
    },
    now: () => Date.parse('2026-12-21T12:00:00.000Z'),
    changed: (id) => changed.push(id),
    event: (name, props) => events.push({ name, props }),
    // Events settle and the warm build waits: not in these tests, unless one says so.
    limits: { pagesMs: 100, partMs: 100, settleMs: 0, warmMs: 0 },
  };
  return { d, ran, events, changed, run };
}

const line = (r: ProjectReport | null, id: string): ReportLine => {
  const l = r?.lines.find((x) => x.id === id);
  if (!l) throw new Error(`no line ${id} in ${JSON.stringify(r?.lines)}`);
  return l;
};

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-report-'));
});
afterEach(async () => {
  vi.useRealTimers();
  await fs.rm(tmp, { recursive: true, force: true });
});

describe('buildProjectReport', () => {
  it('is null without a brain or without a project page', async () => {
    expect(await buildProjectReport(deps({ brain: null }).d, CONN)).toBeNull();
    expect(
      await buildProjectReport(deps({ pages: pagesOf(null, {}) }).d, CONN),
    ).toBeNull();
  });

  it("says a part by its page's own name, not the name made from its address", async () => {
    const page = writeRepositoryPage(
      'DXP.PreprSchema',
      {
        address: 'https://github.com/acme/dxp.preprschema',
        role: 'work',
        defaultBranch: 'main',
        needs: [],
        callsRepository: [],
        dependsOnRepository: [],
        usesRepositoryAsReference: [],
        showsHowToUseRepository: [],
        settings: null,
      },
      TODAY,
    );
    const { d } = deps({
      pages: pagesOf(projectFacts(), {
        'wiki/shellie-repo-dxp.preprschema.md': page,
      }),
      repos: [],
      remotes: {},
    });
    const r = await buildProjectReport(d, BRAIN, { asked: true });
    const l = line(r, 'repo:github.com/acme/dxp.preprschema');
    expect(l.repository).toBe('DXP.PreprSchema');
    expect(l.text).toBe('DXP.PreprSchema is not on this computer.');
  });

  it('finds an own folder at another address by the repository name, when the page title differs', async () => {
    const api = await folder('api');
    const page = writeRepositoryPage(
      'Shop API',
      {
        address: API,
        role: 'work',
        defaultBranch: 'main',
        needs: [{ tool: 'cosmos-db-emulator', range: '*' }],
        callsRepository: [],
        dependsOnRepository: [],
        usesRepositoryAsReference: [],
        showsHowToUseRepository: [],
        settings: null,
      },
      TODAY,
    );
    const { d } = deps({
      pages: pagesOf(projectFacts(), { 'wiki/shellie-repo-api.md': page }),
      repos: [repo({ id: 'r1', path: api })],
      remotes: { api: 'https://github.com/me/api' },
    });
    const r = await buildProjectReport(d, CONN);
    expect(line(r, `repo:${API_ID}`)).toMatchObject({
      state: 'refused',
      repository: 'Shop API',
      text: 'Shop API is in your own folder, but its address is github.com/me/api, not github.com/acme/api.',
      fix: { kind: 'confirm-fork', repoId: 'r1' },
    });
    // A need with any version says only the tool, with no space before the stop.
    expect(
      r!.lines.find((l) => l.need?.tool === 'cosmos-db-emulator')?.text,
    ).toBe('Check this yourself: cosmos-db-emulator.');
  });

  it('gives the lines in order when everything is in place', async () => {
    const api = await folder('api');
    const { d, events } = deps({
      pages: pagesOf(projectFacts(), {
        'wiki/shellie-repo-api.md': repoPage(API, [
          { tool: 'node', range: '>=22' },
        ]),
      }),
      repos: [repo({ id: 'r1', path: api })],
      remotes: { api: `${API}.git` },
    });
    const r = await buildProjectReport(d, BRAIN, { asked: true });
    expect(r?.lines.map((l) => [l.id, l.state])).toEqual([
      ['pages', 'ok'],
      ['sign-in', 'ok'],
      [`repo:${API_ID}`, 'ok'],
      [`need:${API_ID}:node`, 'ok'],
      ['agent', 'ok'],
    ]);
    expect(r?.summary).toEqual({
      text: 'Ready to work on this project.',
      open: false,
      toLookAt: false,
    });
    expect(r?.at).toBe('2026-12-21T12:00:00.000Z');
    expect(line(r, 'pages').text).toBe(
      'The project page and its part page fit their form.',
    );
    expect(line(r, 'sign-in').text).toBe(
      'Signed in to contoso/Shop on Azure DevOps.',
    );
    expect(line(r, `repo:${API_ID}`)).toMatchObject({
      about: 'repository',
      repository: 'api',
      text: 'api is here.',
      fix: null,
      repoIds: ['r1'],
    });
    expect(line(r, `need:${API_ID}:node`)).toMatchObject({
      about: 'need',
      repository: 'api',
      repoIds: ['r1'],
      text: 'api needs Node 22 or newer. This computer has 22.3.0.',
    });
    expect(line(r, 'agent').text).toBe(
      'Claude Code is installed and signed in.',
    );
    expect(events).toEqual([
      {
        name: 'project.report',
        props: {
          lines: 5,
          ok: 5,
          missing: 0,
          signedOut: 0,
          refused: 0,
          unreachable: 0,
          unknown: 0,
          selfCheck: 0,
          fetching: 0,
          checking: 0,
        },
      },
    ]);
  });

  describe('pages', () => {
    it("a repository page that does not fit is named, and the other repositories' lines stay", async () => {
      const api = await folder('api');
      const { d } = deps({
        pages: pagesOf(projectFacts(), {
          'wiki/shellie-repo-api.md': repoPage(API),
          'wiki/shellie-repo-web.md': '---\ntype: shellieRepository\n---\n',
        }),
        repos: [repo({ id: 'r1', path: api })],
        remotes: { api: `${API}.git` },
      });
      const r = await buildProjectReport(d, BRAIN);
      expect(r?.lines.map((l) => l.id)).toEqual([
        'pages',
        'sign-in',
        `repo:${API_ID}`,
        'agent',
      ]);
      expect(line(r, 'pages')).toMatchObject({
        state: 'refused',
        text: "web's page does not fit its form.",
        fix: { kind: 'open-project-view' },
      });
      expect(line(r, `repo:${API_ID}`).text).toBe('api is here.');
      expect(line(r, 'sign-in').text).toBe(
        'Signed in to contoso/Shop on Azure DevOps.',
      );
      expect(r?.summary.text).toBe('1 thing needs you.');
    });

    it("names a broken page by the repository it belongs to on this computer, else by the page's name", async () => {
      const mine = await folder('my-api');
      const broken = `---\ntype: shellieRepository\naddress: ${API}\nrole: work\nbaseBranch: [main\ncopyFiles:\n  - .env\n---\n`;
      const r = await buildProjectReport(
        deps({
          pages: pagesOf(projectFacts(), {
            'wiki/shellie-repo-acme-api.md': broken,
            'wiki/shellie-repo-acme-tool.md': broken.replace('/api', '/tool'),
          }),
          repos: [repo({ id: 'r1', path: mine })],
          remotes: { 'my-api': `${API}.git` },
        }).d,
        BRAIN,
      );
      expect(line(r, 'pages').text).toBe(
        'The pages of acme-tool and my-api do not fit their form.',
      );
    });

    it('names every repository page that does not fit, the project page first', async () => {
      const broken = '---\ntype: shellieRepository\n---\n';
      const two = await buildProjectReport(
        deps({
          pages: pagesOf(projectFacts(), {
            'wiki/shellie-repo-web.md': broken,
            'wiki/shellie-repo-tool.md': `---\ntype: shellieRepository\naddress: https://github.com/acme/tool\nrole: boss\n---\n`,
          }),
        }).d,
        BRAIN,
      );
      expect(line(two, 'pages').text).toBe(
        'The pages of tool and web do not fit their form.',
      );
      const withProject = await buildProjectReport(
        deps({
          pages: pagesOf('---\ntype: shellieProject\n---\n', {
            'wiki/shellie-repo-web.md': broken,
          }),
        }).d,
        BRAIN,
      );
      expect(line(withProject, 'pages').text).toBe(
        "The project page and web's page do not fit their form.",
      );
      // The project page does not fit: nothing that depends on it is said.
      expect(withProject?.lines.map((l) => l.id)).toEqual(['pages', 'sign-in']);
    });

    it('a broken project page says so', async () => {
      const { d } = deps({
        pages: pagesOf('---\ntype: shellieProject\n---\n', {}),
      });
      const r = await buildProjectReport(d, BRAIN);
      expect(line(r, 'pages').text).toBe(
        'The project page does not fit its form.',
      );
      expect(r?.lines.map((l) => l.id)).toEqual(['pages', 'sign-in']);
      expect(line(r, 'sign-in').text).toBe(
        "Signed in to the project's tracker.",
      );
    });

    it('pages that cannot be read in time: could not be checked, the sign-in still arrives', async () => {
      const { d } = deps({ pages: () => new Promise(() => {}) });
      const r = await buildProjectReport(d, BRAIN);
      expect(r?.lines.map((l) => [l.id, l.state])).toEqual([
        ['pages', 'unknown'],
        ['sign-in', 'ok'],
      ]);
      expect(line(r, 'pages').text).toBe(
        "The project's pages could not be checked.",
      );
      expect(r?.summary.text).toBe('1 thing could not be checked.');
    });
  });

  describe('sign-in', () => {
    it('refused: sign in again', async () => {
      const { d } = deps({ setup: setupWith(check(`ado:${CONN}`, 'refused')) });
      const r = await buildProjectReport(d, BRAIN);
      expect(line(r, 'sign-in')).toMatchObject({
        state: 'refused',
        text: 'Shellie cannot sign in to contoso/Shop on Azure DevOps. Sign in again.',
        fix: { kind: 'sign-in', connectionId: CONN },
      });
    });

    it('a token single sign-on has not authorised: its words and its link', async () => {
      const { d } = deps({
        setup: setupWith({
          ...check(`ado:${CONN}`, 'refused'),
          hint: {
            kind: 'sso',
            text: 'Authorise this token for acme.',
            url: 'https://github.com/orgs/acme/sso',
          },
        }),
      });
      const r = await buildProjectReport(d, BRAIN);
      expect(line(r, 'sign-in')).toMatchObject({
        state: 'refused',
        text: 'Authorise this token for acme.',
        fix: { kind: 'link', url: 'https://github.com/orgs/acme/sso' },
      });
    });

    it('names the connection it checks, not the page’s tracker', async () => {
      const { d } = deps({ setup: setupWith(check(`ado:${CONN}`, 'ok')) });
      d.signInName = () => 'contoso/Webshop on Azure DevOps';
      const r = await buildProjectReport(d, BRAIN);
      expect(line(r, 'sign-in').text).toBe(
        'Signed in to contoso/Webshop on Azure DevOps.',
      );
    });

    it('every sign-in the page names beyond the tracker’s is the person’s to check, named as written', async () => {
      const { d } = deps({
        // A page written by hand with a token in a sign-in's name: read, never quoted.
        pages: pagesOf(
          writeProjectPage(
            projectFacts({
              signIns: [
                'azure devops CONTOSO',
                'npm registry',
                'NPM Registry',
                'Vault',
                'TOKEN-HERE',
              ],
            }),
            TODAY,
          ).replace(
            'TOKEN-HERE',
            'npm ghp_abcdefghijklmnopqrstuvwxyz0123456789',
          ),
          {},
        ),
      });
      const r = await buildProjectReport(d, BRAIN);
      expect(
        r?.lines
          .filter((l) => l.about === 'sign-in')
          .map((l) => [l.id, l.state, l.text]),
      ).toEqual([
        ['sign-in', 'ok', 'Signed in to contoso/Shop on Azure DevOps.'],
        [
          'sign-in:npm registry',
          'self-check',
          'Check this yourself: npm registry.',
        ],
        ['sign-in:vault', 'self-check', 'Check this yourself: Vault.'],
        [
          'sign-in:token-1',
          'self-check',
          'Check this yourself: a name that looks like a token.',
        ],
      ]);
      expect(JSON.stringify(r)).not.toContain('ghp_');
      expect(r?.summary).toEqual({
        text: '3 things to check yourself.',
        open: true,
        toLookAt: true,
      });
    });

    describe('sign-ins Shellie can check', () => {
      const signInsOf = (names: string[]) =>
        pagesOf(projectFacts({ signIns: names }), {});
      const lines = (r: ProjectReport | null) =>
        r?.lines
          .filter((l) => l.about === 'sign-in' && l.id !== 'sign-in')
          .map((l) => [l.id, l.state, l.text]);

      it('GitHub: signed in by gh auth status, not signed in, and not run at all', async () => {
        const ok = deps({
          pages: signInsOf(['github']),
          outputs: { 'gh auth status': { code: 0, stdout: '', stderr: '' } },
        });
        expect(lines(await buildProjectReport(ok.d, BRAIN))).toEqual([
          ['sign-in:github', 'ok', 'Signed in to GitHub.'],
        ]);
        const out = deps({
          pages: signInsOf(['GitHub']),
          outputs: { 'gh auth status': { code: 1, stdout: '', stderr: 'x' } },
        });
        expect(
          (await buildProjectReport(out.d, BRAIN))?.lines.at(-2),
        ).toMatchObject({
          state: 'signed-out',
        });
        const none = deps({ pages: signInsOf(['GitHub']) });
        none.run.mockRejectedValue(new Error('spawn gh ENOENT'));
        expect(lines(await buildProjectReport(none.d, BRAIN))).toEqual([
          [
            'sign-in:github',
            'unknown',
            'The sign-in to GitHub could not be checked.',
          ],
        ]);
      });

      it('GitHub: a working GitHub connection is enough, gh is not run', async () => {
        const t = deps({
          pages: signInsOf(['GitHub']),
          setup: setupWith(check(`ado:${CONN}`, 'ok'), check('ado:g1', 'ok')),
        });
        t.d.connections = () => [
          { id: 'g1', tracker: { kind: 'github', owner: 'acme', board: null } },
        ];
        expect(lines(await buildProjectReport(t.d, BRAIN))?.[0][1]).toBe('ok');
        expect(t.ran).not.toContain('gh auth status');
      });

      it('Azure DevOps: with a working token for the organization, without one, and a token that fails', async () => {
        const conn = (id: string, organization: string) => ({
          id,
          tracker: {
            kind: 'azure-devops' as const,
            organization,
            project: 'Shop',
          },
        });
        const ok = deps({
          pages: signInsOf(['azure devops']),
          setup: setupWith(check('ado:a1', 'ok'), check('ado:a2', 'refused')),
        });
        ok.d.connections = () => [conn('a1', 'Contoso'), conn('a2', 'other')];
        expect(lines(await buildProjectReport(ok.d, BRAIN))?.[0][1]).toBe('ok');
        const none = deps({
          pages: signInsOf(['Azure DevOps']),
          setup: setupWith(check('ado:a2', 'ok')),
        });
        none.d.connections = () => [conn('a2', 'other')];
        expect(lines(await buildProjectReport(none.d, BRAIN))?.[0]).toEqual([
          'sign-in:azure devops',
          'missing',
          'No Azure DevOps connection for contoso on this computer.',
        ]);
        const bad = deps({
          pages: signInsOf(['Azure DevOps']),
          setup: setupWith(check('ado:a1', 'refused')),
        });
        bad.d.connections = () => [conn('a1', 'contoso')];
        expect(lines(await buildProjectReport(bad.d, BRAIN))?.[0][1]).toBe(
          'signed-out',
        );
      });

      it('Azure and Azure CLI: az account show; az missing is "could not be checked"; results are kept, fresh reads again', async () => {
        const azv = {
          'az version --output json': {
            code: 0,
            stdout: '{"azure-cli": "2.61.0"}',
            stderr: '',
          },
          'az account show --output none': { code: 0, stdout: '', stderr: '' },
        };
        const t = deps({
          pages: signInsOf(['Azure CLI', 'azure']),
          outputs: azv,
        });
        const r = await buildProjectReport(t.d, BRAIN);
        expect(lines(r)).toEqual([
          ['sign-in:azure cli', 'ok', 'Signed in to the Azure CLI.'],
          ['sign-in:azure', 'ok', 'Signed in to the Azure CLI.'],
        ]);
        await buildProjectReport(t.d, BRAIN);
        const shows = () =>
          t.ran.filter((k) => k === 'az account show --output none').length;
        expect(shows()).toBe(1);
        await buildProjectReport(t.d, BRAIN, { fresh: true });
        expect(shows()).toBe(2);
        const gone = deps({ pages: signInsOf(['Azure']) });
        gone.run.mockRejectedValue(new Error('spawn az ENOENT'));
        expect(lines(await buildProjectReport(gone.d, BRAIN))).toEqual([
          [
            'sign-in:azure',
            'unknown',
            'The sign-in to the Azure CLI could not be checked.',
          ],
        ]);
      });

      it('before the setup check has run, a connection-fed sign-in says Checking…', async () => {
        const t = deps({ pages: signInsOf(['Azure DevOps']), setup: null });
        t.d.connections = () => [
          {
            id: 'a1',
            tracker: {
              kind: 'azure-devops',
              organization: 'contoso',
              project: 'Shop',
            },
          },
        ];
        expect(lines(await buildProjectReport(t.d, BRAIN))?.[0]).toEqual([
          'sign-in:azure devops',
          'checking',
          'Checking…',
        ]);
      });

      it('another name stays "Check this yourself", and no page text reaches a command', async () => {
        const t = deps({
          pages: signInsOf(['GitHub Enterprise', 'Azure; rm -rf x']),
        });
        const r = await buildProjectReport(t.d, BRAIN);
        expect(lines(r)?.map((l) => l[1])).toEqual([
          'self-check',
          'self-check',
        ]);
        expect(t.ran.join('|')).not.toMatch(/rm -rf|Enterprise/);
      });
    });

    it('unreachable; and right after launch, before the setup check has run, Checking…', async () => {
      const a = await buildProjectReport(
        deps({ setup: setupWith(check(`ado:${CONN}`, 'unreachable')) }).d,
        CONN,
      );
      expect(line(a, 'sign-in')).toMatchObject({
        state: 'unreachable',
        text: 'contoso/Shop on Azure DevOps did not answer.',
        fix: null,
      });
      const b = await buildProjectReport(deps({ setup: null }).d, CONN);
      expect(line(b, 'sign-in')).toMatchObject({
        state: 'checking',
        text: 'Checking…',
        fix: null,
      });
      expect(line(b, 'agent')).toMatchObject({
        state: 'checking',
        text: 'Checking…',
      });
      // Never "2 things could not be checked.".
      expect(b?.summary.text).toBe(
        '1 thing needs you. Checking this computer…',
      );
      expect(b?.summary.text).not.toMatch(/could not be checked/);
    });
  });

  describe('repositories', () => {
    it('not here: fetch; waiting, fetching and a failed fetch', async () => {
      const pages = pagesOf(projectFacts(), {
        'wiki/shellie-repo-api.md': repoPage(API),
        'wiki/shellie-repo-web.md': repoPage(WEB),
      });
      const a = await buildProjectReport(deps({ pages }).d, CONN);
      expect(line(a, `repo:${API_ID}`)).toMatchObject({
        state: 'missing',
        text: 'api is not on this computer.',
        fix: { kind: 'fetch', identity: API_ID },
      });
      const b = await buildProjectReport(
        deps({
          pages,
          fetches: {
            [API_ID]: { state: 'fetching', step: 'receiving', percent: 40 },
            [WEB_ID]: { state: 'waiting' },
          },
        }).d,
        CONN,
      );
      // Pinned whole: the window's tests (ComputerTodos.test.tsx) use these very lines with these fetch states.
      expect(line(b, `repo:${API_ID}`)).toEqual({
        id: `repo:${API_ID}`,
        about: 'repository',
        repository: 'api',
        identity: API_ID,
        state: 'fetching',
        text: 'api is being downloaded.',
        fix: null,
      });
      expect(line(b, `repo:${WEB_ID}`)).toEqual({
        id: `repo:${WEB_ID}`,
        about: 'repository',
        repository: 'web',
        identity: WEB_ID,
        state: 'fetching',
        text: 'web waits to be downloaded.',
        fix: null,
      });
      expect(b!.summary.text).toBe('2 repositories are being fetched.');
      const c = await buildProjectReport(
        deps({
          pages,
          fetches: {
            [API_ID]: {
              state: 'failed',
              reason: 'unauthorized',
              message: 'The sign-in cannot read api.',
            },
          },
        }).d,
        CONN,
      );
      expect(line(c, `repo:${API_ID}`)).toEqual({
        id: `repo:${API_ID}`,
        about: 'repository',
        repository: 'api',
        identity: API_ID,
        state: 'missing',
        // The reason is the fetch row's, under the line: once.
        text: 'api is not on this computer.',
        fix: { kind: 'fetch', identity: API_ID },
      });
    });

    it('left out: a quiet ok line, and its needs are not checked', async () => {
      const { d, ran } = deps({
        pages: pagesOf(projectFacts(), {
          'wiki/shellie-repo-api.md': repoPage(API, [
            { tool: 'node', range: '22' },
          ]),
        }),
        leftOut: [API_ID],
      });
      const r = await buildProjectReport(d, BRAIN);
      expect(line(r, `repo:${API_ID}`)).toMatchObject({
        state: 'ok',
        text: 'api is left out on this computer.',
        fix: null,
      });
      expect(r?.lines.some((l) => l.about === 'need')).toBe(false);
      expect(ran).toEqual([]);
    });

    it('a clone under another project or none counts as here; a folder that is gone does not', async () => {
      const api = await folder('api');
      const r = await buildProjectReport(
        deps({
          repos: [
            repo({ id: 'r0', path: path.join(tmp, 'gone', 'web') }),
            repo({ id: 'r1', path: api, connectionId: null }),
          ],
          pages: pagesOf(projectFacts(), {
            'wiki/shellie-repo-api.md': repoPage(API),
            'wiki/shellie-repo-web.md': repoPage(WEB),
          }),
          remotes: { api: API, web: WEB },
        }).d,
        CONN,
      );
      expect(line(r, `repo:${API_ID}`).state).toBe('ok');
      expect(line(r, `repo:${WEB_ID}`).state).toBe('missing');
    });

    it('an own folder whose remote differs: confirm it; once confirmed, a quiet ok line', async () => {
      const api = await folder('api');
      const fork = 'https://github.com/me/api';
      const pages = pagesOf(projectFacts(), {
        'wiki/shellie-repo-api.md': repoPage(API, [
          { tool: 'node', range: '22' },
        ]),
      });
      const a = await buildProjectReport(
        deps({
          pages,
          repos: [repo({ id: 'r1', path: api })],
          remotes: { api: fork },
        }).d,
        CONN,
      );
      expect(line(a, `repo:${API_ID}`)).toMatchObject({
        state: 'refused',
        text: 'api is in your own folder, but its address is github.com/me/api, not github.com/acme/api.',
        fix: {
          kind: 'confirm-fork',
          repoId: 'r1',
          identity: 'github.com/me/api',
        },
      });
      // Its tools are this computer's all the same.
      expect(line(a, `need:${API_ID}:node`).state).toBe('ok');
      const b = await buildProjectReport(
        deps({
          pages,
          repos: [
            repo({ id: 'r1', path: api, acceptedRemote: 'github.com/me/api' }),
          ],
          remotes: { api: fork },
        }).d,
        CONN,
      );
      expect(line(b, `repo:${API_ID}`)).toMatchObject({
        state: 'ok',
        text: 'api is in your own folder, at github.com/me/api. You confirmed it is right.',
        fix: null,
      });
      // Confirmed for another address: asked again.
      const c = await buildProjectReport(
        deps({
          pages,
          repos: [
            repo({ id: 'r1', path: api, acceptedRemote: 'github.com/old/api' }),
          ],
          remotes: { api: fork },
        }).d,
        CONN,
      );
      expect(line(c, `repo:${API_ID}`).state).toBe('refused');
    });

    it('Shellie’s own copy or another project’s folder is never taken for a fork', async () => {
      const api = await folder('api');
      const r = await buildProjectReport(
        deps({
          repos: [repo({ id: 'r1', path: api, managed: true })],
          remotes: { api: 'https://github.com/me/api' },
        }).d,
        CONN,
      );
      expect(line(r, `repo:${API_ID}`).state).toBe('missing');
    });

    it('a remote that cannot be read in time: could not be checked', async () => {
      const api = await folder('api');
      const r = await buildProjectReport(
        deps({
          repos: [repo({ id: 'r1', path: api })],
          remotes: { api: new Promise(() => {}) },
        }).d,
        CONN,
      );
      expect(line(r, `repo:${API_ID}`)).toMatchObject({
        state: 'unknown',
        text: 'Whether api is here could not be checked.',
        fix: null,
      });
    });

    it('a left-out list that does not answer: every repository could not be checked', async () => {
      const r = await buildProjectReport(
        deps({ leftOut: () => new Promise(() => {}) }).d,
        CONN,
      );
      expect(line(r, `repo:${API_ID}`).state).toBe('unknown');
      expect(line(r, 'agent').state).toBe('ok');
    });
  });

  describe('needs', () => {
    const twoRepos = async (apiNeeds: Need[], webNeeds: Need[]) => {
      const api = await folder('api');
      const web = await folder('web');
      return {
        pages: pagesOf(projectFacts(), {
          'wiki/shellie-repo-api.md': repoPage(API, apiNeeds),
          'wiki/shellie-repo-web.md': repoPage(WEB, webNeeds),
        }),
        repos: [repo({ id: 'r1', path: api }), repo({ id: 'r2', path: web })],
        remotes: { api: API, web: WEB },
      };
    };

    it('.NET side by side: a need holds when any SDK does, else names the newest', async () => {
      const api = await folder('api');
      const two = (range: string) =>
        deps({
          pages: pagesOf(projectFacts(), {
            'wiki/shellie-repo-api.md': repoPage(API, [
              { tool: 'dotnet', range },
            ]),
          }),
          repos: [repo({ id: 'r1', path: api })],
          remotes: { api: API },
          outputs: {
            'dotnet --list-sdks': {
              code: 0,
              stdout:
                '8.0.404 [C:\\Program Files\\dotnet\\sdk]\r\n9.0.100 [C:\\Program Files\\dotnet\\sdk]\r\n',
              stderr: '',
            },
          },
        }).d;
      const need = async (range: string) =>
        line(
          await buildProjectReport(two(range), BRAIN),
          `need:${API_ID}:dotnet`,
        );
      for (const range of ['8.x', '~8.0', '<9'])
        expect(await need(range), range).toMatchObject({
          state: 'ok',
          text: expect.stringMatching(/This computer has 8\.0\.404\.$/),
        });
      expect(await need('9')).toMatchObject({
        state: 'ok',
        text: 'api needs .NET 9 or newer. This computer has 9.0.100.',
      });
      expect(await need('>=10')).toMatchObject({
        state: 'missing',
        text: 'api needs .NET 10 or newer. This computer has 9.0.100.',
        fix: { kind: 'get-tool', toolId: 'dotnet' },
      });
    });

    it('when the tools part runs out of time, the tools already read keep their answer', async () => {
      const api = await folder('api');
      const { d } = deps({
        pages: pagesOf(projectFacts(), {
          'wiki/shellie-repo-api.md': repoPage(API, [
            { tool: 'go', range: '1.22' },
            { tool: 'docker', range: '27' },
          ]),
        }),
        repos: [repo({ id: 'r1', path: api })],
        remotes: { api: API },
        outputs: {
          'go version': new Promise(() => {}),
          'docker --version': {
            code: 0,
            stdout: 'Docker version 27.0.3, build 7d4bcd8',
            stderr: '',
          },
        },
      });
      const r = await buildProjectReport(d, BRAIN);
      expect(line(r, `need:${API_ID}:docker`).state).toBe('ok');
      expect(line(r, `need:${API_ID}:go`).state).toBe('unknown');
    });

    it('an unquoted range: 3.10 on a page stays 3.10, so Python 3.9 does not hold', async () => {
      const api = await folder('api');
      const page = repoPage(API, [{ tool: 'python', range: '3.9' }]).replace(
        /range: "?3\.9"?/,
        'range: 3.10',
      );
      expect(page).toContain('range: 3.10\n');
      const { d } = deps({
        pages: pagesOf(projectFacts(), { 'wiki/shellie-repo-api.md': page }),
        repos: [repo({ id: 'r1', path: api })],
        remotes: { api: API },
        outputs: {
          'py -3 --version': { code: 0, stdout: 'Python 3.9.18', stderr: '' },
        },
      });
      const r = await buildProjectReport(d, BRAIN);
      expect(line(r, `need:${API_ID}:python`)).toMatchObject({
        state: 'missing',
        text: 'api needs Python 3.10 or newer. This computer has 3.9.18.',
      });
    });

    it('every need line carries its tool: ok, missing, too old, self-check', async () => {
      const api = await folder('api');
      const { d } = deps({
        pages: pagesOf(projectFacts(), {
          'wiki/shellie-repo-api.md': repoPage(API, [
            { tool: 'node', range: '>=22' },
            { tool: 'go', range: '1.22' },
            { tool: 'python', range: '3.10' },
            { tool: 'maven', range: '3.9' },
            { tool: 'Zig', range: '0.11' },
          ]),
        }),
        repos: [repo({ id: 'r1', path: api })],
        remotes: { api: API },
        outputs: {
          'go version': { code: 1, stdout: '', stderr: 'not recognized' },
          'py -3 --version': { code: 0, stdout: 'Python 3.9.18', stderr: '' },
        },
      });
      const r = await buildProjectReport(d, BRAIN);
      expect(line(r, `need:${API_ID}:node`).need).toMatchObject({
        tool: 'Node',
        toolId: 'node',
        range: '>=22',
      });
      expect(line(r, `need:${API_ID}:go`).need).toEqual({
        tool: 'Go',
        toolId: 'go',
        range: '1.22',
        found: null,
      });
      expect(line(r, `need:${API_ID}:python`).need).toEqual({
        tool: 'Python',
        toolId: 'python',
        range: '3.10',
        found: '3.9.18',
      });
      expect(line(r, `need:${API_ID}:maven`).need).toMatchObject({
        tool: 'maven',
        range: '3.9',
        found: null,
      });
      expect(line(r, `need:${API_ID}:zig`).need).toEqual({
        tool: 'Zig',
        toolId: null,
        range: '0.11',
        found: null,
      });
      expect(line(r, 'agent').need).toBeUndefined();
    });

    it('a need with shell characters in its range runs nothing: the person checks it', async () => {
      const api = await folder('api');
      const { d, ran } = deps({
        pages: pagesOf(projectFacts(), {
          'wiki/shellie-repo-api.md': repoPage(API, [
            { tool: 'node', range: '22 | rm -rf x' },
          ]),
        }),
        repos: [repo({ id: 'r1', path: api })],
        remotes: { api: API },
      });
      const r = await buildProjectReport(d, BRAIN);
      expect(line(r, `need:${API_ID}:node`)).toMatchObject({
        state: 'self-check',
        text: 'Check this yourself: Node 22 | rm -rf x.',
      });
      expect(ran).toEqual([]);
    });

    it('holds, fails, missing, unreadable and check-it-yourself, grouped per repository', async () => {
      const base = await twoRepos(
        [
          { tool: 'DotNet', range: '>=9' },
          { tool: 'go', range: '1.22' },
          { tool: 'maven', range: '3.9' },
        ],
        [
          { tool: 'node', range: '20 || 22' },
          { tool: 'docker', range: '*' },
          { tool: 'python', range: '3.11' },
        ],
      );
      const { d, ran } = deps({
        ...base,
        outputs: {
          'dotnet --list-sdks': {
            code: 0,
            stdout: '8.0.404 [/usr/local/share/dotnet/sdk]\n',
            stderr: '',
          },
          'docker --version': {
            code: 0,
            stdout: 'Docker version ???',
            stderr: '',
          },
          'go version': { code: 1, stdout: '', stderr: 'not recognized' },
          'py -3 --version': { code: 0, stdout: 'Python 3.12.1', stderr: '' },
        },
        setup: goodSetup(),
      });
      const r = await buildProjectReport(d, BRAIN);
      expect(
        r?.lines
          .filter((l) => l.about === 'need')
          .map((l) => [l.id, l.state, l.text]),
      ).toEqual([
        [
          `need:${API_ID}:dotnet`,
          'missing',
          'api needs .NET 9 or newer. This computer has 8.0.404.',
        ],
        [
          `need:${API_ID}:go`,
          'missing',
          'api needs Go 1.22 or newer. Go is not on this computer.',
        ],
        [
          `need:${API_ID}:maven`,
          'self-check',
          'Check this yourself: maven 3.9 or newer.',
        ],
        [
          `need:${WEB_ID}:node`,
          'self-check',
          'Check this yourself: Node 20 || 22.',
        ],
        [
          `need:${WEB_ID}:docker`,
          'unknown',
          'web needs Docker. Its version here could not be checked.',
        ],
        [
          `need:${WEB_ID}:python`,
          'ok',
          'web needs Python 3.11 or newer. This computer has 3.12.1.',
        ],
      ]);
      // By the table's id: the window takes the address from Shellie's table, never from a page.
      expect(line(r, `need:${API_ID}:dotnet`).fix).toEqual({
        kind: 'get-tool',
        toolId: 'dotnet',
      });
      expect(line(r, `need:${API_ID}:go`).fix).toEqual({
        kind: 'get-tool',
        toolId: 'go',
      });
      expect(line(r, `need:${API_ID}:maven`).fix).toBeNull();
      // Only the table's tools with their own flags ran; never maven, never node for an unreadable range.
      expect(ran.sort()).toEqual([
        'docker --version',
        'dotnet --list-sdks',
        'go version',
        'py -3 --version',
      ]);
    });

    it('a missing tool the setup check installs gets its setup fix', async () => {
      const base = await twoRepos([{ tool: 'nodejs', range: '22' }], []);
      const { d } = deps({
        ...base,
        setup: setupWith(
          check('git', 'ok'),
          check('claude', 'ok'),
          check('node', 'missing'),
          check(`ado:${CONN}`, 'ok'),
        ),
      });
      const r = await buildProjectReport(d, BRAIN);
      expect(line(r, `need:${API_ID}:node`)).toMatchObject({
        state: 'missing',
        text: 'api needs Node 22 or newer. Node is not on this computer.',
        fix: { kind: 'setup-fix', checkId: 'node' },
      });
    });

    it('Git and Node come from the setup check’s lines, never run a second time', async () => {
      const base = await twoRepos(
        [
          { tool: 'node', range: '22' },
          { tool: 'git', range: '2.40' },
        ],
        [],
      );
      const { d, ran } = deps({
        ...base,
        setup: setupWith(
          check('git', 'ok', '2.45.1.windows.1'),
          check('claude', 'ok'),
          check('node', 'ok', 'Node 22.1.0, npm 10.0.0'),
          check(`ado:${CONN}`, 'ok'),
        ),
        // Another answer than the setup check's: never asked.
        outputs: {
          'node --version': { code: 0, stdout: 'v20.0.0', stderr: '' },
          '/usr/bin/git --version': {
            code: 0,
            stdout: 'git version 2.30.0',
            stderr: '',
          },
        },
      });
      const r = await buildProjectReport(d, BRAIN);
      expect(line(r, `need:${API_ID}:node`)).toMatchObject({
        state: 'ok',
        text: 'api needs Node 22 or newer. This computer has 22.1.0.',
      });
      expect(line(r, `need:${API_ID}:git`)).toMatchObject({
        state: 'ok',
        text: 'api needs Git 2.40 or newer. This computer has 2.45.1.windows.1.',
      });
      expect(ran).toEqual([]);
    });

    it('a missing Git line: its setup fix; a line that could not be checked, or no report: could not be checked', async () => {
      const base = await twoRepos([{ tool: 'git', range: '2' }], []);
      const need = async (setup: SetupReport | null) =>
        line(
          await buildProjectReport(deps({ ...base, setup }).d, BRAIN),
          `need:${API_ID}:git`,
        );
      expect(
        await need(setupWith(check('git', 'missing'), check('claude', 'ok'))),
      ).toMatchObject({
        state: 'missing',
        text: 'api needs Git 2 or newer. Git is not on this computer.',
        fix: { kind: 'setup-fix', checkId: 'git' },
      });
      const unknown = {
        state: 'unknown',
        text: 'api needs Git 2 or newer. Its version here could not be checked.',
        fix: null,
      };
      expect(
        await need(setupWith(check('git', 'unknown'), check('claude', 'ok'))),
      ).toMatchObject(unknown);
      // Ok without a version says nothing to compare.
      expect(
        await need(setupWith(check('git', 'ok'), check('claude', 'ok'))),
      ).toMatchObject(unknown);
      expect(await need(null)).toMatchObject(unknown);
    });

    it('Check again asks the setup check for Git and Node again when a repository here needs them', async () => {
      const base = await twoRepos(
        [
          { tool: 'node', range: '22' },
          { tool: 'go', range: '1' },
        ],
        [{ tool: 'git', range: '2' }],
      );
      // As the setup check does: each recheck applies its line to the newest report. Node was updated since the cached one.
      let newest = goodSetup();
      const recheck = vi.fn(async (id: string) => {
        if (id === 'node')
          newest = setupWith(
            ...newest.checks.map((c) =>
              c.id === 'node' ? { ...c, detail: 'Node 23.1.0, npm 10.8.0' } : c,
            ),
          );
        return newest;
      });
      const { d } = deps({ ...base, recheck });
      expect(
        line(await buildProjectReport(d, BRAIN), `need:${API_ID}:node`).text,
      ).toMatch(/has 22\.3\.0\.$/);
      expect(recheck).not.toHaveBeenCalled();
      const r = await buildProjectReport(d, BRAIN, { fresh: true });
      expect(recheck.mock.calls.map(([id]) => id).sort()).toEqual([
        `ado:${CONN}`,
        'git',
        'node',
      ]);
      expect(line(r, `need:${API_ID}:node`).text).toMatch(/has 23\.1\.0\.$/);

      // No repository here needs them: only the sign-in.
      const other = await twoRepos([{ tool: 'go', range: '1' }], []);
      const none = vi.fn(async () => goodSetup());
      await buildProjectReport(deps({ ...other, recheck: none }).d, BRAIN, {
        fresh: true,
      });
      expect(none.mock.calls).toEqual([[`ado:${CONN}`]]);
    });

    it('a tool outside the table is never run', async () => {
      const base = await twoRepos(
        [
          { tool: 'bash', range: '5' },
          { tool: 'maven', range: '*' },
        ],
        [],
      );
      const { d, ran } = deps(base);
      const r = await buildProjectReport(d, BRAIN);
      expect(line(r, `need:${API_ID}:bash`)).toMatchObject({
        state: 'self-check',
        text: 'Check this yourself: bash 5 or newer.',
      });
      expect(line(r, `need:${API_ID}:maven`).text).toBe(
        'Check this yourself: maven.',
      );
      expect(ran).toEqual([]);
    });

    it('each tool is read once for every repository that needs it, a few at a time', async () => {
      const base = await twoRepos(
        [
          { tool: 'docker', range: '22' },
          { tool: 'go', range: '1' },
          { tool: 'java', range: '17' },
          { tool: 'az', range: '2' },
        ],
        [
          { tool: 'docker', range: '20' },
          { tool: 'dotnet', range: '8' },
        ],
      );
      let running = 0;
      let most = 0;
      const { d, run } = deps(base);
      run.mockImplementation(async () => {
        running++;
        most = Math.max(most, running);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        return { code: 1, stdout: '', stderr: '' };
      });
      await buildProjectReport(d, BRAIN);
      const commands = run.mock.calls.map(([c]) => c.command);
      expect(commands.filter((c) => c === 'docker')).toHaveLength(1);
      expect(most).toBeLessThanOrEqual(3);
    });

    it('a tool read that hangs past the part’s limit: could not be checked, the rest still arrives', async () => {
      const base = await twoRepos([{ tool: 'go', range: '1.22' }], []);
      const { d } = deps({
        ...base,
        outputs: { 'go version': new Promise(() => {}) },
      });
      const r = await buildProjectReport(d, BRAIN);
      expect(line(r, `need:${API_ID}:go`)).toMatchObject({
        state: 'unknown',
        text: 'api needs Go 1.22 or newer. Its version here could not be checked.',
      });
      expect(line(r, 'agent').state).toBe('ok');
    });

    it('needs of a repository that is not here are not checked', async () => {
      const { d, ran } = deps({
        pages: pagesOf(projectFacts(), {
          'wiki/shellie-repo-api.md': repoPage(API, [
            { tool: 'node', range: '22' },
          ]),
        }),
      });
      const r = await buildProjectReport(d, BRAIN);
      expect(r?.lines.some((l) => l.about === 'need')).toBe(false);
      expect(ran).toEqual([]);
    });
  });

  describe('agent', () => {
    it('signed out, none installed, or only unknown', async () => {
      const signedOut = await buildProjectReport(
        deps({
          setup: setupWith(
            check('claude', 'signed-out', '1.0.0'),
            check('opencode', 'missing'),
            check('copilot', 'missing'),
          ),
        }).d,
        CONN,
      );
      expect(line(signedOut, 'agent')).toMatchObject({
        state: 'signed-out',
        text: 'Claude Code is installed but not signed in.',
        fix: { kind: 'setup-fix', checkId: 'claude' },
      });
      const none = await buildProjectReport(
        deps({
          setup: setupWith(
            check('claude', 'missing'),
            check('opencode', 'missing'),
            check('copilot', 'missing'),
          ),
        }).d,
        CONN,
      );
      expect(line(none, 'agent')).toMatchObject({
        state: 'missing',
        text: 'No agent is installed. Install Claude Code, OpenCode or GitHub Copilot CLI.',
        fix: { kind: 'setup-fix', checkId: 'claude' },
      });
      const unsure = await buildProjectReport(
        deps({
          setup: setupWith(
            check('claude', 'missing'),
            check('opencode', 'unknown', 'installed'),
            check('copilot', 'missing'),
          ),
        }).d,
        CONN,
      );
      expect(line(unsure, 'agent')).toMatchObject({
        state: 'unknown',
        text: 'OpenCode is installed. Whether it is signed in could not be checked.',
      });
    });

    it('names a signed-out agent it can fix before one it could not check', async () => {
      const r = await buildProjectReport(
        deps({
          setup: setupWith(
            check('claude', 'unknown', 'installed'),
            check('opencode', 'signed-out', '0.3.0'),
            check('copilot', 'missing'),
          ),
        }).d,
        CONN,
      );
      expect(line(r, 'agent')).toMatchObject({
        state: 'signed-out',
        text: 'OpenCode is installed but not signed in.',
        fix: { kind: 'setup-fix', checkId: 'opencode' },
      });
    });
  });

  describe('bots', () => {
    const pages = pagesOf(projectFacts({ bots: ['triage', 'keeper'] }), {});
    const botsText = async (bots: Record<string, BotHere>) =>
      line(await buildProjectReport(deps({ pages, bots }).d, CONN), 'bots');

    it('a bot is on here only when its card is on and the model was tested', () => {
      expect(botHere('on', false)).toBe('on');
      expect(botHere('on', true)).toBe('waits');
      expect(botHere('needs-tick', true)).toBe('waits');
      expect(botHere('off-here', true)).toBe('not-on');
      expect(botHere('not-on', true)).toBe('not-on');
    });

    it('says how many are set up, and how many wait for the person, never starting with a digit', async () => {
      expect(await botsText({ triage: 'on', keeper: 'on' })).toMatchObject({
        state: 'ok',
        text: 'Both bots the project expects are set up here.',
        fix: null,
      });
      expect(await botsText({})).toMatchObject({
        state: 'ok',
        text: 'None of the 2 bots the project expects are set up here.',
        fix: { kind: 'bots', expected: 2 },
      });
      expect(await botsText({ triage: 'on', keeper: 'not-on' })).toMatchObject({
        state: 'ok',
        text: 'Of the 2 bots the project expects, 1 is set up here.',
        fix: { kind: 'bots', expected: 2 },
      });
      expect(await botsText({ triage: 'on', keeper: 'waits' })).toMatchObject({
        state: 'ok',
        text: 'Of the 2 bots the project expects, 1 is set up here and 1 waits for you to look at it.',
        fix: { kind: 'bots', expected: 2 },
      });
      // Paused on this computer: set up, but not running now; never counted as set up here.
      expect(await botsText({ triage: 'on', keeper: 'paused' })).toMatchObject({
        state: 'ok',
        text: 'Of the 2 bots the project expects, 1 is set up here. 1 is paused on this computer.',
        fix: { kind: 'bots', expected: 2 },
      });
      expect(
        (await botsText({ triage: 'paused', keeper: 'paused' })).text,
      ).toBe('The 2 bots the project expects are paused on this computer.');
      expect((await botsText({ triage: 'paused', keeper: 'waits' })).text).toBe(
        'None of the 2 bots the project expects is set up here; 1 waits for you to look at it. 1 is paused on this computer.',
      );
      expect((await botsText({ triage: 'waits', keeper: 'waits' })).text).toBe(
        'The 2 bots the project expects wait for you to look at them.',
      );
      const three = pagesOf(projectFacts({ bots: ['a', 'b', 'c'] }), {});
      const of3 = async (bots: Record<string, BotHere>) =>
        line(
          await buildProjectReport(deps({ pages: three, bots }).d, CONN),
          'bots',
        ).text;
      expect(await of3({ a: 'waits', b: 'not-on' })).toBe(
        'None of the 3 bots the project expects is set up here; 1 waits for you to look at it.',
      );
      expect(await of3({ a: 'waits', b: 'waits' })).toBe(
        'None of the 3 bots the project expects is set up here; 2 wait for you to look at them.',
      );
      const one = pagesOf(projectFacts({ bots: ['triage'] }), {});
      const only = async (bots: Record<string, BotHere>) =>
        line(
          await buildProjectReport(deps({ pages: one, bots }).d, CONN),
          'bots',
        ).text;
      expect(await only({ triage: 'on' })).toBe(
        'The bot the project expects is set up here.',
      );
      expect(await only({ triage: 'waits' })).toBe(
        'The bot the project expects waits for you to look at it.',
      );
      expect(await only({})).toBe(
        'The bot the project expects is not set up here.',
      );
      const threeOn = pagesOf(projectFacts({ bots: ['a', 'b', 'c'] }), {});
      expect(
        line(
          await buildProjectReport(
            deps({ pages: threeOn, bots: { a: 'on', b: 'on', c: 'on' } }).d,
            CONN,
          ),
          'bots',
        ).text,
      ).toBe('All 3 bots the project expects are set up here.');
    });

    it('no line when the page expects no bots', async () => {
      const r = await buildProjectReport(deps().d, CONN);
      expect(r?.lines.some((l) => l.id === 'bots')).toBe(false);
    });
  });

  it('never throws: a source that throws is a line that could not be checked', async () => {
    const { d } = deps();
    d.setup = () => Promise.reject(new Error('boom'));
    d.bots = () => {
      throw new Error('boom');
    };
    d.recheckSetup = undefined;
    d.fetchStates = () => {
      throw new Error('boom');
    };
    d.pages = async () =>
      pagesOf(projectFacts({ bots: ['triage'] }), {
        'wiki/shellie-repo-api.md': repoPage(API),
      });
    const r = await buildProjectReport(d, BRAIN);
    expect(line(r, 'sign-in').state).toBe('unknown');
    expect(line(r, 'bots')).toMatchObject({
      state: 'unknown',
      text: "Whether the project's bots are set up here could not be checked.",
    });
    expect(line(r, `repo:${API_ID}`).state).toBe('missing');
  });
});

describe('createProjectReports', () => {
  it('warm starts one plain background build, never awaited, without an event or a sign-in re-probe', async () => {
    let release: () => void = () => {};
    const recheck = vi.fn(async () => goodSetup());
    const { d, events, changed } = deps({ recheck });
    const pages = d.pages!;
    const pagesCalls = vi.fn();
    d.pages = async (dir) => {
      pagesCalls();
      await new Promise<void>((r) => (release = r));
      return pages(dir);
    };
    const reports = createProjectReports(d);
    // Returns at once while the build is held.
    expect(reports.warm(BRAIN)).toBeUndefined();
    expect(reports.kept(BRAIN)).toBeNull();
    // A second read during the build starts no second build.
    reports.warm(BRAIN);
    await vi.waitFor(() => expect(pagesCalls).toHaveBeenCalledTimes(1));
    release();
    await vi.waitFor(() => expect(changed).toEqual([CONN]));
    expect(reports.kept(BRAIN)).not.toBeNull();
    // Built already: nothing more.
    reports.warm(BRAIN);
    await new Promise((r) => setTimeout(r, 10));
    expect(pagesCalls).toHaveBeenCalledTimes(1);
    expect(events).toEqual([]);
    expect(recheck).not.toHaveBeenCalled();
  });

  it('warm builds nothing with a report for a connection without a brain or a project page', async () => {
    const none = deps({ brain: null });
    const reports = createProjectReports(none.d);
    reports.warm(BRAIN);
    await new Promise((r) => setTimeout(r, 10));
    expect(reports.kept(BRAIN)).toBeNull();
    expect(none.run).not.toHaveBeenCalled();
    expect(none.events).toEqual([]);
    const noPage = deps({ pages: pagesOf(null, {}) });
    const r2 = createProjectReports(noPage.d);
    r2.warm(BRAIN);
    await new Promise((r) => setTimeout(r, 10));
    expect(r2.kept(BRAIN)).toBeNull();
    expect(noPage.run).not.toHaveBeenCalled();
    expect(noPage.events).toEqual([]);
  });

  it('keeps the report per connection until something changes', async () => {
    const { d, changed } = deps();
    const pages = vi.spyOn(d, 'pages');
    const reports = createProjectReports(d);
    expect(reports.kept(BRAIN)).toBeNull();
    const a = await reports.report(BRAIN);
    const b = await reports.report(BRAIN);
    expect(b).toBe(a);
    expect(reports.kept(BRAIN)).toBe(a);
    expect(pages).toHaveBeenCalledTimes(1);
    expect(changed).toEqual([CONN]);
  });

  it('carries every registered folder with the remote, the connection’s own first', async () => {
    const own = await folder('api');
    const copy = await folder('api-copy');
    const { d } = deps({
      pages: pagesOf(projectFacts(), {
        'wiki/shellie-repo-api.md': repoPage(API, [
          { tool: 'node', range: '22' },
        ]),
      }),
      repos: [
        repo({ id: 'managed', path: copy, connectionId: null, managed: true }),
        repo({ id: 'own', path: own }),
      ],
      remotes: { api: API, 'api-copy': API },
    });
    const r = await buildProjectReport(d, BRAIN, { asked: true });
    expect(line(r, `repo:${API_ID}`).repoIds).toEqual(['own', 'managed']);
    expect(line(r, `need:${API_ID}:node`).repoIds).toEqual(['own', 'managed']);
  });

  it('asks that arrive together share one build; fresh builds again and reads tools again', async () => {
    const api = await folder('api');
    const { d, run } = deps({
      pages: pagesOf(projectFacts(), {
        'wiki/shellie-repo-api.md': repoPage(API, [
          { tool: 'go', range: '1.22' },
        ]),
      }),
      repos: [repo({ id: 'r1', path: api })],
      remotes: { api: API },
      outputs: {
        'go version': { code: 0, stdout: 'go version go1.22.3 x', stderr: '' },
      },
    });
    const reports = createProjectReports(d);
    const [a, b] = await Promise.all([
      reports.report(BRAIN),
      reports.report(BRAIN),
    ]);
    expect(b).toBe(a);
    expect(run).toHaveBeenCalledTimes(1);
    // Tool versions are kept: a rebuild does not run go again.
    reports.changed(BRAIN);
    await vi.waitFor(() => expect(reports.kept(BRAIN)).not.toBe(a));
    expect(run).toHaveBeenCalledTimes(1);
    // The person asks: read again.
    const c = await reports.report(BRAIN, { fresh: true });
    expect(c).not.toBe(a);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('a change rebuilds a kept report in the background and says so; one never asked for is not built', async () => {
    const { d, changed } = deps();
    const reports = createProjectReports(d);
    reports.changed('other');
    reports.changedAll();
    await new Promise((r) => setTimeout(r, 10));
    expect(changed).toEqual([]);
    await reports.report(BRAIN);
    reports.changedAll();
    await vi.waitFor(() => expect(changed).toEqual([CONN, CONN]));
  });

  it('changes during a build give one more build after it', async () => {
    let release: () => void = () => {};
    const { d, changed } = deps();
    const pages = d.pages!;
    let calls = 0;
    d.pages = async (dir) => {
      calls++;
      if (calls === 2) await new Promise<void>((r) => (release = r));
      return pages(dir);
    };
    const reports = createProjectReports(d);
    await reports.report(BRAIN);
    reports.changed(BRAIN);
    await vi.waitFor(() => expect(calls).toBe(2));
    // During the build: one more after it, however many.
    reports.changed(BRAIN);
    reports.changed(BRAIN);
    reports.changed(BRAIN);
    release();
    await vi.waitFor(() => expect(calls).toBe(3));
    await vi.waitFor(() => expect(changed).toHaveLength(3));
  });

  it('rebuilds for a brain’s change, a fetch that moved on and nothing else', async () => {
    const { d } = deps();
    const pages = vi.spyOn(d, 'pages');
    const reports = createProjectReports(d);
    await reports.report(BRAIN);
    reports.brainChanged('another-brain');
    reports.brainChanged('b1');
    await vi.waitFor(() => expect(pages).toHaveBeenCalledTimes(2));
    reports.fetchesChanged(CONN, {
      [API_ID]: { state: 'fetching', step: 'receiving', percent: 10 },
    });
    await vi.waitFor(() => expect(pages).toHaveBeenCalledTimes(3));
    // Only the percent moved: no rebuild.
    reports.fetchesChanged(CONN, {
      [API_ID]: { state: 'fetching', step: 'receiving', percent: 60 },
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(pages).toHaveBeenCalledTimes(3);
    reports.fetchesChanged(CONN, {
      [API_ID]: { state: 'done', repoId: 'r1' },
    });
    await vi.waitFor(() => expect(pages).toHaveBeenCalledTimes(4));
  });

  it('bot ticks with nothing changed: no event, no tool read, no telemetry, no page read', async () => {
    const api = await folder('api');
    const { d, changed, events, run } = deps({
      pages: pagesOf(projectFacts({ bots: ['triage'] }), {
        'wiki/shellie-repo-api.md': repoPage(API, [
          { tool: 'go', range: '1.22' },
        ]),
      }),
      repos: [repo({ id: 'r1', path: api })],
      remotes: { api: API },
      bots: { triage: 'on' },
    });
    const pages = vi.spyOn(d, 'pages');
    const reports = createProjectReports(d);
    const first = await reports.report(BRAIN);
    expect([changed.length, events.length, run.mock.calls.length]).toEqual([
      1, 1, 1,
    ]);
    for (let i = 0; i < 5; i++) reports.botsChanged();
    await new Promise((r) => setTimeout(r, 20));
    expect(changed).toHaveLength(1);
    expect(events).toHaveLength(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(pages).toHaveBeenCalledTimes(1);
    expect(reports.kept(BRAIN)).toBe(first);
  });

  it('a bot tick that changed the bots refreshes only the bots line and tells once', async () => {
    const states: Record<string, BotHere> = { triage: 'waits' };
    const { d, changed, events } = deps({
      pages: pagesOf(projectFacts({ bots: ['triage'] }), {}),
    });
    d.bots = async () => ({ ...states });
    const pages = vi.spyOn(d, 'pages');
    const reports = createProjectReports(d);
    const first = await reports.report(BRAIN);
    expect(line(first, 'bots').fix).toEqual({
      kind: 'bots',
      expected: 1,
      botId: 'triage',
    });
    states.triage = 'on';
    reports.botsChanged();
    await vi.waitFor(() => expect(changed).toHaveLength(2));
    const now = reports.kept(BRAIN);
    expect(line(now, 'bots')).toMatchObject({
      text: 'The bot the project expects is set up here.',
      fix: null,
    });
    expect(now?.lines.filter((l) => l.id !== 'bots')).toEqual(
      first?.lines.filter((l) => l.id !== 'bots'),
    );
    expect(pages).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(1);
    // The same again: nothing to tell.
    reports.botsChanged();
    await new Promise((r) => setTimeout(r, 20));
    expect(changed).toHaveLength(2);
  });

  it('telemetry only for the builds a person asked for: the first and Check again', async () => {
    const { d, events, changed } = deps();
    const reports = createProjectReports(d);
    await reports.report(BRAIN);
    reports.changedAll();
    await vi.waitFor(() => expect(changed).toHaveLength(2));
    // A stale report asked for again by the view is not a person's ask either.
    reports.changed(BRAIN);
    await vi.waitFor(() => expect(changed).toHaveLength(3));
    expect(events).toHaveLength(1);
    await reports.report(BRAIN, { fresh: true });
    expect(events).toHaveLength(2);
  });

  it('fresh asks during a build run once after it, never side by side, and the newest result is kept', async () => {
    let release: () => void = () => {};
    let running = 0;
    let most = 0;
    const { d } = deps();
    const pages = d.pages!;
    let calls = 0;
    d.pages = async (dir) => {
      calls++;
      running++;
      most = Math.max(most, running);
      if (calls === 1) await new Promise<void>((r) => (release = r));
      else await new Promise((r) => setTimeout(r, 5));
      running--;
      return pages(dir);
    };
    let at = 0;
    d.now = () => ++at;
    const reports = createProjectReports(d);
    const first = reports.report(BRAIN);
    await vi.waitFor(() => expect(calls).toBe(1));
    reports.changed(BRAIN);
    const asks = [
      reports.report(BRAIN, { fresh: true }),
      reports.report(BRAIN, { fresh: true }),
      reports.report(BRAIN, { fresh: true }),
    ];
    release();
    await first;
    const after = await Promise.all(asks);
    expect(calls).toBe(2);
    expect(most).toBe(1);
    expect(new Set(after).size).toBe(1);
    expect(reports.kept(BRAIN)).toBe(after[0]);
    expect(after[0]?.at).not.toBe((await first)?.at);
  });

  it('Check again asks for the sign-in anew; a sign-in that cannot be checked again is unknown', async () => {
    const recheck = vi.fn(async () =>
      setupWith(check('claude', 'ok'), check(`ado:${CONN}`, 'ok')),
    );
    const { d } = deps({
      setup: setupWith(check('claude', 'ok'), check(`ado:${CONN}`, 'refused')),
      recheck,
    });
    const reports = createProjectReports(d);
    expect(line(await reports.report(BRAIN), 'sign-in').state).toBe('refused');
    expect(recheck).not.toHaveBeenCalled();
    const fixed = await reports.report(BRAIN, { fresh: true });
    expect(recheck).toHaveBeenCalledWith(`ado:${CONN}`);
    expect(line(fixed, 'sign-in').state).toBe('ok');
    recheck.mockImplementation(() => new Promise(() => {}));
    const late = await reports.report(BRAIN, { fresh: true });
    expect(line(late, 'sign-in').state).toBe('unknown');
    // The rest of the setup report still comes from the cached one.
    expect(line(late, 'agent').state).toBe('ok');
  });

  it('one report per brain: two brains of one connection each have their own, and a change of one rebuilds it alone', async () => {
    const { d, changed } = deps();
    const brains: Record<
      string,
      { id: string; path: string; connectionId: string }
    > = {
      b1: { id: 'b1', path: '/one', connectionId: CONN },
      b2: { id: 'b2', path: '/two', connectionId: CONN },
    };
    d.brain = (id) => brains[id] ?? null;
    const read: string[] = [];
    d.pages = async (dir) => {
      read.push(dir);
      return dir === '/one'
        ? pagesOf(projectFacts({ name: 'One' }), {})
        : pagesOf(null, {});
    };
    const tells: string[] = [];
    d.changed = (c, b) => tells.push(`${c}/${b}`);
    const reports = createProjectReports(d);
    const one = await reports.report('b1');
    const two = await reports.report('b2');
    expect(one?.brainId).toBe('b1');
    expect(one?.connectionId).toBe(CONN);
    // The second brain has no project page: its own answer, not the first brain's report.
    expect(two).toBeNull();
    expect(reports.kept('b1')).toBe(one);
    expect(reports.kept('b2')).toBeNull();
    reports.brainChanged('b2');
    await vi.waitFor(() => expect(tells).toHaveLength(3));
    expect(read).toEqual(['/one', '/two', '/two']);
    expect(reports.kept('b1')).toBe(one);
    expect(tells).toEqual([`${CONN}/b1`, `${CONN}/b2`, `${CONN}/b2`]);
    expect(changed).toEqual([]);
  });

  it('a deleted or archived brain’s report is dropped, and the window is told', async () => {
    const { d } = deps();
    let here = true;
    d.brain = (id) =>
      here && id === BRAIN ? { id, path: '/brain', connectionId: CONN } : null;
    const tells: string[] = [];
    d.changed = (c, b) => tells.push(`${c}/${b}`);
    const reports = createProjectReports(d);
    expect(await reports.report(BRAIN)).not.toBeNull();
    here = false;
    reports.brainChanged(BRAIN);
    await vi.waitFor(() => expect(tells).toHaveLength(2));
    expect(tells[1]).toBe(`${CONN}/${BRAIN}`);
    expect(reports.kept(BRAIN)).toBeNull();
    // Nothing is kept of it: a fetch of its connection rebuilds nothing.
    const pages = vi.spyOn(d, 'pages');
    reports.fetchesChanged(CONN, {
      [API_ID]: { state: 'waiting' },
    });
    reports.changedAll();
    await new Promise((r) => setTimeout(r, 20));
    expect(pages).not.toHaveBeenCalled();
    expect(tells).toHaveLength(2);
  });

  it('a report older than ten minutes is given at once and built again behind it, for a view and for the kept read', async () => {
    const { d, changed } = deps();
    let now = Date.parse('2026-12-21T12:00:00.000Z');
    d.now = () => now;
    const pages = vi.spyOn(d, 'pages');
    const reports = createProjectReports(d);
    const first = await reports.report(BRAIN);
    now += 9 * 60_000;
    expect(await reports.report(BRAIN)).toBe(first);
    reports.warm(BRAIN);
    await new Promise((r) => setTimeout(r, 10));
    expect(pages).toHaveBeenCalledTimes(1);
    now += 2 * 60_000;
    // The view: the old one now, never an empty card; the new one follows `changed`.
    expect(await reports.report(BRAIN)).toBe(first);
    await vi.waitFor(() => expect(changed).toHaveLength(2));
    const second = reports.kept(BRAIN);
    expect(second).not.toBe(first);
    expect(pages).toHaveBeenCalledTimes(2);
    // The kept read (the New task screen): the same.
    now += 11 * 60_000;
    expect(reports.kept(BRAIN)).toBe(second);
    reports.warm(BRAIN);
    await vi.waitFor(() => expect(changed).toHaveLength(3));
    expect(pages).toHaveBeenCalledTimes(3);
  });

  it('a null report (no brain) is kept too', async () => {
    const { d } = deps({ brain: null });
    const reports = createProjectReports(d);
    expect(await reports.report(BRAIN)).toBeNull();
    expect(await reports.report(BRAIN)).toBeNull();
  });
});

describe('process cost', () => {
  /** A project with two repositories here, one needing an Azure CLI that cannot be read; two brains kept. */
  const costly = async () => {
    const api = await folder('api');
    const web = await folder('web');
    const t = deps({
      pages: pagesOf(projectFacts(), {
        'wiki/shellie-repo-api.md': repoPage(API, [
          { tool: 'node', range: '22' },
          { tool: 'az', range: '2' },
        ]),
        'wiki/shellie-repo-web.md': repoPage(WEB),
      }),
      repos: [repo({ id: 'r1', path: api }), repo({ id: 'r2', path: web })],
      remotes: { api: API, web: WEB },
      outputs: {
        // Runs, says nothing like a version: unreadable.
        'az version --output json': { code: 0, stdout: '{}', stderr: '' },
      },
    });
    t.d.limits = { ...t.d.limits, settleMs: 30 };
    let now = 0;
    t.d.tools.now = () => now;
    const remoteReads = vi.fn();
    const remoteUrl = t.d.remotes.remoteUrl;
    t.d.remotes = {
      ...t.d.remotes,
      remoteUrl: (f, signal) => {
        remoteReads();
        return remoteUrl(f, signal);
      },
    };
    const pages = vi.spyOn(t.d, 'pages');
    const brains: Record<string, ReturnType<ProjectReportDeps['brain']>> = {
      b1: { id: 'b1', path: '/one', connectionId: CONN },
      b2: { id: 'b2', path: '/two', connectionId: 'c2' },
    };
    t.d.brain = (id) => brains[id] ?? null;
    const reports = createProjectReports(t.d);
    await reports.report('b1');
    await reports.report('b2');
    const counts = () => ({
      builds: pages.mock.calls.length,
      gitRemotes: remoteReads.mock.calls.length,
      tools: t.run.mock.calls.length,
    });
    const start = counts();
    const since = () => {
      const c = counts();
      return {
        builds: c.builds - start.builds,
        gitRemotes: c.gitRemotes - start.gitRemotes,
        tools: c.tools - start.tools,
      };
    };
    /** Waits until nothing more is built. */
    const quiet = async () => {
      let last = -1;
      while (pages.mock.calls.length !== last) {
        last = pages.mock.calls.length;
        await new Promise((r) => setTimeout(r, 120));
      }
    };
    return {
      ...t,
      reports,
      since,
      quiet,
      advance: (ms: number) => (now += ms),
    };
  };

  it('ten fetch steps in a row: one rebuild of that connection’s report', async () => {
    const t = await costly();
    const steps: FetchState[] = [
      { state: 'waiting' },
      { state: 'fetching', step: 'connecting', percent: 0 },
      { state: 'fetching', step: 'receiving', percent: 10 },
      { state: 'failed', reason: 'x', message: 'x' },
      { state: 'waiting' },
      { state: 'fetching', step: 'receiving', percent: 20 },
      { state: 'done', repoId: 'r9' },
      { state: 'waiting' },
      { state: 'fetching', step: 'receiving', percent: 30 },
      { state: 'done', repoId: 'r8' },
    ];
    for (const s of steps) t.reports.fetchesChanged(CONN, { [WEB_ID]: s });
    await t.quiet();
    expect(t.since()).toEqual({ builds: 1, gitRemotes: 2, tools: 0 });
  });

  it('a sync’s burst of brain changes: one rebuild', async () => {
    const t = await costly();
    for (let i = 0; i < 20; i++) t.reports.brainChanged('b1');
    await t.quiet();
    expect(t.since()).toEqual({ builds: 1, gitRemotes: 2, tools: 0 });
  });

  it('repeated Check again: each reads again at once, and only the report asked for', async () => {
    const t = await costly();
    // The sign-in's re-probe tells every report that the setup check changed, as main's broadcast does.
    t.d.recheckSetup = async () => {
      const r = goodSetup();
      reportsHear(t.reports, 'setup:changed', r);
      return r;
    };
    for (let i = 0; i < 3; i++) await t.reports.report('b1', { fresh: true });
    await t.quiet();
    // Three builds of b1 (az read each time; Node is the setup check's), none of b2.
    expect(t.since()).toEqual({ builds: 3, gitRemotes: 6, tools: 3 });
  });

  it('the New task screen’s background build waits, then reads one tool at a time', async () => {
    const api = await folder('api');
    let running = 0;
    let most = 0;
    const slow = (stdout: string) =>
      new Promise<{ code: number; stdout: string; stderr: string }>((r) => {
        running++;
        most = Math.max(most, running);
        setTimeout(() => {
          running--;
          r({ code: 0, stdout, stderr: '' });
        }, 10);
      });
    const t = deps({
      pages: pagesOf(projectFacts(), {
        'wiki/shellie-repo-api.md': repoPage(API, [
          { tool: 'java', range: '17' },
          { tool: 'go', range: '1' },
          { tool: 'docker', range: '1' },
        ]),
      }),
      repos: [repo({ id: 'r1', path: api })],
      remotes: { api: API },
    });
    const outputs: Record<string, () => Promise<unknown>> = {
      'java -version': () => slow('openjdk version "17.0.11" 2024-04-16'),
      'go version': () => slow('go version go1.22.0 x'),
      'docker --version': () => slow('Docker version 27.0.0, build x'),
    };
    t.d.tools.run = vi.fn(async (cmd: { command: string; args: string[] }) => {
      const f = outputs[[cmd.command, ...cmd.args].join(' ')];
      return (f ? await f() : { code: 1, stdout: '' }) as never;
    });
    t.d.limits = { ...t.d.limits, warmMs: 60 };
    const reports = createProjectReports(t.d);
    reports.warm(BRAIN);
    await new Promise((r) => setTimeout(r, 30));
    expect(t.d.tools.run).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(reports.kept(BRAIN)).not.toBeNull());
    expect(t.d.tools.run).toHaveBeenCalledTimes(3);
    expect(most).toBe(1);
  });

  it('a tool the setup check found changed is read again, and only reports whose setup lines changed are rebuilt', async () => {
    const t = await costly();
    const az = () =>
      t.run.mock.calls.filter((c) => c[0].command === 'az').length;
    const before = az();
    // As main's setup check does: its last report is the one it tells.
    let current = goodSetup();
    t.d.setup = async () => current;
    const tell = (s: SetupReport) => {
      current = s;
      t.reports.setupChanged(s);
    };
    // The same lines again (another connection's line moved): nothing is rebuilt.
    tell(setupWith(...goodSetup().checks, check('ado:c9', 'refused')));
    await t.quiet();
    expect(t.since().builds).toBe(0);
    // Node was updated: every report that reads Node's line is rebuilt from it, and no tool runs.
    const nodeNew = setupWith(
      ...goodSetup().checks.map((c) =>
        c.id === 'node' ? { ...c, detail: 'Node 23.0.0, npm 10.8.0' } : c,
      ),
    );
    tell(nodeNew);
    await t.quiet();
    expect(t.since()).toMatchObject({ builds: 2, tools: 0 });
    expect(line(t.reports.kept('b1'), `need:${API_ID}:node`).text).toMatch(
      /This computer has 23\.0\.0\.$/,
    );
    // The Azure CLI was signed in: its line says the account, not the version, so its kept version is read again.
    tell(setupWith(...nodeNew.checks, check('az', 'ok', 'me@contoso.com')));
    await t.quiet();
    expect(t.since().builds).toBe(4);
    expect(az()).toBe(before + 1);
  });

  it('one Check again whose sign-in re-probe tells every report: exactly one fresh build, no loop', async () => {
    const t = await costly();
    // The sign-in was refused before; the re-probe finds it fixed and, as main's broadcast does, tells the reports.
    t.d.setup = async () =>
      setupWith(
        ...goodSetup().checks.map((c) =>
          c.id === `ado:${CONN}` ? { ...c, state: 'refused' as const } : c,
        ),
      );
    const rechecks: string[] = [];
    t.d.recheckSetup = async (id) => {
      rechecks.push(id);
      const r = goodSetup();
      reportsHear(t.reports, 'setup:changed', r);
      return r;
    };
    await t.reports.report('b1', { fresh: true });
    await t.quiet();
    // The sign-in, and Node for the repository that needs it.
    expect(rechecks.sort()).toEqual([`ado:${CONN}`, 'node']);
    // The fresh build read the newest setup itself: no plain rebuild of b1. b2 (another connection) reads the same
    // agent and tool lines, unchanged: nothing.
    expect(t.since().builds).toBe(1);
  });

  it('a setup change during a Check again that the build did not read gives one plain rebuild after it', async () => {
    const t = await costly();
    let release: () => void = () => {};
    t.d.recheckSetup = async (id) => {
      if (id === `ado:${CONN}`) await new Promise<void>((r) => (release = r));
      return goodSetup();
    };
    const asked = t.reports.report('b1', { fresh: true });
    await vi.waitFor(() => expect(release).not.toBe(undefined));
    await new Promise((r) => setTimeout(r, 10));
    // Node was installed meanwhile: a line the fresh build will not have read.
    const nodeNew = setupWith(
      ...goodSetup().checks.map((c) =>
        c.id === 'node' ? { ...c, detail: 'Node 23.0.0, npm 10.8.0' } : c,
      ),
    );
    t.reports.setupChanged(goodSetup());
    t.reports.setupChanged(nodeNew);
    release();
    await asked;
    await t.quiet();
    // b1: the fresh build and one plain one after it; b2: one plain rebuild for the node line.
    expect(t.since().builds).toBe(3);
  });

  it('dispose drops every waiting rebuild and background build: nothing starts after quit', async () => {
    const t = await costly();
    t.d.limits = { ...t.d.limits, settleMs: 40, warmMs: 40 };
    const reports = createProjectReports(t.d);
    await reports.report('b1');
    const before = t.since().builds;
    reports.brainChanged('b1');
    reports.warm('b2');
    reports.dispose();
    reports.brainChanged('b1');
    await new Promise((r) => setTimeout(r, 120));
    expect(t.since().builds).toBe(before);
  });

  it('an unreadable tool is kept two minutes for plain rebuilds, never for a fresh ask', async () => {
    const t = await costly();
    const az = () =>
      t.run.mock.calls.filter((c) => c[0].command === 'az').length;
    const before = az();
    t.reports.brainChanged('b1');
    await t.quiet();
    expect(az()).toBe(before);
    t.advance(2 * 60_000 + 1);
    t.reports.brainChanged('b1');
    await t.quiet();
    expect(az()).toBe(before + 1);
    await t.reports.report('b1', { fresh: true });
    expect(az()).toBe(before + 2);
  });
});

describe('reportsHear', () => {
  it('passes on the events a report reads, and no other', () => {
    const r = {
      brainChanged: vi.fn(),
      fetchesChanged: vi.fn(),
      changedAll: vi.fn(),
      botsChanged: vi.fn(),
      setupChanged: vi.fn(),
    };
    reportsHear(r, 'brain:changed', { brainId: 'b1' });
    reportsHear(r, 'project:fetchChanged', { connectionId: CONN, states: {} });
    reportsHear(r, 'setup:changed', setupWith());
    reportsHear(r, 'connections:changed', []);
    reportsHear(r, 'repos:changed', []);
    reportsHear(r, 'bot:changed', {});
    reportsHear(r, 'project:reportChanged', {
      connectionId: CONN,
      brainId: BRAIN,
    });
    reportsHear(r, 'tasks:changed', []);
    expect(r.brainChanged).toHaveBeenCalledWith('b1');
    expect(r.fetchesChanged).toHaveBeenCalledWith(CONN, {});
    expect(r.changedAll).toHaveBeenCalledTimes(2);
    expect(r.setupChanged).toHaveBeenCalledWith(setupWith());
    expect(r.botsChanged).toHaveBeenCalledTimes(1);
  });
});

describe('the local files a repository still needs', () => {
  const linesOf = async (localFiles: Ask<RepoSettingsHere['localFiles']>) => {
    const api = await folder('api');
    const { d } = deps({
      repos: [repo({ id: 'r1', path: api, managed: true })],
      remotes: { api: `${API}.git` },
      localFiles,
    });
    const r = await buildProjectReport(d, BRAIN);
    return r!.lines.filter((l) => l.about === 'local-file');
  };

  it('has a line per missing file or folder, each with its choice', async () => {
    const lines = await linesOf(async () => [
      { entry: '.env', state: 'missing', folder: false },
      { entry: 'certs', state: 'missing', folder: true },
    ]);
    expect(lines).toEqual([
      {
        id: 'local-file:r1:.env',
        about: 'local-file',
        repository: 'api',
        identity: API_ID,
        repoIds: ['r1'],
        state: 'missing',
        text: 'api needs .env: choose the file',
        fix: {
          kind: 'choose-file',
          repoId: 'r1',
          entry: '.env',
          folder: false,
        },
      },
      expect.objectContaining({
        text: 'api needs certs: choose the folder',
        fix: {
          kind: 'choose-file',
          repoId: 'r1',
          entry: 'certs',
          folder: true,
        },
      }),
    ]);
  });

  it('says what cannot be kept, with no way to choose it, and shows hidden characters', async () => {
    const lines = await linesOf(async () => [
      { entry: '../\u202Ex', state: 'outside', folder: false },
      { entry: 'conf', state: 'link', folder: true },
    ]);
    expect(lines.map((l) => [l.state, l.text, l.fix])).toEqual([
      [
        'refused',
        'api needs ../<U+202E>x, which is not inside the repository, so Shellie cannot keep it. Change it in the settings of api.',
        null,
      ],
      [
        'refused',
        'api needs conf, but a link is in its place and Shellie does not follow it. Remove the link.',
        null,
      ],
    ]);
  });

  it('says when it could not be checked', async () => {
    expect(
      await linesOf(async () => {
        throw new Error('broken');
      }),
    ).toMatchObject([
      {
        state: 'unknown',
        text: 'Which local files api needs could not be checked.',
      },
    ]);
  });
});

describe('the commands that wait for a yes', () => {
  const here = async (
    commands: Ask<RepoSettingsHere['wait']>,
    over: Partial<Setup> = {},
  ) => {
    const api = await folder('api');
    const { d, events } = deps({
      repos: [repo({ id: 'r1', path: api })],
      remotes: { api: `${API}.git` },
      commands,
      ...over,
    });
    return {
      r: await buildProjectReport(d, BRAIN, { asked: true }),
      events,
    };
  };

  it('has one line per repository that waits, which needs the person', async () => {
    const { r, events } = await here(async () => 'waiting');
    expect(line(r, 'commands:r1')).toEqual({
      id: 'commands:r1',
      about: 'commands',
      repository: 'api',
      identity: API_ID,
      repoIds: ['r1'],
      state: 'refused',
      text: "api's commands changed.",
      fix: { kind: 'review-commands', repoId: 'r1' },
    });
    expect(r?.summary).toEqual({
      text: '1 thing needs you.',
      open: true,
      toLookAt: true,
    });
    expect(events[0].props).toMatchObject({ refused: 1 });
  });

  it('says it differently when nothing was accepted here yet', async () => {
    const { r } = await here(async () => 'never');
    expect(line(r, 'commands:r1').text).toBe("api's commands wait for you.");
  });

  it('has no line when nothing waits, and asks with the brain of the report', async () => {
    const asked: string[] = [];
    const { r } = await here(async (x, brainId) => {
      asked.push(`${x.id} ${brainId}`);
      return null;
    });
    expect(r?.lines.some((l) => l.about === 'commands')).toBe(false);
    expect(r?.summary.text).toBe('Ready to work on this project.');
    expect(asked).toEqual([`r1 ${BRAIN}`]);
  });

  it('does not ask for a repository of another project or one left out', async () => {
    const ask = vi.fn(async () => 'waiting' as const);
    await here(ask, {
      repos: [
        repo({ id: 'r1', path: await folder('api'), connectionId: 'c2' }),
      ],
    });
    await here(ask, { leftOut: [API_ID] });
    expect(ask).not.toHaveBeenCalled();
  });

  it('hands on the pages it read, a few repositories at a time', async () => {
    const pages = pagesOf(projectFacts(), {
      'wiki/shellie-repo-api.md': repoPage(API),
    });
    const folders = Array.from({ length: 20 }, (_, i) => `api${i}`);
    let now = 0;
    let most = 0;
    const given = new Set<unknown>();
    const { r } = await here(
      async (_repo, _brain, p) => {
        given.add(p);
        most = Math.max(most, ++now);
        await new Promise((done) => setTimeout(done, 1));
        now--;
        return 'waiting';
      },
      {
        pages: async () => pages,
        repos: await Promise.all(
          folders.map(async (f) => repo({ id: f, path: await folder(f) })),
        ),
        remotes: Object.fromEntries(folders.map((f) => [f, `${API}.git`])),
      },
    );
    expect(r?.lines.filter((l) => l.about === 'commands')).toHaveLength(20);
    expect([...given]).toEqual([pages]);
    expect(most).toBe(REMOTE_READS_AT_ONCE);
  });

  it('says when it could not be checked', async () => {
    const { r } = await here(async () => {
      throw new Error('busy');
    });
    expect(line(r, 'commands:r1')).toMatchObject({
      state: 'unknown',
      text: "Whether api's commands wait for you could not be checked.",
      fix: null,
    });
  });
});

describe("a repository's settings here", () => {
  const build = async (
    repoSettings: ProjectReportDeps['repoSettings'],
    names = ['api'],
  ) => {
    const { d } = deps({
      repos: await Promise.all(
        names.map(async (f) =>
          repo({ id: f, path: await folder(f), managed: true }),
        ),
      ),
      remotes: Object.fromEntries(names.map((f) => [f, `${API}.git`])),
    });
    return buildProjectReport({ ...d, repoSettings }, BRAIN, { asked: true });
  };
  const about = (r: ProjectReport | null) =>
    r!.lines
      .filter((l) => l.about === 'commands' || l.about === 'local-file')
      .map((l) => l.id);

  it('reads each repository once for its commands and its local files', async () => {
    const ask = vi.fn(async (r: Repo): Promise<RepoSettingsHere> => ({
      wait: 'waiting',
      localFiles: [{ entry: `.env-${r.id}`, state: 'missing', folder: false }],
    }));
    const r = await build(ask, ['a', 'b', 'c']);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(about(r)).toEqual([
      'commands:a',
      'commands:b',
      'commands:c',
      'local-file:a:.env-a',
      'local-file:b:.env-b',
      'local-file:c:.env-c',
    ]);
  });

  it('says neither could be checked when the read fails', async () => {
    const r = await build(async () => {
      throw new Error('busy');
    });
    expect(about(r)).toEqual(['commands:api', 'local-file:api']);
    expect(line(r, 'local-file:api').text).toBe(
      'Which local files api needs could not be checked.',
    );
  });

  it('says only the local files could not be checked when its settings could not be read', async () => {
    const r = await build(async () => ({ wait: null, localFiles: null }));
    expect(about(r)).toEqual(['local-file:api']);
    expect(line(r, 'local-file:api').state).toBe('unknown');
  });
});
