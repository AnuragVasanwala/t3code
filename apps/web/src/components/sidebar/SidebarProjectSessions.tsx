import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { ProjectSession } from "@t3tools/contracts/projectSessions";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ChevronDownIcon, HistoryIcon } from "lucide-react";
import { useState } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { cn } from "~/lib/utils";
import { projectSessionResume, projectSessionsList } from "~/state/projectSessions";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";

const PAGE_COUNT = 5;
const ROW_CLASS_NAME =
  "group/session flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-start text-sm text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-disabled:cursor-default aria-disabled:opacity-60";

/** Folders the user opened or closed by hand; the rest follow `startOpen`. */
const OpenByProject = Schema.Record(Schema.String, Schema.Boolean);

const driverOf = (source: ProjectSession["source"]) =>
  ProviderDriverKind.make(source === "geminiCli" ? "antigravity" : source);

const providerName = (source: ProjectSession["source"]) =>
  PROVIDER_DISPLAY_NAMES[driverOf(source)] ?? source;

const sourceName = (source: ProjectSession["source"]) =>
  source === "geminiCli" ? "Gemini CLI" : providerName(source);

function SessionAge({ lastActiveAt }: { lastActiveAt: string }) {
  const age = useRelativeTimeState(lastActiveAt);
  return age.status === "relative" ? age.value : null;
}

/**
 * Sessions that ran in a project's folder outside T3 Code, below the folder's threads. Opening one
 * turns it into a thread; nothing runs until the user sends a message there.
 */
export function SidebarProjectSessions(props: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  folderRow: string;
  /** A project without threads shows its sessions right away. */
  startOpen: boolean;
  onOpenThread: (threadRef: ScopedThreadRef) => void;
}) {
  const { environmentId, projectId } = props;
  const gt = useGT();
  const query = useEnvironmentQuery(projectSessionsList({ environmentId, input: { projectId } }));
  const resume = useAtomCommand(projectSessionResume, { reportFailure: false });
  const canResume = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [openByProject, setOpenByProject] = useLocalStorage(
    "t3code:sidebar:earlier-sessions:v1",
    {},
    OpenByProject,
  );
  const [visibleCount, setVisibleCount] = useState(PAGE_COUNT);
  const [openingId, setOpeningId] = useState<string | null>(null);
  if (query.data === null || query.data.sessions.length === 0) return null;

  const { sessions, omittedCount } = query.data;
  const projectKey = `${environmentId}:${projectId}`;
  const open = openByProject[projectKey] ?? props.startOpen;
  const rowId = `${props.folderRow}:sessions:${projectKey}`;
  const hiddenCount = sessions.length - visibleCount;

  const openSession = async (session: ProjectSession) => {
    if (openingId !== null || !canResume) return;
    setOpeningId(session.sessionId);
    const { source, providerInstanceId, sessionId } = session;
    const result = await resume({
      environmentId,
      input: { projectId, source, providerInstanceId, sessionId },
    });
    setOpeningId(null);
    if (result._tag === "Success") {
      query.refresh();
      props.onOpenThread(scopeThreadRef(environmentId, result.value.threadId));
      return;
    }
    toastManager.add({
      type: "error",
      title: gt`Could not open this session`,
      description: gt`It may have been moved or deleted. The list was refreshed.`,
    });
    query.refresh();
  };

  return (
    <>
      <li className="list-none ps-3.5">
        <button
          type="button"
          data-sidebar-row={rowId}
          data-sidebar-parent={props.folderRow}
          aria-expanded={open}
          onClick={() => {
            setOpenByProject((current) => ({ ...current, [projectKey]: !open }));
            // Sessions started in a terminal meanwhile show up when the list is opened.
            if (!open) query.refresh();
          }}
          className={ROW_CLASS_NAME}
        >
          <HistoryIcon aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{gt`Earlier sessions`}</span>
          <span className="shrink-0 text-xs tabular-nums">{sessions.length + omittedCount}</span>
          <ChevronDownIcon
            aria-hidden
            className={cn("size-3 shrink-0 transition-transform", !open && "-rotate-90")}
          />
        </button>
      </li>
      {open
        ? sessions.slice(0, visibleCount).map((session) => {
            const title = session.title ?? gt`Untitled session`;
            const provider = providerName(session.source);
            return (
              <li key={`${session.source}:${session.sessionId}`} className="list-none ps-7">
                <SharedTooltipTrigger
                  render={
                    <button
                      type="button"
                      data-sidebar-row={`${rowId}:${session.sessionId}`}
                      data-sidebar-parent={rowId}
                      data-project-session={session.source}
                      aria-disabled={!canResume || openingId !== null}
                      onClick={() => void openSession(session)}
                      className={ROW_CLASS_NAME}
                    />
                  }
                  side="right"
                  label={
                    session.continuesFrom === "session"
                      ? gt`${{ title }}. Resumes this ${{ provider: sourceName(session.source) }} session.`
                      : gt`${{ title }}. From ${{ source: sourceName(session.source) }}. Continues as a new ${{ provider }} session that receives this conversation.`
                  }
                >
                  <ProviderInstanceIcon
                    driverKind={driverOf(session.source)}
                    displayName={sourceName(session.source)}
                    size="compact"
                    showBadge={false}
                    className="shrink-0"
                  />
                  <span className="min-w-0 flex-1 truncate" dir={textDirection(title)}>
                    {title}
                  </span>
                  {openingId === session.sessionId ? (
                    <span className="shrink-0 text-xs">{gt`Opening`}</span>
                  ) : (
                    <>
                      <span className="shrink-0 text-xs tabular-nums group-hover/session:hidden group-focus-visible/session:hidden">
                        <SessionAge lastActiveAt={session.lastActiveAt} />
                      </span>
                      <span
                        aria-hidden
                        className="hidden shrink-0 text-xs font-medium text-sidebar-foreground group-hover/session:inline group-focus-visible/session:inline"
                      >
                        {gt({ context: "verb, reopens an earlier session" })`Resume`}
                      </span>
                    </>
                  )}
                </SharedTooltipTrigger>
              </li>
            );
          })
        : null}
      {open && (hiddenCount > 0 || omittedCount > 0) ? (
        <li className="list-none ps-7">
          {hiddenCount > 0 ? (
            <button
              type="button"
              data-sidebar-row={`${rowId}:more`}
              data-sidebar-parent={rowId}
              onClick={() => setVisibleCount((count) => count + PAGE_COUNT * 4)}
              className={ROW_CLASS_NAME}
            >
              <ChevronDownIcon aria-hidden className="size-4 shrink-0" />
              {gt`Show ${{ count: Math.min(hiddenCount, PAGE_COUNT * 4) }} more`}
            </button>
          ) : (
            <p className="px-2.5 py-1 text-xs text-sidebar-muted-foreground">
              {gt`${{ count: omittedCount }} older sessions are not listed.`}
            </p>
          )}
        </li>
      ) : null}
    </>
  );
}
