import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts/orchestrationV2";

export interface ThreadTokenTotals {
  /** Turns that reported usage. */
  readonly turns: number;
  /** Includes cache reads and writes. */
  readonly inputTokens: number;
  readonly cachedInputTokens: number;
  readonly outputTokens: number;
  /** Subagents and compaction, which providers count apart from the main agent. */
  readonly otherTokens: number;
  /** False when a turn left counts out, so the totals are a lower bound. */
  readonly complete: boolean;
}

/** Tokens a thread spent, rewound turns included: rewinding does not give them back. */
export function threadTokenTotals(
  turns: ReadonlyArray<Pick<OrchestrationV2ProviderTurn, "turnTokenUsage">>,
): ThreadTokenTotals | null {
  const total = {
    turns: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    otherTokens: 0,
    complete: true,
  };
  for (const { turnTokenUsage: usage } of turns) {
    if (usage === undefined || usage.localCommand === true) continue;
    if (usage.usageStatus !== "complete") total.complete = false;
    if (usage.usageStatus === "unavailable") continue;
    total.turns += 1;
    total.inputTokens += usage.inputTokens ?? 0;
    total.cachedInputTokens += usage.cachedInputTokens ?? 0;
    total.outputTokens += usage.outputTokens ?? 0;
    total.otherTokens +=
      (usage.otherUsage?.inputTokens ?? 0) + (usage.otherUsage?.outputTokens ?? 0);
  }
  return total.turns === 0 ? null : total;
}
