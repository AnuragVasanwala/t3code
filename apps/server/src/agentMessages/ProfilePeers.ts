/**
 * How the servers of this app's profiles reach each other for messages between agents. They run on
 * this computer under one user, and the app gives each the same secret at startup over a pipe, so a
 * signature with it proves that a request comes from another profile of this app.
 */
import { AgentMessageParty } from "@t3tools/contracts/agentMessages";
import { DesktopProfileRecordSchema } from "@t3tools/contracts/ipc";
import { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as PayloadSigner from "../auth/PayloadSigner.ts";
import * as ServerConfig from "../config.ts";
import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import { Exchange } from "./exchange.ts";

export const AGENT_MESSAGES_PATH = "/api/agent-messages";
export const TIME_HEADER = "x-t3-agent-time";
export const SIGNATURE_HEADER = "x-t3-agent-signature";
export const MAX_REQUEST_BYTES = 256 * 1024;
/** A signed request is worthless after this, so one read from memory or a log cannot be sent again. */
const MAX_AGE_MS = 60_000;

export const AgentListEntry = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  project: Schema.String,
  profile: Schema.NullOr(Schema.String),
  provider: Schema.String,
  status: Schema.Literals(["working", "waiting for its user", "idle"]),
  lastActiveAt: Schema.String,
});
export type AgentListEntry = typeof AgentListEntry.Type;

const Sender = {
  code: Schema.String,
  from: AgentMessageParty,
  /** The sending thread's own access, which the other agent may not exceed. */
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
};

export const AgentRequest = Schema.Union([
  Schema.Struct({ type: Schema.Literal("list"), query: Schema.optionalKey(Schema.String) }),
  Schema.Struct({ type: Schema.Literal("find"), ...Sender }),
  Schema.Struct({
    type: Schema.Literal("deliver"),
    ...Sender,
    id: Schema.String,
    text: Schema.String,
    exchange: Exchange,
    limit: Schema.Int,
  }),
]);
export type AgentRequest = typeof AgentRequest.Type;

export const AgentAnswer = Schema.Union([
  Schema.Struct({ type: Schema.Literal("agents"), agents: Schema.Array(AgentListEntry) }),
  Schema.Struct({
    type: Schema.Literal("found"),
    to: AgentMessageParty,
    exchange: Exchange,
    /** It asked its user for something, so nothing may reach it before the user decides. */
    waitsForUser: Schema.Boolean,
    /** Why this sender may not write to it. */
    refused: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("sent") }),
  Schema.Struct({ type: Schema.Literal("waits-for-user") }),
  Schema.Struct({ type: Schema.Literal("refused"), detail: Schema.String }),
  Schema.Struct({ type: Schema.Literal("unknown-agent") }),
  /** The setting is off there. */
  Schema.Struct({ type: Schema.Literal("off") }),
  /** Its server is not running or did not answer. */
  Schema.Struct({ type: Schema.Literal("unreachable") }),
]);
export type AgentAnswer = typeof AgentAnswer.Type;

export interface ProfilePeer {
  readonly name: string;
  readonly label: string;
  readonly ask: (request: AgentRequest) => Effect.Effect<AgentAnswer>;
}

export class ProfilePeers extends Context.Service<
  ProfilePeers,
  {
    /** This server's own profile, as agent ids name it, and the name people see for it. */
    readonly self: Effect.Effect<{ readonly name: string; readonly label: string | null }>;
    readonly others: Effect.Effect<ReadonlyArray<ProfilePeer>>;
    /** The body of a request another profile signed, or undefined. */
    readonly verify: (input: {
      readonly body: string;
      readonly time: string | undefined;
      readonly signature: string | undefined;
    }) => Effect.Effect<AgentRequest | undefined>;
  }
>()("t3/agentMessages/ProfilePeers") {}

const DEFAULT_PROFILE = { name: "default", label: null };

