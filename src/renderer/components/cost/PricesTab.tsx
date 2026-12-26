import { useState } from 'react';
import type { Rate } from '../../../shared/usage';
import { api } from '../../api';
import { NO_SUBSCRIBE, useLiveQuery } from '../../hooks/useLiveQuery';
import { Band } from '../home/Band';
import { Failed, Loading } from '../ui/LoadState';
import { CostServer } from './CostServer';
import { OwnPrices } from './OwnPrices';

/** A price with up to 3 decimals and no trailing zeros. */
const price = (n: number): string => String(Math.round(n * 1000) / 1000);

const tier = (r: Rate): string =>
  [
    r.minInputTokens > 0 ? `from ${r.minInputTokens} input tokens` : '',
    r.fast ? 'fast' : '',
  ]
    .filter(Boolean)
    .join(', ');

/** The list prices, long and rarely needed: read and shown once asked for. */
function ListPrices() {
  const [open, setOpen] = useState(false);
  return (
    <Band
      id="cost-list-prices"
      title="List prices"
      aside={
        <button
          type="button"
          className="btn btn-sm"
          aria-expanded={open}
          aria-label={`${open ? 'Hide' : 'Show'} the list prices`}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? 'Hide' : 'Show'}
        </button>
      }
    >
      <p className="muted small">
        What each model costs per million tokens. They come with Shellie; the
        prices you set are marked yours.
      </p>
      {open && <Rates />}
    </Band>
  );
}

function Rates() {
  const read = useLiveQuery(() => api().invoke('rates:list'), NO_SUBSCRIBE, []);
  if (read.value)
    return (
      <RatesTable
        rows={read.value.rates}
        officialAsOf={read.value.officialAsOf}
      />
    );
  return read.error ? (
    <Failed what="The rate table could not be read." onRetry={read.reload} />
  ) : (
    <Loading text="Reading the rate table…" />
  );
}

function RatesTable({
  rows,
  officialAsOf,
}: {
  rows: Rate[];
  officialAsOf: string;
}) {
  return (
    <>
      <div className="small muted" style={{ marginBottom: 6 }}>
        {`Official list prices as of ${officialAsOf} (USD per 1M tokens)`}
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="rates">
          <thead>
            <tr>
              <th>Model</th>
              <th>Matches</th>
              <th>Tier</th>
              <th>Input</th>
              <th>Cached input</th>
              <th>Cache write</th>
              <th>Output</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.label}</td>
                <td className="mono">{r.match.join(', ')}</td>
                <td>{tier(r)}</td>
                <td className="mono">{price(r.inputPerM)}</td>
                <td className="mono">{price(r.cachedInputPerM)}</td>
                <td className="mono">{price(r.cacheWritePerM)}</td>
                <td className="mono">{price(r.outputPerM)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** What AI requests are priced with, and the company's server the records go to. */
export function PricesTab() {
  return (
    <>
      <OwnPrices />
      <ListPrices />
      <CostServer />
    </>
  );
}
