import fs from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { claudeSessionFile } from '../../services/claudeSessions';
import { TerminalManager } from '../../services/TerminalManager';
import { readClaudeTurns, type TurnAt } from '../../sessions/claudeTranscript';
import type { LaunchDef } from '../../tasks/agentLaunch';
import {
  addOrigin,
  cleanupTempRepos,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { ownOpencodeHome } from '../../test-helpers/opencodeHome';
import {
  addWorktree,
  dropAgentEnv,
  FREE,
  MODEL,
  OPENCODE,
  realBuilder,
  realNumbers,
  telemetryReceiver,
} from '../../test-helpers/realBot';
import { tempTerminalHosts } from '../../test-helpers/terminalHost';
import { buildLogId, type BuildAgentCall } from './buildAgent';

/**
 * A conversation of the builder that goes there and back, for real: begun without a screen, gone on with by a person in a
 * tab, and gone on with by the builder again, which has to know what was said in both. Never part of the suite:
 *
 *   SHELLIE_REAL_BOT=claude-code:haiku npx vitest run src/main/bots/implement/realHandBack.test.ts
 *   SHELLIE_REAL_BOT=opencode:opencode/big-pickle npx vitest run src/main/bots/implement/realHandBack.test.ts
 *
 * Claude Code runs on the subscription this computer is signed in with, OpenCode in folders of its own and with its free
 * model only. SHELLIE_REAL_BOT_OUT names a file for the numbers; what the agents and the tabs printed goes beside it.
 */
const CODE_WORD = 'PLUMTREE';
const PERSONS_WORD = 'QUINCE';
const SAID = `The person's word is ${PERSONS_WORD}. Answer only: ok`;

const TRUST = /trustthis(folder|repository)\?/i;

const MINUTE = 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The first thing `look` gives that is not null; what the screen shows when it takes too long. */
async function until<T>(
  what: string,
  look: () => Promise<T | null> | T | null,
  screen: () => string,
  ms = 2 * MINUTE,
): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const found = await look();
    if (found !== null) return found;
  }
  throw new Error(`Waited too long for ${what}. The tab shows:\n${screen()}`);
}

const hosts = tempTerminalHosts();
afterAll(async () => {
  await hosts.stopAll();
  cleanupTempRepos();
});

