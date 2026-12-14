import { describe, expect, it } from 'vitest';
import type {
  AzureEnvironment,
  AzureEnvironmentResult,
} from '../../../shared/brainAzure';
import type { AzResource } from './az';
import {
  fileNames,
  markNotRefreshed,
  parseOverview,
  parseResourceFile,
  renderOverview,
  renderResource,
  resourceFileName,
} from './render';

const res = (
  name: string,
  id = `/s/${name}`,
  type = 'microsoft.app/containerapps',
): AzResource => ({
  id,
  name,
  type,
  location: 'westeurope',
  tags: { b: '2', a: '1' },
});

const env: AzureEnvironment = {
  name: 'Prod | *1*',
  subscriptionId: 'sub-1',
  subscriptionName: 'Main',
  resourceGroups: ['rg-a', 'rg-b'],
};
const ok: AzureEnvironmentResult = {
  name: 'Prod',
  resources: 2,
  changed: 0,
  added: 0,
  removed: 0,
  notRefreshed: null,
  failed: [],
  notReadable: [],
  genericOnly: [],
};
const AT = '2026-12-12T09:05:59.123Z';

describe('file names', () => {
  it('slugs a name with spaces and mixed case', () => {
    expect(
      resourceFileName(
        res(
          'Application Insights Smart Detection',
          '/x',
          'microsoft.insights/actiongroups',
        ),
      ),
    ).toBe('actiongroups-application-insights-smart-detection.md');
  });
  it('slugs slashes and keeps only [a-z0-9-]', () => {
    expect(resourceFileName(res('A/B  c_d'))).toMatch(/^[a-z0-9-]+\.md$/);
  });
  it('gives clashes -2 by id order, whatever the input order', () => {
    const a = res('My App', '/s/a');
    const b = res('my-app', '/s/b');
    const c = res('MY APP', '/s/c');
    const one = fileNames([a, b, c]);
    const two = fileNames([c, b, a]);
    expect([...one]).toEqual([...two].sort((x, y) => x[0].localeCompare(y[0])));
    expect(one.get('/s/a')).toBe('containerapps-my-app.md');
    expect(one.get('/s/b')).toBe('containerapps-my-app-2.md');
    expect(one.get('/s/c')).toBe('containerapps-my-app-3.md');
    expect(new Set(one.values()).size).toBe(3);
  });
  it('never gives a suffix to a name another resource already has', () => {
    const m = fileNames([res('x', '/1'), res('x', '/2'), res('x-2', '/3')]);
    expect(new Set(m.values()).size).toBe(3);
    expect(m.get('/3')).toBe('containerapps-x-2.md');
  });
});

describe('file names, edge cases', () => {
  it('caps long names and keeps them apart', () => {
    const shared = 'a'.repeat(100);
    const a = res(shared + 'x'.repeat(200), '/s/a');
    const b = res(shared + 'y'.repeat(200), '/s/b');
    const one = fileNames([a, b]);
    expect(one.get('/s/a')!.length).toBeLessThanOrEqual(84);
    expect(one.get('/s/b')!.length).toBeLessThanOrEqual(84);
    expect(one.get('/s/a')).not.toBe(one.get('/s/b'));
    expect([...fileNames([b, a])].sort()).toEqual([...one].sort());
    expect(resourceFileName(a)).toMatch(/^[a-z0-9-]+\.md$/);
  });
  it('writes a reserved device name as an ordinary file', () => {
    expect(resourceFileName(res('con'))).toBe('containerapps-con.md');
  });
  it('uses the unnamed form for a name without ASCII letters', () => {
    expect(resourceFileName(res('日本語'))).toBe('containerapps-unnamed.md');
  });
  it('maps ids that differ only in case the same way every time', () => {
    const a = res('x', '/S/Foo');
    const b = res('x', '/s/foo');
    const one = fileNames([a, b]);
    expect(one.size).toBe(2);
    expect(new Set(one.values()).size).toBe(2);
    expect([...fileNames([b, a])].sort()).toEqual([...one].sort());
  });
});

