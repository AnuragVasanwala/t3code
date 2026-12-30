import { assert, describe, it } from "@effect/vitest";
import { desktopProfileBackendId, type DesktopProfileRecord } from "@t3tools/contracts/ipc";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as DesktopProfile from "./DesktopProfile.ts";

const joinPath = (...segments: string[]) => segments.join("/");
const home = "/Users/alice";

const personal: DesktopProfileRecord = {
  name: "personal",
  label: "Personal",
  color: "green",
  data: "default",
  claude: "own",
  codex: "default",
};

const work: DesktopProfileRecord = {
  name: "work",
  label: "Work",
  color: "blue",
  data: "own",
  claude: "default",
  codex: "own",
};

describe("DesktopProfile", () => {
  it("runs the profile with the usual data on the primary backend and others beside it", () => {
    assert.strictEqual(DesktopProfile.primaryProfile([work, personal]), personal);
    assert.strictEqual(desktopProfileBackendId(personal), "primary");
    assert.strictEqual(desktopProfileBackendId(work), "profile:work");
  });

  it("gives a profile backend its own homes beside the primary T3 home", () => {
    assert.deepStrictEqual(
      DesktopProfile.profileBackendEnvironment({
        profile: work,
        baseDir: "/Users/alice/.t3",
        homeDirectory: home,
        joinPath,
      }),
      {
        t3Home: "/Users/alice/.t3-work",
        env: {
          T3CODE_ENVIRONMENT_LABEL: work.label,
          T3CODE_HOME: "/Users/alice/.t3-work",
          // The usual Claude login: the inherited variable is removed.
          CLAUDE_CONFIG_DIR: undefined,
          CODEX_HOME: "/Users/alice/.codex-work",
        },
        directories: ["/Users/alice/.t3-work", "/Users/alice/.codex-work"],
      },
    );
    assert.deepStrictEqual(
      DesktopProfile.profileBackendEnvironment({
        profile: personal,
        baseDir: "/Users/alice/.t3",
        homeDirectory: home,
        joinPath,
      }),
      {
        t3Home: undefined,
        env: {
          T3CODE_ENVIRONMENT_LABEL: personal.label,
          CLAUDE_CONFIG_DIR: "/Users/alice/.claude-personal",
          CODEX_HOME: undefined,
        },
        directories: [],
      },
    );
  });

  it("reads a missing list as empty and leaves an unreadable one alone", () => {
    assert.deepStrictEqual(DesktopProfile.parseProfileRegistry(undefined), Option.some([]));
    assert.isTrue(Option.isNone(DesktopProfile.parseProfileRegistry("{ not json")));
    assert.deepStrictEqual(
      DesktopProfile.parseProfileRegistry(DesktopProfile.serializeProfileRegistry([work])),
      Option.some([work]),
    );
  });

  it.effect("names a new profile after its label and lets one profile use the usual data", () =>
    Effect.gen(function* () {
      const added = yield* DesktopProfile.saveProfile([personal], {
        label: " Client A / X ",
        color: "orange",
        data: "own",
        claude: "own",
        codex: "own",
      });
      assert.strictEqual(added[1]?.name, "client-a-x");
      assert.strictEqual(added[1]?.label, "Client A / X");

      const duplicate = yield* DesktopProfile.saveProfile(added, {
        label: "client a x",
        color: "red",
        data: "own",
        claude: "own",
        codex: "own",
      }).pipe(Effect.flip);
      assert.strictEqual(duplicate.reason, "duplicate-name");

      const taken = yield* DesktopProfile.saveProfile(added, {
        name: "client-a-x",
        label: "Client A",
        color: "orange",
        data: "default",
        claude: "own",
        codex: "own",
      }).pipe(Effect.flip);
      assert.strictEqual(taken.reason, "default-data-taken");

      const renamed = yield* DesktopProfile.saveProfile(added, {
        name: "client-a-x",
        label: "Client A",
        color: "orange",
        icon: { kind: "emoji", emoji: "💼" },
        data: "own",
        claude: "own",
        codex: "own",
      });
      assert.deepStrictEqual(
        renamed.map((profile) => [profile.name, profile.label, profile.icon]),
        [
          ["personal", "Personal", undefined],
          ["client-a-x", "Client A", { kind: "emoji", emoji: "💼" }],
        ],
      );
    }),
  );

  it("restarts a profile backend only for changes it runs with", () => {
    const signature = DesktopProfile.profileBackendSignature(work);
    assert.strictEqual(
      DesktopProfile.profileBackendSignature({
        ...work,
        label: "Job",
        color: "red",
        icon: { kind: "emoji", emoji: "💼" },
      }),
      signature,
    );
    assert.notStrictEqual(
      DesktopProfile.profileBackendSignature({ ...work, claude: "own" }),
      signature,
    );
  });
});
