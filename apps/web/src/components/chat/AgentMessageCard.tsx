import { useAtomValue } from "@effect/atom-react";
import {
  agentMessageDisplay,
  type AgentMessageDisplay,
  type AgentMessageItem,
  agentPartyDetails,
} from "@t3tools/client-runtime/agent-message";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  AgentMessageAnswerInput,
  AgentMessageAttribution,
  AgentMessageParty,
} from "@t3tools/contracts/agentMessages";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowUpRightIcon,
  CircleMinusIcon,
  HandIcon,
  HourglassIcon,
  InboxIcon,
  type LucideIcon,
  SendIcon,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { agentMessageAnswer } from "~/state/agentMessages";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { AgentIdButton } from "./AgentId";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

const LOOKS = {
  sent: { Icon: SendIcon, tone: "text-info" },
  limit: { Icon: HandIcon, tone: "text-warning" },
  review: { Icon: HourglassIcon, tone: "text-warning" },
  "not-sent": { Icon: CircleMinusIcon, tone: "text-icon-muted" },
} as const satisfies Record<
  AgentMessageDisplay["kind"],
  { readonly Icon: LucideIcon; readonly tone: string }
>;

/** A message this thread's agent wrote to another agent, and the user's say when it is held. */
export function SentAgentMessageCard(props: {
  readonly environmentId: EnvironmentId;
  readonly item: AgentMessageItem;
  readonly visibility: OrchestrationV2ProjectedTurnItem["visibility"];
  /** The message, drawn as other messages are. */
  readonly children: ReactNode;
}) {
  const m = useMessages();
  const { item } = props;
  const display = agentMessageDisplay(item, props.visibility, m);
  const { Icon, tone } = LOOKS[display.kind];
  return (
    <AgentMessageFrame
      kind={display.kind}
      title={display.title}
      icon={<Icon aria-hidden className={cn("size-4 shrink-0", tone)} />}
      party={item.to}
      count={display.kind === "sent" ? item : null}
      footer={
        display.detail === null ? null : (
          <HeldMessageAnswer environmentId={props.environmentId} item={item} display={display} />
        )
      }
    >
      {props.children}
    </AgentMessageFrame>
  );
}

/** A message another agent sent to this thread's agent. */
export function ReceivedAgentMessageCard(props: {
  readonly message: AgentMessageAttribution;
  readonly actions: ReactNode;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  return (
    <AgentMessageFrame
      kind="received"
      title={gt`Received from another agent`}
      icon={<InboxIcon aria-hidden className="size-4 shrink-0 text-success" />}
      party={props.message.from}
      count={props.message}
      actions={props.actions}
      footer={null}
    >
      {props.children}
    </AgentMessageFrame>
  );
}

function AgentMessageFrame(props: {
  readonly kind: AgentMessageDisplay["kind"] | "received";
  readonly title: string;
  readonly icon: ReactNode;
  readonly party: AgentMessageParty;
  readonly count: Pick<AgentMessageAttribution, "count" | "limit"> | null;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
  readonly footer: ReactNode;
}) {
  const gt = useGT();
  const { party, count } = props;
  return (
    <section
      aria-label={props.title}
      data-agent-message={props.kind}
      className="flex w-full min-w-0 flex-col rounded-xl border border-border/60 bg-card p-1"
    >
      <div className="flex min-h-9 min-w-0 items-center gap-2 px-2.5 pb-1">
        {props.icon}
        <h3 className="min-w-0 flex-1 text-sm font-medium text-foreground">{props.title}</h3>
        {count === null ? null : (
          <SharedTooltipTrigger
            render={<span className="shrink-0 text-xs tabular-nums text-muted-foreground" />}
            label={gt`Messages between these agents since you last wrote to them. The app asks you after ${{ limit: count.limit }}.`}
          >
            <T>
              <Var>{count.count}</Var> of <Var>{count.limit}</Var> without you
            </T>
          </SharedTooltipTrigger>
        )}
        {props.actions}
      </div>
      <div className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-background p-2.5">
        <AgentParty party={party} />
        <div className="min-w-0 px-1 text-sm">{props.children}</div>
        {props.footer}
      </div>
    </section>
  );
}

function AgentParty({ party }: { readonly party: AgentMessageParty }) {
  const gt = useGT();
  const navigate = useNavigate();
  return (
    <div className="flex min-w-0 items-center gap-2.5 px-1">
      <ProviderInstanceIcon
        driverKind={party.driver}
        displayName={PROVIDER_DISPLAY_NAMES[party.driver] ?? party.driver}
        iconClassName="size-5"
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          dir={textDirection(party.title)}
          className="truncate text-sm font-medium text-foreground"
        >
          {party.title}
        </span>
        <span className="truncate text-xs text-muted-foreground">{agentPartyDetails(party)}</span>
      </span>
      <AgentIdButton agentId={party.agentId} className="max-w-1/2 min-w-0 shrink-0" />
      <SharedTooltipTrigger
        render={
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Open thread ${{ title: party.title }}`}
            onClick={() =>
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(scopeThreadRef(party.environmentId, party.threadId)),
              })
            }
          />
        }
        label={gt`Open thread`}
      >
        <ArrowUpRightIcon aria-hidden />
      </SharedTooltipTrigger>
    </div>
  );
}

function HeldMessageAnswer(props: {
  readonly environmentId: EnvironmentId;
  readonly item: AgentMessageItem;
  readonly display: AgentMessageDisplay;
}) {
  const gt = useGT();
  const { environmentId, item, display } = props;
  const answer = useAtomCommand(agentMessageAnswer, { reportFailure: false });
  const canAnswer = useAtomValue(agentMessageAnswer.permissionAtom(environmentId));
  const [submitting, setSubmitting] = useState<AgentMessageAnswerInput["answer"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Two clicks can land before a render.
  const inFlight = useRef(false);
  const disabled = submitting !== null || !canAnswer;

  const submit = async (reply: AgentMessageAnswerInput["answer"]) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSubmitting(reply);
    setError(null);
    const result = await answer({
      environmentId,
      input: { threadId: item.threadId, turnItemId: item.id, answer: reply },
    }).finally(() => {
      inFlight.current = false;
      setSubmitting(null);
    });
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    setError(failure instanceof Error ? failure.message : gt`Your answer could not be saved.`);
  };

  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-border/60 pt-2.5">
      <p className="px-1 text-sm wrap-anywhere text-muted-foreground">{display.detail}</p>
      {error !== null ? (
        <p role="alert" className="px-1 text-xs wrap-anywhere text-destructive">
          {error}
        </p>
      ) : !display.answerable ? (
        <p className="px-1 text-xs text-muted-foreground">
          <T>Answer it in the original thread.</T>
        </p>
      ) : !canAnswer ? (
        <p className="px-1 text-xs text-muted-foreground">
          <T>Only someone who can run agents on this machine can answer.</T>
        </p>
      ) : null}
      {display.answerable ? (
        <div className="flex flex-wrap items-center justify-end gap-1">
          {display.kind === "limit" ? (
            <>
              <Button type="button" disabled={disabled} onClick={() => void submit("allow")}>
                {submitting === "allow" ? (
                  <T>Sending…</T>
                ) : (
                  <T>
                    Send and allow <Var>{item.limit}</Var> messages
                  </T>
                )}
              </Button>
              <Button
                type="button"
                variant="ghost-muted"
                disabled={disabled}
                onClick={() => void submit("stop")}
              >
                <T>Stop them</T>
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="ghost-muted"
              disabled={disabled}
              onClick={() => void submit("stop")}
            >
              <T>Don't send</T>
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}
