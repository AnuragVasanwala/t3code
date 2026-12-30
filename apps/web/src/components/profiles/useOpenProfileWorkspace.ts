import type { DesktopAppActivationRequest } from "@t3tools/contracts/desktopAppActivation";

import { useOpenLocalWorkspace } from "~/hooks/useOpenLocalWorkspace";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentShellHasSnapshot } from "~/state/shell";
import type { ProfileView } from "./profileView";

/** Opens a folder on this computer as a project of `profile`, or of the primary environment for null. */
export function useOpenProfileWorkspace(profile: ProfileView | null) {
  const local = useOpenLocalWorkspace();
  const environment = useEnvironment(profile?.environmentId ?? null);
  const hasSnapshot = useEnvironmentShellHasSnapshot(environment?.environmentId ?? null);
  if (profile === null) return local;
  if (environment === null || environment.serverConfig === null) return { ...local, ready: false };
  const target = {
    environmentId: environment.environmentId,
    platform: environment.serverConfig.environment.platform.os,
  };
  return {
    ready: environment.connection.phase === "connected" && hasSnapshot,
    open: (request: DesktopAppActivationRequest) => local.open(request, target),
  };
}
