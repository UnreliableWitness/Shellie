import type { ShellieApi } from '../shared/ipc';
import type { AppSettings } from '../shared/usage';
import { errorMessage } from '../shared/errors';

export function api(): ShellieApi {
  if (!window.shellie)
    throw new Error('window.shellie is not available: preload did not run');
  return window.shellie;
}

let settingsSaved: ((settings: AppSettings) => void) | null = null;
/** The store keeps its copy of the settings current through this. */
export function onSettingsSaved(listener: (settings: AppSettings) => void) {
  settingsSaved = listener;
}

/**
 * Saves a change to the settings on top of a fresh read, so a save from
 * another section is not overwritten.
 */
export function saveSettings(patch: SettingsPatch): Promise<AppSettings> {
  // One at a time: leaving a field and pressing a box save together, and each must start from what the other saved.
  const saved = lastSave.then(() => save(patch));
  lastSave = saved.catch(() => undefined);
  return saved;
}
let lastSave: Promise<unknown> = Promise.resolve();
type SettingsPatch =
  | Partial<AppSettings>
  | ((fresh: AppSettings) => Partial<AppSettings>);

async function save(patch: SettingsPatch): Promise<AppSettings> {
  const fresh = await api().invoke('settings:get');
  const saved = await api().invoke('settings:save', {
    ...fresh,
    ...(typeof patch === 'function' ? patch(fresh) : patch),
  });
  settingsSaved?.(saved);
  return saved;
}

/**
 * Runs an IPC call and turns a rejection into a notice instead of an unhandled error. With `what` (plain words:
 * "The page could not be saved."), the notice says that and keeps the raw text behind Details.
 */
export async function tryInvoke<T>(
  run: () => Promise<T>,
  notify: (
    level: 'error',
    message: string,
    action?: undefined,
    details?: string,
  ) => void,
  what?: string,
): Promise<T | undefined> {
  try {
    return await run();
  } catch (e) {
    if (what) notify('error', what, undefined, errorMessage(e));
    else notify('error', errorMessage(e));
    return undefined;
  }
}
