/** Key of the envelope the preload wraps a call's arguments in, so main knows when the renderer sent it. */
export const SENT_AT_KEY = '__shellieSentAt';

export interface SentEnvelope {
  [SENT_AT_KEY]: number;
  args: unknown[];
}

/** The arguments of one call, wrapped with the time (`Date.now()`) the renderer sent it. */
export const wrapSent = (args: unknown[], sentAt: number): SentEnvelope => ({
  [SENT_AT_KEY]: sentAt,
  args,
});

/** A call's own arguments and its send time; arguments that are not one envelope are passed as they are. */
export function unwrapSent(args: unknown[]): {
  args: unknown[];
  sentAt: number | null;
} {
  const only = args.length === 1 ? args[0] : null;
  if (
    only &&
    typeof only === 'object' &&
    typeof (only as SentEnvelope)[SENT_AT_KEY] === 'number' &&
    Array.isArray((only as SentEnvelope).args)
  )
    return {
      args: (only as SentEnvelope).args,
      sentAt: (only as SentEnvelope)[SENT_AT_KEY],
    };
  return { args, sentAt: null };
}
