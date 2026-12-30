import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import * as DateTime from "effect/DateTime";

export const ORCHESTRATOR_WORKSPACE_FILE = "context/workspace.md";

// Bounds keep the file small enough to load into every orchestrator session.
const DETAILED_PROJECT_LIMIT = 15;
const OPEN_THREAD_LIMIT = 15;
const SETTLED_THREAD_LIMIT = 5;
const PREVIEW_LENGTH = 160;

type ThreadState = "waiting for you" | "working" | "failed" | "idle" | "snoozed" | "settled";

function threadState(thread: EnvironmentThreadShell, now: number): ThreadState {
  if (thread.hasPendingApprovals || thread.hasPendingUserInput) return "waiting for you";
  if (isThreadWorking(thread)) return "working";
  if (thread.settledOverride === "settled") return "settled";
  if (thread.snoozedUntil !== null && Date.parse(thread.snoozedUntil) > now) return "snoozed";
  if (thread.runtime?.lastError) return "failed";
  return "idle";
}

const STATE_ORDER: Record<ThreadState, number> = {
  "waiting for you": 0,
  working: 1,
  failed: 2,
  idle: 3,
  snoozed: 4,
  settled: 5,
};

function lastActivity(thread: EnvironmentThreadShell): string {
  const message = thread.source.latestVisibleMessage;
  return message ? DateTime.formatIso(message.updatedAt) : thread.updatedAt;
}

function minute(iso: string): string {
  const time = Date.parse(iso);
  return Number.isNaN(time) ? iso : new Date(time).toISOString().slice(0, 16).replace("T", " ");
}

function oneLine(text: string, length: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
}

function threadLines(thread: EnvironmentThreadShell, state: ThreadState, detail: boolean) {
  const parts = [
    `**${oneLine(thread.title, 120) || "Untitled"}**`,
    `id \`${thread.id}\``,
    state,
    `${thread.modelSelection.instanceId} ${thread.modelSelection.model}`,
  ];
  if (thread.branch) parts.push(`branch \`${thread.branch}\``);
  const pullRequest = thread.pullRequests[0];
  if (pullRequest) parts.push(`PR #${pullRequest.number} ${pullRequest.url}`);
  parts.push(`last activity ${minute(lastActivity(thread))}`);
  const lines = [`- ${parts.join(" · ")}`];
  const message = thread.source.latestVisibleMessage;
  if (detail && message && message.text.trim() !== "") {
    lines.push(`  - Last ${message.role} message: ${oneLine(message.text, PREVIEW_LENGTH)}`);
  }
  return lines;
}

/**
 * The orchestrator's view of one environment: each project the app has loaded and its threads,
 * newest work first. Its own sessions are left out; it reads them with the T3 tools.
 */
export function renderOrchestratorWorkspace(input: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly orchestratorProjectId: string;
  readonly now: number;
}): string {
  const projects = input.projects.filter(
    (project) => project.id !== input.orchestratorProjectId && project.archivedAt == null,
  );
  const threadsByProject = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of input.threads) {
    if (thread.archivedAt !== null || thread.lineage.parentThreadId !== null) continue;
    const list = threadsByProject.get(thread.projectId);
    if (list) list.push(thread);
    else threadsByProject.set(thread.projectId, [thread]);
  }
  const latestOf = (project: EnvironmentProject) =>
    (threadsByProject.get(project.id) ?? []).reduce(
      (latest, thread) => (lastActivity(thread) > latest ? lastActivity(thread) : latest),
      "",
    );
  const ordered = projects.toSorted((left, right) => latestOf(right).localeCompare(latestOf(left)));

  const lines = [
    "# Workspace",
    "",
    "Projects loaded in T3 Code for this profile, with their threads. T3 Code rewrites this file",
    "while the app runs, so read it again for current state. Times are UTC. Subagent and archived",
    "threads are not listed; use the T3 tools for them. Sessions that ran outside T3 Code are not",
    "listed either; find them with t3_session_search.",
    "",
    `${ordered.length} projects.`,
  ];
  ordered.forEach((project, index) => {
    const threads = (threadsByProject.get(project.id) ?? [])
      .map((thread) => ({ thread, state: threadState(thread, input.now) }))
      .toSorted(
        (left, right) =>
          STATE_ORDER[left.state] - STATE_ORDER[right.state] ||
          lastActivity(right.thread).localeCompare(lastActivity(left.thread)),
      );
    const open = threads.filter((entry) => entry.state !== "settled");
    const settled = threads.filter((entry) => entry.state === "settled");
    lines.push(
      "",
      `## ${project.title}`,
      "",
      `- Project id: \`${project.id}\``,
      `- Folder: \`${project.workspaceRoot}\``,
      `- Threads: ${open.length} open, ${settled.length} settled`,
    );
    if (index >= DETAILED_PROJECT_LIMIT) return;
    if (open.length > 0) {
      lines.push("", "Open threads:", "");
      for (const entry of open.slice(0, OPEN_THREAD_LIMIT))
        lines.push(...threadLines(entry.thread, entry.state, true));
      if (open.length > OPEN_THREAD_LIMIT)
        lines.push(
          `- ${open.length - OPEN_THREAD_LIMIT} more: \`t3_thread_list\` with this project id.`,
        );
    }
    if (settled.length > 0) {
      lines.push("", "Recently settled:", "");
      for (const entry of settled.slice(0, SETTLED_THREAD_LIMIT))
        lines.push(...threadLines(entry.thread, entry.state, false));
      if (settled.length > SETTLED_THREAD_LIMIT)
        lines.push(
          `- ${settled.length - SETTLED_THREAD_LIMIT} older: \`t3_thread_list\` with this project id and \`settled: true\`.`,
        );
    }
  });
  if (ordered.length > DETAILED_PROJECT_LIMIT)
    lines.push(
      "",
      `Only the ${DETAILED_PROJECT_LIMIT} most recently active projects list their threads here.`,
    );
  return `${lines.join("\n")}\n`;
}
