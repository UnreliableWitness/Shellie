import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SECRET_NOTE,
  VOLATILE_KEYS,
  isSecretValue,
  redact,
  stripVolatile,
} from './clean';

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'),
  ) as unknown;

describe('isSecretValue', () => {
  it('flags a connection string with a password', () => {
    expect(isSecretValue('Server=x;Password=hunter2secret;')).toBe(true);
  });

  it.each([
    'DefaultEndpointsProtocol=https;AccountName=a;AccountKey=abc123',
    'Endpoint=sb://x/;SharedAccessKey=abc123',
    'Server=x;pwd=abc',
    'https://x.blob.core.windows.net/c?sig=abc',
  ])('flags a key=value secret: %s', (v) => {
    expect(isSecretValue(v)).toBe(true);
  });

  it('flags a findSecrets hit', () => {
    expect(isSecretValue(`ghp_${'a1'.repeat(20)}`)).toBe(true);
  });

  it('flags a long base64 and a long hex run', () => {
    expect(
      isSecretValue('Zm9vYmFyMTIzNDU2Nzg5MGFiY2RlZmdoaWprbG1ub3A+/=='),
    ).toBe(true);
    expect(isSecretValue('0123456789abcdef0123456789abcdef01234567')).toBe(
      true,
    );
    expect(isSecretValue(`key ${'Ab1'.repeat(20)} end`)).toBe(true);
  });

  it('keeps the facts the brain wants: hosts, names, ids, urls, digests', () => {
    const digest = 'sha256:' + 'a1b2c3d4'.repeat(8);
    for (const v of [
      'demo-app.northeurope-01.azurewebsites.net',
      'orders-queue',
      'true',
      '00000000-0000-0000-0000-000000000000',
      '/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-demo/providers/Microsoft.OperationalInsights/workspaces/demo-logs',
      `myregistry.azurecr.io/team/app@${digest}`,
      digest,
      'https://demo-app.azurewebsites.net/api/health?x=1',
      'ThisIsAVeryLongCamelCaseResourceNameWithoutDigits',
    ]) {
      expect(isSecretValue(v), v).toBe(false);
    }
  });
});

describe('stripVolatile', () => {
  it('removes volatile keys at any depth and sorts keys', () => {
    const out = stripVolatile({
      b: 1,
      a: { x: { y: { etag: 'e', keep: true } }, provisioningState: 'Ok' },
      list: [{ systemData: {}, z: 1, c: 2 }],
    });
    expect(JSON.stringify(out)).toBe(
      '{"a":{"x":{"y":{"keep":true}}},"b":1,"list":[{"c":2,"z":1}]}',
    );
  });

  it('knows every volatile key of the brief', () => {
    expect(VOLATILE_KEYS.size).toBe(16);
    expect(VOLATILE_KEYS.has('eventStreamEndpoint')).toBe(true);
  });
});

describe('redact, references', () => {
  it('keeps reference keys and shows an env setting by its secretRef', () => {
    expect(
      redact({
        template: {
          containers: [
            {
              env: [
                { name: 'DB', secretRef: 'db-conn' },
                { name: 'X', value: 'Server=x;Password=hunter2secret;' },
                { name: 'Mode', value: 'fast' },
              ],
            },
          ],
        },
        KeyVaultUrl: 'https://v.vault.azure.net/secrets/x',
        secretName: 'n',
        keyVaultSecretId: 'https://v.vault.azure.net/secrets/y',
        secretStoreComponent: 'store',
      }),
    ).toEqual({
      template: {
        containers: [
          {
            env: [
              { name: 'DB', secretRef: 'db-conn' },
              { name: 'X', value: SECRET_NOTE },
              { name: 'Mode', value: 'fast' },
            ],
          },
        ],
      },
      KeyVaultUrl: 'https://v.vault.azure.net/secrets/x',
      secretName: 'n',
      keyVaultSecretId: 'https://v.vault.azure.net/secrets/y',
      secretStoreComponent: 'store',
    });
  });

  it('walks a secrets array: only value goes', () => {
    expect(
      redact({
        configuration: {
          secrets: [
            {
              name: 'a',
              keyVaultUrl: 'https://v/s',
              identity: 'system',
              value: 'p',
            },
          ],
        },
      }),
    ).toEqual({
      configuration: {
        secrets: [
          {
            name: 'a',
            keyVaultUrl: 'https://v/s',
            identity: 'system',
            value: SECRET_NOTE,
          },
        ],
      },
    });
  });
});

describe('redact', () => {
  it('replaces secret strings, keeps plain facts', () => {
    expect(
      redact({
        conn: 'Server=x;Password=hunter2secret;',
        host: 'demo.azurewebsites.net',
        queue: 'orders',
        on: true,
      }),
    ).toEqual({
      conn: SECRET_NOTE,
      host: 'demo.azurewebsites.net',
      queue: 'orders',
      on: true,
    });
  });

  it('replaces every value under a secret-named key, nested or not', () => {
    expect(
      redact({
        ConnectionString: 'whatever',
        a: {
          primaryKey: 'k',
          SasToken: 's',
          clientSecret: { value: 'x' },
        },
        b: { primaryKey: { token: 'x', name: 'n', list: ['y'] } },
        list: [{ adminPassword: 'p', name: 'n' }],
        accessKeyId: 'AKI',
      }),
    ).toEqual({
      ConnectionString: SECRET_NOTE,
      a: {
        primaryKey: SECRET_NOTE,
        SasToken: SECRET_NOTE,
        clientSecret: { value: SECRET_NOTE },
      },
      list: [{ adminPassword: SECRET_NOTE, name: 'n' }],
      b: { primaryKey: { token: SECRET_NOTE, name: 'n', list: [SECRET_NOTE] } },
      accessKeyId: SECRET_NOTE,
    });
  });

  it('keeps the name of a Container Apps secret, never its value', () => {
    expect(
      redact({
        configuration: {
          secrets: [
            { name: 'db-password', value: 'p4ss' },
            { name: 'kv', keyVaultUrl: 'https://v.vault.azure.net/secrets/x' },
          ],
        },
      }),
    ).toEqual({
      configuration: {
        secrets: [
          { name: 'db-password', value: SECRET_NOTE },
          { name: 'kv', keyVaultUrl: 'https://v.vault.azure.net/secrets/x' },
        ],
      },
    });
  });

  it('does not change its input', () => {
    const input = { a: { password: 'p' } };
    redact(input);
    expect(input).toEqual({ a: { password: 'p' } });
  });

  it('cleans a real-shaped resource, and does so stably', () => {
    const show = fixture('resource-show.json');
    const once = redact(stripVolatile(show));
    expect(redact(stripVolatile(show))).toEqual(once);
    expect(redact(stripVolatile(once))).toEqual(once);
    const text = JSON.stringify(once);
    expect(text).not.toContain('IngestionEndpoint');
    expect(text).not.toContain('etag');
    expect(text).not.toContain('provisioningState');
    expect(text).toContain(SECRET_NOTE);
    expect(text).toContain(
      '/subscriptions/00000000-0000-0000-0000-000000000000',
    );
    expect(text).toContain('22222222-2222-2222-2222-222222222222');
    const list = fixture('resource-list.json');
    expect(redact(stripVolatile(list))).toEqual(
      redact(stripVolatile(redact(stripVolatile(list)))),
    );
  });
});
