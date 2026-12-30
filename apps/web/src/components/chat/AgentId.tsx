import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT, useMessages } from "gt-react";
import { AtSignIcon, CheckIcon } from "lucide-react";
import { useRef } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";

import { useAgentId } from "~/state/agentMessages";
import {
  ANCHORED_COPY_TOAST_TIMEOUT_MS,
  showAnchoredCopyErrorToast,
} from "../ui/anchoredCopyToast";
import { Button } from "../ui/button";
import { MiddleTruncate } from "../ui/middle-truncate";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** An agent's id, which copies itself: people paste it into another agent's prompt. */
export function AgentIdButton(props: { readonly agentId: string; readonly className?: string }) {
  const gt = useGT();
  const m = useMessages();
  const ref = useRef<HTMLButtonElement>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    onError: (error: Error) => showAnchoredCopyErrorToast(ref, error, m),
    timeout: ANCHORED_COPY_TOAST_TIMEOUT_MS,
  });
  return (
    <SharedTooltipTrigger
      render={
        <Button
          ref={ref}
          type="button"
          size="micro"
          variant="ghost-muted"
          aria-label={gt`Copy agent ID ${{ agentId: props.agentId }}`}
          data-agent-id={props.agentId}
          className={props.className}
          onClick={() => copyToClipboard(props.agentId)}
        />
      }
      label={
        isCopied ? gt`Copied` : gt`Copy agent ID. Other agents use it to send messages to this one.`
      }
    >
      {isCopied ? (
        <CheckIcon aria-hidden className="text-success" />
      ) : (
        <AtSignIcon aria-hidden className="text-info" />
      )}
      <span className="flex min-w-0 font-mono">
        <MiddleTruncate value={props.agentId} tail={9} showTitle={false} />
      </span>
    </SharedTooltipTrigger>
  );
}

/**
 * The open thread's own agent id, while agents can message each other. On a phone the title needs
 * the room, and the thread menu has the id.
 */
export function ThreadAgentId({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const agentId = useAgentId(threadRef);
  if (agentId === null) return null;
  return <AgentIdButton agentId={agentId} className="max-w-[35%] min-w-0 shrink-0 max-sm:hidden" />;
}
