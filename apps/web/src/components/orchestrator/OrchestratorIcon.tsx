import { BrainCircuitIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { useEnhancedColors } from "~/state/localIcons";
import { accentClassName } from "../enhancedColors";

/** Stands for the orchestrator wherever a project's icon would stand for a project. */
export function OrchestratorIcon({ className = "size-4" }: { readonly className?: string }) {
  const enhanced = useEnhancedColors();
  return (
    <BrainCircuitIcon
      aria-hidden
      className={cn("shrink-0", className, enhanced ? accentClassName("violet") : "text-primary")}
    />
  );
}
