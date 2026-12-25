import { useRef, useState } from 'react';
import type { RepositorySettings } from '../../../../shared/commandsReview';
import { errorMessage } from '../../../../shared/errors';
import {
  SETTINGS_KEYS,
  type PageSettings,
} from '../../../../shared/projectPages';
import { PAGE_COMMAND_KEYS, PAGE_FIELD } from '../../../../shared/repoConfig';
import { keepUntouched, written } from '../../../../shared/settingsEdit';
import { api } from '../../../api';
import { useStore } from '../../../store';
import { Failed } from '../../ui/LoadState';
import { trackBrain } from '../brainActions';
import { CommandsWaitLine } from './CommandsReviewPanel';
import { LOAD_AGAIN } from './partDraft';
import { SaveRefused } from './SaveRefused';
import {
  draftOfSettings,
  relaySettings,
  sameSettings,
  settingsOfDraft,
  type SettingsDraft,
} from './settingsDraft';
import { SettingsEditor } from './SettingsEditor';
import { useProjectRead } from './useProjectRead';
import {
  settingKeys,
  SettingsBeside,
  SettingsList,
  settingWords,
} from './SettingValue';

const COMMANDS = PAGE_COMMAND_KEYS.map((k) => PAGE_FIELD[k]);
const hasCommands = (s: PageSettings) =>
  COMMANDS.some((k) => s[k] !== undefined);

/** Whether the edit changes a command: only those are accepted by the save. */
const changesCommands = (base: PageSettings | null, next: PageSettings) =>
  COMMANDS.some((k) => written(base?.[k]) !== written(next[k]));

type Props = {
  connectionId: string;
  brainId: string;
  repoId: string;
  name: string;
  /** The view is kept mounted but not shown: nothing is read until it shows again. */
  hidden?: boolean;
};

/**
 * A repository's settings on its card in the Project view: moved here once from its `.shellie.yml`, then edited here.
 * They have a save of their own, apart from the card's facts, since saving a changed command also accepts it on this
 * computer.
 */
export function RepositorySettingsSection(props: Props) {
  // Another repository, another section: no edit or preview is carried over.
  return <Section key={`${props.connectionId} ${props.repoId}`} {...props} />;
}

