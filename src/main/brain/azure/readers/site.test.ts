import { describe, expect, it } from 'vitest';
import { FORBIDDEN, fakeAz, resource } from './fakeAz.testhelper';
import { readerFor } from './index';
import { SETTINGS_NOT_READ, siteReader } from './site';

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

  it('reads auth settings and site config; setting names are never read', async () => {
    const az = fakeAz({
      '/config/authsettingsV2': authV2,
      '/config/web': web,
    });
    const read = await siteReader.read(az.run, res, show);
    expect(az.calls).toEqual([
      `${id}/config/authsettingsV2`,
      `${id}/config/web`,
    ]);
    expect(read.notReadable).toEqual([]);
    expect(siteReader.summary(res, show, read.extra)).toEqual([
      {
        label: 'Sign-in',
        text: 'Easy Auth on, Entra ID, unauthenticated requests → sign-in page',
      },
      { label: 'Runtime', text: 'DOTNETCORE|8.0 (Linux), always on' },
      { label: 'Settings', text: SETTINGS_NOT_READ },
      { label: 'HTTPS', text: 'HTTPS only, minimum TLS 1.2' },
    ]);
  });

  it('never shows setting names or values, even when the config carries them', async () => {
    const withSettings = {
      properties: {
        ...web.properties,
        appSettings: [{ name: 'DB_PASSWORD', value: 'hunter2secret' }],
      },
    };
    const read = await siteReader.read(
      fakeAz({ '/config/authsettingsV2': authV2, '/config/web': withSettings })
        .run,
      res,
      show,
    );
    expect(read.notReadable).toEqual([]);
    expect(siteReader.summary(res, show, read.extra)).toContainEqual({
      label: 'Settings',
      text: 'not read (Azure lists them only together with their values)',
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
    expect(read.notReadable).toEqual(['sign-in', 'runtime']);
    expect(siteReader.summary(res, show, read.extra)).toEqual([
      { label: 'Settings', text: SETTINGS_NOT_READ },
      { label: 'HTTPS', text: 'HTTPS only' },
    ]);
  });

  const runtime = (top: unknown, webProps: Record<string, unknown>) =>
    siteReader
      .summary(res, top, { webConfig: { properties: webProps } })
      .find((l) => l.label === 'Runtime')?.text;

  it('shows a Windows Node app by its node version, not the .NET Framework field', () => {
    expect(
      runtime(
        { kind: 'app', properties: { reserved: false } },
        { netFrameworkVersion: 'v4.0', nodeVersion: '~20', phpVersion: '' },
      ),
    ).toBe('Node ~20 (Windows)');
  });

  it('shows a Flex Consumption function app by its runtime', () => {
    expect(
      runtime(
        {
          kind: 'functionapp,linux',
          properties: {
            functionAppConfig: {
              runtime: { name: 'dotnet-isolated', version: '8.0' },
            },
            reserved: true,
          },
        },
        { linuxFxVersion: '' },
      ),
    ).toBe('dotnet-isolated 8.0 (Linux)');
  });

  it('shows no stack for a Windows site with only netFrameworkVersion', () => {
    expect(
      runtime(
        { kind: 'app', properties: {} },
        { alwaysOn: true, netFrameworkVersion: 'v4.0' },
      ),
    ).toBe('Windows, always on');
  });

  it('says allowed when authentication is not required, whatever the action says', () => {
    const lines = siteReader.summary(res, show, {
      authSettings: {
        properties: {
          globalValidation: {
            requireAuthentication: false,
            unauthenticatedClientAction: 'RedirectToLoginPage',
          },
          identityProviders: { azureActiveDirectory: {} },
          platform: { enabled: true },
        },
      },
    });
    expect(lines[0]).toEqual({
      label: 'Sign-in',
      text: 'Easy Auth on, Entra ID, unauthenticated requests → allowed',
    });
  });

  it('says off when Easy Auth is off', () => {
    const lines = siteReader.summary(res, show, {
      authSettings: { properties: { platform: { enabled: false } } },
    });
    expect(lines[0]).toEqual({ label: 'Sign-in', text: 'off' });
  });

  it('never throws on partial properties', () => {
    expect(siteReader.summary(res, {}, {})).toEqual([
      { label: 'Settings', text: SETTINGS_NOT_READ },
    ]);
  });
});
