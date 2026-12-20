import { useState, type ReactNode } from 'react';
import { errorMessage } from '../../../../shared/errors';
import type { FetchState } from '../../../../shared/projectFetch';
import type {
  ProjectReport,
  ReportFix,
  ReportLine,
} from '../../../../shared/projectReport';
import { isProblem } from '../../../../shared/setup';
import { plural } from '../../../../shared/text';
import { api } from '../../../api';
import { useStore } from '../../../store';
import { openLink } from '../../connect/LinkedText';
import { connectionSection } from '../../GitAuthNotice';
import { ManualWay } from '../../setup/ManualWay';
import { FIX_LABEL } from '../../setup/setupWords';
import { SetupTerminal } from '../../setup/SetupTerminal';
import { useSetup } from '../../setup/useSetup';
import { useSetupFix } from '../../setup/useSetupFix';
import { Loading } from '../../ui/LoadState';
import { trackBrain } from '../brainActions';
import { RepositoryFetch } from './RepositoryFetch';
import { useProjectReport } from './useProjectReport';

/** What Shellie checks, said once under the lines. */
export const COMPUTER_INFO =
  'Shellie checks sign-ins, repositories and the tools it knows. It runs nothing a page names.';

/** Where the section would be when there is no report: no project page in the brain yet. */
export const NO_REPORT =
  'Once the project page is in the brain, Shellie checks what this computer needs for it.';

const problem = (l: ReportLine) =>
  l.state !== 'self-check' && isProblem(l.state);
const unsure = (l: ReportLine) =>
  l.state === 'unknown' || l.state === 'unreachable';

/**
 * The report in one line, and whether the section opens by itself: folded when nothing is missing and everything
 * could be checked ("Check this yourself" lines are the person's, never counted as missing).
 */
export function computerSummary(report: ProjectReport): {
  text: string;
  open: boolean;
} {
  const missing = report.lines.filter(problem).length;
  if (missing > 0)
    return {
      text: `${plural(missing, 'thing is', 'things are')} missing.`,
      open: true,
    };
  const notChecked = report.lines.filter(unsure).length;
  if (notChecked > 0)
    return {
      text: `${plural(notChecked, 'thing', 'things')} could not be checked.`,
      open: true,
    };
  return { text: 'Ready to work on this project.', open: false };
}

/** The lines in their groups: Project, Repositories (each repository with its needs under it), Agent, Bots. */
type Groups = {
  project: ReportLine[];
  repositories: { line: ReportLine | null; needs: ReportLine[]; key: string }[];
  agent: ReportLine[];
  bots: ReportLine[];
};

export function groupLines(lines: readonly ReportLine[]): Groups {
  const g: Groups = { project: [], repositories: [], agent: [], bots: [] };
  for (const l of lines) {
    if (l.about === 'pages' || l.about === 'sign-in') g.project.push(l);
    else if (l.about === 'agent') g.agent.push(l);
    else if (l.about === 'bots') g.bots.push(l);
    else if (l.about === 'repository')
      g.repositories.push({ line: l, needs: [], key: l.id });
  }
  // A need goes under its repository's line (`need:<identity>:…` under `repo:<identity>`).
  for (const l of lines) {
    if (l.about !== 'need') continue;
    const of = g.repositories.find(
      (r) => r.line && l.id.startsWith(`need:${r.line.id.slice(5)}:`),
    );
    if (of) of.needs.push(l);
    else
      g.repositories.push({
        line: null,
        needs: [l],
        key: `alone:${l.id}`,
      });
  }
  return g;
}

/** The setup check's marks: ticked, a problem, a quiet ring for what could not be checked, a "?" for the person's own check. */
function Mark({ line }: { line: ReportLine }) {
  if (line.state === 'ok') return <span className="setup-mark is-ok">✓</span>;
  if (line.state === 'self-check')
    return <span className="setup-mark is-self">?</span>;
  if (problem(line)) return <span className="setup-mark is-problem">!</span>;
  return <span className="setup-mark" />;
}

type FixContext = {
  connectionId: string;
  brainId: string;
  fetches: Record<string, FetchState>;
  /** The remote a folder has now, as the Project view knows it; null when it does not. */
  remoteOf: (repoId: string) => string | null;
  setup: ReturnType<typeof useSetupFix>;
};

