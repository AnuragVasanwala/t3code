import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import { normalizeProjectPathForComparison } from "@t3tools/shared/path";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { ImportedHistoryMessage } from "../orchestration-v2/importedHistory.ts";

/** A conversation kept by a provider that the transcript scanner does not read. */
export interface StoredSession {
  readonly sessionId: string;
  readonly title: string | null;
  readonly lastActiveAtMs: number;
  readonly load: Effect.Effect<StoredConversation, SessionStoreReadError>;
}

export interface StoredConversation {
  readonly messages: ReadonlyArray<ImportedHistoryMessage>;
  /** The provider's own slug of the last model that answered. */
  readonly model: string | null;
}

export class SessionStoreReadError extends Schema.TaggedError<SessionStoreReadError>()(
  "SessionStoreReadError",
  { cause: Schema.Defect() },
) {}

const MAX_SESSIONS_PER_STORE = 1000;
const MAX_CONVERSATION_BYTES = 64 * 1024 * 1024;

/** Reads another app's database without ever writing to it or waiting on its locks. */
const queryReadOnly = (
  databasePath: string,
  sql: string,
  ...parameters: ReadonlyArray<string | number>
) =>
  Effect.try({
    try: () => {
      const database = new NodeSqlite.DatabaseSync(databasePath, { readOnly: true });
      try {
        database.exec("PRAGMA busy_timeout = 100");
        return database.prepare(sql).all(...parameters);
      } finally {
        database.close();
      }
    },
    catch: (cause) => new SessionStoreReadError({ cause }),
  });

const OpenCodeMessage = Schema.Struct({
  role: Schema.String,
  modelID: Schema.optional(Schema.String),
  providerID: Schema.optional(Schema.String),
});
const OpenCodePart = Schema.Struct({
  text: Schema.String,
  synthetic: Schema.optional(Schema.Boolean),
  ignored: Schema.optional(Schema.Boolean),
});
const decodeOpenCodeMessage = Schema.decodeUnknownOption(Schema.fromJsonString(OpenCodeMessage));
const decodeOpenCodePart = Schema.decodeUnknownOption(Schema.fromJsonString(OpenCodePart));

export const openCodeSessions = Effect.fn("projectSessionStores.openCode")(function* (
  databasePath: string,
  roots: ReadonlyArray<string>,
) {
  const rows = yield* queryReadOnly(
    databasePath,
    `SELECT id, title, time_updated FROM session
     WHERE parent_id IS NULL AND directory IN (${roots.map(() => "?").join(", ")})
     ORDER BY time_updated DESC LIMIT ${MAX_SESSIONS_PER_STORE}`,
    ...roots,
  );
  return rows.map(({ id, title, time_updated }): StoredSession => {
    const sessionId = String(id);
    return {
      sessionId,
      title: typeof title === "string" && title.trim() !== "" ? title : null,
      lastActiveAtMs: Number(time_updated),
      load: queryReadOnly(
        databasePath,
        `SELECT message.id AS id, message.time_created AS created, message.data AS message, part.data AS part
         FROM message JOIN part ON part.message_id = message.id
         WHERE message.session_id = ? AND json_extract(part.data, '$.type') = 'text'
         ORDER BY message.time_created, message.id, part.id`,
        sessionId,
      ).pipe(Effect.map(openCodeConversation)),
    };
  });
});

function openCodeConversation(rows: ReadonlyArray<Record<string, unknown>>): StoredConversation {
  const messages = new Map<
    string,
    { role: "user" | "assistant"; text: string; createdAt: string }
  >();
  let model: string | null = null;
  for (const row of rows) {
    const message = Option.getOrUndefined(decodeOpenCodeMessage(row.message));
    const part = Option.getOrUndefined(decodeOpenCodePart(row.part));
    if (message?.role !== "user" && message?.role !== "assistant") continue;
    if (message.role === "assistant" && message.providerID && message.modelID) {
      model = `${message.providerID}/${message.modelID}`;
    }
    if (part === undefined || part.synthetic || part.ignored || part.text.trim() === "") continue;
    const id = String(row.id);
    const known = messages.get(id);
    messages.set(id, {
      role: message.role,
      text: known === undefined ? part.text : `${known.text}\n\n${part.text}`,
      createdAt: isoFromMs(Number(row.created)),
    });
  }
  return { messages: [...messages.values()], model };
}

