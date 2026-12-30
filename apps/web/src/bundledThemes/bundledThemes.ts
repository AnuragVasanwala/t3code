import { canonicalizeThemeDefinition } from "@t3tools/shared/themeColors";
import type { ThemeAppearance, ThemeDefinition } from "@t3tools/shared/themePalettes";

import { COMFORT_THEME as COMFORT_SOURCE } from "./comfortTheme";
import vscodeThemes from "./vscodeThemes.generated.json";

/** The 16 ANSI colors, black to bright white. */
type TerminalPalette = ReadonlyArray<string>;

export type BundledTheme = ThemeDefinition &
  Readonly<{ terminal?: Readonly<Partial<Record<ThemeAppearance, TerminalPalette>>> }>;

/**
 * index.css derives popup surfaces with `oklch(from … l c h)`. Chromium drops the hue of a
 * near-gray hex color there and paints it reddish, so themes must hold OKLCH, not hex.
 */
const inOklch = (theme: BundledTheme): BundledTheme => ({
  ...canonicalizeThemeDefinition(theme),
  ...(theme.terminal ? { terminal: theme.terminal } : {}),
});

export const COMFORT_THEME = inOklch(COMFORT_SOURCE);

/** VS Code's own themes, built from its MIT-licensed extensions. See README.md here. */
export const VSCODE_THEMES: ReadonlyArray<BundledTheme> = (
  vscodeThemes as unknown as ReadonlyArray<BundledTheme>
).map(inOklch);

export const BUNDLED_THEMES: ReadonlyArray<BundledTheme> = [COMFORT_THEME, ...VSCODE_THEMES];

export function bundledTerminalPalette(
  themeId: string | undefined,
  appearance: ThemeAppearance,
): TerminalPalette | undefined {
  return BUNDLED_THEMES.find((theme) => theme.id === themeId)?.terminal?.[appearance];
}

/** Read by the boot script in index.html, which paints before this module loads. */
const ACTIVE_BUNDLED_THEMES_STORAGE_KEY = "t3code:active-bundled-themes:v1";

/** Keeps the last two used, one for each half of a light and dark mix. */
export function rememberBundledTheme(themeId: string): void {
  const theme = BUNDLED_THEMES.find((candidate) => candidate.id === themeId);
  if (!theme) return;
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(ACTIVE_BUNDLED_THEMES_STORAGE_KEY) ?? "[]",
    );
    const previous = (Array.isArray(stored) ? stored : []) as ReadonlyArray<ThemeDefinition>;
    if (previous.some((entry) => entry.id === themeId)) return;
    const { id, label, appearance, colors, variants } = theme;
    window.localStorage.setItem(
      ACTIVE_BUNDLED_THEMES_STORAGE_KEY,
      JSON.stringify([{ id, label, appearance, colors, variants }, ...previous].slice(0, 2)),
    );
  } catch {
    // Without the stored copy the next launch paints stock colors until the app loads.
  }
}
