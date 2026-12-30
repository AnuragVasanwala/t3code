import { describe, expect, it } from "vite-plus/test";

import { threadTokenTotals } from "./threadUsage.ts";

const turn = (usage: Record<string, unknown>) => ({
  turnTokenUsage: { usageScope: "main_agent", hasSubagents: false, ...usage } as never,
});

describe("threadTokenTotals", () => {
  it("adds model work and leaves local commands out", () => {
    expect(
      threadTokenTotals([
        turn({ usageStatus: "complete", inputTokens: 100, cachedInputTokens: 60, outputTokens: 5 }),
        // `/usage` repeats counters without doing model work.
        turn({ usageStatus: "complete", inputTokens: 100, outputTokens: 5, localCommand: true }),
        turn({
          usageStatus: "partial",
          outputTokens: 7,
          otherUsage: { inputTokens: 20, outputTokens: 3 },
        }),
        {},
      ]),
    ).toEqual({
      turns: 2,
      inputTokens: 100,
      cachedInputTokens: 60,
      outputTokens: 12,
      otherTokens: 23,
      complete: false,
    });
    expect(threadTokenTotals([{}])).toBeNull();
  });
});
