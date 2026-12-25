import { describe, expect, it, vi } from 'vitest';
import type { AzRun } from '../../brain/azure/az';
import {
  answerWords,
  LookAskSchema,
  LookFailed,
  logsOf,
  queryOf,
  readLog,
} from './azureLook';
import { cleanLine } from './cleanLine';

const SUB = '00000000-0000-0000-0000-000000000001';
const APP = '00000000-0000-0000-0000-0000000000aa';
const LOG = {
  environment: 'dev',
  name: 'shop-logs',
  id: `/subscriptions/${SUB}/resourceGroups/rg/providers/microsoft.insights/components/shop-logs`,
};
const ask = (over = {}) =>
  LookAskSchema.parse({ log: 'shop-logs', question: 'errors', ...over });
const table = (columns: string[], ...rows: unknown[][]) => ({
  tables: [{ columns: columns.map((name) => ({ name })), rows }],
});

describe('a line of a log for an agent', () => {
  it.each([
    ['Mail to jan.peeters@example.com failed', 'Mail to (mail address) failed'],
    ['user=jan%40example.com is unknown', 'user=(mail address) is unknown'],
    ['Call +32 470 12 34 56 back', 'Call (number) back'],
    ['IBAN BE68 5390 0754 7034 refused', 'IBAN (number) refused'],
    ['From 10.20.30.40 to fe80:0:0:0:1:2:3:4', 'From (address) to (address)'],
    [`Order ${APP} is gone`, 'Order (id) is gone'],
    ['GET https://x.test/a?email=q&t=1 failed', 'GET https://x.test/a failed'],
    ['Customer "Jan Peeters" not found', 'Customer "(value)" not found'],
    ["Property 'Order.Total' is null", "Property 'Order.Total' is null"],
    ['Timeout after 30000 ms, 12 tries', 'Timeout after 30000 ms, 12 tries'],
    ['at C:\\Users\\jan.p\\src\\a.cs', 'at C:\\Users\\(name)\\src\\a.cs'],
    ['in /home/jan/src/a.ts:4', 'in /home/(name)/src/a.ts:4'],
    ['a\u200bb\u202ec\n\nd', 'a b c d'],
  ])('%s', (said, clean) => expect(cleanLine(said)).toBe(clean));

  it('hides secrets, also over more than one word', () => {
    for (const s of [
      'Server=db;Password=hunter2hunter2',
      'connect postgres://app:hunter2@db.test/x',
      'login with password = hunter2',
    ])
      expect(cleanLine(s)).not.toContain('hunter2');
  });
});

describe('an ask', () => {
  it.each([
    { word: 'x" | take 1' },
    { word: 'a\\' },
    { word: 'a\nb' },
    { question: 'query' },
    { hours: 9999 },
    { hours: 1.5 },
    { query: 'exceptions' },
  ])('is refused with %o', (over) => expect(() => ask(over)).toThrow());

  it('becomes a query of Shellie, which only reads', () => {
    for (const question of ['errors', 'failed-requests', 'slow'] as const) {
      const q = queryOf(ask({ question, hours: 5, word: 'POST /orders' }));
      expect(q).toContain('ago(5h)');
      expect(q).toContain('contains "POST /orders"');
      expect(q).not.toMatch(/externaldata|http_request|evaluate|^\s*\./);
    }
  });
});

describe('an answer', () => {
  it('is a line a row, cleaned, with where it went wrong', () => {
    const words = answerWords(
      table(
        ['type', 'times', 'last_seen', 'message', 'stack'],
        [
          'NullReference',
          31,
          '2026-12-25T14:02:11Z',
          'No lines for jan@example.com',
          JSON.stringify([
            {
              method: 'Shop.OrderTotal.Sum',
              fileName: '/home/jan/src/a.cs',
              line: 4,
            },
          ]),
        ],
      ),
      ask(),
    );
    expect(words).toBe(
      'errors, last 24 hours:\n- type: NullReference · times: 31 · last_seen: 2026-12-25T14:02 · message: No lines for (mail address)\n  - at Shop.OrderTotal.Sum (a.cs:4)',
    );
  });
  it('says so when there is nothing', () =>
    expect(answerWords(table(['type']), ask())).toContain(
      'nothing was logged',
    ));
});

describe('reading a log', () => {
  const az = (fail?: string): AzRun & { args: string[][] } => {
    const args: string[][] = [];
    const run: AzRun = async (a) => {
      args.push(a);
      if (fail) return { code: 1, stdout: '', stderr: fail };
      const answer = a.includes('get-access-token')
        ? { accessToken: 'the-pass' }
        : a.includes('list')
          ? [
              { ...LOG, type: 'Microsoft.Insights/components' },
              { id: '/x', name: 'plan', type: 'Microsoft.Web/serverfarms' },
            ]
          : { properties: { AppId: APP } };
      return { code: 0, stdout: JSON.stringify(answer), stderr: '' };
    };
    return Object.assign(run, { args });
  };
  const http = (status: number, body: unknown = table(['type'])) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it('finds the logs of an environment', async () => {
    expect(
      await logsOf(az(), {
        name: 'dev',
        subscriptionId: SUB,
        subscriptionName: '',
        resourceGroups: ['rg'],
      }),
    ).toEqual([LOG]);
  });

  it('asks one address, and gives nobody the pass', async () => {
    const run = az();
    const fetcher = http(200);
    const words = await readLog({ run, fetcher }, SUB, LOG, ask());
    expect(words).not.toContain('the-pass');
    const [[url, init]] = fetcher.mock.calls as unknown as [
      [string, RequestInit],
    ];
    expect(url).toBe(`https://api.applicationinsights.io/v1/apps/${APP}/query`);
    expect(init.redirect).toBe('error');
    expect(run.args.flat().join(' ')).not.toContain('|');
  });

  it.each([
    [az('Please run az login'), http(200), 'not signed in'],
    [az('(AuthorizationFailed) secret-name'), http(200), 'may not read'],
    [az(), http(403), 'may not read'],
    [az(), http(500, 'secret-name'), 'answered 500'],
    [az(), http(200, { odd: 'secret-name' }), 'could not be read'],
  ])('says why not in words of its own', async (run, fetcher, why) => {
    const e = await readLog({ run, fetcher }, SUB, LOG, ask()).catch(
      (x: unknown) => x as Error,
    );
    expect(e).toBeInstanceOf(LookFailed);
    expect((e as Error).message).toContain(why);
    expect((e as Error).message).not.toContain('secret-name');
  });
});
