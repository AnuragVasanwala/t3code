/**
 * Messages between the agents of this app, in one profile or across profiles (Labs, off by
 * default). The server keeps two rules no agent can talk its way around: after a set number of
 * messages without a user, the next one waits for the user; and while an agent waits for its
 * user's decision, it neither sends nor receives one.
 */
import {
  AGENT_MESSAGE_MAX_CHARS,
  type AgentMessageAnswerInput,
  AgentMessageDelivery,
  AgentMessageError,
  type AgentMessageParty,
} from "@t3tools/contracts/agentMessages";
import {
  CommandId,
  MessageId,
  type NodeId,
  type RunId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type {
  OrchestrationV2ThreadShell,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import type { Project } from "@t3tools/contracts/project";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { agentAddress, agentCode, parseAgentAddress } from "@t3tools/shared/agentAddress";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import {
  DispatchModeLimit,
  type DispatchModes,
  exceededDispatchModeLimit,
} from "../orchestration-v2/DispatchModeLimit.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Exchanges from "./exchange.ts";
import * as ProfilePeers from "./ProfilePeers.ts";

const MAX_LISTED_AGENTS = 50;
/** How often a message held for another agent's user looks whether that user has decided. */
const REVIEW_CHECK_INTERVAL = "3 seconds";
/** A thread an agent started belongs to that agent's exchange; deeper chains start their own. */
const MAX_LAUNCH_DEPTH = 8;

type AgentMessageItem = Extract<OrchestrationV2TurnItem, { readonly type: "agent_message" }>;

type AgentMessageCard = Pick<
  AgentMessageItem,
  "id" | "threadId" | "to" | "message" | "count" | "limit" | "delivery" | "allowed"
> & { readonly runId: RunId; readonly nodeId: NodeId };

export const AgentListInput = Schema.Struct({
  query: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(200)).annotate({
      description: "Words from the agent's title or project. Omit it for the latest agents.",
    }),
  ),
});
export type AgentListInput = typeof AgentListInput.Type;

export const AgentListResult = Schema.Struct({
  yourId: Schema.String,
  agents: Schema.Array(ProfilePeers.AgentListEntry),
  note: Schema.optional(Schema.String),
});
export type AgentListResult = typeof AgentListResult.Type;

export const AgentSendInput = Schema.Struct({
  to: TrimmedNonEmptyString.annotate({
    description: "The agent id, such as personal_shop-web_k3f9x2ab.",
  }),
  message: TrimmedNonEmptyString.check(Schema.isMaxLength(AGENT_MESSAGE_MAX_CHARS)).annotate({
    description:
      "Plain text that is complete on its own: the other agent sees nothing of this conversation.",
  }),
  clientRequestId: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(200)).annotate({
      description: "Repeat it when you retry the same message, so it is sent once.",
    }),
  ),
});
export type AgentSendInput = typeof AgentSendInput.Type;

export const AgentSendResult = Schema.Struct({
  status: AgentMessageDelivery,
  to: Schema.String,
  /** The place of this message in the exchange, and where the app asks the user. */
  count: Schema.Int,
  limit: Schema.Int,
  next: Schema.String,
});
export type AgentSendResult = typeof AgentSendResult.Type;

