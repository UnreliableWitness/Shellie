import { useState, type ReactNode } from 'react';
import { errorMessage } from '../../../../shared/errors';
import { isUnderWay, type FetchState } from '../../../../shared/projectFetch';
import { KNOWN_TOOLS } from '../../../../shared/projectNeeds';
import { repositoryDisplayName } from '../../../../shared/projectPages';
import type { ReportFix, ReportLine } from '../../../../shared/projectReport';
import { plural } from '../../../../shared/text';
import { visibleText } from '../../../../shared/visibleText';
import { api } from '../../../api';
import { useStore } from '../../../store';
import { connectionSection } from '../../GitAuthNotice';
import { ManualWay } from '../../setup/ManualWay';
import { FIX_LABEL } from '../../setup/setupWords';
import type { useSetupFix } from '../../setup/useSetupFix';
import { trackBrain } from '../brainActions';
import { CommandsReviewPanel } from './CommandsReviewPanel';
import { RepositoryFetch } from './RepositoryFetch';

/** What a line's fix needs from the section. */
export type FixContext = {
  connectionId: string;
  brainId: string;
  /** The fetch queue's states of the connection's repositories, by identity. */
  fetches: Record<string, FetchState>;
  setup: ReturnType<typeof useSetupFix>;
  /**
   * The fix is a to-do card's (`ComputerTodos`): its one button has the primary look, the screen's words (Download,
   * Yes, Add another folder), and a failed download offers Leave out on this computer through `leaveOut`.
   */
  card?: { leaveOut: (identity: string) => void };
};

/** A fix's button: the primary look on a to-do card. */
const buttonLook = (ctx: FixContext) =>
  ctx.card ? 'btn btn-primary btn-sm' : 'btn btn-sm';

const counted = (kind: string) =>
  trackBrain('project-computer-fix', { fix: kind });

/**
 * Asked in place under a line whose own folder has another address than the page: "This is the right folder" remembers
 * the address the line names; the other way adds the folder that has the page's address, as a repository of its own.
 */
