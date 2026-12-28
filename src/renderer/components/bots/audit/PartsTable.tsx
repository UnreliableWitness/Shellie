import { useMemo } from 'react';
import { weightOf, type Weight } from '../../../../shared/botAudit';
import type { AuditView } from '../../../../shared/botView';
import { plural } from '../../../format';
import { HelpTip } from '../../ui';
import { Refused } from '../BotBits';
import { lookedWords, WEIGHTS } from './auditWords';
import { useAuditSet } from './useAudit';

type Audit = Extract<AuditView, { unreadable: false }>;
type Part = Audit['parts'][number];

const PASSED: Partial<Record<NonNullable<Part['passed']>['why'], string>> = {
  missing: 'Its repository is not on this computer',
  failed: 'Could not be read this round',
};

const RANK: Record<Weight, number> = { high: 0, normal: 1, low: 2 };
/**
 * The parts that matter most first and those left out last. By the bot's own word for it, not the person's: a row that
 * jumps away while its choice is being made takes the keyboard's place with it.
 */
const inOrder = (parts: Part[]): Part[] =>
  [...parts].sort(
    (a, b) =>
      Number(a.leftOut ?? false) - Number(b.leftOut ?? false) ||
      RANK[a.weight] - RANK[b.weight],
  );

/** The parts of the plan: how much each matters, when it was looked at, and what a person changes about it. */
export function PartsTable({
  project,
  botId,
  audit,
}: {
  project: string;
  botId: string;
  audit: Audit;
}) {
  const { set, error } = useAuditSet(project, botId);
  const now = useMemo(() => new Date(), [audit]);
  return (
    <section aria-label="Parts" className="bots-section">
      <h2 className="home-band-title">
        Parts{' '}
        <HelpTip label="Parts">
          <p>
            The bot divides the project&rsquo;s code into parts and looks at one
            at a time. The plan is made again before each round, so parts can
            change.
          </p>
          <p>
            A part that matters more comes back sooner. The bot says how much
            each matters, and what you choose goes before that.
          </p>
        </HelpTip>
      </h2>
      <div className="card bot-table-box">
        <table className="bot-table audit-parts" aria-label="Parts">
          <thead>
            <tr>
              <th scope="col">Part</th>
              <th scope="col">How much it matters</th>
              <th scope="col">Last look</th>
              <th scope="col" className="num">
                Open findings{' '}
                <HelpTip label="Open findings">
                  <p>
                    The findings in the folders of this part that wait for an
                    answer. Those you said are fine and those that are gone are
                    left out. One in a file that no part has counts only at the
                    top of the page.
                  </p>
                </HelpTip>
              </th>
              <th scope="col">
                <span className="visually-hidden">Leave out</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {inOrder(audit.parts).map((p) => {
              const passed =
                p.passed?.round === audit.round && PASSED[p.passed.why];
              return (
                <tr key={p.n} className={p.leftOut ? 'is-left-out' : undefined}>
                  <th scope="row">
                    {p.name}
                    <span className="muted small bot-table-under">
                      {p.repo}
                    </span>
                    {!p.leftOut && passed && (
                      <span className="small text-warn bot-table-under">
                        {passed}
                      </span>
                    )}
                  </th>
                  <td>
                    {p.leftOut ? (
                      <span className="muted">Left out</span>
                    ) : (
                      <select
                        className="field"
                        aria-label={`How much ${p.name} matters`}
                        value={weightOf(p)}
                        onChange={(e) =>
                          void set({
                            part: p.n,
                            weight: e.target.value as Weight,
                          })
                        }
                      >
                        {Object.entries(WEIGHTS).map(([key, name]) => (
                          <option key={key} value={key}>
                            {name}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td className={p.look ? undefined : 'muted'}>
                    {p.look ? lookedWords(p.look.at, now) : 'Not yet'}
                  </td>
                  <td className="num">{p.open}</td>
                  <td className="audit-part-do">
                    <button
                      type="button"
                      className="link"
                      aria-label={`${p.leftOut ? 'Put back' : 'Leave out'}: ${p.name}`}
                      onClick={() =>
                        void set({ part: p.n, leftOut: !p.leftOut })
                      }
                    >
                      {p.leftOut ? 'Put back' : 'Leave out'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Refused why={error} />
      {audit.uncovered.length > 0 && (
        <div className="audit-uncovered small">
          <span>
            In no part, so not looked at{' '}
            <HelpTip label="In no part">
              <p>
                Folders with files that are in no part of the plan, those with
                the most files first. Pictures, documents and other files that
                are no code are left out. The next plan may take them in.
              </p>
            </HelpTip>
          </span>
          <ul aria-label="In no part">
            {audit.uncovered.map((u) => (
              <li key={`${u.repo}/${u.folder}`}>
                <span className="mono">
                  {u.folder ? `${u.repo}/${u.folder}` : u.repo}
                </span>
                , {plural(u.files, 'file')}
                {u.folder === '' && ' at the top'}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
