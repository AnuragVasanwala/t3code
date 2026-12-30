import { RegistryContext } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { findProjectByPath } from "@t3tools/client-runtime/state/projects";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useRouter } from "@tanstack/react-router";
import { getMessages, msg } from "gt-react";
import { useContext, useEffect, useRef } from "react";

import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { newProjectId } from "~/lib/utils";
import { useProjects, useQuietThreadShells, waitForProject } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { projectEnvironment } from "~/state/projects";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useActiveProfileEnvironmentId } from "../profiles/profileView";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { ORCHESTRATOR_FILES } from "./orchestratorInstructions";
import { ORCHESTRATOR_WORKSPACE_FILE, renderOrchestratorWorkspace } from "./orchestratorWorkspace";

type EnvironmentThreadShell = ReturnType<typeof useQuietThreadShells>[number];

/** The orchestrator lives beside the scratch folders, in its environment's T3 home. */
function orchestratorRootFor(scratchWorkspaceRoot: string): string {
  const trimmed = scratchWorkspaceRoot.replace(/[\\/]+$/, "");
  const separator = trimmed.includes("/") ? "/" : "\\";
  const cut = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return `${trimmed.slice(0, cut)}${separator}orchestrator`;
}

const ORCHESTRATOR_PROJECT_ICON = {
  kind: "lucide",
  name: "brain-circuit",
  color: "violet",
} as const;

export interface OrchestratorTarget {
  readonly environmentId: EnvironmentId;
  readonly root: string;
  readonly connected: boolean;
  readonly project: EnvironmentProject | null;
  /** Top-level sessions, newest first. */
  readonly sessions: ReadonlyArray<EnvironmentThreadShell>;
}

function useOrchestratorProjects() {
  const { environments } = useEnvironments();
  const projects = useProjects();
  return environments.flatMap((environment) => {
    const scratchRoot = environment.serverConfig?.scratchWorkspaceRoot;
    if (scratchRoot === undefined) return [];
    const root = orchestratorRootFor(scratchRoot);
    const project =
      findProjectByPath(
        projects.filter((candidate) => candidate.environmentId === environment.environmentId),
        root,
      ) ?? null;
    return [
      {
        environmentId: environment.environmentId,
        root,
        connected: environment.connection.phase === "connected",
        project,
      },
    ];
  });
}

/** `environmentId:projectId` of each orchestrator project, which project lists leave out. */
export function useOrchestratorProjectKeys(): ReadonlySet<string> {
  return new Set(
    useOrchestratorProjects().flatMap(({ project }) =>
      project === null ? [] : [`${project.environmentId}:${project.id}`],
    ),
  );
}

/** Tells whether a project is an orchestrator's, which has its own entry and settings page. */
export function useIsOrchestratorProject() {
  const keys = useOrchestratorProjectKeys();
  return (project: { readonly environmentId: EnvironmentId; readonly id: string }) =>
    keys.has(`${project.environmentId}:${project.id}`);
}

/** The shown profile's environment, or this computer's without profiles. */
export function useOrchestratorEnvironmentId(): EnvironmentId | null {
  const profileEnvironmentId = useActiveProfileEnvironmentId();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  return profileEnvironmentId ?? primaryEnvironmentId;
}

/** The orchestrator of that environment, once its settings have loaded. */
export function useOrchestratorTarget(): OrchestratorTarget | null {
  const environmentId = useOrchestratorEnvironmentId();
  const target = useOrchestratorProjects().find(
    (candidate) => candidate.environmentId === environmentId,
  );
  const threads = useQuietThreadShells();
  if (target === undefined) return null;
  const project = target.project;
  const sessions =
    project === null
      ? []
      : threads
          .filter(
            (thread) =>
              thread.environmentId === project.environmentId &&
              thread.projectId === project.id &&
              thread.archivedAt === null &&
              thread.lineage.parentThreadId === null,
          )
          .toSorted((left, right) => right.createdAt.localeCompare(left.createdAt));
  return { ...target, sessions };
}

/** The session to show and open: one that waits for the user, else the latest. */
export function orchestratorSessionToOpen(
  target: OrchestratorTarget,
): EnvironmentThreadShell | null {
  return (
    target.sessions.find((session) => session.hasPendingApprovals || session.hasPendingUserInput) ??
    target.sessions[0] ??
    null
  );
}

async function reportFailure(error: unknown) {
  const m = await getMessages();
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: m(msg("Could not open the orchestrator")),
      description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
    }),
  );
}

// What each environment's workspace file holds, so an unchanged snapshot is not written again.
const writtenWorkspaces = new Map<EnvironmentId, string>();

