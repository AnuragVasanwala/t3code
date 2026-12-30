import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";

import { useMediaQuery } from "~/hooks/useMediaQuery";
import { useQuietThreadShell } from "~/state/entities";
import { useEnhancedAnimations } from "~/state/localIcons";
import { resolveThreadStatusPresentation } from "../sidebar/SidebarThreadRow";
import { LiveThreadStatus, useJustFinished } from "./LiveThreadStatus";

/** The open thread's status beside its title. Nothing while Enhanced animations is off. */
export function OpenThreadStatus({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const enabled = useEnhancedAnimations();
  const thread = useQuietThreadShell(enabled ? threadRef : null);
  // A narrow header has room for the title and one icon.
  const iconOnly = useMediaQuery("max-sm");
  return thread === null ? null : (
    <ThreadStatusNow key={thread.id} thread={thread} iconOnly={iconOnly} className="mx-1.5" />
  );
}

/** What `thread` is doing or waiting for, read or not. A finished one says so for a moment. */
export function ThreadStatusNow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly iconOnly?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  const gt = useGT();
  const { thread } = props;
  const status = resolveThreadListStatus(thread);
  const finished = useJustFinished(thread, status);
  const topStatus = resolveThreadStatusPresentation(gt, {
    status,
    goal: false,
    woke: false,
    unread: finished,
  });
  return topStatus === null ? null : (
    <LiveThreadStatus
      thread={thread}
      status={status}
      topStatus={topStatus}
      iconOnly={props.iconOnly}
      className={props.className}
    />
  );
}
