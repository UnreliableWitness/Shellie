import { describe, expect, it } from 'vitest';
import type { AzRun } from '../../brain/azure/az';
import { holdsWhatWasRead, openLook, readFound } from './look';

const ENV = {
  name: 'dev',
  subscriptionId: '11111111-2222-3333-4444-555555555555',
  subscriptionName: 'Shop',
  resourceGroups: ['shop-dev'],
};
const open = (az: AzRun) =>
  openLook(
    { az, fetcher: fetch },
    [ENV],
    () => undefined,
    new AbortController().signal,
  );
const said = (code: number, stdout: string, stderr = ''): AzRun =>
  (async () => ({ code, stdout, stderr })) as AzRun;

describe('opening the way to the logs', () => {
  it('has none without a log', async () => {
    expect(await open(said(0, '[]'))).toBeNull();
  });
  it('says in plain words why it cannot', async () => {
    await expect(
      open(said(1, '', "Please run 'az login' to setup account.")),
    ).rejects.toThrow('This computer is not signed in to Azure.');
  });
});

describe('what the agent found', () => {
  it.each([
    ['{"found":null}', { found: null }],
    ['{"found":"  "}', { found: null }],
    ['{"found":3}', null],
    ['nope', null],
  ])('%s', (text, found) => {
    expect(readFound(text)).toEqual(found);
  });
  it('is cleaned and kept short', () => {
    const said = Array.from({ length: 30 }, (_, i) => `${i} a@b.test`);
    const { found } = readFound(JSON.stringify({ found: said.join('\n') }))!;
    expect(found!.split('\n')).toHaveLength(12);
    expect(found).not.toContain('a@b.test');
  });
});

it('knows the lines that hold what was read', () => {
  const holds = (x: unknown) => holdsWhatWasRead(JSON.stringify(x));
  expect(holds({ type: 'user', message: {} })).toBe(true);
  expect(holds({ type: 'tool_use', part: { tool: 'shellie_read_log' } })).toBe(
    true,
  );
  expect(holds({ type: 'tool_use', part: { tool: 'read' } })).toBe(false);
  expect(holds({ type: 'assistant' })).toBe(false);
  expect(holdsWhatWasRead('half a li')).toBe(true);
});
