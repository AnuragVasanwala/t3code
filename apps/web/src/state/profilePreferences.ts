import { ClientSettingsSchema, DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type { ClientSettings, ClientSettingsPatch } from "@t3tools/contracts/settings";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  ensureClientSettingsHydrated,
  getClientSettings,
  updateClientSettings,
} from "~/hooks/useSettings";
import { refreshTheme } from "~/hooks/useTheme";
import {
  THEME_APPEARANCE_MODE_STORAGE_KEY,
  THEME_FOLLOW_SYSTEM_STORAGE_KEY,
  THEME_HALVES_STORAGE_KEY,
} from "~/themePalette";

/**
 * A profile's backend keeps its own settings, but this window has one theme and one client settings
 * file. The values below are the ones each profile keeps for itself. The live copy stays where the
 * rest of the app and the boot script read it, and is swapped when the window shows another profile.
 */
const STORAGE_KEYS = [
  "t3code:theme",
  THEME_FOLLOW_SYSTEM_STORAGE_KEY,
  THEME_APPEARANCE_MODE_STORAGE_KEY,
  THEME_HALVES_STORAGE_KEY,
  "t3code:code-contrast:v1",
  "t3code:file-icons:v1",
  "t3code:sidebar-icon-size:v1",
  "t3code:enhanced-colors:v1",
  "t3code:enhanced-animations:v1",
] as const;

/** The client settings on pages under a profile; see SHARED_SETTINGS_PATHS for the other pages. */
const CLIENT_KEYS = [
  "appearanceContrast",
  "chatWidth",
  "composerRichTextEnabled",
  "diffColorScheme",
  "diffFilesCollapsed",
  "diffIgnoreWhitespace",
  "diffLayout",
  "effortDisplay",
  "environmentIdentificationMode",
  "followUpBehavior",
  "fontFamilyCode",
  "fontFamilyComposer",
  "fontFamilySans",
  "fontFamilyTerminal",
  "fontSizeCode",
  "fontSizeInterface",
  "fontSizePrompt",
  "fontSizeTerminal",
  "fontSmoothing",
  "glassOpacity",
  "htmlPreviewWidth",
  "loadBalancingEnabled",
  "loadBalancingWeights",
  "mathRenderingEnabled",
  "openThreadsAtLastUserMessage",
  "panelAnimationDurationMs",
  "persistComposerContextStrip",
  "proactivePanelsEnabled",
  "pullRequestLinksOpenInApp",
  "screenReaderAnnouncements",
  "screenReaderWindowTitle",
  "sendShortcut",
  "sharedPanelWidth",
  "showSkillsInSlashMenu",
  "sideThreadOpenTarget",
  "sidebarRowLayout",
  "sidebarRowLayoutSetAt",
  "threadDetailsItems",
  "threadDetailsOrder",
  "threadDetailsUsageEnabled",
  "toolCallVisibility",
  "wordWrap",
] as const satisfies ReadonlyArray<keyof ClientSettings>;

/** Each preference as stored text, or null when it is unset. */
const Preferences = Schema.Record(Schema.String, Schema.NullOr(Schema.String));
type Preferences = typeof Preferences.Type;

export const ProfilePreferences = Schema.Struct({
  /** The profile whose preferences are live, or null while the window shows every profile. */
  shown: Schema.NullOr(Schema.String),
  saved: Schema.Record(Schema.String, Preferences),
  /** The live values when the window began to show every profile. */
  baseline: Schema.NullOr(Preferences),
});
export type ProfilePreferences = typeof ProfilePreferences.Type;

/**
 * Saves the live preferences for the profile being left and returns those to show for `target`. A
 * profile shown for the first time starts from the current ones. Changes made while every profile
 * was shown go to all of them, as they do for settings kept by each profile's backend.
 */
export function switchProfilePreferences(
  state: ProfilePreferences,
  live: Preferences,
  target: string | null,
): { readonly state: ProfilePreferences; readonly live: Preferences } {
  if (state.shown === target) return { state, live };
  const saved: Record<string, Preferences> = { ...state.saved };
  const { baseline } = state;
  if (state.shown !== null) {
    saved[state.shown] = live;
  } else if (baseline !== null) {
    const changed = Object.fromEntries(
      Object.entries(live).filter(([key, value]) => (baseline[key] ?? null) !== value),
    );
    for (const [profile, own] of Object.entries(saved)) saved[profile] = { ...own, ...changed };
  }
  return target === null
    ? { state: { shown: null, saved, baseline: live }, live }
    : {
        state: { shown: target, saved, baseline: null },
        live: { ...live, ...saved[target] },
      };
}

const PROFILE_PREFERENCES_STORAGE_KEY = "t3code:profile-preferences:v1";
const decodeState = Schema.decodeUnknownOption(Schema.fromJsonString(ProfilePreferences));
const decodeClientSettings = Schema.decodeUnknownOption(ClientSettingsSchema);

function readState(): ProfilePreferences {
  return Option.getOrElse(
    decodeState(window.localStorage.getItem(PROFILE_PREFERENCES_STORAGE_KEY)),
    () => ({ shown: null, saved: {}, baseline: null }),
  );
}

function readLive(): Preferences {
  const settings = getClientSettings();
  return Object.fromEntries([
    ...STORAGE_KEYS.map((key) => [key, window.localStorage.getItem(key)] as const),
    ...CLIENT_KEYS.map((key) => [key, JSON.stringify(settings[key]) ?? null] as const),
  ]);
}

function applyLive(previous: Preferences, next: Preferences): void {
  const changed = (key: string) => key in next && next[key] !== previous[key];
  for (const key of STORAGE_KEYS.filter(changed)) {
    const newValue = next[key] ?? null;
    if (newValue === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, newValue);
    // The browser tells only the other windows; the stores in this one listen for the same event.
    window.dispatchEvent(new StorageEvent("storage", { key, newValue }));
  }
  refreshTheme();

  const patch: Record<string, unknown> = {};
  for (const key of CLIENT_KEYS.filter(changed)) {
    const stored = next[key];
    const decoded =
      stored == null
        ? Option.some(DEFAULT_CLIENT_SETTINGS)
        : decodeClientSettings({ [key]: JSON.parse(stored) });
    if (Option.isSome(decoded)) patch[key] = decoded.value[key];
  }
  if (Object.keys(patch).length > 0) void updateClientSettings(patch as ClientSettingsPatch);
}

let queue: Promise<void> = Promise.resolve();

/** Makes `profile`'s own preferences live. Null means the window shows every profile. */
export function showProfilePreferences(profile: string | null): void {
  queue = queue.then(async () => {
    try {
      await ensureClientSettingsHydrated();
    } catch {
      // Unread settings look like defaults, and saving those would replace the profile's own.
      return;
    }
    const state = readState();
    if (state.shown === profile) return;
    const live = readLive();
    const next = switchProfilePreferences(state, live, profile);
    window.localStorage.setItem(PROFILE_PREFERENCES_STORAGE_KEY, JSON.stringify(next.state));
    applyLive(live, next.live);
  });
}