const isoFromMs = (ms: number) =>
  DateTime.formatIso(DateTime.makeUnsafe(Number.isFinite(ms) ? ms : 0));

const decodeUris = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)));
const AntigravityStep = Schema.Struct({
  type: Schema.String,
  created_at: Schema.String,
  content: Schema.optional(Schema.String),
});
const decodeAntigravityStep = Schema.decodeUnknownOption(Schema.fromJsonString(AntigravityStep));

/** Antigravity wraps what the user typed; the rest of the step is context it added. */
function antigravityRequest(content: string): string {
  return (/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(content)?.[1] ?? content).trim();
}

const decodeLines = <A>(contents: string, decode: (line: unknown) => Option.Option<A>) =>
  contents.split("\n").flatMap((line) => Option.toArray(decode(line)));

/** `folderUri` values name a folder as a file URL. */
function pathOfUri(uri: string): string | null {
  try {
    return NodeURL.fileURLToPath(uri);
  } catch {
    return null;
  }
}

const readConversationFile = Effect.fn("projectSessionStores.readConversationFile")(
  function* (filePath: string) {
    const fs = yield* FileSystem.FileSystem;
    const { size } = yield* fs.stat(filePath);
    if (Number(size) > MAX_CONVERSATION_BYTES) {
      return yield* new SessionStoreReadError({ cause: `${filePath} is too large` });
    }
    return yield* fs.readFileString(filePath);
  },
  Effect.mapError((cause) =>
    cause._tag === "SessionStoreReadError" ? cause : new SessionStoreReadError({ cause }),
  ),
);

/** Conversations of the Antigravity app, whose folder is `home` (such as `~/.gemini/antigravity`). */
export const antigravitySessions = Effect.fn("projectSessionStores.antigravity")(function* (
  home: string,
  roots: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const rows = yield* queryReadOnly(
    path.join(home, "conversation_summaries.db"),
    `SELECT conversation_id, title, preview, last_modified_time, workspace_uris
     FROM conversation_summaries
     WHERE coalesce(parent_conversation_id, '') = '' AND coalesce(nesting_depth, 0) = 0
     ORDER BY last_modified_time DESC`,
  );
  const wanted = new Set(roots.map(normalizeProjectPathForComparison));
  const sessions: Array<StoredSession> = [];
  for (const row of rows) {
    if (sessions.length === MAX_SESSIONS_PER_STORE) break;
    const folders = Option.getOrElse(decodeUris(row.workspace_uris), () => []).map(pathOfUri);
    if (!folders.some((dir) => dir !== null && wanted.has(normalizeProjectPathForComparison(dir))))
      continue;
    const sessionId = String(row.conversation_id);
    // The id becomes part of a path, so only a plain name may.
    if (!/^[\w-]+$/.test(sessionId)) continue;
    const logs = path.join(home, "brain", sessionId, ".system_generated", "logs");
    const full = path.join(logs, "transcript_full.jsonl");
    const log = (yield* fs.exists(full).pipe(Effect.orElseSucceed(() => false)))
      ? full
      : path.join(logs, "transcript.jsonl");
    if (!(yield* fs.exists(log).pipe(Effect.orElseSucceed(() => false)))) continue;
    const title = [row.title, row.preview].find(
      (text): text is string => typeof text === "string" && text.trim() !== "",
    );
    sessions.push({
      sessionId,
      title: title === undefined ? null : antigravityRequest(title),
      lastActiveAtMs: Date.parse(String(row.last_modified_time).replace(" ", "T")) || 0,
      load: readConversationFile(log).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.map((contents) => ({
          model: null,
          messages: decodeLines(contents, decodeAntigravityStep).flatMap(
            ({ type, content, created_at }): ReadonlyArray<ImportedHistoryMessage> => {
              if (content === undefined) return [];
              const role =
                type === "USER_INPUT" ? "user" : type === "PLANNER_RESPONSE" ? "assistant" : null;
              const text = role === "user" ? antigravityRequest(content) : content.trim();
              return role === null || text === "" ? [] : [{ role, text, createdAt: created_at }];
            },
          ),
        })),
      ),
    });
  }
  return sessions;
});

