import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  nextBuilderFile,
  parseBuilderFile,
  renderBuilderFile,
  type BuilderFile,
} from "./workflowCodegen";
import { templateGraph, type BuilderGraph, type TemplateCopy } from "./workflowGraph";

const copy = new Proxy({} as TemplateCopy, { get: (_, key) => String(key) });
const model = (instanceId: string) => ({ instanceId, model: `${instanceId}-model` }) as never;

type Call = { readonly kind: string; readonly name: string; readonly options?: any };
type Registered = { readonly name: string; readonly options: any; readonly body: any };

/** Loads a generated file with stand-ins for what the server's `T3` provides. */
function load(file: BuilderFile, answers: Record<string, string> = {}) {
  const calls: Call[] = [];
  const registered: Registered[] = [];
  const T3 = {
    workflow: (name: string, options: unknown, body: unknown) => {
      registered.push({ name, options, body });
    },
    agent: (name: string, options: any) =>
      Effect.sync(() => {
        calls.push({ kind: "agent", name, options });
        return { value: `reply of ${name}`, thread: { threadId: `thread-${name}` } };
      }),
    ask: (name: string, options: any) =>
      Effect.sync(() => {
        calls.push({ kind: "ask", name, options });
        return Option.some({ choice: answers[name] ?? options.choices[0] });
      }),
    sleep: (name: string) => Effect.sync(() => calls.push({ kind: "sleep", name })),
    step: (_name: string, _options: unknown, effect: Effect.Effect<unknown>) => effect,
    skip: (reason: string) => Effect.fail({ skipped: reason }),
    title: (text: string) => Effect.sync(() => calls.push({ kind: "title", name: text })),
    every: (interval: string) => ({ every: interval }),
    daily: (time: string, options?: object) => ({ daily: time, ...options }),
    webhook: (hook: string) => ({ webhook: hook }),
    issues: { opened: (options: object) => ({ issues: options }) },
    pullRequests: { opened: (options: object) => ({ pullRequests: options }) },
  };
  // The memory folder is made on disk in a real run; here it only has to look made.
  const fs = { mkdirSync: () => undefined, existsSync: () => true, writeFileSync: () => undefined };
  const path = { join: (...parts: ReadonlyArray<string>) => parts.join("/") };
  const source = renderBuilderFile(file).replace(/^import .*$/gm, "");
  new Function("T3", "Effect", "Schema", "Option", "fs", "path", source)(
    T3,
    Effect,
    Schema,
    Option,
    fs,
    path,
  );
  const newest = registered.at(-1)!;
  const run = (payload: unknown): Effect.Effect<Exit.Exit<unknown, unknown>> =>
    Effect.exit(newest.body(payload));
  return { calls, registered, newest, run };
}

function withProjects(graph: BuilderGraph): BuilderGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) =>
      node.type === "agent" && node.target.kind === "new"
        ? { ...node, target: { ...node.target, project: "/work/app" } }
        : node.type === "trigger" && node.trigger.kind === "pullRequest"
          ? { ...node, trigger: { ...node.trigger, project: "/work/app" } }
          : node,
    ),
  };
}

describe("generated builder workflows", () => {
  it.effect("runs reviews side by side, joins them, and posts only when approved", () =>
    Effect.gen(function* () {
      const graph = withProjects(
        templateGraph(
          "pull-request-review",
          "pr-review",
          { claude: model("claude"), codex: model("codex"), gemini: model("gemini") },
          copy,
        ),
      );
      const { calls, newest, run } = load(nextBuilderFile(null, graph, "/home/me/.t3/workflows"));

      expect(newest.options.triggers).toEqual([{ pullRequests: { project: "/work/app" } }]);
      yield* run({ title: "Fix login", url: "https://example.com/pr/1" });

      const agents = calls.filter((call) => call.kind === "agent");
      expect(agents.slice(0, 3).map((call) => call.name)).toEqual([
        "claude-review",
        "codex-review",
        "gemini-review",
      ]);
      expect(agents[0]?.options).toMatchObject({ project: "/work/app", model: model("claude") });
      expect(agents[0]?.options.brief).toContain('"url": "https://example.com/pr/1"');
      const combined = agents.find((call) => call.name === "combined");
      expect(combined?.options.brief).toContain("reply of codex-review");
      expect(calls.find((call) => call.kind === "ask")?.options.choices).toEqual(["post", "skip"]);
      expect(agents.at(-1)).toMatchObject({
        name: "posted",
        options: { thread: { threadId: "thread-combined" } },
      });
    }),
  );

  it.effect("follows the answer a person gave, and skips the other branch", () =>
    Effect.gen(function* () {
      const graph = withProjects(
        templateGraph("monthly-mail", "mail", { gemini: model("gemini") }, copy),
      );
      const file = nextBuilderFile(null, graph, "/tmp/t3-builder-test/workflows");
      const approved = load(file, { check: "looksGood" });
      yield* approved.run({ manual: true });
      expect(
        approved.calls.filter((call) => call.kind === "agent").map((call) => call.name),
      ).toEqual(["review", "draft"]);

      const revised = load(file, { check: "needsChanges" });
      yield* revised.run({ manual: true, input: "March" });
      const revise = revised.calls.find((call) => call.name === "revise");
      expect(revise?.options.thread).toEqual({ threadId: "thread-review" });
      expect(revise?.options.brief).toContain("needsChanges");
      expect(revise?.options.brief).toContain(
        "/tmp/t3-builder-test/workflow-memory/mail/MEMORY.md",
      );
    }),
  );

  it.effect("skips monthly ticks on other days, but not a start by hand", () =>
    Effect.gen(function* () {
      const graph = withProjects(templateGraph("monthly-mail", "mail", {}, copy));
      const { calls, newest, run } = load(nextBuilderFile(null, graph, "/tmp/t3-builder-test/w"));
      expect(newest.options.triggers).toEqual([{ daily: "09:00" }]);
      const skipped = yield* run({ scheduledAt: "2026-03-14T09:00:00" });
      expect(skipped._tag).toBe("Failure");
      expect(calls.some((call) => call.kind === "agent")).toBe(false);
      yield* run({ manual: true });
      expect(calls.some((call) => call.kind === "agent")).toBe(true);
    }),
  );

  it("adds a version only when what runs changes, and reads the file back", () => {
    const graph = withProjects(templateGraph("story", "story", {}, copy));
    const first = nextBuilderFile(null, graph, "/w");
    const moved = nextBuilderFile(
      first,
      { ...graph, nodes: graph.nodes.map((node) => ({ ...node, x: node.x + 40 })) },
      "/w",
    );
    expect(moved.versions.map((entry) => entry.version)).toEqual([1]);
    const changed = nextBuilderFile(moved, { ...graph, description: "changed" }, "/w");
    expect(changed.versions.map((entry) => entry.version)).toEqual([1, 2]);
    expect(parseBuilderFile(renderBuilderFile(changed))).toEqual(changed);
    expect(load(changed).registered.map((entry) => entry.options.version)).toEqual([1, 2]);
  });
});