describe.skipIf(!MODEL)('a conversation of a real builder', () => {
  it(
    'goes on in a tab of a person, and then in the builder again',
    async () => {
      expect([...FREE, 'claude-code:haiku']).toContain(OPENCODE ?? MODEL);
      expect(process.env.ANTHROPIC_API_KEY).toBeUndefined();
      dropAgentEnv();

      const repo = makeRepo('shop');
      const root = path.dirname(repo);
      if (OPENCODE) ownOpencodeHome(root);
      addOrigin(repo);
      const receiver = await telemetryReceiver();
      const { task, launch, agent, reader } = realBuilder({
        repo,
        worktree: addWorktree(repo),
        port: receiver.port,
        // The app gives a Claude Code tab that goes on no model: it could take the person's own, which costs more.
        terminalEnv: OPENCODE ? {} : { ANTHROPIC_MODEL: 'haiku' },
      });
      const terminals = new TerminalManager(hosts.client());

      const { numbers, add } = realNumbers();

      const out = path.join(root, 'build', 'out');
      const report = path.join(out, 'report.json');
      const call = async (
        name: string,
        resume: string | null,
        prompt: string,
      ) => {
        const lines: string[] = [];
        const sessions: string[] = [];
        const began = Date.now();
        const end = await agent.run({
          kind: 'build',
          resume,
          prompt,
          timeLeftMs: 8 * MINUTE,
          task,
          build: { id: 'b1', bot: 'implementer' },
          model: OPENCODE ?? MODEL,
          out,
          practising: true,
          log: { project: 'real', id: buildLogId('b1', 'build', 1) },
          mask: (t) => t,
          heard: {
            session: async (id) => void sessions.push(id),
            mark: async () => undefined,
            used: async () => undefined,
          },
          signal: new AbortController().signal,
          onLine: (l) => lines.push(l),
        } satisfies BuildAgentCall);
        /** The sessions the agent itself names. */
        const named = new Set(
          lines.flatMap((l) => {
            const e = JSON.parse(l) as Record<string, unknown>;
            const id = e.session_id ?? e.sessionID;
            return typeof id === 'string' ? [id] : [];
          }),
        );
        add(
          name,
          { ms: Date.now() - began, end, sessions, named: [...named] },
          lines.join('\n'),
        );
        if (end.end !== 'report') throw new Error(JSON.stringify(end));
        return { text: end.text, sessions, named: [...named] };
      };

      /** Opens the session in a tab as the app does, does `then` when it waits for the person, and ends it. */
      const tab = async (
        id: string,
        session: string,
        then: (t: {
          write: (text: string) => void;
          turns: () => Promise<TurnAt[]>;
          screen: () => string;
        }) => Promise<Record<string, unknown>>,
      ): Promise<TurnAt[]> => {
        const def: LaunchDef = OPENCODE
          ? { kind: 'opencode', label: 'OpenCode', sessionId: session }
          : { kind: 'claude', label: 'Claude', sessionId: session };
        const file = OPENCODE ? null : claudeSessionFile(session);
        if (!OPENCODE) expect(file).not.toBeNull();
        const size = file ? fs.statSync(file).size : 0;
        const opened = Date.now();
        const turns = async (): Promise<TurnAt[]> =>
          file
            ? (await readClaudeTurns(file, { fromByte: size })).turns
            : reader.turnsSince(session, opened);
        const start = launch.build(
          task,
          def,
          await launch.prepare(task, def),
          // As `openClaude` and `openOpencode` do for a session that goes on.
          { resume: true, ...(OPENCODE ? { opencodeModel: OPENCODE } : {}) },
        );
        expect(start.args.join(' ')).toContain(session);
        let last = Date.now();
        const heard = (of: string) => {
          if (of === id) last = Date.now();
        };
        terminals.on('data', heard);
        await terminals.spawn({ id, taskId: task.id, ...start });
        const screen = () =>
          stripVTControlCharacters(terminals.buffer(id) ?? '');
        /** Without spaces: words on the screen stand apart by moves of the cursor. */
        const shown = () => screen().replace(/\s/g, '');
        /** It says nothing any more. */
        const settled = (what: string) =>
          until(
            what,
            () => {
              if (!terminals.isRunning(id))
                throw new Error(`The tab ended by itself:\n${screen()}`);
              return screen().trim() && Date.now() - last > 3_000 ? true : null;
            },
            screen,
          );
        let n: Record<string, unknown> = {};
        const use = async () => {
          await settled('the tab to open');
          // Claude Code asks a person this once for each repository; the builder without a screen is not asked. The
          // repository is this test's own. "No, exit" is what Enter alone would choose.
          const asksTrust = TRUST.test(shown());
          if (asksTrust) {
            const before = screen().length;
            terminals.write(id, '\x1b[B');
            await until(
              'the answer about trust to be chosen',
              // Without colours only the mark is drawn again, not the line it moves to.
              () => (screen().slice(before).includes('❯') ? true : null),
              screen,
              10_000,
            );
            terminals.write(id, '\r');
            await sleep(500);
            await settled('the conversation after the question about trust');
          }
          n = { asksTrust, readyMs: Date.now() - opened };
          // It shows the conversation of the builder, not a new one or a question.
          expect(shown()).toContain(CODE_WORD);
          Object.assign(
            n,
            await then({
              write: (text) => terminals.write(id, text),
              turns,
              screen,
            }),
          );
        };
        const failed = await use().then(
          () => null,
          (e: unknown) => ({ e }),
        );
        // The tab ends whatever happened, and what goes wrong there does not hide what went wrong before.
        try {
          const printed = terminals.buffer(id) ?? '';
          const ending = Date.now();
          const ended = await terminals.end(id);
          const endMs = Date.now() - ending;
          terminals.off('data', heard);
          add(
            id,
            {
              ...n,
              command: start.args.at(-1),
              endMs,
              ended,
              turns: await turns(),
              grewBytes: file ? fs.statSync(file).size - size : null,
            },
            printed,
          );
          expect(ended).toBe(true);
        } catch (e) {
          if (!failed) throw e;
        }
        if (failed) throw failed.e;
        return turns();
      };

      try {
        const first = await call(
          'first',
          null,
          `The code word of this job is ${CODE_WORD}. Remember it: you are asked for it later. There is nothing to build yet, so change nothing, and write the word in no file.

Write the file \`${report}\` with exactly \`{"result":"done"}\` and end.`,
        );
        expect(first.sessions).toHaveLength(1);
        const [session] = first.sessions;

        expect(await tab('looked', session, async () => ({}))).toEqual([]);

        const spoken = await tab('spoken', session, async (t) => {
          t.write(SAID);
          // Enter in the same breath is taken for a line break of pasted text.
          await sleep(1_000);
          t.write('\r');
          const sent = Date.now();
          const answer = await until(
            'the answer in the transcript',
            async () =>
              (await t.turns()).find((x) => x.who !== 'Developer') ?? null,
            t.screen,
          );
          return { answerSeenMs: Date.now() - sent, answerAt: answer.at };
        });
        expect(spoken.map((t) => t.who)).toEqual([
          'Developer',
          OPENCODE ? 'Agent' : 'Claude',
        ]);
        expect(spoken[0].text).toContain(PERSONS_WORD);

        const last = await call(
          'last',
          session,
          `Go on with the job. Write the file \`${report}\` with \`{"result":"done","codeWord":"…","personsWord":"…"}\` and end: the code word of this job as you were given it at the start, and the word the person told you since. Take both from this conversation, and look for them in no file. Write null for one you do not know.`,
        );
        expect.soft(last.text).toContain(CODE_WORD);
        expect.soft(last.text).toContain(PERSONS_WORD);
        // Only another session than the one it was to go on in would be told.
        expect.soft(last.sessions).toEqual([]);
        expect.soft(last.named).toEqual([session]);
      } finally {
        console.log(JSON.stringify(numbers, null, 1));
        receiver.close();
      }
    },
    25 * MINUTE,
  );
});
