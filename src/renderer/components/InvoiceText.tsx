import { useState } from 'react';
import { INVOICE_LANGUAGES, INVOICE_TEXT_MAX } from '../../shared/invoiceText';
import { andList } from '../../shared/text';
import type { useInvoiceText } from '../hooks/useInvoiceText';

type Invoice = ReturnType<typeof useInvoiceText>;
const OTHER = '';

/** The language of the project's texts: one of a few, or one that is typed. */
function Language({ invoice, busy }: { invoice: Invoice; busy: boolean }) {
  const [other, setOther] = useState<string | null>(null);
  const now = invoice.view!.language;
  const offered = [
    ...INVOICE_LANGUAGES,
    ...((INVOICE_LANGUAGES as readonly string[]).includes(now) ? [] : [now]),
  ];
  if (other !== null)
    return (
      <form
        className="invoice-language"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          void invoice.language(other).then((v) => v && setOther(null));
        }}
      >
        <input
          className="field"
          aria-label="Another language"
          placeholder="Such as Italian"
          autoFocus
          maxLength={40}
          value={other}
          onChange={(e) => setOther(e.target.value)}
        />
        <button
          type="submit"
          className="btn btn-sm"
          disabled={busy || other.trim() === ''}
        >
          Use it
        </button>
        <button
          type="button"
          className="btn btn-subtle btn-sm"
          onClick={() => setOther(null)}
        >
          Cancel
        </button>
      </form>
    );
  return (
    <label className="invoice-language small">
      Language
      <select
        className="field"
        title="For every task of this project"
        value={now}
        disabled={busy}
        onChange={(e) =>
          e.target.value === OTHER
            ? setOther('')
            : void invoice.language(e.target.value)
        }
      >
        {offered.map((l) => (
          <option key={l} value={l}>
            {l}
          </option>
        ))}
        <option value={OTHER}>Another language</option>
      </select>
    </label>
  );
}

function stateLine(invoice: Invoice, finished: boolean): string {
  const v = invoice.view!;
  if (invoice.isWriting)
    return finished
      ? 'Writing it from what was done.'
      : 'Writing it from what was done. Finish does not wait for it: you then find it on the finished task.';
  if (invoice.text === '')
    return v.state === 'failed'
      ? `No draft: ${v.why}. Write it yourself, or try again.`
      : v.state === 'none'
        ? 'This task has no text for the invoice.'
        : 'No text yet.';
  const failed = v.why ? ` The new draft failed: ${v.why}.` : '';
  if (finished && !v.read)
    return `Nobody has read this yet, so it is not for the invoice.${failed}`;
  if (invoice.isTyped) return `In your words.${failed}`;
  return finished
    ? `Drafted from what was done, and read.${failed}`
    : `Drafted from what was done. Check it before you finish.${failed}`;
}

/**
 * What a customer reads about the task on an invoice: at Finish and, with `finished`, on the finished task. Nothing for
 * a task of no project.
 */
export function InvoiceText({
  invoice,
  busy = false,
  finished = false,
}: {
  invoice: Invoice;
  busy?: boolean;
  finished?: boolean;
}) {
  const [isSure, setSure] = useState<'ask' | null>(null);
  const v = invoice.view;
  if (!v?.asked) return null;
  const write = () => {
    setSure(null);
    void invoice.write();
  };
  return (
    <section
      className={finished ? 'done-invoice' : 'finish-section'}
      aria-label="For the invoice"
    >
      <div className="invoice-head">
        <h2>For the invoice</h2>
        <Language invoice={invoice} busy={busy} />
      </div>
      <div className="muted">What the customer reads about this work.</div>
      <textarea
        className="field invoice-text"
        aria-label="Text for the invoice"
        rows={3}
        maxLength={INVOICE_TEXT_MAX}
        value={invoice.text}
        disabled={busy}
        onChange={(e) => invoice.type(e.target.value)}
      />
      <div className="invoice-foot">
        <span className="small muted" role="status">
          {stateLine(invoice, finished)}
        </span>
        {isSure ? (
          <span className="invoice-sure small">
            Replace what you wrote?
            <button type="button" className="btn btn-sm" onClick={write}>
              Replace it
            </button>
            <button
              type="button"
              className="btn btn-subtle btn-sm"
              onClick={() => setSure(null)}
            >
              Keep it
            </button>
          </span>
        ) : (
          <>
            {finished &&
              !v.read &&
              invoice.text !== '' &&
              !invoice.isWriting && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void invoice.read()}
                >
                  Looks right
                </button>
              )}
            {!invoice.isWriting && (
              <button
                type="button"
                className="btn btn-subtle btn-sm"
                disabled={busy}
                onClick={() => (invoice.isTyped ? setSure('ask') : write())}
              >
                {invoice.text === '' ? 'Write it' : 'Write again'}
              </button>
            )}
          </>
        )}
      </div>
      {v.notRead.length > 0 && (
        <div className="small muted">
          {`Shellie cannot read conversations in ${andList(v.notRead)}, so a draft leaves out what was only said there.`}
        </div>
      )}
    </section>
  );
}
