import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { useParams } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { PlusIcon } from "lucide-react";

import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { useThreadShell } from "~/state/entities";
import { useEnhancedAnimations } from "~/state/localIcons";
import { resolveThreadRouteTarget } from "~/threadRoutes";
import { ProfileGlyph, useProfileName } from "../profiles/ProfileGlyph";
import { useShownProfilesByEnvironment } from "../profiles/profileView";
import { SidebarHeaderIconButton } from "../sidebar/SidebarThreadHeader";
import { ThreadStatusNow } from "../threadStatus/OpenThreadStatus";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { OrchestratorIcon } from "./OrchestratorIcon";
import {
  orchestratorSessionToOpen,
  useOrchestratorActions,
  useOrchestratorEnvironmentId,
  useOrchestratorTarget,
  useOrchestratorWorkspaceSync,
} from "./useOrchestrator";

/** The profile's orchestrator, above every project: opens the session that waits for the user, else the latest, or starts one. */
export function SidebarOrchestratorEntry({
  onNavigate,
}: {
  onNavigate?: (() => void) | undefined;
}) {
  const gt = useGT();
  useOrchestratorWorkspaceSync();
  const animated = useEnhancedAnimations();
  const environmentId = useOrchestratorEnvironmentId();
  const profileName = useProfileName();
  // With every profile shown, the row has to say whose orchestrator it opens.
  const shownProfiles = useShownProfilesByEnvironment();
  const profile = environmentId === null ? null : (shownProfiles?.get(environmentId) ?? null);
  const target = useOrchestratorTarget();
  const actions = useOrchestratorActions();
  const route = resolveThreadRouteTarget(useParams({ strict: false }));
  const session = target === null ? null : orchestratorSessionToOpen(target);
  const shell = useThreadShell(
    session === null ? null : scopeThreadRef(session.environmentId, session.id),
  );
  // The desktop app always has an environment, so the row waits for it instead of pushing the list down.
  if (environmentId === null && !isElectron) return null;

  const active =
    route?.kind === "server" &&
    target?.sessions.some(
      ({ environmentId, id }) =>
        environmentId === route.threadRef.environmentId && id === route.threadRef.threadId,
    );
  const needsAttention = shell !== null && (shell.hasPendingApprovals || shell.hasPendingUserInput);
  const working = shell !== null && isThreadWorking(shell);

  return (
    <div className="mt-1 flex items-center gap-1 not-pointer-fine:mt-2.5">
      <SidebarMenu className="min-w-0 flex-1">
        <SidebarMenuItem>
          <SidebarMenuButton
            size="sm"
            isActive={active === true}
            disabled={!target?.connected}
            onClick={() => {
              if (target === null) return;
              onNavigate?.();
              void actions.open(target);
            }}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <OrchestratorIcon />
              <span className="min-w-0 flex-1 truncate text-start text-sidebar-muted-foreground [[data-active=true]_&]:text-sidebar-foreground [button:hover_&]:text-sidebar-foreground">
                {gt`Orchestrator`}
                {profile ? (
                  <span className="sr-only">{gt`, in ${{ profile: profileName(profile) }}`}</span>
                ) : null}
              </span>
              {profile ? (
                <SharedTooltipTrigger
                  render={<span className="flex shrink-0 items-center" />}
                  label={gt`Orchestrator of ${{ profile: profileName(profile) }}`}
                >
                  <ProfileGlyph view={profile} className="size-3.5 text-3xs opacity-80" />
                </SharedTooltipTrigger>
              ) : null}
              {animated && shell !== null ? (
                <ThreadStatusNow key={shell.id} thread={shell} />
              ) : needsAttention || working ? (
                <span
                  aria-label={needsAttention ? gt`Needs your input` : gt`Working`}
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    needsAttention ? "bg-warning" : "bg-info",
                  )}
                />
              ) : null}
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      <SidebarHeaderIconButton
        label={gt`New orchestrator session`}
        disabled={!target?.connected}
        onClick={() => {
          if (target === null) return;
          onNavigate?.();
          void actions.startSession(target);
        }}
      >
        <PlusIcon />
      </SidebarHeaderIconButton>
    </div>
  );
}
