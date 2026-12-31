import { useEffect, useState } from 'react';
import { parse as parseYaml } from 'yaml';
import type { CommandsReview } from '../../../shared/commandsReview';
import { errorMessage } from '../../../shared/errors';
import type { RepoInspection } from '../../../shared/repoInspection';
import { pageSettingsOfYml } from '../../../shared/shellieYml';
import { addToProject } from '../../addToProject';
import { api } from '../../api';
import { useStore } from '../../store';
import { trackBrain } from '../brain/brainActions';

const LOCKFILE = {
  npm: 'package-lock.json',
  pnpm: 'pnpm-lock.yaml',
  yarn: 'yarn.lock',
};

/** Why Shellie proposes these: the repository says so itself, or a file that is there. */
function because(i: RepoInspection | null): string | null {
  if (!i) return null;
  if (i.facts.existing !== null) return 'as its own .shellie.yml says';
  const seen = i.facts.lockfile
    ? LOCKFILE[i.facts.lockfile]
    : i.facts.dotnet[0];
  if (!seen) return null;
  return i.facts.lockfile ? `because there is a ${seen}` : `because of ${seen}`;
}

/**
 * What a repository just downloaded would run on this computer, before anything of it runs: Use this accepts it here and
 * writes it in the project's brain. Nothing, and `onSettled`, when it runs nothing.
 */
export function CommandsCard({
  repoId,
  connectionId,
  brainId,
  onSettled,
}: {
  repoId: string;
  connectionId: string;
  /** Null when the brain was not made: the yes then counts on this computer only. */
  brainId: string | null;
  onSettled: () => void;
}) {
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);
  const folder = useStore((s) => s.repos.find((r) => r.id === repoId)?.path);
  const [got, setGot] = useState<{
    review: CommandsReview;
    inspection: RepoInspection | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [look, setLook] = useState(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const review = await api().invoke('project:commands', repoId);
        if (!live) return;
        if (!review) return onSettled();
        const inspection = folder
          ? await api()
              .invoke('repos:inspect', folder)
              .catch(() => null)
          : null;
        if (live) setGot({ review, inspection });
      } catch (e) {
        if (live) setError(errorMessage(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [repoId, folder, look, onSettled]);

  const accept = async () => {
    if (!got) return;
    const { review, inspection } = got;
    setBusy(true);
    setError(null);
    try {
      const r = await api().invoke(
        'project:acceptCommands',
        repoId,
        review.next,
        review.packages,
      );
      trackBrain('project-commands-accept', {
        outcome: r.ok ? 'done' : 'refused',
      });
      if (!r.ok) return setError(r.reason);
      if (brainId && inspection) {
        const proposed = inspection.proposal
          ? pageSettingsOfYml(parseYaml(inspection.proposal))
          : null;
        const why = await addToProject({
          brainId,
          connectionId,
          repoId,
          role: 'work',
          settings: inspection.proposal ? proposed && { proposed } : 'file',
        });
        if (why)
          notify(
            'warn',
            `${review.name} starts with these commands on this computer, but they are not in the project's brain. ${why}`,
          );
      }
      onSettled();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (!got && !error) return null;
  const why = because(got?.inspection ?? null);
  const setup = got?.review.next.setup ?? [];
  const packages = got?.review.next.apm || [];
  const run = Object.entries(got?.review.next.run ?? {});
  return (
    <div className="home-card" role="region" aria-label="Commands">
      {got && (
        <>
          <span className="home-card-title">
            {setup.length > 0
              ? `Each task in ${got.review.name} starts with:`
              : `${got.review.name} has commands of its own:`}
          </span>
          <ul className="repo-commands">
            {setup.map((c, i) => (
              <li key={i}>
                <code>{c}</code>
              </li>
            ))}
            {run.map(([name, c]) => (
              <li key={name}>
                <span className="muted small">{name}</span> <code>{c}</code>
              </li>
            ))}
            {packages.map((c) => (
              <li key={c}>
                <span className="muted small">agent package</span>{' '}
                <code>{c}</code>
              </li>
            ))}
          </ul>
          {why && <span className="muted small">{why}</span>}
          {got.review.packages && (
            <span className="small">
              Tasks then also install the agent packages in its apm.yml.
            </span>
          )}
          <span className="muted small">
            Nothing of it runs on this computer before you say yes.
          </span>
        </>
      )}
      {error && (
        <span className="conn-status-bad small" role="alert">
          {error}
        </span>
      )}
      <span className="project-links">
        {error ? (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setError(null);
              setGot(null);
              setLook(look + 1);
            }}
          >
            Look again
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy}
            onClick={() => void accept()}
          >
            Use this
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() => go({ kind: 'settings', scope: 'repo', repoId })}
        >
          Change…
        </button>
      </span>
    </div>
  );
}
