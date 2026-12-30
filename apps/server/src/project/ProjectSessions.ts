import { EventId, ThreadId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_MODEL, DEFAULT_MODEL_BY_PROVIDER } from "@t3tools/contracts/model";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2DomainEvent,
  OrchestrationV2ProviderThread,
} from "@t3tools/contracts/orchestrationV2";
import type { Project } from "@t3tools/contracts/project";
import {
  ProjectSessionError,
  type ProjectSession,
  type ProjectSessionResumeInput,
  type ProjectSessionResumeResult,
  type ProjectSessionsListInput,
  type ProjectSessionsListResult,
  type ProjectSessionSource,
} from "@t3tools/contracts/projectSessions";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceConfig,
} from "@t3tools/contracts/providerInstance";
import { DEFAULT_PROVIDER_INTERACTION_MODE } from "@t3tools/contracts/providerPolicy";
import {
  resolveProviderInstanceEnabled,
  type ServerSettings as ServerSettingsValue,
} from "@t3tools/contracts/settings";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ImportedHistory from "../orchestration-v2/importedHistory.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionMaintenance from "../orchestration-v2/ProjectionMaintenance.ts";
import * as ThreadCommandExecutor from "../orchestration-v2/ThreadCommandExecutor.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AgentSessionImporter from "./AgentSessionImporter.ts";
import * as AgentSessionScanner from "./AgentSessionScanner.ts";
import * as ProjectService from "./ProjectService.ts";
import * as Stores from "./projectSessionStores.ts";
import * as SessionSearch from "./sessionSearch.ts";

const EVENT_PREFIX = "project-session:v1";
const MAX_LISTED_SESSIONS = 300;
const MAX_TITLE_LENGTH = 120;
/** The same window the bulk import keeps: the first request and the most recent messages. */
const MAX_MESSAGES = 200;
const PREVIEW_CONCURRENCY = 8;
const PREVIEW_TAIL_BYTES = 64 * 1024;
/**
 * A search reads the start of a transcript and its latest part. Transcripts can pass 200 MB, most
 * of it tool output.
 */
const SEARCH_TAIL_BYTES = 2 * 1024 * 1024;
const SEARCH_CONCURRENCY = 4;
/** Sessions whose conversation one search reads, newest first. Titles are always searched. */
const MAX_SEARCHED_CONVERSATIONS = 150;
/** A pasted image can push the first request past the small read, which then retries once. */
const PREVIEW_HEAD_BYTES = [256 * 1024, 8 * 1024 * 1024] as const;

const decoder = new TextDecoder();

export const DRIVER_BY_SOURCE: Record<ProjectSessionSource, ProviderDriverKind> = {
  claudeAgent: ProviderDriverKind.make("claudeAgent"),
  codex: ProviderDriverKind.make("codex"),
  pi: ProviderDriverKind.make("pi"),
  opencode: ProviderDriverKind.make("opencode"),
  antigravity: ProviderDriverKind.make("antigravity"),
  geminiCli: ProviderDriverKind.make("antigravity"),
};

/** A session with the id its thread gets on resume, and where it ran. */
export interface LocatedSession {
  readonly id: ThreadId;
  readonly project: Project;
  readonly session: ProjectSession;
}

export interface SessionSearchMatch extends LocatedSession {
  /** The part of the conversation that matched, or its latest message when only the title did. */
  readonly snippet: string | null;
}

/** Where the app keeps the orchestrator, the project whose threads hand work to other sessions. */
export const orchestratorFolder = (path: Path.Path, baseDir: string) =>
  path.join(baseDir, "orchestrator");

type FoundSession = ProjectSession &
  (
    | { readonly kind: "transcript"; readonly transcript: AgentSessionScanner.ProjectTranscript }
    | { readonly kind: "stored"; readonly load: Stores.StoredSession["load"] }
  );

const importThreadId = (session: Pick<ProjectSession, "providerInstanceId" | "sessionId">) =>
  `import:${session.providerInstanceId}:${session.sessionId}`;

