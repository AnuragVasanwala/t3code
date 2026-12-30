import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as AgentMessages from "../../../agentMessages/AgentMessages.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    AgentMessages.AgentMessages,
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
};

export const AgentMessageToolkit = Toolkit.make(
  Tool.make("t3_agent_list", {
    ...shared,
    description:
      "List the agents t3_agent_send can reach, in every project and profile of the user's T3 Code app, with your own agent id. An id looks like personal_shop-web_k3f9x2ab. When the user gives you an id, send to it without listing.",
    parameters: AgentMessages.AgentListInput,
    success: AgentMessages.AgentListResult,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileAgentMessagesOff),
  Tool.make("t3_agent_send", {
    ...shared,
    description:
      "Send text to another agent by its agent id, in any project or profile of this app. Its answer arrives in this thread as a new message, so do not wait or poll. Send only what moves the work on: after a set number of messages the app holds the next one and asks the user. When something needs the user's decision, ask the user and end your turn instead of asking another agent.",
    parameters: AgentMessages.AgentSendInput,
    success: AgentMessages.AgentSendResult,
  })
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileAgentMessagesOff),
);
