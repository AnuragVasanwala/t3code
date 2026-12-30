/**
 * Counts what agents say to each other since a user last stepped in. Every agent a message reaches
 * joins the sender's exchange, so the limit covers a whole conversation between any number of
 * agents, and only a user starts a new one. Kept in a file: a restart must not start the count over.
 */
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

export const Exchange = Schema.Struct({
  id: Schema.String,
  /** When the user stepped in, in epoch milliseconds. Zero when no user ever did. */
  since: Schema.Number,
  count: Schema.Int,
  /** The user ended it: nothing more is sent, and nobody is asked again. */
  stopped: Schema.optionalKey(Schema.Literal(true)),
});
export type Exchange = typeof Exchange.Type;

const MAX_THREADS = 2_000;

const ExchangeFile = Schema.Struct({
  version: Schema.Literal(1),
  exchanges: Schema.Array(Exchange),
  /** Threads with the exchange each is in, the one that sent or received last at the end. */
  threads: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
  /** Messages a thread sent that the agent it names has not answered yet. */
  awaiting: Schema.Array(Schema.Tuple([Schema.String, Schema.String, Schema.Int])),
});
const decodeFile = Schema.decodeUnknownOption(Schema.fromJsonString(ExchangeFile));
const encodeFile = Schema.encodeEffect(Schema.fromJsonString(ExchangeFile));

/** The exchange two agents go on in: the one a user stepped into last. */
export function newerExchange(left: Exchange, right: Exchange): Exchange {
  if (left.id === right.id) {
    const stopped = left.stopped === true || right.stopped === true;
    return {
      id: left.id,
      since: left.since,
      count: Math.max(left.count, right.count),
      ...(stopped ? { stopped: true as const } : {}),
    };
  }
  if (left.since !== right.since) return left.since > right.since ? left : right;
  return left.count >= right.count ? left : right;
}

export const make = Effect.fn("exchange.make")(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const stored = yield* fs.readFileString(filePath).pipe(Effect.option);
  const file = Option.getOrUndefined(Option.flatMap(stored, decodeFile));
  const exchanges = new Map(file?.exchanges.map((exchange) => [exchange.id, exchange]));
  const threads = new Map(file?.threads);
  const awaiting = new Map(
    file?.awaiting.map(([threadId, agentThreadId, count]) => [
      replyKey(threadId, agentThreadId),
      { threadId, agentThreadId, count },
    ]),
  );

  const save = Effect.suspend(() => {
    for (const threadId of [...threads.keys()].slice(0, -MAX_THREADS)) threads.delete(threadId);
    const used = new Set(threads.values());
    for (const id of exchanges.keys()) if (!used.has(id)) exchanges.delete(id);
    for (const [key, entry] of awaiting) {
      if (!threads.has(entry.threadId)) awaiting.delete(key);
    }
    return encodeFile({
      version: 1,
      exchanges: [...exchanges.values()],
      threads: [...threads],
      awaiting: [...awaiting.values()].map(
        (entry) => [entry.threadId, entry.agentThreadId, entry.count] as const,
      ),
    }).pipe(
      Effect.flatMap((contents) =>
        writeFileStringAtomically({ filePath, contents: `${contents}\n` }),
      ),
    );
  }).pipe(
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
    Effect.catch((cause) =>
      Effect.logWarning("Could not save the agent message count.", { cause }),
    ),
  );

  return {
    /** Undefined when this thread was in none, or when its user has written there since. */
    current: (threadId: ThreadId, userWroteAt: number | null): Exchange | undefined => {
      const id = threads.get(threadId);
      const known = id === undefined ? undefined : exchanges.get(id);
      if (userWroteAt === null || (known !== undefined && known.since >= userWroteAt)) return known;
      const started = `${threadId}@${userWroteAt}`;
      return exchanges.get(started) ?? { id: started, since: userWroteAt, count: 0 };
    },
    join: (exchange: Exchange, threadIds: ReadonlyArray<ThreadId>) =>
      Effect.suspend(() => {
        const known = exchanges.get(exchange.id);
        exchanges.set(exchange.id, known === undefined ? exchange : newerExchange(known, exchange));
        for (const threadId of threadIds) {
          threads.delete(threadId);
          threads.set(threadId, exchange.id);
        }
        return save;
      }),
    /** A message `threadId` sent lets the other agent answer once, whatever access it has. */
    expectReply: (threadId: ThreadId, agentThreadId: ThreadId, change: 1 | -1) =>
      Effect.suspend(() => {
        const key = replyKey(threadId, agentThreadId);
        const count = (awaiting.get(key)?.count ?? 0) + change;
        if (count > 0) awaiting.set(key, { threadId, agentThreadId, count });
        else awaiting.delete(key);
        return save;
      }),
    expectsReply: (threadId: ThreadId, agentThreadId: ThreadId) =>
      awaiting.has(replyKey(threadId, agentThreadId)),
  };
});

const replyKey = (threadId: string, agentThreadId: string) => `${threadId}\n${agentThreadId}`;
