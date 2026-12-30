import * as Effect from "effect/Effect";

import * as AgentMessages from "../../../agentMessages/AgentMessages.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { AgentMessageToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(AgentMessageToolkit, {
  t3_agent_list: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const agentMessages = yield* AgentMessages.AgentMessages;
      return yield* agentMessages.list(scope, input);
    }),
  ),
  t3_agent_send: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const agentMessages = yield* AgentMessages.AgentMessages;
      return yield* agentMessages.send(scope, input);
    }),
  ),
});
