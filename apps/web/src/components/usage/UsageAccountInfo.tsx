import { useAtomValue } from "@effect/atom-react";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { LimitAccount, LimitPoolWindow } from "@t3tools/shared/usageLimits";
import { T, useGT } from "gt-react";
import { UserRoundIcon } from "lucide-react";

import { useQuietThreadProjection } from "../../state/entities";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { providerClients } from "../settings/providerDriverMeta";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

type UsageAccount = Pick<LimitAccount, "key" | "driver" | "displayName" | "email" | "plan"> &
  Partial<Pick<LimitAccount, "environments" | "sourceLabel">>;

export const providerUsageAccount = (provider: ServerProvider): UsageAccount => ({
  key: provider.instanceId,
  driver: provider.driver,
  displayName: provider.displayName?.trim() || null,
  email: provider.auth.email,
  plan: provider.auth.label,
});

/** The accounts behind pooled limits, each once. */
export const limitWindowAccounts = (
  windows: ReadonlyArray<LimitPoolWindow>,
): ReadonlyArray<LimitAccount> => [
  ...new Map(
    windows.flatMap(({ columns }) => columns.map(({ account }) => [account.key, account])),
  ).values(),
];

/** Which sign-in the limits beside it belong to. The email stays hidden until this is clicked. */
export function UsageAccountInfo({
  accounts,
  className,
}: {
  readonly accounts: ReadonlyArray<UsageAccount>;
  readonly className?: string;
}) {
  const gt = useGT();
  const [first] = accounts;
  if (!first) return null;
  const nameOf = (account: UsageAccount) =>
    providerClients.get(account.driver)?.label ?? String(account.driver);
  const label = gt`${{ provider: nameOf(first) }} account`;
  return (
    <Popover>
      <SharedTooltipTrigger
        render={
          <PopoverTrigger
            render={
              <Button
                size="icon-micro"
                variant="ghost-muted"
                aria-label={label}
                className={className}
              />
            }
          />
        }
        label={gt`Show the signed-in account`}
      >
        <UserRoundIcon className="size-3.5" aria-hidden />
      </SharedTooltipTrigger>
      <PopoverPopup side="bottom" align="start" padding="compact" aria-label={label}>
        <div className="flex max-w-72 flex-col gap-2.5 text-xs">
          {accounts.map((account) => {
            const signedIn = account.environments?.map((environment) => environment.label);
            const where = signedIn?.length ? signedIn.join(", ") : account.sourceLabel;
            const name = account.displayName ?? nameOf(account);
            return (
              <section key={account.key} className="flex flex-col gap-1">
                <h3 className="font-medium text-foreground">{name}</h3>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-muted-foreground">
                  <dt>
                    <T context="the account's email address">Email</T>
                  </dt>
                  <dd className={account.email ? "wrap-anywhere text-foreground select-text" : ""}>
                    {account.email ?? <T>Not reported by the provider</T>}
                  </dd>
                  {account.plan ? (
                    <>
                      <dt>
                        <T context="subscription plan">Plan</T>
                      </dt>
                      <dd className="text-foreground">{account.plan}</dd>
                    </>
                  ) : null}
                  {where ? (
                    <>
                      <dt>
                        {signedIn?.length ? (
                          <T>Signed in</T>
                        ) : (
                          <T context="signed in through a source">Via</T>
                        )}
                      </dt>
                      <dd className="text-foreground">{where}</dd>
                    </>
                  ) : null}
                </dl>
              </section>
            );
          })}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** The account of the sign-in one run used, which the thread may have switched away from since. */
export function RunUsageAccountInfo({
  threadRef,
  runId,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly runId: RunId;
}) {
  const instanceId = useQuietThreadProjection(threadRef)?.projection.runs.find(
    ({ id }) => id === runId,
  )?.providerInstanceId;
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(threadRef.environmentId)) ??
    EMPTY_SERVER_PROVIDERS;
  const provider = providers.find((candidate) => candidate.instanceId === instanceId);
  return provider ? <UsageAccountInfo accounts={[providerUsageAccount(provider)]} /> : null;
}