const decodeRegistry = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ profiles: Schema.Array(DesktopProfileRecordSchema) })),
);
const encodeRequest = Schema.encodeEffect(Schema.fromJsonString(Schema.toCodecJson(AgentRequest)));
const decodeRequest = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.toCodecJson(AgentRequest)),
);
const decodeAnswer = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.toCodecJson(AgentAnswer)),
);

const signedText = (time: string, body: string) => `t3-agent-messages:1:${time}:${body}`;

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const httpClient = yield* HttpClient.HttpClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const own = config.desktopProfile;
  const signer =
    own === undefined || config.desktopBootstrapSecret === undefined
      ? undefined
      : yield* PayloadSigner.fromSecret(new TextEncoder().encode(config.desktopBootstrapSecret));

  // Read each time: profiles are added and renamed while their servers run.
  const profiles = Effect.gen(function* () {
    if (own === undefined) return [];
    const text = yield* fs.readFileString(own.registryPath).pipe(Effect.option);
    const records =
      Option.getOrUndefined(Option.flatMap(text, decodeRegistry))?.profiles.map((profile) => ({
        name: profile.name,
        label: profile.label as string | null,
        home: profile.data === "default" ? own.primaryHome : `${own.primaryHome}-${profile.name}`,
      })) ?? [];
    return records.some(({ home }) => home === own.primaryHome)
      ? records
      : [{ ...DEFAULT_PROFILE, home: own.primaryHome }, ...records];
  });

  const ask = Effect.fn("ProfilePeers.ask")(
    function* (home: string, request: AgentRequest) {
      if (signer === undefined) return { type: "unreachable" } as const;
      const statePath = path.join(home, path.basename(config.stateDir), "server-runtime.json");
      const state = yield* readLiveServerRuntimeState(statePath);
      if (Option.isNone(state)) return { type: "unreachable" } as const;
      const body = yield* encodeRequest(request);
      const time = String(yield* Clock.currentTimeMillis);
      const response = yield* httpClient.execute(
        HttpClientRequest.post(`${state.value.origin}${AGENT_MESSAGES_PATH}`).pipe(
          HttpClientRequest.setHeaders({
            [TIME_HEADER]: time,
            [SIGNATURE_HEADER]: yield* signer.sign(signedText(time, body)),
          }),
          HttpClientRequest.setBody(HttpBody.text(body, "application/json")),
        ),
      );
      if (response.status !== 200) return { type: "unreachable" } as const;
      return yield* decodeAnswer(yield* response.text);
    },
    Effect.timeout("15 seconds"),
    Effect.catch((cause) =>
      Effect.logDebug("Another profile did not answer about its agents.", { cause }).pipe(
        Effect.as({ type: "unreachable" } as const),
      ),
    ),
    Effect.provideService(FileSystem.FileSystem, fs),
  );

  return ProfilePeers.of({
    self: profiles.pipe(
      Effect.map((all) => {
        const name = own?.name ?? DEFAULT_PROFILE.name;
        return { name, label: all.find((profile) => profile.name === name)?.label ?? null };
      }),
    ),
    others: profiles.pipe(
      Effect.map((all) =>
        all
          .filter((profile) => profile.name !== (own?.name ?? DEFAULT_PROFILE.name))
          .map(({ name, label, home }) => ({
            name,
            label: label ?? name,
            ask: (request: AgentRequest) => ask(home, request),
          })),
      ),
    ),
    verify: Effect.fn("ProfilePeers.verify")(function* ({ body, time, signature }) {
      if (signer === undefined || time === undefined || signature === undefined) return undefined;
      const age = (yield* Clock.currentTimeMillis) - Number(time);
      if (!(Math.abs(age) <= MAX_AGE_MS)) return undefined;
      if (!(yield* signer.verify(signedText(time, body), signature))) return undefined;
      return Option.getOrUndefined(decodeRequest(body));
    }),
  });
});

export const layer = Layer.effect(ProfilePeers, make);
