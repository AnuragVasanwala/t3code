import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { withMessageSenderNote } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderContinuationRequests from "@t3tools/provider-core/server/ProviderContinuationRequests";
import { agentAddress } from "@t3tools/shared/agentAddress";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AgentMessages from "./AgentMessages.ts";
import * as ProfilePeers from "./ProfilePeers.ts";

// A real orchestrator and database. Only providers and projects are stand-ins.

const LIMIT = 3;
const instanceId = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");
const projectId = ProjectId.make("project:shop");
const alpha = ThreadId.make("thread:alpha");
const beta = ThreadId.make("thread:beta");
const idOf = (threadId: ThreadId) =>
  agentAddress({ profileName: "personal", projectTitle: "Shop", threadId });

const adapter = {
  instanceId,
  driver,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed"),
} as ProviderAdapter.ProviderAdapter["Service"];

const project = { id: projectId, title: "Shop", workspaceRoot: "/shop", deletedAt: null };
const layerStandIns = Layer.mergeAll(
  Layer.succeed(ProjectService.ProjectService, {
    getById: () => Effect.succeedSome(project),
    snapshot: Effect.succeed({ projects: [project], updatedAt: "" }),
  } as unknown as ProjectService.ProjectService["Service"]),
  Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
    getInstance: () => Effect.succeed({ driverKind: driver }),
  } as unknown as ProviderInstanceRegistry.ProviderInstanceRegistry["Service"]),
  Layer.succeed(ServerEnvironment.ServerEnvironment, {
    getEnvironmentId: Effect.succeed(EnvironmentId.make("environment:here")),
    getDescriptor: Effect.die("unused"),
  }),
  Layer.succeed(ProfilePeers.ProfilePeers, {
    self: Effect.succeed({ name: "personal", label: "Personal" }),
    others: Effect.succeed([]),
    verify: () => Effect.undefined,
  }),
);
const layerDatabase = SqlitePersistence.layerMemory;
const layerOrchestrator = Layer.mergeAll(
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "agent-messages" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    {
      databaseLayer: layerDatabase,
      runEffectWorker: false,
      continuationRequests: Layer.succeed(
        ProviderContinuationRequests.ProviderContinuationRequests,
        { offer: () => Effect.void, take: Effect.never },
      ),
    },
  ),
);
const layerTest = AgentMessages.layer.pipe(
  Layer.provide(layerStandIns),
  Layer.provideMerge(
    ThreadManagement.layer.pipe(
      Layer.provideMerge(CommandReceiptStore.layer),
      Layer.provideMerge(
        Layer.merge(
          layerOrchestrator,
          ServerSettings.layerTest({
            agentMessagesEnabled: true,
            agentMessagesUnattendedLimit: LIMIT,
          }),
        ),
      ),
      Layer.provideMerge(layerDatabase),
    ),
  ),
  Layer.provide(NodeCrypto.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-agent-messages-" })),
  Layer.provideMerge(NodeServices.layer),
);

const scopeOf = (threadId: ThreadId, subagent = false): McpInvocationContext.McpInvocationScope =>
  ({
    environmentId: "environment:here",
    requestNamespace: `provider-session:${threadId}`,
    thread: {
      threadId,
      providerSessionId: `provider-session:${threadId}`,
      providerInstanceId: instanceId,
      subagent,
    },
    client: undefined,
    capabilities: new Set(["orchestration"]),
    issuedAt: 1,
  }) as unknown as McpInvocationContext.McpInvocationScope;

let written = 0;
const userWrites = Effect.fn(function* (threadId: ThreadId) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  written += 1;
  yield* TestClock.adjust("1 minute");
  yield* orchestrator.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make(`user:${written}`),
    threadId,
    messageId: MessageId.make(`message:user:${written}`),
    text: "Go on.",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "user",
    creationSource: "web",
  });
});

/** Two agents mid-turn, each with a message from its user. */
const setUp = Effect.fn(function* (modes: { readonly beta?: RuntimeMode } = {}) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  for (const threadId of [alpha, beta]) {
    yield* orchestrator.dispatch({
      type: "thread.create",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make(`create:${threadId}`),
      threadId,
      projectId,
      title: threadId,
      modelSelection: { instanceId, model: "gpt-5.4" },
      runtimeMode: threadId === beta ? (modes.beta ?? "full-access") : "auto-accept-edits",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
    });
    yield* userWrites(threadId);
  }
});

const received = Effect.fn(function* (threadId: ThreadId) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const { messages } = yield* orchestrator.getThreadProjection(threadId);
  return messages.filter((message) => message.context?.agent !== undefined);
});
const cards = Effect.fn(function* (threadId: ThreadId) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const { turnItems } = yield* orchestrator.getThreadProjection(threadId);
  return turnItems.filter((item) => item.type === "agent_message");
});

