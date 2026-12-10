import { describe, expect, it } from 'vitest';
import { parsePage } from '../../brain/pages';
import { addSends } from './mapLines';

const PAGE = `---
title: Order API
summary: Takes carts.
kind: container-app
flows:
  - to: component-cosmos
    what: orders
---
# Order API

Takes carts, writes orders.
`;
const flows = (text: string) =>
  parsePage('wiki/component-api.md', text).system?.flows.map((f) => [
    f.to,
    f.what,
    f.how,
  ]);

describe('map lines added to a component page', () => {
  it('adds what the part now sends, and keeps the rest of the page as it was', () => {
    const got = addSends(PAGE, [
      { to: 'component-queue', what: 'order events', how: 'on every order' },
    ]);
    expect(got).not.toBe('unreadable');
    const text = (got as { text: string }).text;
    expect(flows(text)).toEqual([
      ['component-cosmos', 'orders', null],
      ['component-queue', 'order events', 'on every order'],
    ]);
    expect(text).toContain('title: Order API');
    expect(text.endsWith('# Order API\n\nTakes carts, writes orders.\n')).toBe(
      true,
    );
  });

  it('a line the page already has is not written twice', () => {
    const got = addSends(PAGE, [{ to: 'component-cosmos', what: 'Orders' }]);
    expect(flows((got as { text: string }).text)).toHaveLength(1);
  });

  it('a page without flows, or without a header at all, gets them', () => {
    const bare = '# Queue\n\nHolds order events.\n';
    const got = addSends(bare, [{ to: 'component-api', what: 'retries' }]);
    const text = (got as { text: string }).text;
    expect(flows(text)).toEqual([['component-api', 'retries', null]]);
    expect(text.endsWith(bare)).toBe(true);
  });

  it('a header that cannot be read is left alone', () => {
    expect(
      addSends('---\ntitle: [oops\n---\n# X\n', [
        { to: 'component-api', what: 'x' },
      ]),
    ).toBe('unreadable');
  });
});
