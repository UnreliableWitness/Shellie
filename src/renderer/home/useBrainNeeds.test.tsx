import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ontologyReady, waysReady } from '../../shared/brain';
import {
  NO_CONFLICTS,
  useBrainConflicts,
} from '../components/brain/settle/useBrainConflicts';
import { useOntologyStatus } from '../components/brain/ontology/useOntologyStatus';
import { brainView } from '../test-helpers/brainFixture';
import { installFakeApi } from '../test-helpers/fakeApi';
import { hideWindow } from '../test-helpers/windowHidden';
import { useBrainNeeds } from './useBrainNeeds';

const ASKED = [
  'brain:conflicts',
  'brain:ontology:status',
  'brain:links:view',
  'brain:ways:count',
  'brain:lessons:list',
];

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const brains = [brainView({ id: 'b1', templatesVersion: 999 })];
const DREAMS = { of: null, proposals: 0 };

function start(over: Parameters<typeof installFakeApi>[0] = {}) {
  const fake = installFakeApi({
    'brain:conflicts': () => NO_CONFLICTS,
    'brain:ontology:status': () => ({ proposalWaits: true }) as never,
    'brain:links:view': () => ({ unsure: [] }) as never,
    'brain:ways:count': () => 0,
    'brain:lessons:list': () => [],
    ...over,
  });
  const asks = (channel?: string) =>
    fake.calls.filter((c) =>
      channel ? c.channel === channel : ASKED.includes(c.channel),
    ).length;
  return { ...fake, asks };
}

it('does not ask again what the brain page asked after the same change', async () => {
  expect(ontologyReady(brains[0]!) && waysReady(brains[0]!)).toBe(true);
  const { asks, emit } = start();
  const { result } = renderHook(() => {
    useBrainConflicts('b1');
    useOntologyStatus('b1', true);
    return useBrainNeeds(brains, null, DREAMS);
  });
  await pass(10_000);
  const before = asks();
  emit('brain:changed', { brainId: 'b1' });
  await pass(10_000);
  // Five questions, two of them the page's own.
  expect(asks() - before).toBe(5);
  expect(result.current[0]?.structure).toBe(true);
});

it('asks again when the brain changed after the page asked, and when the page’s ask failed', async () => {
  let fails = false;
  const { asks, emit } = start({
    'brain:conflicts': () => {
      if (!fails) return NO_CONFLICTS;
      fails = false;
      throw new Error('x');
    },
  });
  renderHook(() => {
    useBrainConflicts('b1');
    return useBrainNeeds(brains, null, DREAMS);
  });
  await pass(10_000);
  let before = asks('brain:conflicts');
  fails = true;
  emit('brain:changed', { brainId: 'b1' });
  await pass(10_000);
  expect(asks('brain:conflicts') - before).toBe(2);
  before = asks('brain:conflicts');
  emit('brain:changed', { brainId: 'b1' });
  await pass(1_000);
  emit('brain:changed', { brainId: 'b1' });
  await pass(10_000);
  // The page twice; the list takes the second.
  expect(asks('brain:conflicts') - before).toBe(2);
});

it('waits while the window is hidden, then asks once', async () => {
  const { asks, emit } = start();
  renderHook(() => useBrainNeeds(brains, null, DREAMS));
  await pass(10_000);
  const before = asks();
  hideWindow(true);
  for (let i = 0; i < 3; i++) {
    emit('brain:changed', { brainId: 'b1' });
    await pass(5_000);
  }
  expect(asks()).toBe(before);
  hideWindow(false);
  await pass(0);
  expect(asks() - before).toBe(5);
});
