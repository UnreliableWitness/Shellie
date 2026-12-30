import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { OpenCodeReader } from './openCode';
import {
  createReadHandler,
  OpenCodeRemote,
  type ReadReply,
  type ReadRequest,
  type WorkerRequest,
  type WorkerLike,
} from './openCodeRemote';

class FakeWorker extends EventEmitter implements WorkerLike {
  sent: WorkerRequest[] = [];
  terminated = false;
  postMessage(m: WorkerRequest) {
    this.sent.push(m);
  }
  terminate() {
    this.terminated = true;
  }
  reply(m: ReadReply) {
    this.emit('message', m);
  }
}

const result = { records: [], cursor: 7, found: true };

function setup() {
  const workers: FakeWorker[] = [];
  const remote = new OpenCodeRemote(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  });
  return { remote, workers };
}

describe('OpenCodeRemote', () => {
  it('starts no worker until the first read', () => {
    const { remote, workers } = setup();
    remote.reader('db');
    expect(workers).toHaveLength(0);
  });

  it('sends a read to the worker and resolves with its answer', async () => {
    const { remote, workers } = setup();
    const page = { limit: 10 };
    const read = remote.reader('db', { since: 5 }).read(3, page);
    const sent = workers[0].sent[0];
    expect(sent).toMatchObject({
      file: 'db',
      options: { since: 5 },
      cursor: 3,
      page,
    });
    workers[0].reply({ id: sent.id, result });
    await expect(read).resolves.toEqual(result);
  });

  it('rejects a read the worker failed', async () => {
    const { remote, workers } = setup();
    const read = remote.reader('db').read(0);
    workers[0].reply({
      id: workers[0].sent[0].id,
      error: 'database is locked',
    });
    await expect(read).rejects.toThrow('database is locked');
  });

  it('lists the sessions in the worker', async () => {
    const { remote, workers } = setup();
    const listing = remote.reader('/no/such/opencode.db').allSessions();
    const sent = workers[0].sent[0];
    expect(sent).toMatchObject({ list: 'sessions' });
    workers[0].reply(createReadHandler()(sent));
    await expect(listing).resolves.toEqual([]);
  });

  it("reads sessions' turns in the worker", async () => {
    const { remote, workers } = setup();
    const reading = remote.reader('db').sessionWork(['a', 'b']);
    const sent = workers[0].sent[0];
    expect(sent).toMatchObject({ file: 'db', work: ['a', 'b'] });
    const turns = [[{ who: 'Ran' as const, text: 'Read', at: null }], []];
    const sessionWork = vi.fn(() => turns);
    const handle = createReadHandler(
      () => ({ sessionWork }) as unknown as OpenCodeReader,
    );
    workers[0].reply(handle(sent));
    await expect(reading).resolves.toEqual(turns);
    expect(sessionWork).toHaveBeenCalledWith(['a', 'b']);
  });

  describe('dreamTokens', () => {
    /** A database with `rounds` of messages of two projects' dreams and bots, and of others. */
    function database(rounds: number) {
      const file = path.join(
        mkdtempSync(path.join(os.tmpdir(), 'oc-remote-')),
        'opencode.db',
      );
      const db = new DatabaseSync(file);
      db.exec(
        'CREATE TABLE session (id TEXT, title TEXT, parent_id TEXT); CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT)',
      );
      const titles = [
        'Shellie dream p1: x',
        'Shellie dream p2: x',
        'Shellie bot p1: x',
        'Mine',
      ];
      titles.forEach((t, i) => {
        const add = db.prepare('INSERT INTO session VALUES (?, ?, ?)');
        add.run(`s${i}`, t, null);
        add.run(`c${i}`, 'A helper', `s${i}`);
      });
      let seed = 7;
      const random = (max: number) =>
        (seed = (seed * 48271) % 2147483647) % max;
      const write = () => {
        const add = db.prepare('INSERT INTO message VALUES (?, ?, ?, ?, ?)');
        // One transaction: Windows waits for the disk at every commit.
        db.exec('BEGIN');
        for (let i = 0; i < 50; i++) {
          const t = random(3000);
          add.run(
            `m${random(2 ** 30)}`,
            `${'sc'[random(2)]}${random(4)}`,
            t,
            t,
            JSON.stringify({
              role: random(9) ? 'assistant' : 'user',
              modelID: ['big', 'small'][random(2)],
              providerID: 'p',
              time: { created: t || 1, completed: random(9) ? t + 1 : null },
              tokens: {
                input: random(200_000),
                output: random(900),
                reasoning: random(50),
                cache: { read: random(9000), write: random(9000) },
              },
            }),
          );
        }
        db.exec('COMMIT');
      };
      for (let i = 0; i < rounds; i++) write();
      return { file, write, random };
    }
    /** The worker's side answers as soon as it is asked. */
    const answering = (handle = createReadHandler()) => {
      const asked: WorkerRequest[] = [];
      const remote = new OpenCodeRemote(() => {
        const w = new FakeWorker();
        w.postMessage = (m) => {
          asked.push(m);
          const reply = structuredClone(handle(m));
          queueMicrotask(() => w.reply(reply));
        };
        return w;
      });
      return { remote, asked };
    };

    it('says what the reader itself says, whatever was written in between', async () => {
      const { file, write, random } = database(4);
      const here = new OpenCodeReader(file);
      const later = answering().remote.reader(file, {}, here);
      for (let i = 0; i < 200; i++) {
        if (random(5) === 0) write();
        const since = random(2) * 1000;
        const args = [
          since,
          since + 1000 * (1 + random(2)),
          ['Shellie dream p1:', 'Shellie dream p2:', 'Shellie bot p1:'][
            random(3)
          ],
        ] as const;
        // A reader of its own, so nothing it kept can help.
        expect(await later.dreamTokens(...args)).toEqual(
          new OpenCodeReader(file).dreamTokens(...args),
        );
      }
    });

    it('tells the reader here, which then opens nothing until OpenCode wrote', async () => {
      const { file, write } = database(1);
      const here = new OpenCodeReader(file);
      const { remote, asked } = answering();
      const later = remote.reader(file, {}, here);
      const read = await later.dreamTokens(0, 3000, 'Shellie dream p1:');
      expect(here.keptDreams(0, 3000, 'Shellie dream p1:')).toEqual(read);
      expect(here.dreamTokens(0, 3000, 'Shellie dream p1:')).toEqual(read);
      await later.dreamTokens(0, 3000, 'Shellie dream p1:');
      expect(asked).toHaveLength(1);
      write();
      expect(here.keptDreams(0, 3000, 'Shellie dream p1:')).toBeNull();
      await later.dreamTokens(0, 3000, 'Shellie dream p1:');
      expect(asked).toHaveLength(2);
    });

    it('rejects when the read failed, and keeps nothing of it', async () => {
      const { file } = database(1);
      const here = new OpenCodeReader(file);
      const { remote, asked } = answering((m) => ({
        id: m.id,
        error: 'database is locked',
      }));
      const later = remote.reader(file, {}, here);
      for (const n of [1, 2]) {
        await expect(later.dreamTokens(0, 3000)).rejects.toThrow('locked');
        expect(asked).toHaveLength(n);
      }
      expect(here.keptDreams(0, 3000)).toBeNull();
    });
  });

  it('shares one worker between readers', () => {
    const { remote, workers } = setup();
    void remote.reader('db').read(0);
    void remote.reader('db', { since: 1 }).read(0);
    expect(workers).toHaveLength(1);
  });

  it.each(['error', 'exit'])(
    'rejects waiting reads on a worker %s and starts a new worker for the next read',
    async (event) => {
      const { remote, workers } = setup();
      const read = remote.reader('db').read(0);
      workers[0].emit(event, new Error('died'));
      await expect(read).rejects.toThrow();
      void remote.reader('db').read(0);
      expect(workers).toHaveLength(2);
    },
  );

  it('rejects a read when the worker cannot start', async () => {
    const remote = new OpenCodeRemote(() => {
      throw new Error('no worker');
    });
    await expect(remote.reader('db').read(0)).rejects.toThrow('no worker');
  });

  it('terminates the worker on stop and refuses later reads', async () => {
    const { remote, workers } = setup();
    const waiting = remote.reader('db').read(0);
    remote.stop();
    expect(workers[0].terminated).toBe(true);
    await expect(waiting).rejects.toThrow();
    await expect(remote.reader('db').read(0)).rejects.toThrow();
  });
});

describe('createReadHandler', () => {
  const request = (over: Partial<ReadRequest> = {}): ReadRequest => ({
    id: 1,
    file: 'db',
    options: {},
    cursor: 0,
    ...over,
  });

  it('answers from a real reader', () => {
    const handle = createReadHandler();
    expect(
      handle(request({ file: '/no/such/opencode.db', cursor: 4 })),
    ).toEqual({ id: 1, result: { records: [], cursor: 4, found: false } });
  });

  it('keeps one reader per database and options, so it remembers what it read', () => {
    const make = vi.fn(
      () => ({ read: () => result }) as unknown as OpenCodeReader,
    );
    const handle = createReadHandler(make);
    handle(request());
    handle(request({ id: 2 }));
    handle(request({ id: 3, options: { since: 9 } }));
    expect(make).toHaveBeenCalledTimes(2);
  });

  it('turns a failed read into an error answer', () => {
    const handle = createReadHandler(
      () =>
        ({
          read: () => {
            throw new Error('database is locked');
          },
        }) as unknown as OpenCodeReader,
    );
    expect(handle(request())).toEqual({ id: 1, error: 'database is locked' });
  });
});