const GeminiMessage = Schema.Struct({
  type: Schema.Literals(["user", "gemini"]),
  timestamp: Schema.String,
  content: Schema.Union([
    Schema.String,
    Schema.Array(Schema.Struct({ text: Schema.optional(Schema.String) })),
  ]),
});
const GeminiSession = Schema.Struct({
  sessionId: Schema.String,
  kind: Schema.optional(Schema.String),
  messages: Schema.optional(Schema.Array(Schema.Unknown)),
});
const decodeGeminiMessageLine = Schema.decodeUnknownOption(Schema.fromJsonString(GeminiMessage));
const decodeGeminiMessage = Schema.decodeUnknownOption(GeminiMessage);
const decodeGeminiSession = Schema.decodeUnknownOption(Schema.fromJsonString(GeminiSession));

/** Reads both formats: one JSON document, and the newer one record per line. */
function parseGeminiCliSession(contents: string) {
  const document = Option.getOrUndefined(decodeGeminiSession(contents));
  const session =
    document ??
    Option.getOrUndefined(decodeGeminiSession(contents.slice(0, contents.indexOf("\n"))));
  if (session === undefined || (session.kind !== undefined && session.kind !== "main")) return null;
  const decoded = document?.messages
    ? document.messages.flatMap((message) => Option.toArray(decodeGeminiMessage(message)))
    : decodeLines(contents, decodeGeminiMessageLine);
  const messages = decoded.flatMap(
    ({ type, content, timestamp }): ReadonlyArray<ImportedHistoryMessage> => {
      const text = (
        typeof content === "string" ? content : content.map((part) => part.text ?? "").join("")
      ).trim();
      const role = type === "gemini" ? "assistant" : "user";
      return text === "" ? [] : [{ role, text, createdAt: timestamp }];
    },
  );
  return { sessionId: session.sessionId, messages };
}

/** Sessions of the Gemini CLI. One without a reply holds only an opening prompt, so it is left out. */
export const geminiCliSessions = Effect.fn("projectSessionStores.geminiCli")(function* (
  geminiHome: string,
  roots: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const wanted = new Set(roots.map(normalizeProjectPathForComparison));
  const base = path.join(geminiHome, "tmp");
  const sessions: Array<StoredSession> = [];
  const names = yield* fs
    .readDirectory(base)
    .pipe(Effect.mapError((cause) => new SessionStoreReadError({ cause })));
  for (const name of names) {
    const root = yield* fs
      .readFileString(path.join(base, name, ".project_root"))
      .pipe(Effect.orElseSucceed(() => ""));
    if (root.trim() === "" || !wanted.has(normalizeProjectPathForComparison(root.trim()))) continue;
    const chats = path.join(base, name, "chats");
    const files = yield* fs.readDirectory(chats).pipe(Effect.orElseSucceed(() => []));
    // Names start with their date, so the newest come last.
    const recent = files.filter((file) => /^session-.*\.jsonl?$/.test(file)).sort();
    for (const file of recent.slice(-MAX_SESSIONS_PER_STORE)) {
      const parsed = yield* readConversationFile(path.join(chats, file)).pipe(
        Effect.map(parseGeminiCliSession),
        Effect.orElseSucceed(() => null),
      );
      if (parsed === null || !parsed.messages.some(({ role }) => role === "assistant")) continue;
      sessions.push({
        sessionId: parsed.sessionId,
        title: parsed.messages.find(({ role }) => role === "user")?.text ?? null,
        lastActiveAtMs: Date.parse(parsed.messages.at(-1)!.createdAt) || 0,
        load: Effect.succeed({ messages: parsed.messages, model: null }),
      });
    }
  }
  return sessions;
});
