export type TrackerErrorKind =
  | 'unauthorized'
  | 'not-found'
  | 'unreachable'
  | 'conflict'
  | 'http';

/** A failed call to an issue tracker, classified the same for every provider. */
export class TrackerError extends Error {
  constructor(
    readonly kind: TrackerErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'TrackerError';
  }
}
