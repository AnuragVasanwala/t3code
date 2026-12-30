import { useAtomValue } from "@effect/atom-react";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { WorkflowDefinitionProblem } from "@t3tools/contracts/workflow";
import { createModelSelection } from "@t3tools/shared/model";
import { Link, useBlocker, useNavigate, useSearch } from "@tanstack/react-router";
import { getMessages, T, useGT } from "gt-react";
import {
  ListIcon,
  PlayIcon,
  PlusIcon,
  SaveIcon,
  TriangleAlertIcon,
  WorkflowIcon,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { isElectron } from "~/env";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { cn, randomUUID } from "~/lib/utils";
import { providerInstanceEntriesFor, type ProviderInstanceEntry } from "~/providerInstances";
import { useProjects, useQuietThreadShells } from "~/state/entities";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { providersIgnoringCheckedAtAtom, serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { useActiveProfileEnvironmentId } from "../profiles/profileView";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { NodeTypeIcon } from "./builderNodeVisuals";
import { WorkflowCanvas, type CanvasHandle, type CanvasSelection } from "./WorkflowCanvas";
import { WorkflowInspector } from "./WorkflowInspector";
import {
  memoryDirFor,
  nextBuilderFile,
  parseBuilderFile,
  renderBuilderFile,
  workflowFileName,
  type BuilderFile,
} from "./workflowCodegen";
import {
  appendNode,
  createNode,
  nodeHeight,
  removeNode,
  templateGraph,
  threadOrigin,
  triggerOf,
  validateGraph,
  type BuilderGraph,
  type BuilderNode,
  type BuilderNodeType,
  type GraphProblem,
  type TemplateId,
  type TriggerConfig,
} from "./workflowGraph";

export interface WorkflowBuilderSearch {
  readonly env?: string | undefined;
  readonly file?: string | undefined;
}

function defaultModelFor(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  driver: string,
): ModelSelection | undefined {
  const entry = entries.find(
    (candidate) => candidate.driverKind === driver && candidate.enabled && candidate.isAvailable,
  );
  const model = entry?.models.find((candidate) => candidate.isDefault) ?? entry?.models[0];
  return entry && model ? createModelSelection(entry.instanceId, model.slug) : undefined;
}

/** The builder's workflows and a canvas for one of them, on the shown profile's server. */
export function WorkflowBuilderPage() {
  const gt = useGT();
  const search = useSearch({ from: "/_chat/workflow-builder" });
  const navigate = useNavigate();
  const profileEnvironmentId = useActiveProfileEnvironmentId();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentId =
    (search.env === undefined ? null : EnvironmentId.make(search.env)) ??
    profileEnvironmentId ??
    primaryEnvironmentId;
  const [draft, setDraft] = useState<{ file: string; graph: BuilderGraph } | null>(null);

  if (environmentId === null) {
    return (
      <SidebarInset className="h-dvh min-h-0 overflow-hidden">
        <p className="p-6 text-sm text-muted-foreground">
          <T>Connect to a server to build workflows.</T>
        </p>
      </SidebarInset>
    );
  }
  return (
    <BuilderForEnvironment
      key={environmentId}
      environmentId={environmentId}
      file={search.file ?? null}
      draft={draft}
      onDraft={setDraft}
      onOpen={(file) =>
        void navigate({
          to: "/workflow-builder",
          search: { ...(search.env ? { env: search.env } : {}), ...(file ? { file } : {}) },
        })
      }
      title={gt`Workflow builder`}
    />
  );
}

function BuilderForEnvironment(props: {
  readonly environmentId: EnvironmentId;
  readonly file: string | null;
  readonly draft: { file: string; graph: BuilderGraph } | null;
  readonly onDraft: (draft: { file: string; graph: BuilderGraph } | null) => void;
  readonly onOpen: (file: string | null) => void;
  readonly title: string;
}) {
  const gt = useGT();
  const { environmentId } = props;
  const query = useEnvironmentQuery(
    serverEnvironment.workflowDefinition({ environmentId, input: {} }),
  );
  const enabled = useEnvironmentSettings(environmentId, (settings) => settings.workflowsEnabled);
  const settings = useEnvironmentSettings(environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const threads = useQuietThreadShells().filter(
    (thread) =>
      thread.environmentId === environmentId &&
      thread.archivedAt === null &&
      thread.lineage.parentThreadId === null,
  );
  const [naming, setNaming] = useState<{ name: string; template: TemplateId } | null>(null);

  const directory = query.data?.directory ?? null;
  const builderFiles = (query.data?.files ?? []).flatMap((file) => {
    const parsed = parseBuilderFile(file.source);
    return parsed === null ? [] : [{ file, parsed }];
  });
  const otherNames = new Set((query.data?.files ?? []).map((file) => file.name));
  const open = builderFiles.find((candidate) => candidate.file.name === props.file) ?? null;
  const draftOpen = props.draft !== null && props.draft.file === props.file && open === null;

  const templates: ReadonlyArray<{ value: TemplateId; label: string }> = [
    { value: "blank", label: gt`Blank` },
    { value: "story", label: gt`Story to web page (Claude, Gemini)` },
    { value: "monthly-mail", label: gt`Monthly mail review (Gemini)` },
    { value: "pull-request-review", label: gt`Pull request review (three agents)` },
  ];
  const create = () => {
    if (naming === null) return;
    const name = naming.name.replace(/^-+|-+$/g, "");
    if (name === "" || otherNames.has(workflowFileName(name))) return;
    const graph = templateGraph(
      naming.template,
      name,
      {
        claude: defaultModelFor(entries, "claudeAgent"),
        gemini: defaultModelFor(entries, "antigravity"),
        codex: defaultModelFor(entries, "codex"),
      },
      {
        start: gt`Start`,
        writeStory: gt`Write the story`,
        drawPictures: gt`Draw the pictures`,
        buildViewer: gt`Build the viewer`,
        storyDescription: gt`Claude writes a story, Gemini draws it, Claude builds a page for it.`,
        firstOfMonth: gt`1st of the month`,
        reviewMail: gt`Review last month's mail`,
        prepareDraft: gt`Prepare the draft`,
        checkDraft: gt`Check the draft`,
        reviseDraft: gt`Revise the draft`,
        mailDescription: gt`Gemini reviews last month's mail and prepares a draft for you to check.`,
        looksGood: gt`Looks good`,
        needsChanges: gt`Needs changes`,
        newPullRequest: gt`New pull request`,
        claudeReview: gt`Claude review`,
        codexReview: gt`Codex review`,
        geminiReview: gt`Gemini review`,
        combineReviews: gt`Combine the reviews`,
        postQuestion: gt`Post the review?`,
        postReview: gt`Post the review`,
        post: gt`Post`,
        skip: gt`Skip`,
        reviewDescription: gt`Three agents review each new pull request; you decide whether to post.`,
      },
    );
    const file = workflowFileName(name);
    setNaming(null);
    props.onDraft({ file, graph });
    props.onOpen(file);
  };
  const nameTaken = naming !== null && otherNames.has(workflowFileName(naming.name));

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkflowIcon className="size-4 text-muted-foreground" />
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium">{props.title}</h1>
          <Button size="sm" variant="outline" render={<Link to="/workflows" />}>
            <ListIcon />
            <T>Runs</T>
          </Button>
        </WorkspacePageHeader>
        {enabled ? null : (
          <div role="status" className="border-b bg-warning/10 px-4 py-2 text-xs text-foreground">
            <T>
              Workflows are off on this server, so saved workflows do not run yet. Turn them on in{" "}
              <Link to="/settings/labs" className="underline underline-offset-2">
                Settings, Labs
              </Link>
              .
            </T>
          </div>
        )}
        <div className="flex min-h-0 flex-1">
          <aside className="flex w-60 shrink-0 flex-col border-e">
            <div className="flex items-center gap-2 border-b px-3 py-2">
              <span className="flex-1 text-xs font-medium text-muted-foreground">
                <T>Workflows</T>
              </span>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`New workflow`}
                onClick={() => setNaming({ name: "", template: "blank" })}
              >
                <PlusIcon />
              </Button>
            </div>
            {naming !== null ? (
              <form
                className="space-y-2 border-b p-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  create();
                }}
              >
                <Input
                  size="sm"
                  dir="ltr"
                  autoFocus
                  aria-label={gt`Workflow name`}
                  placeholder="monthly-report"
                  value={naming.name}
                  onChange={(event) =>
                    setNaming({
                      ...naming,
                      name: event.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-"),
                    })
                  }
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setNaming(null);
                  }}
                />
                <Select
                  value={naming.template}
                  onValueChange={(value) => {
                    const next = templates.find((template) => template.value === value);
                    if (next) setNaming({ ...naming, template: next.value });
                  }}
                >
                  <SelectTrigger size="sm" className="w-full" aria-label={gt`Start from`}>
                    <SelectValue>
                      {templates.find((template) => template.value === naming.template)?.label}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="start" alignItemWithTrigger={false}>
                    {templates.map((template) => (
                      <SelectItem hideIndicator key={template.value} value={template.value}>
                        {template.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
                {nameTaken ? (
                  <p className="text-xs text-destructive-foreground">
                    <T>A workflow file with this name already exists.</T>
                  </p>
                ) : null}
                <div className="flex justify-end gap-1">
                  <Button size="compact" variant="ghost" onClick={() => setNaming(null)}>
                    <T>Cancel</T>
                  </Button>
                  <Button
                    size="compact"
                    type="submit"
                    disabled={naming.name.replace(/-/g, "") === "" || nameTaken}
                  >
                    <T context="verb, create the workflow">Create</T>
                  </Button>
                </div>
              </form>
            ) : null}
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {draftOpen && props.draft ? (
                <WorkflowListItem
                  name={props.draft.graph.name}
                  detail={gt`Not saved yet`}
                  trigger={triggerOf(props.draft.graph)?.trigger}
                  active
                  onClick={() => props.onOpen(props.draft?.file ?? null)}
                />
              ) : null}
              {builderFiles.map(({ file, parsed }) => {
                const graph = parsed.versions.at(-1)?.graph;
                return (
                  <WorkflowListItem
                    key={file.name}
                    name={parsed.name}
                    detail={file.problems.length > 0 ? gt`Does not load` : null}
                    trigger={graph === undefined ? undefined : triggerOf(graph)?.trigger}
                    active={file.name === props.file}
                    onClick={() => props.onOpen(file.name)}
                  />
                );
              })}
              {builderFiles.length === 0 && !draftOpen ? (
                <p className="p-3 text-xs text-muted-foreground">
                  <T>No workflows made here yet. Press + to start one from a template.</T>
                </p>
              ) : null}
            </div>
          </aside>
          {directory !== null && (open !== null || (draftOpen && props.draft)) ? (
            <BuilderEditor
              key={props.file ?? ""}
              environmentId={environmentId}
              directory={directory}
              existing={open?.parsed ?? null}
              loadProblems={open?.file.problems ?? []}
              initial={open?.parsed.versions.at(-1)?.graph ?? props.draft!.graph}
              enabled={enabled}
              entries={entries}
              projects={projects}
              threads={threads}
              takenNames={otherNames}
              onSaved={(file) => {
                props.onDraft(null);
                if (file !== props.file) props.onOpen(file);
              }}
            />
          ) : (
            <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
              <WorkflowIcon className="size-8 text-muted-foreground" />
              <p className="max-w-md text-sm text-muted-foreground">
                {query.error && directory === null ? (
                  query.error
                ) : (
                  <T>
                    Pick a workflow, or start a new one. A workflow starts on a schedule, a webhook,
                    a new issue or pull request, or by hand, and passes work from one agent to the
                    next.
                  </T>
                )}
              </p>
              <Button size="sm" onClick={() => setNaming({ name: "", template: "blank" })}>
                <PlusIcon />
                <T>New workflow</T>
              </Button>
            </div>
          )}
        </div>
      </div>
    </SidebarInset>
  );
}

function useTriggerText() {
  const gt = useGT();
  return (trigger: TriggerConfig | undefined, projectTitle: (path: string) => string) => {
    if (trigger === undefined) return "";
    switch (trigger.kind) {
      case "manual":
        return gt`Started by hand`;
      case "every":
        return gt`Every ${{ interval: trigger.every }}`;
      case "daily":
        return trigger.weekdays.length === 0 || trigger.weekdays.length === 7
          ? gt`Every day at ${{ time: trigger.time }}`
          : gt`At ${{ time: trigger.time }} on ${{ count: trigger.weekdays.length }} days a week`;
      case "monthly":
        return gt`Day ${{ day: trigger.day }} of each month at ${{ time: trigger.time }}`;
      case "webhook":
        return gt`Webhook ${{ hook: trigger.hook }}`;
      case "issue":
        return gt`New issue in ${{ project: projectTitle(trigger.project) }}`;
      case "pullRequest":
        return gt`New pull request in ${{ project: projectTitle(trigger.project) }}`;
    }
  };
}

function WorkflowListItem(props: {
  readonly name: string;
  readonly detail: string | null;
  readonly trigger: TriggerConfig | undefined;
  readonly active: boolean;
  readonly onClick: () => void;
}) {
  const triggerText = useTriggerText();
  return (
    <button
      type="button"
      className={cn(
        "flex w-full flex-col items-start gap-0.5 rounded-md px-2.5 py-2 text-start hover:bg-accent/60 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        props.active && "bg-accent",
      )}
      onClick={props.onClick}
    >
      <span className="w-full truncate font-mono text-sm">{props.name}</span>
      <span className="w-full truncate text-xs text-foreground/75">
        {props.detail ?? triggerText(props.trigger, (path) => path.split(/[\\/]/).at(-1) ?? path)}
      </span>
    </button>
  );
}

const STEP_TYPES: ReadonlyArray<Exclude<BuilderNodeType, "trigger">> = [
  "agent",
  "approval",
  "condition",
  "delay",
];

function BuilderEditor(props: {
  readonly environmentId: EnvironmentId;
  readonly directory: string;
  readonly existing: BuilderFile | null;
  readonly loadProblems: ReadonlyArray<WorkflowDefinitionProblem>;
  readonly initial: BuilderGraph;
  readonly enabled: boolean;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReturnType<typeof useQuietThreadShells>;
  readonly takenNames: ReadonlySet<string>;
  readonly onSaved: (file: string) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [graph, setGraph] = useState(props.initial);
  const [saved, setSaved] = useState(
    props.existing === null ? null : JSON.stringify(props.initial),
  );
  const [selection, setSelection] = useState<CanvasSelection>(null);
  const [saving, setSaving] = useState(false);
  const [problems, setProblems] = useState<ReadonlyArray<WorkflowDefinitionProblem>>(
    props.loadProblems,
  );
  const [running, setRunning] = useState<string | null>(null);
  const canvas = useRef<CanvasHandle | null>(null);
  const save = useAtomCommand(serverEnvironment.saveWorkflowDefinition, {
    label: "workflow builder save",
  });
  const start = useAtomCommand(serverEnvironment.startWorkflowRun, { label: "workflow start" });
  const canSave = useAtomValue(
    serverEnvironment.saveWorkflowDefinition.permissionAtom(props.environmentId),
  );
  const triggerText = useTriggerText();

  const dirty = saved !== JSON.stringify(graph);
  const graphProblems = validateGraph(graph);
  const problemNodeIds = new Set(
    graphProblems.flatMap((problem) => ("nodeId" in problem ? [problem.nodeId] : [])),
  );
  const isNew = props.existing === null;
  const fileName = workflowFileName(graph.name);
  const nameTaken = isNew && props.takenNames.has(fileName);
  const memoryPath = graph.memory ? `${memoryDirFor(props.directory, graph.name)}/MEMORY.md` : null;
  const projectTitle = (path: string) =>
    props.projects.find((project) => project.workspaceRoot === path)?.title ??
    (path === "" ? gt`no project` : (path.split(/[\\/]/).at(-1) ?? path));
  const nodeLabel = (id: string) => graph.nodes.find((node) => node.id === id)?.label ?? "";

  useBlocker({
    shouldBlockFn: async () =>
      dirty &&
      !(await (requestConfirmDialog(
        gt`Leave without saving? Your changes to this workflow will be lost.`,
        {
          variant: "destructive",
        },
      ) ?? Promise.resolve(false))),
    enableBeforeUnload: () => dirty,
  });

  const problemText = (problem: GraphProblem): string => {
    const label = "nodeId" in problem ? nodeLabel(problem.nodeId) : "";
    switch (problem.code) {
      case "no-trigger":
        return gt`The workflow has no start.`;
      case "no-steps":
        return gt`Add at least one step after the start.`;
      case "unreachable":
        return gt`${{ step: label }} is not connected to the start.`;
      case "no-project":
        return gt`${{ step: label }} needs a project.`;
      case "no-thread":
        return gt`${{ step: label }} needs a thread.`;
      case "bad-continue":
        return gt`${{ step: label }} continues a step that does not run before it.`;
      case "empty-brief":
        return gt`${{ step: label }} has no instructions.`;
      case "few-choices":
        return gt`${{ step: label }} needs at least two answers.`;
      case "bad-source":
        return gt`${{ step: label }} checks a step that does not run before it.`;
      case "no-duration":
        return gt`${{ step: label }} needs a duration.`;
      case "bad-key":
        return gt`${{ step: label }} needs a unique reference name.`;
      case "trigger-incomplete":
        return gt`The start is not fully set up.`;
      case "unknown-placeholder":
        return gt`${{ step: label }} uses ${{ placeholder: `{{${problem.placeholder}}}` }}, which no step has.`;
      case "not-earlier":
        return gt`${{ step: label }} uses ${{ placeholder: `{{${problem.placeholder}}}` }} from a step that does not finish before it.`;
    }
  };

  const entryFor = (instanceId: string | undefined) =>
    instanceId === undefined
      ? undefined
      : props.entries.find((entry) => entry.instanceId === instanceId);

  const renderSummary = (node: BuilderNode) => {
    const lines: string[] = [];
    switch (node.type) {
      case "trigger":
        lines.push(triggerText(node.trigger, projectTitle));
        if (graph.memory) lines.push(gt`Keeps shared memory`);
        break;
      case "agent": {
        const target = node.target;
        if (target.kind === "new") {
          lines.push(projectTitle(target.project));
          const entry = entryFor(target.model?.instanceId);
          lines.push(
            entry && target.model
              ? `${entry.displayName} · ${entry.models.find((model) => model.slug === target.model?.model)?.name ?? target.model.model}`
              : gt`Project default model`,
          );
        } else if (target.kind === "continue") {
          lines.push(gt`Continues ${{ step: nodeLabel(target.from) }}`);
          lines.push(node.brief.split("\n")[0] ?? "");
        } else {
          lines.push(gt`In ${{ thread: target.title || gt`a thread` }}`);
          lines.push(node.brief.split("\n")[0] ?? "");
        }
        break;
      }
      case "approval":
        lines.push(node.question.split("\n")[0] || gt`No question yet`);
        break;
      case "condition":
        lines.push(
          node.test === "isEmpty"
            ? gt`If ${{ step: nodeLabel(node.source) || "…" }} replied nothing`
            : node.test === "contains"
              ? gt`If ${{ step: nodeLabel(node.source) || "…" }} says "${{ text: node.value }}"`
              : gt`If ${{ step: nodeLabel(node.source) || "…" }} does not say "${{ text: node.value }}"`,
        );
        break;
      case "delay":
        lines.push(gt`Waits ${{ duration: node.duration }}`);
        break;
    }
    return lines.map((line, index) => (
      // oxlint-disable-next-line react/no-array-index-key -- fixed summary lines
      <span key={index} className="block truncate">
        {line}
      </span>
    ));
  };

  const renderBadge = (node: BuilderNode) => {
    if (node.type !== "agent") return null;
    const origin = threadOrigin(graph, node);
    const model = origin.target.kind === "new" ? origin.target.model : undefined;
    const entry = entryFor(model?.instanceId);
    if (entry === undefined) return null;
    return (
      <ProviderInstanceIcon
        driverKind={entry.driverKind as ProviderDriverKind}
        displayName={entry.displayName}
        accentColor={entry.accentColor}
        size="compact"
        className="size-4 shrink-0"
      />
    );
  };

  const portLabel = (node: BuilderNode, port: string, label: string | null) =>
    label ?? (port === "yes" ? gt`Yes` : port === "no" ? gt`No` : gt`Next`);

  const addStep = (type: Exclude<BuilderNodeType, "trigger">) => {
    const labels = {
      agent: gt`Agent`,
      approval: gt`Ask me`,
      condition: gt`Check a reply`,
      delay: gt`Wait`,
    };
    const at = canvas.current?.center() ?? { x: 400, y: 160 };
    const node = createNode(graph, type, labels[type], at, [gt`Continue`, gt`Stop`]);
    // With no step selected, the new one continues the workflow from the last step that leads nowhere.
    const after =
      selection?.kind === "node"
        ? selection.id
        : graph.nodes.findLast(
            (candidate) => !graph.edges.some((edge) => edge.from === candidate.id),
          )?.id;
    const next = appendNode(graph, node, after);
    const placed = next.nodes.find((candidate) => candidate.id === node.id) ?? node;
    setGraph(next);
    setSelection({ kind: "node", id: node.id });
    canvas.current?.reveal({ x: placed.x, y: placed.y, height: nodeHeight(placed) });
  };

  const deleteSelection = () => {
    if (selection === null) return;
    if (selection.kind === "edge") {
      setGraph({ ...graph, edges: graph.edges.filter((edge) => edge.id !== selection.id) });
    } else {
      const node = graph.nodes.find((candidate) => candidate.id === selection.id);
      if (node === undefined || node.type === "trigger") return;
      setGraph(removeNode(graph, node.id));
    }
    setSelection(null);
  };

  const saveNow = async () => {
    if (saving || !canSave || graphProblems.length > 0 || nameTaken || graph.name === "") return;
    setSaving(true);
    const file = nextBuilderFile(props.existing, graph, props.directory);
    const result = await save({
      environmentId: props.environmentId,
      input: { name: fileName, source: renderBuilderFile(file) },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setProblems([{ message: atomCommandFailureMessage(result, await getMessages()) }]);
      }
      return;
    }
    setProblems(result.value.problems);
    if (!result.value.changed) return;
    setSaved(JSON.stringify(graph));
    props.onSaved(fileName);
  };

  const runNow = async () => {
    if (running === null) return;
    const result = await start({
      environmentId: props.environmentId,
      input: {
        workflow: graph.name,
        input: { manual: true, input: running },
        idempotencyKey: `builder-${randomUUID()}`,
      },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not start the workflow`,
            description: atomCommandFailureMessage(result, await getMessages()),
          }),
        );
      }
      return;
    }
    setRunning(null);
    void navigate({
      to: "/workflows",
      search: { env: props.environmentId, run: result.value.runId },
    });
  };

  const canRun = !isNew && !dirty && props.enabled && problems.length === 0;

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-2">
        <span className="me-1 text-xs text-muted-foreground">
          <T>Add</T>
        </span>
        {STEP_TYPES.map((type) => (
          <Button key={type} size="compact" variant="outline" onClick={() => addStep(type)}>
            <NodeTypeIcon node={{ type }} className="size-4 rounded-sm [&_svg]:size-2.5" />
            {type === "agent"
              ? gt`Agent`
              : type === "approval"
                ? gt`Ask me`
                : type === "condition"
                  ? gt`Check a reply`
                  : gt`Wait`}
          </Button>
        ))}
        <span className="flex-1" />
        <span className="text-xs text-foreground/75" role="status">
          {saving
            ? gt`Saving…`
            : dirty
              ? isNew
                ? gt`Not saved yet`
                : gt`Unsaved changes`
              : problems.length > 0
                ? gt`Saved, but it does not run yet`
                : gt`Saved`}
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={!canRun}
          onClick={() => setRunning(running === null ? "" : null)}
        >
          <PlayIcon />
          <T>Run now</T>
        </Button>
        <Button
          size="sm"
          disabled={
            !dirty ||
            saving ||
            !canSave ||
            graphProblems.length > 0 ||
            nameTaken ||
            graph.name === ""
          }
          onClick={() => void saveNow()}
        >
          <SaveIcon />
          <T context="verb, save the workflow">Save</T>
        </Button>
      </div>
      {running !== null ? (
        <form
          className="flex items-center gap-2 border-b bg-muted/30 px-3 py-2"
          onSubmit={(event) => {
            event.preventDefault();
            void runNow();
          }}
        >
          <Input
            size="sm"
            autoFocus
            value={running}
            aria-label={gt`What this run should work on`}
            placeholder={gt`Optional: what this run should work on. Steps see it as {{trigger}}.`}
            onChange={(event) => setRunning(event.target.value)}
          />
          <Button size="sm" type="submit">
            <T context="verb, start the workflow run">Start</T>
          </Button>
        </form>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <WorkflowCanvas
          graph={graph}
          selection={selection}
          problemNodeIds={problemNodeIds}
          onChange={setGraph}
          onSelect={setSelection}
          onDelete={deleteSelection}
          renderSummary={renderSummary}
          renderBadge={renderBadge}
          portLabel={portLabel}
          handleRef={canvas}
        />
        <aside className="w-80 shrink-0 overflow-y-auto border-s">
          <WorkflowInspector
            environmentId={props.environmentId}
            graph={graph}
            selection={selection}
            nameLocked={!isNew}
            memoryPath={memoryPath}
            projects={props.projects}
            threads={props.threads}
            onChange={setGraph}
            onDelete={deleteSelection}
          />
        </aside>
      </div>
      {graphProblems.length > 0 || problems.length > 0 || nameTaken ? (
        <section
          aria-label={gt`To fix before this workflow can run`}
          className="max-h-32 shrink-0 overflow-y-auto border-t bg-muted/30 px-3 py-2 text-xs"
        >
          <ul className="flex flex-col gap-0.5">
            {nameTaken ? (
              <ProblemLine tone="error">
                <T>A workflow file with this name already exists. Pick another name.</T>
              </ProblemLine>
            ) : null}
            {graphProblems.map((problem, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- problems are recomputed on every edit and have no identity
              <ProblemLine key={index} tone="warning">
                {"nodeId" in problem ? (
                  <button
                    type="button"
                    className="min-h-6 rounded-sm text-start underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    onClick={() => setSelection({ kind: "node", id: problem.nodeId })}
                  >
                    {problemText(problem)}
                  </button>
                ) : (
                  problemText(problem)
                )}
              </ProblemLine>
            ))}
            {problems.map((problem, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- server problems have no identity
              <ProblemLine key={index} tone="error">
                {problem.message}
              </ProblemLine>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function ProblemLine({ tone, children }: { tone: "warning" | "error"; children: ReactNode }) {
  return (
    <li className="flex min-h-6 items-center gap-1.5 text-foreground/85">
      <TriangleAlertIcon
        aria-hidden
        className={cn("size-3 shrink-0", tone === "error" ? "text-error" : "text-warning")}
      />
      <span className="min-w-0">{children}</span>
    </li>
  );
}
