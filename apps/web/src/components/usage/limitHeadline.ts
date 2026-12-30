import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  collectLimitAccounts,
  collectLimitPools,
  type LimitPool,
  type LimitPoolWindow,
  type LimitPresentations,
  remainingPercent,
} from "@t3tools/shared/usageLimits";

import type { ProfileView } from "../profiles/profileView";

type Window = ServerProviderUsageWindow | LimitPoolWindow;

/** Whether a window stops all work with the provider, not only one model or paid extra usage. */
function isGeneral(driver: ServerProvider["driver"], window: Window): boolean {
  switch (driver) {
    case "claudeAgent":
      return !window.id.startsWith("seven_day_") && window.id !== "monthly_spend";
    case "antigravity":
      return !window.id.startsWith("3p-");
    default:
      return true;
  }
}

const remainingOf = (window: Window): number =>
  "members" in window ? window.remainingPercent : remainingPercent(window);

/** The window that runs out first, for places with room for one number per provider. */
export function headlineLimit<W extends Window>(
  driver: ServerProvider["driver"],
  windows: ReadonlyArray<W>,
): W | null {
  const general = windows.filter((window) => isGeneral(driver, window));
  return (general.length > 0 ? general : windows).reduce<W | null>(
    (tightest, window) =>
      tightest === null || remainingOf(window) < remainingOf(tightest) ? window : tightest,
    null,
  );
}

interface LimitEntry {
  readonly key: string;
  /** Set while the window shows several profiles, whose sign-ins cannot share limits. */
  readonly profile: ProfileView | null;
  readonly pool: LimitPool;
}

/**
 * Limits per provider, and per profile when several are shown. A login that profiles share appears
 * once, under a named one before the Default.
 */
export function limitEntries(
  presentations: LimitPresentations,
  profiles: ReadonlyArray<ProfileView>,
  now: number,
): ReadonlyArray<LimitEntry> {
  const left = new Set(collectLimitAccounts(presentations));
  const take = (profile: ProfileView | null) => {
    const accounts = [...left].filter(
      (account) =>
        profile === null ||
        account.environments.some(({ environmentId }) => environmentId === profile.environmentId),
    );
    for (const account of accounts) left.delete(account);
    return collectLimitPools(accounts, now)
      .filter((pool) => pool.windows.length > 0)
      .map((pool) => ({ key: `${profile?.environmentId ?? ""}:${pool.driver}`, profile, pool }));
  };
  return [
    ...profiles.filter(({ name }) => name !== null),
    ...profiles.filter(({ name }) => name === null),
    null,
  ].flatMap(take);
}
