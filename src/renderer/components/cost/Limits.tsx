import { useEffect, useId, useRef, useState } from 'react';
import { usedOf, type DayLimit } from '../../../shared/dayLimit';
import { brainLimitPatch } from '../../../shared/brain';
import { inUnit, type LimitRow } from '../../../shared/limitsView';
import { api } from '../../api';
import { eur } from '../../format';
import { useLiveQuery } from '../../hooks/useLiveQuery';
import { readText, writeStored } from '../../localStorage';
import { track } from '../../telemetry';
import { botError } from '../bots/useBotActions';
import { parseEuros, parseTokens } from '../dreams/folders';
import { spacedNumber } from '../../../shared/text';
import { Band } from '../home/Band';
import { HelpTip } from '../ui/HelpTip';
import { Failed, Loading } from '../ui/LoadState';
import { amount, shareOf } from './limitWords';

type Unit = DayLimit['kind'];
const UNIT_KEY = 'shellie.limits.unit';
const readUnit = (): Unit =>
  readText(UNIT_KEY) === 'tokens' ? 'tokens' : 'eur';

const keyOf = (r: LimitRow): string => JSON.stringify(r.what);

/** Saves the limit where it is kept; `none` only where the row may have it. */
async function save(row: LimitRow, limit: LimitRow['limit']): Promise<void> {
  const w = row.what;
  const day = limit.kind === 'none' ? null : limit;
  if (w.of === 'bots') {
    const { settings } = await api().invoke('bot:get', w.project);
    await api().invoke('bot:save', w.project, {
      limit,
      when: settings.when,
      mainsOnly: settings.mainsOnly,
    });
  } else if (w.of === 'bot')
    await api().invoke('bot:limitOf', w.project, w.bot, day);
  else if (w.of === 'builds')
    await api().invoke('bot:buildLimitOf', w.project, w.bot, day);
  else if (!day) return;
  else if (w.of === 'brain')
    await api().invoke('brain:update', w.brainId, {
      options: brainLimitPatch(day),
    });
  else await api().invoke('bot:computerLimit', day);
}

const typedText = (unit: Unit, n: number): string =>
  unit === 'eur' ? n.toFixed(2) : spacedNumber(Math.round(n));

function LimitField({
  row,
  unit,
  onSaved,
}: {
  row: LimitRow;
  /** The unit it is shown and typed in. */
  unit: Unit;
  onSaved: () => void;
}) {
  const id = useId();
  const { limit } = row;
  const exact = limit.kind === unit;
  const n = limit.kind === 'none' ? null : inUnit(limit, unit, row.eurPerToken);
  const shown = n === null ? '' : typedText(unit, n);
  const [text, setText] = useState(shown);
  const [problem, setProblem] = useState<string | null>(null);
  const [askNone, setAskNone] = useState(false);
  const saving = useRef(false);
  /** What was saved last, which the row may not show yet: Enter and then leaving the field saves once. */
  const sent = useRef<string | null>(null);
  useEffect(() => {
    sent.current = null;
    setText(shown);
    setProblem(null);
    setAskNone(false);
  }, [shown, unit]);
  const mayBeNone = row.what.of === 'bots' || row.what.of === 'bot';

  const send = async (next: LimitRow['limit']) => {
    if (saving.current) return;
    saving.current = true;
    const was = sent.current;
    sent.current = text.trim();
    setProblem(null);
    setAskNone(false);
    track('limits.changed', { of: row.what.of, kind: next.kind });
    try {
      await save(row, next);
      // It is never without: the amount it goes back to shows once it is read.
      if (next.kind === 'none' && row.usual) {
        sent.current = null;
        setText(shown);
      }
      onSaved();
    } catch (e) {
      sent.current = was;
      setProblem(botError(e));
    } finally {
      saving.current = false;
    }
  };
  const commit = () => {
    const typed = text.trim();
    // What is shown was not changed: an amount worked out from the other unit is never saved as typed.
    if (typed === (sent.current ?? shown)) return setProblem(null);
    if (typed === '' || typed.toLowerCase() === 'none') {
      if (!mayBeNone) {
        setText(shown);
        return setProblem('This limit is always there. Type another amount.');
      }
      if (limit.kind === 'none') return setText('');
      // It has that amount already.
      if (row.usual && !row.usual.isSet) {
        setText(shown);
        return setProblem(null);
      }
      if (row.what.of === 'bots') return setAskNone(true);
      return void send({ kind: 'none' });
    }
    const perDay =
      unit === 'eur'
        ? parseEuros(typed.replace(/^€\s*/, ''))
        : parseTokens(typed.replaceAll(',', ' '));
    if (perDay === null)
      return setProblem(
        unit === 'eur'
          ? 'Use an amount above zero, such as 5 or 2.50.'
          : 'Use whole numbers, grouped by three digits if at all: 500 000.',
      );
    void send({ kind: unit, perDay });
  };
  const about = !exact && n !== null;
  const why = problem ? `${id}-why` : undefined;
  return (
    <>
      <span className="limit-field">
        <span className="muted small">{about ? 'about' : ''}</span>
        <span className="muted limit-sign">{unit === 'eur' ? '€' : ''}</span>
        <input
          className="field mono"
          aria-label={`Daily limit of ${row.name}, ${unit === 'eur' ? 'euros' : 'tokens'}`}
          aria-describedby={why}
          inputMode={unit === 'eur' ? 'decimal' : 'numeric'}
          placeholder={limit.kind === 'none' ? 'none' : undefined}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            }
          }}
        />
        {unit === 'tokens' && <span className="muted small">tokens</span>}
      </span>
      {problem && (
        <p id={why} role="alert" className="small text-red">
          {problem}
        </p>
      )}
      {askNone && (
        <div role="group" aria-label="No limit" className="limit-ask small">
          <span>Without a limit the bots take all new work.</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void send({ kind: 'none' })}
          >
            No limit
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setAskNone(false);
              setText(shown);
            }}
          >
            Keep the limit
          </button>
        </div>
      )}
    </>
  );
}