function ForkQuestion({
  line,
  fix,
  ctx,
}: {
  line: ReportLine;
  fix: Extract<ReportFix, { kind: 'confirm-fork' }>;
  ctx: FixContext;
}) {
  const go = useStore((s) => s.go);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = line.identity
    ? repositoryDisplayName(line.identity)
    : (line.repository ?? 'this repository');
  const call = async (run: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await run();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  // On a to-do card the card's title asks the question.
  const card = !!ctx.card;
  return (
    <div className="setup-line-fix small">
      {!card && <span>Is this the right folder?</span>}
      <button
        type="button"
        className={buttonLook(ctx)}
        disabled={busy}
        onClick={() =>
          void call(async () => {
            counted('confirm-fork');
            await api().invoke('repos:acceptRemote', fix.repoId, fix.identity);
          })
        }
      >
        {card ? 'Yes' : 'This is the right folder'}
      </button>
      <button
        type="button"
        className="btn btn-sm"
        disabled={busy}
        onClick={() =>
          void call(async () => {
            counted('choose-folder');
            const folder = await api().invoke('repos:pickFolder');
            if (!folder) return;
            go({
              kind: 'add-repo',
              from: 'settings',
              folder,
              connectionId: ctx.connectionId,
              returnTo: {
                kind: 'brain',
                brainId: ctx.brainId,
                focus: 'project',
              },
            });
          })
        }
      >
        {card
          ? 'Add another folder'
          : `Add the folder that has the address of ${name}`}
      </button>
      {error && (
        <span className="brain-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/**
 * The file or folder a repository's tasks copy, chosen in the system's picker (main opens it and keeps the copy).
 * Shellie guesses which of the two it is, so the other is offered too.
 */
function LocalFileChoice({
  line,
  fix,
  look,
}: {
  line: ReportLine;
  fix: Extract<ReportFix, { kind: 'choose-file' }>;
  look: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [links, setLinks] = useState<number | null>(null);
  const choose = async (kind: 'file' | 'folder') => {
    counted('choose-file');
    setBusy(true);
    setError(null);
    try {
      const r = await api().invoke(
        'project:chooseLocalFile',
        fix.repoId,
        fix.entry,
        kind,
      );
      if (r?.ok) setLinks(r.links);
      else if (r) setError(r.reason);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  // Until main's next report, which no longer has the line.
  if (links !== null)
    return (
      <div className="setup-line-fix small muted" role="status">
        Kept on this computer.
        {links > 0 &&
          ` ${plural(links, 'link', 'links')} in it ${links === 1 ? 'was' : 'were'} left out.`}
      </div>
    );
  const guess = fix.folder ? 'folder' : 'file';
  const other = fix.folder ? 'file' : 'folder';
  const what = `${visibleText(fix.entry)} for ${line.repository ?? 'the repository'}`;
  return (
    <div className="setup-line-fix small">
      <button
        type="button"
        className={look}
        disabled={busy}
        aria-label={`Choose the ${guess} ${what}`}
        onClick={() => void choose(guess)}
      >
        Choose the {guess}
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={busy}
        aria-label={`It is a ${other}: choose ${what}`}
        onClick={() => void choose(other)}
      >
        It is a {other}
      </button>
      {error && (
        <span className="brain-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/**
 * A repository line's fetch row (progress, Cancel, Try again, Fetch), from the fetch states the view follows: shown
 * while its fetch waits, runs or failed, whatever the line's fix, and for a line whose fix is Fetch.
 */
function fetchRow(line: ReportLine, ctx: FixContext): ReactNode {
  const identity = line.identity;
  if (line.about !== 'repository' || !identity) return null;
  const state = ctx.fetches[identity];
  const isFetch = line.fix?.kind === 'fetch';
  const shown =
    isFetch || (state && (isUnderWay(state) || state.state === 'failed'));
  if (!shown) return null;
  const card = ctx.card;
  return (
    <RepositoryFetch
      name={line.repository ?? repositoryDisplayName(identity)}
      identity={identity}
      connectionId={ctx.connectionId}
      state={state}
      notHere
      download={!!card}
      primary={!!card}
      // A card offers Leave out only once a download failed: until then Download is its one button.
      onLeaveOut={
        card && state?.state === 'failed'
          ? (out) => out && card.leaveOut(identity)
          : undefined
      }
    />
  );
}

/** What a line says when main would not open its page. */
export const NOT_OPENED =
  'Shellie could not open this page. Look it up in your browser.';

/** A page to open in the browser, under a line; when it cannot be opened, one quiet sentence says so in place. */
function OpenPage({
  url,
  label,
  fix,
}: {
  url: string;
  label: string;
  fix: string;
}) {
  const [refused, setRefused] = useState(false);
  return (
    <div className="setup-line-fix small">
      <a
        href={url}
        className="link"
        onClick={(e) => {
          e.preventDefault();
          counted(fix);
          setRefused(false);
          void api()
            .invoke('shell:openExternal', url)
            .catch(() => setRefused(true));
        }}
      >
        {label} &#8599;
      </a>
      {refused && (
        <span className="muted" role="status">
          {NOT_OPENED}
        </span>
      )}
    </div>
  );
}

/** A line's fix: a button beside it, or what goes under its text. */
export function useLineFix(
  line: ReportLine,
  ctx: FixContext,
): { action: ReactNode; below: ReactNode } {
  const go = useStore((s) => s.go);
  const setConnectionId = useStore((s) => s.setConnectionId);
  const [reviewing, setReviewing] = useState(false);
  const fetch = fetchRow(line, ctx);
  const fix = line.fix;
  if (!fix || fix.kind === 'fetch') return { action: null, below: fetch };
  switch (fix.kind) {
    // The project and repository cards below say what does not fit, with Open the page.
    case 'open-project-view':
      return { action: null, below: fetch };
    case 'sign-in':
      return {
        below: null,
        action: (
          <button
            type="button"
            className={buttonLook(ctx)}
            onClick={() => {
              counted('sign-in');
              go({
                kind: 'settings',
                scope: 'project',
                connectionId: fix.connectionId,
                section: connectionSection(fix.connectionId),
              });
            }}
          >
            Sign in
          </button>
        ),
      };
    // The single sign-on page the setup check's line gave.
    case 'link':
      return {
        action: null,
        below: (
          <OpenPage url={fix.url} label="Authorise on GitHub" fix="link" />
        ),
      };
    // Only Shellie's own table names the page: nothing from a brain's page reaches the browser.
    case 'get-tool': {
      const url = KNOWN_TOOLS.find((t) => t.id === fix.toolId)?.installUrl;
      return {
        action: null,
        below: url ? (
          <OpenPage url={url} label="How to get it" fix="link" />
        ) : null,
      };
    }
    case 'bots':
      return {
        below: null,
        action: (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              counted('bots');
              setConnectionId(ctx.connectionId);
              go(
                fix.botId
                  ? { kind: 'bot', botId: fix.botId }
                  : { kind: 'bots' },
              );
            }}
          >
            {fix.expected === 1 ? 'Look at it' : 'Look at them'}
          </button>
        ),
      };
    case 'review-commands':
      return {
        action: (
          <button
            type="button"
            className={buttonLook(ctx)}
            aria-label={`Review ${line.repository ?? 'the repository'}'s commands`}
            aria-expanded={reviewing}
            onClick={() => {
              if (!reviewing) counted('review-commands');
              setReviewing(!reviewing);
            }}
          >
            Review
          </button>
        ),
        below: reviewing ? (
          <CommandsReviewPanel
            repoId={fix.repoId}
            onClose={() => setReviewing(false)}
          />
        ) : null,
      };
    case 'choose-file':
      return {
        action: null,
        below: <LocalFileChoice line={line} fix={fix} look={buttonLook(ctx)} />,
      };
    case 'confirm-fork':
      return {
        action: null,
        below: (
          <>
            <ForkQuestion line={line} fix={fix} ctx={ctx} />
            {fetch}
          </>
        ),
      };
    case 'setup-fix': {
      const s = ctx.setup;
      const found = s.fixes.find((f) => f.checkId === fix.checkId);
      const first = found?.ways[0];
      if (found && first && found.kind !== 'identity')
        return {
          below: null,
          action: (
            <button
              type="button"
              className={buttonLook(ctx)}
              disabled={s.busy}
              onClick={() => {
                counted('setup-fix');
                s.start([{ checkId: fix.checkId, wayId: first.id }]);
              }}
            >
              {FIX_LABEL[found.kind]}
            </button>
          ),
        };
      if (found?.manualUrl)
        return {
          action: null,
          below: (
            <div className="setup-line-fix small">
              <ManualWay url={found.manualUrl} commandLine={null} />
            </div>
          ),
        };
      // The fixes are not known here (yet): the This computer page has them all.
      return {
        below: null,
        action: (
          <button
            type="button"
            className={ctx.card ? buttonLook(ctx) : 'btn btn-sm btn-ghost'}
            onClick={() => {
              counted('setup-fix');
              go({ kind: 'computer', from: 'home' });
            }}
          >
            Open This computer
          </button>
        ),
      };
    }
  }
}
