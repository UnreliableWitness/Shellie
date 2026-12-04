/**
 * What the usage receiver and the terminal host's spool (which stands in for it while Shellie is away) share. No
 * electron and no zod here: the spool runs in the terminal host, on plain Node.
 */

/** The largest body either takes: a request main would refuse is not spooled either. */
export const USAGE_BODY_LIMIT = 5 * 1024 * 1024;

/** A request header's value; undefined when it is missing, repeated or empty. */
export const header = (v: string | string[] | undefined): string | undefined =>
  typeof v === 'string' && v !== '' ? v : undefined;
