import type { DesktopProfileColor, DesktopProfileIcon } from "@t3tools/contracts/ipc";

import { cn } from "~/lib/utils";
import { PROJECT_ICON_COLORS } from "~/projectIconColors";
import { useEnhancedColors } from "~/state/localIcons";
import { accentClassName } from "../enhancedColors";
import { SidebarIconGlyph } from "../sidebar/SidebarIconGlyph";

const SWATCH_BY_COLOR = new Map(
  PROJECT_ICON_COLORS.map(({ value, swatchClassName }) => [value, swatchClassName]),
);

export function profileSwatchClassName(color: DesktopProfileColor): string {
  return SWATCH_BY_COLOR.get(color) ?? "bg-blue-500";
}

export function profileColorLabel(color: DesktopProfileColor) {
  return PROJECT_ICON_COLORS.find((option) => option.value === color)?.label ?? color;
}

/** A profile's icon drawn in the profile's color, so a symbol or letters carry no second color. */
function profileIconInColor(
  icon: DesktopProfileIcon,
  color: DesktopProfileColor | undefined,
): DesktopProfileIcon {
  return color && (icon.kind === "lucide" || icon.kind === "monogram") ? { ...icon, color } : icon;
}

/**
 * A profile's icon in its color, or without an icon, its first letter on its color.
 * Enhanced colors draw that letter in the color instead, with nothing behind it.
 * The size comes from `className`; the default is 20px.
 */
export function ProfileAvatar(props: {
  readonly label: string;
  readonly color: DesktopProfileColor | undefined;
  readonly icon?: DesktopProfileIcon | undefined;
  readonly className?: string;
}) {
  const enhanced = useEnhancedColors();
  const swatch = props.color ? profileSwatchClassName(props.color) : "bg-muted-foreground/60";
  if (props.icon) {
    return (
      <span aria-hidden className={cn("inline-flex size-5 shrink-0 items-center", props.className)}>
        <SidebarIconGlyph
          icon={profileIconInColor(props.icon, props.color)}
          className="size-full"
        />
      </span>
    );
  }
  const initial = Array.from(props.label.trim())[0]?.toLocaleUpperCase() ?? "";
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex size-5 shrink-0 items-center justify-center leading-none",
        enhanced
          ? cn(
              "text-sm font-bold",
              props.color ? accentClassName(props.color) : "text-muted-foreground",
            )
          : cn("rounded-full text-2xs font-semibold text-white", swatch),
        props.className,
      )}
    >
      {initial}
    </span>
  );
}
