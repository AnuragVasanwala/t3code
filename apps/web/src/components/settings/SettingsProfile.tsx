import { useGT, T } from "gt-react";
import { ChevronsUpDownIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { ProfileGlyph, useProfileName } from "../profiles/ProfileGlyph";
import { useProfileView } from "../profiles/profileView";
import { ProfileMenuGroup } from "../sidebar/SidebarProfileSwitcher";
import { Badge } from "../ui/badge";
import { Menu, MenuPopup, MenuTrigger } from "../ui/menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { useOptionalSettingsScope } from "./SettingsScopeContext";
import { settingsPart, type SettingsPart } from "./settingsParts";

/** Names the profile whose settings are open, and switches the window to another one. */
export function SettingsProfilePicker({ compact }: { compact: boolean }) {
  const gt = useGT();
  const profiles = useProfileView();
  const nameOf = useProfileName();
  const scope = useOptionalSettingsScope();
  if (!profiles.enabled) return null;
  const name = nameOf(profiles.active);
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <Menu
          onOpenChange={(open) => {
            if (open) profiles.refresh();
          }}
        >
          <MenuTrigger
            render={
              <SidebarMenuButton
                size="lg"
                aria-label={gt`Settings for profile: ${{ profile: name }}`}
              />
            }
          >
            <ProfileGlyph view={profiles.active} className="size-6 shrink-0 text-sm" />
            <span className={cn("flex min-w-0 flex-1 flex-col", compact && "max-md:sr-only")}>
              <span className="truncate text-sm font-semibold text-sidebar-foreground">{name}</span>
              <span className="truncate text-xs text-sidebar-muted-foreground">
                {profiles.active ? (
                  <T>Settings for this profile</T>
                ) : (
                  <T>Changes go to every profile</T>
                )}
              </span>
            </span>
            <ChevronsUpDownIcon
              aria-hidden
              className={cn("ms-auto size-4 shrink-0", compact && "max-md:hidden")}
            />
          </MenuTrigger>
          <MenuPopup align="start" className="min-w-56">
            <ProfileMenuGroup
              profiles={profiles}
              onSelect={(environmentId) => {
                // A project or environment picked for one profile does not exist in the next.
                scope?.selectScope({});
                profiles.switchTo(environmentId);
              }}
            />
          </MenuPopup>
        </Menu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

/**
 * Heads the shared part of the settings navigation. The profile's part needs no heading: the
 * profile picker above it already names the profile.
 */
export function SettingsPartHeading({ part, compact }: { part: SettingsPart; compact: boolean }) {
  const profiles = useProfileView();
  if (!profiles.enabled || part !== "shared") return null;
  return (
    <h2
      className={cn(
        "flex min-w-0 items-center gap-2 border-t border-sidebar-border px-2 pt-4 text-xs font-semibold text-sidebar-foreground max-md:border-t-0 max-md:pt-1",
        compact && "max-md:sr-only",
      )}
    >
      <ProfileGlyph view={null} className="size-4 shrink-0 text-xs" />
      <span className="truncate">
        <T>Shared by all profiles</T>
      </span>
    </h2>
  );
}

/** Beside the page title: which profile the page edits, or that it applies to all of them. */
export function SettingsPartBadge({ pathname }: { pathname: string }) {
  const profiles = useProfileView();
  const nameOf = useProfileName();
  if (!profiles.enabled) return null;
  const shared = settingsPart(pathname) === "shared";
  const view = shared ? null : profiles.active;
  return (
    <Badge variant="secondary" className="min-w-0 shrink-0">
      <ProfileGlyph view={view} className="size-3.5 shrink-0 text-2xs" />
      <span className="truncate">{shared ? <T>Shared by all profiles</T> : nameOf(view)}</span>
    </Badge>
  );
}
