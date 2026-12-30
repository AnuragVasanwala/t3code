import { runWaves, type BuilderGraph } from "./workflowGraph";

/** One saved version of a builder workflow, as the engine runs it. */
export interface BuilderVersion {
  readonly version: number;
  readonly graph: BuilderGraph;
  readonly waves: ReadonlyArray<ReadonlyArray<string>>;
  readonly memoryDir: string | null;
}

export interface BuilderFile {
  readonly format: 1;
  readonly name: string;
  readonly versions: ReadonlyArray<BuilderVersion>;
}

/** Older versions stay defined so runs that started on them can finish. */
const KEPT_VERSIONS = 5;
const BUILDER_LINE = "const BUILDER = ";

export function workflowFileName(name: string): string {
  return `${name}.ts`;
}

/** Where a workflow keeps its notes: `workflow-memory/<name>` beside the workflows folder. */
export function memoryDirFor(workflowsDirectory: string, name: string): string {
  const trimmed = workflowsDirectory.replace(/[\\/]+$/, "");
  const separator = trimmed.includes("\\") && !trimmed.includes("/") ? "\\" : "/";
  const cut = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  const home = cut > 0 ? trimmed.slice(0, cut) : trimmed;
  return [home, "workflow-memory", name].join(separator);
}

function runtimeShape(graph: BuilderGraph) {
  return JSON.stringify({
    ...graph,
    nodes: graph.nodes.map(({ x: _x, y: _y, ...node }) => node),
  });
}

/**
 * The file after saving `graph`: a new version when what runs changed, or the newest version
 * with its layout updated when only positions moved.
 */
export function nextBuilderFile(
  existing: BuilderFile | null,
  graph: BuilderGraph,
  workflowsDirectory: string,
): BuilderFile {
  const memoryDir = graph.memory ? memoryDirFor(workflowsDirectory, graph.name) : null;
  const entry = (version: number): BuilderVersion => ({
    version,
    graph,
    waves: runWaves(graph),
    memoryDir,
  });
  const versions = existing?.versions ?? [];
  const newest = versions.at(-1);
  if (newest === undefined) return { format: 1, name: graph.name, versions: [entry(1)] };
  if (runtimeShape(newest.graph) === runtimeShape(graph) && newest.memoryDir === memoryDir) {
    return { ...existing!, versions: [...versions.slice(0, -1), entry(newest.version)] };
  }
  return {
    format: 1,
    name: graph.name,
    versions: [...versions, entry(newest.version + 1)].slice(-KEPT_VERSIONS),
  };
}

