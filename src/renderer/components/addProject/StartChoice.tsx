import { returnFrom } from '../../openAddProject';
import { track } from '../../telemetry';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { parseProjectLink } from '../../../shared/addProject';
import { parseJoinLink, parseRepoJoin } from '../../../shared/brainShare';
import { sameName } from '../../../shared/text';
import { useStore, type Screen } from '../../store';
import { JoinPicture, NewPicture } from '../projectMap/ProjectMap';

/** What a pasted text leads to: in words, and the page it opens. */
type Lead = { said: string; verb: 'Join' | 'Go on'; to: Screen };
type AddScreen = Extract<Screen, { kind: 'add-project' }>;

const organizationOf = (url: string): string =>
  /^https:\/\/([^.]+)\.visualstudio\.com/i.exec(url)?.[1] ??
  url.replace(/\/+$/, '').split('/').pop()!;

/** `signedIn`: the GitHub owners a project here is of, whose sign-in the join uses. */
function leadOf(
  text: string,
  here: AddScreen,
  signedIn: string[],
): Lead | null {
  const link = text.trim();
  const from = here.from && { from: here.from };
  if (/^shellie:/i.test(link)) {
    const azure = parseJoinLink(link);
    const repo = parseRepoJoin(link);
    const where = azure
      ? `${organizationOf(azure.organizationUrl)} on Azure DevOps`
      : repo &&
        `${repo.owner} on ${repo.host === 'github.com' ? 'GitHub' : repo.host}`;
    return where
      ? {
          said: `A project of ${where}.`,
          verb: 'Join',
          to:
            repo?.host === 'github.com' &&
            !signedIn.some((o) => sameName(o, repo.owner))
              ? { ...here, step: 'join', link }
              : { kind: 'brain-join', link, ...from },
        }
      : null;
  }
  const project = parseProjectLink(link);
  if (!project || project === 'other') return null;
  if (project.kind === 'github')
    return {
      said: `A repository of ${project.owner} on GitHub.`,
      verb: 'Go on',
      to: { ...here, step: 'choose', link },
    };
  return {
    said: `A project of ${organizationOf(project.organizationUrl)} on Azure DevOps.`,
    verb: 'Go on',
    to: {
      kind: 'connect',
      from: here.from ?? 'settings',
      provider: 'azure-devops',
      organizationUrl: project.organizationUrl,
    },
  };
}

function Way({
  picture,
  title,
  children,
}: {
  picture: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="card start-way" aria-label={title}>
      <div className="start-way-picture">{picture}</div>
      <div className="start-way-body">
        <h3>{title}</h3>
        {children}
      </div>
    </section>
  );
}

/**
 * The one question adding a project starts with: does the team use Shellie for it already? A link a colleague sent opens
 * the join, a repository's address the list with it looked up. Nothing is the main button until a link is there.
 */
export function StartChoice({ from }: { from?: 'get-started' }) {
  const go = useStore((s) => s.go);
  const screen = useStore((s) => s.screen);
  const id = useId();
  const [text, setText] = useState('');
  const returnTo = returnFrom(screen);
  const here: AddScreen = {
    kind: 'add-project',
    ...(from && { from }),
    ...(!from && returnTo && { returnTo }),
  };
  /** On a page that only shows the question (My work, Home), this is where adding a project begins. */
  const lead = (to: Screen) => {
    if (!from && screen.kind !== 'add-project')
      track('project.addOpened', { from: 'home' });
    go(to);
  };
  const connections = useStore((s) => s.connections);
  const found = leadOf(
    text,
    here,
    connections.flatMap((c) => c.github?.owner ?? []),
  );
  const wrong = text.trim() !== '' && !found;
  const open = (e: FormEvent) => {
    e.preventDefault();
    if (found) lead(found.to);
  };
  return (
    <div className="start-ways">
      <Way picture={<JoinPicture />} title="Yes">
        <p className="muted">
          You get the team’s repositories, settings and what it has learned.
        </p>
        <form className="start-link" onSubmit={open}>
          <input
            className={`field${wrong ? ' is-wrong' : ''}`}
            type="text"
            aria-label="Link from a colleague"
            aria-describedby={id}
            placeholder="Paste the link"
            autoComplete="off"
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button
            type="submit"
            className={found ? 'btn btn-primary' : 'btn'}
            disabled={!found}
          >
            {found?.verb ?? 'Join'}
          </button>
        </form>
        <p
          id={id}
          role="status"
          className={text.trim() ? '' : 'visually-hidden'}
        >
          {found && (
            <>
              <span className="conn-status-ok" aria-hidden="true">
                ✓
              </span>{' '}
              {found.said}
            </>
          )}
          {wrong && (
            <>
              <span className="start-wrong">
                This is not a link Shellie knows.
              </span>{' '}
              Paste a colleague’s link, or a repository’s address.
            </>
          )}
        </p>
        {!text.trim() && (
          <p className="start-no-link">
            <span className="muted">No link?</span>
            <button
              type="button"
              className="btn"
              onClick={() => lead({ ...here, step: 'find' })}
            >
              Find my team’s project
            </button>
          </p>
        )}
      </Way>
      <Way picture={<NewPicture />} title="No, or not yet">
        <p className="muted">
          Pick one repository or several. Shellie makes the project and its
          brain.
        </p>
        <div>
          <button
            type="button"
            className="btn"
            onClick={() => lead({ ...here, step: 'choose' })}
          >
            Choose repositories
          </button>
        </div>
        <p className="muted">You can share it with your team later.</p>
      </Way>
    </div>
  );
}
