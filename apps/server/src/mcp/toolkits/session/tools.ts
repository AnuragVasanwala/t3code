import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as SessionRequests from "../../../project/SessionRequests.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    SessionRequests.SessionRequests,
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
};

export const SessionToolkit = Toolkit.make(
  Tool.make("t3_session_search", {
    ...shared,
    description:
      "Find the session that did some work, in every project of this profile: `threads` are in T3 Code, `earlierSessions` ran in the project's folder in a provider's own app or CLI (Claude Code, Codex, Gemini, OpenCode and others). Matches titles, first requests and recent messages. Use an `id` from here with t3_session_ask.",
    parameters: SessionRequests.SessionSearchInput,
    success: SessionRequests.SessionSearchResult,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.onlyForOrchestrator),
  Tool.make("t3_session_ask", {
    ...shared,
    description:
      "Ask the user to let one session do a task. They see a card with the session, your message, files and references, can edit it, and only they can send it. An earlier session is resumed when they send. Returns at once: end your turn after it, and you are told when the user declines or the session finishes.",
    parameters: SessionRequests.SessionAskInput,
    success: SessionRequests.SessionAskResult,
  })
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.onlyForOrchestrator),
);
