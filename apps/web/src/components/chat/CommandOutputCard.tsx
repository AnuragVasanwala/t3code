import type {
  ProviderCommandContext,
  ProviderCommandOutput,
  ProviderCommandUsage,
} from "@t3tools/contracts/providerCommandOutput";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ChevronRightIcon, SquareTerminalIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { LimitLines } from "../usage/LimitLines";

/** Where the app does what a command does in the provider's terminal. */
const APP_PAGES = {
  config: "/settings/general",
  login: "/settings/providers",
  logout: "/settings/providers",
  mcp: "/settings/tools",
  plugin: "/settings/tools",
  settings: "/settings/general",
  status: "/settings/providers",
  theme: "/settings/appearance",
} as const;

/** Shows the output of a provider's own slash command as a card; `children` is its plain text. */
export function CommandOutputCard({
  output,
  account,
  children,
}: {
  readonly output: ProviderCommandOutput;
  /** Says whose limits a usage report shows. */
  readonly account?: ReactNode;
  readonly children: ReactNode;
}) {
  const report = output.usage ? (
    <UsageReport usage={output.usage} />
  ) : output.context ? (
    <ContextReport context={output.context} />
  ) : null;
  return (
    <div className="my-1 max-w-2xl overflow-hidden rounded-xl border border-border bg-card text-sm">
      <div className="flex items-center gap-2 border-b border-border/65 px-4 py-2 text-xs">
        <SquareTerminalIcon className="size-3.5 text-muted-foreground" aria-hidden />
        <span className="font-mono font-medium">/{output.command}</span>
        {output.usage ? account : null}
      </div>
      <div className="flex flex-col gap-4 px-4 py-3">
        {output.unavailable ? (
          <UnavailableCommand command={output.command} />
        ) : (
          (report ?? children)
        )}
        {report ? (
          <Details
            title={output.usage ? <T>What contributed, and the full text</T> : <T>Full text</T>}
          >
            {children}
          </Details>
        ) : null}
      </div>
    </div>
  );
}

function UnavailableCommand({ command }: { readonly command: string }) {
  const page = Object.entries(APP_PAGES).find(([name]) => name === command)?.[1];
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-muted-foreground">
        <T>This command only works in the provider's own terminal app.</T>
      </p>
      {page ? (
        <Button size="xs" variant="outline" render={<Link to={page} />}>
          <T>Open the matching settings</T>
        </Button>
      ) : null}
    </div>
  );
}

