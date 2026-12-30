import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import type { OrchestrationV2ThreadActivity } from "@t3tools/contracts/orchestrationV2";
import { useGT } from "gt-react";
import { useEffect, useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { environmentThreadShells } from "~/state/threads";
import { ThreadStatusIcon, threadStatusTone, type ThreadStatusState } from "./ThreadStatusIcon";

/** Agent steps can last milliseconds; each one shown stays long enough to read. */
const ACTIVITY_HOLD_MS = 900;
/** How long a task that finished while its thread was open keeps saying so. */
const FINISHED_SHOWN_MS = 10_000;

const currentActivity = (shell: EnvironmentThreadShell | null) =>
  shell?.source.currentActivity ?? null;

type ThreadIdentity = Pick<EnvironmentThreadShell, "environmentId" | "id">;

/** What a running thread is doing now. Only this subscribes to it, so a row does not re-render. */
function useCurrentActivity(thread: ThreadIdentity): OrchestrationV2ThreadActivity | null {
  const latest = useAtomValue(
    environmentThreadShells.threadShellAtom(scopeThreadRef(thread.environmentId, thread.id)),
    currentActivity,
  );
  const [shown, setShown] = useState({ activity: latest, since: 0 });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer holds each step on screen, so quick steps do not flicker
  useEffect(() => {
    if (latest === shown.activity) return;
    const wait = Math.max(0, shown.since + ACTIVITY_HOLD_MS - performance.now());
    const timer = setTimeout(() => setShown({ activity: latest, since: performance.now() }), wait);
    return () => clearTimeout(timer);
  }, [latest, shown]);
  return shown.activity;
}

const isBusy = (status: ThreadListStatus) =>
  status === "preparing" || status === "working" || status === "waiting";

/**
 * True for a while after `thread` finishes in view. The open thread counts as read, so without
 * this its row would drop from working to nothing.
 */
export function useJustFinished(
  thread: Pick<EnvironmentThreadShell, "latestRun">,
  status: ThreadListStatus,
): boolean {
  const busy = isBusy(status);
  const [seen, setSeen] = useState({ busy, finished: false });
  if (seen.busy !== busy) {
    setSeen({
      busy,
      finished: !busy && status === "ready" && thread.latestRun?.status === "completed",
    });
  }
  const { finished } = seen;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer ends the message
  useEffect(() => {
    if (!finished) return;
    const timer = setTimeout(
      () => setSeen((current) => ({ ...current, finished: false })),
      FINISHED_SHOWN_MS,
    );
    return () => clearTimeout(timer);
  }, [finished]);
  return finished;
}

type StatusIcon = Exclude<ThreadStatusState, OrchestrationV2ThreadActivity | "setup" | "limited">;

/** The state behind a row's status, before the agent's current step refines "working". */
function threadStatusState(icon: StatusIcon, status: ThreadListStatus): ThreadStatusState {
  if (icon === "working" && status === "preparing") return "setup";
  return icon === "failed" && status === "limited" ? "limited" : icon;
}

const STATUS_ICON: Readonly<Record<ThreadListStatus, StatusIcon>> = {
  connecting: "connection",
  reconnecting: "connection",
  offline: "connection",
  approval: "approval",
  input: "input",
  action: "action",
  request: "request",
  preparing: "working",
  working: "working",
  waiting: "waiting",
  failed: "failed",
  limited: "failed",
  ready: "done",
};

/** The icon for a list that words a thread's status itself. */
export const threadStatusIcon = (status: ThreadListStatus) => STATUS_ICON[status];

/** A thread's status with its animated icon. While the agent works, both name its current step. */
export function LiveThreadStatus(props: {
  readonly thread: ThreadIdentity;
  readonly status: ThreadListStatus;
  readonly topStatus: { readonly icon: StatusIcon; readonly label: string };
  readonly iconOnly?: boolean | undefined;
  readonly className?: string | undefined;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const activity = useCurrentActivity(props.thread);
  const base = threadStatusState(props.topStatus.icon, props.status);
  const step = base === "working" ? activity : null;
  const stepLabels: Readonly<Record<OrchestrationV2ThreadActivity, string>> = {
    thinking: gt({ context: "what an agent is doing now" })`Thinking`,
    writing: gt({ context: "what an agent is doing now" })`Writing`,
    command: gt({ context: "what an agent is doing now: running a command" })`Running`,
    edit: gt({ context: "what an agent is doing now: changing files" })`Editing`,
    search: gt({ context: "what an agent is doing now" })`Searching`,
    delegate: gt({ context: "what an agent is doing now: using subagents" })`Delegating`,
    compact: gt({ context: "what an agent is doing now: compacting its context" })`Compacting`,
    tool: gt({ context: "what an agent is doing now: calling a tool" })`Tool`,
  };
  const state = step ?? base;
  const label = step === null ? props.topStatus.label : stepLabels[step];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 text-xs font-medium",
        threadStatusTone(state),
        props.className,
      )}
    >
      <ThreadStatusIcon state={state} />
      <span className={props.iconOnly ? "sr-only" : undefined}>{label}</span>
      {props.children}
    </span>
  );
}
