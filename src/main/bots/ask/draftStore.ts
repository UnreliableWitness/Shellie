import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
  BOT_ASKS_KEPT,
  BotDraftSchema,
  noDraft,
  type BotDraft,
} from '../../../shared/botAsk';
import { writeJsonAtomic } from '../../fsRetry';

const FileSchema = z.object({
  format: z.literal(1),
  drafts: z.record(z.string(), BotDraftSchema),
});
type DraftFile = z.infer<typeof FileSchema>;

/**
 * The drafts of a project's bots and what was asked about them, on this computer only
 * (`<botsDir>/<project>/drafts.json`). A file nobody can read counts as no drafts: a draft is never worth more than
 * asking again.
 */
export function createDraftStore(botsDir: string) {
  const fileOf = (project: string) =>
    path.join(botsDir, project, 'drafts.json');
  const read = async (project: string): Promise<DraftFile> => {
    try {
      return FileSchema.parse(
        JSON.parse(await fs.readFile(fileOf(project), 'utf8')),
      );
    } catch {
      return { format: 1, drafts: {} };
    }
  };
  // One writer at a time per project, so two changes never read the same file and lose one.
  const queues = new Map<string, Promise<unknown>>();
  return {
    async all(project: string): Promise<Record<string, BotDraft>> {
      return (await read(project)).drafts;
    },
    async get(project: string, botId: string): Promise<BotDraft> {
      return (await read(project)).drafts[botId] ?? noDraft();
    },
    /** Reads, changes and writes a bot's draft; `fn` giving null takes the bot's entry away. */
    update(
      project: string,
      botId: string,
      fn: (d: BotDraft) => BotDraft | null,
    ): Promise<BotDraft | null> {
      const run = (queues.get(project) ?? Promise.resolve())
        .catch(() => undefined)
        .then(async () => {
          const file = await read(project);
          const made = fn(file.drafts[botId] ?? noDraft());
          const next = made && {
            ...made,
            asks: made.asks.slice(-BOT_ASKS_KEPT),
          };
          if (next) file.drafts[botId] = next;
          else delete file.drafts[botId];
          await writeJsonAtomic(fileOf(project), file);
          return next;
        });
      queues.set(project, run);
      return run;
    },
  };
}
export type DraftStore = ReturnType<typeof createDraftStore>;
