import {
  BUILT_IN_THEMES,
  RESERVED_THEME_IDS,
  THEME_COLOR_ROLES,
} from "@t3tools/shared/themePalettes";
import type { ThemeAppearance, ThemeColors, ThemeDefinition } from "@t3tools/shared/themePalettes";
import {
  parseThemeColor,
  themeContrastRatio,
  themeOklchToRgb,
  type ThemeRgbColor,
} from "@t3tools/shared/themeColors";
import { describe, expect, it } from "vite-plus/test";

import { BUNDLED_THEMES, COMFORT_THEME } from "./bundledThemes";
import modernIcons from "./modernIcons.generated.json";
import { PROJECT_ACCENT_CONTRAST, projectAccentVariables } from "./projectAccents";
import { readableSyntax } from "./readableSyntax";
import setiIcons from "./setiIcons.generated.json";

const rgb = (color: string): ThemeRgbColor => themeOklchToRgb(parseThemeColor(color)!.color);
const contrast = (first: string, second: string) => themeContrastRatio(rgb(first), rgb(second));

const modesOf = (theme: ThemeDefinition) =>
  (["light", "dark"] as const).flatMap((mode): Array<[ThemeAppearance, ThemeColors]> => {
    const colors = mode === theme.appearance ? theme.colors : theme.variants?.[mode];
    return colors ? [[mode, colors]] : [];
  });

// Machado et al. 2009, full severity.
const VISION: Readonly<
  Record<"typical" | "protanopia" | "deuteranopia", ReadonlyArray<ReadonlyArray<number>>>
> = {
  typical: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
};

/** OKLab coordinates of `color` as seen with `vision`; distance is perceived difference. */
function seen(color: string, vision: keyof typeof VISION): readonly number[] {
  const { r, g, b } = rgb(color);
  const linear = [r, g, b].map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const [x, y, z] = VISION[vision].map((row) =>
    Math.min(
      1,
      Math.max(
        0,
        row.reduce((sum, weight, i) => sum + weight * linear[i]!, 0),
      ),
    ),
  ) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * x + 0.5363325363 * y + 0.0514459929 * z);
  const m = Math.cbrt(0.2119034982 * x + 0.6806995451 * y + 0.1073969566 * z);
  const s = Math.cbrt(0.0883024619 * x + 0.2817188376 * y + 0.6299787005 * z);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7824217136 * m - 0.808675766 * s,
  ];
}
const difference = (first: readonly number[], second: readonly number[]) =>
  Math.hypot(...first.map((value, index) => value - second[index]!));

describe("bundled themes", () => {
  it("cover every role under ids no other theme can hold", () => {
    const ids = BUNDLED_THEMES.map((theme) => theme.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const theme of BUNDLED_THEMES) {
      expect(RESERVED_THEME_IDS.has(theme.id)).toBe(false);
      for (const [, colors] of modesOf(theme)) {
        expect(Object.keys(colors).toSorted()).toEqual([...THEME_COLOR_ROLES].toSorted());
        // Hex near-grays turn reddish in Chromium's relative OKLCH colors.
        expect(Object.values(colors).filter((color) => !color.startsWith("oklch("))).toEqual([]);
      }
    }
  });

  it("raise dim code colors to the chosen contrast", () => {
    const dim = BUNDLED_THEMES.flatMap((theme) =>
      modesOf(theme).flatMap(([mode, colors]) =>
        [4.5, 7].flatMap((minimum) =>
          Object.entries(readableSyntax(theme.syntax![mode]!, colors.codeBackground, minimum))
            .filter(
              ([, style]) => style.color && contrast(style.color, colors.codeBackground) < minimum,
            )
            .map(([token]) => `${theme.id} ${mode} ${token} ${minimum}`),
        ),
      ),
    );
    expect(dim).toEqual([]);
  });

  it("give project colors that read on every theme's sidebar", () => {
    const dim = [...BUILT_IN_THEMES, ...BUNDLED_THEMES].flatMap((theme) =>
      modesOf(theme).flatMap(([mode, colors]) =>
        Object.entries(projectAccentVariables(colors))
          .filter(([, color]) => contrast(color, colors.sidebar) < PROJECT_ACCENT_CONTRAST - 0.02)
          .map(([name]) => `${theme.id} ${mode} ${name}`),
      ),
    );
    expect(dim).toEqual([]);
  });
});

describe.each(modesOf(COMFORT_THEME))("Comfort %s", (mode, colors) => {
  const syntax = COMFORT_THEME.syntax![mode]!;

  it("meets its contrast targets", () => {
    const least = (pairs: ReadonlyArray<readonly [string, string]>) =>
      Math.min(...pairs.map(([first, second]) => contrast(first, second)));

    expect(
      least([
        [colors.text, colors.canvas],
        [colors.text, colors.surfaceOverlay],
        [colors.textMuted, colors.canvas],
        [colors.messageForeground, colors.messageSurface],
        [colors.messageActionForeground, colors.messageAction],
        [colors.sidebarForeground, colors.sidebarRowSelected],
        [colors.sidebarMutedForeground, colors.sidebar],
        [colors.terminalForeground, colors.terminalBackground],
        ...["keyword", "string", "number", "function", "type", "tag", "property"].map(
          (token) => [syntax[token]!.color!, colors.codeBackground] as const,
        ),
      ]),
    ).toBeGreaterThanOrEqual(7);
    expect(
      least([
        [syntax.comment!.color!, colors.codeBackground],
        [colors.sidebarMutedForeground, colors.sidebarRowSelected],
        [colors.placeholder, colors.surfaceRaised],
        [colors.errorForeground, colors.errorSurface],
        [colors.warningForeground, colors.warningSurface],
        [colors.updateForeground, colors.updateSurface],
        [colors.searchMatchForeground, colors.searchMatchBackground],
        [colors.searchMatchActiveForeground, colors.searchMatchActiveBackground],
        // Black is a background color in a terminal, not text.
        ...COMFORT_THEME.terminal![mode]!.slice(1).map(
          (color) => [color, colors.terminalBackground] as const,
        ),
      ]),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      least([
        [colors.input, colors.canvas],
        [colors.focus, colors.canvas],
        [colors.accent, colors.sidebar],
      ]),
    ).toBeGreaterThanOrEqual(3);
  });

  it.each(["typical", "protanopia", "deuteranopia"] as const)(
    "keeps code colors apart with %s vision",
    (vision) => {
      const tokens = ["keyword", "string", "number", "function", "type", "tag"];
      const colorsSeen = [...tokens, "comment", "foreground"].map((token) =>
        seen(syntax[token]!.color!, vision),
      );
      const closest = Math.min(
        ...colorsSeen.flatMap((first, index) =>
          colorsSeen.slice(index + 1).map((second) => difference(first, second)),
        ),
      );
      expect(closest).toBeGreaterThanOrEqual(0.05);
    },
  );
});

describe.each([
  ["Modern", modernIcons],
  ["Seti", setiIcons],
])("%s file icons", (_name, icons) => {
  it("have a symbol for every file rule and nothing that loads or runs", () => {
    const symbols = new Set(
      [...icons.sprite.matchAll(/<symbol id="([^"]+)"/g)].map((match) => match[1]),
    );
    const used = [
      ...Object.values<string>(icons.byFileName),
      ...Object.values<string>(icons.byFileExtension),
      icons.file,
    ];
    expect(used.filter((name) => !symbols.has(name))).toEqual([]);
    expect(icons.sprite).not.toMatch(/<script|<image|<foreignObject|\son\w+=|href=|url\((?!#)/i);
  });
});
