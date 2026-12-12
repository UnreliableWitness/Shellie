import { describe, expect, it } from 'vitest';
import { FORBIDDEN, fakeAz, resource } from './fakeAz';
import { readerFor } from './index';
import { siteReader } from './site';

// Hand-written from Azure's documented shapes (Web Apps - Get, Get Auth Settings V2 Without Secrets, Get
// Configuration): no App Service has been read for real on this project yet.
const id =
  '/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-orders-dev/providers/Microsoft.Web/sites/app-orders-web';
const res = resource(id, 'Microsoft.Web/sites');
const show = {
  id,
  identity: null,
  kind: 'app,linux',
  properties: { httpsOnly: true, reserved: true, siteConfig: {} },
};
const authV2 = {
  name: 'authsettingsV2',
  properties: {
    globalValidation: {
      redirectToProvider: 'azureactivedirectory',
      requireAuthentication: true,
      unauthenticatedClientAction: 'RedirectToLoginPage',
    },
    identityProviders: {
      azureActiveDirectory: { enabled: true, registration: { clientId: 'x' } },
      google: { enabled: false },
    },
    platform: { enabled: true, runtimeVersion: '~1' },
  },
};
const web = {
  name: 'web',
  properties: {
    alwaysOn: true,
    appSettings: null,
    linuxFxVersion: 'DOTNETCORE|8.0',
    minTlsVersion: '1.2',
    netFrameworkVersion: 'v4.0',
  },
};

describe('site reader', () => {
  it('is found for App Service and Functions alike', () => {
    expect(readerFor('Microsoft.Web/sites')).toBe(siteReader);
  });

  it('reads auth settings and site config; setting names are not readable with GET', async () => {
    const az = fakeAz({
      '/config/authsettingsV2': authV2,
      '/config/web': web,
    });
    const read = await siteReader.read(az.run, res, show);
    expect(az.calls).toEqual([
      `${id}/config/authsettingsV2`,
      `${id}/config/web`,
    ]);
    expect(read.notReadable).toEqual(['settings']);
    expect(siteReader.summary(res, show, read.extra)).toEqual([
      {
        label: 'Sign-in',
        text: 'Easy Auth on, Entra ID, unauthenticated requests → sign-in page',
      },
      { label: 'Runtime', text: 'DOTNETCORE|8.0 (Linux), always on' },
      { label: 'HTTPS', text: 'HTTPS only, minimum TLS 1.2' },
    ]);
  });

  it('gives setting names when the config carries them', async () => {
    const withSettings = {
      properties: {
        ...web.properties,
        appSettings: [
          { name: 'ORDERS_API', value: 'https://orders.example' },
          { name: 'DB_PASSWORD', value: 'hunter2secret' },
        ],
      },
    };
    const read = await siteReader.read(
      fakeAz({ '/config/authsettingsV2': authV2, '/config/web': withSettings })
        .run,
      res,
      show,
    );
    expect(read.notReadable).toEqual([]);
    const lines = siteReader.summary(res, show, read.extra);
    expect(lines).toContainEqual({
      label: 'Settings',
      text: 'ORDERS_API, DB_PASSWORD',
    });
    expect(JSON.stringify(read.extra)).not.toContain('hunter2secret');
  });

  it('carries on when sign-in and config are forbidden', async () => {
    const read = await siteReader.read(
      fakeAz({ '/config/authsettingsV2': FORBIDDEN, '/config/web': FORBIDDEN })
        .run,
      res,
      show,
    );
    expect(read.notReadable).toEqual(['sign-in', 'runtime', 'settings']);
    expect(siteReader.summary(res, show, read.extra)).toEqual([
      { label: 'HTTPS', text: 'HTTPS only' },
    ]);
  });

  it('says off when Easy Auth is off', () => {
    const lines = siteReader.summary(res, show, {
      authSettings: { properties: { platform: { enabled: false } } },
    });
    expect(lines[0]).toEqual({ label: 'Sign-in', text: 'off' });
  });

  it('never throws on partial properties', () => {
    expect(siteReader.summary(res, {}, {})).toEqual([]);
  });
});