/** The unit a row can be shown in, and why when it is not the chosen one. */
function rowUnit(row: LimitRow, unit: Unit): { unit: Unit; why?: string } {
  if (unit === 'tokens') {
    return row.limit.kind === 'eur' && !row.eurPerToken
      ? {
          unit,
          why: `Set to ${amount('eur', row.limit.perDay)}. No use yet to say it in tokens.`,
        }
      : { unit };
  }
  if (!row.euros)
    return row.limit.kind === 'eur'
      ? {
          unit,
          why: 'Its model has no price, so nothing runs. Show tokens and type a limit.',
        }
      : { unit: 'tokens', why: 'In tokens: a model here has no known price.' };
  if (row.limit.kind === 'tokens' && !row.eurPerToken)
    return {
      unit,
      why: `Set to ${amount('tokens', row.limit.perDay)}. No use yet to say it in euros.`,
    };
  return { unit };
}

function usedText(row: LimitRow, unit: Unit): string {
  if (unit === 'tokens') return spacedNumber(row.used.tokens);
  return row.used.eur === null ? 'no price' : eur(row.used.eur);
}

function Row({
  row,
  unit: chosen,
  onSaved,
}: {
  row: LimitRow;
  unit: Unit;
  onSaved: () => void;
}) {
  const { unit, why } = rowUnit(row, chosen);
  const under = row.what.of === 'bot' || row.what.of === 'builds';
  const { limit } = row;
  const share = limit.kind === 'none' ? null : shareOf(limit, row.used);
  const reached =
    limit.kind !== 'none' && usedOf(limit, row.used) >= limit.perDay;
  return (
    <tr>
      <th scope="row" className={under ? 'is-under' : undefined}>
        {row.name}
        {row.what.of === 'brain' && (
          <span className="muted small limit-note">
            with the dreams of its project
          </span>
        )}
        {row.what.of === 'builds' && (
          <span className="muted small limit-note">
            beside the bots&rsquo; limit, not in it
          </span>
        )}
        {row.usual && (
          <span className="muted small limit-note">
            beside the bots&rsquo; limit, not in it.{' '}
            {row.usual.isSet
              ? `Empty it to go back to ${amount(row.usual.limit.kind, row.usual.limit.perDay)}.`
              : 'This is what Shellie gives it until you set one.'}
          </span>
        )}
        {why && <span className="muted small limit-note">{why}</span>}
      </th>
      <td className="num">
        {usedText(row, unit)}
        {reached && <span className="tag tag-warn">reached</span>}
      </td>
      <td>
        {share !== null && (
          <span className="limit-share" aria-hidden="true">
            <i
              className={reached ? 'is-reached' : undefined}
              style={{ width: `${share * 100}%` }}
            />
          </span>
        )}
      </td>
      <td>
        <LimitField row={row} unit={unit} onSaved={onSaved} />
      </td>
    </tr>
  );
}

