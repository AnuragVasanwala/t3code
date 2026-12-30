import { readableThemeColorOn } from "@t3tools/shared/themeColors";
import type { ThemeAppearance, ThemeDefinition, ThemeSyntax } from "@t3tools/shared/themePalettes";
import * as Schema from "effect/Schema";

import { localRecord } from "~/state/localIcons";

/** `original` keeps a theme's own code colors; the others set the least contrast they may have. */
export const CodeContrast = Schema.Literals(["original", "aa", "aaa"]);
export type CodeContrast = typeof CodeContrast.Type;

export const DEFAULT_CODE_CONTRAST: CodeContrast = "aa";
const MIN_CONTRAST: Readonly<Record<CodeContrast, number>> = { original: 1, aa: 4.5, aaa: 7 };

const codeContrast = localRecord("t3code:code-contrast:v1", CodeContrast);

export const useCodeContrast = (): CodeContrast =>
  codeContrast.use("level") ?? DEFAULT_CODE_CONTRAST;
/** Call `refreshTheme` afterwards: the applied theme holds the colors already adjusted. */
export const setCodeContrast = (level: CodeContrast) => codeContrast.set([["level", level]]);

/** Moves only the lightness of a color that is too dim, so each token keeps its hue. */
export function readableSyntax(
  syntax: ThemeSyntax,
  codeBackground: string,
  minContrast: number,
): ThemeSyntax {
  return Object.fromEntries(
    Object.entries(syntax).map(([token, style]) => [
      token,
      style.color
        ? { ...style, color: readableThemeColorOn(style.color, codeBackground, minContrast) }
        : style,
    ]),
  );
}

type Syntax = NonNullable<ThemeDefinition["syntax"]>;
const adjusted = new WeakMap<Syntax, { key: string; syntax: Syntax }>();

/** The theme's code colors at the chosen contrast. Unchanged input returns the same object. */
export function themeSyntaxForContrast(
  theme: Pick<ThemeDefinition, "appearance" | "colors" | "variants" | "syntax">,
): ThemeDefinition["syntax"] {
  const level = codeContrast.get("level") ?? DEFAULT_CODE_CONTRAST;
  if (!theme.syntax || level === "original") return theme.syntax;
  const backgroundOf = (mode: ThemeAppearance) =>
    (mode === theme.appearance ? theme.colors : theme.variants?.[mode])?.codeBackground;
  const key = [level, backgroundOf("light"), backgroundOf("dark")].join("|");
  const known = adjusted.get(theme.syntax);
  if (known?.key === key) return known.syntax;

  const syntax: Partial<Record<ThemeAppearance, ThemeSyntax>> = {};
  for (const mode of ["light", "dark"] as const) {
    const own = theme.syntax[mode];
    const background = backgroundOf(mode);
    if (own) syntax[mode] = background ? readableSyntax(own, background, MIN_CONTRAST[level]) : own;
  }
  adjusted.set(theme.syntax, { key, syntax });
  return syntax;
}
