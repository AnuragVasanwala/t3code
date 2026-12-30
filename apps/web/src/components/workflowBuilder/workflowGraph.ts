import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";

import { randomUUID } from "~/lib/utils";

export type TriggerConfig =
  | { readonly kind: "manual" }
  | { readonly kind: "every"; readonly every: string }
  | { readonly kind: "daily"; readonly time: string; readonly weekdays: ReadonlyArray<number> }
  | { readonly kind: "monthly"; readonly day: number; readonly time: string }
  | { readonly kind: "webhook"; readonly hook: string }
  | { readonly kind: "issue"; readonly project: string }
  | { readonly kind: "pullRequest"; readonly project: string };

export type TriggerKind = TriggerConfig["kind"];

export type AgentTarget =
  | {
      readonly kind: "new";
      /** The project's folder. */
      readonly project: string;
      readonly model?: ModelSelection | undefined;
      readonly runtimeMode?: RuntimeMode | undefined;
      /** Set to run in a new worktree made from this branch. */
      readonly worktreeBase?: string | undefined;
    }
  | { readonly kind: "continue"; readonly from: string }
  | { readonly kind: "thread"; readonly threadId: string; readonly title: string };

export type ConditionTest = "contains" | "notContains" | "isEmpty";

interface NodeBase {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly label: string;
  /** The step's name in the run, and how other steps refer to its output: `{{key}}`. */
  readonly key: string;
}

export type TriggerNode = NodeBase & { readonly type: "trigger"; readonly trigger: TriggerConfig };
export type AgentNode = NodeBase & {
  readonly type: "agent";
  readonly target: AgentTarget;
  readonly brief: string;
  readonly memory: boolean;
  readonly timeout: string;
};
export type ApprovalNode = NodeBase & {
  readonly type: "approval";
  readonly question: string;
  readonly choices: ReadonlyArray<string>;
  readonly timeout: string;
};
export type ConditionNode = NodeBase & {
  readonly type: "condition";
  readonly source: string;
  readonly test: ConditionTest;
  readonly value: string;
};
export type DelayNode = NodeBase & { readonly type: "delay"; readonly duration: string };

export type BuilderNode = TriggerNode | AgentNode | ApprovalNode | ConditionNode | DelayNode;
export type BuilderNodeType = BuilderNode["type"];

export interface BuilderEdge {
  readonly id: string;
  readonly from: string;
  readonly port: string;
  readonly to: string;
}

export interface BuilderGraph {
  readonly name: string;
  readonly description: string;
  readonly memory: boolean;
  readonly nodes: ReadonlyArray<BuilderNode>;
  readonly edges: ReadonlyArray<BuilderEdge>;
}

export const NODE_WIDTH = 248;
export const NODE_HEADER = 40;
export const NODE_SUMMARY = 46;
export const PORT_ROW = 26;
export const GRID = 8;

/** Names the run itself uses, which a step may not take. */
const RESERVED_KEYS = new Set(["trigger", "memory", "onend"]);
const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g;

export function newId(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

function slugify(text: string, fallback: string): string {
  const slug = text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug === "" ? fallback : slug;
}

/** A step name no other step in `graph` has, made from `label`. */
function uniqueKey(graph: BuilderGraph, label: string, except?: string): string {
  const base = slugify(label, "step");
  const taken = new Set(graph.nodes.filter((node) => node.id !== except).map((node) => node.key));
  let key = RESERVED_KEYS.has(base) ? `${base}-step` : base;
  for (let index = 2; taken.has(key); index += 1) key = `${base}-${index}`;
  return key;
}

export function outputPorts(
  node: BuilderNode,
): ReadonlyArray<{ readonly id: string; readonly label: string | null }> {
  switch (node.type) {
    case "approval":
      return node.choices.map((choice, index) => ({ id: `c${index}`, label: choice }));
    case "condition":
      return [
        { id: "yes", label: null },
        { id: "no", label: null },
      ];
    default:
      return [{ id: "out", label: null }];
  }
}

export function hasPortRows(node: BuilderNode): boolean {
  return node.type === "approval" || node.type === "condition";
}

export function nodeHeight(node: BuilderNode): number {
  const rows = hasPortRows(node) ? outputPorts(node).length : 0;
  return NODE_HEADER + NODE_SUMMARY + (rows > 0 ? rows * PORT_ROW + 10 : 0);
}

export function inputPortPosition(node: BuilderNode) {
  return { x: node.x, y: node.y + NODE_HEADER / 2 };
}

export function outputPortPosition(node: BuilderNode, port: string) {
  if (!hasPortRows(node)) return { x: node.x + NODE_WIDTH, y: node.y + NODE_HEADER / 2 };
  const index = Math.max(
    0,
    outputPorts(node).findIndex((candidate) => candidate.id === port),
  );
  return {
    x: node.x + NODE_WIDTH,
    y: node.y + NODE_HEADER + NODE_SUMMARY + 5 + index * PORT_ROW + PORT_ROW / 2,
  };
}

/** Whether `to` comes after `from`, through any path of edges. */
function reaches(graph: BuilderGraph, from: string, to: string): boolean {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === to) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const edge of graph.edges) if (edge.from === current) stack.push(edge.to);
  }
  return false;
}

