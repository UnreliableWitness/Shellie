import {
  isProblem,
  summarize,
  type SetupCheck,
  type SetupReport,
} from '../../../shared/setup';
import { Loading } from '../ui/LoadState';
import { ALL_HERE, fixText, setupLine, unsureText } from './setupWords';

/** The list's head line: what to fix, what could not be checked (Check again sits beside it), or that everything needed is here. */
function summaryText(report: SetupReport): string {
  const s = summarize(report);
  if (s.kind === 'fix') return fixText(report, s.ids);
  if (s.kind === 'unsure') return unsureText(report, s.ids);
  if (s.kind === 'ok') return ALL_HERE;
  const n = s.ids.length;
  return `${ALL_HERE} ${n} optional ${n === 1 ? 'one is' : 'ones are'} not set up.`;
}

function Line({ check }: { check: SetupCheck }) {
  const { title, state, why } = setupLine(check);
  // Only a needed line that fails is marked as a problem; an optional one stays quiet.
  const problem = check.needed && isProblem(check.state);
  const mark =
    check.state === 'ok' ? (
      <span className="setup-mark is-ok">✓</span>
    ) : problem ? (
      <span className="setup-mark is-problem">!</span>
    ) : (
      <span className="setup-mark" />
    );
  return (
    <li
      aria-label={title}
      className={problem ? 'setup-line is-problem' : 'setup-line'}
    >
      <span aria-hidden="true">{mark}</span>
      <div className="setup-line-body">
        <div className="setup-line-title">{title}</div>
        <div className="small muted">{why}</div>
      </div>
      <span className="setup-line-state small">{state}</span>
    </li>
  );
}

function Group({ name, checks }: { name: string; checks: SetupCheck[] }) {
  if (checks.length === 0) return null;
  return (
    <section aria-label={name} className="setup-group">
      <h3 className="setup-group-title small muted">{name}</h3>
      <ul className="setup-lines">
        {checks.map((c) => (
          <Line key={c.id} check={c} />
        ))}
      </ul>
    </section>
  );
}

/** What this computer has and lacks, grouped Needed and Optional, with Check again at the top. */
export function SetupList({
  report,
  checking,
  onAgain,
}: {
  report: SetupReport | null;
  checking: boolean;
  onAgain: () => void;
}) {
  return (
    <div className="setup-list">
      <div className="setup-head">
        <span className="small">{report ? summaryText(report) : null}</span>
        <button
          type="button"
          className="btn"
          disabled={checking}
          onClick={onAgain}
        >
          {checking ? 'Checking…' : 'Check again'}
        </button>
      </div>
      {report ? (
        <>
          <Group name="Needed" checks={report.checks.filter((c) => c.needed)} />
          <Group
            name="Optional"
            checks={report.checks.filter((c) => !c.needed)}
          />
        </>
      ) : (
        <Loading text="Looking at this computer…" />
      )}
    </div>
  );
}
