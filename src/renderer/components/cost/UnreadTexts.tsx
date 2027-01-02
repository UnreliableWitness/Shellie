import { useState } from 'react';
import type { CostReportQuery } from '../../../shared/costReport';
import type { UnreadText } from '../../../shared/invoiceText';
import { plural } from '../../../shared/text';
import { api } from '../../api';
import { useInvoiceText } from '../../hooks/useInvoiceText';
import { useLiveQuery } from '../../hooks/useLiveQuery';
import { useStore } from '../../store';

function Row({ task }: { task: UnreadText }) {
  const invoice = useInvoiceText(task.taskId, false);
  const openTask = useStore((s) => s.openTask);
  const v = invoice.view;
  const has = invoice.text !== '';
  // It leaves the list once that is read again.
  const isDecided = v?.state === 'none' || (v?.read && has);
  return (
    <li aria-label={task.name}>
      <div className="unread-words">
        <button
          type="button"
          className="link small"
          aria-label={`Open ${task.name}`}
          onClick={() => openTask(task.taskId)}
        >
          {task.name}
        </button>
        {v && (
          <span className={has ? '' : 'muted'}>
            {invoice.isWriting
              ? 'Writing it from what was done.'
              : has
                ? invoice.text
                : v.why
                  ? `No draft: ${v.why}.`
                  : 'No text yet.'}
          </span>
        )}
      </div>
      {v && !invoice.isWriting && !isDecided && (
        <div className="unread-actions">
          {has ? (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void invoice.read()}
            >
              Looks right
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void invoice.write()}
            >
              Write it
            </button>
          )}
          <button
            type="button"
            className="btn btn-subtle btn-sm"
            onClick={() => void invoice.none()}
          >
            No text
          </button>
        </div>
      )}
    </li>
  );
}

/**
 * What the Work items export leaves out for the period and filters shown: finished tasks whose text nobody has read, or
 * that have none yet. Nothing when there are none.
 */
export function UnreadTexts({ query }: { query: CostReportQuery }) {
  const [isOpen, setOpen] = useState(false);
  const { from, to, billableOnly } = query;
  const { value, error } = useLiveQuery<UnreadText[]>(
    () => api().invoke('invoice:unread', query),
    (refetch) => api().on('invoice:changed', refetch),
    [from, to, billableOnly],
    { throttleMs: 300 },
  );
  if (!value && error)
    return (
      <p className="muted small">
        Which texts are missing from the work items export could not be read.
      </p>
    );
  if (!value?.length) return null;
  const unread = value.filter((t) => t.hasText).length;
  const without = value.length - unread;
  const parts = [
    ...(unread ? [`${plural(unread, 'text')} that nobody has read yet`] : []),
    ...(without ? [`${plural(without, 'finished task')} without a text`] : []),
  ];
  return (
    <section className="unread-texts" aria-label="Texts for the invoice">
      <p className="small">
        <span>{`Not in the work items export: ${parts.join(', ')}.`}</span>{' '}
        <button
          type="button"
          className="link small"
          aria-expanded={isOpen}
          onClick={() => setOpen((v) => !v)}
        >
          {isOpen ? 'Hide them' : 'Show them'}
        </button>
      </p>
      {isOpen && (
        <ul>
          {value.map((t) => (
            <Row key={t.taskId} task={t} />
          ))}
        </ul>
      )}
    </section>
  );
}
