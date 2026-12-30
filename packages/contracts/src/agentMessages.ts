import * as Schema from "effect/Schema";

import { EnvironmentId, ThreadId, TrimmedNonEmptyString, TurnItemId } from "./baseSchemas.ts";
import { ProviderDriverKind } from "./providerInstance.ts";

export const AGENT_MESSAGE_MAX_CHARS = 30_000;

export const DEFAULT_AGENT_MESSAGES_UNATTENDED_LIMIT = 10;
export const MAX_AGENT_MESSAGES_UNATTENDED_LIMIT = 100;
export const AgentMessagesUnattendedLimit = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: MAX_AGENT_MESSAGES_UNATTENDED_LIMIT }),
);

/** One side of a message between agents, as it was when the message was written. */
export const AgentMessageParty = Schema.Struct({
  agentId: TrimmedNonEmptyString,
  environmentId: EnvironmentId,
  threadId: ThreadId,
  title: Schema.String,
  projectTitle: Schema.String,
  /** The name people see for the profile. Null when the app has no profile for it. */
  profileLabel: Schema.NullOr(Schema.String),
  driver: ProviderDriverKind,
});
export type AgentMessageParty = typeof AgentMessageParty.Type;

/** Set by the server on a message another agent sent with the agent message tools. */
export const AgentMessageAttribution = Schema.Struct({
  from: AgentMessageParty,
  /** The place of this message in the chain since the user last stepped in, and where it stops. */
  count: Schema.Int,
  limit: Schema.Int,
});
export type AgentMessageAttribution = typeof AgentMessageAttribution.Type;

export const AgentMessageDelivery = Schema.Literals([
  "sent",
  /** The user decides whether agents may go on without them. */
  "held-limit",
  /** The other agent needs a decision from the user first; the server sends it after that. */
  "held-review",
  "not-sent",
]);
export type AgentMessageDelivery = typeof AgentMessageDelivery.Type;

export const AgentMessageAnswerInput = Schema.Struct({
  threadId: ThreadId,
  turnItemId: TurnItemId,
  /** `allow` sends the held message and starts a new count. `stop` ends the exchange. */
  answer: Schema.Literals(["allow", "stop"]),
});
export type AgentMessageAnswerInput = typeof AgentMessageAnswerInput.Type;

export class AgentMessageError extends Schema.TaggedError<AgentMessageError>()(
  "AgentMessageError",
  {
    reason: Schema.Literals(["not-found", "already-answered", "not-sent", "load-failed"]),
    detail: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "not-found":
        return "This message no longer exists.";
      case "already-answered":
        return "This message was already answered.";
      case "not-sent":
        return this.detail ?? "The message could not be sent.";
      case "load-failed":
        return "The message could not be read.";
    }
  }
}
