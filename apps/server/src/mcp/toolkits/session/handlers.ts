import * as Effect from "effect/Effect";

import * as SessionRequests from "../../../project/SessionRequests.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { SessionToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(SessionToolkit, {
  t3_session_search: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const requests = yield* SessionRequests.SessionRequests;
      return yield* requests.search(scope, input);
    }),
  ),
  t3_session_ask: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const requests = yield* SessionRequests.SessionRequests;
      return yield* requests.ask(scope, input);
    }),
  ),
});
