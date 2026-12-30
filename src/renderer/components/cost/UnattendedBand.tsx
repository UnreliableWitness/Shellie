import { useState } from 'react';
import { shortDate } from '../../../shared/time';
import type { UsedUpBudget } from '../../../shared/unattended';
import { api, tryInvoke } from '../../api';
import { eur } from '../../format';
import { useUnattended } from '../../hooks/useUnattended';
import { useStore } from '../../store';
import { track } from '../../telemetry';
import { Band } from '../home/Band';
import { HelpTip } from '../ui/HelpTip';
import { forecastWords, noLimitWords, usedUpWords } from './unattendedWords';

/** What Shellie spent and may still spend without a person asking, and what to do when a budget stopped it. */
export function UnattendedBand() {
  const v = useUnattended();
  if (!v) return null;
  const noLimit = noLimitWords(v);
  return (
    <Band title="Unattended work">
      <p>
        <strong>{eur(v.spentEur)}</strong>{' '}
        <span className="muted">since {shortDate(v.from)}</span>{' '}
        <HelpTip label="What unattended work counts">
          <p>
            What bots, their builds, dreams and the brain&rsquo;s jobs cost on
            this computer. What you ask the brain yourself is in it too: its use
            is kept as one.
          </p>
          <p>Your tasks are not in it, nor are models without a price.</p>
        </HelpTip>
      </p>
      <p>
        {forecastWords(v)}{' '}
        <HelpTip label="How the forecast is made">
          <p>
            &ldquo;About&rdquo; is the average a day of the last four weeks,
            times the days left after today. It needs four days with use.
          </p>
          <p>
            &ldquo;At most&rdquo; adds up every daily limit for the days left. A
            limit in tokens is turned into euros at the average price of your
            own use. It never passes what is left of a monthly budget, because
            unattended work stops there.
          </p>
        </HelpTip>
      </p>
      {noLimit && <p className="muted small">{noLimit}</p>}
      {v.usedUp.map((b) => (
        <UsedUp key={b.vendor} budget={b} />
      ))}
    </Band>
  );
}

function UsedUp({ budget: b }: { budget: UsedUpBudget }) {
  const notify = useStore((s) => s.notify);
  const [busy, setBusy] = useState(false);
  const set = async (on: boolean) => {
    track('home.clicked', { band: on ? 'budget-go-on' : 'budget-stop' });
    setBusy(true);
    await tryInvoke(() => api().invoke('budget:goOn', b.vendor, on), notify);
    setBusy(false);
  };
  return (
    <div className="cost-used-up">
      <p className={b.goesOn ? undefined : 'text-warn'}>{usedUpWords(b)}</p>
      <p className="muted small">
        {eur(b.spentEur)} of {eur(b.budgetEur)} spent, {eur(b.unattendedEur)} of
        it by unattended work. Tasks you start yourself still run.
      </p>
      {b.company ? (
        <p className="muted small">
          Your company set this budget, so only a higher amount lets the work go
          on sooner.
        </p>
      ) : (
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() => void set(!b.goesOn)}
        >
          {b.goesOn ? 'Stop unattended work' : 'Go on this month'}
        </button>
      )}
    </div>
  );
}
