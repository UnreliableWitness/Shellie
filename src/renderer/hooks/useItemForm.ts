import { useEffect, useState } from 'react';
import {
  type ItemAsked,
  type ItemField,
  type ItemPlaces,
  refusedFields,
} from '../../shared/workItemForm';
import { botError } from '../components/bots/useBotActions';

/**
 * A new work item as a person writes it: title, text, type, place, and what the project asks of a type. What it only
 * asks in some cases shows once the tracker refuses because of it (`refusedWith`).
 */
export function useItemForm<F extends ItemPlaces>(o: {
  /** What it can be; asked again when `of` changes, and not while that is null. */
  load: () => Promise<F>;
  loadFields: (type: string) => Promise<ItemField[]>;
  of: string | null;
  title?: string;
  text?: string;
}) {
  const { load, loadFields, of } = o;
  const [form, setForm] = useState<F | null>(null);
  const [title, setTitle] = useState(o.title ?? '');
  const [text, setText] = useState(o.text ?? '');
  const [type, setType] = useState('');
  const [repo, setRepoOnly] = useState<string | null>(null);
  const [publicOk, setPublicOk] = useState(false);
  /** What the project asks for, and of which type that is said; null while it is asked. */
  const [asks, setAsks] = useState<ItemField[] | null>(null);
  const [refused, setRefused] = useState<ReadonlySet<string>>(new Set());
  const [filled, setFilled] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  /** Why it could not be asked what the item can be; `tries` asks again. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (of === null) return;
    let live = true;
    void load().then(
      (f) => {
        if (!live) return;
        setForm(f);
        setType(f.type);
        setRepoOnly(f.repo);
      },
      (e: unknown) => live && setLoadError(botError(e)),
    );
    return () => {
      live = false;
    };
    // `of` stands for what `load` asks about.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [of, tries]);

  useEffect(() => {
    if (of === null || type === '') return;
    let live = true;
    setAsks(null);
    void loadFields(type).then(
      (f) => live && setAsks(f),
      // The item can still be made: the tracker says what is missing.
      () => live && setAsks([]),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [of, type]);

  const shown = (asks ?? []).filter((f) => f.required || refused.has(f.id));
  const place = form?.places.find((p) => p.repo === repo);
  const isPublic = place?.isPublic === true;
  return {
    form,
    title,
    setTitle: setTitle as (v: string) => void,
    text,
    setText: setText as (v: string) => void,
    type,
    setType,
    repo,
    setRepo: (next: string | null) => {
      setRepoOnly(next);
      // Said of the other repository, not of this one.
      setPublicOk(false);
    },
    publicOk,
    setPublicOk,
    shown,
    filled,
    fill: (id: string, value: string) =>
      setFilled((was) => ({ ...was, [id]: value })),
    place,
    isPublic,
    isReady:
      place !== undefined &&
      title.trim() !== '' &&
      text.trim() !== '' &&
      asks !== null &&
      shown.every((f) => (filled[f.id] ?? '').trim() !== '') &&
      (!isPublic || publicOk),
    asked: (): ItemAsked => ({
      title,
      text,
      type,
      repo,
      publicOk,
      ...(shown.length
        ? { fields: Object.fromEntries(shown.map((f) => [f.id, filled[f.id]])) }
        : {}),
    }),
    error: error ?? loadError,
    /** Asks again what the item can be; null when that is known or still asked. */
    askAgain:
      loadError === null
        ? null
        : () => {
            setLoadError(null);
            setTries((n) => n + 1);
          },
    clearError: () => setError(null),
    /** Says why it was not made, and shows the fields that the refusal is about. */
    refusedWith: (e: unknown) => {
      const why = botError(e);
      const more = refusedFields(why, asks ?? []).filter(
        (f) => !shown.includes(f),
      );
      setRefused(new Set([...refused, ...more.map((f) => f.id)]));
      setError(
        more.length
          ? `The project also asks for ${more.map((f) => f.name).join(', ')}.`
          : why,
      );
    },
  };
}

export type ItemFormState = ReturnType<typeof useItemForm>;