const publicSession = ({
  source,
  providerInstanceId,
  sessionId,
  title,
  lastActiveAt,
  continuesFrom,
}: ProjectSession): ProjectSession => ({
  source,
  providerInstanceId,
  sessionId,
  title,
  lastActiveAt,
  continuesFrom,
});

const shortTitle = (title: string | null) => {
  const line = title?.trim().replace(/\s+/g, " ") ?? "";
  return line === "" ? null : Array.from(line).slice(0, MAX_TITLE_LENGTH).join("");
};

/** Enabled instances of a driver, its built-in one first. */
function enabledInstances(settings: ServerSettingsValue, driver: ProviderDriverKind) {
  const configured = Object.entries(settings.providerInstances).filter(
    ([, instance]) => instance.driver === driver,
  );
  const instances: Array<readonly [string, ProviderInstanceConfig]> = Object.hasOwn(
    settings.providerInstances,
    driver,
  )
    ? configured
    : [[driver, { driver }], ...configured];
  return instances
    .filter(([, instance]) => resolveProviderInstanceEnabled(instance))
    .sort(([left], [right]) => Number(right === driver) - Number(left === driver))
    .map(([id, instance]) => ({ id: ProviderInstanceId.make(id), instance }));
}

/**
 * The provider sessions that ran in a project's folder outside T3 Code, and turning one into a
 * thread. Only providers enabled here are read, so each profile lists its own subscriptions.
 */
export class ProjectSessions extends Context.Service<
  ProjectSessions,
  {
    readonly list: (
      input: ProjectSessionsListInput,
    ) => Effect.Effect<ProjectSessionsListResult, ProjectSessionError>;
    readonly resume: (
      input: ProjectSessionResumeInput,
    ) => Effect.Effect<ProjectSessionResumeResult, ProjectSessionError>;
    /**
     * Sessions in every project, or in one, that match the words of `query` in their title, first
     * request or recent messages. Without a query, the latest ones.
     */
    readonly search: (input: {
      readonly query: string | undefined;
      readonly projectId: ProjectId | undefined;
      /** A provider as the user would name it, such as "Gemini". */
      readonly provider: string | undefined;
      readonly limit: number;
    }) => Effect.Effect<
      {
        readonly matches: ReadonlyArray<SessionSearchMatch>;
        /** Sessions whose title alone was searched. */
        readonly titleOnlyCount: number;
      },
      ProjectSessionError
    >;
    /** The session that becomes thread `id` when it is resumed. */
    readonly locate: (
      id: ThreadId,
    ) => Effect.Effect<Option.Option<LocatedSession>, ProjectSessionError>;
  }
>()("t3/project/ProjectSessions") {}

