import type { ProjectIconColor } from "@t3tools/contracts/project";
import {
  parseThemeColor,
  solveOklchLightness,
  themeContrastRatio,
  themeOklchToRgb,
  themeRelativeLuminance,
  themeRgbToHexColor,
  THEME_BLACK_FOREGROUND,
  THEME_WHITE_FOREGROUND,
  type ThemeRgbColor,
} from "@t3tools/shared/themeColors";
import type { ThemeAppearance, ThemeColors } from "@t3tools/shared/themePalettes";

/**
 * Chroma and hue of each project color. Chroma stays moderate, so a sidebar full of icons does
 * not glare, and the hues are spaced so neighbors stay apart.
 */
const HUES: Readonly<Record<ProjectIconColor, readonly [chroma: number, hue: number]>> = {
  gray: [0.012, 260],
  red: [0.15, 25],
  orange: [0.135, 50],
  amber: [0.125, 72],
  yellow: [0.12, 95],
  lime: [0.135, 122],
  green: [0.13, 145],
  emerald: [0.115, 162],
  teal: [0.095, 184],
  cyan: [0.095, 208],
  sky: [0.105, 232],
  blue: [0.125, 254],
  indigo: [0.135, 274],
  violet: [0.14, 292],
  purple: [0.145, 308],
  fuchsia: [0.155, 326],
  pink: [0.145, 350],
  rose: [0.145, 10],
};

/** Yellows read as mud when dark and violets as pastel when light, so each starts elsewhere. */
const START_LIGHTNESS: Readonly<
  Record<ThemeAppearance, Partial<Record<ProjectIconColor, number>>>
> = {
  light: { yellow: 0.54, amber: 0.54, lime: 0.52, indigo: 0.47, violet: 0.47, purple: 0.48 },
  dark: { yellow: 0.84, amber: 0.8, lime: 0.82, indigo: 0.72, violet: 0.73, purple: 0.74 },
};
const DEFAULT_LIGHTNESS: Readonly<Record<ThemeAppearance, number>> = { light: 0.51, dark: 0.76 };

/** Letters in a monogram are text, so every color meets the WCAG AA text ratio. */
export const PROJECT_ACCENT_CONTRAST = 4.5;

type ThemeOklch = Parameters<typeof solveOklchLightness>[0];

const variableName = (color: ProjectIconColor) => `--project-accent-${color}`;

/** The ratio on a selected row or popup, which some themes paint in mid gray. */
const PROJECT_ACCENT_ROW_CONTRAST = 3;

/** Each project color on `colors`, moved lighter or darker until it reads on the sidebar. */
export function projectAccentVariables(colors: ThemeColors): Readonly<Record<string, string>> {
  const parse = (color: string) => {
    const parsed = parseThemeColor(color);
    return parsed ? [themeOklchToRgb(parsed.color)] : [];
  };
  const base = [colors.sidebar, colors.canvas].flatMap(parse);
  const raised = [colors.sidebarRowActive, colors.sidebarRowSelected, colors.surfaceOverlay];
  const sidebar = base[0] ?? THEME_WHITE_FOREGROUND;
  const isDark = themeRelativeLuminance(sidebar) < 0.179;
  const appearance: ThemeAppearance = isDark ? "dark" : "light";
  const direction = isDark ? "lighter" : "darker";
  // A row or popup on the other side of mid gray cannot share a readable color with the sidebar.
  const sameSide = (surface: ThemeRgbColor) => themeRelativeLuminance(surface) < 0.179 === isDark;
  const extreme = isDark ? THEME_WHITE_FOREGROUND : THEME_BLACK_FOREGROUND;
  const reach = (solved: ThemeOklch, surfaces: ReadonlyArray<ThemeRgbColor>, ratio: number) => {
    const against = surfaces.filter(sameSide);
    if (against.length === 0) return solved;
    const possible = against.map((surface) => themeContrastRatio(extreme, surface));
    return solveOklchLightness(solved, against, Math.min(ratio, ...possible), direction);
  };
  return Object.fromEntries(
    (Object.keys(HUES) as ProjectIconColor[]).map((color) => {
      const [C, h] = HUES[color];
      const L = START_LIGHTNESS[appearance][color] ?? DEFAULT_LIGHTNESS[appearance];
      const onBase = reach({ L, C, h }, base, PROJECT_ACCENT_CONTRAST);
      const solved = reach(onBase, raised.flatMap(parse), PROJECT_ACCENT_ROW_CONTRAST);
      return [variableName(color), themeRgbToHexColor(themeOklchToRgb(solved))];
    }),
  );
}
