import { describe, expect, it } from 'vitest';
import {
  agent,
  allOk,
  apiCommands,
  apiEnv,
  apiFork,
  apiGo,
  apiMaven,
  apiNode,
  API,
  botsWait,
  line,
  missing,
  pages,
  signIn,
  WEB,
  webFetching,
  webMissing,
} from '../../../test-helpers/projectReportFixture';
import type { ReportLine } from '../../../../shared/projectReport';
import { checkTag, heading, restOf, todosOf } from './projectTodos';

const titles = (lines: ReportLine[], fetches = {}) =>
  todosOf(lines, fetches).map((t) => t.title);

const nodeFor = (
  repo: string,
  range: string,
  found: string | null,
): ReportLine => ({
  ...apiNode,
  id: `need:github.com/acme/${repo}:node`,
  repository: repo,
  identity: `github.com/acme/${repo}`,
  need: { tool: 'Node', toolId: 'node', range, found },
});

describe('todosOf', () => {
  it('makes the missing fixture into three to-dos, repositories before tools', () => {
    expect(titles(missing.lines)).toEqual([
      'Download web',
      'Install Node 20 or newer',
      'Install Go 1.22 or newer',
    ]);
  });

  it('makes none from a ready computer', () => {
    expect(todosOf(allOk.lines, {})).toEqual([]);
  });

  it('gives a missing part its own words and the fetch fix', () => {
    const [t] = todosOf([webMissing], {});
    expect(t).toMatchObject({
      id: `repo:${WEB}`,
      why: 'This part is not on your computer yet.',
    });
    expect(t.lines[0].fix).toEqual({ kind: 'fetch', identity: WEB });
  });

  it('keeps a part being fetched as a to-do, also when the queue says so', () => {
    expect(titles([webFetching])).toEqual(['Download web']);
    expect(titles([{ ...webMissing, state: 'ok', fix: null }], {})).toEqual([]);
    expect(
      titles([{ ...webMissing, state: 'ok', fix: null }], {
        [WEB]: { state: 'waiting' },
      }),
    ).toEqual(['Download web']);
  });

  it('says one need for two parts with one range, with both names', () => {
    const [t] = todosOf(
      [nodeFor('api', '>=20', null), nodeFor('web', '>=20', null)],
      {},
    );
    expect(t).toMatchObject({
      id: 'tool:node',
      title: 'Install Node 20 or newer',
      why: 'api and web cannot run without it.',
    });
    expect(t.lines).toHaveLength(2);
  });

  it('keeps two parts that share a name apart, by their addresses', () => {
    const [t] = todosOf(
      [
        nodeFor('api', '>=20', null),
        { ...nodeFor('api2', '>=20', null), repository: 'api' },
      ],
      {},
    );
    expect(t.why).toBe('api and api cannot run without it.');
  });

  it('says each range when the parts need different ones', () => {
    const [t] = todosOf(
      [nodeFor('api', '>=20', null), nodeFor('web', '>=22', null)],
      {},
    );
    expect(t.title).toBe('Install Node');
    expect(t.why).toBe('api needs 20 or newer. web needs 22 or newer.');
  });

  it('starts with Update and ends with the version found, for an older one', () => {
    const [t] = todosOf([nodeFor('api', '>=20', '18.2.0')], {});
    expect(t.title).toBe('Update Node 20 or newer');
    expect(t.why).toBe('api cannot run without it. This computer has 18.2.0.');
  });

  it('never makes a to-do from a bot, a self-check or an unchecked line', () => {
    const unknown = line({
      id: 'repo:x',
      about: 'repository',
      state: 'unknown',
    });
    expect(todosOf([apiMaven, botsWait, unknown, agent], {})).toEqual([]);
  });

  it('names signed out for Azure DevOps and GitHub', () => {
    const out = (text: string): ReportLine => ({
      ...signIn,
      state: 'signed-out',
      text,
      fix: { kind: 'sign-in', connectionId: 'c1' },
    });
    expect(
      titles([out('Shellie cannot sign in to contoso/Shop on Azure DevOps.')]),
    ).toEqual(['Sign in to Azure DevOps']);
    expect(
      titles([out('Shellie cannot sign in to acme/Shop on GitHub.')]),
    ).toEqual(['Sign in to GitHub']);
  });

  it('asks about a fork with the sentence main gave', () => {
    const [t] = todosOf([apiFork], {});
    expect(t.title).toBe('Is this the right folder for api?');
    expect(t.why).toBe(apiFork.text);
  });

  it("names step 4's commands and files", () => {
    expect(titles([apiCommands, apiEnv])).toEqual([
      "api's commands changed",
      'api needs .env',
    ]);
  });

  it("says main's refusal for a file Shellie cannot keep, not that it is missing", () => {
    const outside = line({
      ...apiEnv,
      id: 'local-file:r-api:../x',
      state: 'refused',
      text: 'api needs ../x, which is not inside the repository, so Shellie cannot keep it. Change it in the settings of api.',
      fix: null,
    });
    const link = line({
      ...apiEnv,
      id: 'local-file:r-api:conf',
      state: 'refused',
      text: 'api needs conf, but a link is in its place and Shellie does not follow it. Remove the link.',
      fix: null,
    });
    expect(todosOf([outside, link], {}).map((t) => [t.title, t.why])).toEqual([
      ['api needs ../x', outside.text],
      ['api needs conf', link.text],
    ]);
    expect(todosOf([apiEnv], {})[0].why).toBe(
      'Shellie copies it into each task, and it is not on this computer yet.',
    );
  });

  it('orders sign-in, pages, parts, tools, commands, files, agent', () => {
    const bad = (l: ReportLine, over: Partial<ReportLine> = {}) => ({
      ...l,
      state: 'missing' as const,
      ...over,
    });
    const lines = [
      bad(agent, { about: 'agent', fix: null }),
      apiEnv,
      apiCommands,
      apiGo,
      webMissing,
      bad(pages, { about: 'pages' }),
      bad(signIn, { state: 'signed-out', text: 'Sign in to GitHub' }),
    ];
    expect(todosOf(lines, {}).map((t) => t.id)).toEqual([
      'sign-in',
      'pages',
      `repo:${WEB}`,
      'tool:go',
      'commands:r-api',
      'local-file:r-api:.env',
      'agent',
    ]);
  });
});

