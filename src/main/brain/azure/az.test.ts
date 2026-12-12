import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Platform } from '../../platform/Platform';
import {
  AzError,
  READ_ONLY_VERBS,
  UNSAFE_ARGUMENT,
  azAccount,
  azGet,
  azGroups,
  azResources,
  azRoleAssignments,
  azRunner,
  azShow,
  azSubscriptions,
  type AzRun,
} from './az';

const fixture = (name: string) =>
  readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

function fake(stdout: unknown, code = 0, stderr = '') {
  const calls: string[][] = [];
  const run: AzRun = async (args) => {
    calls.push(args);
    return {
      code,
      stdout: typeof stdout === 'string' ? stdout : JSON.stringify(stdout),
      stderr,
    };
  };
  return { run, calls };
}

describe('az read calls', () => {
  it('passes exactly the documented args', async () => {
    const f = fake([]);
    await azSubscriptions(f.run);
    await azGroups(f.run, 'sub');
    await azResources(f.run, 'sub', 'rg');
    await azRoleAssignments(f.run, '/subscriptions/sub');
    await azShow(fake({}).run, 'x').catch(() => {});
    expect(f.calls).toEqual([
      ['account', 'list'],
      ['group', 'list', '--subscription', 'sub'],
      ['resource', 'list', '--subscription', 'sub', '--resource-group', 'rg'],
      ['role', 'assignment', 'list', '--scope', '/subscriptions/sub'],
    ]);
    const s = fake({});
    await azShow(s.run, '/subscriptions/sub/x');
    await azGet(s.run, '/subscriptions/sub/x', '2023-01-01');
    expect(s.calls).toEqual([
      ['resource', 'show', '--ids', '/subscriptions/sub/x'],
      [
        'rest',
        '--method',
        'get',
        '--url',
        'https://management.azure.com/subscriptions/sub/x?api-version=2023-01-01',
      ],
    ]);
  });

  it('only ever calls read-only verbs, and rest always gets', async () => {
    const f = fake([]);
    await azAccount(fake({ tenantId: 't', user: { name: 'u' } }).run);
    await azSubscriptions(f.run);
    await azGroups(f.run, 's');
    await azResources(f.run, 's', 'g');
    await azRoleAssignments(f.run, '/s');
    const g = fake({});
    await azShow(g.run, '/s');
    await azGet(g.run, '/s', 'v');
    for (const args of [...f.calls, ...g.calls]) {
      const head = READ_ONLY_VERBS.find((v) => args.join(' ').startsWith(v));
      expect(head, args.join(' ')).toBeDefined();
      if (args[0] === 'rest') {
        expect(args.slice(0, 3)).toEqual(['rest', '--method', 'get']);
      }
    }
  });

  it('reads the account, and null when signed out', async () => {
    expect(
      await azAccount(fake({ tenantId: 't1', user: { name: 'me@x' } }).run),
    ).toEqual({ user: 'me@x', tenantId: 't1' });
    expect(
      await azAccount(
        fake('', 1, "Please run 'az login' to setup account.").run,
      ),
    ).toBeNull();
    await expect(azAccount(fake('', 1, 'boom').run)).rejects.toMatchObject({
      problem: 'failed',
    });
  });

  it('keeps names with spaces and lowercase types as Azure returned them', async () => {
    const list = await azResources(
      fake(fixture('resource-list.json')).run,
      'sub',
      'rg-demo',
    );
    const smart = list.find((r) => r.name.includes(' '));
    expect(smart).toMatchObject({
      name: 'Application Insights Smart Detection',
      type: 'microsoft.insights/actiongroups',
    });
    expect(Object.keys(smart!).sort()).toEqual([
      'id',
      'location',
      'name',
      'tags',
      'type',
    ]);
    expect(list.map((r) => r.type)).toContain('Microsoft.Insights/components');
  });

  it('returns a show as parsed JSON', async () => {
    const shown = (await azShow(
      fake(fixture('resource-show.json')).run,
      '/x',
    )) as { properties: { Application_Type: string } };
    expect(shown.properties.Application_Type).toBeTruthy();
  });

  it('maps role assignments', async () => {
    const r = await azRoleAssignments(
      fake([
        {
          principalId: 'p',
          principalType: 'User',
          roleDefinitionName: 'Reader',
          scope: '/s',
        },
      ]).run,
      '/s',
    );
    expect(r).toEqual([
      { principalId: 'p', principalType: 'User', role: 'Reader', scope: '/s' },
    ]);
  });
});

