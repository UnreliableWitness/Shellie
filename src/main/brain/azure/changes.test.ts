import { describe, expect, it } from 'vitest';
import type { AzResource } from './az';
import { describeChanges } from './changes';
import { renderResource } from './render';
import type { SummaryLine } from './readers/types';

const res = (name: string): AzResource => ({
  id: `/subscriptions/s/resourceGroups/rg/providers/Microsoft.App/containerApps/${name}`,
  name,
  type: 'Microsoft.App/containerApps',
  location: 'westeurope',
  tags: {},
});

const page = (name: string, lines: SummaryLine[], props: unknown = {}) =>
  renderResource({
    res: res(name),
    environment: 'dev',
    group: 'rg',
    lines,
    props,
    kept: [],
  });

const ON = {
  label: 'Sign-in',
  text: 'Easy Auth on, Entra ID, unauthenticated requests → 401',
};
const OFF = { label: 'Sign-in', text: 'off' };
const INGRESS = { label: 'Ingress', text: 'external, port 8080, HTTPS only' };

describe('describeChanges', () => {
  it('says sign-in turned off or on', () => {
    const before = new Map([
      ['containerapps-ca-orders-api.md', page('ca-orders-api', [ON])],
    ]);
    const after = new Map([
      ['containerapps-ca-orders-api.md', page('ca-orders-api', [OFF])],
    ]);
    expect(describeChanges('dev', before, after)).toEqual([
      'dev: sign-in turned off on ca-orders-api',
    ]);
    expect(describeChanges('dev', after, before)).toEqual([
      'dev: sign-in turned on on ca-orders-api',
    ]);
  });

  it('names other changed lines, new and removed resources, and leaves the overview out', () => {
    const before = new Map([
      ['a.md', page('ca-a', [INGRESS])],
      ['b.md', page('ca-b', [])],
      ['overview.md', '# Azure: dev\n\nRead on 2026-12-11 09:00 UTC\n'],
    ]);
    const after = new Map([
      [
        'a.md',
        page('ca-a', [
          { label: 'Ingress', text: 'internal, port 8080, HTTPS only' },
        ]),
      ],
      ['c.md', page('ca-c', [])],
      ['d.md', page('ca-d', [])],
      ['overview.md', '# Azure: dev\n\nRead on 2026-12-12 09:00 UTC\n'],
    ]);
    expect(describeChanges('dev', before, after)).toEqual([
      'dev: 2 new resources',
      'dev: ca-b removed',
      'dev: Ingress changed on ca-a',
    ]);
    expect(
      describeChanges('dev', new Map(), new Map([['c.md', page('ca-c', [])]])),
    ).toEqual(['dev: 1 new resource']);
  });

  it('matches files by resource id, so a renamed file is neither new nor removed', () => {
    const before = new Map([['a.md', page('ca-a', [INGRESS])]]);
    const after = new Map([
      [
        'a-2.md',
        page('ca-a', [{ label: 'Ingress', text: 'internal, port 8080' }]),
      ],
    ]);
    expect(describeChanges('dev', before, after)).toEqual([
      'dev: Ingress changed on ca-a',
    ]);
  });

  it('says details changed when only the properties block changed', () => {
    const before = new Map([['a.md', page('ca-a', [INGRESS], { x: 1 })]]);
    const after = new Map([['a.md', page('ca-a', [INGRESS], { x: 2 })]]);
    expect(describeChanges('dev', before, after)).toEqual([
      'dev: details changed on ca-a',
    ]);
  });

  it('gives nothing when only the read date changed, or a file only moved', () => {
    const before = new Map([
      ['a.md', page('ca-a', [INGRESS], { x: 1 })],
      ['overview.md', '# Azure: dev\n\nRead on 2026-12-11 09:00 UTC\n'],
    ]);
    const after = new Map([
      ['a-2.md', page('ca-a', [INGRESS], { x: 1 })],
      ['overview.md', '# Azure: dev\n\nRead on 2026-12-12 09:00 UTC\n'],
    ]);
    expect(describeChanges('dev', before, after)).toEqual([]);
  });

  it('gives at most six lines, then how many more', () => {
    const names = Array.from({ length: 9 }, (_, i) => `ca-${i}`);
    const before = new Map(names.map((n) => [`${n}.md`, page(n, [ON])]));
    const after = new Map(names.map((n) => [`${n}.md`, page(n, [OFF])]));
    const lines = describeChanges('dev', before, after);
    expect(lines).toHaveLength(7);
    expect(lines[6]).toBe('and 3 more');
  });
});
