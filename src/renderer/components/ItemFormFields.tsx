import type { Ref } from 'react';
import {
  ITEM_FIELD_MAX,
  ITEM_TEXT_MAX,
  ITEM_TITLE_MAX,
} from '../../shared/workItemForm';
import type { ItemFormState } from '../hooks/useItemForm';

/** The fields of a new work item (`useItemForm`), and who can read it. */
export function ItemFormFields({
  f,
  busy,
  note,
  titleRef,
}: {
  f: ItemFormState;
  busy: boolean;
  /** What to mind, where everyone who sees the project can read it. */
  note: string;
  titleRef?: Ref<HTMLInputElement>;
}) {
  const inRepos = f.form?.places.some((p) => p.repo !== null) ?? false;
  return (
    <>
      <label className="has-note">
        Title
        <input
          ref={titleRef}
          className="field"
          maxLength={ITEM_TITLE_MAX}
          readOnly={busy}
          value={f.title}
          onChange={(e) => f.setTitle(e.target.value)}
        />
      </label>
      <label className="has-note">
        Text
        <textarea
          className="field"
          rows={10}
          maxLength={ITEM_TEXT_MAX}
          readOnly={busy}
          value={f.text}
          onChange={(e) => f.setText(e.target.value)}
        />
      </label>
      {f.form ? (
        <div className="audit-item-choices">
          <label className="has-note">
            Type
            <select
              className="field"
              disabled={busy}
              value={f.type}
              onChange={(e) => f.setType(e.target.value)}
            >
              {f.form.types.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          {inRepos && (
            <label className="has-note">
              Repository
              <select
                className="field"
                disabled={busy}
                value={f.repo ?? ''}
                onChange={(e) => f.setRepo(e.target.value || null)}
              >
                {f.repo === null && <option value="">Choose one</option>}
                {f.form.places.map((p) => (
                  <option key={p.repo}>{p.repo}</option>
                ))}
              </select>
            </label>
          )}
          {f.shown.map((ask) => {
            const field = {
              className: 'field',
              value: f.filled[ask.id] ?? '',
              onChange: (e: { target: { value: string } }) =>
                f.fill(ask.id, e.target.value),
            };
            return (
              <label key={ask.id} className="has-note">
                {ask.name}
                {ask.values.length ? (
                  <select {...field} disabled={busy}>
                    <option value="">Choose one</option>
                    {ask.values.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    {...field}
                    maxLength={ITEM_FIELD_MAX}
                    readOnly={busy}
                  />
                )}
              </label>
            );
          })}
        </div>
      ) : (
        <p className="muted" role="status">
          {f.askAgain ? (
            <button type="button" className="btn btn-sm" onClick={f.askAgain}>
              Try again
            </button>
          ) : (
            'Asking what it can be…'
          )}
        </p>
      )}
      {f.form?.places.length === 0 && (
        <p>
          Shellie knows no repository of this project on this computer, so there
          is nowhere to make it. Add one first.
        </p>
      )}
      {f.place &&
        (f.isPublic ? (
          <label className="checkbox">
            <input
              type="checkbox"
              checked={f.publicOk}
              disabled={busy}
              onChange={(e) => f.setPublicOk(e.target.checked)}
            />
            <span>
              <strong>Everyone on the internet can read this.</strong> I want it
              there all the same.
            </span>
          </label>
        ) : (
          <p>
            <strong>Everyone who sees the project can read this.</strong>{' '}
            <span className="muted">
              {f.place.isPublic === null &&
                'Shellie could not tell whether that is everyone on the internet. '}
              {note}
            </span>
          </p>
        ))}
    </>
  );
}
