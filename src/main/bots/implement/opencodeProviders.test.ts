import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { providerSettings } from './opencodeProviders';

let home: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-providers-'));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));
const put = (name: string, text: string) => {
  const file = path.join(home, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
const settingsOf = (env: NodeJS.ProcessEnv = {}) => providerSettings(env, home);

describe('the provider settings of the person', () => {
  it('takes only those, from every file OpenCode reads, and leaves a named key named', async () => {
    put('.keys/lab', 'from-a-file-1234\n');
    put(
      '.config/opencode/opencode.jsonc',
      `{ // mine
        "permission": "allow", "plugin": ["x"], "mcp": {},
        "disabled_providers": ["other"],
        "provider": { "lab": { "options": { "apiKey": "{env:LAB_KEY}", "baseURL": "http://lab.example" } } },
      }`,
    );
    const extra = put(
      'extra.json',
      '{"provider":{"lab":{"options":{"headers":{"x-key":"{file:~/.keys/lab}"}}},"two":{"options":{"apiKey":"written-here-99"}}}}',
    );
    put(
      '.local/share/opencode/auth.json',
      '{"three":{"type":"api","key":"signed-in-with"}}',
    );
    const x = await settingsOf({
      LAB_KEY: 'from-the-env-1234',
      OPENCODE_CONFIG: extra,
    });
    expect(x.settings).toEqual({
      disabled_providers: ['other'],
      provider: {
        lab: {
          options: {
            apiKey: '{env:LAB_KEY}',
            baseURL: 'http://lab.example',
            headers: { 'x-key': `{file:${path.join(home, '.keys/lab')}}` },
          },
        },
        two: { options: { apiKey: 'written-here-99' } },
      },
    });
    // Each file a key was or could have been read from, there or not.
    for (const file of [
      '.config/opencode/config.json',
      '.config/opencode/opencode.json',
      '.config/opencode/opencode.jsonc',
      '.opencode/opencode.json',
      '.local/share/opencode/auth.json',
      '.keys/lab',
      'extra.json',
    ])
      expect(x.files).toContain(path.join(home, file));
    expect([...x.keys].sort()).toEqual([
      'from-a-file-1234',
      'from-the-env-1234',
      'signed-in-with',
      'written-here-99',
    ]);
  });

  it('knows the keys of one model, in its options, headers and variants', async () => {
    put(
      '.config/opencode/opencode.json',
      JSON.stringify({
        provider: {
          lab: {
            headers: { authorization: 'Bearer of-the-provider' },
            models: {
              'token-model-long': {
                name: 'An ordinary name',
                headers: { 'x-lab': 'header-of-a-model' },
                options: {
                  apiKey: 'key-of-a-model',
                  deep: { accessToken: 'deep-in-a-model' },
                  effort: 'not-a-secret',
                },
                variants: { high: { apiKey: 'key-of-a-variant' } },
              },
            },
          },
        },
      }),
    );
    expect((await settingsOf()).keys.sort()).toEqual([
      'Bearer of-the-provider',
      'deep-in-a-model',
      'header-of-a-model',
      'key-of-a-model',
      'key-of-a-variant',
    ]);
  });

  it('has nothing where there is nothing', async () => {
    expect(await settingsOf()).toMatchObject({ settings: {}, keys: [] });
  });

  it('names a file it cannot read, and nothing of what is in it', async () => {
    const file = put('.config/opencode/opencode.json', '{"apiKey": "secret" x');
    await expect(settingsOf()).rejects.toThrow(
      `OpenCode's settings could not be read: ${file}`,
    );
  });
});
