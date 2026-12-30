import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, FolderPlusIcon } from "lucide-react";

import { openCommandPalette } from "~/commandPaletteBus";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { ProfileGlyph, useProfileName } from "../profiles/ProfileGlyph";
import { useProfileView } from "../profiles/profileView";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
  MenuTrigger,
} from "../ui/menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";

/** Adds a project to the shown profile, or asks for the profile while the sidebar shows several. */
export function SidebarAddProject({ onNavigate }: { onNavigate?: (() => void) | undefined }) {
  const gt = useGT();
  const { enabled, shown } = useProfileView();
  const connected = useConnectedEnvironmentIds();
  const nameOf = useProfileName();
  const profiles = enabled ? shown : [];
  const isConnected = (environmentId: EnvironmentId | null) =>
    environmentId !== null && connected.includes(environmentId);
  const add = (environmentId?: EnvironmentId | null) => {
    onNavigate?.();
    openCommandPalette({ open: "add-project", ...(environmentId ? { environmentId } : {}) });
  };
  const content = (
    <>
      <FolderPlusIcon aria-hidden />
      <span className="min-w-0 flex-1 truncate text-start text-sidebar-muted-foreground [[data-active=true]_&]:text-sidebar-foreground [button:hover_&]:text-sidebar-foreground">
        <T>Add project</T>
      </span>
    </>
  );
  const only = profiles.length === 1 ? profiles[0] : undefined;

  return (
    <SidebarMenu className="mt-1 not-pointer-fine:mt-2.5">
      <SidebarMenuItem>
        {profiles.length > 1 ? (
          <Menu>
            <MenuTrigger render={<SidebarMenuButton size="sm" />}>
              {content}
              <ChevronDownIcon aria-hidden />
            </MenuTrigger>
            <MenuPopup align="start" className="min-w-56">
              <MenuGroup>
                <MenuGroupLabel>
                  <T>Add project to</T>
                </MenuGroupLabel>
                {profiles.map((profile) => (
                  <MenuItem
                    key={profile.name ?? ""}
                    disabled={!isConnected(profile.environmentId)}
                    onClick={() => add(profile.environmentId)}
                  >
                    <ProfileGlyph view={profile} className="size-4 text-3xs" />
                    <MenuItemLabel>{nameOf(profile)}</MenuItemLabel>
                    {isConnected(profile.environmentId) ? null : (
                      <MenuItemDetail>
                        <T context="a profile's backend has not connected yet">Starting</T>
                      </MenuItemDetail>
                    )}
                  </MenuItem>
                ))}
              </MenuGroup>
            </MenuPopup>
          </Menu>
        ) : (
          <SidebarMenuButton
            size="sm"
            disabled={only !== undefined && !isConnected(only.environmentId)}
            {...(only ? { "aria-label": gt`Add project to ${{ profile: nameOf(only) }}` } : {})}
            onClick={() => add(only?.environmentId)}
          >
            {content}
          </SidebarMenuButton>
        )}
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
