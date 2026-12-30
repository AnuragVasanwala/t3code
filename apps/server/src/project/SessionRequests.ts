/**
 * Work the orchestrator's agent wants to give an existing session: it finds the session, and asks
 * the user in a card. Only the user's answer sends anything, from a client. Neither asking nor the
 * session's work is waited for by the agent (provider CLIs abandon a long tool call); it hears how
 * the request ended as a notification.
 */
import {
  CommandId,
  type IsoDateTime,
  MessageId,
  type NodeId,
  ProjectId,
  type RunId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import {
  type ChatAttachment,
  ChatAttachmentId,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@t3tools/contracts/chatAttachment";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type {
  OrchestrationV2Notification,
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import type { Project } from "@t3tools/contracts/project";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import {
  SESSION_REQUEST_MAX_FILES,
  SESSION_REQUEST_MAX_MESSAGE_CHARS,
  SESSION_REQUEST_MAX_REFERENCES,
  SESSION_REQUEST_MAX_TARGETS,
  type SessionRequestAnswerInput,
  SessionRequestError,
  type SessionRequestFile,
  SessionRequestOutcome,
  SessionRequestReference,
  SessionRequestStatus,
  type SessionRequestTarget,
} from "@t3tools/contracts/sessionRequest";
import {
  SUBAGENT_RESULT_TURN_ITEM_TYPES,
  subagentResultForRun,
} from "@t3tools/provider-core/server/subagentProjection";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Mime from "effect/http/Mime";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as AttachmentUpload from "../assets/AttachmentUpload.ts";
import { attachmentFileExtension, createPendingAttachmentId } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ThreadMessageIntake from "../orchestration-v2/ThreadMessageIntake.ts";
import * as ThreadSearch from "../orchestration-v2/ThreadSearch.ts";
import type * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProjectService from "./ProjectService.ts";
import * as ProjectSessions from "./ProjectSessions.ts";
import { sessionRequestMessage } from "./sessionRequestMessage.ts";
import { isProvider, searchTerms } from "./sessionSearch.ts";

const DEFAULT_SEARCH_LIMIT = 10;
const MAX_SEARCH_LIMIT = 25;
const MAX_SEARCH_TERMS = 8;
const REPORTED_REPLY_CHARS = 6_000;
const WAIT_MS = 12 * 60 * 60_000;
const RETRY_WAIT = "30 seconds";
const RETRY_LIMIT = 20;
/** The image types every provider takes; other images go as files. */
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

type SessionRequestItem = Extract<OrchestrationV2TurnItem, { readonly type: "session_request" }>;

type SessionRequestCard = Pick<
  SessionRequestItem,
  | "id"
  | "threadId"
  | "targets"
  | "reason"
  | "message"
  | "files"
  | "references"
  | "requestStatus"
  | "sentThreadId"
  | "sentRunId"
  | "outcome"
> & { readonly runId: RunId; readonly nodeId: NodeId };

type SessionRequestWake = {
  readonly text: string;
  readonly notification: OrchestrationV2Notification;
};

const SessionId = TrimmedNonEmptyString.annotate({
  description: "The `id` of a session t3_session_search returned, or a thread id.",
});

export const SessionSearchInput = Schema.Struct({
  query: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(300)).annotate({
      description:
        "Words from the session's title or conversation, such as a feature, file or person. Omit it to list the latest earlier sessions.",
    }),
  ),
  projectId: Schema.optional(ProjectId),
  provider: Schema.optional(
    TrimmedNonEmptyString.annotate({
      description: "Only sessions of this provider, such as claude, codex, gemini or opencode.",
    }),
  ),
  limit: Schema.optional(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_SEARCH_LIMIT),
    ),
  ),
});
export type SessionSearchInput = typeof SessionSearchInput.Type;

const FoundSession = Schema.Struct({
  id: ThreadId,
  title: Schema.String,
  provider: Schema.String,
  projectId: ProjectId,
  project: Schema.String,
  lastActiveAt: Schema.String,
  snippet: Schema.optional(Schema.String),
  link: Schema.optional(Schema.String),
});

export const SessionSearchResult = Schema.Struct({
  threads: Schema.Array(FoundSession),
  earlierSessions: Schema.Array(FoundSession),
  note: Schema.optional(Schema.String),
});
export type SessionSearchResult = typeof SessionSearchResult.Type;

