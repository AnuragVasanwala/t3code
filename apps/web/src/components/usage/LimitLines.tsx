import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { LimitPace, LimitPoolWindow } from "@t3tools/shared/usageLimits";
import { usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { msg, useGT, useMessages } from "gt-react";
import { RotateCwIcon, TrendingUpIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { limitReading, limitValueColor } from "../chat/ThreadDetailsUsage";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const PACE_LABEL: Record<LimitPace, string> = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
};

/** One limit as numbers and words, for a row or a chip. */
export function useLimitReading() {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const gt = useGT();
  const m = useMessages();
  return (window: ServerProviderUsageWindow | LimitPoolWindow, now: number) => {
    const reading = limitReading(window, now, showUsed);
    const { displayed, left, pace, timeLeft, next } = reading;
    const resetsAt = "members" in window ? next?.member.window.resetsAt : window.resetsAt;
    const resetMs = resetsAt ? Date.parse(resetsAt) - now : Number.NaN;
    const resetsIn = resetMs > 0 ? formatDuration(resetMs, m) : null;
    const amount = showUsed ? gt`${{ used: displayed }}% used` : gt`${{ left }}% left`;
    const details = [
      `${window.label}: ${amount}`,
      resetsAt && resetsIn
        ? gt`Resets in ${{ duration: resetsIn }} · ${{ time: formatUpcomingTimestamp(resetsAt, timestampFormat, now, undefined, m) }}`
        : null,
      pace && timeLeft !== null
        ? `${m(PACE_LABEL[pace])} · ${gt`${{ timeLeft }}% of the window left`}`
        : null,
    ].filter((detail) => detail !== null);
    return {
      ...reading,
      amount,
      resetsIn,
      details,
      tick: timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed),
    };
  };
}

type LimitWindow = ServerProviderUsageWindow | LimitPoolWindow;

const GRID = "grid grid-cols-[fit-content(55%)_minmax(1.5rem,1fr)_auto_auto] gap-x-2 text-xs";
const ROW = "col-span-4 grid h-6 grid-cols-subgrid items-center";
// The summary leaves out the reset time: with it, a sidebar row has no room left for the name.
const SUMMARY_GRID = "grid grid-cols-[fit-content(50%)_minmax(1.5rem,1fr)_auto] gap-x-2 text-xs";
const SUMMARY_ROW = "col-span-3 grid h-6 grid-cols-subgrid items-center";

/** Every limit of one account: what is left, where even spending would be, and when it resets. */
export function LimitLines({
  windows,
  now,
}: {
  readonly windows: ReadonlyArray<LimitWindow>;
  readonly now: number;
}) {
  const read = useLimitReading();
  return (
    <ul className={GRID}>
      {windows.map((window) => {
        const reading = read(window, now);
        const { details } = reading;
        return (
          <li key={`${window.kind}:${window.id}`} className="contents">
            <SharedTooltipTrigger
              render={
                <div
                  role="group"
                  aria-label={details.join(". ")}
                  tabIndex={0}
                  className={cn(
                    ROW,
                    "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  )}
                />
              }
              label={
                <div className="flex flex-col gap-0.5">
                  {details.map((detail, index) => (
                    <span
                      key={detail}
                      className={index === 0 ? "text-foreground" : "text-muted-foreground"}
                    >
                      {detail}
                    </span>
                  ))}
                </div>
              }
            >
              <LimitCells reading={reading} label={window.label} />
            </SharedTooltipTrigger>
          </li>
        );
      })}
    </ul>
  );
}

/** One limit per provider, without tooltips or reset times, so a narrow button can hold it. */
export function LimitSummary({
  rows,
  now,
}: {
  readonly rows: ReadonlyArray<{
    readonly key: string;
    readonly icon: ReactNode;
    readonly name: string;
    readonly label: string;
    readonly window: LimitWindow;
  }>;
  readonly now: number;
}) {
  const read = useLimitReading();
  return (
    <span className={SUMMARY_GRID}>
      {rows.map(({ key, icon, name, label, window }) => {
        const reading = read(window, now);
        return (
          <span key={key} className={SUMMARY_ROW}>
            <span className="sr-only">{[name, ...reading.details].join(". ")}</span>
            <LimitCells reading={reading} icon={icon} label={label} summary />
          </span>
        );
      })}
    </span>
  );
}

function LimitCells({
  reading: { displayed, amount, tone, ahead, tick, resetsIn },
  icon,
  label,
  summary = false,
}: {
  readonly reading: ReturnType<ReturnType<typeof useLimitReading>>;
  readonly icon?: ReactNode;
  readonly label: string;
  readonly summary?: boolean;
}) {
  return (
    <>
      <span
        aria-hidden
        className={cn(
          "flex min-w-0 items-center gap-1.5",
          summary ? "text-sidebar-foreground" : "text-muted-foreground",
        )}
      >
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <span
        aria-hidden
        className="relative h-1 rounded-full bg-muted-foreground/25 forced-colors:outline"
      >
        <span
          className={cn(
            "absolute inset-y-0 start-0 rounded-full forced-colors:bg-[Highlight]",
            tone === "error" ? "bg-error" : tone === "warning" ? "bg-warning" : "bg-foreground/75",
          )}
          style={{ width: displayed > 0 ? `max(${displayed}%, 4px)` : 0 }}
        />
        {tick !== null ? (
          <span
            className="absolute -top-0.5 h-2 w-px -translate-x-1/2 bg-foreground"
            style={{ insetInlineStart: `clamp(0.5px, ${tick}%, calc(100% - 0.5px))` }}
          />
        ) : null}
      </span>
      <span
        aria-hidden
        className={cn(
          "inline-flex items-center justify-end gap-0.5 font-medium whitespace-nowrap tabular-nums",
          limitValueColor(tone),
        )}
      >
        {tone === "error" ? (
          <TriangleAlertIcon className="size-3" />
        ) : ahead ? (
          <TrendingUpIcon className="size-3" />
        ) : null}
        {amount}
      </span>
      {summary ? null : (
        <span
          aria-hidden
          className="inline-flex items-center justify-end gap-1 whitespace-nowrap text-muted-foreground tabular-nums"
        >
          {resetsIn ? (
            <>
              <RotateCwIcon className="size-2.5" />
              {resetsIn}
            </>
          ) : null}
        </span>
      )}
    </>
  );
}