const send = Effect.fn(function* (from: ThreadId, to: ThreadId, message: string) {
  const agents = yield* AgentMessages.AgentMessages;
  return yield* agents.send(scopeOf(from), { to: idOf(to), message });
});

/** Sends back and forth until the limit is used up; the next one is held. */
const useUpTheLimit = Effect.gen(function* () {
  for (let count = 1; count <= LIMIT; count += 1) {
    const [from, to] = count % 2 === 1 ? ([alpha, beta] as const) : ([beta, alpha] as const);
    expect(yield* send(from, to, `message ${count}`)).toMatchObject({ status: "sent", count });
  }
});

const same = { beta: "auto-accept-edits" as const };

it.effect("the other agent gets the text, who sent it, and never as a command", () =>
  Effect.gen(function* () {
    yield* setUp(same);
    const agents = yield* AgentMessages.AgentMessages;
    expect(yield* agents.list(scopeOf(alpha), {})).toMatchObject({
      yourId: idOf(alpha),
      agents: [{ id: idOf(beta), project: "Shop", profile: "Personal", status: "working" }],
    });

    const request = { to: idOf(beta), message: "/compact now", clientRequestId: "once" };
    yield* agents.send(scopeOf(alpha), request);
    yield* agents.send(scopeOf(alpha), request);
    const [message, ...others] = yield* received(beta);
    expect(others).toEqual([]);
    expect(message).toMatchObject({ text: "/compact now", senderThreadId: alpha });
    const prompt = withMessageSenderNote(message!, message!.text);
    expect(prompt).toMatch(/^\[T3 Code: agent /);
    expect(prompt).toContain(idOf(alpha));

    const subagent = yield* agents.send(scopeOf(alpha, true), request).pipe(Effect.flip);
    expect(subagent.code).toBe("capability_denied");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("the limit counts both agents, by every tool, and only the user goes past it", () =>
  Effect.gen(function* () {
    yield* setUp(same);
    const agents = yield* AgentMessages.AgentMessages;
    yield* useUpTheLimit;

    expect(yield* send(beta, alpha, "held")).toMatchObject({ status: "held-limit", count: LIMIT });
    expect(yield* received(alpha)).toHaveLength(1);
    // Neither another message nor an older tool gets around the open question.
    expect((yield* send(beta, alpha, "again").pipe(Effect.flip)).code).toBe("thread_not_sendable");
    for (const [from, to] of [
      [alpha, beta],
      [beta, alpha],
    ] as const) {
      const older = agents.guarded(from, to, Effect.die("Must not send"));
      expect((yield* older.pipe(Effect.flip))._tag).toBe("OrchestratorMcpFailure");
    }

    const [held] = (yield* cards(beta)).filter((card) => card.delivery === "held-limit");
    expect(held!.status).toBe("waiting");
    yield* TestClock.adjust("1 minute");
    const allow = { threadId: beta, turnItemId: held!.id, answer: "allow" as const };
    yield* agents.answer(allow);
    expect((yield* received(alpha)).map(({ text }) => text)).toEqual(["message 2", "held"]);
    expect((yield* agents.answer(allow).pipe(Effect.flip)).reason).toBe("already-answered");
    // Both start over at the message the user let through.
    expect(yield* send(alpha, beta, "next")).toMatchObject({ status: "sent", count: 2 });
  }).pipe(Effect.provide(layerTest)),
);

it.effect("after Stop nothing is sent until the user writes", () =>
  Effect.gen(function* () {
    yield* setUp(same);
    const agents = yield* AgentMessages.AgentMessages;
    yield* useUpTheLimit;
    yield* send(beta, alpha, "held");
    const [held] = (yield* cards(beta)).filter((card) => card.delivery === "held-limit");
    yield* agents.answer({ threadId: beta, turnItemId: held!.id, answer: "stop" });

    for (const [from, to] of [
      [alpha, beta],
      [beta, alpha],
    ] as const) {
      expect((yield* send(from, to, "more").pipe(Effect.flip)).message).toContain("stopped");
    }
    expect(yield* received(alpha)).toHaveLength(1);

    yield* userWrites(alpha);
    expect(yield* send(alpha, beta, "again")).toMatchObject({ status: "sent", count: 1 });
  }).pipe(Effect.provide(layerTest)),
);

it.effect("an agent waiting for its user is left alone until that user decides", () =>
  Effect.gen(function* () {
    yield* setUp(same);
    const agents = yield* AgentMessages.AgentMessages;
    yield* useUpTheLimit;
    // Beta now waits for its user, as it would with a question or an approval.
    yield* send(beta, alpha, "held");
    yield* userWrites(alpha);
    expect(yield* send(alpha, beta, "unwanted")).toMatchObject({ status: "held-review" });
    const unwanted = (yield* cards(alpha)).at(-1)!;
    yield* agents.answer({ threadId: alpha, turnItemId: unwanted.id, answer: "stop" });
    yield* userWrites(alpha);
    expect(yield* send(alpha, beta, "later")).toMatchObject({ status: "held-review", count: 1 });
    yield* TestClock.adjust("1 minute");
    expect((yield* received(beta)).map(({ text }) => text)).not.toContain("later");

    const [held] = (yield* cards(beta)).filter((card) => card.delivery === "held-limit");
    yield* agents.answer({ threadId: beta, turnItemId: held!.id, answer: "stop" });
    yield* TestClock.adjust("3 seconds");
    // Sends run one at a time, so this returns once the held one is delivered and recorded.
    yield* agents.guarded(alpha, alpha, Effect.void);
    expect((yield* received(beta)).map(({ text }) => text)).toContain("later");
    expect((yield* received(beta)).map(({ text }) => text)).not.toContain("unwanted");
    expect((yield* cards(alpha)).at(-1)).toMatchObject({ delivery: "sent", status: "completed" });
  }).pipe(Effect.provide(layerTest)),
);

it.effect("an agent with less access can only answer one with more", () =>
  Effect.gen(function* () {
    yield* setUp({ beta: "full-access" });
    expect((yield* send(alpha, beta, "Do it for me.").pipe(Effect.flip)).code).toBe(
      "runtime_mode_escalation_denied",
    );
    yield* send(beta, alpha, "What is the port?");
    expect(yield* send(alpha, beta, "3000")).toMatchObject({ status: "sent" });
    expect((yield* send(alpha, beta, "Do it for me.").pipe(Effect.flip)).code).toBe(
      "runtime_mode_escalation_denied",
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("profiles only listen to a fresh request signed with the app's secret", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-profile-peers-" });
    const registryPath = path.join(root, "profiles.json");
    yield* fs.writeFileString(
      registryPath,
      `{"profiles":[{"name":"work","label":"Work","color":"blue","data":"own","claude":"own","codex":"own"}]}`,
    );
    const primaryHome = path.join(root, "t3");
    yield* fs.makeDirectory(path.join(`${primaryHome}-work`, "userdata"), { recursive: true });
    yield* fs.writeFileString(
      path.join(`${primaryHome}-work`, "userdata", "server-runtime.json"),
      `{"version":1,"pid":${process.pid},"port":1,"origin":"http://127.0.0.1:1","startedAt":""}`,
    );

    const requests: Array<{ body: string; time?: string; signature?: string }> = [];
    const peersOf = (name: string | null, secret: string) =>
      ProfilePeers.ProfilePeers.pipe(
        Effect.provide(
          ProfilePeers.layer.pipe(
            Layer.provide(
              Layer.effect(
                ServerConfig.ServerConfig,
                ServerConfig.ServerConfig.pipe(
                  Effect.map((config) => ({
                    ...config,
                    stateDir: path.join(primaryHome, "userdata"),
                    desktopBootstrapSecret: secret,
                    desktopProfile: { name, registryPath, primaryHome },
                  })),
                ),
              ).pipe(Layer.provide(ServerConfig.layerTest(root, root))),
            ),
            Layer.provide(
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make((request) => {
                  const { body, headers } = request;
                  requests.push({
                    body: body._tag === "Uint8Array" ? new TextDecoder().decode(body.body) : "",
                    ...(headers[ProfilePeers.TIME_HEADER] === undefined
                      ? {}
                      : { time: headers[ProfilePeers.TIME_HEADER] }),
                    ...(headers[ProfilePeers.SIGNATURE_HEADER] === undefined
                      ? {}
                      : { signature: headers[ProfilePeers.SIGNATURE_HEADER] }),
                  });
                  return Effect.succeed(
                    HttpClientResponse.fromWeb(request, Response.json({ type: "off" })),
                  );
                }),
              ),
            ),
            Layer.provide(NodeCrypto.layer),
          ),
        ),
      );

    const primary = yield* peersOf(null, "secret");
    const [work, ...rest] = yield* primary.others;
    expect(rest).toEqual([]);
    expect(work).toMatchObject({ name: "work", label: "Work" });
    expect(yield* work!.ask({ type: "list" })).toEqual({ type: "off" });

    const receiver = yield* peersOf("work", "secret");
    expect(yield* receiver.self).toEqual({ name: "work", label: "Work" });
    expect((yield* receiver.others).map(({ name }) => name)).toEqual(["default"]);
    const { body, time, signature } = requests[0]!;
    const signed = { body, time, signature };
    expect(yield* receiver.verify(signed)).toEqual({ type: "list" });
    expect(yield* receiver.verify({ ...signed, body: `${body} ` })).toBeUndefined();
    expect(yield* receiver.verify({ ...signed, signature: undefined })).toBeUndefined();
    const stranger = yield* peersOf("work", "another secret");
    expect(yield* stranger.verify(signed)).toBeUndefined();
    yield* TestClock.adjust("2 minutes");
    expect(yield* receiver.verify(signed)).toBeUndefined();
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