describe('renderResource', () => {
  const base = {
    res: res('api'),
    environment: 'Prod',
    group: 'rg-a',
    lines: [{ label: 'Image', text: 'nginx:1' }],
    props: { z: 1, a: { y: 2, b: 3 } },
    kept: [],
  };
  it('is byte-stable, LF only, one trailing newline, no timestamp', () => {
    const one = renderResource(base);
    expect(renderResource(structuredClone(base))).toBe(one);
    expect(one).not.toMatch(/\d{4}-\d\d-\d\dT/);
    expect(one).not.toContain('\r');
    expect(one.endsWith('}\n```\n')).toBe(true);
    expect(one).toContain('| Image | nginx:1 |');
    expect(one).toContain('tags: {"a":"1","b":"2"}');
    expect(one.indexOf('"a"')).toBeLessThan(one.indexOf('"z"'));
  });
  it('lists kept facts', () => {
    const out = renderResource({
      ...base,
      kept: [{ label: 'Sign-in', text: 'Easy Auth on', readOn: '2026-12-01' }],
    });
    expect(out).toContain(
      '## Last read earlier\n\n- Sign-in: Easy Auth on (read on 2026-12-01; not readable on the latest read)',
    );
  });
  it('keeps a table cell whole when text has | backticks or newlines', () => {
    const out = renderResource({
      ...base,
      lines: [{ label: 'A|B', text: 'x | `y`\n# not a heading\n- item' }],
    });
    const row = out.split('\n').find((l) => l.startsWith('| A'))!;
    expect(row.replace(/\\\|/g, '').split('|').length).toBe(4);
    expect(out).not.toMatch(/^# not a heading/m);
    expect(out).not.toMatch(/^- item/m);
    expect(out).toContain('`y`');
  });
  it('escapes a name that would start a block', () => {
    const out = renderResource({ ...base, res: res('x\n## Properties') });
    expect(out.match(/^## Properties$/gm)?.length).toBe(1);
  });
  it('uses a fence longer than any backtick run in the properties', () => {
    const out = renderResource({ ...base, props: { s: 'a ```` b ``` c' } });
    expect(out).toContain('`````json\n');
    expect(out.trimEnd().endsWith('\n`````')).toBe(true);
  });
  it('renders missing properties as null', () => {
    expect(renderResource({ ...base, props: undefined })).toContain(
      'json\nnull\n',
    );
  });
});

describe('names as written', () => {
  it('keeps _ * and friends in names and settings', () => {
    const out = renderResource({
      res: res('app_v2'),
      environment: 'Prod',
      group: 'rg-a',
      lines: [
        { label: 'SERVICEBUS__NS', text: 'ORDERS_DB, *x*, [a](b), #c' },
        { label: 'a|b', text: 'c|d' },
      ],
      props: {},
      kept: [],
    });
    expect(out).toContain('# app_v2\n');
    expect(out).toContain('| SERVICEBUS__NS | ORDERS_DB, *x*, [a](b), #c |');
    expect(out).toContain('| a\\|b | c\\|d |');
  });
  it('writes < as &lt; and a backslash twice', () => {
    const out = renderResource({
      res: res('x'),
      environment: 'e',
      group: 'g',
      lines: [{ label: 'L', text: '<b>\\' }],
      props: {},
      kept: [],
    });
    expect(out).toContain('| L | &lt;b>\\\\ |');
  });
});

describe('overview', () => {
  const resources = [
    { res: res('b-app', '/2'), file: 'containerapps-b-app.md' },
    { res: res('a-app', '/1'), file: 'containerapps-a-app.md' },
  ];
  it('writes the UTC read time and links grouped by type', () => {
    const out = renderOverview({
      environment: env,
      at: AT,
      resources,
      result: ok,
    });
    expect(out).toContain('Read on 2026-12-12 09:05 UTC');
    expect(out).toContain('Subscription: Main');
    expect(out).toContain('Resource groups: rg-a, rg-b');
    expect(out.indexOf('a-app')).toBeLessThan(out.indexOf('b-app'));
    expect(
      renderOverview({
        environment: env,
        at: AT,
        resources: [...resources].reverse(),
        result: ok,
      }),
    ).toBe(out);
    expect(out).not.toContain('## Failed');
  });
  it('lists the non-empty sections', () => {
    const out = renderOverview({
      environment: env,
      at: AT,
      resources,
      result: {
        ...ok,
        failed: ['x'],
        notReadable: ['ca: sign-in'],
        genericOnly: ['t'],
      },
    });
    expect(out).toContain(
      "## Not readable with the reader's rights\n\n- ca: sign-in",
    );
    expect(out).toContain('## Failed on the last read\n\n- x');
    expect(out).toContain('## Only a general read\n\n- t');
  });
  it('round-trips through parseOverview', () => {
    const out = renderOverview({
      environment: env,
      at: AT,
      resources,
      result: ok,
    });
    expect(parseOverview(out)).toMatchObject({
      name: 'Prod | *1*',
      readOn: '2026-12-12 09:05 UTC',
      resources: 2,
      notRefreshed: false,
    });
    expect(
      parseOverview(markNotRefreshed(out, '2026-12-13T10:00:00Z', 'failed'))
        ?.notRefreshed,
    ).toBe(true);
  });
  it('keeps the earlier read below a Not refreshed line', () => {
    const out = renderOverview({
      environment: env,
      at: '2026-12-13T10:00:00Z',
      resources,
      result: { ...ok, notRefreshed: 'signed-out' },
      previousReadOn: '2026-12-12 09:05 UTC',
    });
    const lines = out.split('\n');
    const n = lines.findIndex((l) =>
      l.startsWith('Not refreshed on 2026-12-13: not signed in to Azure'),
    );
    expect(n).toBeGreaterThan(-1);
    expect(lines[n + 1]).toBe('Read on 2026-12-12 09:05 UTC');
    expect(parseOverview(out)).toMatchObject({
      name: 'Prod | *1*',
      readOn: '2026-12-12 09:05 UTC',
      resources: 2,
      notRefreshed: true,
    });
  });
  it('has no read time when never read and not refreshed', () => {
    const out = renderOverview({
      environment: env,
      at: AT,
      resources: [],
      result: { ...ok, notRefreshed: 'missing' },
    });
    expect(parseOverview(out)?.readOn).toBeNull();
    expect(out).toContain('Azure CLI is not installed on this computer');
  });
  it('is not confused by a failed name that looks like a link', () => {
    const out = renderOverview({
      environment: env,
      at: AT,
      resources,
      result: { ...ok, failed: ['[x](y.md)'] },
    });
    expect(parseOverview(out)?.resources).toBe(2);
  });
  it('returns null for another file', () => {
    expect(parseOverview('# Something\n')).toBeNull();
  });
});

describe('parseOverview, lists', () => {
  it('reads back the subscription, groups and problem lists', () => {
    const out = renderOverview({
      environment: env,
      at: AT,
      resources: [],
      result: {
        ...ok,
        notReadable: ['sql | x', 'api'],
        failed: ['b', 'a'],
      },
    });
    expect(parseOverview(out)).toMatchObject({
      subscription: 'Main',
      groups: ['rg-a', 'rg-b'],
      notReadable: ['api', 'sql | x'],
      failed: ['a', 'b'],
    });
  });
  it('gives empty lists when the overview has none', () => {
    const out = renderOverview({
      environment: { ...env, resourceGroups: [] },
      at: AT,
      resources: [],
      result: ok,
    });
    expect(parseOverview(out)).toMatchObject({
      groups: [],
      notReadable: [],
      failed: [],
    });
    expect(parseOverview('# Azure: x\n')).toMatchObject({
      subscription: '',
      groups: [],
      notReadable: [],
      failed: [],
    });
  });
});

describe('parseResourceFile', () => {
  it('reads back what renderResource wrote', () => {
    const r = res('ca | <x>');
    const lines = [
      { label: 'Sign-in', text: 'off' },
      { label: 'Settings', text: 'A|B, C\\D <e>' },
      { label: 'May', text: 'Reader on rg (resource group)' },
      { label: 'May', text: 'Owner on kv (resource)' },
    ];
    const kept = [
      { label: 'Ingress', text: 'external | port 80', readOn: '2026-12-01' },
    ];
    const text = renderResource({
      res: r,
      environment: 'dev',
      group: 'rg-a',
      lines,
      props: { properties: { a: '| Fact | x |' } },
      kept,
    });
    expect(parseResourceFile(text)).toEqual({
      res: r,
      group: 'rg-a',
      lines,
      kept,
      deep: null,
      props: { properties: { a: '| Fact | x |' } },
    });
  });
  it('reads back the properties as rendered, keys sorted', () => {
    const props = { properties: { z: [1, { b: 2, a: '```' }], a: null } };
    const text = renderResource({
      res: res('ca'),
      environment: 'dev',
      group: 'rg-a',
      lines: [],
      props,
      kept: [],
      deep: { x: 1 },
    });
    expect(parseResourceFile(text)?.props).toEqual(props);
    expect(parseResourceFile(text)?.deep).toEqual({ x: 1 });
  });
  it('gives props null for broken Properties JSON and keeps the rest', () => {
    const text = renderResource({
      res: res('ca'),
      environment: 'dev',
      group: 'rg-a',
      lines: [{ label: 'Sign-in', text: 'off' }],
      props: { properties: { a: 1 } },
      kept: [],
    }).replace('"a": 1', '"a": ');
    const parsed = parseResourceFile(text);
    expect(parsed?.props).toBeNull();
    expect(parsed?.res.name).toBe('ca');
    expect(parsed?.lines).toEqual([{ label: 'Sign-in', text: 'off' }]);
  });
  it('writes the deep read between the summary and the properties, and reads it back', () => {
    const deep = { authConfigs: { platform: { enabled: true } }, b: '```' };
    const text = renderResource({
      res: res('ca'),
      environment: 'dev',
      group: 'rg-a',
      lines: [{ label: 'Sign-in', text: 'off' }],
      props: { properties: {} },
      kept: [],
      deep,
    });
    const at = (h: string) => text.indexOf(h);
    expect(at('| Sign-in | off |')).toBeLessThan(at('## Deep read'));
    expect(at('## Deep read')).toBeLessThan(at('## Properties'));
    expect(parseResourceFile(text)?.deep).toEqual(deep);
    expect(parseResourceFile(text)?.lines).toEqual([
      { label: 'Sign-in', text: 'off' },
    ]);
    // Nothing deep read: no section.
    const plain = renderResource({
      res: res('ca'),
      environment: 'dev',
      group: 'rg-a',
      lines: [],
      props: {},
      kept: [],
      deep: {},
    });
    expect(plain).not.toContain('## Deep read');
    expect(parseResourceFile(plain)?.deep).toBeNull();
  });
  it('returns null for a file that is not a resource file', () => {
    expect(parseResourceFile('# notes\n')).toBeNull();
    expect(parseResourceFile('---\ntitle: "x"\n---\n# x\n')).toBeNull();
  });
});
