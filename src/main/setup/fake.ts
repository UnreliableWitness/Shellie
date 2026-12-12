import type { SetupCheckId, SetupFix, SetupWay } from '../../shared/setup';
import type { Platform } from '../platform/Platform';

/**
 * Hand checks of the fix flow, dev only (`SHELLIE_SETUP_FAKE=1`, ignored in a packaged app): every way runs a
 * harmless stand-in instead of an install or a sign-in, and `SHELLIE_SETUP_FAKE_FAIL=<check id>` makes that check's
 * stand-in fail. Nothing gets installed, so a stand-in that exits 0 marks its line ok instead of probing it again.
 */
export type SetupFake = {
  commandLine(way: SetupWay, checkId: SetupCheckId): string;
};

export function setupFake(o: {
  packaged: boolean;
  env: NodeJS.ProcessEnv;
  platform: Pick<Platform, 'setupStandIn'>;
}): SetupFake | null {
  if (o.packaged || o.env.SHELLIE_SETUP_FAKE !== '1') return null;
  return {
    commandLine: (way, checkId) =>
      o.platform.setupStandIn(
        `Shellie setup stand-in: ${way.id} for ${checkId}`,
        o.env.SHELLIE_SETUP_FAKE_FAIL === checkId,
      ),
  };
}

/** The fixes with every way's command line replaced by its stand-in. */
export const fakeFixes = (fixes: SetupFix[], fake: SetupFake): SetupFix[] =>
  fixes.map((f) => ({
    ...f,
    ways: f.ways.map((w) => ({
      ...w,
      commandLine: fake.commandLine(w, f.checkId),
    })),
    ...(f.thenSignIn
      ? {
          thenSignIn: {
            ...f.thenSignIn,
            commandLine: fake.commandLine(f.thenSignIn, f.checkId),
          },
        }
      : {}),
  }));