export const SessionAskInput = Schema.Struct({
  sessionId: SessionId,
  alternatives: Schema.optional(
    Schema.Array(SessionId)
      .check(Schema.isMaxLength(SESSION_REQUEST_MAX_TARGETS - 1))
      .annotate({
        description:
          "Other sessions that may be the one the user means. The user picks one in the card.",
      }),
  ),
  message: TrimmedNonEmptyString.check(
    Schema.isMaxLength(SESSION_REQUEST_MAX_MESSAGE_CHARS),
  ).annotate({
    description:
      "The prompt that session gets, complete on its own: goal, constraints and what done means. The user can edit it.",
  }),
  reason: TrimmedNonEmptyString.check(Schema.isMaxLength(500)).annotate({
    description: "One sentence for the user: why this session is the right one.",
  }),
  files: Schema.optional(
    Schema.Array(TrimmedNonEmptyString)
      .check(Schema.isMaxLength(SESSION_REQUEST_MAX_FILES))
      .annotate({ description: "Absolute paths of files the session needs." }),
  ),
  references: Schema.optional(
    Schema.Array(SessionRequestReference)
      .check(Schema.isMaxLength(SESSION_REQUEST_MAX_REFERENCES))
      .annotate({
        description:
          "Material from other tools, such as a Slack thread or an email. `source` names the tool and `content` holds the relevant text: that session may not be able to open `url`.",
      }),
  ),
  clientRequestId: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(200)).annotate({
      description: "Repeat it when you retry the same request, so only one card is shown.",
    }),
  ),
});
export type SessionAskInput = typeof SessionAskInput.Type;

export const SessionAskResult = Schema.Struct({
  status: SessionRequestStatus,
  outcome: Schema.optional(SessionRequestOutcome),
  session: Schema.String,
  threadId: Schema.optional(ThreadId),
  next: Schema.optional(Schema.String),
});
export type SessionAskResult = typeof SessionAskResult.Type;

export class SessionRequests extends Context.Service<
  SessionRequests,
  {
    readonly search: (
      scope: McpInvocationContext.McpInvocationScope,
      input: SessionSearchInput,
    ) => Effect.Effect<SessionSearchResult, OrchestratorMcpFailure>;
    /** Shows the card in the calling thread and returns at once. */
    readonly ask: (
      scope: McpInvocationContext.McpInvocationScope,
      input: SessionAskInput,
    ) => Effect.Effect<SessionAskResult, OrchestratorMcpFailure>;
    /**
     * Sends what the user approved, or declines. A message that could not be sent leaves the card
     * waiting, so the user can try again or pick another session.
     */
    readonly answer: (input: SessionRequestAnswerInput) => Effect.Effect<void, SessionRequestError>;
    /** Whether `threadId` is one of the orchestrator's own threads, rather than a project's. */
    readonly isOrchestratorThread: (threadId: ThreadId) => Effect.Effect<boolean>;
  }
>()("t3/project/SessionRequests") {}

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : typeof error === "string" ? error : "unknown error";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const unreadable = (error: unknown) =>
  new OrchestratorMcpFailure({
    code: "orchestration_error",
    message: `The sessions could not be read: ${errorMessage(error)}`,
  });

const providerName = (driver: ProviderDriverKind) => PROVIDER_DISPLAY_NAMES[driver] ?? driver;

/** Turn item ids are global; a later provider session may reuse a key. */
const cardId = (threadId: ThreadId, requestNamespace: string, key: string) =>
  TurnItemId.make(
    `turn-item:session-request:${encodeURIComponent(threadId)}:${encodeURIComponent(requestNamespace)}:${encodeURIComponent(key)}`,
  );

const askResult = (card: SessionRequestCard): SessionAskResult => ({
  status: card.requestStatus,
  ...(card.outcome === undefined ? {} : { outcome: card.outcome }),
  session: card.targets[0]?.title ?? "",
  ...(card.sentThreadId === undefined ? {} : { threadId: card.sentThreadId }),
  ...(card.requestStatus === "pending"
    ? {
        next: "The user sees the request now. Say in one sentence what you asked, then end your turn: you are told when the user declines or when that session finishes. Do not send it another way.",
      }
    : {}),
});