function Section({ connectionId, brainId, repoId, name, hidden }: Props) {
  const read = () =>
    api().invoke('project:settings', connectionId, repoId, brainId);
  // A box: no settings to show (null) is an answer too. `.shellie.yml` changes outside Shellie: read on focus too.
  const {
    value,
    error: unread,
    reload,
  } = useProjectRead(
    () => read().then((settings) => ({ settings })),
    { brainId, hidden, focus: true },
    [connectionId, repoId],
  );
  // The fields the person is asked to move, as they were read when the preview opened.
  const [preview, setPreview] = useState<PageSettings | null>(null);
  const [edit, setEdit] = useState<{
    base: PageSettings | null;
    draft: SettingsDraft;
  } | null>(null);
  const lastRead = useRef<RepositorySettings | null>(null);
  const [showDifference, setShowDifference] = useState(false);
  const go = useStore((s) => s.go);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (unread && !value)
    return (
      <Failed
        what={`The settings of ${name} could not be read.`}
        onRetry={reload}
      />
    );
  // A page that cannot be read while the person edits: what they typed stays, over the last settings read.
  const last = lastRead.current;
  if (value?.settings) lastRead.current = value.settings;
  const settings = value?.settings ?? (edit || preview ? last : null);
  if (!settings) return null;
  const { page, file, differs, here } = settings;

  const notRead = `${name}'s page in the project could not be read.`;
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const said = (
    action: 'project-settings-move' | 'project-settings-save',
    r: { ok: true } | { ok: false; reason: string },
  ) => {
    trackBrain(action, { outcome: r.ok ? 'done' : 'refused' });
    if (!r.ok) setError(r.reason);
    reload();
    return r.ok;
  };
  /** A move or a save: what it answered is said, and `done` runs when it went through. */
  const submit = (
    action: 'project-settings-move' | 'project-settings-save',
    call: () => Promise<{ ok: true } | { ok: false; reason: string }>,
    done: () => void,
  ) =>
    run(async () => {
      if (said(action, await call())) done();
    });
  const move = (seen: PageSettings) =>
    submit(
      'project-settings-move',
      () => api().invoke('project:moveSettings', connectionId, repoId, seen),
      () => setPreview(null),
    );
  /** After a refused move: the file is read anew, and only then can it be moved. */
  const lookAgain = () =>
    run(async () => {
      const now = await read();
      if (!now) throw new Error(notRead);
      setPreview(
        !now.page && now.file.state === 'found' ? now.file.settings : null,
      );
      reload();
    });

  const typed = edit && settingsOfDraft(edit.draft);
  // Blank entries the draft drops are not the person's change.
  const parsed = typed?.ok
    ? { ...typed, settings: keepUntouched(edit!.base, typed.settings) }
    : typed;
  const save = (base: PageSettings | null, next: PageSettings) =>
    submit(
      'project-settings-save',
      () =>
        api().invoke('project:saveSettings', connectionId, repoId, base, next),
      () => setEdit(null),
    );
  /** After a colleague's change: the person's changes laid over the page as it is now. */
  const loadAgain = () =>
    run(async () => {
      const now = await read();
      if (!edit || !parsed?.ok) return;
      if (!now) throw new Error(notRead);
      setEdit({
        base: now.page,
        draft: draftOfSettings(
          relaySettings(edit.base, parsed.settings, now.page),
        ),
      });
      reload();
    });

  // The file's settings when they can be moved into the project; else null.
  const movable =
    page === null &&
    file.state === 'found' &&
    settingKeys(file.settings).length > 0
      ? file.settings
      : null;
  const startEdit = () => {
    setError(null);
    setEdit({ base: page, draft: draftOfSettings(page) });
  };

  return (
    <section className="project-settings" aria-label={`Settings of ${name}`}>
      <h4>Settings</h4>
      <CommandsWaitLine repoId={repoId} brainId={brainId} hidden={hidden} />

      {edit ? (
        <>
          <SettingsEditor
            draft={edit.draft}
            start={edit.base}
            onChange={(draft) => setEdit({ ...edit, draft })}
          />
          {parsed?.ok && changesCommands(edit.base, parsed.settings) && (
            <p className="muted small">
              Saving also accepts the commands you changed here on this
              computer. Colleagues are asked on theirs.
            </p>
          )}
          {parsed && !parsed.ok && (
            <p className="brain-error small" role="alert">
              {parsed.problem}
            </p>
          )}
          <div className="actions actions-start">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={
                busy || !parsed?.ok || sameSettings(edit.base, parsed.settings)
              }
              onClick={() =>
                parsed?.ok && void save(edit.base, parsed.settings)
              }
            >
              Save settings
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => {
                setEdit(null);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
          {error && (
            <SaveRefused
              text={error}
              onLoadAgain={
                LOAD_AGAIN.test(error) || error === notRead
                  ? () => void loadAgain()
                  : undefined
              }
            />
          )}
        </>
      ) : preview ? (
        <MovePreview
          name={name}
          settings={preview}
          busy={busy}
          error={error}
          onMove={() => void move(preview)}
          onLookAgain={() => void lookAgain()}
          onCancel={() => {
            setPreview(null);
            setError(null);
          }}
        />
      ) : (
        <>
          {page ? (
            <SettingsList settings={page} />
          ) : (
            <NoPageSettings name={name} file={file} />
          )}
          <div className="actions actions-start">
            {movable && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setError(null);
                  setPreview(movable);
                }}
              >
                Move .shellie.yml into the project
              </button>
            )}
            {(page || (file.state !== 'broken' && !movable)) && (
              <button type="button" className="btn btn-sm" onClick={startEdit}>
                {page ? 'Edit settings' : 'Add settings'}
              </button>
            )}
          </div>
          {error && <SaveRefused text={error} />}
        </>
      )}

      {here.length > 0 && (
        <p className="muted small">
          This computer has its own{' '}
          {here.map((k) => settingWords(k).toLowerCase()).join(', ')}.{' '}
          <button
            type="button"
            className="link"
            onClick={() => go({ kind: 'settings', scope: 'repo', repoId })}
          >
            Open this computer&rsquo;s settings
          </button>
        </p>
      )}
      {page && file.state !== 'none' && (
        <p className="muted small">
          Shellie no longer reads .shellie.yml in {name}. You can delete it in a
          pull request.
        </p>
      )}
      {page && file.state === 'found' && differs.length > 0 && (
        <div className="small">
          <div className="setup-line-fix">
            <span>
              The repository&rsquo;s .shellie.yml differs from the project
            </span>
            <button
              type="button"
              className="btn btn-sm"
              aria-expanded={showDifference}
              onClick={() => setShowDifference((v) => !v)}
            >
              {showDifference ? 'Hide the difference' : 'Show the difference'}
            </button>
          </div>
          {showDifference && (
            <SettingsBeside
              keys={differs}
              sides={[
                { title: 'In .shellie.yml', settings: file.settings },
                { title: 'In the project', settings: page },
              ]}
            />
          )}
        </div>
      )}
    </section>
  );
}

/** What a repository without settings on its page reads now. */
function NoPageSettings({
  name,
  file,
}: {
  name: string;
  file: RepositorySettings['file'];
}) {
  if (file.state === 'broken')
    return (
      <p className="brain-error small">
        .shellie.yml in {name} cannot be moved into the project: {file.error}
      </p>
    );
  return (
    <p className="muted small">
      {file.state === 'none'
        ? `${name} uses Shellie’s defaults.`
        : settingKeys(file.settings).length > 0
          ? `Shellie reads .shellie.yml in ${name}.`
          : `.shellie.yml in ${name} sets nothing to move.`}
    </p>
  );
}

/** What the move writes, whole, before the person says yes; and what it leaves to Shellie's defaults. */
function MovePreview({
  name,
  settings,
  busy,
  error,
  onMove,
  onLookAgain,
  onCancel,
}: {
  name: string;
  settings: PageSettings;
  busy: boolean;
  error: string | null;
  onMove: () => void;
  onLookAgain: () => void;
  onCancel: () => void;
}) {
  const left = SETTINGS_KEYS.filter((k) => settings[k] === undefined);
  return (
    <div
      className="project-review"
      role="group"
      aria-label={`Move .shellie.yml of ${name}`}
    >
      <p className="small">
        These settings go to {name}&rsquo;s page in the project. Shellie then
        reads them there, for everyone.
      </p>
      <SettingsList settings={settings} />
      {left.length > 0 && (
        <p className="muted small">
          Not in the file, so not written:{' '}
          {left.map((k) => settingWords(k).toLowerCase()).join(', ')}.
        </p>
      )}
      {hasCommands(settings) && (
        <p className="muted small">
          This also accepts these commands on this computer.
        </p>
      )}
      {error && (
        <p className="brain-error small" role="alert">
          {error}
        </p>
      )}
      <div className="actions actions-start">
        {error ? (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={onLookAgain}
          >
            Look again
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy}
            onClick={onMove}
          >
            Move into the project
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
