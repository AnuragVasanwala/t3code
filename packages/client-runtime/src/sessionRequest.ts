import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import type { SessionRequestTarget } from "@t3tools/contracts/sessionRequest";

export type SessionRequestItem = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "session_request" }
>;

export type SessionRequestDisplay =
  | { readonly kind: "pending" }
  /** Inherited by a fork: only the thread that asked can answer it. */
  | { readonly kind: "pending-elsewhere"; readonly label: string }
  /** The session has the message and still works on it. */
  | { readonly kind: "working"; readonly label: string }
  | {
      readonly kind: "ended";
      readonly outcome: "completed" | "failed" | "not-done";
      readonly label: string;
    };

export function sessionRequestDisplay(
  item: Pick<SessionRequestItem, "requestStatus" | "outcome">,
  visibility: "local" | "inherited" | "synthetic",
  resolve: M = mSource,
): SessionRequestDisplay {
  switch (item.requestStatus) {
    case "pending":
      return visibility === "local"
        ? { kind: "pending" }
        : { kind: "pending-elsewhere", label: resolve(msg("Waiting in the original thread")) };
    case "sent":
      switch (item.outcome) {
        case undefined:
          return { kind: "working", label: resolve(msg("Sent")) };
        case "completed":
          return { kind: "ended", outcome: "completed", label: resolve(msg("Finished")) };
        case "failed":
          return { kind: "ended", outcome: "failed", label: resolve(msg("Failed")) };
        case "stopped":
          return { kind: "ended", outcome: "not-done", label: resolve(msg("Stopped")) };
      }
      break;
    case "declined":
      return { kind: "ended", outcome: "not-done", label: resolve(msg("Not sent")) };
    case "cancelled":
      return { kind: "ended", outcome: "not-done", label: resolve(msg("Closed without sending")) };
  }
}

/** What sending does to a session that is not a thread yet, or null for a thread. */
export function sessionResumeNote(
  target: Pick<SessionRequestTarget, "session">,
  provider: string,
  resolve: M = mSource,
): string | null {
  switch (target.session?.continuesFrom) {
    case undefined:
      return null;
    case "session":
      return resolve(msg("Sending resumes this session and adds it to the project's threads."));
    case "history":
      return resolve(
        msg`Sending starts a new ${{ provider }} session that receives this conversation. The original stays as it is.`,
      );
  }
}

export type SessionReferenceKind =
  | "chat"
  | "mail"
  | "calendar"
  | "document"
  | "issue"
  | "code"
  | "other";

const REFERENCE_KINDS: ReadonlyArray<readonly [SessionReferenceKind, RegExp]> = [
  ["mail", /mail|outlook|inbox/i],
  ["chat", /slack|chat|teams|discord|telegram|whatsapp|message/i],
  ["calendar", /calendar|meeting|zoom/i],
  ["code", /github|gitlab|bitbucket/i],
  ["issue", /jira|linear|asana|trello|issue|ticket|sentry/i],
  ["document", /doc|drive|notion|confluence|sheet|slide|figma|pdf|wiki/i],
];

/** Agents name a reference's tool in their own words, so its icon goes by those words. */
export const sessionReferenceKind = (source: string): SessionReferenceKind =>
  REFERENCE_KINDS.find(([, pattern]) => pattern.test(source))?.[0] ?? "other";
