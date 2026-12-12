import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SECRET_NAME_EXCEPTIONS,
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
      'https://host/path?api-version=2024-03-01&x=1',
      'ThisIsAVeryLongCamelCaseResourceNameWithoutDigits',
    ]) {
      expect(isSecretValue(v), v).toBe(false);
    }
  });
});

describe('isSecretValue, after review', () => {
  it.each([
    'mongodb://acct:KEY0123abc@host:10255/',
    'rediss://:p4ssw0rd@host:6380',
    `https://f.azurewebsites.net/api/x?code=${'Ab1'.repeat(18)}==`,
    'https://x.net/a?token=abc',
    'Endpoint=sb://x/;SharedAccessSignature=SharedAccessSignature sr=x',
    `https://h/p?k=${'Zm9v1'.repeat(10)}`,
    `a@${'Zm9v1'.repeat(10)}`,
  ])('flags %s', (v) => {
    expect(isSecretValue(v)).toBe(true);
  });
});

describe('stripVolatile, tags', () => {
  it('keeps a tag named like a volatile key', () => {
    expect(
      stripVolatile({ etag: 'e', tags: { createdAt: 'me', etag: 'x' } }),
    ).toEqual({
      tags: { createdAt: 'me', etag: 'x' },
    });
  });
});

describe('redact, after review', () => {
  it('treats a name/value pair as secret when the name is secret-named', () => {
    expect(
      redact([
        { name: 'DB_PASSWORD', value: 'hunter2' },
        { name: 'API_TOKEN', value: 'tok_abc123' },
        { name: 'client-secret', value: 'x' },
        { Name: 'API_KEY', Value: 'k' },
        { name: 'QUEUE_NAME', value: 'orders' },
      ]),
    ).toEqual([
      { name: 'DB_PASSWORD', value: SECRET_NOTE },
      { name: 'API_TOKEN', value: SECRET_NOTE },
      { name: 'client-secret', value: SECRET_NOTE },
      { Name: 'API_KEY', Value: SECRET_NOTE },
      { name: 'QUEUE_NAME', value: 'orders' },
    ]);
  });

  it('redacts numbers in a secret scope, keeps booleans and null, name and identity in any case', () => {
    expect(
      redact({
        credential: {
          pin: 1234,
          on: true,
          none: null,
          Name: 'n',
          IDENTITY: 'i',
        },
        passwordSecretRef: 'db-pass',
        apiKey: 5,
      }),
    ).toEqual({
      credential: {
        pin: SECRET_NOTE,
        on: true,
        none: null,
        Name: 'n',
        IDENTITY: 'i',
      },
      passwordSecretRef: 'db-pass',
      apiKey: SECRET_NOTE,
    });
  });

  it.each([
    'masterKey',
    'authToken',
    'AccountKey',
    'privateKey',
    'passwd',
    'sharedKey',
  ])('redacts under the widened key %s', (key) => {
    expect(redact({ [key]: 'v' })).toEqual({ [key]: SECRET_NOTE });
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
    // The real read of an App Insights component wrote its instrumentation key: a key, so by name only.
    expect(text).not.toContain('11111111-1111-1111-1111-111111111111');
    const list = fixture('resource-list.json');
    expect(redact(stripVolatile(list))).toEqual(
      redact(stripVolatile(redact(stripVolatile(list)))),
    );
  });
});

/**
 * Every case a probe of the final review found written as read, and the facts that must survive. These files go into
 * a git repository shared with colleagues: a case here that fails is a key in someone's brain.
 */
