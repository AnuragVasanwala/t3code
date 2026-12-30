import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { agentAddress } from "@t3tools/shared/agentAddress";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readProject, useProject, useQuietThreadShellSelector } from "./entities";
import { serverEnvironment } from "./server";

export const agentMessageAnswer = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-messages:answer",
  tag: WS_METHODS.agentMessagesAnswer,
  concurrency: {
    mode: "singleFlight",
    key: ({ environmentId, input }) =>
      JSON.stringify([environmentId, input.threadId, input.turnItemId]),
  },
});

/** The environment's profile name ("" without one) while its agents can message each other. */
const agentProfileAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const config = get(serverEnvironment.configValueAtom(environmentId));
    return config?.settings.agentMessagesEnabled === true
      ? (config.environment.profileName ?? "")
      : null;
  }).pipe(Atom.withLabel(`web-agent-messages-profile:${environmentId}`)),
);

type AgentThread = Pick<EnvironmentThreadShell, "environmentId" | "id" | "projectId" | "lineage">;

/** A subagent answers only its parent, so it has no id of its own. */
const hasAgentId = (thread: AgentThread) => thread.lineage.relationshipToParent !== "subagent";

const agentProjectId = (thread: AgentThread | null) =>
  thread !== null && hasAgentId(thread) ? thread.projectId : null;

/** The id other agents reach this thread by, or null while agents cannot message each other. */
export function useAgentId(ref: ScopedThreadRef): string | null {
  const profileName = useAtomValue(agentProfileAtom(ref.environmentId));
  const projectId = useQuietThreadShellSelector(ref, agentProjectId);
  const project = useProject(
    projectId === null ? null : scopeProjectRef(ref.environmentId, projectId),
  );
  if (profileName === null || project === null) return null;
  return agentAddress({ profileName, projectTitle: project.title, threadId: ref.threadId });
}

export function readAgentId(thread: AgentThread): string | null {
  const profileName = appAtomRegistry.get(agentProfileAtom(thread.environmentId));
  if (profileName === null || !hasAgentId(thread)) return null;
  const project = readProject(scopeProjectRef(thread.environmentId, thread.projectId));
  if (project === null) return null;
  return agentAddress({ profileName, projectTitle: project.title, threadId: thread.id });
}