describe('restOf', () => {
  it('sorts the lines that are not to-dos into fine, unchecked and yours', () => {
    const rest = restOf(missing.lines);
    expect(rest.fine.map((l) => l.id)).toEqual([
      'pages',
      'sign-in',
      `repo:${API}`,
      'agent',
    ]);
    expect(rest.yours.map((l) => l.id)).toEqual([apiMaven.id]);
    expect(rest.unchecked).toEqual([]);
  });

  it('puts unknown and unreachable lines under unchecked', () => {
    const l = line({ id: 'agent', about: 'agent', state: 'unknown' });
    expect(restOf([l]).unchecked).toEqual([l]);
  });
});

describe('heading', () => {
  it('counts the things left', () => {
    expect(heading(0, allOk.lines)).toBe('This computer is ready');
    expect(heading(1, missing.lines)).toBe(
      '1 thing left to set up on this computer',
    );
    expect(heading(3, missing.lines)).toBe(
      '3 things left to set up on this computer',
    );
  });

  it('says checking while the setup check has not run', () => {
    const l = line({ id: 'agent', about: 'agent', state: 'checking' });
    expect(heading(0, [l])).toBe('Checking this computer…');
  });

  it('does not make the things to check yourself a heading of their own', () => {
    expect(heading(0, [apiMaven, { ...apiMaven, id: 'm2' }])).toBe(
      'This computer is ready',
    );
    expect(
      heading(0, [line({ id: 'agent', about: 'agent', state: 'unknown' })]),
    ).toBe('Some things could not be checked');
  });
});

describe('checkTag', () => {
  const selfNeed = (range: string, tool = 'Aspire.AppHost.Sdk') =>
    line({
      id: 'n',
      about: 'need',
      state: 'self-check',
      text: `Check this yourself: ${tool} ${range}.`,
      need: { tool, toolId: null, range, found: null },
    });

  it('gives a need its tool and the words of its range', () => {
    expect(checkTag(selfNeed('>=13.4.6'))).toBe(
      'Aspire.AppHost.Sdk 13.4.6 or newer',
    );
  });

  it('gives the tool alone when any version will do', () => {
    expect(checkTag(selfNeed('*'))).toBe('Aspire.AppHost.Sdk');
  });

  it('gives another line its text without the lead and the end stop', () => {
    expect(
      checkTag(
        line({
          id: 'sign-in:vault',
          about: 'sign-in',
          state: 'self-check',
          text: 'Check this yourself: Vault.',
        }),
      ),
    ).toBe('Vault');
  });
});