export class AgentMessages extends Context.Service<
  AgentMessages,
  {
    /** Whether Labs → Messages between agents is on in this profile. */
    readonly enabled: Effect.Effect<boolean>;
    readonly list: (
      scope: McpInvocationContext.McpInvocationScope,
      input: AgentListInput,
    ) => Effect.Effect<AgentListResult, OrchestratorMcpFailure>;
    readonly send: (
      scope: McpInvocationContext.McpInvocationScope,
      input: AgentSendInput,
    ) => Effect.Effect<AgentSendResult, OrchestratorMcpFailure>;
    /** The user's answer to a held message. */
    readonly answer: (input: AgentMessageAnswerInput) => Effect.Effect<void, AgentMessageError>;
    /** What another profile of this app asks of the agents here. */
    readonly answerPeer: (
      request: ProfilePeers.AgentRequest,
    ) => Effect.Effect<ProfilePeers.AgentAnswer>;
    /**
     * Runs a message the older thread tools send to another thread under the same two rules, so
     * they are no way around them. A thread's own subagents are its work, not another agent.
     */
    readonly guarded: <A, E, R>(
      callerId: ThreadId,
      targetId: ThreadId,
      send: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | OrchestratorMcpFailure, R>;
  }
>()("t3/agentMessages/AgentMessages") {}

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : typeof error === "string" ? error : "unknown error";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const notSendable = (message: string) =>
  new OrchestratorMcpFailure({ code: "thread_not_sendable", message });
const failed = (what: string) => (error: unknown) =>
  new OrchestratorMcpFailure({
    code: "orchestration_error",
    message: `${what}: ${errorMessage(error)}`,
  });

/** The agent asked its user for something: an approval, an answer, a card or a plan to approve. */
const waitsForUser = (
  shell: Pick<
    OrchestrationV2ThreadShell,
    "pendingRuntimeRequest" | "hasActionableProposedPlan" | "pendingBackgroundTasks"
  >,
) =>
  shell.pendingRuntimeRequest !== null ||
  shell.hasActionableProposedPlan ||
  (shell.pendingBackgroundTasks ?? []).some((task) => task.needsUserAction === true);

const isOwnSubagent = (callerId: ThreadId, target: Pick<OrchestrationV2ThreadShell, "lineage">) =>
  target.lineage.relationshipToParent === "subagent" && target.lineage.parentThreadId === callerId;

const WAITS_FOR_ITS_USER =
  "This thread waits for the user's decision, so nothing can be sent to another agent now. End your turn; the user reviews it first. Send the message after that if it is still needed.";
const STOPPED =
  "The user stopped this exchange between agents. Do not send anything else until the user writes in this thread. End your turn.";

const NEXT = {
  sent: "Delivered. An answer arrives in this thread as a new message, so do not wait or poll for it: go on with your own work, or end your turn.",
  "held-limit":
    "Not delivered yet: the agents have used all messages they may exchange without the user, and the app now asks the user in this thread. End your turn. Do not send it again or by another tool.",
  "held-review":
    "Not delivered yet: the other agent waits for its user's decision. The app delivers this message after that. Go on with your own work or end your turn; do not send it again.",
  "not-sent": "This message was not sent, and will not be.",
} satisfies Record<AgentMessageDelivery, string>;

const cardId = (threadId: ThreadId, requestNamespace: string, key: string) =>
  TurnItemId.make(
    `turn-item:agent-message:${encodeURIComponent(threadId)}:${encodeURIComponent(requestNamespace)}:${encodeURIComponent(key)}`,
  );

const sendResult = (card: AgentMessageCard): AgentSendResult => ({
  status: card.delivery,
  to: card.to.agentId,
  count: card.count,
  limit: card.limit,
  next: NEXT[card.delivery],
});

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const providers = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const peers = yield* ProfilePeers.ProfilePeers;
  const config = yield* ServerConfig.ServerConfig;
  const environmentId = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;
  const random = yield* SecureRandom.SecureRandom;
  const sql = yield* SqlClient.SqlClient;
  const path = yield* Path.Path;
  const scope = yield* Effect.scope;
  const exchanges = yield* Exchanges.make(path.join(config.stateDir, "agent-messages.json"));
  // One message at a time: two sends that read the same count would both pass the limit.
  const sending = yield* Semaphore.make(1);

  const enabled = serverSettings.getSettings.pipe(
    Effect.map((settings) => settings.agentMessagesEnabled),
    Effect.orElseSucceed(() => false),
  );
  const unattendedLimit = serverSettings.getSettings.pipe(
    Effect.map((settings) => settings.agentMessagesUnattendedLimit),
  );

  const readShell = (threadId: ThreadId) =>
    threads
      .getThreadShell(threadId)
      .pipe(
        Effect.map((shell) =>
          shell === null || shell.deletedAt !== null || shell.archivedAt !== null ? null : shell,
        ),
      );

  const party = Effect.fn("AgentMessages.party")(function* (shell: OrchestrationV2ThreadShell) {
    const [project, instance, profile] = yield* Effect.all([
      projects.getById(shell.projectId).pipe(Effect.orElseSucceed(() => Option.none<Project>())),
      providers.getInstance(shell.providerInstanceId),
      peers.self,
    ]);
    const projectTitle = Option.match(project, { onNone: () => "", onSome: ({ title }) => title });
    return {
      agentId: agentAddress({ profileName: profile.name, projectTitle, threadId: shell.id }),
      environmentId,
      threadId: shell.id,
      title: shell.title,
      projectTitle,
      profileLabel: profile.label,
      driver: instance?.driverKind ?? ProviderDriverKind.make(shell.providerInstanceId),
    } satisfies AgentMessageParty;
  });

  /** Where `shell`'s count stands. A thread an agent started goes on with that agent's. */
  const exchangeOf = Effect.fn("AgentMessages.exchangeOf")(function* (
    shell: OrchestrationV2ThreadShell,
  ) {
    let current = shell;
    for (let depth = 0; depth < MAX_LAUNCH_DEPTH; depth += 1) {
      const wroteAt = current.latestUserAuthoredMessageAt ?? null;
      const known = exchanges.current(
        current.id,
        wroteAt === null ? null : DateTime.toEpochMillis(wroteAt),
      );
      if (known !== undefined) return known;
      const { messages } = yield* threads.getThreadRecords(current.id, ["messages"], {
        messageRoles: ["user"],
      });
      const launcherId = messages[0]?.senderThreadId ?? current.lineage.parentThreadId;
      const launcher =
        launcherId === null || launcherId === undefined || launcherId === current.id
          ? null
          : yield* threads.getThreadShell(launcherId);
      if (launcher === null) break;
      current = launcher;
    }
    return { id: `${current.id}@0`, since: 0, count: 0 } satisfies Exchanges.Exchange;
  });

  const listHere = Effect.fn("AgentMessages.listHere")(function* (query: string | undefined) {
    const words = query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
    const [entries, snapshot] = yield* Effect.all([
      threads.listProjectThreads({ includeSubagents: false }),
      projects.snapshot,
    ]);
    const titles = new Map(snapshot.projects.map((project) => [project.id, project.title]));
    const matching = entries
      .filter((entry) => {
        const text = `${entry.title} ${titles.get(entry.projectId) ?? ""}`.toLowerCase();
        return titles.has(entry.projectId) && words.every((word) => text.includes(word));
      })
      .toSorted((left, right) => DateTime.Order(right.updatedAt, left.updatedAt))
      .slice(0, MAX_LISTED_AGENTS);
    const listed = yield* Effect.forEach(matching, (entry) =>
      Effect.gen(function* () {
        const shell = yield* readShell(entry.id);
        if (shell === null) return [];
        const agent = yield* party(shell);
        return [
          {
            id: agent.agentId,
            title: agent.title,
            project: agent.projectTitle,
            profile: agent.profileLabel,
            provider: PROVIDER_DISPLAY_NAMES[agent.driver] ?? agent.driver,
            status: waitsForUser(shell)
              ? ("waiting for its user" as const)
              : shell.activeRunId === null
                ? ("idle" as const)
                : ("working" as const),
            lastActiveAt: DateTime.formatIso(shell.updatedAt),
          } satisfies ProfilePeers.AgentListEntry,
        ];
      }),
    );
    return listed.flat();
  });

  const agentWithCode = Effect.fn("AgentMessages.agentWithCode")(function* (code: string) {
    const entries = yield* threads.listProjectThreads({ includeSubagents: false });
    const entry = entries.find(({ id }) => agentCode(id) === code);
    return entry === undefined ? null : yield* readShell(entry.id);
  });

  const refusal = (
    target: OrchestrationV2ThreadShell,
    sender: DispatchModes & { readonly from: AgentMessageParty },
  ) =>
    exceededDispatchModeLimit(sender, target) === undefined ||
    exchanges.expectsReply(target.id, sender.from.threadId)
      ? undefined
      : `"${target.title}" runs in ${target.runtimeMode}/${target.interactionMode}, which is broader access than this thread's ${sender.runtimeMode}/${sender.interactionMode}. This thread can only answer messages from it. The user can write there directly.`;

  /** The agents of this profile, for one here and for one in another profile alike. */
  const answerHere = Effect.fn("AgentMessages.answerHere")(function* (
    request: ProfilePeers.AgentRequest,
  ) {
    if (request.type === "list") {
      return { type: "agents" as const, agents: yield* listHere(request.query) };
    }
    const target = yield* agentWithCode(request.code);
    if (target === null) return { type: "unknown-agent" as const };
    const refused = refusal(target, request);
    if (request.type === "find") {
      return {
        type: "found" as const,
        to: yield* party(target),
        exchange: yield* exchangeOf(target),
        waitsForUser: waitsForUser(target),
        ...(refused === undefined ? {} : { refused }),
      };
    }
    if (refused !== undefined) return { type: "refused" as const, detail: refused };
    if (waitsForUser(target)) return { type: "waits-for-user" as const };
    const { from, text, exchange, limit } = request;
    const commandId = CommandId.make(`agent-message:${request.id}:send`);
    const isReply = exchanges.expectsReply(target.id, from.threadId);
    const sent = yield* threads
      .sendToThread({
        projectId: target.projectId,
        threadId: target.id,
        commandId,
        messageId: MessageId.make(commandId),
        ...(from.environmentId === environmentId
          ? { senderThreadId: from.threadId }
          : {
              linkedSender: {
                environmentId: from.environmentId,
                threadId: from.threadId,
                title: from.title,
              },
            }),
        text,
        context: { version: 1, records: [], agent: { from, count: exchange.count, limit } },
        attachments: [],
        mode: "auto",
        createdBy: "agent",
        creationSource: "mcp",
      })
      .pipe(
        // The user can broaden the target's access after the check above.
        Effect.provideService(
          DispatchModeLimit,
          isReply
            ? undefined
            : { runtimeMode: request.runtimeMode, interactionMode: request.interactionMode },
        ),
        Effect.as({ type: "sent" as const }),
        Effect.catch((error) =>
          Effect.succeed(
            error._tag === "OrchestratorSteerBlockedByQuestionError"
              ? { type: "waits-for-user" as const }
              : { type: "refused" as const, detail: errorMessage(error) },
          ),
        ),
      );
    if (sent.type === "sent") {
      yield* exchanges.join(exchange, [target.id]);
      if (isReply) yield* exchanges.expectReply(target.id, from.threadId, -1);
    }
    return sent;
  });

  const askHere = (request: ProfilePeers.AgentRequest): Effect.Effect<ProfilePeers.AgentAnswer> =>
    answerHere(request).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not read the agents of this profile.", { cause }).pipe(
          Effect.as({ type: "unreachable" as const }),
        ),
      ),
    );

  const answerPeer: AgentMessages["Service"]["answerPeer"] = Effect.fn("AgentMessages.answerPeer")(
    function* (request) {
      return (yield* enabled) ? yield* askHere(request) : { type: "off" as const };
    },
  );

  /** Looks where the id says, and everywhere when no profile has that name. */
  const find = Effect.fn("AgentMessages.find")(function* (
    address: { readonly profileName: string; readonly code: string },
    sender: DispatchModes & { readonly from: AgentMessageParty },
  ) {
    const request = {
      type: "find" as const,
      code: address.code,
      from: sender.from,
      runtimeMode: sender.runtimeMode,
      interactionMode: sender.interactionMode,
    };
    const own = yield* peers.self;
    const others = yield* peers.others;
    const named = others.filter(({ name }) => name === address.profileName);
    const here = { label: own.label ?? own.name, ask: askHere };
    const places =
      named.length > 0 ? named : own.name === address.profileName ? [here] : [here, ...others];
    let unavailable: { readonly type: "off" | "unreachable"; readonly label: string } | undefined;
    for (const place of places) {
      const answer = yield* place.ask(request);
      if (answer.type === "found") return { ...answer, ask: place.ask };
      if (answer.type === "off" || answer.type === "unreachable") {
        unavailable = { type: answer.type, label: place.label };
      }
    }
    return unavailable ?? ({ type: "unknown-agent" } as const);
  });
  type Found = Extract<Effect.Success<ReturnType<typeof find>>, { readonly type: "found" }>;

  const readCards = (threadId: ThreadId) =>
    threads
      .getThreadRecords(threadId, ["turnItems"], {
        turnItemTypes: ["agent_message"],
        messageRoles: [],
      })
      .pipe(
        Effect.map(({ turnItems }) =>
          turnItems.flatMap((item) =>
            item.type === "agent_message" && item.runId !== null && item.nodeId !== null
              ? [{ ...item, runId: item.runId, nodeId: item.nodeId }]
              : [],
          ),
        ),
      );

  const record = (card: AgentMessageCard) =>
    threads.dispatch({
      type: "agent_message.record",
      commandId: CommandId.make(`agent-message:${card.id}:${card.delivery}`),
      threadId: card.threadId,
      runId: card.runId,
      nodeId: card.nodeId,
      turnItemId: card.id,
      to: card.to,
      message: card.message,
      count: card.count,
      limit: card.limit,
      delivery: card.delivery,
      ...(card.allowed === undefined ? {} : { allowed: card.allowed }),
    });

  /**
   * Gives `card`'s message to the other agent, or holds it while that agent waits for its user.
   * Both count it: a held one keeps its place, so an agent cannot go on past the limit meanwhile.
   */
  const deliver = Effect.fn("AgentMessages.deliver")(function* (
    card: AgentMessageCard,
    sender: OrchestrationV2ThreadShell,
    target: Found,
    exchange: Exchanges.Exchange,
  ) {
    const from = yield* party(sender);
    const answer = target.waitsForUser
      ? ({ type: "waits-for-user" } as const)
      : yield* target.ask({
          type: "deliver",
          code: agentCode(target.to.threadId),
          from,
          runtimeMode: sender.runtimeMode,
          interactionMode: sender.interactionMode,
          id: card.id,
          text: card.message,
          exchange,
          limit: card.limit,
        });
    if (answer.type !== "sent" && answer.type !== "waits-for-user") {
      return {
        type: "failed" as const,
        detail:
          answer.type === "refused"
            ? answer.detail
            : answer.type === "off"
              ? '"Messages between agents" is off in the other profile.'
              : "The other agent could not be reached.",
      };
    }
    yield* exchanges.join(exchange, [sender.id]);
    if (answer.type === "sent") {
      yield* exchanges.expectReply(sender.id, target.to.threadId, 1);
    }
    return {
      type: "recorded" as const,
      card: {
        ...card,
        to: target.to,
        count: exchange.count,
        delivery: answer.type === "sent" ? ("sent" as const) : ("held-review" as const),
      },
    };
  });

  /** Sends a held message once the other agent's user has decided. True when it is settled. */
  const retryHeld = Effect.fn("AgentMessages.retryHeld")(function* (
    held: Pick<AgentMessageCard, "id" | "threadId">,
  ) {
    const card = (yield* readCards(held.threadId)).find(({ id }) => id === held.id);
    if (card === undefined || card.delivery !== "held-review") return true;
    const drop = record({ ...card, delivery: "not-sent" }).pipe(Effect.as(true));
    const sender = yield* readShell(card.threadId);
    const address = parseAgentAddress(card.to.agentId);
    if (sender === null || address === null || !(yield* enabled)) return yield* drop;
    const target = yield* find(address, { ...modesOf(sender), from: yield* party(sender) });
    // A profile that is closed or off may come back; an agent that is gone will not.
    if (target.type === "unknown-agent") return yield* drop;
    if (target.type !== "found" || target.waitsForUser) return false;
    const exchange = Exchanges.newerExchange(yield* exchangeOf(sender), target.exchange);
    const outcome = yield* deliver(card, sender, target, {
      ...exchange,
      count: Math.max(exchange.count, card.count),
    });
    if (outcome.type === "failed") return yield* drop;
    if (outcome.card.delivery === "held-review") return false;
    yield* record(outcome.card);
    return true;
  });

  const followHeld = Effect.fn("AgentMessages.followHeld")(
    function* (held: Pick<AgentMessageCard, "id" | "threadId">) {
      let settled = false;
      while (!settled) {
        yield* Effect.sleep(REVIEW_CHECK_INTERVAL);
        settled = yield* sending
          .withPermit(retryHeld(held))
          .pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Could not deliver a held agent message.", { cause }).pipe(
                Effect.as(false),
              ),
            ),
          );
      }
    },
    Effect.forkIn(scope),
    Effect.asVoid,
  );

  const callerThread = Effect.fn("AgentMessages.callerThread")(function* (
    invocation: McpInvocationContext.McpInvocationScope,
    tool: string,
  ) {
    const caller = yield* McpInvocationContext.requireThreadScope(invocation, tool);
    if (!(yield* enabled)) {
      return yield* new OrchestratorMcpFailure({
        code: "capability_denied",
        message:
          '"Messages between agents" is off in this profile. The user can turn it on in Settings, Labs.',
      });
    }
    if (caller.thread.subagent === true) {
      return yield* new OrchestratorMcpFailure({
        code: "capability_denied",
        message: `A subagent hands its work back to its parent, so it cannot use ${tool}.`,
      });
    }
    const shell = yield* readShell(caller.thread.threadId).pipe(
      Effect.mapError(failed("This thread could not be read")),
    );
    if (shell === null) return yield* invalid("This thread was archived or deleted.");
    return { ...caller.thread, shell };
  });

  const list: AgentMessages["Service"]["list"] = Effect.fn("AgentMessages.list")(function* (
    invocation,
    { query },
  ) {
    const { shell } = yield* callerThread(invocation, "t3_agent_list");
    const { agentId } = yield* party(shell);
    const request = { type: "list" as const, ...(query === undefined ? {} : { query }) };
    const here = yield* askHere(request);
    const others = yield* Effect.forEach(
      yield* peers.others,
      (peer) => peer.ask(request).pipe(Effect.map((answer) => ({ answer, label: peer.label }))),
      { concurrency: "unbounded" },
    );
    const agents = [here, ...others.map(({ answer }) => answer)]
      .flatMap((answer) => (answer.type === "agents" ? answer.agents : []))
      .filter(({ id }) => id !== agentId)
      .toSorted((left, right) => right.lastActiveAt.localeCompare(left.lastActiveAt))
      .slice(0, MAX_LISTED_AGENTS);
    const missing = others.filter(({ answer }) => answer.type !== "agents");
    return {
      yourId: agentId,
      agents,
      ...(missing.length === 0
        ? {}
        : {
            note: `Not listed: ${missing
              .map(({ answer, label }) =>
                answer.type === "off"
                  ? `${label} ("Messages between agents" is off there)`
                  : `${label} (not running)`,
              )
              .join(", ")}.`,
          }),
    };
  });

  const send: AgentMessages["Service"]["send"] = Effect.fn("AgentMessages.send")(
    function* (invocation, input) {
      const caller = yield* callerThread(invocation, "t3_agent_send");
      const { shell } = caller;
      const key = input.clientRequestId ?? (yield* random.uuidV4());
      const id = cardId(shell.id, invocation.requestNamespace, key);
      const cards = yield* readCards(shell.id).pipe(
        Effect.mapError(failed("This thread could not be read")),
      );
      const existing = cards.find((card) => card.id === id);
      if (existing !== undefined) return sendResult(existing);

      const { runs } = yield* threads
        .getThreadRecords(shell.id, ["runs"], { messageRoles: [] })
        .pipe(Effect.mapError(failed("This thread could not be read")));
      const run = ThreadManagementService.latestActiveRun({ runs });
      if (
        run === undefined ||
        run.rootNodeId === null ||
        run.providerInstanceId !== caller.providerInstanceId
      ) {
        return yield* new OrchestratorMcpFailure({
          code: "parent_not_active",
          message: "Sending needs an active run owned by this MCP provider session.",
        });
      }
      if (waitsForUser(shell)) return yield* notSendable(WAITS_FOR_ITS_USER);
      // The user wrote here instead of answering it, which is an answer: go on without it.
      yield* Effect.forEach(
        cards.filter((card) => card.delivery === "held-limit"),
        (card) => record({ ...card, delivery: "not-sent" }),
      ).pipe(Effect.mapError(failed("The message could not be recorded")));

      const address = parseAgentAddress(input.to);
      if (address === null) {
        return yield* invalid(
          `${input.to} is not an agent id. Ids look like personal_shop-web_k3f9x2ab. Find one with t3_agent_list.`,
        );
      }
      if (address.code === agentCode(shell.id)) return yield* invalid("That is your own id.");
      const from = yield* party(shell);
      const target = yield* find(address, { ...modesOf(shell), from });
      if (target.type !== "found") {
        return yield* target.type === "unknown-agent"
          ? invalid(
              `No open agent has the id ${input.to}. It may be archived or deleted. Find agents with t3_agent_list.`,
            )
          : notSendable(
              target.type === "off"
                ? `"Messages between agents" is off in the profile ${target.label}. The user can turn it on there in Settings, Labs.`
                : `The profile ${target.label} is not running or did not answer.`,
            );
      }
      if (target.refused !== undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "runtime_mode_escalation_denied",
          message: target.refused,
        });
      }

      const orchestrationFailed = failed("The message could not be sent");
      const limit = yield* unattendedLimit.pipe(Effect.mapError(orchestrationFailed));
      const own = yield* exchangeOf(shell).pipe(Effect.mapError(orchestrationFailed));
      const exchange = Exchanges.newerExchange(own, target.exchange);
      if (own.stopped === true || exchange.stopped === true) return yield* notSendable(STOPPED);
      const count = exchange.count + 1;
      const card: AgentMessageCard = {
        id,
        threadId: shell.id,
        runId: run.id,
        nodeId: run.rootNodeId,
        to: target.to,
        message: input.message,
        count: exchange.count,
        limit,
        delivery: "held-limit",
      };
      const outcome =
        count > limit
          ? { type: "recorded" as const, card }
          : yield* deliver(card, shell, target, { ...exchange, count });
      if (outcome.type === "failed") return yield* notSendable(outcome.detail);
      yield* record(outcome.card).pipe(Effect.mapError(orchestrationFailed));
      if (outcome.card.delivery === "held-review") yield* followHeld(outcome.card);
      return sendResult(outcome.card);
    },
    (effect) => sending.withPermit(effect),
  );

  const answer: AgentMessages["Service"]["answer"] = Effect.fn("AgentMessages.answer")(
    function* (input) {
      yield* Effect.annotateCurrentSpan({
        "orchestration_v2.thread_id": input.threadId,
        "agent_message.answer": input.answer,
      });
      const unread = (cause: unknown) => new AgentMessageError({ reason: "load-failed", cause });
      const notSent = (detail: string, cause?: unknown) =>
        new AgentMessageError({
          reason: "not-sent",
          detail,
          ...(cause === undefined ? {} : { cause }),
        });
      const notRecorded = (cause: unknown) =>
        notSent("The answer could not be saved. Try again.", cause);

      const cards = yield* readCards(input.threadId).pipe(Effect.mapError(unread));
      const card = cards.find(({ id }) => id === input.turnItemId);
      const sender = yield* readShell(input.threadId).pipe(Effect.mapError(unread));
      if (card === undefined || sender === null) {
        return yield* new AgentMessageError({ reason: "not-found" });
      }
      const isStop = input.answer === "stop";
      if (card.delivery !== "held-limit" && !(isStop && card.delivery === "held-review")) {
        return yield* new AgentMessageError({ reason: "already-answered" });
      }
      if (isStop) {
        if (card.delivery === "held-limit") {
          const exchange = yield* exchangeOf(sender).pipe(Effect.mapError(unread));
          yield* exchanges.join({ ...exchange, stopped: true }, [sender.id]);
        }
        yield* record({ ...card, delivery: "not-sent" }).pipe(Effect.mapError(notRecorded));
        return;
      }

      if (!(yield* enabled)) {
        return yield* notSent(
          '"Messages between agents" is off. Turn it on in Settings, Labs, then try again.',
        );
      }
      const address = parseAgentAddress(card.to.agentId);
      const target =
        address === null
          ? ({ type: "unknown-agent" } as const)
          : yield* find(address, { ...modesOf(sender), from: yield* party(sender) });
      if (target.type !== "found") {
        return yield* notSent(
          target.type === "unknown-agent"
            ? "The other agent was archived or deleted."
            : target.type === "off"
              ? `"Messages between agents" is off in the profile ${target.label}.`
              : `The profile ${target.label} is not running.`,
        );
      }
      const now = yield* Clock.currentTimeMillis;
      const limit = yield* unattendedLimit.pipe(Effect.mapError(unread));
      const outcome = yield* deliver({ ...card, limit, allowed: true }, sender, target, {
        id: card.id,
        since: now,
        count: 1,
      });
      if (outcome.type === "failed") return yield* notSent(outcome.detail);
      yield* record(outcome.card).pipe(Effect.mapError(notRecorded));
      if (outcome.card.delivery === "held-review") yield* followHeld(outcome.card);
    },
    (effect) => sending.withPermit(effect),
  );

  const guarded: AgentMessages["Service"]["guarded"] = Effect.fn("AgentMessages.guarded")(
    function* <A, E, R>(callerId: ThreadId, targetId: ThreadId, effect: Effect.Effect<A, E, R>) {
      if (callerId === targetId || !(yield* enabled)) return yield* effect;
      const unread = failed("The agents could not be read");
      const [caller, target] = yield* Effect.all([readShell(callerId), readShell(targetId)]).pipe(
        Effect.mapError(unread),
      );
      // The tool itself explains a thread that is gone.
      if (caller === null || target === null || isOwnSubagent(callerId, target)) {
        return yield* effect;
      }
      if (waitsForUser(caller)) return yield* notSendable(WAITS_FOR_ITS_USER);
      if (waitsForUser(target)) {
        return yield* notSendable(
          "The other agent waits for its user's decision. Leave that decision to the user. To have a message delivered after it, use t3_agent_send.",
        );
      }
      const own = yield* exchangeOf(caller).pipe(Effect.mapError(unread));
      const other = yield* exchangeOf(target).pipe(Effect.mapError(unread));
      const exchange = Exchanges.newerExchange(own, other);
      if (own.stopped === true || exchange.stopped === true) return yield* notSendable(STOPPED);
      const limit = yield* unattendedLimit.pipe(Effect.mapError(unread));
      if (exchange.count >= limit) {
        return yield* notSendable(
          `The agents have exchanged ${exchange.count} messages without the user, which is the limit. Use t3_agent_send: the app then asks the user before it delivers the message.`,
        );
      }
      const result = yield* effect;
      yield* exchanges.join({ ...exchange, count: exchange.count + 1 }, [callerId, targetId]);
      return result;
    },
    (guard) => sending.withPermit(guard),
  );

  // Held messages outlive a restart in their cards, found through the index of open items.
  yield* sql<{ readonly thread_id: string; readonly turn_item_id: string }>`
    SELECT thread_id, turn_item_id FROM orchestration_v2_projection_turn_items
    WHERE status IN ('pending', 'running', 'waiting')
      AND type = 'agent_message' AND status = 'running'
  `.pipe(
    Effect.flatMap((rows) =>
      Effect.forEach(rows, (row) =>
        followHeld({
          threadId: ThreadId.make(row.thread_id),
          id: TurnItemId.make(row.turn_item_id),
        }),
      ),
    ),
    Effect.catch((cause) => Effect.logWarning("Could not follow held agent messages.", { cause })),
    Effect.forkIn(scope),
  );

  return AgentMessages.of({ enabled, list, send, answer, answerPeer, guarded });
});

const modesOf = (shell: OrchestrationV2ThreadShell): DispatchModes => ({
  runtimeMode: shell.runtimeMode,
  interactionMode: shell.interactionMode,
});

export const layer = Layer.effect(AgentMessages, make);
