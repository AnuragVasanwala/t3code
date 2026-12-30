import type { ComponentProps } from "react";

import { cn } from "~/lib/utils";
import { sidebarIconClassName, useSidebarIconSize, type SidebarIcon } from "~/state/localIcons";
import { IconImage } from "../IconImage";
import { ProjectFavicon, ProjectIconGlyph } from "../ProjectFavicon";

export function SidebarIconGlyph(props: {
  readonly icon: SidebarIcon;
  readonly className: string;
}) {
  return props.icon.kind === "image" ? (
    <IconImage src={props.icon.src} className={props.className} />
  ) : (
    <ProjectIconGlyph icon={props.icon} className={props.className} />
  );
}

/** A project's icon in a sidebar folder header, at the chosen sidebar icon size. */
export function SidebarFolderProjectIcon(props: ComponentProps<typeof ProjectFavicon>) {
  const size = sidebarIconClassName(useSidebarIconSize());
  return <ProjectFavicon {...props} className={cn(props.className, size)} />;
}