/** "This is the right folder" or "Choose the folder", asked in place under a line whose own folder has another address. */
function ForkQuestion({ repoId, ctx }: { repoId: string; ctx: FixContext }) {
  const go = useStore((s) => s.go);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const identity = ctx.remoteOf(repoId);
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
  return (
    <div className="setup-line-fix small">
      <span>Is this the right folder?</span>
      {identity && (
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() =>
            void call(async () => {
              trackBrain('project-computer-fix', { fix: 'confirm-fork' });
              await api().invoke('repos:acceptRemote', repoId, identity);
            })
          }
        >
          This is the right folder
        </button>
      )}
      <button
        type="button"
        className="btn btn-sm btn-ghost"
        disabled={busy}
        onClick={() =>
          void call(async () => {
            trackBrain('project-computer-fix', { fix: 'choose-folder' });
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
        Choose the folder
      </button>
      {error && (
        <span className="brain-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/** A line's fix: a button beside it, or what goes under its text. */
function useFix(
  line: ReportLine,
  ctx: FixContext,
): { action: ReactNode; below: ReactNode } {
  const go = useStore((s) => s.go);
  const setConnectionId = useStore((s) => s.setConnectionId);
  const fix: ReportFix | null = line.fix;
  const none = { action: null, below: null };
  if (!fix) return none;
  const counted = (kind: string) =>
    trackBrain('project-computer-fix', { fix: kind });
  switch (fix.kind) {
    // The project and repository cards below say what does not fit, with Open the page.
    case 'open-project-view':
      return none;
    case 'sign-in':
      return {
        below: null,
        action: (
          <button
            type="button"
            className="btn btn-sm"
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
    case 'link': {
      const url = fix.url;
      return {
        action: null,
        below: (
          <div className="setup-line-fix small">
            <a
              href={url}
              className="link"
              onClick={(e) => {
                counted('link');
                openLink(e, url);
              }}
            >
              {line.about === 'sign-in'
                ? 'Authorise on GitHub'
                : 'How to get it'}{' '}
              &#8599;
            </a>
          </div>
        ),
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
              go({ kind: 'bot-setup' });
            }}
          >
            Look at them
          </button>
        ),
      };
    case 'fetch':
      return {
        action: null,
        below: (
          <RepositoryFetch
            name={line.repository ?? fix.identity}
            identity={fix.identity}
            connectionId={ctx.connectionId}
            state={ctx.fetches[fix.identity]}
            notHere
          />
        ),
      };
    case 'confirm-fork':
    case 'choose-folder':
      return {
        action: null,
        below: <ForkQuestion repoId={fix.repoId} ctx={ctx} />,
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
              className="btn btn-sm"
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
            className="btn btn-sm btn-ghost"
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

function Line({ line, ctx }: { line: ReportLine; ctx: FixContext }) {
  const { action, below } = useFix(line, ctx);
  return (
    <li className={problem(line) ? 'setup-line is-problem' : 'setup-line'}>
      <span aria-hidden="true">
        <Mark line={line} />
      </span>
      <div className="setup-line-body">
        <div>{line.text}</div>
        {below}
      </div>
      {action}
    </li>
  );
}

function Group({ name, children }: { name: string; children: ReactNode }) {
  return (
    // A group, not a region: the Project view's own cards are the regions named Project and Repository ….
    <div role="group" aria-label={name} className="setup-group">
      <h4 className="setup-group-title small muted">{name}</h4>
      <ul className="setup-lines">{children}</ul>
    </div>
  );
}

/**
 * "This computer" at the top of the Project view: what this computer still lacks to work on the project, from the
 * report main builds. One summary line, folded when everything is ready and open when something is missing or could
 * not be checked (the person can fold and unfold it; not remembered); the lines in groups, each with its fix; Check
 * again reads everything fresh while the old lines stay. `connectionId` null: nothing is read yet (the view is hidden).
 */
export function ProjectComputer({
  connectionId,
  brainId,
  fetches,
  remoteOf,
}: {
  connectionId: string | null;
  brainId: string;
  fetches: Record<string, FetchState>;
  remoteOf: (repoId: string) => string | null;
}) {
  const { report, failed, checking, again } = useProjectReport(connectionId);
  const setup = useSetup({ run: false });
  const setupFix = useSetupFix(setup.report);
  // The person's fold, for as long as the view is open; null follows the summary.
  const [folded, setFolded] = useState<boolean | null>(null);
  if (!connectionId) return null;
  if (report === null)
    return <p className="brain-project-note muted small">{NO_REPORT}</p>;
  const checkAgain = () => {
    trackBrain('project-computer-again');
    again();
  };
  const summary = report ? computerSummary(report) : null;
  const open = folded === null ? !!summary?.open : !folded;
  const ctx: FixContext = {
    connectionId,
    brainId,
    fetches,
    remoteOf,
    setup: setupFix,
  };
  const g = report ? groupLines(report.lines) : null;
  return (
    <section
      className="brain-project-card project-computer"
      aria-label="This computer"
    >
      <div className="brain-project-card-head">
        <h3>This computer</h3>
        <span className="small">
          {summary
            ? summary.text
            : failed
              ? 'This computer could not be checked.'
              : null}
        </span>
        <span className="brain-project-spacer" />
        {summary && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-expanded={open}
            onClick={() => setFolded(open)}
          >
            {open ? 'Hide' : 'Show'}
          </button>
        )}
        {(report || failed) && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={checking}
            onClick={checkAgain}
          >
            {checking ? 'Checking…' : 'Check again'}
          </button>
        )}
      </div>
      {report === undefined && !failed && (
        <Loading text="Looking at this computer…" />
      )}
      {g && open && (
        <div className="project-computer-lines">
          {g.project.length > 0 && (
            <Group name="Project">
              {g.project.map((l) => (
                <Line key={l.id} line={l} ctx={ctx} />
              ))}
            </Group>
          )}
          {g.repositories.length > 0 && (
            <Group name="Repositories">
              {g.repositories.map((r) => (
                <li key={r.key} className="project-computer-repository">
                  <ul className="project-computer-needs">
                    {r.line && <Line line={r.line} ctx={ctx} />}
                    {r.needs.map((l) => (
                      <Line key={l.id} line={l} ctx={ctx} />
                    ))}
                  </ul>
                </li>
              ))}
            </Group>
          )}
          {g.agent.length > 0 && (
            <Group name="Agent">
              {g.agent.map((l) => (
                <Line key={l.id} line={l} ctx={ctx} />
              ))}
            </Group>
          )}
          {g.bots.length > 0 && (
            <Group name="Bots">
              {g.bots.map((l) => (
                <Line key={l.id} line={l} ctx={ctx} />
              ))}
            </Group>
          )}
          <p className="muted small">{COMPUTER_INFO}</p>
        </div>
      )}
      {setupFix.run && (
        <SetupTerminal
          run={setupFix.run}
          report={setup.report}
          fixes={setupFix.fixes}
          tries={setupFix.tries}
          onStop={setupFix.stop}
          onClose={setupFix.close}
          onRun={setupFix.start}
          onCheckAgain={(id) => {
            setupFix.checkAgain(id);
            setup.again();
          }}
        />
      )}
    </section>
  );
}

/**
 * The report's summary line, for Settings › project (beside its Open the Project view) and the join screen's last step
 * (`seeMissing`: "See what is missing", which opens the Project view, when something is). Nothing while it is read;
 * one quiet sentence when the project has no page yet.
 */
export function ComputerSummary({
  connectionId,
  brainId,
  seeMissing = false,
}: {
  connectionId: string | null;
  brainId: string;
  seeMissing?: boolean;
}) {
  const go = useStore((s) => s.go);
  const { report } = useProjectReport(connectionId);
  if (report === undefined) return null;
  if (report === null) return <p className="small muted">{NO_REPORT}</p>;
  const summary = computerSummary(report);
  return (
    <div className="share-row project-computer-summary">
      <span className="small">This computer: {summary.text}</span>
      {seeMissing && summary.open && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            trackBrain('project-computer-open');
            go({ kind: 'brain', brainId, focus: 'project' });
          }}
        >
          See what is missing
        </button>
      )}
    </div>
  );
}
