import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  DESKTOP_PROFILE_BACKEND_ID_PREFIX,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
  type DesktopProfileColor,
  type DesktopProfileIcon,
  type DesktopProfilesState,
} from "@t3tools/contracts/ipc";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useEffect } from "react";

import { environmentCatalog } from "~/connection/catalog";
import { desktopLocalBackendId } from "~/connection/desktopLocal";
import { useComposerDraftStore } from "~/composerDraftStore";
import { showProfilePreferences } from "~/state/profilePreferences";
import { resolveThreadRouteTarget, type ThreadRouteTarget } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";
import { getAppModalReturnThreadTarget, returnAppModalToHome } from "../sidebar/mainAppLocation";
import { useDesktopProfiles } from "./useDesktopProfiles";

/** A profile as the window shows it: the environment its backend serves, once connected. */
export interface ProfileView {
  /** Null for the primary backend while no profile uses the usual data folder. */
  readonly name: string | null;
  readonly label: string | null;
  readonly color: DesktopProfileColor | undefined;
  readonly icon: DesktopProfileIcon | undefined;
  readonly environmentId: EnvironmentId | null;
}

function profileViews(
  state: DesktopProfilesState,
  backendEnvironments: ReadonlyMap<string, EnvironmentId>,
): ReadonlyArray<ProfileView> {
  // The primary keeps the profile it started with until the app restarts.
  const primaryName = state.primaryProfile?.name ?? null;
  const views = state.profiles.map((profile) => ({
    name: profile.name,
    label: profile.label,
    color: profile.color,
    icon: profile.icon,
    environmentId:
      backendEnvironments.get(
        profile.name === primaryName
          ? PRIMARY_LOCAL_ENVIRONMENT_ID
          : `${DESKTOP_PROFILE_BACKEND_ID_PREFIX}${profile.name}`,
      ) ?? null,
  }));
  if (primaryName !== null) return views;
  const primary = {
    name: null,
    label: null,
    color: undefined,
    icon: undefined,
    environmentId: backendEnvironments.get(PRIMARY_LOCAL_ENVIRONMENT_ID) ?? null,
  };
  return [primary, ...views];
}

/** The one profile the sidebar shows, or null when it shows several. */
function activeProfileView(
  views: ReadonlyArray<ProfileView>,
  excluded: ReadonlySet<EnvironmentId>,
): ProfileView | null {
  const visible = views.filter(
    (view) => view.environmentId !== null && !excluded.has(view.environmentId),
  );
  return visible.length === 1 ? (visible[0] ?? null) : null;
}

/** Hides every other profile's environment, or shows them all for a null target. */
function excludedForProfile(
  views: ReadonlyArray<ProfileView>,
  excluded: ReadonlySet<EnvironmentId>,
  target: EnvironmentId | null,
): ReadonlyArray<EnvironmentId> {
  const next = new Set(excluded);
  for (const view of views) {
    if (view.environmentId === null) continue;
    if (target === null || view.environmentId === target) next.delete(view.environmentId);
    else next.add(view.environmentId);
  }
  return [...next];
}

function useLocalBackendEnvironments(supported: boolean): ReadonlyMap<string, EnvironmentId> {
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const byBackend = new Map<string, EnvironmentId>();
  if (!supported) return byBackend;
  for (const [environmentId, entry] of catalog.entries) {
    const backendId =
      entry.target._tag === "PrimaryConnectionTarget"
        ? PRIMARY_LOCAL_ENVIRONMENT_ID
        : desktopLocalBackendId(entry.target);
    if (backendId !== null) byBackend.set(backendId, environmentId);
  }
  return byBackend;
}

/** The desktop's profiles in this window, the one shown, and switching between them in place. */
export function useProfileView() {
  const profiles = useDesktopProfiles();
  const backendEnvironments = useLocalBackendEnvironments(profiles.supported);
  const excludedIds = useUiStateStore((store) => store.sidebarExcludedEnvironmentIds);
  const navigate = useNavigate();
  const params = useParams({ strict: false });
  const state = profiles.state;
  const views = state ? profileViews(state, backendEnvironments) : [];
  const excluded = new Set(excludedIds);
  const active = activeProfileView(views, excluded);

  // One that has not connected yet still counts, so a slow start does not pick the other profile.
  const shown = views.filter(
    ({ environmentId }) => environmentId === null || !excluded.has(environmentId),
  );

  const switchTo = (target: EnvironmentId | null) => {
    const next = excludedForProfile(views, excluded, target);
    // Projects differ between profiles, so a project scope from the last one no longer applies.
    useUiStateStore.setState({
      sidebarExcludedEnvironmentIds: [...next],
      sidebarProjectScopeKeys: [],
    });
    showProfilePreferences(target);
    // Leave a thread or draft of a profile that is now hidden, also when Settings is open over it.
    const isHidden = (open: ThreadRouteTarget | null) => {
      const environmentId =
        open?.kind === "draft"
          ? useComposerDraftStore.getState().getDraftSession(open.draftId)?.environmentId
          : open?.threadRef.environmentId;
      return environmentId !== undefined && next.includes(environmentId);
    };
    if (isHidden(getAppModalReturnThreadTarget())) returnAppModalToHome();
    if (isHidden(resolveThreadRouteTarget(params))) void navigate({ to: "/" });
  };

  return {
    ...profiles,
    // Profiles only matter once there is more than one place to switch between.
    enabled: profiles.supported && state !== null && state.profiles.length > 0,
    views,
    shown,
    active,
    switchTo,
  };
}

/**
 * The shown profiles by environment while the sidebar shows more than one, so a row can say whose
 * it is. Null while one profile is shown, where the mark would repeat on every row.
 */
export function useShownProfilesByEnvironment(): ReadonlyMap<EnvironmentId, ProfileView> | null {
  const profiles = useDesktopProfiles();
  const backendEnvironments = useLocalBackendEnvironments(profiles.supported);
  const excludedIds = useUiStateStore((store) => store.sidebarExcludedEnvironmentIds);
  const state = profiles.state;
  if (state === null || state.profiles.length === 0) return null;
  const shown = new Map<EnvironmentId, ProfileView>();
  for (const view of profileViews(state, backendEnvironments)) {
    if (view.environmentId !== null && !excludedIds.includes(view.environmentId))
      shown.set(view.environmentId, view);
  }
  return shown.size > 1 ? shown : null;
}

/** Keeps the shown profile's own theme and preferences live, however the sidebar changed it. */
export function useShownProfilePreferences({
  enabled,
  views,
  active,
}: Pick<ReturnType<typeof useProfileView>, "enabled" | "views" | "active">) {
  // Until every backend reports in, one connected profile looks like the only one shown.
  const settled = enabled && views.every((view) => view.environmentId !== null);
  const shown = active?.environmentId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- swaps preferences in browser storage when the sidebar's environment filter changes the profile
  useEffect(() => {
    if (settled) showProfilePreferences(shown);
  }, [settled, shown]);
}

/** Environments of the profiles this window hides. Empty while it shows every profile. */
export function useHiddenProfileEnvironmentIds(): ReadonlySet<EnvironmentId> {
  const { enabled, views } = useProfileView();
  const excluded = useUiStateStore((store) => store.sidebarExcludedEnvironmentIds);
  if (!enabled) return new Set();
  return new Set(
    views.flatMap(({ environmentId }) =>
      environmentId !== null && excluded.includes(environmentId) ? [environmentId] : [],
    ),
  );
}

export function useActiveProfileEnvironmentId(): EnvironmentId | null {
  const { enabled, active } = useProfileView();
  return enabled ? (active?.environmentId ?? null) : null;
}