const make = Effect.gen(function* () {
  const projects = yield* ProjectService.ProjectService;
  const scanner = yield* AgentSessionScanner.AgentSessionScanner;
  const importer = yield* AgentSessionImporter.AgentSessionImporter;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const idAllocator = yield* IdAllocator.IdAllocatorV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const threadCommands = yield* ThreadCommandExecutor.ThreadCommandExecutor;
  const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const hostEnvironment = yield* HostProcess.Environment;
  const homeDir = yield* HostProcess.HomeDirectory;
  // A second click must find the first one's thread instead of racing it.
  const resumeLock = yield* Semaphore.make(1);
  const previews = new Map<string, { readonly sessionId: string; readonly title: string } | null>();

  const unreadable = (cause: unknown) => new ProjectSessionError({ reason: "unreadable", cause });

  const getProject = Effect.fn("ProjectSessions.getProject")(function* (projectId: ProjectId) {
    const project = yield* projects.getById(projectId).pipe(Effect.mapError(unreadable));
    return yield* Effect.fromOption(
      project,
      () => new ProjectSessionError({ reason: "project-not-found" }),
    );
  });

  /** Parses the start and the end of a transcript, without what lies between. */
  const readEnds = Effect.fnUntraced(function* (
    transcript: AgentSessionScanner.ProjectTranscript,
    size: number,
    headBytes: number,
    tailBytes: number,
  ) {
    const { filePath, source, providerInstanceId, lastActiveAtMs } = transcript;
    const read = (offset: number, length: number) =>
      Effect.scoped(
        Effect.gen(function* () {
          const file = yield* fs.open(filePath, { flag: "r" });
          yield* file.seek(BigInt(offset), "start");
          const bytes = yield* file.readAlloc(length);
          return Option.match(bytes, { onNone: () => "", onSome: (data) => decoder.decode(data) });
        }),
      );
    const head = yield* read(0, headBytes);
    const tail =
      size > headBytes ? yield* read(Math.max(headBytes, size - tailBytes), tailBytes) : "";
    return AgentSessionScanner.parseAgentSessionTranscript({
      source,
      providerInstanceId,
      lastActiveAtMs,
      fallbackSessionId: path.basename(filePath, ".jsonl"),
      contents: `${head}\n${tail}`,
    });
  });

  /** Reads the start of a transcript for its first request and the end for its latest name. */
  const readPreview = Effect.fn("ProjectSessions.readPreview")(function* (
    transcript: AgentSessionScanner.ProjectTranscript,
  ) {
    const { filePath, lastActiveAtMs } = transcript;
    const size = Number((yield* fs.stat(filePath)).size);
    const key = `${filePath}\0${size}\0${lastActiveAtMs}`;
    const known = previews.get(key);
    if (known !== undefined) return known;
    let preview: { readonly sessionId: string; readonly title: string } | null = null;
    for (const headBytes of PREVIEW_HEAD_BYTES) {
      const thread = yield* readEnds(transcript, size, headBytes, PREVIEW_TAIL_BYTES);
      if (thread !== null) {
        preview = { sessionId: thread.providerSessionId, title: thread.title };
        break;
      }
      if (size <= headBytes) break;
    }
    previews.set(key, preview);
    return preview;
  });

  /**
   * Native session ids that threads already hold, and the sessions already imported. A deleted
   * thread keeps its session, except an imported one, which can be imported again.
   */
  const readOwned = Effect.fn("ProjectSessions.readOwned")(function* () {
    const native = yield* sql<{ readonly native_id: string | null }>`
      SELECT DISTINCT
        CASE
          WHEN json_valid(provider.payload_json)
            THEN json_extract(provider.payload_json, '$.nativeThreadRef.nativeId')
        END AS native_id
      FROM orchestration_v2_projection_provider_threads AS provider
      JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = provider.thread_id
      WHERE thread.deleted_at IS NULL
        OR NOT (thread.thread_id >= 'import:' AND thread.thread_id < 'import;')
    `.pipe(NodeSqliteClient.readOnly);
    const imported = yield* sql<{ readonly thread_id: string }>`
      SELECT thread_id FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NULL AND thread_id >= 'import:' AND thread_id < 'import;'
    `.pipe(NodeSqliteClient.readOnly);
    return {
      nativeIds: new Set(native.map((row) => row.native_id)),
      threadIds: new Set(imported.map((row) => row.thread_id)),
    };
  });

  const transcriptSessions = Effect.fn("ProjectSessions.transcriptSessions")(function* (
    project: Project,
  ) {
    const transcripts = [...(yield* scanner.projectTranscripts(project.workspaceRoot))].sort(
      (left, right) => right.lastActiveAtMs - left.lastActiveAtMs,
    );
    const listed = transcripts.slice(0, MAX_LISTED_SESSIONS);
    const sessions = yield* Effect.forEach(
      listed,
      (transcript) =>
        readPreview(transcript).pipe(
          Effect.orElseSucceed(() => null),
          Effect.map((preview): ReadonlyArray<FoundSession> =>
            preview === null
              ? []
              : [
                  {
                    kind: "transcript",
                    transcript,
                    source: transcript.source,
                    providerInstanceId: transcript.providerInstanceId,
                    sessionId: preview.sessionId,
                    title: shortTitle(preview.title),
                    lastActiveAt: DateTime.formatIso(
                      DateTime.makeUnsafe(transcript.lastActiveAtMs),
                    ),
                    continuesFrom: "session",
                  },
                ],
          ),
        ),
      { concurrency: PREVIEW_CONCURRENCY },
    );
    return { sessions: sessions.flat(), omittedCount: transcripts.length - listed.length };
  });

  const storedSessions = Effect.fn("ProjectSessions.storedSessions")(function* (project: Project) {
    const settings = yield* serverSettings.getSettings;
    const realRoot = yield* fs
      .realPath(project.workspaceRoot)
      .pipe(Effect.orElseSucceed(() => project.workspaceRoot));
    const roots = [...new Set([project.workspaceRoot, realRoot])];

    const read = <R>(
      source: "opencode" | "antigravity" | "geminiCli",
      providerInstanceId: ProviderInstanceId,
      sessions: Effect.Effect<ReadonlyArray<Stores.StoredSession>, Stores.SessionStoreReadError, R>,
    ) =>
      sessions.pipe(
        // Most folders are missing because the tool was never used; that is not an error.
        Effect.orElseSucceed((): ReadonlyArray<Stores.StoredSession> => []),
        Effect.map((found) =>
          found.map(({ load, sessionId, title, lastActiveAtMs }): FoundSession => ({
            kind: "stored",
            load,
            source,
            providerInstanceId,
            sessionId,
            title: shortTitle(title),
            lastActiveAt: DateTime.formatIso(DateTime.makeUnsafe(lastActiveAtMs)),
            continuesFrom: source === "opencode" ? "session" : "history",
          })),
        ),
      );

    const reads: Array<
      Effect.Effect<ReadonlyArray<FoundSession>, never, FileSystem.FileSystem | Path.Path>
    > = [];
    const seenDatabases = new Set<string>();
    for (const { id, instance } of enabledInstances(settings, DRIVER_BY_SOURCE.opencode)) {
      const { config } = instance;
      const serverUrl =
        typeof config === "object" && config !== null && "serverUrl" in config
          ? config.serverUrl
          : undefined;
      // An OpenCode server elsewhere keeps its own sessions.
      if (typeof serverUrl === "string" && serverUrl.trim() !== "") continue;
      const environment = yield* mergeProviderInstanceEnvironment(
        instance.environment,
        hostEnvironment,
      ).pipe(Effect.provideService(HostProcess.HomeDirectory, homeDir));
      const databasePath = path.resolve(
        environment.XDG_DATA_HOME || path.join(environment.HOME || homeDir, ".local", "share"),
        "opencode",
        environment.OPENCODE_DB ?? "opencode.db",
      );
      if (seenDatabases.has(databasePath)) continue;
      seenDatabases.add(databasePath);
      reads.push(read("opencode", id, Stores.openCodeSessions(databasePath, roots)));
    }
    const [antigravity] = enabledInstances(settings, DRIVER_BY_SOURCE.antigravity);
    if (antigravity !== undefined) {
      const geminiHome = path.join(homeDir, ".gemini");
      for (const app of ["antigravity", "antigravity-ide", "antigravity-cli"]) {
        reads.push(
          read(
            "antigravity",
            antigravity.id,
            Stores.antigravitySessions(path.join(geminiHome, app), roots),
          ),
        );
      }
      reads.push(read("geminiCli", antigravity.id, Stores.geminiCliSessions(geminiHome, roots)));
    }
    return (yield* Effect.all(reads, { concurrency: "unbounded" }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    )).flat();
  });

  const findSessions = Effect.fn("ProjectSessions.findSessions")(function* (project: Project) {
    const [transcripts, stored, owned] = yield* Effect.all(
      [transcriptSessions(project), storedSessions(project), readOwned()],
      { concurrency: "unbounded" },
    ).pipe(Effect.mapError(unreadable));
    const seen = new Set<string>();
    const sessions = [...transcripts.sessions, ...stored]
      .sort((left, right) => right.lastActiveAt.localeCompare(left.lastActiveAt))
      .filter((session) => {
        const threadId = importThreadId(session);
        // Pi names its sessions by file.
        const nativeId =
          session.kind === "transcript" && session.source === "pi"
            ? session.transcript.filePath
            : session.sessionId;
        if (seen.has(threadId) || owned.threadIds.has(threadId) || owned.nativeIds.has(nativeId)) {
          return false;
        }
        seen.add(threadId);
        return true;
      });
    return { sessions, omittedCount: transcripts.omittedCount };
  });

  const list = Effect.fn("ProjectSessions.list")(function* (input: ProjectSessionsListInput) {
    const { sessions, omittedCount } = yield* findSessions(yield* getProject(input.projectId));
    const listed = sessions.slice(0, MAX_LISTED_SESSIONS);
    return {
      sessions: listed.map(publicSession),
      omittedCount: omittedCount + sessions.length - listed.length,
    };
  });

  /** The orchestrator's own folder holds no project work. */
  const orchestratorRoot = orchestratorFolder(path, serverConfig.baseDir);

  const sessionsOf = Effect.fn("ProjectSessions.sessionsOf")(function* (
    projectId: ProjectId | undefined,
  ) {
    const wanted =
      projectId === undefined
        ? (yield* projects.snapshot.pipe(Effect.mapError(unreadable))).projects.filter(
            (project) =>
              project.deletedAt === null &&
              project.archivedAt == null &&
              project.workspaceRoot !== orchestratorRoot,
          )
        : [yield* getProject(projectId)];
    return (yield* Effect.forEach(
      wanted,
      (project) =>
        findSessions(project).pipe(
          Effect.map(({ sessions }) => sessions.map((session) => ({ project, session }))),
        ),
      { concurrency: SEARCH_CONCURRENCY },
    )).flat();
  });

  const readConversation = Effect.fn("ProjectSessions.readConversation")(function* (
    session: FoundSession,
  ) {
    if (session.kind === "stored") {
      const { messages } = yield* session.load;
      return messages.map(({ text }) => text);
    }
    const { transcript } = session;
    const size = Number((yield* fs.stat(transcript.filePath)).size);
    const thread = yield* readEnds(transcript, size, PREVIEW_HEAD_BYTES[0], SEARCH_TAIL_BYTES);
    return thread?.messages.map(({ text }) => text) ?? [];
  });

  const search: ProjectSessions["Service"]["search"] = Effect.fn("ProjectSessions.search")(
    function* (input) {
      const found = (yield* sessionsOf(input.projectId))
        .filter(({ session }) =>
          SessionSearch.isProvider(input.provider, [
            session.source,
            DRIVER_BY_SOURCE[session.source],
            session.providerInstanceId,
          ]),
        )
        .sort((left, right) => right.session.lastActiveAt.localeCompare(left.session.lastActiveAt));
      const terms = SessionSearch.searchTerms(input.query ?? "");
      const candidates = terms.length === 0 ? found.slice(0, input.limit) : found;
      const ranked = yield* Effect.forEach(
        candidates,
        ({ project, session }, index) =>
          Effect.gen(function* () {
            const texts =
              index < MAX_SEARCHED_CONVERSATIONS
                ? yield* readConversation(session).pipe(
                    // One unreadable session must not end the search.
                    Effect.orElseSucceed((): ReadonlyArray<string> => []),
                  )
                : [];
            const match = SessionSearch.matchSession({ terms, title: session.title, texts });
            return match === null ? [] : [{ project, session, ...match }];
          }),
        { concurrency: SEARCH_CONCURRENCY },
      );
      return {
        matches: ranked
          .flat()
          // Stable, so equal scores stay newest first.
          .sort((left, right) => right.score - left.score)
          .slice(0, input.limit)
          .map(({ project, session, snippet }) => ({
            id: ThreadId.make(importThreadId(session)),
            project,
            session: publicSession(session),
            snippet,
          })),
        titleOnlyCount: Math.max(0, candidates.length - MAX_SEARCHED_CONVERSATIONS),
      };
    },
  );

  const locate: ProjectSessions["Service"]["locate"] = Effect.fn("ProjectSessions.locate")(
    function* (id) {
      if (!id.startsWith("import:")) return Option.none();
      const found = (yield* sessionsOf(undefined)).find(
        ({ session }) => importThreadId(session) === id,
      );
      return found === undefined
        ? Option.none()
        : Option.some({ id, project: found.project, session: publicSession(found.session) });
    },
  );

  const threadState = (threadId: ThreadId) =>
    orchestrator.getThreadRecords(threadId, []).pipe(
      Effect.map(({ thread }) =>
        thread.deletedAt === null ? ("live" as const) : ("deleted" as const),
      ),
      Effect.orElseSucceed(() => "missing" as const),
    );

  const resumeTranscript = Effect.fn("ProjectSessions.resumeTranscript")(function* (
    project: Project,
    session: FoundSession & { readonly kind: "transcript" },
  ) {
    yield* importer
      .importRecentAgentThreads({ projectId: project.id }, session.transcript.filePath)
      .pipe(Effect.mapError((cause) => new ProjectSessionError({ reason: "not-saved", cause })));
    const threadId = ThreadId.make(importThreadId(session));
    if ((yield* threadState(threadId)) !== "live") {
      return yield* new ProjectSessionError({ reason: "not-saved" });
    }
    return threadId;
  });

  const resumeStored = Effect.fn("ProjectSessions.resumeStored")(function* (
    project: Project,
    session: FoundSession & { readonly kind: "stored" },
  ) {
    const { messages, model } = yield* session.load.pipe(Effect.mapError(unreadable));
    const first = messages.find(({ role }) => role === "user");
    if (first === undefined) return yield* new ProjectSessionError({ reason: "unreadable" });
    const kept =
      messages.length <= MAX_MESSAGES
        ? messages
        : [first, ...messages.slice(-(MAX_MESSAGES - 1)).filter((message) => message !== first)];

    const threadId = ThreadId.make(importThreadId(session));
    const settings = yield* serverSettings.getSettings.pipe(Effect.mapError(unreadable));
    const driver = DRIVER_BY_SOURCE[session.source];
    const { providerInstanceId } = session;
    const now = yield* DateTime.now;
    const createdAt = DateTime.makeUnsafe(first.createdAt);
    const updatedAt = DateTime.makeUnsafe(session.lastActiveAt);
    const providerThread: OrchestrationV2ProviderThread | null =
      session.continuesFrom === "history"
        ? null
        : {
            id: idAllocator.derive.providerThread({
              driver,
              providerInstanceId,
              nativeThreadId: session.sessionId,
            }),
            driver,
            providerInstanceId,
            providerSessionId: null,
            appThreadId: threadId,
            ownerNodeId: null,
            nativeThreadRef: { driver, nativeId: session.sessionId, strength: "strong" },
            nativeConversationHeadRef: null,
            status: "idle",
            firstRunOrdinal: null,
            lastRunOrdinal: null,
            handoffIds: [],
            forkedFrom: null,
            pendingBackgroundTasks: [],
            createdAt,
            updatedAt,
          };
    const thread: OrchestrationV2AppThread = {
      createdBy: "system",
      creationSource: "server",
      id: threadId,
      projectId: project.id,
      title: session.title ?? shortTitle(first.text) ?? "Untitled thread",
      providerInstanceId,
      modelSelection: {
        instanceId: providerInstanceId,
        model: model ?? DEFAULT_MODEL_BY_PROVIDER[driver] ?? DEFAULT_MODEL,
      },
      runtimeMode: resolveProjectSettings(settings, project.id, project).settings
        .defaultRuntimeMode,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      branch: null,
      worktreePath: null,
      linkedPullRequest: null,
      branchPullRequest: null,
      activeProviderThreadId: providerThread?.id ?? null,
      // Without a native session, this hands the imported messages to the first run.
      historyOrigin: "v1_import",
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
      forkedFrom: null,
      createdAt,
      updatedAt,
      archivedAt: null,
      settledOverride: "active",
      settledAt: null,
      unsettledAt: now,
      snoozedUntil: null,
      snoozedAt: null,
      pinnedAt: null,
      pinOrderKey: null,
      activeOrderKey: null,
      lastVisitedAt: null,
      deletedAt: null,
    };
    const events: ReadonlyArray<OrchestrationV2DomainEvent> = [
      {
        id: EventId.make(`${EVENT_PREFIX}:thread:${threadId}:created`),
        type: "thread.created",
        threadId,
        providerInstanceId,
        occurredAt: createdAt,
        payload: thread,
      },
      ...kept.flatMap((message, index) =>
        ImportedHistory.importedMessageEvents({ prefix: EVENT_PREFIX, threadId, index, message }),
      ),
      ...(providerThread === null
        ? []
        : [
            {
              id: EventId.make(`${EVENT_PREFIX}:provider-thread:${threadId}`),
              type: "provider-thread.updated" as const,
              threadId,
              driver,
              providerInstanceId,
              occurredAt: updatedAt,
              payload: providerThread,
            },
          ]),
    ];
    const guard = providerThread === null ? {} : { unlessNativeThreadOwned: providerThread };
    const notSaved = (cause: unknown) => new ProjectSessionError({ reason: "not-saved", cause });
    // As in the session importer: a deleted thread is purged, then created again in its tombstone.
    const recreate = threadCommands.withLock(
      threadId,
      Effect.gen(function* () {
        yield* maintenance.purgeDeletedThread(threadId);
        const { thread: tombstone } = yield* orchestrator.getThreadRecords(threadId, []);
        if (
          tombstone.deletedAt === null ||
          tombstone.title !== ProjectionMaintenance.DELETED_THREAD_TITLE
        ) {
          return [];
        }
        return yield* eventSink.write({
          ...guard,
          events: yield* Effect.forEach(events, (event) =>
            Effect.map(idAllocator.allocate.event({ threadId }), (id) => ({ ...event, id })),
          ),
        });
      }),
    );
    const committed = yield* (yield* threadState(threadId)) === "deleted"
      ? recreate.pipe(Effect.mapError(notSaved))
      : eventSink.write({ ...guard, events }).pipe(Effect.mapError(notSaved));
    if (committed.length === 0) return yield* new ProjectSessionError({ reason: "not-saved" });
    return threadId;
  });

  const resume = Effect.fn("ProjectSessions.resume")(
    function* (input: ProjectSessionResumeInput) {
      const project = yield* getProject(input.projectId);
      const existing = ThreadId.make(importThreadId(input));
      if ((yield* threadState(existing)) === "live") return { threadId: existing };
      const { sessions } = yield* findSessions(project);
      const session = sessions.find(
        ({ source, providerInstanceId, sessionId }) =>
          source === input.source &&
          providerInstanceId === input.providerInstanceId &&
          sessionId === input.sessionId,
      );
      if (session === undefined) {
        return yield* new ProjectSessionError({ reason: "session-not-found" });
      }
      const threadId =
        session.kind === "transcript"
          ? yield* resumeTranscript(project, session)
          : yield* resumeStored(project, session);
      return { threadId };
    },
    (effect) => resumeLock.withPermits(1)(effect),
  );

  return ProjectSessions.of({ list, resume, search, locate });
});

export const layer = Layer.effect(ProjectSessions, make);
