/** A plain object (not null, not an array), its fields still unknown. */
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** `v` when it is a plain object, else null. */
export const asRecord = (v: unknown): Record<string, unknown> | null =>
  isRecord(v) ? v : null;
