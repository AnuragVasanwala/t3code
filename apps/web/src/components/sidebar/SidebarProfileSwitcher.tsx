import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ChevronsUpDownIcon, LayersIcon, Settings2Icon, UserRoundIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { useSidebarIconSize } from "~/state/localIcons";
import { ProfileAvatar } from "../profiles/ProfileAvatar";
import { ProfileGlyph } from "../profiles/ProfileGlyph";
import {
  type ProfileView,
  useProfileView,
  useShownProfilePreferences,
} from "../profiles/profileView";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "../ui/sidebar";
import { isSidebarUtilityPage } from "./mainAppLocation";

/**
 * Names the profile this window shows and switches it, on a row of its own above the sidebar's
 * links. Every profile keeps running in the background.
 */
export function SidebarProfileSwitcher() {
  const gt = useGT();
  const navigate = useNavigate();
  const profiles = useProfileView();
  useShownProfilePreferences(profiles);
  const { isMobile, setOpenMobile } = useSidebarMobile();
  // Settings and the other utility pages show their own profile choice.
  const isOnUtilityPage = useLocation({
    select: (location) => isSidebarUtilityPage(location.pathname),
  });
  const large = useSidebarIconSize() === "large";
  if (!profiles.supported || isOnUtilityPage) return null;
  const { active } = profiles;
  const viewLabel = (view: ProfileView) =>
    view.label ?? gt({ context: "the profile that runs without a name" })`Default`;
  const name = active ? viewLabel(active) : profiles.enabled ? gt`All profiles` : gt`Profiles`;
  const label = active
    ? gt`Profile: ${{ profile: viewLabel(active) }}`
    : profiles.enabled
      ? gt`Profile: all profiles`
      : gt`Set up profiles`;

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <Menu
          onOpenChange={(open) => {
            if (open) profiles.refresh();
          }}
        >
          <MenuTrigger render={<SidebarMenuButton aria-label={label} />}>
            {active ? (
              <ProfileAvatar
                label={viewLabel(active)}
                color={active.color}
                icon={active.icon}
                className={cn(large ? "size-5 text-2xs" : "size-4 text-3xs")}
              />
            ) : profiles.enabled ? (
              <LayersIcon />
            ) : (
              <UserRoundIcon />
            )}
            <span className="min-w-0 flex-1 truncate text-sidebar-foreground" dir="auto">
              {name}
            </span>
            <ChevronsUpDownIcon aria-hidden className="size-3.5 opacity-70" />
          </MenuTrigger>
          <MenuPopup side="top" align="start" className="min-w-56">
            {profiles.enabled ? (
              <>
                <ProfileMenuGroup profiles={profiles} onSelect={profiles.switchTo} />
                <MenuSeparator />
              </>
            ) : null}
            <MenuItem
              onClick={() => {
                if (isMobile) setOpenMobile(false);
                void navigate({ to: "/settings/profiles" });
              }}
            >
              <Settings2Icon aria-hidden />
              {profiles.enabled ? <T>Manage profiles…</T> : <T>Set up profiles…</T>}
            </MenuItem>
          </MenuPopup>
        </Menu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

/** Every profile to choose from, and all of them together, with the shown one checked. */
export function ProfileMenuGroup(props: {
  readonly profiles: Pick<ReturnType<typeof useProfileView>, "views" | "active">;
  readonly onSelect: (environmentId: EnvironmentId | null) => void;
}) {
  const gt = useGT();
  const { active, views } = props.profiles;
  const viewLabel = (view: ProfileView) =>
    view.label ?? gt({ context: "the profile that runs without a name" })`Default`;
  const ALL = "all";
  const row = (glyph: ReactNode, label: ReactNode, detail?: ReactNode) => (
    <span className="flex min-w-0 items-center gap-2">
      {/* One box for every glyph, so the names line up whether it is an icon or an avatar. */}
      <span className="flex size-4 shrink-0 items-center justify-center">{glyph}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {detail ?? <MenuRadioItemIndicator />}
    </span>
  );
  return (
    <MenuGroup>
      <MenuGroupLabel>
        <T>Profiles</T>
      </MenuGroupLabel>
      {/* Radio items, so assistive technology says which profile is shown. */}
      <MenuRadioGroup
        value={active === null ? ALL : (active.environmentId ?? "")}
        onValueChange={(value) => props.onSelect(value === ALL ? null : (value as EnvironmentId))}
      >
        {views.map((view) => (
          <MenuRadioItem
            key={view.name ?? ""}
            value={view.environmentId ?? `starting:${view.name ?? ""}`}
            disabled={view.environmentId === null}
            closeOnClick
          >
            {row(
              <ProfileGlyph view={view} className="size-4 text-3xs opacity-80" />,
              viewLabel(view),
              view.environmentId === null ? (
                <span className="text-secondary-label">
                  <T context="a profile's backend has not connected yet">Starting</T>
                </span>
              ) : undefined,
            )}
          </MenuRadioItem>
        ))}
        <MenuRadioItem value={ALL} closeOnClick>
          {row(
            <LayersIcon aria-hidden className="size-4 text-muted-foreground opacity-80" />,
            <T>All profiles</T>,
          )}
        </MenuRadioItem>
      </MenuRadioGroup>
    </MenuGroup>
  );
}
