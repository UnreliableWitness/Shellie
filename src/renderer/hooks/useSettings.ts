import { useEffect, useState } from 'react';
import type { AppSettings } from '../../shared/usage';
import { api, saveSettings, tryInvoke } from '../api';
import { useStore } from '../store';
import { NO_SUBSCRIBE, useLiveQuery } from './useLiveQuery';

/**
 * The settings, read once and kept up with what `save` stores. `error`: they could not be read, for the page to say in
 * place with `reload`; a save that fails is a notice, and `save` then gives false.
 */
export function useSettings() {
  const notify = useStore((s) => s.notify);
  const [saved, setSaved] = useState<AppSettings | null>(null);
  const { value, error, reload } = useLiveQuery(
    () => api().invoke('settings:get'),
    NO_SUBSCRIBE,
    [],
  );
  useEffect(() => {
    if (value) setSaved(value);
  }, [value]);
  const save = async (
    patch: Parameters<typeof saveSettings>[0],
  ): Promise<boolean> => {
    const next = await tryInvoke(() => saveSettings(patch), notify);
    if (next) setSaved(next);
    return next !== undefined;
  };
  return { saved, error, reload, save };
}
