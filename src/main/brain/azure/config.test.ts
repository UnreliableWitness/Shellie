import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readAzureConfig, writeAzureConfig } from './config';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'azure-config-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const config = {
  environments: [
    {
      name: 'dev',
      subscriptionId: '11111111-2222-3333-4444-555555555555',
      subscriptionName: 'Dev subscription',
      resourceGroups: ['rg-a', 'rg-b'],
    },
  ],
};

describe('azure config', () => {
  it('reads a missing file as no environments', async () => {
    expect(await readAzureConfig(dir)).toEqual({ environments: [] });
  });

  it('reads an unparsable file as no environments', async () => {
    await mkdir(path.join(dir, 'brain'));
    await writeFile(path.join(dir, 'brain', 'azure.json'), '{ nope');
    expect(await readAzureConfig(dir)).toEqual({ environments: [] });
    await writeFile(
      path.join(dir, 'brain', 'azure.json'),
      '{"environments":"x"}',
    );
    expect(await readAzureConfig(dir)).toEqual({ environments: [] });
  });

  it('round-trips as two-space JSON with LF', async () => {
    await writeAzureConfig(dir, config);
    expect(await readAzureConfig(dir)).toEqual(config);
    const text = await readFile(path.join(dir, 'brain', 'azure.json'), 'utf8');
    expect(text).toBe(`${JSON.stringify(config, null, 2)}\n`);
    expect(text).not.toContain('\r');
  });
});
