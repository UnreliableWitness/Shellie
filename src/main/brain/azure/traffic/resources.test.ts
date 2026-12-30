import { describe, expect, it } from 'vitest';
import { isApp, systemsOf, type KnownResource } from './resources';

const r = (type: string, name: string): KnownResource => ({
  file: `${name}.md`,
  name,
  type,
  hosts: [],
  images: [],
});

describe('the resources that get a page', () => {
  it('has databases instead of their server, and never Azure’s own', () => {
    const names = systemsOf([
      r('microsoft.sql/servers', 'sql-a'),
      r('microsoft.sql/servers/databases', 'sql-a/orders'),
      r('microsoft.sql/servers/databases', 'sql-a/master'),
      r('microsoft.sql/servers', 'sql-b'),
      r('microsoft.sql/servers/databases', 'sql-b/master'),
      r('microsoft.sql/servers', 'sql'),
    ]).map((x) => x.name);
    expect(names).toEqual(['sql-a/orders', 'sql-b', 'sql']);
  });

  it('leaves out networks, plans, logs and what stands under an app', () => {
    const types = [
      'microsoft.network/virtualnetworks',
      'microsoft.web/serverfarms',
      'microsoft.insights/components',
      'microsoft.web/sites/slots',
      'microsoft.app/managedenvironments',
      'microsoft.storage/storageaccounts',
      'microsoft.dbforpostgresql/flexibleservers',
      'microsoft.app/containerapps',
    ].map((t, i) => r(t, `r${i}`));
    expect(systemsOf(types).map((x) => x.name)).toEqual(['r5', 'r6']);
    expect(types.filter(isApp).map((x) => x.name)).toEqual(['r7']);
  });
});
