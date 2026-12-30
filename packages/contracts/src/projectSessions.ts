import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

/** Where a session was found. `geminiCli` and `antigravity` sessions both continue in Antigravity. */
export const ProjectSessionSource = Schema.Literals([
  "claudeAgent",
  "codex",
  "pi",
  "opencode",
  "antigravity",
  "geminiCli",
]);
export type ProjectSessionSource = typeof ProjectSessionSource.Type;

/** A provider session that ran in a project's folder outside T3 Code. */
export const ProjectSession = Schema.Struct({
  source: ProjectSessionSource,
  providerInstanceId: ProviderInstanceId,
  sessionId: TrimmedNonEmptyString,
  title: Schema.NullOr(Schema.String),
  lastActiveAt: IsoDateTime,
  /**
   * `session` reopens the provider's own session. `history` starts a new one that receives the old
   * conversation with the first message, for sessions the provider cannot reopen from T3 Code.
   */
  continuesFrom: Schema.Literals(["session", "history"]),
});
export type ProjectSession = typeof ProjectSession.Type;

export const ProjectSessionsListInput = Schema.Struct({ projectId: ProjectId });
export type ProjectSessionsListInput = typeof ProjectSessionsListInput.Type;

export const ProjectSessionsListResult = Schema.Struct({
  sessions: Schema.Array(ProjectSession),
  /** Older sessions left out of `sessions`. */
  omittedCount: NonNegativeInt,
});
export type ProjectSessionsListResult = typeof ProjectSessionsListResult.Type;

export const ProjectSessionResumeInput = Schema.Struct({
  projectId: ProjectId,
  source: ProjectSessionSource,
  providerInstanceId: ProviderInstanceId,
  sessionId: TrimmedNonEmptyString,
});
export type ProjectSessionResumeInput = typeof ProjectSessionResumeInput.Type;

export const ProjectSessionResumeResult = Schema.Struct({ threadId: ThreadId });
export type ProjectSessionResumeResult = typeof ProjectSessionResumeResult.Type;

export class ProjectSessionError extends Schema.TaggedError<ProjectSessionError>()(
  "ProjectSessionError",
  {
    reason: Schema.Literals(["project-not-found", "session-not-found", "unreadable", "not-saved"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "project-not-found":
        return "This project no longer exists.";
      case "session-not-found":
        return "This session is no longer on this computer.";
      case "unreadable":
        return "The sessions of this project could not be read.";
      case "not-saved":
        return "The session could not be opened as a thread.";
    }
  }
}
