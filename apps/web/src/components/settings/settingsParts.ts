import type { SettingsPath } from "./settingsSearch";

/**
 * With desktop profiles, a settings page belongs to one of two parts. These pages apply to every
 * profile. All others edit the profile the window shows, and never read or write another one. When
 * a page moves, move its client settings in profilePreferences.ts too.
 */
const SHARED_SETTINGS_PATHS: ReadonlySet<string> = new Set([
  "/settings/general",
  "/settings/profiles",
  // The window has one set of shortcuts and one microphone, whichever profile it shows.
  "/settings/keybindings",
  "/settings/voice",
  "/settings/snap-shot",
  "/settings/browser",
  "/settings/connections",
  // Sharing picks its environment on the page itself.
  "/settings/access",
  "/settings/labs",
  "/settings/about",
  "/settings/open-source-licenses",
]);

export type SettingsPart = "profile" | "shared";

export function settingsPart(pathname: string): SettingsPart {
  return SHARED_SETTINGS_PATHS.has(pathname.replace(/\/+$/, "")) ? "shared" : "profile";
}

/** The sidebar groups with the profile's pages first, then one group with the shared pages. */
export function splitSettingsNavGroups<
  Group extends { readonly heading: string; readonly paths: ReadonlyArray<SettingsPath> },
>(
  groups: ReadonlyArray<Group>,
): ReadonlyArray<Omit<Group, "paths"> & Pick<Group, "paths"> & { readonly part?: SettingsPart }> {
  const own = groups
    .map((group) => ({
      ...group,
      paths: group.paths.filter((to) => settingsPart(to) === "profile"),
    }))
    .filter((group) => group.paths.length > 0);
  const shared = groups.flatMap((group) =>
    group.paths.filter((to) => settingsPart(to) === "shared"),
  );
  const [first, ...rest] = own;
  return [
    ...(first ? [{ ...first, part: "profile" as const }] : []),
    ...rest,
    ...(groups[0] ? [{ ...groups[0], paths: shared, part: "shared" as const }] : []),
  ];
}
