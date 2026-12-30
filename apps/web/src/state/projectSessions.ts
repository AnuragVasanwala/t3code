import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const projectSessionsList = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:project-sessions:list",
  tag: WS_METHODS.projectSessionsList,
  staleTimeMs: 60_000,
  idleTtlMs: 5 * 60_000,
});

export const projectSessionResume = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:project-sessions:resume",
  tag: WS_METHODS.projectSessionsResume,
});

export const projectSessionAnswerRequest = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:project-sessions:answer-request",
  tag: WS_METHODS.projectSessionsAnswerRequest,
  concurrency: {
    mode: "singleFlight",
    key: ({ environmentId, input }) =>
      JSON.stringify([environmentId, input.threadId, input.turnItemId]),
  },
});
