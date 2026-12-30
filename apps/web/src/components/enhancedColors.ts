import type { ProjectIconColor, ProjectIconOverride } from "@t3tools/contracts/project";

import { deriveProjectIdentity } from "~/projectIdentity";

/**
 * Enhanced colors draw a project's glyph and its folder's tree line in one color, with no tile
 * behind the glyph. The theme sets each variable, so every color reads on the sidebar in use.
 */
const ACCENT: Readonly<Record<ProjectIconColor, string>> = {
  gray: "text-(--project-accent-gray)",
  red: "text-(--project-accent-red)",
  orange: "text-(--project-accent-orange)",
  amber: "text-(--project-accent-amber)",
  yellow: "text-(--project-accent-yellow)",
  lime: "text-(--project-accent-lime)",
  green: "text-(--project-accent-green)",
  emerald: "text-(--project-accent-emerald)",
  teal: "text-(--project-accent-teal)",
  cyan: "text-(--project-accent-cyan)",
  sky: "text-(--project-accent-sky)",
  blue: "text-(--project-accent-blue)",
  indigo: "text-(--project-accent-indigo)",
  violet: "text-(--project-accent-violet)",
  purple: "text-(--project-accent-purple)",
  fuchsia: "text-(--project-accent-fuchsia)",
  pink: "text-(--project-accent-pink)",
  rose: "text-(--project-accent-rose)",
};

/** `color` as text, for a glyph or a line drawn with `currentColor`. */
export function accentClassName(color: ProjectIconColor): string {
  return ACCENT[color];
}

/** The color that stands for a project: its symbol's color, else the one its name hashes to. */
export function projectAccentColor(project: {
  readonly title: string;
  readonly projectIcon?: ProjectIconOverride | null | undefined;
}): ProjectIconColor {
  const icon = project.projectIcon;
  return icon && icon.kind !== "emoji" ? icon.color : deriveProjectIdentity(project.title).color;
}
