import { saveSettings } from '../../api';

/**
 * Where Set up of a project stands: `open`, so the app opens on it again when it was closed meanwhile; `left` half way
 * on purpose, so the project's Home and My work lead back to it; or `done`. Another one that was open is left. A
 * settings file that cannot be written only costs that.
 */
export function rememberSetUp(
  connectionId: string,
  stands: 'open' | 'left' | 'done',
): void {
  void saveSettings((f) => {
    const { settingUp: was, setUpLeft = [], ...rest } = f.onboarding;
    const other = was && was !== connectionId ? was : null;
    const left = [
      ...new Set([
        ...setUpLeft,
        ...(other && stands === 'open' ? [other] : []),
      ]),
    ].filter((id) => id !== connectionId);
    if (stands === 'left') left.push(connectionId);
    const open = stands === 'open' ? connectionId : other;
    return {
      onboarding: {
        ...rest,
        ...(open && { settingUp: open }),
        ...(left.length > 0 && { setUpLeft: left }),
      },
    };
  }).catch(() => undefined);
}
