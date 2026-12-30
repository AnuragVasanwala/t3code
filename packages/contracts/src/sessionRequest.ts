import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
} from "./baseSchemas.ts";
import { ProjectSession } from "./projectSessions.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";

export const SESSION_REQUEST_MAX_MESSAGE_CHARS = 30_000;
/** The card travels with its thread, so long material goes as a file instead. */
const SESSION_REQUEST_MAX_REFERENCE_CHARS = 8_000;
export const SESSION_REQUEST_MAX_REFERENCES = 8;
export const SESSION_REQUEST_MAX_FILES = 8;
export const SESSION_REQUEST_MAX_TARGETS = 5;

/** A thread, or a provider session from outside T3 Code, that an agent wants to give work to. */
export const SessionRequestTarget = Schema.Struct({
  /** The thread's id. An earlier session has the id its thread gets when it is resumed. */
  id: ThreadId,
  projectId: ProjectId,
  projectTitle: Schema.String,
  title: Schema.String,
  driver: ProviderDriverKind,
  providerInstanceId: ProviderInstanceId,
  lastActiveAt: IsoDateTime,
  /** Set for a session that is not a thread yet. */
  session: Schema.optional(
    Schema.Struct({
      source: ProjectSession.fields.source,
      sessionId: ProjectSession.fields.sessionId,
      continuesFrom: ProjectSession.fields.continuesFrom,
    }),
  ),
});
export type SessionRequestTarget = typeof SessionRequestTarget.Type;

/** Material from another tool, such as a Slack thread or an email, that goes with the message. */
export const SessionRequestReference = Schema.Struct({
  source: TrimmedNonEmptyString.check(Schema.isMaxLength(40)),
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  url: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(2_000))),
  content: Schema.optional(
    Schema.String.check(Schema.isMaxLength(SESSION_REQUEST_MAX_REFERENCE_CHARS)),
  ),
});
export type SessionRequestReference = typeof SessionRequestReference.Type;

export const SessionRequestFile = Schema.Struct({
  /** Absolute, with links resolved, so the card names the file that is sent. */
  path: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  sizeBytes: NonNegativeInt,
});
export type SessionRequestFile = typeof SessionRequestFile.Type;

export const SessionRequestStatus = Schema.Literals(["pending", "sent", "declined", "cancelled"]);
export type SessionRequestStatus = typeof SessionRequestStatus.Type;

/** How the work ended in the session it was sent to. */
export const SessionRequestOutcome = Schema.Literals(["completed", "failed", "stopped"]);
export type SessionRequestOutcome = typeof SessionRequestOutcome.Type;

export const SessionRequestAnswerInput = Schema.Struct({
  threadId: ThreadId,
  turnItemId: TurnItemId,
  answer: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("send"),
      targetId: ThreadId,
      message: TrimmedNonEmptyString.check(Schema.isMaxLength(SESSION_REQUEST_MAX_MESSAGE_CHARS)),
      /** Paths and positions of the card's files and references the user kept. */
      files: Schema.Array(Schema.String),
      references: Schema.Array(NonNegativeInt),
    }),
    Schema.Struct({ type: Schema.Literal("decline") }),
  ]),
});
export type SessionRequestAnswerInput = typeof SessionRequestAnswerInput.Type;

export class SessionRequestError extends Schema.TaggedError<SessionRequestError>()(
  "SessionRequestError",
  {
    reason: Schema.Literals([
      "not-found",
      "already-answered",
      "session-unavailable",
      "file-unavailable",
      "not-sent",
      "load-failed",
    ]),
    detail: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "not-found":
        return "This request no longer exists.";
      case "already-answered":
        return "This request was already answered.";
      case "session-unavailable":
        return this.detail ?? "This session is no longer available.";
      case "file-unavailable":
        return this.detail ?? "A file can no longer be read.";
      case "not-sent":
        return this.detail ?? "The message could not be sent.";
      case "load-failed":
        return "The request could not be read.";
    }
  }
}
