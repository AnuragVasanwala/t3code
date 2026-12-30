import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { ProviderCommandOutput } from "@t3tools/contracts/providerCommandOutput";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const MAX_GROUP_ITEMS = 12;

const decode = Schema.decodeUnknownOption(ProviderCommandOutput);
const decodeOutcome = Schema.decodeUnknownOption(
  Schema.Struct({ local_command_outcome: Schema.Struct({ kind: Schema.String }) }),
);

type Assistant = Extract<SDKMessage, { type: "assistant" }>;

function contextGroup(
  kind: "mcp" | "memory" | "agents" | "skills",
  entries: ReadonlyArray<{ readonly name: string; readonly tokens: number }>,
) {
  const byName = new Map<string, number>();
  for (const { name, tokens } of entries) byName.set(name, (byName.get(name) ?? 0) + tokens);
  const items = [...byName]
    .map(([name, tokens]) => ({ name, tokens }))
    .toSorted((left, right) => right.tokens - left.tokens);
  return {
    kind,
    count: entries.length,
    tokens: items.reduce((sum, item) => sum + item.tokens, 0),
    items: items.slice(0, MAX_GROUP_ITEMS),
  };
}

function contextReport(usage: NonNullable<Assistant["context_usage"]>) {
  return {
    model: usage.model,
    usedTokens: usage.total_tokens,
    maxTokens: usage.raw_max_tokens,
    categories: usage.categories.map(({ name, tokens, kind }) => ({ name, tokens, kind })),
    groups: [
      // One server can bring over a hundred tools, so they count per server.
      contextGroup(
        "mcp",
        usage.mcp_tools.map((tool) => ({ name: tool.server_name, tokens: tool.tokens })),
      ),
      contextGroup(
        "memory",
        usage.memory_files.map((file) => ({ name: file.path, tokens: file.tokens })),
      ),
      contextGroup(
        "agents",
        usage.agents.map((agent) => ({ name: agent.agent_type, tokens: agent.tokens })),
      ),
      contextGroup("skills", usage.skills ?? []),
    ].filter((group) => group.count > 0),
  };
}

function usageReport({ session, rate_limits: plan }: NonNullable<Assistant["usage_report"]>) {
  const extra = plan?.extra_usage;
  const major = (minor: number | null) => (minor === null ? null : minor / 100);
  return {
    costUsd: session.total_cost_usd,
    apiDurationMs: session.total_api_duration_ms,
    durationMs: session.total_duration_ms,
    linesAdded: session.total_lines_added,
    linesRemoved: session.total_lines_removed,
    models: Object.entries(session.model_usage).map(([model, usage]) => ({
      model: usage.canonicalModel ?? model,
      // The CLI counts cache reads and writes apart from input.
      inputTokens: usage.inputTokens + usage.cacheReadInputTokens + usage.cacheCreationInputTokens,
      cachedInputTokens: usage.cacheReadInputTokens,
      outputTokens: usage.outputTokens,
      costUsd: usage.costUSD,
    })),
    limits:
      plan?.limits?.map((limit) => ({
        kind: limit.kind,
        scope: limit.scope?.model?.display_name ?? limit.scope?.surface?.display_name ?? null,
        usedPercent: limit.percent,
        resetsAt: limit.resets_at,
      })) ?? null,
    extraUsage: extra?.is_enabled
      ? {
          used: major(extra.used_credits),
          limit: major(extra.monthly_limit),
          currency: extra.currency ?? "USD",
        }
      : null,
  };
}

/** The slash command whose output `message` carries, with the data newer CLIs attach to it. */
export function claudeCommandOutput(
  message: SDKMessage,
  prompt: string,
): ProviderCommandOutput | undefined {
  if (message.type !== "assistant" || !("local_command_source" in message)) return undefined;
  const command = /^\/([\w:.-]+)/.exec(prompt.trim())?.[1];
  if (command === undefined) return undefined;
  const outcome = Option.getOrUndefined(decodeOutcome(message));
  // The CLI is not pinned to this SDK's types, so a report that does not fit falls back to its text.
  const report = () => {
    try {
      return decode({
        command,
        ...(message.usage_report ? { usage: usageReport(message.usage_report) } : {}),
        ...(message.context_usage ? { context: contextReport(message.context_usage) } : {}),
      });
    } catch {
      return Option.none();
    }
  };
  return outcome?.local_command_outcome.kind === "unavailable_headless"
    ? { command, unavailable: true }
    : Option.getOrElse(report(), () => ({ command }));
}