function Details({
  title,
  value,
  children,
}: {
  readonly title: ReactNode;
  readonly value?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="group/details flex w-full items-center gap-1.5 rounded-sm text-start text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 shrink-0 transition-transform group-aria-expanded/details:rotate-90 motion-reduce:transition-none"
        />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {value}
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="ps-5 pt-2">{children}</div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function Stat({ label, value }: { readonly label: ReactNode; readonly value: string }) {
  return (
    <div className="min-w-24">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-base font-medium">{value}</dd>
    </div>
  );
}

function UsageReport({ usage }: { readonly usage: ProviderCommandUsage }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const money = (amount: number, currency = "USD") =>
    new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount);
  const tokens = (value: number) => formatContextWindowTokens(value, locale);
  const windows = (usage.limits ?? []).map((limit, index): ServerProviderUsageWindow => {
    const session = limit.kind === "session";
    return {
      id: `${index}:${limit.kind}`,
      kind: session ? "session" : "weekly",
      label: session
        ? gt`This session`
        : limit.scope
          ? gt`This week, ${{ scope: limit.scope }}`
          : gt`This week, all models`,
      usedPercent: Math.min(100, limit.usedPercent),
      ...(limit.resetsAt === null ? {} : { resetsAt: limit.resetsAt }),
      windowDurationMins: session ? 5 * 60 : 7 * 24 * 60,
    };
  });
  const outdated = windows.some(({ resetsAt }) => resetsAt && Date.parse(resetsAt) <= now);
  const extra = usage.extraUsage;
  return (
    <>
      {windows.length > 0 ? (
        <div className="flex flex-col gap-1">
          <LimitLines windows={windows} now={now} />
          {outdated ? (
            <p className="text-xs text-muted-foreground">
              <T>Some of these limits have reset since. Run the command again for current ones.</T>
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          <T>No subscription limits reported.</T>
        </p>
      )}
      <dl className="flex flex-wrap gap-x-8 gap-y-2">
        <Stat label={<T>Session at API prices</T>} value={money(usage.costUsd)} />
        <Stat label={<T>Model time</T>} value={formatDuration(usage.apiDurationMs, m)} />
        <Stat
          label={<T>Lines changed</T>}
          value={`+${usage.linesAdded.toLocaleString(locale)} −${usage.linesRemoved.toLocaleString(locale)}`}
        />
        {extra && ((extra.used ?? 0) > 0 || (extra.limit ?? 0) > 0) ? (
          <Stat
            label={<T>Extra usage this month</T>}
            value={
              extra.limit === null
                ? money(extra.used ?? 0, extra.currency)
                : `${money(extra.used ?? 0, extra.currency)} / ${money(extra.limit, extra.currency)}`
            }
          />
        ) : null}
      </dl>
      {usage.models.length > 0 ? (
        <table className="w-full text-xs">
          <thead className="text-muted-foreground">
            <tr className="border-b border-border/65 [&_th]:py-1 [&_th]:font-normal">
              <th className="text-start">
                <T>Model</T>
              </th>
              <th className="text-end">
                <T context="tokens sent to the model">Input</T>
              </th>
              <th className="text-end">
                <T context="tokens read from the prompt cache">Cached</T>
              </th>
              <th className="text-end">
                <T context="tokens the model wrote">Output</T>
              </th>
              <th className="text-end">
                <T>Cost</T>
              </th>
            </tr>
          </thead>
          <tbody>
            {usage.models.map((entry) => (
              <tr
                key={entry.model}
                className="tabular-nums [&_td]:py-1 [&_td:not(:first-child)]:text-end"
              >
                <td className="truncate">{entry.model}</td>
                <td>{tokens(entry.inputTokens)}</td>
                <td>{tokens(entry.cachedInputTokens)}</td>
                <td>{tokens(entry.outputTokens)}</td>
                <td>{money(entry.costUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  );
}

function ContextReport({ context }: { readonly context: ProviderCommandContext }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const tokens = (value: number) => formatContextWindowTokens(value, locale);
  const percent = (value: number, of: number) => (of > 0 ? Math.round((value / of) * 100) : 0);
  const of = (kind: ProviderCommandContext["categories"][number]["kind"]) =>
    context.categories.filter((category) => category.kind === kind);
  const sum = (kind: ProviderCommandContext["categories"][number]["kind"]) =>
    of(kind).reduce((total, category) => total + category.tokens, 0);
  const used = of("used").toSorted((left, right) => right.tokens - left.tokens);
  const largest = used[0]?.tokens ?? 0;
  const buffer = sum("buffer");
  const deferred = sum("deferred");
  const groupTitle = {
    mcp: gt`MCP tools by server`,
    memory: gt`Memory files`,
    agents: gt`Agents`,
    skills: gt`Skills`,
  } as const;
  return (
    <>
      <div>
        <p>
          <span className="text-base font-medium">
            {gt`${{ used: tokens(context.usedTokens) }} of ${{ max: tokens(context.maxTokens) }} tokens`}
          </span>{" "}
          <span className="text-muted-foreground">
            {gt`${{ percent: percent(context.usedTokens, context.maxTokens) }}% used`} ·{" "}
            {context.model}
          </span>
        </p>
        <div
          role="img"
          aria-label={gt`${{ percent: percent(context.usedTokens, context.maxTokens) }}% used`}
          className="relative mt-2 h-2 rounded-full bg-muted forced-colors:outline"
        >
          <span
            className="absolute inset-y-0 start-0 rounded-full bg-primary forced-colors:bg-[Highlight]"
            style={{ width: `${Math.min(100, (context.usedTokens / context.maxTokens) * 100)}%` }}
          />
          {buffer > 0 ? (
            <span
              aria-hidden
              className="absolute -inset-y-0.5 w-px bg-foreground"
              style={{ insetInlineEnd: `${percent(buffer, context.maxTokens)}%` }}
            />
          ) : null}
        </div>
        {buffer > 0 ? (
          <p className="mt-1.5 text-xs text-muted-foreground">
            {gt`The line marks where the thread compacts itself, ${{ tokens: tokens(buffer) }} tokens before the end.`}
          </p>
        ) : null}
      </div>
      <ul className="grid grid-cols-[auto_minmax(3rem,1fr)_auto_auto] gap-x-3 gap-y-1.5 text-xs">
        {used.map((category) => (
          <li key={category.name} className="col-span-4 grid grid-cols-subgrid items-center">
            <span className="text-muted-foreground">{category.name}</span>
            <span className="h-1.5">
              <span
                className="block h-full rounded-e-sm bg-primary forced-colors:bg-[Highlight]"
                style={{
                  width: largest > 0 ? `max(${(category.tokens / largest) * 100}%, 2px)` : 0,
                }}
              />
            </span>
            <span className="text-end font-medium tabular-nums">{tokens(category.tokens)}</span>
            <span className="text-end text-muted-foreground tabular-nums">
              {percent(category.tokens, context.usedTokens)}%
            </span>
          </li>
        ))}
      </ul>
      {deferred > 0 ? (
        <p className="text-xs text-muted-foreground">
          {gt`${{ tokens: tokens(deferred) }} tokens of tool definitions load only when needed and are not counted above.`}
        </p>
      ) : null}
      {context.groups.length > 0 ? (
        <div className="flex flex-col gap-2">
          {context.groups.map((group) => (
            <Details
              key={group.kind}
              title={`${groupTitle[group.kind]} (${group.count.toLocaleString(locale)})`}
              value={<span className="tabular-nums">{tokens(group.tokens)}</span>}
            >
              <ul className="flex flex-col gap-1 text-xs">
                {group.items.map((item) => (
                  <li key={item.name} className="flex justify-between gap-3">
                    <span className="min-w-0 wrap-anywhere text-muted-foreground">{item.name}</span>
                    <span className="tabular-nums">{tokens(item.tokens)}</span>
                  </li>
                ))}
              </ul>
            </Details>
          ))}
        </div>
      ) : null}
    </>
  );
}