describe('redact, the secrets corpus', () => {
  const hex32 = '0123456789abcdef0123456789abcdef';
  const guid = '0a1b2c3d-1111-2222-3333-444455556666';

  it.each([
    ['snake key', { instrumentation_key: guid }],
    ['snake access key', { access_key: 'abcd1234abcd1234' }],
    ['kebab api key', { 'x-api-key': 'abcd1234abcd1234abcd1234' }],
    ['a key named key', { key: 'abcd1234' }],
    ['a name ending in keys', { hostKeys: { master: 'm', default: 'd' } }],
    ['a name ending in pass', { adminPass: 'hunter2' }],
    ['a name ending in sig', { urlSig: 'abc' }],
    ['a name ending in signature', { requestSignature: 'abc' }],
    ['Authorization header', { Authorization: 'Basic dXNlcjpwYXNzd29yZA==' }],
    ['Bearer header', { authorization: 'Bearer abc.def.ghi' }],
    ['APIM subscription key header', { 'Ocp-Apim-Subscription-Key': hex32 }],
    [
      'functions key header',
      {
        'x-functions-key': 'Ab_cD-efGHijKLmnOPqrSTuvWXyz0123456789abcdEFGHij==',
      },
    ],
    ['a parameter shape', { subscriptionKey: { value: 'plain-value' } }],
    ['a parameter shape, typed', { apiKey: { type: 'string', value: 'v' } }],
  ])('hides every value under %s', (_what, input) => {
    const leaves: unknown[] = [];
    const collect = (v: unknown): void => {
      if (v && typeof v === 'object') Object.values(v).forEach(collect);
      else leaves.push(v);
    };
    collect(redact(input));
    expect(leaves.length).toBeGreaterThan(0);
    for (const leaf of leaves) expect(leaf).toBe(SECRET_NOTE);
  });

  it('hides headers inside a Logic App definition', () => {
    const out = redact({
      definition: {
        actions: {
          call: {
            type: 'Http',
            inputs: {
              method: 'POST',
              uri: 'https://api.example.com/orders',
              headers: {
                Authorization: 'Basic dXNlcjpwYXNzd29yZA==',
                'Ocp-Apim-Subscription-Key': hex32,
                'x-functions-key': 'Ab_cD-efGHijKLmnOPqrSTuvWXyz0123',
                'Content-Type': 'application/json',
              },
            },
          },
        },
      },
    });
    expect(out).toEqual({
      definition: {
        actions: {
          call: {
            type: 'Http',
            inputs: {
              method: 'POST',
              uri: 'https://api.example.com/orders',
              headers: {
                Authorization: SECRET_NOTE,
                'Ocp-Apim-Subscription-Key': SECRET_NOTE,
                'x-functions-key': SECRET_NOTE,
                'Content-Type': 'application/json',
              },
            },
          },
        },
      },
    });
  });

  it('hides plain env values whose names end in key or pass, and keeps the others', () => {
    expect(
      redact([
        { name: 'OPENAI_KEY', value: hex32 },
        {
          name: 'SEARCH_ADMIN_KEY',
          value: 'ABCDEF0123456789ABCDEF0123456789AB',
        },
        { name: 'REDIS_PASS', value: 'hunter2hunter2' },
        { name: 'STORAGE_SIG', value: 'abc' },
        { name: 'SERVICEBUS__NS', value: 'sb-orders-dev' },
        { name: 'ORDERS_DB', value: 'orders' },
        { name: 'PARTITION_KEY', value: '/tenantId' },
      ]),
    ).toEqual([
      { name: 'OPENAI_KEY', value: SECRET_NOTE },
      { name: 'SEARCH_ADMIN_KEY', value: SECRET_NOTE },
      { name: 'REDIS_PASS', value: SECRET_NOTE },
      { name: 'STORAGE_SIG', value: SECRET_NOTE },
      { name: 'SERVICEBUS__NS', value: 'sb-orders-dev' },
      { name: 'ORDERS_DB', value: 'orders' },
      { name: 'PARTITION_KEY', value: '/tenantId' },
    ]);
  });

  it('treats key like name in a key/value pair', () => {
    expect(
      redact([
        { key: 'ApiPassword', value: 'plainpassword1' },
        { Key: 'ClientSecret', Value: 'x' },
        { key: 'Mode', value: 'fast' },
      ]),
    ).toEqual([
      { key: 'ApiPassword', value: SECRET_NOTE },
      { Key: 'ClientSecret', Value: SECRET_NOTE },
      { key: 'Mode', value: 'fast' },
    ]);
  });

  it('keeps the pair name under a secret-named key, hides its value', () => {
    expect(redact({ apiKeys: [{ key: 'primary', value: 'k1' }] })).toEqual({
      apiKeys: [{ key: 'primary', value: SECRET_NOTE }],
    });
  });

  it('hides a bare 32-hex run, also as a URL path segment', () => {
    expect(isSecretValue(hex32)).toBe(true);
    expect(isSecretValue(hex32.toUpperCase())).toBe(true);
    expect(
      isSecretValue(
        `https://outlook.office.com/webhook/${guid}@${guid}/IncomingWebhook/${hex32}/${guid}`,
      ),
    ).toBe(true);
    expect(isSecretValue(`https://hooks.example.com/services/${hex32}`)).toBe(
      true,
    );
    expect(isSecretValue('0123456789abcdef0123456789abcde')).toBe(false);
  });

  it('keeps the facts that look like keys but are not', () => {
    const digest = `sha256:${'a1b2c3d4'.repeat(8)}`;
    const armId =
      '/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-demo/providers/Microsoft.Web/sites/demo';
    const input = {
      AppId: guid,
      id: armId,
      image: `myregistry.azurecr.io/team/app@${digest}`,
      digest,
      url: 'https://demo-app.azurewebsites.net/api/health',
      api: 'https://management.azure.com/x?api-version=2024-03-01',
      env: [{ name: 'SERVICEBUS__NS', value: 'sb-orders-dev' }],
      partitionKey: { paths: ['/tenantId'], kind: 'Hash' },
      publicKey: 'ssh-rsa AAAAB3NzaC1yc2E',
      sshPublicKey: 'ssh-rsa AAAAB3NzaC1yc2E',
      rowKey: 'r',
      sortKey: 's',
      uniqueKeys: [{ paths: ['/email'] }],
      networkAcls: { bypass: 'AzureServices', defaultAction: 'Deny' },
      keyName: 'cmk',
      keyVaultUri: 'https://v.vault.azure.net/',
      enableRbacAuthorization: true,
    };
    expect(redact(input)).toEqual(input);
  });

  it('exports the names that end like a secret but are not', () => {
    expect([...SECRET_NAME_EXCEPTIONS].sort()).toEqual(
      [
        'bypass',
        'partitionkey',
        'publickey',
        'rowkey',
        'sortkey',
        'sshpublickey',
        'publickeys',
        'sshpublickeys',
        'uniquekeys',
      ].sort(),
    );
  });

  it("keeps ssh public key lists and a customer-managed key's vault and key name", () => {
    const input = {
      publicKeys: [
        { path: '/home/a/.ssh/authorized_keys', keyData: 'ssh-rsa A' },
      ],
      sshPublicKeys: [{ keyData: 'ssh-rsa B' }],
      encryption: {
        customerManagedKey: {
          keyVaultUri: 'https://v.vault.azure.net/',
          keyName: 'cmk',
          keyVersion: '0',
        },
      },
    };
    expect(redact(input)).toEqual({
      ...input,
      encryption: {
        customerManagedKey: {
          keyVaultUri: 'https://v.vault.azure.net/',
          keyName: 'cmk',
          keyVersion: SECRET_NOTE,
        },
      },
    });
  });

  it('hides the probe whole: nothing of its secrets survives', () => {
    const probe = {
      properties: {
        InstrumentationKey: guid,
        AppId: '0a1b2c3d-1111-2222-3333-444455556667',
        instrumentation_key: guid,
        'x-api-key': 'abcd1234abcd1234abcd1234',
        access_key: 'abcd1234abcd1234',
        definition: {
          actions: {
            h: {
              inputs: {
                headers: {
                  Authorization: 'Basic dXNlcjpwYXNzd29yZA==',
                  'Ocp-Apim-Subscription-Key': hex32,
                  'x-functions-key':
                    'Ab_cD-efGHijKLmnOPqrSTuvWXyz0123456789abcdEFGHij==',
                },
              },
            },
          },
        },
        env: [
          { name: 'OPENAI_KEY', value: hex32 },
          {
            name: 'SEARCH_ADMIN_KEY',
            value: 'ABCDEF0123456789ABCDEF0123456789AB',
          },
          { name: 'REDIS_PASS', value: 'hunter2hunter2' },
        ],
        settings: [{ key: 'ApiPassword', value: 'plainpassword1' }],
        params: { subscriptionKey: { value: 'plain-sub-key' } },
        hook: `https://outlook.office.com/webhook/x/IncomingWebhook/${hex32}/y`,
        sshPublicKey: 'ssh-rsa AAAA',
      },
    };
    const text = JSON.stringify(redact(probe));
    for (const secret of [
      guid,
      'abcd1234abcd1234',
      'dXNlcjpwYXNzd29yZA',
      hex32,
      'Ab_cD-efGHij',
      'ABCDEF0123456789',
      'hunter2',
      'plainpassword1',
      'plain-sub-key',
    ])
      expect(text, secret).not.toContain(secret);
    expect(text).toContain('0a1b2c3d-1111-2222-3333-444455556667');
    expect(text).toContain('ssh-rsa AAAA');
    expect(text).toContain('ApiPassword');
    expect(text).toContain('OPENAI_KEY');
  });
});