const outcomeOf = (run: OrchestrationV2Run | null): SessionRequestOutcome =>
  run?.status === "completed" ? "completed" : run?.status === "failed" ? "failed" : "stopped";

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const receipts = yield* CommandReceiptStore.CommandReceiptStoreV2;
  const threadSearch = yield* ThreadSearch.ThreadSearch;
  const projects = yield* ProjectService.ProjectService;
  const projectSessions = yield* ProjectSessions.ProjectSessions;
  const providers = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const config = yield* ServerConfig.ServerConfig;
  const random = yield* SecureRandom.SecureRandom;
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const uploadContext = yield* Effect.context<
    | DocumentText.DocumentText
    | FileSystem.FileSystem
    | Path.Path
    | SecureRandom.SecureRandom
    | ServerConfig.ServerConfig
    | ThreadManagementService.ThreadManagementService
  >();
  const sendWithAttachments = yield* ThreadMessageIntake.makeAttachmentSender;
  const scope = yield* Effect.scope;
  const answerLocks = yield* KeyedLock.make<TurnItemId>();
  const orchestratorRoot = ProjectSessions.orchestratorFolder(path, config.baseDir);

  const findProject = (projectId: ProjectId) =>
    projects.getById(projectId).pipe(
      Effect.map(Option.filter((project) => project.deletedAt === null)),
      Effect.orElseSucceed(() => Option.none<Project>()),
    );

  // Read for every tool request; a thread keeps its project.
  const orchestratorThreads = new Map<ThreadId, boolean>();
  const isOrchestratorThread: SessionRequests["Service"]["isOrchestratorThread"] = Effect.fn(
    "SessionRequests.isOrchestratorThread",
  )(
    function* (threadId) {
      const known = orchestratorThreads.get(threadId);
      if (known !== undefined) return known;
      const { thread } = yield* threads.getThreadRecords(threadId, []);
      const project = yield* projects.getById(thread.projectId);
      const isOwn = Option.exists(
        project,
        ({ workspaceRoot }) => workspaceRoot === orchestratorRoot,
      );
      orchestratorThreads.set(threadId, isOwn);
      return isOwn;
    },
    Effect.orElseSucceed(() => false),
  );

  const requireOrchestrator = Effect.fn("SessionRequests.requireOrchestrator")(function* (
    invocation: McpInvocationContext.McpInvocationScope,
    tool: string,
  ) {
    const caller = yield* McpInvocationContext.requireThreadScope(invocation, tool);
    const { threadId, subagent } = caller.thread;
    if (subagent !== true && (yield* isOrchestratorThread(threadId))) return caller.thread;
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: `Only the orchestrator can use ${tool}.`,
    });
  });

  /** A thread that can take work, or null. The orchestrator's own threads are not project work. */
  const threadTarget = Effect.fn("SessionRequests.threadTarget")(function* (threadId: ThreadId) {
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null || shell.deletedAt !== null || shell.archivedAt !== null) return null;
    const [project, instance] = yield* Effect.all([
      findProject(shell.projectId),
      providers.getInstance(shell.providerInstanceId),
    ]);
    if (Option.isNone(project) || project.value.workspaceRoot === orchestratorRoot) return null;
    return {
      workspaceRoot: shell.worktreePath ?? project.value.workspaceRoot,
      isSubagent: shell.lineage.parentThreadId !== null,
      target: {
        id: shell.id,
        projectId: shell.projectId,
        projectTitle: project.value.title,
        title: shell.title,
        // A provider that is off keeps its threads; sending there then explains it.
        driver: instance?.driverKind ?? ProviderDriverKind.make(shell.providerInstanceId),
        providerInstanceId: shell.providerInstanceId,
        lastActiveAt: DateTime.formatIso(shell.latestVisibleMessage?.updatedAt ?? shell.updatedAt),
      } satisfies SessionRequestTarget,
    };
  });

  const sessionTarget = ({
    id,
    project,
    session,
  }: ProjectSessions.LocatedSession): SessionRequestTarget => ({
    id,
    projectId: project.id,
    projectTitle: project.title,
    title: session.title ?? "Untitled session",
    driver: ProjectSessions.DRIVER_BY_SOURCE[session.source],
    providerInstanceId: session.providerInstanceId,
    lastActiveAt: session.lastActiveAt as IsoDateTime,
    session: {
      source: session.source,
      sessionId: session.sessionId,
      continuesFrom: session.continuesFrom,
    },
  });

  const findTarget = Effect.fn("SessionRequests.findTarget")(function* (id: string) {
    const threadId = ThreadId.make(id);
    const thread = yield* threadTarget(threadId);
    if (thread !== null) return thread.target;
    const located = yield* projectSessions.locate(threadId);
    return Option.isSome(located) ? sessionTarget(located.value) : null;
  }, Effect.mapError(unreadable));

  /**
   * Thread search wants every word of the query. Earlier sessions match on half of them, so
   * threads do too, or an old session would be offered over the open thread that fits better.
   */
  const findThreads = Effect.fn("SessionRequests.findThreads")(function* (
    query: string,
    projectId: ProjectId | undefined,
    limit: number,
  ) {
    const find = (words: string) =>
      threadSearch
        .searchThreads({ query: words, projectId, limit })
        .pipe(Effect.map(({ matches }) => matches));
    const whole = yield* find(query);
    const terms = searchTerms(query).slice(0, MAX_SEARCH_TERMS);
    if (whole.length >= limit || terms.length < 2) return whole;
    const shown = new Set(whole.map((hit) => hit.threadId));
    const partial = new Map<
      ThreadId,
      { readonly hit: ThreadSearch.ThreadSearchHit; count: number }
    >();
    for (const hit of (yield* Effect.forEach(terms, find)).flat()) {
      if (shown.has(hit.threadId)) continue;
      const known = partial.get(hit.threadId);
      if (known === undefined) partial.set(hit.threadId, { hit, count: 1 });
      else known.count += 1;
    }
    const enough = [...partial.values()]
      .filter(({ count }) => count * 2 >= terms.length)
      .toSorted((left, right) => right.count - left.count);
    return [...whole, ...enough.map(({ hit }) => hit)].slice(0, limit);
  }, Effect.mapError(unreadable));

  const search: SessionRequests["Service"]["search"] = Effect.fn("SessionRequests.search")(
    function* (invocation, input) {
      yield* requireOrchestrator(invocation, "t3_session_search");
      const { query, projectId, provider } = input;
      const limit = input.limit ?? DEFAULT_SEARCH_LIMIT;
      const row = (target: SessionRequestTarget, snippet: string | null | undefined) => ({
        id: target.id,
        title: target.title,
        provider: providerName(target.driver),
        projectId: target.projectId,
        project: target.projectTitle,
        lastActiveAt: target.lastActiveAt,
        ...(snippet == null ? {} : { snippet }),
      });

      const hits = query === undefined ? [] : yield* findThreads(query, projectId, limit * 2);
      const foundThreads = yield* Effect.forEach(hits, (hit) =>
        threadTarget(hit.threadId).pipe(
          Effect.mapError(unreadable),
          Effect.map((thread) =>
            thread === null ||
            thread.isSubagent ||
            !isProvider(provider, [thread.target.driver, thread.target.providerInstanceId])
              ? []
              : [
                  {
                    ...row(thread.target, hit.snippet),
                    link: McpInvocationContext.threadLinkFor(
                      invocation,
                      thread.target.id,
                      thread.target.title,
                    ),
                  },
                ],
          ),
        ),
      );
      const { matches, titleOnlyCount } = yield* projectSessions
        .search({ query, projectId, provider, limit })
        .pipe(Effect.mapError(unreadable));
      const found = {
        threads: foundThreads.flat().slice(0, limit),
        earlierSessions: matches.map((match) => row(sessionTarget(match), match.snippet)),
      };
      const note =
        found.threads.length + found.earlierSessions.length === 0
          ? "Nothing matched. Try fewer or other words, or no provider. Only folders added as projects in T3 Code are searched: when the session ran somewhere else, ask the user to add that folder."
          : titleOnlyCount > 0
            ? `The conversations of the ${titleOnlyCount} oldest earlier sessions were not searched, only their titles. Pass projectId to search one project's.`
            : undefined;
      return { ...found, ...(note === undefined ? {} : { note }) };
    },
  );

  const readFileInfo = Effect.fn("SessionRequests.readFileInfo")(function* (filePath: string) {
    const real = yield* fs.realPath(filePath);
    const info = yield* fs.stat(real);
    return { path: real, isFile: info.type === "File", sizeBytes: Number(info.size) };
  });

  const askedFile = Effect.fn("SessionRequests.askedFile")(function* (filePath: string) {
    if (!path.isAbsolute(filePath)) {
      return yield* invalid(`${filePath} is not an absolute path.`);
    }
    const info = yield* readFileInfo(filePath).pipe(
      Effect.mapError(() => invalid(`${filePath} does not exist or cannot be read.`)),
    );
    if (!info.isFile) return yield* invalid(`${filePath} is not a file.`);
    if (info.sizeBytes === 0) return yield* invalid(`${filePath} is empty.`);
    if (info.sizeBytes > PROVIDER_SEND_TURN_MAX_FILE_BYTES) {
      return yield* invalid(`${filePath} is larger than 50 MB.`);
    }
    return {
      path: info.path,
      name: path.basename(info.path),
      sizeBytes: info.sizeBytes,
    } satisfies SessionRequestFile;
  });

  const readCard = (threadId: ThreadId, turnItemId: TurnItemId) =>
    threads
      .getThreadRecords(threadId, ["turnItems"], {
        turnItemTypes: ["session_request"],
        messageRoles: [],
      })
      .pipe(
        Effect.map((records): SessionRequestCard | undefined => {
          const item = records.turnItems.find((candidate) => candidate.id === turnItemId);
          return item?.type === "session_request" &&
            item.runId !== null &&
            item.nodeId !== null &&
            records.thread.deletedAt === null
            ? { ...item, runId: item.runId, nodeId: item.nodeId }
            : undefined;
        }),
      );

  const record = (card: SessionRequestCard, commandId: CommandId, wake?: SessionRequestWake) =>
    threads.dispatch({
      type: "session_request.record",
      commandId,
      threadId: card.threadId,
      runId: card.runId,
      nodeId: card.nodeId,
      turnItemId: card.id,
      targets: card.targets,
      reason: card.reason,
      message: card.message,
      files: card.files,
      references: card.references,
      requestStatus: card.requestStatus,
      ...(card.sentThreadId === undefined ? {} : { sentThreadId: card.sentThreadId }),
      ...(card.sentRunId === undefined ? {} : { sentRunId: card.sentRunId }),
      ...(card.outcome === undefined ? {} : { outcome: card.outcome }),
      ...(wake === undefined
        ? {}
        : { wake: { ...wake, messageId: MessageId.make(`message:session-request:${card.id}`) } }),
    });

  const ask: SessionRequests["Service"]["ask"] = Effect.fn("SessionRequests.ask")(
    function* (invocation, input) {
      const caller = yield* requireOrchestrator(invocation, "t3_session_ask");
      const { threadId } = caller;
      const key = input.clientRequestId ?? (yield* random.uuidV4());
      const turnItemId = cardId(threadId, invocation.requestNamespace, key);
      if (input.clientRequestId !== undefined) {
        const existing = yield* readCard(threadId, turnItemId).pipe(Effect.mapError(unreadable));
        if (existing !== undefined) return askResult(existing);
      }

      const picked = yield* findTarget(input.sessionId);
      if (picked === null) {
        return yield* invalid(
          `No session has the id ${input.sessionId}. It may be archived or deleted. Find it with t3_session_search.`,
        );
      }
      const others = yield* Effect.forEach(
        new Set(input.alternatives?.filter((id) => id !== input.sessionId)),
        findTarget,
      );
      const files = yield* Effect.forEach(new Set(input.files), askedFile);

      const parent = yield* threads
        .getThreadRecords(threadId, ["runs"], { messageRoles: [] })
        .pipe(Effect.mapError(unreadable));
      const run = ThreadManagementService.latestActiveRun(parent);
      if (
        run === undefined ||
        run.rootNodeId === null ||
        run.providerInstanceId !== caller.providerInstanceId
      ) {
        return yield* new OrchestratorMcpFailure({
          code: "parent_not_active",
          message: "Asking a session requires an active run owned by this MCP provider session.",
        });
      }
      const card: SessionRequestCard = {
        id: turnItemId,
        threadId,
        runId: run.id,
        nodeId: run.rootNodeId,
        targets: [picked, ...others.filter((target) => target !== null)],
        reason: input.reason,
        message: input.message,
        files,
        references: input.references ?? [],
        requestStatus: "pending",
      };
      yield* record(
        card,
        CommandId.make(
          `command:mcp:${encodeURIComponent(invocation.requestNamespace)}:session-request:${encodeURIComponent(key)}`,
        ),
      ).pipe(
        Effect.mapError(
          (error) =>
            new OrchestratorMcpFailure({
              code: "orchestration_error",
              message: `The request could not be shown: ${errorMessage(error)}`,
            }),
        ),
      );
      return askResult(card);
    },
  );

  /** The thread of a target, resumed first when it is still a session outside T3 Code. */
  const openTarget = Effect.fn("SessionRequests.openTarget")(function* (
    target: SessionRequestTarget,
  ) {
    const unavailable = (detail: string, cause?: unknown) =>
      new SessionRequestError({
        reason: "session-unavailable",
        detail,
        ...(cause === undefined ? {} : { cause }),
      });
    if (target.session !== undefined) {
      const { projectId, providerInstanceId, session } = target;
      yield* projectSessions
        .resume({
          projectId,
          providerInstanceId,
          source: session.source,
          sessionId: session.sessionId,
        })
        .pipe(
          Effect.mapError((cause) =>
            unavailable(
              "This session could not be resumed. It may have been moved or deleted.",
              cause,
            ),
          ),
        );
    }
    const thread = yield* threadTarget(target.id).pipe(
      Effect.mapError((cause) => new SessionRequestError({ reason: "load-failed", cause })),
    );
    if (thread === null) {
      return yield* unavailable("This session was archived or deleted. Pick another one.");
    }
    if ((yield* providers.getInstance(target.providerInstanceId)) === undefined) {
      return yield* unavailable(
        `${providerName(target.driver)} is turned off in this profile. Turn it on in Settings, then send again.`,
      );
    }
    return thread;
  });

  /** Files outside the session's folder go as attachments, since its agent may not read there. */
  const attach = Effect.fn("SessionRequests.attach")(function* (file: SessionRequestFile) {
    const failed = (detail: string, cause?: unknown) =>
      new SessionRequestError({
        reason: "file-unavailable",
        detail,
        ...(cause === undefined ? {} : { cause }),
      });
    const bytes = yield* fs
      .readFile(file.path)
      .pipe(Effect.mapError((cause) => failed(`${file.name} can no longer be read.`, cause)));
    const mimeType = Option.getOrElse(
      Mime.getType(file.name),
      () => "application/octet-stream",
    ).toLowerCase();
    const type =
      IMAGE_TYPES.has(mimeType) && bytes.byteLength <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES
        ? ("image" as const)
        : ("file" as const);
    const attachment: ChatAttachment = {
      type,
      id: ChatAttachmentId.make(
        createPendingAttachmentId(type === "file" ? attachmentFileExtension(file.name) : undefined),
      ),
      name: file.name.slice(0, 255),
      mimeType: mimeType.slice(0, 100),
      sizeBytes: bytes.byteLength,
    };
    const stored = yield* AttachmentUpload.storeAttachmentUpload(
      {
        version: 1,
        kind: "attachment-upload",
        type,
        attachmentId: attachment.id,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        expiresAt: DateTime.toEpochMillis(yield* DateTime.now),
      },
      bytes,
    );
    if (!stored.ok) return yield* failed(`${file.name} could not be attached: ${stored.detail}`);
    return attachment;
  });

  const checkFile = Effect.fn("SessionRequests.checkFile")(function* (file: SessionRequestFile) {
    const info = yield* readFileInfo(file.path).pipe(Effect.option);
    // A path that now leads elsewhere is not the file the user saw in the card.
    if (
      Option.isNone(info) ||
      info.value.path !== file.path ||
      !info.value.isFile ||
      info.value.sizeBytes === 0 ||
      info.value.sizeBytes > PROVIDER_SEND_TURN_MAX_FILE_BYTES
    ) {
      return yield* new SessionRequestError({
        reason: "file-unavailable",
        detail: `${file.name} was moved, changed or deleted. Remove it from the request to send without it.`,
      });
    }
    return { ...file, sizeBytes: info.value.sizeBytes };
  });

  /** An accepted send is found again by its id, but a refused one would only repeat its refusal. */
  const sendCommandId = Effect.fn("SessionRequests.sendCommandId")(function* (cardId: TurnItemId) {
    for (let attempt = 1; ; attempt += 1) {
      const commandId = CommandId.make(`session-request:${cardId}:send:${attempt}`);
      const receipt = yield* receipts
        .getByCommandId(commandId)
        .pipe(
          Effect.mapError((cause) => new SessionRequestError({ reason: "load-failed", cause })),
        );
      if (Option.isNone(receipt) || receipt.value.status === "accepted") return commandId;
    }
  });

  const send = Effect.fn("SessionRequests.send")(function* (
    card: SessionRequestCard,
    answer: Extract<SessionRequestAnswerInput["answer"], { readonly type: "send" }>,
  ) {
    const target = card.targets.find(({ id }) => id === answer.targetId);
    if (target === undefined) return yield* new SessionRequestError({ reason: "not-found" });
    const files = yield* Effect.forEach(
      card.files.filter((file) => answer.files.includes(file.path)),
      checkFile,
    );
    const references = card.references.filter((_, index) => answer.references.includes(index));
    const thread = yield* openTarget(target);
    const isInside = (file: SessionRequestFile) => {
      const relative = path.relative(thread.workspaceRoot, file.path);
      return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
    };
    const attachments = yield* Effect.forEach(
      files.filter((file) => !isInside(file)),
      attach,
    );
    const commandId = yield* sendCommandId(card.id);
    const sent = yield* sendWithAttachments({
      retryable: true,
      projectId: thread.target.projectId,
      threadId: thread.target.id,
      commandId,
      messageId: MessageId.make(commandId),
      senderThreadId: card.threadId,
      text: sessionRequestMessage({
        message: answer.message,
        files: files.filter(isInside).map((file) => file.path),
        references,
      }),
      attachments,
      // Its own turn, so a session that is busy finishes what it does first.
      mode: "queue",
      createdBy: "agent",
      creationSource: "mcp",
    }).pipe(
      Effect.mapError(
        (cause) =>
          new SessionRequestError({ reason: "not-sent", detail: errorMessage(cause), cause }),
      ),
    );
    return {
      ...card,
      targets: [thread.target],
      message: answer.message,
      files,
      references,
      requestStatus: "sent" as const,
      sentThreadId: thread.target.id,
      sentRunId: sent.run.id,
    } satisfies SessionRequestCard;
  }, Effect.provideContext(uploadContext));

  /** Waits for the session to finish, then closes the card and tells the agent. */
  const follow = Effect.fn("SessionRequests.follow")(function* (card: SessionRequestCard) {
    const { sentThreadId: threadId, sentRunId: runId } = card;
    const target = card.targets[0];
    if (threadId === undefined || runId === undefined || target === undefined) return;

    const isGone = threadTarget(threadId).pipe(
      Effect.map((thread) => thread === null),
      Effect.orElseSucceed(() => false),
    );
    const finished = Effect.gen(function* () {
      while (true) {
        const result = yield* threads.waitForThread({
          projectId: target.projectId,
          threadId,
          runId,
          timeoutMs: WAIT_MS,
          untilDelegatedWorkSettled: true,
        });
        if (!result.timedOut) return result.resultRun ?? result.run;
      }
    });
    const run = yield* finished.pipe(
      Effect.catch((error) =>
        Effect.flatMap(isGone, (gone) => (gone ? Effect.succeed(null) : Effect.fail(error))),
      ),
      // A card that stays open is followed again after the next start.
      Effect.retry({ schedule: Schedule.spaced(RETRY_WAIT), times: RETRY_LIMIT }),
    );
    const reply =
      run === null
        ? null
        : yield* threads
            .getThreadRecords(threadId, ["messages", "turnItems", "providerTurns", "runs"], {
              messageRoles: ["assistant"],
              messageRunIds: [run.id],
              turnItemRunIds: [run.id],
              turnItemTypes: SUBAGENT_RESULT_TURN_ITEM_TYPES,
            })
            .pipe(
              Effect.map((records) => subagentResultForRun(records, run).text),
              Effect.orElseSucceed(() => null),
            );
    const outcome = outcomeOf(run);
    yield* record(
      { ...card, outcome },
      CommandId.make(`session-request:${card.id}:finished`),
      finishedWake({ threadId, title: target.title, outcome, reply }),
    );
  });

  const followInBackground = (card: SessionRequestCard) =>
    follow(card).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not record how a session request ended.", {
          turnItemId: card.id,
          cause,
        }),
      ),
      Effect.forkIn(scope),
      Effect.asVoid,
    );

  const answer: SessionRequests["Service"]["answer"] = Effect.fn("SessionRequests.answer")(
    function* (input) {
      yield* Effect.annotateCurrentSpan({
        "orchestration_v2.thread_id": input.threadId,
        "session_request.answer": input.answer.type,
      });
      const card = yield* readCard(input.threadId, input.turnItemId).pipe(
        Effect.mapError((cause) => new SessionRequestError({ reason: "load-failed", cause })),
      );
      if (card === undefined) return yield* new SessionRequestError({ reason: "not-found" });
      if (card.requestStatus !== "pending") {
        return yield* new SessionRequestError({ reason: "already-answered" });
      }
      const notRecorded = (cause: unknown) =>
        new SessionRequestError({
          reason: "not-sent",
          detail: "The answer could not be saved. Try again.",
          cause,
        });
      if (input.answer.type === "decline") {
        yield* record(
          { ...card, requestStatus: "declined" },
          CommandId.make(`session-request:${card.id}:declined`),
          declinedWake(card.targets[0]?.title ?? "that session"),
        ).pipe(Effect.mapError(notRecorded));
        return;
      }
      const sent = yield* send(card, input.answer);
      yield* record(sent, CommandId.make(`session-request:${card.id}:sent`)).pipe(
        Effect.mapError(notRecorded),
      );
      yield* followInBackground(sent);
    },
    (effect, input) => answerLocks.withLock(input.turnItemId, effect),
  );

  // Sessions that still work after a restart, read through the index of open items.
  const followOpenRequests = Effect.gen(function* () {
    const rows = yield* sql<{ readonly thread_id: string; readonly turn_item_id: string }>`
      SELECT thread_id, turn_item_id FROM orchestration_v2_projection_turn_items
      WHERE status IN ('pending', 'running', 'waiting')
        AND type = 'session_request' AND status = 'running'
    `;
    yield* Effect.forEach(rows, (row) =>
      readCard(ThreadId.make(row.thread_id), TurnItemId.make(row.turn_item_id)).pipe(
        Effect.flatMap((card) => (card === undefined ? Effect.void : followInBackground(card))),
      ),
    );
  });
  yield* followOpenRequests.pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Could not follow open session requests.", { cause }),
    ),
    Effect.forkIn(scope),
  );

  return SessionRequests.of({ search, ask, answer, isOrchestratorThread });
});