export function parseBuilderFile(source: string): BuilderFile | null {
  const line = source.split("\n").find((candidate) => candidate.startsWith(BUILDER_LINE));
  if (line === undefined) return null;
  const json = line.slice(BUILDER_LINE.length).replace(/;\s*$/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const file = parsed as Partial<BuilderFile>;
  if (file.format !== 1 || typeof file.name !== "string" || !Array.isArray(file.versions)) {
    return null;
  }
  const newest = file.versions.at(-1);
  if (newest === undefined || !Array.isArray(newest.graph?.nodes)) return null;
  return file as BuilderFile;
}

export function renderBuilderFile(file: BuilderFile): string {
  return `${HEADER}\n${BUILDER_LINE}${JSON.stringify(file)};\n${RUNTIME}`;
}

// The file runs on the server with Node's type stripping, and imports nothing from T3 or Effect:
// `T3`, `Effect`, `Schema` and `Option` are globals there.
const HEADER = `// Made with the T3 Code workflow builder, which reads the BUILDER line below to show this
// workflow again. Saving in the builder replaces this whole file, so change it there.
import * as fs from "node:fs";
import * as path from "node:path";

const { workflow, agent, ask, sleep, step, skip, title, every, daily, webhook, issues, pullRequests } =
  T3;
`;

const RUNTIME = String.raw`
const isManual = (payload) =>
  typeof payload === "object" && payload !== null && payload.manual === true;

function describeTrigger(payload) {
  if (isManual(payload)) {
    return typeof payload.input === "string" && payload.input.trim() !== ""
      ? payload.input
      : "Started by hand.";
  }
  if (typeof payload === "object" && payload !== null) {
    if (typeof payload.method === "string" && typeof payload.body === "string") {
      return ("Webhook " + payload.method + " " + (payload.query || "") + "\n\n" + payload.body).slice(0, 20000);
    }
    if (typeof payload.scheduledAt === "string" && Object.keys(payload).length === 1) {
      return "Scheduled run for " + payload.scheduledAt + ".";
    }
  }
  return JSON.stringify(payload, null, 2).slice(0, 20000);
}

function runTitle(graph, payload) {
  if (isManual(payload) && typeof payload.input === "string" && payload.input.trim() !== "") {
    return graph.name + ": " + payload.input.trim().slice(0, 120);
  }
  if (typeof payload === "object" && payload !== null) {
    if (typeof payload.title === "string") return graph.name + ": " + payload.title;
    if (typeof payload.scheduledAt === "string") {
      return graph.name + " " + payload.scheduledAt.slice(0, 16).replace("T", " ");
    }
  }
  return graph.name;
}

function triggersFor(trigger) {
  switch (trigger.kind) {
    case "every":
      return [every(trigger.every)];
    case "daily":
      return [
        trigger.weekdays.length > 0
          ? daily(trigger.time, { weekdays: trigger.weekdays })
          : daily(trigger.time),
      ];
    case "monthly":
      return [daily(trigger.time)];
    case "webhook":
      return [webhook(trigger.hook)];
    case "issue":
      return [issues.opened({ project: trigger.project })];
    case "pullRequest":
      return [pullRequests.opened({ project: trigger.project })];
    default:
      return [];
  }
}

// How a step that starts a thread starts it, following "continue" back to the step it came from.
function threadOptions(graph, node) {
  let origin = node;
  const seen = new Set();
  while (origin.target.kind === "continue" && !seen.has(origin.id)) {
    seen.add(origin.id);
    const from = origin.target.from;
    const next = graph.nodes.find((candidate) => candidate.id === from);
    if (next === undefined || next.type !== "agent") break;
    origin = next;
  }
  const target = origin.target;
  if (target.kind === "thread") return { thread: { threadId: target.threadId } };
  if (target.kind !== "new") return {};
  const options = { project: target.project, title: graph.name + ": " + node.label };
  if (target.model) options.model = target.model;
  if (target.runtimeMode) options.runtimeMode = target.runtimeMode;
  if (target.worktreeBase) options.workspace = { type: "worktree", baseRef: target.worktreeBase };
  return options;
}

function bodyFor(entry) {
  const graph = entry.graph;
  const trigger = graph.nodes.find((node) => node.type === "trigger");
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const stepKeys = new Set(graph.nodes.filter((node) => node.type !== "trigger").map((node) => node.key));
  const memoryFile = entry.memoryDir ? path.join(entry.memoryDir, "MEMORY.md") : null;
  return Effect.fn(function* (payload) {
    if (
      trigger.trigger.kind === "monthly" &&
      !isManual(payload) &&
      typeof payload === "object" &&
      payload !== null &&
      typeof payload.scheduledAt === "string" &&
      new Date(payload.scheduledAt).getDate() !== trigger.trigger.day
    ) {
      return yield* skip("Runs on day " + trigger.trigger.day + " of the month.");
    }
    yield* title(runTitle(graph, payload));
    const values = { trigger: describeTrigger(payload), memory: entry.memoryDir || "" };
    const fill = (text) =>
      text.replace(/\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g, (match, key) =>
        Object.hasOwn(values, key)
          ? values[key]
          : stepKeys.has(key)
            ? "(That step did not run.)"
            : match,
      );
    if (memoryFile !== null) {
      yield* step(
        "memory",
        { returns: Schema.String },
        Effect.sync(() => {
          fs.mkdirSync(entry.memoryDir, { recursive: true });
          if (!fs.existsSync(memoryFile)) {
            fs.writeFileSync(
              memoryFile,
              "# " + graph.name + "\n\nNotes kept between runs of this workflow, newest first.\n",
            );
          }
          return memoryFile;
        }),
      );
    }
    const threads = {};
    const fired = new Set([trigger.id + ":out"]);
    const runNode = (node) =>
      Effect.gen(function* () {
        if (node.type === "agent") {
          let brief = fill(node.brief);
          if (memoryFile !== null && node.memory) {
            brief +=
              "\n\n---\nThis workflow keeps notes between runs in " +
              memoryFile +
              ". Read it before you start. When you learn something later runs should know, update it: keep it short, newest notes first.";
          }
          const continued =
            node.target.kind === "continue" ? threads[node.target.from] : undefined;
          const options = continued
            ? { brief, thread: continued }
            : { brief, ...threadOptions(graph, node) };
          if (node.timeout) options.timeout = node.timeout;
          const result = yield* agent(node.key, options);
          values[node.key] =
            typeof result.value === "string" ? result.value : JSON.stringify(result.value);
          threads[node.id] = result.thread;
          fired.add(node.id + ":out");
        } else if (node.type === "approval") {
          const text = fill(node.question).trim() || node.label;
          const heading = text.split("\n")[0].slice(0, 200);
          const answer = yield* ask(node.key, {
            title: heading,
            choices: node.choices.filter((choice) => choice.trim() !== ""),
            ...(text === heading ? {} : { data: { details: text } }),
            ...(node.timeout ? { timeout: node.timeout } : {}),
          });
          if (Option.isNone(answer)) {
            values[node.key] = "No answer in time.";
            return;
          }
          values[node.key] = answer.value.reason
            ? answer.value.choice + ": " + answer.value.reason
            : answer.value.choice;
          fired.add(node.id + ":c" + node.choices.indexOf(answer.value.choice));
        } else if (node.type === "condition") {
          const source = nodes.get(node.source);
          const text =
            source !== undefined && Object.hasOwn(values, source.key)
              ? String(values[source.key])
              : "";
          const found = text.toLowerCase().includes(node.value.toLowerCase());
          const pass =
            node.test === "isEmpty"
              ? text.trim() === ""
              : node.test === "notContains"
                ? !found
                : found;
          values[node.key] = pass ? "yes" : "no";
          fired.add(node.id + ":" + (pass ? "yes" : "no"));
        } else if (node.type === "delay") {
          yield* sleep(node.key, node.duration);
          values[node.key] = "";
          fired.add(node.id + ":out");
        }
      });
    for (const wave of entry.waves) {
      const ready = wave
        .map((id) => nodes.get(id))
        .filter(
          (node) =>
            node !== undefined &&
            graph.edges.some((edge) => edge.to === node.id && fired.has(edge.from + ":" + edge.port)),
        );
      if (ready.length === 1) yield* runNode(ready[0]);
      else if (ready.length > 1) yield* Effect.all(ready.map(runNode), { concurrency: "unbounded" });
    }
    const last = graph.nodes.filter(
      (node) =>
        node.type !== "trigger" &&
        Object.hasOwn(values, node.key) &&
        !graph.edges.some((edge) => edge.from === node.id),
    );
    return Object.fromEntries(last.map((node) => [node.key, String(values[node.key]).slice(0, 4000)]));
  });
}

BUILDER.versions.forEach((entry, index) => {
  const newest = index === BUILDER.versions.length - 1;
  const trigger = entry.graph.nodes.find((node) => node.type === "trigger");
  workflow(
    BUILDER.name,
    {
      version: entry.version,
      payload: Schema.Json,
      ...(newest ? { triggers: triggersFor(trigger.trigger) } : {}),
    },
    bodyFor(entry),
  );
});
`;