export function canConnect(graph: BuilderGraph, from: string, port: string, to: string): boolean {
  if (from === to) return false;
  const target = graph.nodes.find((node) => node.id === to);
  if (target === undefined || target.type === "trigger") return false;
  if (graph.edges.some((edge) => edge.from === from && edge.port === port && edge.to === to)) {
    return false;
  }
  return !reaches(graph, to, from);
}

/** Steps that always finish before `nodeId` starts. */
export function ancestors(graph: BuilderGraph, nodeId: string): ReadonlySet<string> {
  const found = new Set<string>();
  const stack = [nodeId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const edge of graph.edges) {
      if (edge.to === current && !found.has(edge.from)) {
        found.add(edge.from);
        stack.push(edge.from);
      }
    }
  }
  return found;
}

export function triggerOf(graph: BuilderGraph): TriggerNode | undefined {
  return graph.nodes.find((node): node is TriggerNode => node.type === "trigger");
}

/**
 * Steps in the order they run, as waves: every step of a wave waits for all earlier waves, and
 * the steps of one wave run side by side. Steps the trigger cannot reach are left out.
 */
export function runWaves(graph: BuilderGraph): ReadonlyArray<ReadonlyArray<string>> {
  const trigger = triggerOf(graph);
  if (trigger === undefined) return [];
  const level = new Map<string, number>([[trigger.id, 0]]);
  const reachable = new Set<string>();
  const stack = [trigger.id];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const edge of graph.edges) {
      if (edge.from === current && !reachable.has(edge.to)) {
        reachable.add(edge.to);
        stack.push(edge.to);
      }
    }
  }
  const order = graph.nodes.filter((node) => reachable.has(node.id)).map((node) => node.id);
  // Longest path from the trigger; the graph has no cycles, so this settles.
  for (let pass = 0; pass < order.length; pass += 1) {
    let changed = false;
    for (const edge of graph.edges) {
      const fromLevel = level.get(edge.from);
      if (fromLevel === undefined || !reachable.has(edge.to)) continue;
      if ((level.get(edge.to) ?? 0) < fromLevel + 1) {
        level.set(edge.to, fromLevel + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const waves: string[][] = [];
  for (const id of order) {
    const at = (level.get(id) ?? 1) - 1;
    (waves[at] ??= []).push(id);
  }
  return waves.filter((wave) => wave !== undefined);
}

export type GraphProblem =
  | { readonly code: "no-trigger" }
  | { readonly code: "no-steps" }
  | { readonly code: "unreachable"; readonly nodeId: string }
  | { readonly code: "no-project"; readonly nodeId: string }
  | { readonly code: "no-thread"; readonly nodeId: string }
  | { readonly code: "bad-continue"; readonly nodeId: string }
  | { readonly code: "empty-brief"; readonly nodeId: string }
  | { readonly code: "few-choices"; readonly nodeId: string }
  | { readonly code: "bad-source"; readonly nodeId: string }
  | { readonly code: "no-duration"; readonly nodeId: string }
  | { readonly code: "bad-key"; readonly nodeId: string }
  | { readonly code: "trigger-incomplete"; readonly nodeId: string }
  | {
      readonly code: "unknown-placeholder";
      readonly nodeId: string;
      readonly placeholder: string;
    }
  | { readonly code: "not-earlier"; readonly nodeId: string; readonly placeholder: string };

function placeholdersIn(text: string): ReadonlyArray<string> {
  return Array.from(text.matchAll(PLACEHOLDER), (match) => match[1] ?? "");
}

function triggerComplete(trigger: TriggerConfig): boolean {
  switch (trigger.kind) {
    case "every":
      return trigger.every.trim() !== "";
    case "daily":
    case "monthly":
      return /^\d{1,2}:\d{2}$/.test(trigger.time.trim());
    case "webhook":
      return /^[a-z0-9][a-z0-9-]*$/.test(trigger.hook);
    case "issue":
    case "pullRequest":
      return trigger.project.trim() !== "";
    default:
      return true;
  }
}

export function validateGraph(graph: BuilderGraph): ReadonlyArray<GraphProblem> {
  const problems: GraphProblem[] = [];
  const trigger = triggerOf(graph);
  if (trigger === undefined) return [{ code: "no-trigger" }];
  if (!triggerComplete(trigger.trigger)) {
    problems.push({ code: "trigger-incomplete", nodeId: trigger.id });
  }
  const steps = graph.nodes.filter((node) => node.type !== "trigger");
  if (steps.length === 0) problems.push({ code: "no-steps" });
  const reachable = new Set(runWaves(graph).flat());
  const keys = new Map<string, number>();
  for (const node of graph.nodes) keys.set(node.key, (keys.get(node.key) ?? 0) + 1);
  const byKey = new Map(graph.nodes.map((node) => [node.key, node]));
  const checkText = (node: BuilderNode, text: string) => {
    const before = ancestors(graph, node.id);
    for (const placeholder of placeholdersIn(text)) {
      if (placeholder === "trigger" || (placeholder === "memory" && graph.memory)) continue;
      const referenced = byKey.get(placeholder);
      if (referenced === undefined || referenced.type === "trigger") {
        problems.push({ code: "unknown-placeholder", nodeId: node.id, placeholder });
      } else if (!before.has(referenced.id)) {
        problems.push({ code: "not-earlier", nodeId: node.id, placeholder });
      }
    }
  };
  for (const node of steps) {
    if (!reachable.has(node.id)) problems.push({ code: "unreachable", nodeId: node.id });
    if (
      !/^[a-z0-9][a-z0-9-]*$/.test(node.key) ||
      RESERVED_KEYS.has(node.key) ||
      (keys.get(node.key) ?? 0) > 1
    ) {
      problems.push({ code: "bad-key", nodeId: node.id });
    }
    switch (node.type) {
      case "agent": {
        if (node.target.kind === "new" && node.target.project.trim() === "") {
          problems.push({ code: "no-project", nodeId: node.id });
        }
        if (node.target.kind === "thread" && node.target.threadId === "") {
          problems.push({ code: "no-thread", nodeId: node.id });
        }
        if (node.target.kind === "continue") {
          const from = node.target.from;
          const source = graph.nodes.find((candidate) => candidate.id === from);
          if (source?.type !== "agent" || !ancestors(graph, node.id).has(from)) {
            problems.push({ code: "bad-continue", nodeId: node.id });
          }
        }
        if (node.brief.trim() === "") problems.push({ code: "empty-brief", nodeId: node.id });
        checkText(node, node.brief);
        break;
      }
      case "approval":
        if (node.choices.filter((choice) => choice.trim() !== "").length < 2) {
          problems.push({ code: "few-choices", nodeId: node.id });
        }
        checkText(node, node.question);
        break;
      case "condition":
        if (!ancestors(graph, node.id).has(node.source)) {
          problems.push({ code: "bad-source", nodeId: node.id });
        }
        break;
      case "delay":
        if (node.duration.trim() === "") problems.push({ code: "no-duration", nodeId: node.id });
        break;
    }
  }
  return problems;
}

/** The agent node a continued thread started in, following `continue` back to its source. */
export function threadOrigin(graph: BuilderGraph, node: AgentNode): AgentNode {
  let current = node;
  const seen = new Set<string>();
  while (current.target.kind === "continue" && !seen.has(current.id)) {
    seen.add(current.id);
    const from = current.target.from;
    const next = graph.nodes.find(
      (candidate): candidate is AgentNode => candidate.id === from && candidate.type === "agent",
    );
    if (next === undefined) break;
    current = next;
  }
  return current;
}

export function removeNode(graph: BuilderGraph, nodeId: string): BuilderGraph {
  return {
    ...graph,
    nodes: graph.nodes
      .filter((node) => node.id !== nodeId)
      .map((node) =>
        node.type === "agent" && node.target.kind === "continue" && node.target.from === nodeId
          ? { ...node, target: { kind: "new", project: "" } }
          : node,
      ),
    edges: graph.edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId),
  };
}

function replaceNode(graph: BuilderGraph, next: BuilderNode): BuilderGraph {
  const ports = new Set(outputPorts(next).map((port) => port.id));
  return {
    ...graph,
    nodes: graph.nodes.map((node) => (node.id === next.id ? next : node)),
    // Edges from a choice that is gone go with it.
    edges: graph.edges.filter((edge) => edge.from !== next.id || ports.has(edge.port)),
  };
}

const snap = (value: number) => Math.round(value / GRID) * GRID;

/**
 * Applies an edit to one step. A reference name that still matches the old title follows a new
 * title, and other steps' `{{name}}` references follow a renamed step.
 */
export function updateNode(graph: BuilderGraph, next: BuilderNode): BuilderGraph {
  const previous = graph.nodes.find((node) => node.id === next.id);
  if (previous === undefined) return graph;
  const followsTitle =
    next.type !== "trigger" &&
    next.key === previous.key &&
    next.label !== previous.label &&
    previous.key === uniqueKey(graph, previous.label, previous.id);
  const renamed: BuilderNode = followsTitle
    ? { ...next, key: uniqueKey(graph, next.label, next.id) }
    : next;
  const updated = replaceNode(graph, renamed);
  if (renamed.key === previous.key || previous.type === "trigger") return updated;
  const from = `{{${previous.key}}}`;
  const to = `{{${renamed.key}}}`;
  return {
    ...updated,
    nodes: updated.nodes.map((node) => {
      switch (node.type) {
        case "agent":
          return { ...node, brief: node.brief.replaceAll(from, to) };
        case "approval":
          return { ...node, question: node.question.replaceAll(from, to) };
        case "condition":
          return { ...node, value: node.value.replaceAll(from, to) };
        default:
          return node;
      }
    }),
  };
}

export function createNode(
  graph: BuilderGraph,
  type: Exclude<BuilderNodeType, "trigger">,
  label: string,
  at: { readonly x: number; readonly y: number },
  /** An approval's first two answers. */
  choices: readonly [string, string],
): BuilderNode {
  const base = { id: newId("node"), x: snap(at.x), y: snap(at.y), label };
  const key = uniqueKey(graph, label);
  switch (type) {
    case "agent":
      return {
        ...base,
        key,
        type,
        target: { kind: "new", project: "" },
        brief: "",
        memory: graph.memory,
        timeout: "",
      };
    case "approval":
      return { ...base, key, type, question: "", choices, timeout: "" };
    case "condition":
      return { ...base, key, type, source: "", test: "contains", value: "" };
    case "delay":
      return { ...base, key, type, duration: "1 hour" };
  }
}

const SPACING = 48;

function overlapsAny(graph: BuilderGraph, node: BuilderNode): boolean {
  return graph.nodes.some(
    (other) =>
      other.id !== node.id &&
      node.x < other.x + NODE_WIDTH + SPACING &&
      other.x < node.x + NODE_WIDTH + SPACING &&
      node.y < other.y + nodeHeight(other) + SPACING / 2 &&
      other.y < node.y + nodeHeight(node) + SPACING / 2,
  );
}

/**
 * Adds a step. After a selected step it goes to that step's right, wired from its first answer
 * with nothing attached yet; otherwise it stays where it was made. Either way it moves down until
 * it covers no other box.
 */
export function appendNode(graph: BuilderGraph, node: BuilderNode, after?: string): BuilderGraph {
  const parent = graph.nodes.find((candidate) => candidate.id === after);
  const start: BuilderNode =
    parent === undefined ? node : { ...node, x: parent.x + NODE_WIDTH + 80, y: parent.y };
  const step = snap(nodeHeight(start) / 2 + SPACING / 2);
  let y = start.y;
  for (let tries = 0; tries < 100 && overlapsAny(graph, { ...start, y }); tries += 1) y += step;
  const placed: BuilderNode = { ...start, y };
  const nodes = [...graph.nodes, placed];
  if (parent === undefined) return { ...graph, nodes };
  const ports = outputPorts(parent);
  const port =
    ports.find(
      (candidate) =>
        !graph.edges.some((edge) => edge.from === parent.id && edge.port === candidate.id),
    ) ?? ports[0];
  if (port === undefined) return { ...graph, nodes };
  return {
    ...graph,
    nodes,
    edges: [...graph.edges, { id: newId("edge"), from: parent.id, port: port.id, to: placed.id }],
  };
}

function blankGraph(name: string, startLabel: string): BuilderGraph {
  return {
    name,
    description: "",
    memory: false,
    nodes: [
      {
        id: newId("node"),
        type: "trigger",
        x: 80,
        y: 160,
        label: startLabel,
        key: "start",
        trigger: { kind: "manual" },
      },
    ],
    edges: [],
  };
}

export interface TemplateModels {
  readonly claude?: ModelSelection | undefined;
  readonly gemini?: ModelSelection | undefined;
  readonly codex?: ModelSelection | undefined;
}

export type TemplateId = "blank" | "story" | "monthly-mail" | "pull-request-review";

/** Titles a template gives its steps, in the reader's language. */
export interface TemplateCopy {
  readonly start: string;
  readonly writeStory: string;
  readonly drawPictures: string;
  readonly buildViewer: string;
  readonly storyDescription: string;
  readonly firstOfMonth: string;
  readonly reviewMail: string;
  readonly prepareDraft: string;
  readonly checkDraft: string;
  readonly reviseDraft: string;
  readonly mailDescription: string;
  readonly looksGood: string;
  readonly needsChanges: string;
  readonly newPullRequest: string;
  readonly claudeReview: string;
  readonly codexReview: string;
  readonly geminiReview: string;
  readonly combineReviews: string;
  readonly postQuestion: string;
  readonly postReview: string;
  readonly post: string;
  readonly skip: string;
  readonly reviewDescription: string;
}

interface AgentSpec {
  readonly label: string;
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly brief: string;
  readonly model?: ModelSelection | undefined;
  readonly continueFrom?: string;
  readonly memory?: boolean;
}

function agentNode(spec: AgentSpec, ids: Map<string, string>): AgentNode {
  const id = newId("node");
  ids.set(spec.key, id);
  return {
    id,
    type: "agent",
    x: spec.x,
    y: spec.y,
    label: spec.label,
    key: spec.key,
    target:
      spec.continueFrom === undefined
        ? { kind: "new", project: "", ...(spec.model ? { model: spec.model } : {}) }
        : { kind: "continue", from: ids.get(spec.continueFrom) ?? "" },
    brief: spec.brief,
    memory: spec.memory ?? false,
    timeout: "",
  };
}

const edge = (from: string, to: string, port = "out"): BuilderEdge => ({
  id: newId("edge"),
  from,
  port,
  to,
});

/**
 * A ready-made graph to start from. Projects are left for the person to pick. Instructions and
 * questions stay in English: they are prompts the person edits, like a scheduled task's prompt.
 */
export function templateGraph(
  template: TemplateId,
  name: string,
  models: TemplateModels,
  copy: TemplateCopy,
): BuilderGraph {
  const blank = blankGraph(name, copy.start);
  const start = blank.nodes[0]!;
  const ids = new Map<string, string>();
  switch (template) {
    case "blank":
      return blank;
    case "story": {
      const write = agentNode(
        {
          label: copy.writeStory,
          key: "story",
          x: 400,
          y: 120,
          model: models.claude,
          brief:
            "Write a short illustrated story about: {{trigger}}\n\nSave it as story.md in this project. End it with a list of 4 to 6 picture descriptions. Reply with the file path and the list.",
        },
        ids,
      );
      const draw = agentNode(
        {
          label: copy.drawPictures,
          key: "pictures",
          x: 720,
          y: 120,
          model: models.gemini,
          brief:
            "Make one picture for each description below. Save them in assets/ in this project and reply with the file names.\n\n{{story}}",
        },
        ids,
      );
      const build = agentNode(
        {
          label: copy.buildViewer,
          key: "viewer",
          x: 1040,
          y: 120,
          continueFrom: "story",
          brief:
            "The pictures are ready:\n\n{{pictures}}\n\nBuild story.html, a page that shows the story with its pictures. Reply with the file path.",
        },
        ids,
      );
      return {
        ...blank,
        description: copy.storyDescription,
        nodes: [start, write, draw, build],
        edges: [edge(start.id, write.id), edge(write.id, draw.id), edge(draw.id, build.id)],
      };
    }
    case "monthly-mail": {
      const trigger = {
        ...start,
        label: copy.firstOfMonth,
        trigger: { kind: "monthly" as const, day: 1, time: "09:00" },
      };
      const review = agentNode(
        {
          label: copy.reviewMail,
          key: "review",
          x: 400,
          y: 120,
          model: models.gemini,
          memory: true,
          brief:
            "Use the Gmail tools to read last month's mail about bills, payments, salary and investments. List amounts, due dates and anything that needs action. Compare with the notes in memory. Do not send or delete anything.",
        },
        ids,
      );
      const draft = agentNode(
        {
          label: copy.prepareDraft,
          key: "draft",
          x: 720,
          y: 120,
          continueFrom: "review",
          memory: true,
          brief:
            "Write a summary and a plan for this month, and save it as an email draft to me with the Gmail tools. Do not send it. Reply with the draft's subject.",
        },
        ids,
      );
      const check: ApprovalNode = {
        id: newId("node"),
        type: "approval",
        x: 1040,
        y: 120,
        label: copy.checkDraft,
        key: "check",
        question: "The draft is ready: {{draft}}",
        choices: [copy.looksGood, copy.needsChanges],
        timeout: "7 days",
      };
      const revise = agentNode(
        {
          label: copy.reviseDraft,
          key: "revise",
          x: 1360,
          y: 200,
          continueFrom: "review",
          memory: true,
          brief:
            "Revise the draft as asked: {{check}}\n\nKeep it a draft. Do not send it. Note in memory what to do differently next month.",
        },
        ids,
      );
      return {
        ...blank,
        description: copy.mailDescription,
        memory: true,
        nodes: [trigger, review, draft, check, revise],
        edges: [
          edge(trigger.id, review.id),
          edge(review.id, draft.id),
          edge(draft.id, check.id),
          edge(check.id, revise.id, "c1"),
        ],
      };
    }
    case "pull-request-review": {
      const trigger = {
        ...start,
        label: copy.newPullRequest,
        trigger: { kind: "pullRequest" as const, project: "" },
      };
      const brief = (reviewer: string) =>
        `Review this pull request as ${reviewer}. Look for bugs, missing tests and unclear code. Do not change files or post comments. Reply with your findings, most severe first.\n\n{{trigger}}`;
      const claude = agentNode(
        {
          label: copy.claudeReview,
          key: "claude-review",
          x: 400,
          y: 20,
          model: models.claude,
          brief: brief("Claude"),
        },
        ids,
      );
      const codex = agentNode(
        {
          label: copy.codexReview,
          key: "codex-review",
          x: 400,
          y: 180,
          model: models.codex,
          brief: brief("Codex"),
        },
        ids,
      );
      const gemini = agentNode(
        {
          label: copy.geminiReview,
          key: "gemini-review",
          x: 400,
          y: 340,
          model: models.gemini,
          brief: brief("Gemini"),
        },
        ids,
      );
      const combine = agentNode(
        {
          label: copy.combineReviews,
          key: "combined",
          x: 740,
          y: 180,
          model: models.claude,
          brief:
            "Merge these three reviews into one list, without duplicates, most severe first. Check each finding against the code and drop the ones that are wrong.\n\nClaude:\n{{claude-review}}\n\nCodex:\n{{codex-review}}\n\nGemini:\n{{gemini-review}}",
        },
        ids,
      );
      const approve: ApprovalNode = {
        id: newId("node"),
        type: "approval",
        x: 1060,
        y: 180,
        label: copy.postQuestion,
        key: "post-review",
        question: "Post this review on the pull request?\n\n{{combined}}",
        choices: [copy.post, copy.skip],
        timeout: "3 days",
      };
      const post = agentNode(
        {
          label: copy.postReview,
          key: "posted",
          x: 1380,
          y: 140,
          continueFrom: "combined",
          brief: "Post the combined review as one comment on the pull request.",
        },
        ids,
      );
      return {
        ...blank,
        description: copy.reviewDescription,
        nodes: [trigger, claude, codex, gemini, combine, approve, post],
        edges: [
          edge(trigger.id, claude.id),
          edge(trigger.id, codex.id),
          edge(trigger.id, gemini.id),
          edge(claude.id, combine.id),
          edge(codex.id, combine.id),
          edge(gemini.id, combine.id),
          edge(combine.id, approve.id),
          edge(approve.id, post.id, "c0"),
        ],
      };
    }
  }
}