const declinedWake = (title: string): SessionRequestWake => ({
  text: `The user declined your request to "${title}". Nothing was sent. Do not send it another way; ask the user what they want instead if it is not clear.`,
  notification: {
    source: { kind: "background_task" },
    outcome: "cancelled",
    summary: `Not sent to ${title}`,
  },
});

const finishedWake = (input: {
  readonly threadId: ThreadId;
  readonly title: string;
  readonly outcome: SessionRequestOutcome;
  readonly reply: string | null;
}): SessionRequestWake => {
  const { threadId, title, outcome } = input;
  const ended = {
    completed: "finished your request",
    failed: "failed on your request",
    stopped: "stopped before it finished your request",
  }[outcome];
  const reply = input.reply?.trim() ?? "";
  const excerpt =
    reply.length > REPORTED_REPLY_CHARS
      ? `${reply.slice(0, REPORTED_REPLY_CHARS)}\n[The reply continues; read the thread for the rest.]`
      : reply;
  // Spread, since T3 Code releases up to 0.1.17 have no `threads` on a notice.
  const about = { threads: [{ threadId, title }] };
  const label = {
    completed: "Session finished",
    failed: "Session failed",
    stopped: "Session stopped",
  }[outcome];
  return {
    text: [
      `"${title}" (thread ${threadId}) ${ended}.`,
      excerpt === "" ? "It left no reply." : `Its last reply:\n\n${excerpt}`,
      "Tell the user the result in a few sentences. Use t3_thread_read for details and t3_thread_send for follow-up on this same request.",
    ].join("\n\n"),
    notification: {
      source: { kind: "background_task" },
      outcome: outcome === "stopped" ? "cancelled" : outcome,
      summary: `${label}: ${title}`,
      ...about,
    },
  };
};

export const layer = Layer.effect(SessionRequests, make);