describe('arguments a shell could read', () => {
  const base =
    '/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.Web/sites/';
  it('never runs az with a shell character in an id, and says so without the id', async () => {
    for (const bad of [
      'a&calc',
      'a|b',
      'a%PATH%',
      'a^b',
      'a"b',
      "a'b",
      'a`b',
      'a$b',
      'a!b',
      'a;b',
      'a\nb',
      'a<b',
    ]) {
      const f = fake({});
      const e = await azShow(f.run, `${base}${bad}`).catch((x: unknown) => x);
      expect(f.calls).toEqual([]);
      expect(e).toBeInstanceOf(AzError);
      expect((e as AzError).problem).toBe('failed');
      expect((e as AzError).message).toBe(UNSAFE_ARGUMENT);
    }
  });
  it('never passes a value that starts with a dash', async () => {
    const f = fake([]);
    await expect(azGroups(f.run, '--help')).rejects.toThrow(UNSAFE_ARGUMENT);
    await expect(azRoleAssignments(f.run, '-x')).rejects.toThrow(
      UNSAFE_ARGUMENT,
    );
    expect(f.calls).toEqual([]);
  });
  it('passes an id with spaces and parentheses', async () => {
    const f = fake({});
    const id = `${base}Application Insights Smart Detection (prod)`;
    await azShow(f.run, id);
    expect(f.calls).toEqual([['resource', 'show', '--ids', id]]);
  });
});

describe('AzError', () => {
  const problem = (stderr: string, code = 1) =>
    new AzError(code, stderr).problem;
  it('maps stderr to a problem', () => {
    expect(problem('spawn az ENOENT', 127)).toBe('missing');
    expect(problem("'az' is not recognized as an internal command")).toBe(
      'missing',
    );
    expect(problem('az: command not found', 127)).toBe('missing');
    expect(problem("Please run 'az login' to setup account.")).toBe(
      'signed-out',
    );
    expect(problem('AADSTS70043: The refresh token has expired')).toBe(
      'signed-out',
    );
    expect(problem('(AuthorizationFailed) The client does not have')).toBe(
      'forbidden',
    );
    expect(problem('ERROR: 403 Client Error: Forbidden')).toBe('forbidden');
    expect(problem('(ResourceNotFound) The Resource was not found')).toBe(
      'not-found',
    );
    expect(problem('(ResourceGroupNotFound) Resource group x')).toBe(
      'not-found',
    );
    expect(problem('ERROR: 404 Not Found')).toBe('not-found');
    expect(problem('something odd')).toBe('failed');
  });

  it('throws an AzError from a failed call', async () => {
    await expect(
      azGroups(fake('', 1, '(AuthorizationFailed) no').run, 's'),
    ).rejects.toBeInstanceOf(AzError);
  });
});

describe('azRunner', () => {
  const platform = (command: string, args: string[] = []) =>
    ({
      toolCommand: (name: string, a: string[]) => ({
        command,
        args: [...args, name, ...a],
      }),
    }) as unknown as Platform;

  it('runs az through toolCommand with -o json and returns stdout and stderr', async () => {
    const run = azRunner(
      platform(process.execPath, [
        '-e',
        'process.stdout.write(process.argv.slice(1).join(" ")); process.stderr.write("e"); process.exit(4)',
      ]),
    );
    const r = await run(['group', 'list']);
    expect(r).toEqual({
      code: 4,
      stdout: 'az group list -o json',
      stderr: 'e',
    });
  });

  it('refuses unsafe arguments itself, without spawning anything', async () => {
    let spawned = false;
    const run = azRunner({
      toolCommand: () => {
        spawned = true;
        return { command: process.execPath, args: ['-e', ''] };
      },
    } as unknown as Platform);
    const r = await run(['resource', 'show', '--ids', '/x/a&b']);
    expect(spawned).toBe(false);
    expect(r.code).toBe(-1);
    expect(new AzError(r.code, r.stderr).message).toBe(UNSAFE_ARGUMENT);
    // A flag left without its value would take the appended -o as its value.
    expect((await run(['resource', 'show', '--ids'])).code).toBe(-1);
    expect(spawned).toBe(false);
  });

  it('turns a missing binary into an ENOENT result that maps to missing', async () => {
    const r = await azRunner(platform('/no/such/az-shellie'))([
      'account',
      'show',
    ]);
    expect(r.code).not.toBe(0);
    expect(new AzError(r.code, r.stderr).problem).toBe('missing');
  });

  it('takes an answer larger than 1 MB', async () => {
    const r = await azRunner(
      platform(process.execPath, [
        '-e',
        'process.stdout.write(JSON.stringify("x".repeat(3 * 1024 * 1024)))',
      ]),
    )(['resource', 'list']);
    expect(r.code).toBe(0);
    expect(r.stdout.length).toBeGreaterThan(3 * 1024 * 1024);
  });

  it('says az answered with more than it takes, not that it timed out', async () => {
    const r = await azRunner(
      platform(process.execPath, [
        '-e',
        'process.stdout.write("x".repeat(3 * 1024 * 1024))',
      ]),
      { maxBuffer: 1024 * 1024 },
    )(['resource', 'list']);
    expect(r.code).toBe(-1);
    expect(new AzError(r.code, r.stderr).message).toBe(
      'az answered with more than 1 MB',
    );
  });

  it('says az did not answer in time instead of an exit code', async () => {
    const r = await azRunner(
      platform(process.execPath, ['-e', 'setTimeout(() => {}, 10000)']),
      { timeoutMs: 200 },
    )(['account', 'show']);
    expect(r.code).toBe(-1);
    expect(new AzError(r.code, r.stderr).message).toBe(
      'az did not answer within 0.2 s',
    );
  });
});
