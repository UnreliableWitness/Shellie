import { describe, expect, it } from 'vitest';
import { AzError } from '../az';
import { SECRET_NOTE } from '../clean';
import { containerAppReader } from './containerApp';
import {
  BROKEN,
  FORBIDDEN,
  fakeAz,
  fixture,
  resource,
} from './fakeAz.testhelper';
import { readerFor } from './index';

// Hand-written from Azure's documented response shapes (Container Apps - Get, Container Apps Auth Configs - List):
// no container app has been read for real on this project yet.
const show = fixture('containerapp-show.json') as { id: string };
const res = resource(show.id, 'Microsoft.App/containerApps');
const auth = fixture('containerapp-authconfigs.json');

const lines = (extra: Record<string, unknown>) =>
  Object.fromEntries(
    containerAppReader.summary(res, show, extra).map((l) => [l.label, l.text]),
  );

describe('container app reader', () => {
  it('is found by its ARM type whatever the casing', () => {
    expect(readerFor('Microsoft.App/containerApps')).toBe(containerAppReader);
    expect(readerFor('microsoft.app/containerapps')).toBe(containerAppReader);
    expect(readerFor('Microsoft.Foo/bars')).toBeNull();
  });

  it('reads authConfigs under the resource id', async () => {
    const az = fakeAz({ '/authConfigs': auth });
    await containerAppReader.read(az.run, res, show);
    expect(az.calls).toEqual([`${show.id}/authConfigs`]);
  });

  it('says Easy Auth is on, with the provider and what unauthenticated requests get', async () => {
    const read = await containerAppReader.read(
      fakeAz({ '/authConfigs': auth }).run,
      res,
      show,
    );
    expect(read.notReadable).toEqual([]);
    expect(lines(read.extra)['Sign-in']).toBe(
      'Easy Auth on, Entra ID, unauthenticated requests → 401',
    );
  });

  it('says off when there is no auth config', async () => {
    const read = await containerAppReader.read(
      fakeAz({ '/authConfigs': { value: [] } }).run,
      res,
      show,
    );
    expect(lines(read.extra)['Sign-in']).toBe('off');
  });

  it('says off when the auth config is turned off', async () => {
    const off = {
      value: [
        { name: 'current', properties: { platform: { enabled: false } } },
      ],
    };
    const read = await containerAppReader.read(
      fakeAz({ '/authConfigs': off }).run,
      res,
      show,
    );
    expect(lines(read.extra)['Sign-in']).toBe('off');
  });

  it('names sign-in as not readable and writes no Sign-in line when forbidden', async () => {
    const read = await containerAppReader.read(
      fakeAz({ '/authConfigs': FORBIDDEN }).run,
      res,
      show,
    );
    expect(read.notReadable).toEqual(['sign-in']);
    expect(lines(read.extra)['Sign-in']).toBeUndefined();
    expect(lines(read.extra)['Ingress']).toBe(
      'external, port 8080, HTTPS only',
    );
  });

  it('fails the resource on any other error', async () => {
    await expect(
      containerAppReader.read(
        fakeAz({ '/authConfigs': BROKEN }).run,
        res,
        show,
      ),
    ).rejects.toBeInstanceOf(AzError);
  });

  it('gives ingress, containers, setting names, scale and environment', async () => {
    const read = await containerAppReader.read(
      fakeAz({ '/authConfigs': auth }).run,
      res,
      show,
    );
    expect(containerAppReader.summary(res, show, read.extra)).toEqual([
      {
        label: 'Sign-in',
        text: 'Easy Auth on, Entra ID, unauthenticated requests → 401',
      },
      { label: 'Ingress', text: 'external, port 8080, HTTPS only' },
      {
        label: 'Containers',
        text: 'orders-api (acrorders.azurecr.io/orders-api:1.4.2)',
      },
      {
        label: 'Settings',
        text: 'ORDERS_DB, DB_PASSWORD (secret), SERVICEBUS__NS',
      },
      {
        label: 'Scale',
        text: '1 to 5 replicas; rules: http-scale (http), queue-scale (azure-servicebus)',
      },
      { label: 'Environment', text: 'cae-orders-dev' },
    ]);
  });

  it('never puts a setting value in a line', async () => {
    const read = await containerAppReader.read(
      fakeAz({ '/authConfigs': auth }).run,
      res,
      show,
    );
    const text = JSON.stringify(
      containerAppReader.summary(res, show, read.extra),
    );
    expect(text).not.toContain('hunter2secret');
    expect(text).not.toContain('sb-orders-dev.servicebus.windows.net');
  });

  it('cleans what it returns: volatile fields out, secrets by name only', async () => {
    const leaky = {
      value: [
        {
          name: 'current',
          properties: {
            platform: { enabled: true },
            identityProviders: {
              azureActiveDirectory: {
                registration: { clientSecret: 'hunter2secret' },
              },
            },
          },
          systemData: { createdAt: '2026-11-01T10:00:00Z' },
          etag: '"1"',
        },
      ],
    };
    const read = await containerAppReader.read(
      fakeAz({ '/authConfigs': leaky }).run,
      res,
      show,
    );
    const text = JSON.stringify(read.extra);
    expect(text).not.toContain('hunter2secret');
    expect(text).toContain(SECRET_NOTE);
    expect(text).not.toContain('systemData');
    expect(text).not.toContain('etag');
  });

  it('a secret-looking image is written as the note, not the value', () => {
    const odd = structuredClone(show) as unknown as {
      properties: { template: { containers: { image: string }[] } };
    };
    odd.properties.template.containers[0].image =
      'https://user:p4ssw0rd@registry.example/app:1';
    const text = JSON.stringify(containerAppReader.summary(res, odd, {}));
    expect(text).not.toContain('p4ssw0rd');
    expect(text).toContain(SECRET_NOTE);
  });

  it('leaves a line out when its fact is missing, and never throws', () => {
    expect(containerAppReader.summary(res, {}, {})).toEqual([]);
    expect(containerAppReader.summary(res, null, { authConfigs: 'x' })).toEqual(
      [],
    );
    expect(
      containerAppReader.summary(
        res,
        { properties: { template: { containers: 'odd', scale: [] } } },
        { authConfigs: [{ properties: null }] },
      ),
    ).toEqual([]);
  });

  it('says none when ingress is turned off', () => {
    const noIngress = {
      properties: { configuration: { ingress: null } },
    };
    expect(containerAppReader.summary(res, noIngress, {})).toEqual([
      { label: 'Ingress', text: 'none' },
    ]);
  });

  it('writes up to <max> replicas when the minimum is missing', () => {
    expect(
      containerAppReader.summary(
        res,
        { properties: { template: { scale: { maxReplicas: 10 } } } },
        {},
      ),
    ).toEqual([{ label: 'Scale', text: 'up to 10 replicas' }]);
  });

  it('keeps the action when requireAuthentication is false (that rule is App Service only)', () => {
    const read = {
      authConfigs: [
        {
          name: 'current',
          properties: {
            globalValidation: {
              requireAuthentication: false,
              unauthenticatedClientAction: 'Return401',
            },
            platform: { enabled: true },
          },
        },
      ],
    };
    expect(lines(read)['Sign-in']).toBe(
      'Easy Auth on, unauthenticated requests → 401',
    );
  });

  it('names the legacy Microsoft account provider', () => {
    const read = {
      authConfigs: [
        {
          name: 'current',
          properties: {
            identityProviders: {
              azureActiveDirectory: {},
              legacyMicrosoftAccount: {},
            },
            platform: { enabled: true },
          },
        },
      ],
    };
    expect(lines(read)['Sign-in']).toBe(
      'Easy Auth on, Entra ID and Microsoft account',
    );
  });
});
