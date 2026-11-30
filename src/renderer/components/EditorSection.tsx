// src/renderer/components/EditorSection.tsx
import { Failed, Loading } from './ui/LoadState';
import { useEffect, useState } from 'react';
import type { EditorChoice, EditorId, EditorPrefs } from '../../shared/editors';
import { api, saveSettings, tryInvoke } from '../api';
import { useStore } from '../store';
import { SettingRow, SettingsCategory } from './settings/SettingRow';

/** Settings > Editor: the default editor ("Automatic" picks from the project); each repo's own is under Repository › Editor. */
export function EditorSection() {
  const notify = useStore((s) => s.notify);
  const [choices, setChoices] = useState<EditorChoice[] | null>(null);
  const [prefs, setPrefs] = useState<EditorPrefs | null>(null);

  const [failed, setFailed] = useState(false);
  // A failure shows in place (with Try again), not as a notice.
  const load = async (refresh: boolean) => {
    setFailed(false);
    // Each read on its own: a failed settings read keeps the editors that were found.
    const [c, s] = await Promise.allSettled([
      api().invoke('editor:installed', refresh),
      api().invoke('settings:get'),
    ]);
    if (c.status === 'fulfilled') setChoices(c.value);
    if (s.status === 'fulfilled') setPrefs(s.value.editor);
    if (c.status === 'rejected' || s.status === 'rejected') setFailed(true);
  };
  // Detection runs again whenever Settings opens, so a just-installed editor shows up.
  useEffect(() => {
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once
  }, []);

  const save = async (change: (p: EditorPrefs) => EditorPrefs) => {
    const saved = await tryInvoke(
      () => saveSettings((fresh) => ({ editor: change(fresh.editor) })),
      notify,
    );
    if (saved) setPrefs(saved.editor);
  };
  const value = (id: EditorId | null) => id ?? '';
  const parse = (v: string): EditorId | null =>
    v === '' ? null : (v as EditorId);

  return (
    <SettingsCategory
      id="editor"
      title="Editor"
      commands={
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => void load(true)}
        >
          Look again
        </button>
      }
    >
      <SettingRow
        id="user-editor-default"
        category="Editor"
        title="Default editor"
        description="Automatic opens Visual Studio for a repo with a .sln or .csproj when it is installed, else VS Code."
        keywords={['VS Code', 'Visual Studio', 'Look again', 'Automatic']}
        modified={(prefs?.default ?? null) !== null}
        onReset={() => void save((p) => ({ ...p, default: null }))}
      >
        {choices && choices.length === 0 && (
          <p className="muted">
            No editor found. Install VS Code (with `code` on PATH) or Visual
            Studio, then choose Look again.
          </p>
        )}
        {choices && prefs ? (
          <select
            className="field"
            aria-label="Default editor"
            value={value(prefs.default)}
            onChange={(e) => {
              // Read the value now: the controlled select resets before save's callback runs.
              const editor = parse(e.target.value);
              void save((p) => ({ ...p, default: editor }));
            }}
          >
            <option value="">Automatic</option>
            {choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        ) : null}
        {choices && prefs && failed && (
          <Failed
            what="The editors could not be looked for again."
            onRetry={() => void load(true)}
          />
        )}
        {choices && prefs ? null : failed ? (
          <Failed
            what="The editors could not be found."
            onRetry={() => void load(true)}
          />
        ) : (
          <Loading text="Looking for editors…" />
        )}
      </SettingRow>
    </SettingsCategory>
  );
}
