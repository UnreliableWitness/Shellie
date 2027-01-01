import { saveSettings } from '../../api';

/**
 * Which project Set up is at work on, so the app opens on it again when it was closed meanwhile; null once the person
 * left it on purpose. A settings file that cannot be written only costs that.
 */
export function rememberSetUp(connectionId: string | null): void {
  void saveSettings((f) => {
    const { settingUp: _was, ...rest } = f.onboarding;
    return {
      onboarding: {
        ...rest,
        ...(connectionId && { settingUp: connectionId }),
      },
    };
  }).catch(() => undefined);
}
