import { useState } from 'react';
import { errorMessage } from '../../../../shared/errors';
import {
  localFilesWords,
  workWords,
  type RemovalCheck,
} from '../../../../shared/workAtRisk';
import type { Repo } from '../../../../shared/types';
import { api, tryInvoke } from '../../../api';
import {
  SettingRow,
  SettingsCategory,
} from '../../../components/settings/SettingRow';
import { ConfirmBar } from '../../../components/ui/ConfirmBar';
import { useStore } from '../../../store';

/**
 * Remove repository. Main says first what the removal does: an own folder is only forgotten; Shellie's own copy (a
 * fetched repository) is deleted, so the question names the work in it that is not pushed. Open tasks, or a terminal
 * or task working in the copy, refuse it in place.
 */
export function DangerCategory({ repo, title }: { repo: Repo; title: string }) {
  const notify = useStore((s) => s.notify);
  // null: no question open; 'reading': main is reading what the removal would lose.
  const [check, setCheck] = useState<RemovalCheck | 'reading' | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const ask = () => {
    setRefusal(null);
    setCheck('reading');
    void api()
      .invoke('repos:removeCheck', repo.id)
      .then(
        (c) => {
          if (c.refusal) {
            setCheck(null);
            setRefusal(c.refusal);
          } else setCheck(c);
        },
        (e: unknown) => {
          setCheck(null);
          setRefusal(errorMessage(e));
        },
      );
  };

  const remove = async () => {
    if (check === null || check === 'reading') return;
    setBusy(true);
    // The store follows the repos:changed broadcast; a refusal shows as a notice.
    await tryInvoke(
      () =>
        check.deletesFolder
          ? api().invoke('repos:remove', repo.id, {
              deleteFolder: true,
              seen: check.seen,
            })
          : api().invoke('repos:remove', repo.id),
      notify,
    );
    setBusy(false);
    setCheck(null);
  };

  // While main reads, the question goes by the record; main's answer decides.
  const deletes = check === 'reading' ? repo.managed : !!check?.deletesFolder;
  const work =
    check !== null && check !== 'reading'
      ? [
          ...workWords(check.work, 'remove'),
          localFilesWords(check.localFiles),
        ].filter((w) => w !== null)
      : [];
  const said =
    check !== null && check !== 'reading'
      ? check.unfinished
        ? 'Part of it is already deleted: an earlier removal stopped half way.'
        : check.unreadable
          ? 'Shellie could not check what is in it.'
          : null
      : null;

  return (
    <SettingsCategory id="repo-danger" title={title}>
      <SettingRow
        id="repo-danger-remove"
        scope="repo"
        category="Danger zone"
        title="Remove repository"
        description={
          repo.managed
            ? 'Shellie forgets this repo and deletes its own copy of it.'
            : 'Shellie forgets this repo; the folder and its files stay.'
        }
        keywords={['delete', 'remove from Shellie']}
      >
        {check !== null ? (
          <ConfirmBar
            message={
              deletes
                ? `Remove ${repo.name} and delete Shellie’s copy of it?`
                : `Remove ${repo.name} from Shellie?`
            }
            details={
              deletes ? (
                <>
                  Your work that is not pushed is lost.
                  {said && ` ${said}`}
                  {work.length > 0 && (
                    <ul>
                      {work.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  )}
                </>
              ) : check === 'reading' ? undefined : (
                'The folder and its files stay on disk.'
              )
            }
            confirmLabel="Remove"
            busy={busy}
            confirmDisabled={check === 'reading'}
            onConfirm={() => void remove()}
            onCancel={() => setCheck(null)}
          />
        ) : (
          <>
            <button type="button" className="btn" onClick={ask}>
              Remove repository
            </button>
            {refusal && (
              <p className="small conn-status-bad" role="alert">
                {refusal}
              </p>
            )}
          </>
        )}
      </SettingRow>
    </SettingsCategory>
  );
}
