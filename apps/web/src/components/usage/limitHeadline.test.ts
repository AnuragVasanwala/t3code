import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import type { ProfileView } from "../profiles/profileView";
import { headlineLimit, limitEntries } from "./limitHeadline";

const now = Date.parse("2026-09-03T12:00:00.000Z");
const claude = ProviderDriverKind.make("claudeAgent");

const provider = (email: string, usedPercent: number) =>
  ({
    instanceId: ProviderInstanceId.make("claudeAgent"),
    driver: claude,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated", email },
    usageLimits: {
      checkedAt: "2026-09-03T11:59:00.000Z",
      windows: [{ id: "seven_day", kind: "weekly", label: "Weekly", usedPercent }],
    },
  }) as unknown as ServerProvider;

const environment = (label: string, email: string, usedPercent: number) => ({
  entry: { target: { label } },
  serverConfig: { providers: [provider(email, usedPercent)] },
});

const profile = (name: string | null): ProfileView => ({
  name,
  label: name,
  color: undefined,
  icon: undefined,
  environmentId: EnvironmentId.make(name ?? "default"),
});

describe("limitEntries", () => {
  it("keeps each profile's login apart and shows a shared one once, under the named profile", () => {
    const entries = limitEntries(
      new Map([
        [EnvironmentId.make("default"), environment("Mac", "work@example.com", 20)],
        [EnvironmentId.make("work"), environment("Mac", "work@example.com", 20)],
        [EnvironmentId.make("personal"), environment("Mac", "me@example.com", 70)],
      ]),
      [profile(null), profile("work"), profile("personal")],
      now,
    );
    expect(
      entries.map(({ profile, pool }) => [profile?.name, pool.windows[0]?.remainingPercent]),
    ).toEqual([
      ["work", 80],
      ["personal", 30],
    ]);
  });
});

describe("headlineLimit", () => {
  it("ignores a single model's limit while a general one exists", () => {
    const weekly = { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 40 } as const;
    const model = { id: "seven_day_opus", kind: "weekly", label: "Opus", usedPercent: 95 } as const;
    expect(headlineLimit(claude, [weekly, model])).toBe(weekly);
    expect(headlineLimit(claude, [model])).toBe(model);
  });
});
