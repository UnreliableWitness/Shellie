import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { parse as parseYaml } from 'yaml';
import type {
  CommandsReview,
  ShownCommands,
} from '../../../shared/commandsReview';
import { errorMessage } from '../../../shared/errors';
import type { RepositoryRole } from '../../../shared/projectPages';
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
  return seen ? `because of ${seen}` : null;
}

/** One line per command, with what it is when it is not part of the setup. */
function linesOf(c: ShownCommands): { kind: string | null; text: string }[] {
  return [
    ...(c.setup ?? []).map((text) => ({ kind: null, text })),
    ...Object.entries(c.run ?? {}).map(([kind, text]) => ({ kind, text })),
    ...(c.apm || []).map((text) => ({ kind: 'agent package', text })),
  ];
}

type Item = {
  repoId: string;
  connectionId: string;
  /** What the team does with it, for a brain that has no page of it yet; `work` unless said. */
  role?: RepositoryRole;
};
type Got = {
  review: CommandsReview;
  inspection: RepoInspection | null;
  /** Why the last yes did not count. */
  refused: string | null;
};
/** `null`: nothing waits for a yes, or it was answered. */
type Look = Got | { failed: string } | null;

async function lookAt(repoId: string): Promise<Got | null> {
  const review = await api().invoke('project:commands', repoId);
  if (!review) return null;
  const folder = useStore.getState().repos.find((r) => r.id === repoId)?.path;
  const inspection = folder
    ? await api()
        .invoke('repos:inspect', folder)
        .catch(() => null)
    : null;
  return { review, inspection, refused: null };
}

/**
 * What the repositories just downloaded would run on this computer, before anything of it runs: one yes accepts here
 * exactly what is shown, and writes it in the project's brain. A repository that arrives later adds its lines and
 * asks anew. Not there when nothing waits; `onSettled` says so for each repository, and after each answer.
 */
export function CommandsCard({
  repositories,
  brainId,
  onSettled,
  onAsks,
  onAccepted,
}: {
  repositories: Item[];
  /** Null when the brain was not made: the yes then counts on this computer only. */
  brainId: string | null;
  onSettled: (repoId: string) => void;
  /** Whether it asks something now. */
  onAsks?: (asks: boolean) => void;
  onAccepted?: (repoId: string, commands: ShownCommands) => void;
}) {
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);
  const [looks, setLooks] = useState<Record<string, Look>>({});
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  const asked = useRef(new Set<string>());
  const tell = useRef({ onSettled, onAsks, onAccepted });
  tell.current = { onSettled, onAsks, onAccepted };

  const show = (repoId: string, look: Look) => {
    if (!live.current) return;
    setLooks((now) => ({ ...now, [repoId]: look }));
    if (!look) tell.current.onSettled(repoId);
  };
  const look = async (repoId: string, refused: string | null = null) => {
    try {
      const got = await lookAt(repoId);
      show(repoId, got && { ...got, refused });
    } catch (e) {
      show(repoId, { failed: errorMessage(e) });
    }
  };
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const ids = repositories.map((r) => r.repoId).join('\n');
  const lookNow = useRef(look);
  lookNow.current = look;
  useEffect(() => {
    for (const id of ids ? ids.split('\n') : []) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      void lookNow.current(id);
    }
  }, [ids]);

  const accept = async (
    { repoId, connectionId, role = 'work' }: Item,
    got: Got,
  ) => {
    const { review, inspection } = got;
    const r = await api().invoke(
      'project:acceptCommands',
      repoId,
      review.next,
      review.packages,
    );
    trackBrain('project-commands-accept', {
      outcome: r.ok ? 'done' : 'refused',
    });
    // What it says now is shown, and needs a yes of its own.
    if (!r.ok) return look(repoId, r.reason);
    tell.current.onAccepted?.(repoId, review.next);
    if (brainId && inspection) {
      const proposed = inspection.proposal
        ? pageSettingsOfYml(parseYaml(inspection.proposal))
        : null;
      const why = await addToProject({
        brainId,
        connectionId,
        repoId,
        role,
        settings: inspection.proposal ? proposed && { proposed } : 'file',
      });
      if (why)
        notify(
          'warn',
          `${review.name} starts with these commands on this computer, but they are not in the project's brain. ${why}`,
        );
    }
    show(repoId, null);
  };

  const open = repositories.flatMap((item) => {
    const l = looks[item.repoId];
    return l ? [{ item, look: l }] : [];
  });
  const asks = open.length > 0;
  // Before it is painted: what the page says above it changes with it.
  useLayoutEffect(() => tell.current.onAsks?.(asks), [asks]);

  const yes = async () => {
    setBusy(true);
    // One after the other: each writes in the same brain.
    for (const o of open) {
      const got = o.look;
      if ('failed' in got) continue;
      await accept(o.item, got).catch((e: unknown) =>
        show(o.item.repoId, { ...got, refused: errorMessage(e) }),
      );
    }
    if (live.current) setBusy(false);
  };

  if (!asks) return null;
  const shown = open.flatMap(({ item, look: l }) =>
    'failed' in l ? [] : [{ item, got: l }],
  );
  const setsUp = shown.some((s) => (s.got.review.next.setup ?? []).length > 0);
  const packages = shown.filter((s) => s.got.review.packages);
  return (
    <section className="card set-up-box set-up-ask" aria-label="Commands">
      <div>
        <h2>
          {shown.length === 0
            ? 'Shellie could not read what a task would run'
            : setsUp
              ? 'May every task start with these commands?'
              : 'May a task run these commands?'}
        </h2>
        {shown.length > 0 && (
          <p className="muted">
            {setsUp && 'They install the packages your code needs. '}
            They don’t run until you say yes.
          </p>
        )}
      </div>
      <dl className="commands-list">
        {open.map(({ item, look: l }) => {
          const name =
            'failed' in l
              ? (useStore.getState().repos.find((r) => r.id === item.repoId)
                  ?.name ?? 'A repository')
              : l.review.name;
          const why = 'failed' in l ? null : because(l.inspection);
          const wrong = 'failed' in l ? l.failed : l.refused;
          return (
            <div key={item.repoId}>
              <dt>{name}</dt>
              <dd>
                {'failed' in l ? null : (
                  <ul className="repo-commands">
                    {linesOf(l.review.next).map((c, i) => (
                      <li key={i}>
                        {c.kind && (
                          <span className="muted small">{c.kind} </span>
                        )}
                        <code>{c.text}</code>
                      </li>
                    ))}
                  </ul>
                )}
                {why && <span className="muted">{why}</span>}
                {wrong && (
                  <span className="conn-status-bad" role="alert">
                    {wrong}
                  </span>
                )}
              </dd>
              <span className="commands-change">
                {'failed' in l && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void look(item.repoId)}
                  >
                    Look again
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  aria-label={`Change ${name}`}
                  onClick={() =>
                    go({
                      kind: 'settings',
                      scope: 'repo',
                      repoId: item.repoId,
                    })
                  }
                >
                  Change
                </button>
              </span>
            </div>
          );
        })}
      </dl>
      {packages.length > 0 && (
        <p>
          {packages.map((s) => s.got.review.name).join(' and ')} also{' '}
          {packages.length === 1 ? 'installs' : 'install'} the agent packages in
          its apm.yml.
        </p>
      )}
      <div className="set-up-buttons">
        {shown.length > 0 && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void yes()}
          >
            {busy ? 'Saving…' : 'Yes, use these'}
          </button>
        )}
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => {
            for (const o of open) show(o.item.repoId, null);
          }}
        >
          Not now
        </button>
      </div>
    </section>
  );
}