async function writeWorkspace(
  registry: AtomRegistry.AtomRegistry,
  target: {
    readonly environmentId: EnvironmentId;
    readonly root: string;
    readonly projectId: string;
  },
  projects: ReadonlyArray<EnvironmentProject>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  force = false,
) {
  const contents = renderOrchestratorWorkspace({
    projects: projects.filter((project) => project.environmentId === target.environmentId),
    threads: threads.filter((thread) => thread.environmentId === target.environmentId),
    orchestratorProjectId: target.projectId,
    now: Date.now(),
  });
  if (!force && writtenWorkspaces.get(target.environmentId) === contents) return true;
  const written = await runAtomCommand(
    registry,
    projectEnvironment.writeFile,
    {
      environmentId: target.environmentId,
      input: { cwd: target.root, relativePath: ORCHESTRATOR_WORKSPACE_FILE, contents },
    },
    { label: "Write orchestrator workspace", reportFailure: false },
  );
  if (written._tag === "Failure") return false;
  writtenWorkspaces.set(target.environmentId, contents);
  return true;
}

const WORKSPACE_SYNC_INTERVAL_MS = 10_000;

/** The icon is saved on the project, so every list and every client shows the same one. */
function setOrchestratorIcon(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  projectId: ProjectId,
) {
  return runAtomCommand(
    registry,
    projectEnvironment.update,
    { environmentId, input: { projectId, projectIcon: ORCHESTRATOR_PROJECT_ICON } },
    { label: "Set orchestrator icon", reportFailure: false },
  );
}

/**
 * Keeps each orchestrator's context/workspace.md in step with the projects and threads the app
 * has loaded, so the agent starts from them instead of searching folders. It writes once per
 * interval at most, and only when the text changed.
 */
export function useOrchestratorWorkspaceSync() {
  const registry = useContext(RegistryContext);
  const targets = useOrchestratorProjects();
  const projects = useProjects();
  const threads = useQuietThreadShells();
  const flush = useRef<() => void>(() => {});
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the latest projects and threads to the timer below
  useEffect(() => {
    flush.current = () => {
      for (const target of targets) {
        if (target.project === null || !target.connected) continue;
        if (!target.project.projectIcon) {
          void setOrchestratorIcon(registry, target.environmentId, target.project.id);
        }
        void writeWorkspace(
          registry,
          { environmentId: target.environmentId, root: target.root, projectId: target.project.id },
          projects,
          threads,
        );
      }
    };
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer that writes the workspace file on disk
  useEffect(() => {
    const interval = setInterval(() => flush.current(), WORKSPACE_SYNC_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);
}

export function useOrchestratorActions() {
  const registry = useContext(RegistryContext);
  const router = useRouter();
  const handleNewThread = useNewThreadHandler();
  const projects = useProjects();
  const threads = useQuietThreadShells();

  // Registers the folder as the orchestrator's project once, then refreshes its instructions.
  const prepare = async (target: OrchestratorTarget): Promise<ScopedProjectRef | null> => {
    let ref = target.project ? scopeProjectRef(target.environmentId, target.project.id) : null;
    if (ref === null) {
      const projectId = newProjectId();
      const m = await getMessages();
      const created = await runAtomCommand(
        registry,
        projectEnvironment.create,
        {
          environmentId: target.environmentId,
          input: {
            projectId,
            title: m(msg("Orchestrator")),
            workspaceRoot: target.root,
            createWorkspaceRootIfMissing: true,
            defaultModelSelection: null,
          },
        },
        { label: "Create orchestrator", reportFailure: false, reportDefect: true },
      );
      if (created._tag === "Failure") {
        await reportFailure(squashAtomCommandFailure(created));
        return null;
      }
      ref = scopeProjectRef(target.environmentId, projectId);
      await waitForProject(ref);
    }
    if (!target.project?.projectIcon) {
      await setOrchestratorIcon(registry, target.environmentId, ref.projectId);
    }
    for (const file of ORCHESTRATOR_FILES) {
      const written = await runAtomCommand(
        registry,
        projectEnvironment.writeFile,
        { environmentId: target.environmentId, input: { cwd: target.root, ...file } },
        { label: "Write orchestrator instructions", reportFailure: false },
      );
      if (written._tag === "Failure") {
        await reportFailure(squashAtomCommandFailure(written));
        return null;
      }
    }
    const workspace = {
      environmentId: target.environmentId,
      root: target.root,
      projectId: ref.projectId,
    };
    if (!(await writeWorkspace(registry, workspace, projects, threads, true))) {
      const m = await getMessages();
      await reportFailure(new Error(m(msg("Could not write the orchestrator's workspace file."))));
      return null;
    }
    return ref;
  };

  const startSession = async (target: OrchestratorTarget) => {
    const ref = await prepare(target);
    if (ref !== null) await handleNewThread(ref).catch(reportFailure);
  };

  const open = async (target: OrchestratorTarget) => {
    const session = orchestratorSessionToOpen(target);
    if (session === null) return startSession(target);
    if ((await prepare(target)) === null) return;
    await router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(session.environmentId, session.id)),
    });
  };

  return { setUp: prepare, open, startSession };
}
