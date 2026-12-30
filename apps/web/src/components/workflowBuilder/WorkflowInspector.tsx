import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { createModelSelection } from "@t3tools/shared/model";
import { T, useGT } from "gt-react";
import { PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { providersIgnoringCheckedAtAtom } from "~/state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { NodeTypeIcon } from "./builderNodeVisuals";
import type { CanvasSelection } from "./WorkflowCanvas";
import {
  ancestors,
  canConnect,
  newId,
  outputPorts,
  updateNode,
  type AgentNode,
  type AgentTarget,
  type ApprovalNode,
  type BuilderGraph,
  type BuilderNode,
  type ConditionNode,
  type ConditionTest,
  type DelayNode,
  type TriggerConfig,
  type TriggerKind,
  type TriggerNode,
} from "./workflowGraph";

const keyText = (value: string) => value.toLowerCase().replace(/[^a-z0-9-]+/g, "-");

function Field(props: {
  readonly label: ReactNode;
  readonly hint?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="text-xs font-medium text-foreground">{props.label}</div>
      {props.children}
      {props.hint ? <p className="text-xs text-muted-foreground">{props.hint}</p> : null}
    </div>
  );
}

function SelectField<V extends string>(props: {
  readonly value: V;
  readonly options: ReadonlyArray<{ readonly value: V; readonly label: string }>;
  readonly onChange: (value: V) => void;
  readonly ariaLabel: string;
  readonly placeholder?: string;
}) {
  const current = props.options.find((option) => option.value === props.value);
  return (
    <Select
      value={props.value}
      onValueChange={(value) => {
        const next = props.options.find((option) => option.value === value);
        if (next) props.onChange(next.value);
      }}
    >
      <SelectTrigger size="sm" className="w-full" aria-label={props.ariaLabel}>
        <SelectValue>{current?.label ?? props.placeholder ?? ""}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="start" alignItemWithTrigger={false}>
        {props.options.map((option) => (
          <SelectItem hideIndicator key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function PlaceholderChips(props: {
  readonly keys: ReadonlyArray<string>;
  readonly onInsert: (key: string) => void;
}) {
  if (props.keys.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {props.keys.map((key) => (
        <Button key={key} size="compact" variant="outline" onClick={() => props.onInsert(key)}>
          <span className="font-mono">{`{{${key}}}`}</span>
        </Button>
      ))}
    </div>
  );
}

const insert = (text: string, key: string) =>
  `${text}${text === "" || /\s$/.test(text) ? "" : " "}{{${key}}}`;

export function WorkflowInspector(props: {
  readonly environmentId: EnvironmentId;
  readonly graph: BuilderGraph;
  readonly selection: CanvasSelection;
  readonly nameLocked: boolean;
  readonly memoryPath: string | null;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onChange: (graph: BuilderGraph) => void;
  readonly onDelete: () => void;
}) {
  const gt = useGT();
  const { graph, selection } = props;
  const node =
    selection?.kind === "node"
      ? graph.nodes.find((candidate) => candidate.id === selection.id)
      : undefined;
  const edge =
    selection?.kind === "edge"
      ? graph.edges.find((candidate) => candidate.id === selection.id)
      : undefined;
  const update = (next: BuilderNode) => props.onChange(updateNode(graph, next));

  if (edge !== undefined) {
    const from = graph.nodes.find((candidate) => candidate.id === edge.from);
    const to = graph.nodes.find((candidate) => candidate.id === edge.to);
    return (
      <div className="space-y-4 p-4">
        <h2 className="text-sm font-semibold">
          <T>Connection</T>
        </h2>
        <p className="text-sm text-muted-foreground">
          {gt`From ${{ from: from?.label ?? "" }} to ${{ to: to?.label ?? "" }}.`}
        </p>
        <Button size="sm" variant="outline" onClick={props.onDelete}>
          <Trash2Icon />
          <T>Remove connection</T>
        </Button>
      </div>
    );
  }

  if (node === undefined) {
    return (
      <div className="space-y-5 p-4">
        <h2 className="text-sm font-semibold">
          <T>Workflow</T>
        </h2>
        <Field
          label={<T>Name</T>}
          hint={
            props.nameLocked ? (
              <T>The name is fixed once saved: runs and webhooks find the workflow by it.</T>
            ) : (
              <T>Lowercase letters, digits and dashes. It is also the file's name.</T>
            )
          }
        >
          <Input
            size="sm"
            dir="ltr"
            value={graph.name}
            disabled={props.nameLocked}
            aria-label={gt`Workflow name`}
            onChange={(event) => props.onChange({ ...graph, name: keyText(event.target.value) })}
          />
        </Field>
        <Field label={<T>Description</T>}>
          <Textarea
            rows={3}
            value={graph.description}
            aria-label={gt`Description`}
            onChange={(event) => props.onChange({ ...graph, description: event.target.value })}
          />
        </Field>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="text-xs font-medium">
              <T>Shared memory</T>
            </div>
            <p className="text-xs text-muted-foreground">
              <T>
                A Markdown file kept between runs. Agent steps with memory on read it first and add
                what later runs should know.
              </T>
            </p>
            {graph.memory && props.memoryPath ? (
              <code className="block break-all text-xs text-muted-foreground">
                {props.memoryPath}
              </code>
            ) : null}
          </div>
          <Switch
            checked={graph.memory}
            aria-label={gt`Shared memory`}
            onCheckedChange={(checked) => props.onChange({ ...graph, memory: Boolean(checked) })}
          />
        </div>
        <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
          <p>
            <T>
              Add steps from the toolbar. A new step follows the selected step, or the last one. To
              connect steps yourself, drag from a step's right-hand dot, or select a step and pick
              what comes next under Then. Steps that share an earlier step run side by side; a step
              with several inputs waits for all of them.
            </T>
          </p>
          <p>
            <T>
              In instructions, write {"{{trigger}}"} for what started the run and {"{{step-name}}"}{" "}
              for an earlier step's reply.
            </T>
          </p>
        </div>
      </div>
    );
  }

  const before = ancestors(graph, node.id);
  const earlier = graph.nodes.filter(
    (candidate) => before.has(candidate.id) && candidate.type !== "trigger",
  );
  const placeholderKeys = [
    "trigger",
    ...(graph.memory ? ["memory"] : []),
    ...earlier.map((candidate) => candidate.key),
  ];

  return (
    <div className="space-y-5 p-4">
      <div className="flex items-center gap-2">
        <NodeTypeIcon node={node} />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{node.label}</h2>
        {node.type === "trigger" ? null : (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Delete step`}
            onClick={props.onDelete}
          >
            <Trash2Icon />
          </Button>
        )}
      </div>
      <Field label={<T>Title</T>}>
        <Input
          size="sm"
          value={node.label}
          aria-label={gt`Title`}
          onChange={(event) => update({ ...node, label: event.target.value })}
        />
      </Field>
      {node.type === "trigger" ? null : (
        <Field
          label={<T>Reference name</T>}
          hint={gt`Later steps use this step's reply as ${{ placeholder: `{{${node.key}}}` }}.`}
        >
          <Input
            size="sm"
            dir="ltr"
            value={node.key}
            aria-label={gt`Reference name`}
            onChange={(event) => update({ ...node, key: keyText(event.target.value) })}
          />
        </Field>
      )}
      {node.type === "trigger" ? (
        <TriggerFields node={node} projects={props.projects} onChange={update} />
      ) : node.type === "agent" ? (
        <AgentFields
          environmentId={props.environmentId}
          graph={graph}
          node={node}
          earlier={earlier}
          placeholderKeys={placeholderKeys}
          projects={props.projects}
          threads={props.threads}
          onChange={update}
        />
      ) : node.type === "approval" ? (
        <ApprovalFields node={node} placeholderKeys={placeholderKeys} onChange={update} />
      ) : node.type === "condition" ? (
        <ConditionFields node={node} earlier={earlier} onChange={update} />
      ) : (
        <DelayFields node={node} onChange={update} />
      )}
      <NextSteps graph={graph} node={node} onChange={props.onChange} />
    </div>
  );
}

/**
 * What runs after a step, per way out of it. The canvas connects steps by dragging; this does the
 * same from the keyboard or with single clicks.
 */
function NextSteps(props: {
  readonly graph: BuilderGraph;
  readonly node: BuilderNode;
  readonly onChange: (graph: BuilderGraph) => void;
}) {
  const gt = useGT();
  const { graph, node } = props;
  const ports = outputPorts(node);
  const portName = (port: (typeof ports)[number]) =>
    port.label ?? (port.id === "yes" ? gt`If yes` : port.id === "no" ? gt`If no` : null);
  return (
    <Field
      label={<T>Then</T>}
      hint={ports.length > 1 ? null : gt`Steps picked here start when this one finishes.`}
    >
      <div className="space-y-3">
        {ports.map((port) => {
          const name = portName(port);
          const edges = graph.edges.filter(
            (edge) => edge.from === node.id && edge.port === port.id,
          );
          const options = graph.nodes
            .filter((candidate) => canConnect(graph, node.id, port.id, candidate.id))
            .map((candidate) => ({ value: candidate.id, label: candidate.label }));
          return (
            <div key={port.id} className="space-y-1.5">
              {name === null ? null : (
                <div className="truncate text-xs text-muted-foreground" dir="auto">
                  {name}
                </div>
              )}
              {edges.length > 0 ? (
                <ul className="space-y-1">
                  {edges.map((edge) => {
                    const target = graph.nodes.find((candidate) => candidate.id === edge.to);
                    if (target === undefined) return null;
                    return (
                      <li key={edge.id} className="flex min-w-0 items-center gap-2">
                        <NodeTypeIcon
                          node={target}
                          className="size-4 rounded-sm [&_svg]:size-2.5"
                        />
                        <span className="min-w-0 flex-1 truncate text-sm" dir="auto">
                          {target.label}
                        </span>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          aria-label={gt`Disconnect ${{ step: target.label }}`}
                          onClick={() =>
                            props.onChange({
                              ...graph,
                              edges: graph.edges.filter((other) => other.id !== edge.id),
                            })
                          }
                        >
                          <XIcon />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {options.length > 0 ? (
                <SelectField
                  value=""
                  options={options}
                  placeholder={edges.length > 0 ? gt`Add another step…` : gt`Pick a step…`}
                  ariaLabel={name === null ? gt`Next step` : gt`Next step: ${{ port: name }}`}
                  onChange={(to) =>
                    props.onChange({
                      ...graph,
                      edges: [
                        ...graph.edges,
                        { id: newId("edge"), from: node.id, port: port.id, to },
                      ],
                    })
                  }
                />
              ) : edges.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  <T>Add another step to the canvas to connect it here.</T>
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </Field>
  );
}

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

function TriggerFields(props: {
  readonly node: TriggerNode;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly onChange: (node: TriggerNode) => void;
}) {
  const gt = useGT();
  const trigger = props.node.trigger;
  const set = (next: TriggerConfig) => props.onChange({ ...props.node, trigger: next });
  const kinds: ReadonlyArray<{ value: TriggerKind; label: string }> = [
    { value: "manual", label: gt`Only when started by hand` },
    { value: "every", label: gt`On a repeating interval` },
    { value: "daily", label: gt`Every day at a set time` },
    { value: "monthly", label: gt`Once a month` },
    { value: "webhook", label: gt`When a webhook is called` },
    { value: "issue", label: gt`When an issue is opened` },
    { value: "pullRequest", label: gt`When a pull request is opened` },
  ];
  const defaults: Record<TriggerKind, TriggerConfig> = {
    manual: { kind: "manual" },
    every: { kind: "every", every: "1 hour" },
    daily: { kind: "daily", time: "09:00", weekdays: [] },
    monthly: { kind: "monthly", day: 1, time: "09:00" },
    webhook: { kind: "webhook", hook: "run" },
    issue: { kind: "issue", project: props.projects[0]?.workspaceRoot ?? "" },
    pullRequest: { kind: "pullRequest", project: props.projects[0]?.workspaceRoot ?? "" },
  };
  const dayNames = [gt`Sun`, gt`Mon`, gt`Tue`, gt`Wed`, gt`Thu`, gt`Fri`, gt`Sat`];
  return (
    <>
      <Field
        label={<T>Starts</T>}
        hint={<T>Every workflow can also be started by hand with Run now.</T>}
      >
        <SelectField
          value={trigger.kind}
          options={kinds}
          ariaLabel={gt`What starts the workflow`}
          onChange={(kind) => set(kind === trigger.kind ? trigger : defaults[kind])}
        />
      </Field>
      {trigger.kind === "every" ? (
        <Field label={<T>Interval</T>} hint={<T>For example 15 minutes, 2 hours or 1 day.</T>}>
          <Input
            size="sm"
            value={trigger.every}
            aria-label={gt`Interval`}
            onChange={(event) => set({ ...trigger, every: event.target.value })}
          />
        </Field>
      ) : null}
      {trigger.kind === "daily" || trigger.kind === "monthly" ? (
        <Field label={<T>Time</T>} hint={<T>24-hour time on this computer's clock.</T>}>
          <Input
            size="sm"
            type="time"
            value={trigger.time}
            aria-label={gt`Time`}
            onChange={(event) => set({ ...trigger, time: event.target.value })}
          />
        </Field>
      ) : null}
      {trigger.kind === "daily" ? (
        <Field label={<T>Days</T>} hint={<T>None selected means every day.</T>}>
          <div className="flex flex-wrap gap-1">
            {WEEKDAYS.map((day) => {
              const on = trigger.weekdays.includes(day);
              return (
                <Button
                  key={day}
                  size="compact"
                  variant={on ? "default" : "outline"}
                  aria-pressed={on}
                  onClick={() =>
                    set({
                      ...trigger,
                      weekdays: on
                        ? trigger.weekdays.filter((candidate) => candidate !== day)
                        : [...trigger.weekdays, day].toSorted(),
                    })
                  }
                >
                  {dayNames[day]}
                </Button>
              );
            })}
          </div>
        </Field>
      ) : null}
      {trigger.kind === "monthly" ? (
        <Field
          label={<T>Day of the month</T>}
          hint={<T>Days after the 28th are skipped in shorter months.</T>}
        >
          <Input
            size="sm"
            type="number"
            min={1}
            max={31}
            value={trigger.day}
            aria-label={gt`Day of the month`}
            onChange={(event) =>
              set({
                ...trigger,
                day: Math.min(31, Math.max(1, Math.round(Number(event.target.value) || 1))),
              })
            }
          />
        </Field>
      ) : null}
      {trigger.kind === "webhook" ? (
        <Field
          label={<T>Hook name</T>}
          hint={
            <T>
              Its address, with its secret, is shown by the command t3 workflow hooks. Set it up in
              the service that calls it.
            </T>
          }
        >
          <Input
            size="sm"
            dir="ltr"
            value={trigger.hook}
            aria-label={gt`Hook name`}
            onChange={(event) => set({ ...trigger, hook: keyText(event.target.value) })}
          />
        </Field>
      ) : null}
      {trigger.kind === "issue" || trigger.kind === "pullRequest" ? (
        <Field
          label={<T>Project</T>}
          hint={<T>Checked about once a minute, for items opened after the workflow is saved.</T>}
        >
          <ProjectSelect
            projects={props.projects}
            value={trigger.project}
            onChange={(project) => set({ ...trigger, project })}
          />
        </Field>
      ) : null}
    </>
  );
}

function ProjectSelect(props: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly value: string;
  readonly onChange: (path: string) => void;
}) {
  const gt = useGT();
  return (
    <SelectField
      value={props.value}
      placeholder={gt`Pick a project`}
      ariaLabel={gt`Project`}
      options={props.projects.map((project) => ({
        value: project.workspaceRoot,
        label: project.title,
      }))}
      onChange={props.onChange}
    />
  );
}

function AgentFields(props: {
  readonly environmentId: EnvironmentId;
  readonly graph: BuilderGraph;
  readonly node: AgentNode;
  readonly earlier: ReadonlyArray<BuilderNode>;
  readonly placeholderKeys: ReadonlyArray<string>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onChange: (node: AgentNode) => void;
}) {
  const gt = useGT();
  const { node } = props;
  const target = node.target;
  const setTarget = (next: AgentTarget) => props.onChange({ ...node, target: next });
  const earlierAgents = props.earlier.filter((candidate) => candidate.type === "agent");
  const modes: ReadonlyArray<{ value: AgentTarget["kind"]; label: string }> = [
    { value: "new", label: gt`A new thread in a project` },
    { value: "continue", label: gt`The thread of an earlier step` },
    { value: "thread", label: gt`A thread you already have` },
  ];
  return (
    <>
      <Field label={<T>Runs in</T>}>
        <SelectField
          value={target.kind}
          options={modes}
          ariaLabel={gt`Runs in`}
          onChange={(kind) => {
            if (kind === target.kind) return;
            setTarget(
              kind === "new"
                ? { kind, project: props.projects[0]?.workspaceRoot ?? "" }
                : kind === "continue"
                  ? { kind, from: earlierAgents.at(-1)?.id ?? "" }
                  : { kind, threadId: "", title: "" },
            );
          }}
        />
      </Field>
      {target.kind === "new" ? (
        <>
          <Field label={<T>Project</T>}>
            <ProjectSelect
              projects={props.projects}
              value={target.project}
              onChange={(project) => setTarget({ ...target, project })}
            />
          </Field>
          <AgentModelField
            environmentId={props.environmentId}
            target={target}
            project={props.projects.find((project) => project.workspaceRoot === target.project)}
            onChange={setTarget}
          />
          <Field label={<T>Permissions</T>}>
            <SelectField
              value={target.runtimeMode ?? ""}
              ariaLabel={gt`Permissions`}
              options={[
                { value: "", label: gt`Project default` },
                { value: "full-access", label: gt`Full access` },
                { value: "auto", label: gt`Auto` },
                { value: "auto-accept-edits", label: gt`Accept edits, ask for the rest` },
                { value: "approval-required", label: gt`Ask before every action` },
              ]}
              onChange={(value) =>
                setTarget({
                  ...target,
                  runtimeMode: value === "" ? undefined : (value as RuntimeMode),
                })
              }
            />
          </Field>
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs font-medium">
                <T>Separate worktree</T>
              </div>
              <p className="text-xs text-muted-foreground">
                <T>Use when other steps or runs may edit the same repository at once.</T>
              </p>
            </div>
            <Switch
              checked={target.worktreeBase !== undefined}
              aria-label={gt`Separate worktree`}
              onCheckedChange={(checked) =>
                setTarget({ ...target, worktreeBase: checked ? "main" : undefined })
              }
            />
          </div>
          {target.worktreeBase !== undefined ? (
            <Field label={<T>Base branch</T>}>
              <Input
                size="sm"
                dir="ltr"
                value={target.worktreeBase}
                aria-label={gt`Base branch`}
                onChange={(event) => setTarget({ ...target, worktreeBase: event.target.value })}
              />
            </Field>
          ) : null}
        </>
      ) : target.kind === "continue" ? (
        <Field
          label={<T>Step</T>}
          hint={<T>The agent keeps everything that thread already knows.</T>}
        >
          <SelectField
            value={target.from}
            placeholder={gt`Pick an earlier agent step`}
            ariaLabel={gt`Earlier step`}
            options={earlierAgents.map((candidate) => ({
              value: candidate.id,
              label: candidate.label,
            }))}
            onChange={(from) => setTarget({ ...target, from })}
          />
        </Field>
      ) : (
        <Field
          label={<T>Thread</T>}
          hint={<T>The thread's own provider, model and project are used.</T>}
        >
          <SelectField
            value={target.threadId}
            placeholder={gt`Pick a thread`}
            ariaLabel={gt`Thread`}
            options={props.threads.map((thread) => ({ value: thread.id, label: thread.title }))}
            onChange={(threadId) =>
              setTarget({
                kind: "thread",
                threadId,
                title: props.threads.find((thread) => thread.id === threadId)?.title ?? "",
              })
            }
          />
        </Field>
      )}
      <Field label={<T>Instructions</T>} hint={<T>Insert what earlier steps found:</T>}>
        <Textarea
          rows={8}
          value={node.brief}
          aria-label={gt`Instructions`}
          placeholder={gt`What this agent should do, and what to reply with.`}
          onChange={(event) => props.onChange({ ...node, brief: event.target.value })}
        />
      </Field>
      <PlaceholderChips
        keys={props.placeholderKeys}
        onInsert={(key) => props.onChange({ ...node, brief: insert(node.brief, key) })}
      />
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="text-xs font-medium">
            <T>Use shared memory</T>
          </div>
          <p className="text-xs text-muted-foreground">
            {props.graph.memory ? (
              <T>The agent reads the workflow's memory file first and may update it.</T>
            ) : (
              <T>Turn on shared memory in the workflow's settings first.</T>
            )}
          </p>
        </div>
        <Switch
          checked={node.memory && props.graph.memory}
          disabled={!props.graph.memory}
          aria-label={gt`Use shared memory`}
          onCheckedChange={(checked) => props.onChange({ ...node, memory: Boolean(checked) })}
        />
      </div>
      <Field label={<T>Time limit</T>} hint={<T>Optional, for example 2 hours.</T>}>
        <Input
          size="sm"
          value={node.timeout}
          aria-label={gt`Time limit`}
          onChange={(event) => props.onChange({ ...node, timeout: event.target.value })}
        />
      </Field>
    </>
  );
}

function AgentModelField(props: {
  readonly environmentId: EnvironmentId;
  readonly target: Extract<AgentTarget, { kind: "new" }>;
  readonly project: EnvironmentProject | undefined;
  readonly onChange: (target: AgentTarget) => void;
}) {
  const gt = useGT();
  const settings = useEnvironmentSettings(props.environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(props.environmentId));
  const entries = providerInstanceEntriesFor(providers, settings, props.project?.id ?? null);
  const selection = props.target.model;
  const fallback =
    entries.find((entry) => entry.enabled && entry.isAvailable && entry.models.length > 0) ??
    entries.find((entry) => entry.enabled) ??
    entries[0];
  const instanceId = (selection?.instanceId ?? fallback?.instanceId ?? "") as ProviderInstanceId;
  const model = selection?.model ?? "";
  const entry = entries.find((candidate) => candidate.instanceId === instanceId);
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    providers,
    instanceId,
    model,
  );
  return (
    <Field
      label={<T>Provider and model</T>}
      hint={selection === undefined ? <T>Not set: the project's default model is used.</T> : null}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <ProviderModelPicker
          environmentId={props.environmentId}
          activeInstanceId={instanceId}
          model={model}
          lockedProvider={null}
          instanceEntries={entries}
          modelOptionsByInstance={modelOptionsByInstance}
          isComposerOwned={false}
          triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
          {...(selection === undefined ? { triggerLabel: gt`Project default` } : {})}
          onInstanceModelChange={(nextInstance, nextModel) =>
            props.onChange({
              ...props.target,
              model: createModelSelection(nextInstance, nextModel),
            })
          }
        />
        {selection !== undefined && entry ? (
          <TraitsPicker
            provider={entry.driverKind}
            models={entry.models}
            model={model}
            modelOptions={selection.options ?? []}
            allowPromptInjectedEffort={false}
            includePlanAgent={selectsPlanAgent(selection.options)}
            triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
            onModelOptionsChange={(options) =>
              props.onChange({
                ...props.target,
                model: createModelSelection(instanceId, model, options),
              })
            }
          />
        ) : null}
        {selection !== undefined ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Use the project's default model`}
            onClick={() => props.onChange({ ...props.target, model: undefined })}
          >
            <XIcon />
          </Button>
        ) : null}
      </div>
    </Field>
  );
}

function ApprovalFields(props: {
  readonly node: ApprovalNode;
  readonly placeholderKeys: ReadonlyArray<string>;
  readonly onChange: (node: ApprovalNode) => void;
}) {
  const gt = useGT();
  const { node } = props;
  return (
    <>
      <Field
        label={<T>Question</T>}
        hint={<T>Shown under Needs you on the Workflows page. The first line is its title.</T>}
      >
        <Textarea
          rows={5}
          value={node.question}
          aria-label={gt`Question`}
          onChange={(event) => props.onChange({ ...node, question: event.target.value })}
        />
      </Field>
      <PlaceholderChips
        keys={props.placeholderKeys}
        onInsert={(key) => props.onChange({ ...node, question: insert(node.question, key) })}
      />
      <Field label={<T>Answers</T>} hint={<T>Each answer has its own output to connect.</T>}>
        <div className="space-y-1.5">
          {node.choices.map((choice, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- answers are edited in place and have no other identity
            <div key={index} className="flex items-center gap-1">
              <Input
                size="sm"
                value={choice}
                aria-label={gt`Answer ${{ number: index + 1 }}`}
                onChange={(event) =>
                  props.onChange({
                    ...node,
                    choices: node.choices.map((candidate, at) =>
                      at === index ? event.target.value : candidate,
                    ),
                  })
                }
              />
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Remove answer`}
                disabled={node.choices.length <= 2}
                onClick={() =>
                  props.onChange({
                    ...node,
                    choices: node.choices.filter((_, at) => at !== index),
                  })
                }
              >
                <XIcon />
              </Button>
            </div>
          ))}
          <Button
            size="compact"
            variant="outline"
            disabled={node.choices.length >= 6}
            onClick={() => props.onChange({ ...node, choices: [...node.choices, gt`Other`] })}
          >
            <PlusIcon />
            <T>Add answer</T>
          </Button>
        </div>
      </Field>
      <Field
        label={<T>Wait at most</T>}
        hint={<T>Optional. With no answer in time, nothing after this step runs.</T>}
      >
        <Input
          size="sm"
          value={node.timeout}
          aria-label={gt`Wait at most`}
          onChange={(event) => props.onChange({ ...node, timeout: event.target.value })}
        />
      </Field>
    </>
  );
}

function ConditionFields(props: {
  readonly node: ConditionNode;
  readonly earlier: ReadonlyArray<BuilderNode>;
  readonly onChange: (node: ConditionNode) => void;
}) {
  const gt = useGT();
  const { node } = props;
  const tests: ReadonlyArray<{ value: ConditionTest; label: string }> = [
    { value: "contains", label: gt`contains` },
    { value: "notContains", label: gt`does not contain` },
    { value: "isEmpty", label: gt`is empty` },
  ];
  return (
    <>
      <Field label={<T>If the reply of</T>}>
        <SelectField
          value={node.source}
          placeholder={gt`Pick an earlier step`}
          ariaLabel={gt`Step to check`}
          options={props.earlier.map((candidate) => ({
            value: candidate.id,
            label: candidate.label,
          }))}
          onChange={(source) => props.onChange({ ...node, source })}
        />
      </Field>
      <Field label={<T>Test</T>}>
        <SelectField
          value={node.test}
          options={tests}
          ariaLabel={gt`Test`}
          onChange={(test) => props.onChange({ ...node, test })}
        />
      </Field>
      {node.test === "isEmpty" ? null : (
        <Field label={<T>Text</T>} hint={<T>Upper and lower case are treated the same.</T>}>
          <Input
            size="sm"
            value={node.value}
            aria-label={gt`Text`}
            onChange={(event) => props.onChange({ ...node, value: event.target.value })}
          />
        </Field>
      )}
    </>
  );
}

function DelayFields(props: {
  readonly node: DelayNode;
  readonly onChange: (node: DelayNode) => void;
}) {
  const gt = useGT();
  return (
    <Field
      label={<T>Wait for</T>}
      hint={<T>For example 30 minutes or 2 days. The wait survives restarts.</T>}
    >
      <Input
        size="sm"
        value={props.node.duration}
        aria-label={gt`Wait for`}
        onChange={(event) => props.onChange({ ...props.node, duration: event.target.value })}
      />
    </Field>
  );
}
