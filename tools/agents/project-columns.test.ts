import { describe, expect, it } from 'vitest';
import { columnFor, COLUMNS, ownerIntent } from './project-columns.mjs';

const issue = (labels: string[], state = 'OPEN') => ({ state, labels });

describe('columnFor', () => {
  it('follows the agent labels, the furthest step winning', () => {
    expect(columnFor(issue([]))).toBe('Inbox');
    expect(columnFor(issue(['agent:awaiting-approval']))).toBe('Inbox');
    expect(columnFor(issue(['agent:needs-info']))).toBe('Needs info');
    expect(columnFor(issue(['agent:needs-owner']))).toBe('Needs you');
    expect(columnFor(issue(['agent:ready', 'kind:bug']))).toBe('Ready');
    expect(columnFor(issue(['agent:ready', 'claude-working']))).toBe(
      'In progress',
    );
    expect(columnFor(issue(['claude-working', 'agent:pr-open']))).toBe(
      'In review',
    );
    expect(
      columnFor(issue(['claude-working', 'agent:pr-open']), {
        prWaitsForOwner: true,
      }),
    ).toBe('Waiting for you');
    expect(columnFor(issue(['agent:merged'], 'CLOSED'))).toBe('Merged');
    expect(columnFor(issue(['agent:released'], 'CLOSED'))).toBe('Released');
  });
  it('shows an issue that needs the owner as that, also while agent:ready is still on it', () => {
    expect(columnFor(issue(['agent:ready', 'agent:needs-owner']))).toBe(
      'Needs you',
    );
  });
  it('puts a closed issue without a release in Closed', () => {
    expect(columnFor(issue(['kind:bug'], 'CLOSED'))).toBe('Closed');
  });
  it('lists every column it can return', () => {
    for (const c of [
      'Inbox',
      'Needs info',
      'Needs you',
      'Ready',
      'In progress',
      'In review',
      'Waiting for you',
      'Merged',
      'Released',
      'Closed',
    ])
      expect(COLUMNS).toContain(c);
  });
});

describe('ownerIntent', () => {
  const asked = '2026-12-28T10:00:00Z';
  const card = (over: Record<string, unknown> = {}) => ({
    column: 'Ready',
    movedAt: '2026-12-28T11:00:00Z',
    needsOwnerAt: asked,
    issue: issue(['agent:needs-owner']),
    ...over,
  });
  it('reads a card moved to Ready while it waits for the owner as agent:go', () => {
    expect(ownerIntent(card())).toBe('go');
    // a needs-info issue waits for the reporter's answer; agent:go does nothing there
    expect(
      ownerIntent(card({ issue: issue(['agent:needs-info']) })),
    ).toBeNull();
  });
  it('is no go-ahead when the card already stood in Ready before the owner was asked, or when that is unknown', () => {
    expect(ownerIntent(card({ movedAt: '2026-12-28T09:00:00Z' }))).toBeNull();
    expect(ownerIntent(card({ movedAt: asked }))).toBeNull();
    expect(ownerIntent(card({ movedAt: null }))).toBeNull();
    expect(ownerIntent(card({ needsOwnerAt: null }))).toBeNull();
  });
  it('ignores every other difference: the labels decide, the sync moves the card back', () => {
    expect(ownerIntent(card({ issue: issue(['agent:ready']) }))).toBeNull();
    expect(ownerIntent(card({ column: 'Released' }))).toBeNull();
    expect(
      ownerIntent(card({ issue: issue(['agent:needs-owner', 'agent:go']) })),
    ).toBeNull();
  });
});
