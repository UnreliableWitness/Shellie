import path from 'node:path';
import { z } from 'zod';
import { emptyAudit, type Audit } from '../../../shared/botAudit';
import {
  isLocked,
  readTextIfExists,
  realWait,
  withRetry,
  writeJsonAtomic,
  type Wait,
} from '../../fsRetry';

const weight = z.enum(['high', 'normal', 'low']);
const hashes = z.record(z.string(), z.string());

const PartSchema = z.object({
  n: z.number().int(),
  name: z.string(),
  repo: z.string(),
  weight,
  why: z.string(),
  folders: z.array(z.string()),
  byPerson: weight.optional(),
  leftOut: z.literal(true).optional(),
  look: z
    .object({
      at: z.string(),
      round: z.number().int(),
      trees: hashes,
      pages: hashes,
      more: z.boolean(),
    })
    .optional(),
  passed: z
    .object({
      round: z.number().int(),
      why: z.enum(['unchanged', 'failed', 'missing']),
    })
    .optional(),
  failures: z.number().int().optional(),
  againIn: z.number().int().optional(),
  unread: z.literal(true).optional(),
});

const FindingSchema = z.object({
  id: z.string(),
  title: z.string(),
  severity: z.enum(['high', 'medium', 'low']),
  repo: z.string(),
  file: z.string(),
  line: z.number().int(),
  wrong: z.string(),
  fix: z.string(),
  page: z.string().optional(),
  state: z.enum(['open', 'fine', 'gone']),
  foundAt: z.string(),
  seenAt: z.string(),
  fine: z
    .object({
      reason: z.string(),
      decision: z.string().nullable(),
      at: z.string(),
    })
    .optional(),
  reopened: z.string().optional(),
  gone: z.object({ why: z.string(), at: z.string() }).optional(),
  item: z
    .object({
      id: z.number().int(),
      repo: z.string().nullable(),
      url: z.string(),
      at: z.string(),
    })
    .optional(),
});

const AuditSchema: z.ZodType<Audit> = z.object({
  format: z.literal(1),
  every: z.enum(['day', 'week', 'month']),
  round: z.number().int(),
  plannedAt: z.string().nullable(),
  lastAt: z.string().nullable(),
  parts: z.array(PartSchema),
  uncovered: z.array(
    z.object({ repo: z.string(), folder: z.string(), files: z.number().int() }),
  ),
  findings: z.array(FindingSchema),
  basis: z
    .object({ at: z.string(), trees: hashes, pages: z.string() })
    .optional(),
  numbered: z.number().int().optional(),
});

/** The file is there and cannot be read, or is not an audit this Shellie reads; it is left as it is, never replaced. */
export class AuditUnreadable extends Error {
  constructor(
    readonly file: string,
    options?: ErrorOptions,
  ) {
    super(`Shellie cannot read ${file}`, options);
  }
}

/**
 * A project's audit in `<root>/<project>/audit.json` (`root` is `botsDirOf(userData)`). Its findings and what a
 * person said of them exist nowhere else, so this is no `JsonFileStore`, which starts over on a corrupt file.
 */
export function createAuditStore(root: string, wait: Wait = realWait) {
  let queue: Promise<unknown> = Promise.resolve();

  const fileOf = (project: string): string => {
    if (!/^[\w-]+$/.test(project))
      throw new Error(`Not a project id: ${project}`);
    return path.join(root, project, 'audit.json');
  };

  const read = async (project: string): Promise<Audit> => {
    const file = fileOf(project);
    const text = await withRetry(
      () => readTextIfExists(file),
      isLocked,
      wait,
    ).catch((cause: unknown) => {
      throw new AuditUnreadable(file, { cause });
    });
    if (text === null) return emptyAudit();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      // Reported below, like any other file that is not an audit.
    }
    if (!AuditSchema.safeParse(json).success) throw new AuditUnreadable(file);
    // What the file holds, not what the schema kept of it: a later Shellie's extra fields must not be lost.
    return json as Audit;
  };

  return {
    read,
    /** Changes run one after the other, so none is lost under another. */
    change(project: string, fn: (a: Audit) => Audit): Promise<Audit> {
      const run = queue.then(async () => {
        const next = fn(await read(project));
        // Written, it would be a file that nobody reads any more, with every finding in it.
        if (!AuditSchema.safeParse(next).success)
          throw new Error(
            'A change of the audit does not fit, so it was not kept',
          );
        await writeJsonAtomic(fileOf(project), next);
        return next;
      });
      queue = run.catch(() => undefined);
      return run;
    },
  };
}
