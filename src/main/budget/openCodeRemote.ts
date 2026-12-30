import { errorMessage } from '../../shared/errors';
import type { FoundSession } from '../sessions/allSessions';
import type { WorkTurn } from '../sessions/workDigest';
import { OpenCodeReader } from './openCode';

type ReaderOptions = { since?: number };
type ReadArgs = Parameters<OpenCodeReader['read']>;
type OpenCodeReadResult = ReturnType<OpenCodeReader['read']>;
/** What the budget and the ledger need of a reader: the worker's answers later, a test's at once. */
export type OpenCodeRead = (
  ...args: ReadArgs
) => OpenCodeReadResult | Promise<OpenCodeReadResult>;

export type ReadRequest = {
  id: number;
  file: string;
  options: ReaderOptions;
  cursor: number;
  page?: ReadArgs[1];
};
/** Asks for `allSessions` in place of a read. */
type ListRequest = Pick<ReadRequest, 'id' | 'file' | 'options'> & {
  list: 'sessions';
};
/** Asks for `sessionWork` of these sessions. */
type WorkRequest = Pick<ReadRequest, 'id' | 'file' | 'options'> & {
  work: readonly string[];
};
/** The reader's other questions, asked by name. */
type Call =
  | 'stampedDreams'
  | 'sessionModels'
  | 'writtenPaths'
  | 'sessionIds'
  | 'sessionTexts'
  | 'sessionTurns'
  | 'latestSession'
  | 'turnsSince'
  | 'sessionFolder'
  | 'sessionTitled';
type CallRequest = Pick<ReadRequest, 'id' | 'file' | 'options'> & {
  call: Call;
  args: readonly unknown[];
};
export type WorkerRequest =
  | ReadRequest
  | ListRequest
  | WorkRequest
  | CallRequest;
type WorkerResult =
  | OpenCodeReadResult
  | FoundSession[]
  | WorkTurn[][]
  | ReturnType<OpenCodeReader[Call]>;

/** A reader's questions, answered at once (a test's) or later (the worker's). A failed read throws or rejects. */
export type OpenCodeAsk = {
  [K in Call | 'dreamTokens']: (
    ...args: Parameters<OpenCodeReader[K]>
  ) => ReturnType<OpenCodeReader[K]> | Promise<ReturnType<OpenCodeReader[K]>>;
};
export type ReadReply =
  | { id: number; result: WorkerResult }
  | { id: number; error: string };

/** The subset of a worker_threads Worker used here. */
export type WorkerLike = {
  postMessage(message: WorkerRequest): void;
  on(event: 'message', listener: (reply: ReadReply) => void): unknown;
  on(event: 'error' | 'exit', listener: (arg: unknown) => void): unknown;
  terminate(): unknown;
};

/** The worker's side: one reader per database and options, so each keeps what it has already read. */
export function createReadHandler(
  make: (file: string, options: ReaderOptions) => OpenCodeReader = (f, o) =>
    new OpenCodeReader(f, o),
): (request: WorkerRequest) => ReadReply {
  const readers = new Map<string, OpenCodeReader>();
  return (m) => {
    try {
      const key = `${m.file}\0${m.options.since ?? ''}`;
      let reader = readers.get(key);
      if (!reader) readers.set(key, (reader = make(m.file, m.options)));
      const result =
        'list' in m
          ? reader.allSessions()
          : 'work' in m
            ? reader.sessionWork(m.work)
            : 'call' in m
              ? (
                  reader[m.call] as (
                    ...args: readonly unknown[]
                  ) => WorkerResult
                )(...m.args)
              : reader.read(m.cursor, m.page);
      return { id: m.id, result };
    } catch (e) {
      return { id: m.id, error: errorMessage(e) };
    }
  };
}

/**
 * OpenCode's `message` table has no index on `time_updated`, so a read scans the whole table (over a second on
 * Windows with 19k messages), and node:sqlite is synchronous. Reads therefore run in a worker thread: on the main
 * process they froze the whole window. The worker starts on the first read and again after it dies.
 */
