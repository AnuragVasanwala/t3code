import * as Schema from "effect/Schema";

const Count = Schema.Number.check(Schema.isFinite(), Schema.isGreaterThanOrEqualTo(0));

/** What a provider's usage command reported for the session and its plan. */
export const ProviderCommandUsage = Schema.Struct({
  costUsd: Count,
  apiDurationMs: Count,
  durationMs: Count,
  linesAdded: Count,
  linesRemoved: Count,
  models: Schema.Array(
    Schema.Struct({
      model: Schema.String,
      inputTokens: Count,
      cachedInputTokens: Count,
      outputTokens: Count,
      costUsd: Count,
    }),
  ),
  /** Null when the provider could not read the plan's limits. */
  limits: Schema.NullOr(
    Schema.Array(
      Schema.Struct({
        /** The provider's own meter kind, e.g. `session` or `weekly_all`. */
        kind: Schema.String,
        /** The model or surface a narrower meter covers. */
        scope: Schema.NullOr(Schema.String),
        usedPercent: Count,
        resetsAt: Schema.NullOr(Schema.String),
      }),
    ),
  ),
  extraUsage: Schema.NullOr(
    Schema.Struct({
      /** Major units of `currency`. */
      used: Schema.NullOr(Count),
      limit: Schema.NullOr(Count),
      currency: Schema.String,
    }),
  ),
});
export type ProviderCommandUsage = typeof ProviderCommandUsage.Type;

export const ProviderCommandContextGroup = Schema.Struct({
  kind: Schema.Literals(["mcp", "memory", "agents", "skills"]),
  tokens: Count,
  count: Count,
  /** The largest entries; `count` and `tokens` cover the ones left out too. */
  items: Schema.Array(Schema.Struct({ name: Schema.String, tokens: Count })),
});

/** What fills the context window, by category. */
export const ProviderCommandContext = Schema.Struct({
  model: Schema.String,
  usedTokens: Count,
  maxTokens: Count,
  categories: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      tokens: Count,
      kind: Schema.Literals(["used", "free", "buffer", "deferred"]),
    }),
  ),
  groups: Schema.Array(ProviderCommandContextGroup),
});
export type ProviderCommandContext = typeof ProviderCommandContext.Type;

/** Marks a reply as the output of a provider's own slash command, with its data when it sent any. */
export const ProviderCommandOutput = Schema.Struct({
  command: Schema.String,
  /** The command only works in the provider's own terminal app. */
  unavailable: Schema.optional(Schema.Literal(true)),
  usage: Schema.optional(ProviderCommandUsage),
  context: Schema.optional(ProviderCommandContext),
});
export type ProviderCommandOutput = typeof ProviderCommandOutput.Type;
