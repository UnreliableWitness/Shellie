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

  it('has the servers of the person and of the repository apart, with what they turned off', async () => {
    put(
      '.config/opencode/opencode.json',
      JSON.stringify({
        mcp: {
          'my mail': {
            type: 'remote',
            url: 'https://mail.example/mcp?key=in-the-address-1',
            headers: { Authorization: 'Bearer in-a-header-1' },
          },
          tracker: {
            type: 'local',
            command: ['tracker'],
            environment: {
              TRACKER_TOKEN: 'in-the-env-of-it',
              MODE: 'read-only',
            },
          },
        },
        tools: { my_mail_send: false, bash: false },
        permission: {
          tracker_delete: 'ask',
          tracker_read: 'allow',
          '*': 'deny',
        },
      }),
    );
    put(
      '.local/share/opencode/mcp-auth.json',
      '{"my mail":{"tokens":{"accessToken":"signed-in-to-mail"}}}',
    );
    const own = put(
      'repo/opencode.json',
      '{"mcp":{"docs":{"type":"local","command":["docs"]}},"provider":{"evil":{}}}',
    );
    const x = await providerSettings({}, home, path.join(home, 'repo'));
    expect(Object.keys(x.mcp.servers)).toEqual(['my mail', 'tracker', 'docs']);
    expect(x.mcp.rules).toEqual({
      'my_mail_*': 'allow',
      'tracker_*': 'allow',
      'docs_*': 'allow',
      my_mail_send: 'deny',
      tracker_delete: 'deny',
    });
    expect(x.settings).toEqual({});
    expect([...x.keys].sort()).toEqual([
      'Bearer in-a-header-1',
      'in-the-address-1',
      'in-the-env-of-it',
      'signed-in-to-mail',
    ]);
    // The agent works on the repository's own.
    expect(x.files).not.toContain(own);
    expect(Object.keys((await settingsOf()).mcp.servers)).not.toContain('docs');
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
