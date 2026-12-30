import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeSqlite from "node:sqlite";

import {
  antigravitySessions,
  geminiCliSessions,
  openCodeSessions,
  type StoredSession,
} from "./projectSessionStores.ts";

const ROOT = "/work/shop";
const at = "2026-10-01T10:00:00Z";
const jsonLines = (...records: ReadonlyArray<unknown>) =>
  records.map((record) => JSON.stringify(record)).join("\n");

const loaded = (sessions: ReadonlyArray<StoredSession>) =>
  Effect.forEach(sessions, ({ sessionId, title, load }) =>
    Effect.map(load, ({ messages, model }) => ({
      sessionId,
      title,
      model,
      messages: messages.map(({ role, text }) => `${role}: ${text}`),
    })),
  );

const database = (file: string, statements: string) =>
  Effect.sync(() => {
    const db = new NodeSqlite.DatabaseSync(file);
    db.exec(statements);
    db.close();
  });

it.layer(NodeServices.layer)("project session stores", (it) => {
  it.effect("reads the top-level OpenCode sessions of a folder without tool output", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const file = path.join(yield* fs.makeTempDirectoryScoped(), "opencode.db");
      const assistant = JSON.stringify({ role: "assistant", providerID: "openai", modelID: "gpt" });
      yield* database(
        file,
        `CREATE TABLE session (id, parent_id, directory, title, time_updated);
         CREATE TABLE message (id, session_id, time_created, data);
         CREATE TABLE part (id, message_id, data);
         INSERT INTO session VALUES ('ses_1', NULL, '${ROOT}', 'Fix checkout', 20),
           ('ses_child', 'ses_1', '${ROOT}', 'Child', 30), ('ses_2', NULL, '/work/other', 'Other', 40);
         INSERT INTO message VALUES ('m1', 'ses_1', 1, '{"role":"user"}'), ('m2', 'ses_1', 2, '${assistant}');
         INSERT INTO part VALUES ('p1', 'm1', '{"type":"text","text":"Fix it"}'),
           ('p2', 'm1', '{"type":"text","text":"file contents","synthetic":true}'),
           ('p3', 'm2', '{"type":"tool","tool":"bash"}'), ('p4', 'm2', '{"type":"text","text":"Done"}');`,
      );
      expect(yield* loaded(yield* openCodeSessions(file, [ROOT]))).toEqual([
        {
          sessionId: "ses_1",
          title: "Fix checkout",
          model: "openai/gpt",
          messages: ["user: Fix it", "assistant: Done"],
        },
      ]);
    }),
  );

  it.effect(
    "reads Antigravity conversations by workspace, without subagents or added context",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped();
        const uris = JSON.stringify([`file://${ROOT}`]);
        yield* database(
          path.join(home, "conversation_summaries.db"),
          `CREATE TABLE conversation_summaries (conversation_id, title, preview, last_modified_time,
           workspace_uris, parent_conversation_id, nesting_depth);
         INSERT INTO conversation_summaries VALUES
           ('one', '', 'Add a cart', '2026-10-01 10:00:00.000000+00:00', '${uris}', '', 0),
           ('sub', '', 'Research', '2026-10-01 10:00:00.000000+00:00', '${uris}', 'one', 1),
           ('../escape', '', 'Bad id', '2026-10-01 10:00:00.000000+00:00', '${uris}', '', 0),
           ('else', '', 'Elsewhere', '2026-10-01 10:00:00.000000+00:00', '["file:///x"]', '', 0);`,
        );
        const logs = path.join(home, "brain", "one", ".system_generated", "logs");
        yield* fs.makeDirectory(logs, { recursive: true });
        yield* fs.writeFileString(
          path.join(logs, "transcript.jsonl"),
          jsonLines(
            {
              type: "USER_INPUT",
              created_at: at,
              content:
                "<USER_REQUEST>\nAdd a cart\n</USER_REQUEST><ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>",
            },
            { type: "PLANNER_RESPONSE", created_at: at, tool_calls: [] },
            { type: "GENERIC", created_at: at, content: "tool output" },
            { type: "PLANNER_RESPONSE", created_at: at, content: "The cart works." },
          ),
        );
        const sessions = yield* antigravitySessions(home, [ROOT]);
        expect(sessions[0]?.lastActiveAtMs).toBe(Date.parse(at));
        expect(yield* loaded(sessions)).toEqual([
          {
            sessionId: "one",
            title: "Add a cart",
            model: null,
            messages: ["user: Add a cart", "assistant: The cart works."],
          },
        ]);
      }),
  );

  it.effect("reads both Gemini CLI formats and leaves out sessions without a reply", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const chats = path.join(home, "tmp", "shop", "chats");
      yield* fs.makeDirectory(chats, { recursive: true });
      yield* fs.writeFileString(path.join(home, "tmp", "shop", ".project_root"), ROOT);
      const user = { type: "user", timestamp: at, content: [{ text: "Hello" }] };
      const reply = { type: "gemini", timestamp: at, content: "Hi" };
      yield* fs.writeFileString(
        path.join(chats, "session-1.json"),
        JSON.stringify({ sessionId: "old", messages: [user, reply] }),
      );
      yield* fs.writeFileString(
        path.join(chats, "session-2.jsonl"),
        jsonLines({ sessionId: "new", kind: "main" }, user, { $set: { lastUpdated: at } }, reply),
      );
      yield* fs.writeFileString(
        path.join(chats, "session-3.jsonl"),
        jsonLines({ sessionId: "unanswered", kind: "main" }, user),
      );
      const messages = ["user: Hello", "assistant: Hi"];
      expect(yield* loaded(yield* geminiCliSessions(home, [ROOT]))).toEqual([
        { sessionId: "old", title: "Hello", model: null, messages },
        { sessionId: "new", title: "Hello", model: null, messages },
      ]);
    }),
  );
});
