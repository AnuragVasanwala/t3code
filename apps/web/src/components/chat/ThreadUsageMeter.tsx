import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import { useAtomValue } from "@effect/atom-react";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { threadTokenTotals } from "@t3tools/client-runtime/state/thread-usage";
import type { LimitPoolWindow } from "@t3tools/shared/usageLimits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { GaugeIcon } from "lucide-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { threadProviderTurns } from "../../state/threadUsage";
import { providerClients } from "../settings/providerDriverMeta";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { headlineLimit } from "../usage/limitHeadline";
import { LimitLines, useLimitReading } from "../usage/LimitLines";
import {
  limitWindowAccounts,
  providerUsageAccount,
  UsageAccountInfo,
} from "../usage/UsageAccountInfo";
import { resolveThreadDetailsLimits } from "./ThreadDetailsUsage.logic";
import {
  limitValueColor,
  openUsageLimits,
  ThreadDetailsContext,
  type ThreadDetailsUsageInput,
  type UsageTone,
} from "./ThreadDetailsUsage";

const contextTone = (used: number): UsageTone =>
  used >= 90 ? "error" : used >= 80 ? "warning" : null;

/** The open thread's context window, tokens and provider limits, beside the composer's controls. */
export function ThreadUsageMeter({
  environmentId,
  threadId,
  providerInstanceId,
  model,
  sources,
  contextWindow,
  cwd,
}: ThreadDetailsUsageInput & {
  readonly environmentId: EnvironmentId;
  /** Null for a draft, which has not used anything yet. */
  readonly threadId: ThreadId | null;
  readonly cwd: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const read = useLimitReading();
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const providers = resolveProvidersForCwd(
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS,
    cwd,
  );
  const provider = providers.find((entry) => entry.instanceId === providerInstanceId);
  const resolved = resolveThreadDetailsLimits(providerInstanceId, model, providers, sources, now);
  const notice = resolved?.kind === "instance" ? limitsNotice(resolved.limits, m) : null;
  const windows: ReadonlyArray<ServerProviderUsageWindow | LimitPoolWindow> =
    resolved === null || notice !== null
      ? []
      : resolved.kind === "pool"
        ? resolved.windows
        : resolved.limits.windows;
  const accounts =
    resolved?.kind === "pool"
      ? limitWindowAccounts(resolved.windows)
      : provider
        ? [providerUsageAccount(provider)]
        : [];
  const tightest = provider ? headlineLimit(provider.driver, windows) : null;
  const limit = tightest && read(tightest, now);
  const used =
    contextWindow?.usedPercentage == null
      ? null
      : Math.round(Math.max(0, Math.min(100, contextWindow.usedPercentage)));
  if (threadId === null && limit === null) return null;

  const context =
    contextWindow === null
      ? null
      : used === null
        ? formatContextWindowTokens(contextWindow.usedTokens, locale)
        : `${used}%`;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            aria-label={[
              gt`Thread usage`,
              context === null ? null : gt`Context: ${{ context }} used`,
              ...(limit?.details ?? []),
            ]
              .filter(Boolean)
              .join(". ")}
          />
        }
      >
        <span className="inline-flex items-center gap-2 tabular-nums">
          {context === null && limit === null ? (
            <GaugeIcon className="size-3.5" aria-hidden />
          ) : null}
          {context === null ? null : (
            <span className="inline-flex items-center gap-1">
              <ContextRing used={used} />
              <span
                className={cn(
                  used !== null && contextTone(used) && limitValueColor(contextTone(used)),
                )}
              >
                {context}
              </span>
            </span>
          )}
          {limit === null ? null : (
            <span className="inline-flex items-center gap-1">
              <GaugeIcon className="size-3.5" aria-hidden />
              <span className={cn(limit.tone && limitValueColor(limit.tone))}>
                {limit.displayed}%
              </span>
            </span>
          )}
        </span>
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" padding="none" className="w-80">
        <div className="flex flex-col py-1">
          {contextWindow ? <ThreadDetailsContext usage={contextWindow} /> : null}
          {threadId === null ? null : (
            <ThreadTokens environmentId={environmentId} threadId={threadId} />
          )}
          {windows.length > 0 || notice ? (
            <section className="border-t border-border/65 px-4.5 pt-2.5 pb-2.5 first:border-t-0">
              <div className="mb-1 flex items-center gap-1">
                <h3 className="text-xs font-medium">
                  {provider ? (
                    gt`${{ provider: providerClients.get(provider.driver)?.label ?? provider.driver }} limits`
                  ) : (
                    <T>Usage limits</T>
                  )}
                </h3>
                <UsageAccountInfo accounts={accounts} />
              </div>
              {notice ? <p className="text-xs text-muted-foreground">{notice}</p> : null}
              <LimitLines windows={windows} now={now} />
            </section>
          ) : null}
          <div className="border-t border-border/65 px-4.5 pt-2 pb-1.5">
            <Link
              to="/usage"
              onClick={openUsageLimits}
              className="rounded-sm text-xs text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <T>Open usage</T>
            </Link>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function ContextRing({ used }: { readonly used: number | null }) {
  const tone = used === null ? null : contextTone(used);
  return (
    <svg viewBox="0 0 16 16" className="size-3.5 -rotate-90" aria-hidden>
      <circle
        cx="8"
        cy="8"
        r="6"
        fill="none"
        strokeWidth="2.5"
        className="stroke-muted-foreground/30"
      />
      {used === null || used === 0 ? null : (
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          strokeWidth="2.5"
          pathLength={100}
          strokeDasharray={`${used} 100`}
          className={
            tone === "error"
              ? "stroke-error"
              : tone === "warning"
                ? "stroke-warning"
                : "stroke-foreground/75"
          }
        />
      )}
    </svg>
  );
}

/** Loads when the popover opens: a long thread keeps only its recent turns in memory. */
function ThreadTokens({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const { data, error } = useEnvironmentQuery(
    threadProviderTurns({ environmentId, input: { threadId, fields: ["providerTurns"] } }),
  );
  if (data === null) {
    return error === null ? null : (
      <p className="px-4.5 py-2 text-xs text-muted-foreground">{error}</p>
    );
  }
  const counted = threadTokenTotals(data.providerTurns);
  // Commands such as `/usage` end a turn without spending any.
  const totals =
    counted && counted.inputTokens + counted.outputTokens + counted.otherTokens > 0
      ? counted
      : null;
  const tokens = (value: number) => formatContextWindowTokens(value, locale);
  const rows =
    totals === null
      ? []
      : [
          {
            label: gt({ context: "tokens sent to the model" })`Input`,
            value: tokens(totals.inputTokens),
            detail:
              totals.cachedInputTokens > 0 && totals.inputTokens > 0
                ? gt`${{ percent: Math.round((totals.cachedInputTokens / totals.inputTokens) * 100) }}% from cache`
                : null,
          },
          {
            label: gt({ context: "tokens the model wrote" })`Output`,
            value: tokens(totals.outputTokens),
            detail: null,
          },
          ...(totals.otherTokens > 0
            ? [
                {
                  label: gt`Subagents and compaction`,
                  value: tokens(totals.otherTokens),
                  detail: null,
                },
              ]
            : []),
        ];
  return (
    <section className="border-t border-border/65 px-4.5 pt-2.5 pb-2.5 text-xs first:border-t-0">
      <h3 className="mb-1 flex justify-between font-medium">
        <T>This thread</T>
        {totals === null ? null : (
          <span className="tabular-nums">
            {totals.complete ? "" : "≥ "}
            {gt`${{ tokens: tokens(totals.inputTokens + totals.outputTokens + totals.otherTokens) }} tokens`}
          </span>
        )}
      </h3>
      {totals === null ? (
        <p className="text-muted-foreground">
          <T>No tokens used yet. Each turn adds its tokens when it ends.</T>
        </p>
      ) : (
        <dl className="grid grid-cols-[1fr_auto_auto] gap-x-2 gap-y-1 text-muted-foreground">
          {rows.map(({ label, value, detail }) => (
            <div key={label} className="col-span-3 grid grid-cols-subgrid">
              <dt>{label}</dt>
              <dd className="text-end">{detail}</dd>
              <dd className="text-end text-foreground/80 tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
