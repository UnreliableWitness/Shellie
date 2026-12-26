import { useEffect, useState } from 'react';
import type { OwnPrice, Rate, UnpricedModel } from '../../../shared/usage';
import { OFFICIAL_USD_TO_EUR } from '../../../shared/usage';
import { api, saveSettings, tryInvoke } from '../../api';
import { useLiveQuery } from '../../hooks/useLiveQuery';
import { useStore } from '../../store';
import { Band } from '../home/Band';
import { HelpTip } from '../ui/HelpTip';
import { Failed, Loading } from '../ui/LoadState';
import { plural } from '../../../shared/text';

type Prices = { own: OwnPrice[]; usdToEur: number };
const FIELDS = [
  ['inputPerM', 'Input', 'In'],
  ['outputPerM', 'Output', 'Out'],
  ['cachedInputPerM', 'Cache read', 'Read'],
  ['cacheWritePerM', 'Cache write', 'Write'],
] as const;
type Field = (typeof FIELDS)[number][0];

const fromRate = (model: string, r: Rate): OwnPrice => ({
  model,
  inputPerM: r.inputPerM,
  outputPerM: r.outputPerM,
  cachedInputPerM: r.cachedInputPerM,
  cacheWritePerM: r.cacheWritePerM,
  ...(r.cacheWrite1hPerM !== undefined
    ? { cacheWrite1hPerM: r.cacheWrite1hPerM }
    : {}),
});
const free = (model: string): OwnPrice => ({
  model,
  inputPerM: 0,
  outputPerM: 0,
  cachedInputPerM: 0,
  cacheWritePerM: 0,
});
/** A number typed in a field ("0,95" too), or null when blank, not a number or negative. */
const num = (v: string): number | null => {
  if (v.trim() === '') return null;
  const n = Number(v.trim().replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const usd = (n: number) => `$${Math.round(n * 1000) / 1000}`;

/** One model without a price: four fields, Save, and the shortcuts. */
function UnpricedRow({
  m,
  onSave,
}: {
  m: UnpricedModel;
  onSave: (p: OwnPrice) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Record<Field, string>>({
    inputPerM: '',
    outputPerM: '',
    cachedInputPerM: '',
    cacheWritePerM: '',
  });
  const [busy, setBusy] = useState(false);
  const parsed = FIELDS.map(([k]) => num(draft[k]));
  const ready = parsed.every((n) => n !== null);
  const save = async (p: OwnPrice) => {
    setBusy(true);
    await onSave(p);
    setBusy(false);
  };
  return (
    <li className="prices-row">
      <span className="prices-model">
        <span className="mono">{m.model}</span>
        <span className="muted small">
          {`${m.requests.toLocaleString('en-GB')} ${m.requests === 1 ? 'request' : 'requests'} · ${m.tool}`}
        </span>
      </span>
      <span className="prices-fields">
        {FIELDS.map(([k, label, short]) => (
          <input
            key={k}
            className="field mono"
            inputMode="decimal"
            placeholder={`${short} $`}
            title={`${label}, $ per million tokens`}
            aria-label={`${label}, $ per million tokens`}
            value={draft[k]}
            onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
          />
        ))}
      </span>
      <span className="prices-actions">
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={!ready || busy}
          onClick={() =>
            void save({
              model: m.model,
              inputPerM: parsed[0]!,
              outputPerM: parsed[1]!,
              cachedInputPerM: parsed[2]!,
              cacheWritePerM: parsed[3]!,
            })
          }
        >
          Save price
        </button>
        {m.like && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() => void save(fromRate(m.model, m.like!))}
          >
            {`Same as ${m.like.label}`}
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() => void save(free(m.model))}
        >
          Free (€0)
        </button>
      </span>
    </li>
  );
}

/**
 * AI and cost › Prices: the models the ledger holds requests of without a price, the prices the person set
 * (marked yours, with Remove), and the dollar-to-euro rate. Saving prices everything recorded for that model again;
 * a new euro rate prices this month again.
 */
export function OwnPrices() {
  const notify = useStore((s) => s.notify);
  const unpriced = useLiveQuery(
    () => api().invoke('prices:unpriced'),
    // After the ledger's pass: a price change reprices there first.
    (refetch) => api().on('ledger:changed', refetch),
    [],
  );
  const [prices, setPrices] = useState<Prices | null>(null);
  const [eur, setEur] = useState('');
  useEffect(() => {
    void tryInvoke(() => api().invoke('settings:get'), notify).then((s) => {
      const p = s?.prices ?? { own: [], usdToEur: OFFICIAL_USD_TO_EUR };
      setPrices(p);
      setEur(String(p.usdToEur));
    });
  }, [notify]);
  // From the prices as stored when the write runs: two rows saved quickly both stay.
  const save = async (change: (p: Prices) => Prices) => {
    const saved = await tryInvoke(
      () =>
        saveSettings((fresh) => ({
          prices: change(
            fresh.prices ?? { own: [], usdToEur: OFFICIAL_USD_TO_EUR },
          ),
        })),
      notify,
      'The prices could not be saved.',
    );
    if (saved) {
      setPrices(saved.prices);
      unpriced.reload();
    }
  };
  const own = prices?.own ?? [];
  const eurValue = num(eur);
  const waiting = (unpriced.value ?? []).filter(
    (m) => !own.some((o) => o.model === m.model),
  );

  return (
    <Band
      id="cost-own-prices"
      title="Your own prices"
      aside={
        <HelpTip label="your own prices">
          <p>
            A model the list prices do not know yet gets the price you set here,
            marked as yours. What was recorded for it is priced again.
          </p>
          <p>Amounts are in euros at the rate below.</p>
        </HelpTip>
      }
    >
      <div className="prices">
        {unpriced.value === null ? (
          unpriced.error ? (
            <Failed
              what="The models without a price could not be read."
              onRetry={unpriced.reload}
            />
          ) : (
            <Loading text="Reading what has no price…" />
          )
        ) : waiting.length === 0 ? (
          <p className="muted small">Every model has a price.</p>
        ) : (
          <>
            <p className="small text-warn">
              {`Without a price · ${plural(waiting.length, 'model')}`}
            </p>
            <ul className="prices-list">
              {waiting.map((m) => (
                <UnpricedRow
                  key={`${m.tool}:${m.model}`}
                  m={m}
                  onSave={(p) =>
                    save((cur) => ({
                      ...cur,
                      own: [...cur.own.filter((o) => o.model !== p.model), p],
                    }))
                  }
                />
              ))}
            </ul>
          </>
        )}
        {own.length > 0 && (
          <ul className="prices-list">
            {own.map((o) => (
              <li key={o.model} className="prices-row">
                <span className="prices-model">
                  <span className="mono">{`${o.model} (yours)`}</span>
                  <span className="muted small">
                    {`${usd(o.inputPerM)} in · ${usd(o.outputPerM)} out · ${usd(o.cachedInputPerM)} cache read · ${usd(o.cacheWritePerM)} cache write, per million`}
                  </span>
                </span>
                <span className="prices-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      void save((cur) => ({
                        ...cur,
                        own: cur.own.filter((x) => x.model !== o.model),
                      }))
                    }
                  >
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {prices && (
          <div className="prices-eur">
            <label htmlFor="prices-eur">1 USD =</label>
            <input
              id="prices-eur"
              className="field mono"
              inputMode="decimal"
              aria-label="Euros per dollar"
              value={eur}
              onChange={(e) => setEur(e.target.value)}
            />
            <span>EUR</span>
            <button
              type="button"
              className="btn btn-sm"
              disabled={
                eurValue === null ||
                eurValue === 0 ||
                eurValue === prices.usdToEur
              }
              onClick={() =>
                eurValue !== null &&
                void save((cur) => ({ ...cur, usdToEur: eurValue }))
              }
            >
              Save rate
            </button>
            <span className="muted small">
              A new rate prices this month’s cost records and budget again;
              earlier months keep theirs.
            </span>
          </div>
        )}
      </div>
    </Band>
  );
}