/** Every daily limit of this computer in one table, each changed where it stands. */
export function Limits() {
  const [unit, setUnit] = useState<Unit>(readUnit);
  const q = useLiveQuery<LimitRow[]>(
    () => api().invoke('limits:get'),
    (refetch) => {
      const off = [
        api().on('ledger:changed', refetch),
        api().on('bot:changed', refetch),
        api().on('brain:changed', refetch),
      ];
      return () => off.forEach((f) => f());
    },
    [],
    { throttleMs: 2000 },
  );
  const choose = (next: Unit) => {
    setUnit(next);
    writeStored(UNIT_KEY, next);
  };
  if (!q.value)
    return q.error ? (
      <Failed what="The limits could not be read." onRetry={q.reload} />
    ) : (
      <Loading text="Reading the limits…" />
    );
  return (
    <Band title="Unattended work, each day on this computer">
      <div
        className="limit-units"
        role="radiogroup"
        aria-label="Show limits in"
      >
        <span className="muted">Show in</span>
        {(['eur', 'tokens'] as const).map((u) => (
          <label key={u}>
            <input
              type="radio"
              name="limit-unit"
              checked={unit === u}
              onChange={() => choose(u)}
            />
            {u === 'eur' ? 'euros' : 'tokens'}
          </label>
        ))}
        <HelpTip label="Euros and tokens">
          <p>
            A limit is kept in the unit it was typed in. In the other unit it
            reads &ldquo;about&rdquo;, at the average price of the same work
            over the last four weeks. Switching changes nothing about what is
            allowed.
          </p>
        </HelpTip>
      </div>
      {q.value.length === 0 ? (
        <p className="muted">
          Nothing runs by itself yet. A brain and bots show up here with their
          limits.
        </p>
      ) : (
        <table className="limit-table">
          <thead>
            <tr>
              <th scope="col">What it holds</th>
              <th scope="col" className="num">
                Used today{' '}
                <HelpTip label="Used today">
                  <p>
                    What the limit itself counts since midnight on this
                    computer. A brain&rsquo;s counts its jobs, your questions to
                    it and the dreams of its project. A bot&rsquo;s counts runs
                    that ended, tries and failed ones too.
                  </p>
                  <p>
                    In tokens, a brain&rsquo;s leaves out cached text: what its
                    agent read before and reads again at each step, at about a
                    tenth of the price. In euros it is counted, and a
                    bot&rsquo;s tokens count it too.
                  </p>
                </HelpTip>
              </th>
              <th aria-hidden="true" />
              <th scope="col">
                Daily limit{' '}
                <HelpTip label="Daily limit">
                  <p>
                    When it is reached, that work stops until midnight. A
                    bot&rsquo;s own limit comes on top of the one for its
                    project, and that on top of the one for all projects. Leave
                    a bot&rsquo;s empty for no limit of its own.
                  </p>
                  {q.value.some((r) => r.usual) && (
                    <p>
                      The Security auditor&rsquo;s stands alone: what it uses
                      counts only there, and the limits over more bots do not
                      stop it.
                    </p>
                  )}
                  <p>
                    What a brain does by itself, its dreams too, stops at 80%:
                    the rest is kept for what you ask of it.
                  </p>
                  <p>
                    Your colleagues&rsquo; computers have limits of their own.
                  </p>
                </HelpTip>
              </th>
            </tr>
          </thead>
          <tbody>
            {q.value.map((r) => (
              <Row key={keyOf(r)} row={r} unit={unit} onSaved={q.reload} />
            ))}
          </tbody>
        </table>
      )}
    </Band>
  );
}
