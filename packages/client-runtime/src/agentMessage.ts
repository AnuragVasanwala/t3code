import type { AgentMessageAttribution, AgentMessageParty } from "@t3tools/contracts/agentMessages";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type {
  OrchestrationV2Actor,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { M } from "gt-i18n";
import { mSource, msg } from "gt-i18n";

export type AgentMessageItem = Extract<OrchestrationV2TurnItem, { readonly type: "agent_message" }>;

export type AgentMessageDisplay = {
  readonly kind: "sent" | "limit" | "review" | "not-sent";
  readonly title: string;
  /** Why the message has not left yet, or null once it is settled. */
  readonly detail: string | null;
  /** A fork inherits the card, but only the thread that wrote the message can answer it. */
  readonly answerable: boolean;
};

export function agentMessageDisplay(
  item: Pick<AgentMessageItem, "delivery" | "limit" | "to">,
  visibility: "local" | "inherited" | "synthetic",
  resolve: M = mSource,
): AgentMessageDisplay {
  const answerable = visibility === "local";
  switch (item.delivery) {
    case "sent":
      return {
        kind: "sent",
        title: resolve(msg("Sent to another agent")),
        detail: null,
        answerable: false,
      };
    case "held-limit":
      return {
        kind: "limit",
        title: resolve(msg("Let these agents go on?")),
        detail: resolve(
          msg`They used all ${{ limit: item.limit }} messages allowed without you. This one waits for your answer. If you stop them, they send nothing more until you write to one of them.`,
        ),
        answerable,
      };
    case "held-review":
      return {
        kind: "review",
        title: resolve(msg("Waiting for your decision in the other thread")),
        detail: resolve(
          msg`${{ title: item.to.title }} needs a decision from you first. This message goes out after that.`,
        ),
        answerable,
      };
    case "not-sent":
      return {
        kind: "not-sent",
        title: resolve(msg("Message to another agent was not sent")),
        detail: null,
        answerable: false,
      };
  }
}

/** Who an agent is, for the line under its thread's title. */
export function agentPartyDetails(party: AgentMessageParty): string {
  return [
    party.profileLabel,
    party.projectTitle,
    PROVIDER_DISPLAY_NAMES[party.driver] ?? party.driver,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The agent that sent `message` with the agent message tools. A person's client can put any
 * context on a message, but only the server can say an agent wrote it.
 */
export function receivedAgentMessage(message: {
  readonly createdBy?: OrchestrationV2Actor | undefined;
  readonly context?: { readonly agent?: AgentMessageAttribution | undefined } | undefined;
}): AgentMessageAttribution | null {
  return message.createdBy === "agent" ? (message.context?.agent ?? null) : null;
}
