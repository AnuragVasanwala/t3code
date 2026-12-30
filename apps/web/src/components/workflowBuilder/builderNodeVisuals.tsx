import type { ProjectIconColor } from "@t3tools/contracts/project";
import { BotIcon, HandIcon, HourglassIcon, SplitIcon, ZapIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { PROJECT_ICON_COLORS } from "~/projectIconColors";
import type { BuilderNode, BuilderNodeType } from "./workflowGraph";

const SWATCH = new Map(
  PROJECT_ICON_COLORS.map(({ value, swatchClassName }) => [value, swatchClassName]),
);

const NODE_TYPE_COLOR: Record<BuilderNodeType, ProjectIconColor> = {
  trigger: "amber",
  agent: "violet",
  approval: "rose",
  condition: "teal",
  delay: "sky",
};

const NODE_TYPE_ICON = {
  trigger: ZapIcon,
  agent: BotIcon,
  approval: HandIcon,
  condition: SplitIcon,
  delay: HourglassIcon,
} as const;

/** A step's kind as a flat tile of its color. */
export function NodeTypeIcon(props: {
  readonly node: Pick<BuilderNode, "type">;
  readonly className?: string;
}) {
  const Icon = NODE_TYPE_ICON[props.node.type];
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-md text-white",
        SWATCH.get(NODE_TYPE_COLOR[props.node.type]),
        props.className,
      )}
    >
      <Icon className="size-3.5" />
    </span>
  );
}
