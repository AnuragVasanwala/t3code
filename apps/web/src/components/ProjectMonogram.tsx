import type { ProjectIconColor } from "@t3tools/contracts/project";
import { projectIconColorClassName } from "../projectIconColors";
import { cn } from "~/lib/utils";
import { useEnhancedColors } from "~/state/localIcons";
import { accentClassName } from "./enhancedColors";

const monogramSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function ProjectMonogram({
  text,
  color,
  className,
}: {
  readonly text: string;
  readonly color: ProjectIconColor;
  readonly className?: string | undefined;
}) {
  const enhanced = useEnhancedColors();
  const single = Array.from(monogramSegmenter.segment(text)).length === 1;
  // Wrap the tile to avoid menu/button SVG margin trimming.
  return (
    <span
      aria-hidden="true"
      data-slot="project-monogram"
      className={cn("inline-flex size-4 shrink-0 items-center justify-center", className)}
    >
      <svg
        viewBox="0 0 16 16"
        className={cn(
          "size-full overflow-hidden rounded-[25%] font-mono select-none",
          enhanced ? accentClassName(color) : projectIconColorClassName(color),
        )}
        style={
          enhanced
            ? undefined
            : { backgroundColor: "color-mix(in srgb, currentColor 14%, transparent)" }
        }
      >
        <text
          x="8"
          y={enhanced ? 11.6 : 10.8}
          textAnchor="middle"
          fill="currentColor"
          className="font-mono"
          fontSize={enhanced ? 10.5 : 8.25}
          fontWeight="700"
          textLength={single ? (enhanced ? 7.5 : 6) : enhanced ? 15 : 12}
          lengthAdjust="spacingAndGlyphs"
          textRendering="geometricPrecision"
        >
          {text}
        </text>
      </svg>
    </span>
  );
}
