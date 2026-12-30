import { useAtomValue } from "@effect/atom-react";
import { minuteTick } from "@t3tools/client-runtime/clock";
import { environmentIdsKey, refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import { displayLimitWindows, type LimitPool } from "@t3tools/shared/usageLimits";
import { collectLimitNotices } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import {
  getLocalStorageItem,
  setLocalStorageItem,
  useLocalStorage,
} from "../../hooks/useLocalStorage";
import { useSidebarUsageLimitsShown } from "../../state/localIcons";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { openUsageLimits } from "../chat/ThreadDetailsUsage";
import { type ProfileView, useProfileView } from "../profiles/profileView";
import { providerClients } from "../settings/providerDriverMeta";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { headlineLimit, limitEntries } from "./limitHeadline";
import { LimitLines, LimitSummary } from "./LimitLines";
import { UsageAccountInfo } from "./UsageAccountInfo";

/** What is left of every connected provider's limits, and when each resets. */
export function SidebarUsageLimits() {
  return useSidebarUsageLimitsShown() ? (
    <LastHeight>
      <UsageLimitsOverview />
    </LastHeight>
  ) : null;
}

const HEIGHT_KEY = "t3code:sidebar-usage-limits-height:v1";
const LOAD_TIME_MS = 10_000;

/** Keeps the height from the last run while the limits load, so the list below does not jump. */
function LastHeight({ children }: { children: ReactNode }) {
  const content = useRef<HTMLDivElement>(null);
  const [minHeight, setMinHeight] = useState(
    () => getLocalStorageItem(HEIGHT_KEY, Schema.Number) ?? 0,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- saves the measured height when the page goes away, and stops holding it when no limits arrive
  useEffect(() => {
    const save = () =>
      setLocalStorageItem(HEIGHT_KEY, content.current?.offsetHeight ?? 0, Schema.Number);
    const loaded = setTimeout(() => setMinHeight(0), LOAD_TIME_MS);
    window.addEventListener("pagehide", save);
    return () => {
      clearTimeout(loaded);
      window.removeEventListener("pagehide", save);
    };
  }, []);
  return (
    <div style={{ minHeight }} onClickCapture={() => setMinHeight(0)}>
      <div ref={content} className="flow-root">
        {children}
      </div>
    </div>
  );
}

function UsageLimitsOverview() {
  const gt = useGT();
  const m = useMessages();
  const profiles = useProfileView();
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const [open, setOpen] = useLocalStorage(
    "t3code:sidebar-usage-limits-open:v1",
    false,
    Schema.Boolean,
  );
  const everyEnvironment = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const activeId = profiles.enabled ? (profiles.active?.environmentId ?? null) : null;
  const presentations = new Map(
    [...everyEnvironment].filter(([id]) => activeId === null || id === activeId),
  );
  const connected = environmentIdsKey(
    [...presentations].flatMap(([id, { connection, serverConfig }]) =>
      connection.phase === "connected" && serverConfig !== null ? [id] : [],
    ),
  );
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const refresh = useEffectEvent(() => {
    for (const [environmentId, presentation] of presentations) {
      if (presentation.connection.phase !== "connected") continue;
      void refreshUsageLimits(
        environmentId,
        () => refreshProviders({ environmentId, input: { limitsOnly: true, fresh: false } }),
        true,
      );
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the servers for fresh limits, which Codex reports only on request; refreshUsageLimits lets one through every five minutes
  useEffect(() => {
    if (!connected) return;
    const refreshVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    refreshVisible();
    return minuteTick.subscribe(refreshVisible);
  }, [connected]);

  const showsProfiles = profiles.enabled && activeId === null;
  const entries = limitEntries(presentations, showsProfiles ? profiles.views : [], now);
  const notices = collectLimitNotices(presentations, m);
  if (entries.length === 0 && notices.length === 0) return null;

  const profileName = (profile: ProfileView) =>
    profile.label ?? gt({ context: "the profile that runs without a name" })`Default`;
  const providerName = (pool: LimitPool) =>
    providerClients.get(pool.driver)?.label ?? String(pool.driver);
  const icon = (pool: LimitPool) => (
    <ProviderInstanceIcon
      driverKind={pool.driver}
      displayName={providerName(pool)}
      iconClassName="size-3.5"
    />
  );
  const summary = entries.flatMap(({ key, profile, pool }) => {
    const window = headlineLimit(pool.driver, displayLimitWindows(pool));
    return window === null
      ? []
      : [
          {
            key,
            icon: icon(pool),
            name: [providerName(pool), profile && profileName(profile)].filter(Boolean).join(", "),
            label: profile ? profileName(profile) : providerName(pool),
            window,
          },
        ];
  });
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mt-2">
      <CollapsibleTrigger className="group/limits flex w-full items-start gap-1.5 rounded-md px-1.5 py-0.5 text-start text-xs text-sidebar-foreground outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <span className="min-w-0 flex-1">
          {open || summary.length === 0 ? (
            <span className="flex h-6 items-center text-sidebar-muted-foreground">
              <T>Usage limits</T>
            </span>
          ) : (
            <LimitSummary rows={summary} now={now} />
          )}
        </span>
        <ChevronDownIcon
          aria-hidden
          className="my-1.25 size-3.5 shrink-0 text-sidebar-muted-foreground transition-transform group-aria-expanded/limits:rotate-180 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="flex flex-col gap-2 px-1.5 pt-0.5 pb-1 text-sidebar-foreground">
          {entries.map(({ key, profile, pool }) => {
            // "ChatGPT Plus Subscription" does not fit a sidebar row; the account popover has it in full.
            const plan =
              pool.accounts.length === 1
                ? pool.accounts[0]?.plan?.replace(/\s+subscription$/i, "")
                : undefined;
            return (
              <section key={key}>
                <div className="flex h-5 min-w-0 items-center gap-1">
                  <h3 className="flex min-w-0 items-center gap-1.5 text-xs font-medium">
                    {icon(pool)}
                    <span className="max-w-[60%] shrink-0 truncate">{providerName(pool)}</span>
                    <span className="truncate font-normal text-sidebar-muted-foreground">
                      {[profile && profileName(profile), plan].filter(Boolean).join(" · ")}
                    </span>
                  </h3>
                  <UsageAccountInfo accounts={pool.accounts} />
                </div>
                <LimitLines windows={displayLimitWindows(pool)} now={now} />
              </section>
            );
          })}
          {notices.map((notice) => (
            <p key={notice} className="text-xs text-sidebar-muted-foreground">
              {notice}
            </p>
          ))}
          <Link
            to="/usage"
            onClick={openUsageLimits}
            className="flex min-h-6 items-center self-start rounded-sm text-xs text-sidebar-muted-foreground underline-offset-2 outline-none hover:text-sidebar-foreground hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <T>Open usage</T>
          </Link>
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
