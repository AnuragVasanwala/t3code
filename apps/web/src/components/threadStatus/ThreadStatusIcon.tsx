import type { OrchestrationV2ThreadActivity } from "@t3tools/contracts/orchestrationV2";
import {
  BotIcon,
  BrainIcon,
  CircleDotDashedIcon,
  FilePenLineIcon,
  HourglassIcon,
  Minimize2Icon,
  PenLineIcon,
  PowerIcon,
  SearchIcon,
  TerminalIcon,
  UnplugIcon,
  WrenchIcon,
  ZapIcon,
} from "lucide-react";
import { useState, type ComponentType } from "react";

import { cn } from "~/lib/utils";
import { observeVisibleAnimation } from "~/lib/visibleAnimation";
import { accentClassName } from "../enhancedColors";
import {
  AlarmClockFilledIcon,
  CircleAlertFilledIcon,
  CircleCheckFilledIcon,
  CircleHelpFilledIcon,
  ShieldAlertFilledIcon,
  UserAlertFilledIcon,
  UserFilledIcon,
} from "../Icons";
import "./threadStatus.css";

/** Every state a task can show, from an agent's current step to what it needs from the user. */
export type ThreadStatusState =
  | OrchestrationV2ThreadActivity
  | "setup"
  | "working"
  | "waiting"
  | "connection"
  | "approval"
  | "input"
  | "action"
  | "request"
  | "limited"
  | "failed"
  | "done"
  | "woke";

/** A ring turns while the agent works, and spreads while the task waits for the user. */
type Motion = "ring" | "ping" | "pop" | "shake" | "none";
type Glyph = ComponentType<{
  readonly className?: string;
  readonly strokeWidth?: number;
  readonly "data-motion"?: string | undefined;
}>;

interface StateLook {
  readonly Icon: Glyph;
  readonly tone: string;
  readonly motion: Motion;
}

const working = (Icon: Glyph): StateLook => ({
  Icon,
  tone: accentClassName("blue"),
  motion: "ring",
});
const needsUser = (Icon: Glyph): StateLook => ({
  Icon,
  tone: accentClassName("amber"),
  motion: "ping",
});
const quiet = (Icon: Glyph): StateLook => ({
  Icon,
  tone: accentClassName("gray"),
  motion: "none",
});

const LOOKS: Readonly<Record<ThreadStatusState, StateLook>> = {
  thinking: { Icon: BrainIcon, tone: accentClassName("violet"), motion: "ring" },
  writing: working(PenLineIcon),
  command: working(TerminalIcon),
  edit: working(FilePenLineIcon),
  search: working(SearchIcon),
  delegate: working(BotIcon),
  compact: working(Minimize2Icon),
  tool: working(WrenchIcon),
  setup: working(PowerIcon),
  working: working(ZapIcon),
  approval: needsUser(ShieldAlertFilledIcon),
  input: needsUser(CircleHelpFilledIcon),
  action: needsUser(UserAlertFilledIcon),
  request: needsUser(UserFilledIcon),
  done: { Icon: CircleCheckFilledIcon, tone: accentClassName("green"), motion: "pop" },
  failed: { Icon: CircleAlertFilledIcon, tone: accentClassName("red"), motion: "shake" },
  limited: { Icon: HourglassIcon, tone: accentClassName("orange"), motion: "none" },
  woke: { Icon: AlarmClockFilledIcon, tone: accentClassName("blue"), motion: "pop" },
  waiting: quiet(CircleDotDashedIcon),
  connection: quiet(UnplugIcon),
};

/** The color group of `state`, for a label beside its icon. */
export const threadStatusTone = (state: ThreadStatusState) => LOOKS[state].tone;

/** A task's state as a colored, moving icon. Whatever shows it also names the state in text. */
export function ThreadStatusIcon(props: {
  readonly state: ThreadStatusState;
  readonly className?: string | undefined;
}) {
  const { Icon, tone, motion } = LOOKS[props.state];
  // Done and Failed move once, when they happen; a list that opens with them in it stays still.
  const [seen, setSeen] = useState({ state: props.state, arrived: false });
  if (seen.state !== props.state) setSeen({ state: props.state, arrived: true });
  const inRing = motion === "ring";
  const glyphMotion =
    props.state === "thinking"
      ? "breathe"
      : seen.arrived && (motion === "pop" || motion === "shake")
        ? motion
        : undefined;
  return (
    <span
      aria-hidden
      ref={inRing || motion === "ping" ? observeVisibleAnimation : undefined}
      data-thread-status={props.state}
      className={cn(
        // Taller than a line of small text, so it gives back what it adds to the line.
        "relative -my-px inline-flex size-4.5 shrink-0 items-center justify-center",
        tone,
        props.className,
      )}
    >
      {inRing ? (
        <svg
          data-motion="ring"
          viewBox="0 0 18 18"
          fill="none"
          className="absolute inset-0 size-full"
        >
          <circle cx="9" cy="9" r="8" stroke="currentColor" strokeWidth="1.5" opacity="0.25" />
          <path d="M9 1a8 8 0 0 1 8 8" stroke="currentColor" strokeWidth="1.75" />
        </svg>
      ) : null}
      {motion === "ping" ? (
        <span data-motion="ping" className="absolute inset-0 rounded-full opacity-0" />
      ) : null}
      <Icon
        key={props.state}
        data-motion={glyphMotion}
        strokeWidth={inRing ? 2.75 : 2}
        className={inRing ? "size-2.5" : "size-4"}
      />
    </span>
  );
}
