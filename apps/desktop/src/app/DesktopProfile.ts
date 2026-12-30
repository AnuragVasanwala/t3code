import {
  DesktopProfileRecordSchema,
  desktopProfileNameFromLabel,
  type DesktopProfileInput,
  type DesktopProfileRecord,
} from "@t3tools/contracts/ipc";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { JoinPath } from "./DesktopStatePaths.ts";

/**
 * Profiles run side by side in one app: the profile with the usual data folder on the primary
 * backend, every other profile on its own local backend. The list lives next to the Electron
 * profile so every launch reads the same one.
 */
export function profileRegistryPath(input: {
  readonly appDataDirectory: string;
  readonly isDevelopment: boolean;
  readonly joinPath: JoinPath;
}): string {
  const base = input.isDevelopment ? "t3code-dev" : "t3code-v2";
  return input.joinPath(input.appDataDirectory, `${base}-profiles.json`);
}

const decodeRegistry = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ profiles: Schema.Array(DesktopProfileRecordSchema) })),
);

/** A missing file is an empty list; None means unreadable, so a hand edit is never overwritten. */
export function parseProfileRegistry(
  text: string | undefined,
): Option.Option<ReadonlyArray<DesktopProfileRecord>> {
  if (text === undefined) return Option.some([]);
  return Option.map(decodeRegistry(text), (registry) => registry.profiles);
}

export function serializeProfileRegistry(profiles: ReadonlyArray<DesktopProfileRecord>): string {
  return `${JSON.stringify({ profiles }, null, 2)}\n`;
}

export const readProfileRegistry = Effect.fn("DesktopProfile.readProfileRegistry")(function* (
  path: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const text = yield* fileSystem.readFileString(path).pipe(Effect.option);
  return parseProfileRegistry(Option.getOrUndefined(text));
});

export const writeProfileRegistry = Effect.fn("DesktopProfile.writeProfileRegistry")(function* (
  path: string,
  profiles: ReadonlyArray<DesktopProfileRecord>,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const temporary = `${path}.tmp`;
  yield* fileSystem.writeFileString(temporary, serializeProfileRegistry(profiles));
  yield* fileSystem.rename(temporary, path);
});

export function primaryProfile(
  profiles: ReadonlyArray<DesktopProfileRecord>,
): DesktopProfileRecord | undefined {
  return profiles.find((profile) => profile.data === "default");
}

/** Where a profile keeps each folder it does not share. */
function ownFolders(input: {
  readonly name: string;
  readonly baseDir: string;
  readonly homeDirectory: string;
  readonly joinPath: JoinPath;
}) {
  return {
    // Beside the primary T3 home, so a dev or test home keeps its profiles beside it too.
    data: `${input.baseDir}-${input.name}`,
    // The literal CLAUDE_CONFIG_DIR also names Claude's macOS Keychain login.
    claude: input.joinPath(input.homeDirectory, `.claude-${input.name}`),
    codex: input.joinPath(input.homeDirectory, `.codex-${input.name}`),
  };
}

export interface ProfileBackendEnvironment {
  /** The profile's T3 home; undefined for the profile on the primary backend. */
  readonly t3Home: string | undefined;
  /** Overrides for the backend's environment. Undefined removes an inherited variable. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Folders to create first: Codex refuses a CODEX_HOME that does not exist. */
  readonly directories: ReadonlyArray<string>;
}

/** The homes a profile's backend runs with; its agents and terminals inherit them. */
export function profileBackendEnvironment(input: {
  readonly profile: DesktopProfileRecord;
  readonly baseDir: string;
  readonly homeDirectory: string;
  readonly joinPath: JoinPath;
}): ProfileBackendEnvironment {
  const own = ownFolders({ name: input.profile.name, ...input });
  const t3Home = input.profile.data === "own" ? own.data : undefined;
  const claude = input.profile.claude === "own" ? own.claude : undefined;
  const codex = input.profile.codex === "own" ? own.codex : undefined;
  return {
    t3Home,
    env: {
      // Otherwise every profile's backend goes by the computer's name.
      T3CODE_ENVIRONMENT_LABEL: input.profile.label,
      ...(t3Home === undefined ? {} : { T3CODE_HOME: t3Home }),
      CLAUDE_CONFIG_DIR: claude,
      CODEX_HOME: codex,
    },
    directories: [t3Home, codex].filter((directory) => directory !== undefined),
  };
}

/** What a profile backend runs with; a change restarts it. Name and color do not. */
export function profileBackendSignature(profile: DesktopProfileRecord): string {
  return [profile.data, profile.claude, profile.codex].join("|");
}

export class DesktopProfileInputError extends Schema.TaggedError<DesktopProfileInputError>()(
  "DesktopProfileInputError",
  { reason: Schema.Literals(["missing-name", "duplicate-name", "default-data-taken", "unknown"]) },
) {
  override get message(): string {
    switch (this.reason) {
      case "missing-name":
        return "Give the profile a name with at least one letter or digit.";
      case "duplicate-name":
        return "A profile with this name already exists.";
      case "default-data-taken":
        return "Another profile already uses the usual data folder.";
      case "unknown":
        return "This profile no longer exists.";
    }
  }
}

/** Adds a profile (no `name`) or updates one. A profile's name never changes once added. */
export const saveProfile = Effect.fn("DesktopProfile.saveProfile")(function* (
  profiles: ReadonlyArray<DesktopProfileRecord>,
  input: DesktopProfileInput,
) {
  const label = input.label.trim();
  const name = input.name ?? desktopProfileNameFromLabel(label);
  if (name === "" || label === "") {
    return yield* new DesktopProfileInputError({ reason: "missing-name" });
  }
  const existing = profiles.find((profile) => profile.name === name);
  if (input.name === undefined && existing !== undefined) {
    return yield* new DesktopProfileInputError({ reason: "duplicate-name" });
  }
  if (input.name !== undefined && existing === undefined) {
    return yield* new DesktopProfileInputError({ reason: "unknown" });
  }
  if (
    input.data === "default" &&
    profiles.some((profile) => profile.name !== name && profile.data === "default")
  ) {
    return yield* new DesktopProfileInputError({ reason: "default-data-taken" });
  }
  const record: DesktopProfileRecord = {
    name,
    label,
    color: input.color,
    ...(input.icon === undefined ? {} : { icon: input.icon }),
    data: input.data,
    claude: input.claude,
    codex: input.codex,
  };
  return existing === undefined
    ? [...profiles, record]
    : profiles.map((profile) => (profile.name === name ? record : profile));
});