export class OpenCodeRemote {
  private worker: WorkerLike | null = null;
  private nextId = 0;
  private stopped = false;
  private readonly waiting = new Map<
    number,
    {
      resolve: (r: WorkerResult) => void;
      reject: (e: Error) => void;
    }
  >();

  constructor(private readonly spawn: () => WorkerLike) {}

  /**
   * `here`: this process's own reader of the same file, for callers that must answer at once. It is told what the
   * worker counted, so it opens the database only when OpenCode wrote since.
   */
  reader(file: string, options: ReaderOptions = {}, here?: OpenCodeReader) {
    const call =
      <K extends Call>(name: K) =>
      (
        ...args: Parameters<OpenCodeReader[K]>
      ): Promise<ReturnType<OpenCodeReader[K]>> =>
        this.ask((id) => ({ id, file, options, call: name, args }));
    const stampedDreams = call('stampedDreams');
    return {
      dreamTokens: async (
        ...[since, until, prefix]: Parameters<OpenCodeReader['dreamTokens']>
      ): Promise<ReturnType<OpenCodeReader['dreamTokens']>> => {
        const kept = here?.keptDreams(since, until, prefix);
        if (kept) return kept;
        const read = await stampedDreams(since, until, prefix);
        here?.keepDreams(since, until, prefix, read);
        return read.value;
      },
      sessionModels: call('sessionModels'),
      writtenPaths: call('writtenPaths'),
      sessionIds: call('sessionIds'),
      sessionTexts: call('sessionTexts'),
      sessionTurns: call('sessionTurns'),
      latestSession: call('latestSession'),
      turnsSince: call('turnsSince'),
      sessionFolder: call('sessionFolder'),
      sessionTitled: call('sessionTitled'),
      read: (cursor: number, page?: ReadArgs[1]) =>
        this.ask<OpenCodeReadResult>((id) => ({
          id,
          file,
          options,
          cursor,
          page,
        })),
      /** `OpenCodeReader.allSessions`, which reads much of a large database. */
      allSessions: () =>
        this.ask<FoundSession[]>((id) => ({
          id,
          file,
          options,
          list: 'sessions',
        })),
      /** `OpenCodeReader.sessionWork`, which waits for a database that is being written. */
      sessionWork: (work: readonly string[]) =>
        this.ask<WorkTurn[][]>((id) => ({ id, file, options, work })),
    };
  }

  /** The worker's answer to a request; `T` is the kind of answer that request gets. */
  private ask<T extends WorkerResult>(
    request: (id: number) => WorkerRequest,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (this.stopped) throw new Error('The OpenCode worker has stopped');
      const worker = this.current();
      const id = ++this.nextId;
      this.waiting.set(id, { resolve: (r) => resolve(r as T), reject });
      worker.postMessage(request(id));
    });
  }

  stop(): void {
    this.stopped = true;
    this.worker?.terminate();
    this.worker = null;
    this.failWaiting(new Error('The OpenCode worker has stopped'));
  }

  private current(): WorkerLike {
    if (this.worker) return this.worker;
    const worker = this.spawn();
    const died = (reason: unknown) => {
      if (this.worker !== worker) return;
      this.worker = null;
      this.failWaiting(
        reason instanceof Error
          ? reason
          : new Error('The OpenCode worker exited'),
      );
    };
    worker.on('message', (reply) => this.answer(reply));
    worker.on('error', died);
    worker.on('exit', died);
    this.worker = worker;
    return worker;
  }

  private answer(reply: ReadReply) {
    const entry = this.waiting.get(reply.id);
    if (!entry) return;
    this.waiting.delete(reply.id);
    if ('error' in reply) entry.reject(new Error(reply.error));
    else entry.resolve(reply.result);
  }

  private failWaiting(error: Error) {
    for (const { reject } of this.waiting.values()) reject(error);
    this.waiting.clear();
  }
}
