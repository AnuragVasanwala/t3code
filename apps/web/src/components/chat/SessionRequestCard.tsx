import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type SessionReferenceKind,
  sessionReferenceKind,
  sessionRequestDisplay,
  type SessionRequestItem,
  sessionResumeNote,
} from "@t3tools/client-runtime/session-request";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import {
  SESSION_REQUEST_MAX_MESSAGE_CHARS,
  type SessionRequestAnswerInput,
  type SessionRequestFile,
  type SessionRequestReference,
  type SessionRequestTarget,
} from "@t3tools/contracts/sessionRequest";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  CalendarIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  CircleDotIcon,
  CircleMinusIcon,
  CircleXIcon,
  ExternalLinkIcon,
  FileTextIcon,
  GitBranchIcon,
  LinkIcon,
  LockIcon,
  type LucideIcon,
  MailIcon,
  MessagesSquareIcon,
  SendIcon,
  XIcon,
} from "lucide-react";
import { useId, useRef, useState } from "react";

import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { useTheme } from "~/hooks/useTheme";
import { formatBytes } from "~/lib/formatBytes";
import { cn } from "~/lib/utils";
import { useQuietThreadShell } from "~/state/entities";
import { projectSessionAnswerRequest } from "~/state/projectSessions";
import { useEnhancedAnimations } from "~/state/localIcons";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";
import { resolveThreadStatusPresentation } from "../sidebar/SidebarThreadRow";
import { ThreadStatusNow } from "../threadStatus/OpenThreadStatus";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { MiddleTruncate } from "../ui/middle-truncate";
import { Radio, RadioGroup } from "../ui/radio-group";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Textarea } from "../ui/textarea";
import { PierreEntryIcon } from "./PierreEntryIcon";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { WorkLogButton } from "./WorkLog";

const REFERENCE_ICONS: Readonly<Record<SessionReferenceKind, LucideIcon>> = {
  chat: MessagesSquareIcon,
  mail: MailIcon,
  calendar: CalendarIcon,
  document: FileTextIcon,
  issue: CircleDotIcon,
  code: GitBranchIcon,
  other: LinkIcon,
};

const ENDED_LOOKS = {
  completed: { Icon: CircleCheckIcon, tone: "text-success" },
  failed: { Icon: CircleXIcon, tone: "text-destructive" },
  "not-done": { Icon: CircleMinusIcon, tone: "text-icon-muted" },
} as const;

interface Draft {
  readonly targetId: ThreadId;
  readonly message: string;
  readonly removedFiles: ReadonlySet<string>;
  readonly removedReferences: ReadonlySet<number>;
}

/** The timeline unmounts rows that scroll away; an edited prompt must still be there after. */
const drafts = new Map<TurnItemId, Draft>();

const providerName = (target: SessionRequestTarget) =>
  PROVIDER_DISPLAY_NAMES[target.driver] ?? target.driver;

/** Only web links open; an agent chose this address. */
function webUrl(url: string | undefined): string | null {
  if (url === undefined || !URL.canParse(url)) return null;
  return /^https?:$/.test(new URL(url).protocol) ? url : null;
}

/** An agent's ask to give another session work: the user edits and sends it, or declines. */
export function SessionRequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly item: SessionRequestItem;
  readonly visibility: OrchestrationV2ProjectedTurnItem["visibility"];
}) {
  const m = useMessages();
  const { environmentId, item } = props;
  const display = sessionRequestDisplay(item, props.visibility, m);
  if (display.kind === "pending") {
    return <PendingSessionRequest environmentId={environmentId} item={item} />;
  }
  return <AnsweredSessionRequest environmentId={environmentId} item={item} display={display} />;
}

function PendingSessionRequest(props: {
  readonly environmentId: EnvironmentId;
  readonly item: SessionRequestItem;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, item } = props;
  const answer = useAtomCommand(projectSessionAnswerRequest, { reportFailure: false });
  const canAnswer = useAtomValue(projectSessionAnswerRequest.permissionAtom(environmentId));
  const [draft, setDraft] = useState<Draft>(
    () =>
      drafts.get(item.id) ?? {
        targetId: item.targets[0]!.id,
        message: item.message,
        removedFiles: new Set(),
        removedReferences: new Set(),
      },
  );
  const [submitting, setSubmitting] = useState<"send" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Two clicks can land before a render.
  const inFlight = useRef(false);
  const messageId = useId();

  const change = (patch: Partial<Draft>) => {
    const next = { ...draft, ...patch };
    drafts.set(item.id, next);
    setDraft(next);
    setError(null);
  };
  const target = item.targets.find(({ id }) => id === draft.targetId) ?? item.targets[0]!;
  const files = item.files.filter(({ path }) => !draft.removedFiles.has(path));
  const references = item.references.flatMap((reference, index) =>
    draft.removedReferences.has(index) ? [] : [{ reference, index }],
  );
  const disabled = submitting !== null || !canAnswer;
  const canSend = !disabled && draft.message.trim() !== "";
  const resumeNote = sessionResumeNote(target, providerName(target), m);

  const submit = async (reply: SessionRequestAnswerInput["answer"]) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSubmitting(reply.type);
    setError(null);
    const result = await answer({
      environmentId,
      input: { threadId: item.threadId, turnItemId: item.id, answer: reply },
    }).finally(() => {
      inFlight.current = false;
      setSubmitting(null);
    });
    if (result._tag === "Success") {
      drafts.delete(item.id);
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    setError(failure instanceof Error ? failure.message : gt`The message could not be sent.`);
  };
  const send = () => {
    if (!canSend) return;
    void submit({
      type: "send",
      targetId: target.id,
      message: draft.message.trim(),
      files: files.map(({ path }) => path),
      references: references.map(({ index }) => index),
    });
  };

  const title =
    item.targets.length > 1 ? gt`Which session should get this?` : gt`Send this to a session?`;
  return (
    <section
      data-v2-item-type={item.type}
      aria-label={title}
      className="flex min-w-0 flex-col rounded-xl border border-border/60 bg-card p-1"
    >
      <div className="flex min-h-9 min-w-0 items-center gap-2 px-2.5 pb-1">
        <SendIcon aria-hidden className="size-4 shrink-0 text-icon-muted" />
        <h3 className="min-w-0 flex-1 text-sm font-medium text-foreground">{title}</h3>
      </div>
      <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-background p-2.5">
        {item.targets.length > 1 ? (
          <RadioGroup
            aria-label={title}
            value={target.id}
            onValueChange={(id) => change({ targetId: id as ThreadId })}
            disabled={disabled}
          >
            <div className="flex min-w-0 flex-col gap-1">
              {item.targets.map((candidate) => (
                <div
                  key={candidate.id}
                  className={cn(
                    "flex min-w-0 items-center rounded-lg border pe-1.5",
                    candidate.id === target.id
                      ? "border-ring/60 bg-accent/40"
                      : "border-transparent",
                  )}
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-1.5 ps-2">
                    <Radio value={candidate.id} />
                    <TargetSummary target={candidate} />
                  </label>
                  <TargetState environmentId={environmentId} target={candidate} />
                </div>
              ))}
            </div>
          </RadioGroup>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5 px-1">
            <TargetSummary target={target} />
            <TargetState environmentId={environmentId} target={target} />
          </div>
        )}

        <p dir="auto" className="min-w-0 px-1 text-sm wrap-anywhere text-muted-foreground">
          {item.reason}
        </p>

        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={messageId} className="px-1 text-xs font-medium text-muted-foreground">
            <T>Message</T>
          </label>
          <Textarea
            id={messageId}
            size="sm"
            value={draft.message}
            maxLength={SESSION_REQUEST_MAX_MESSAGE_CHARS}
            disabled={disabled}
            onChange={(event) => change({ message: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                send();
              }
            }}
          />
        </div>

        {files.length > 0 ? (
          <RequestList label={gt`Files`}>
            {files.map((file) => (
              <FileRow
                key={file.path}
                file={file}
                disabled={disabled}
                onRemove={() =>
                  change({ removedFiles: new Set([...draft.removedFiles, file.path]) })
                }
              />
            ))}
          </RequestList>
        ) : null}
        {references.length > 0 ? (
          <RequestList label={gt`References`}>
            {references.map(({ reference, index }) => (
              <ReferenceRow
                key={index}
                reference={reference}
                disabled={disabled}
                onRemove={() =>
                  change({ removedReferences: new Set([...draft.removedReferences, index]) })
                }
              />
            ))}
          </RequestList>
        ) : null}

        {error !== null ? (
          <p role="alert" className="px-1 text-xs wrap-anywhere text-destructive">
            {error}
          </p>
        ) : !canAnswer ? (
          <p className="px-1 text-xs text-muted-foreground">
            <T>Only someone who can run agents on this machine can send or decline it.</T>
          </p>
        ) : resumeNote !== null ? (
          <p className="px-1 text-xs text-muted-foreground">{resumeNote}</p>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-1">
          <Button type="button" disabled={!canSend} onClick={send}>
            {submitting === "send" ? <T>Sending…</T> : <T>Send to session</T>}
          </Button>
          <Button
            type="button"
            variant="ghost-muted"
            disabled={disabled}
            onClick={() => void submit({ type: "decline" })}
          >
            <T>Don't send</T>
          </Button>
        </div>
      </div>
    </section>
  );
}

function TargetSummary({ target }: { readonly target: SessionRequestTarget }) {
  const gt = useGT();
  const age = useRelativeTimeState(target.lastActiveAt);
  const provider = providerName(target);
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2.5">
      <ProviderInstanceIcon
        driverKind={target.driver}
        displayName={provider}
        iconClassName="size-5"
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <SharedTooltipTrigger
          render={
            <span
              dir={textDirection(target.title)}
              className="truncate text-sm font-medium text-foreground"
            />
          }
          label={target.title}
        >
          {target.title}
        </SharedTooltipTrigger>
        <span className="truncate text-xs text-muted-foreground">
          {[
            target.projectTitle,
            target.session?.source === "geminiCli" ? "Gemini CLI" : provider,
            target.session === undefined ? null : gt`Earlier session`,
            age.status === "relative" ? age.value : null,
          ]
            .filter((part) => part !== null)
            .join(" · ")}
        </span>
      </span>
    </span>
  );
}

/** What a thread does now, and the way to look at it before sending. */
function TargetState(props: {
  readonly environmentId: EnvironmentId;
  readonly target: Pick<SessionRequestTarget, "id" | "session">;
  /** The row already says how the request ended. */
  readonly linkOnly?: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const threadRef = scopeThreadRef(props.environmentId, props.target.id);
  const isThread = props.target.session === undefined;
  const thread = useQuietThreadShell(isThread ? threadRef : null);
  const animated = useEnhancedAnimations();
  if (!isThread) return null;
  const status = thread === null ? null : resolveThreadListStatus(thread);
  // An idle thread needs no label here.
  const label =
    props.linkOnly === true || status === null || status === "ready"
      ? null
      : resolveThreadStatusPresentation(gt, { status, goal: false, woke: false, unread: false })
          ?.label;
  return (
    <span className="flex shrink-0 items-center gap-1">
      {thread === null || label == null ? null : animated ? (
        <ThreadStatusNow key={thread.id} thread={thread} />
      ) : (
        <span className="text-xs text-muted-foreground">{label}</span>
      )}
      <SharedTooltipTrigger
        render={
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Open thread`}
            onClick={(event) => {
              event.stopPropagation();
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(threadRef),
              });
            }}
          />
        }
        label={gt`Open thread`}
      >
        <ArrowUpRightIcon aria-hidden />
      </SharedTooltipTrigger>
    </span>
  );
}

function RequestList(props: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="px-1 text-xs font-medium text-muted-foreground">{props.label}</span>
      <ul aria-label={props.label} className="flex min-w-0 list-none flex-col gap-1">
        {props.children}
      </ul>
    </div>
  );
}

const ROW_CLASS_NAME =
  "flex min-h-8 min-w-0 items-center gap-2 rounded-md border border-border/60 py-1 ps-2 pe-1";

function RemoveButton(props: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onRemove: () => void;
}) {
  return (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost-muted"
      aria-label={props.label}
      disabled={props.disabled}
      onClick={props.onRemove}
    >
      <XIcon aria-hidden />
    </Button>
  );
}

function FileRow(props: {
  readonly file: SessionRequestFile;
  readonly disabled?: boolean;
  readonly onRemove?: () => void;
}) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const { file } = props;
  return (
    <li className={ROW_CLASS_NAME}>
      <PierreEntryIcon pathValue={file.path} kind="file" theme={resolvedTheme} className="size-4" />
      <span className="shrink-0 text-sm text-foreground">{file.name}</span>
      <span className="min-w-0 flex-1 text-xs text-muted-foreground">
        <MiddleTruncate value={file.path} className="flex" />
      </span>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
        {formatBytes(file.sizeBytes)}
      </span>
      {props.onRemove === undefined ? null : (
        <RemoveButton
          label={gt`Remove ${{ name: file.name }}`}
          disabled={props.disabled ?? false}
          onRemove={props.onRemove}
        />
      )}
    </li>
  );
}

function ReferenceRow(props: {
  readonly reference: SessionRequestReference;
  readonly disabled?: boolean;
  readonly onRemove?: () => void;
}) {
  const gt = useGT();
  const { reference } = props;
  const Icon = REFERENCE_ICONS[sessionReferenceKind(reference.source)];
  const url = webUrl(reference.url);
  const content = reference.content?.trim() ?? "";
  const summary = (
    <>
      <Icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
      <span className="shrink-0 text-xs font-medium text-muted-foreground">{reference.source}</span>
      <span dir="auto" className="min-w-0 flex-1 truncate text-start text-sm text-foreground">
        {reference.title}
      </span>
    </>
  );
  return (
    <Collapsible render={<li className="min-w-0 rounded-md border border-border/60" />}>
      <div className="flex min-h-8 min-w-0 items-center gap-1 pe-1">
        {content === "" ? (
          <div className="flex min-w-0 flex-1 items-center gap-2 py-1 ps-2">{summary}</div>
        ) : (
          <CollapsibleTrigger className="group/reference flex min-w-0 flex-1 items-center gap-2 rounded-md py-1 ps-2">
            {summary}
            <ChevronDownIcon
              aria-hidden
              className="size-3.5 shrink-0 text-icon-muted transition-transform group-data-panel-open/reference:rotate-180"
            />
          </CollapsibleTrigger>
        )}
        {url === null ? null : (
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Open link`}
                render={<a href={url} target="_blank" rel="noreferrer" />}
              />
            }
            label={url}
          >
            <ExternalLinkIcon aria-hidden />
          </SharedTooltipTrigger>
        )}
        {props.onRemove === undefined ? null : (
          <RemoveButton
            label={gt`Remove ${{ name: reference.title }}`}
            disabled={props.disabled ?? false}
            onRemove={props.onRemove}
          />
        )}
      </div>
      {content === "" ? null : (
        <CollapsiblePanel>
          <p
            dir="auto"
            className="mx-2 mb-2 max-h-60 overflow-y-auto border-t border-border/60 pt-2 text-xs whitespace-pre-wrap wrap-anywhere text-muted-foreground"
          >
            {content}
          </p>
        </CollapsiblePanel>
      )}
    </Collapsible>
  );
}

function AnsweredSessionRequest(props: {
  readonly environmentId: EnvironmentId;
  readonly item: SessionRequestItem;
  readonly display: Exclude<ReturnType<typeof sessionRequestDisplay>, { readonly kind: "pending" }>;
}) {
  const gt = useGT();
  const { environmentId, item, display } = props;
  const target = item.targets[0]!;
  const { Icon, tone } =
    display.kind === "pending-elsewhere"
      ? { Icon: LockIcon, tone: "text-icon-muted" }
      : display.kind === "working"
        ? { Icon: SendIcon, tone: "text-icon-muted" }
        : ENDED_LOOKS[display.outcome];
  return (
    <Collapsible data-v2-item-type={item.type}>
      <div className="flex min-w-0 items-center gap-1">
        <div className="min-w-0 flex-1">
          <CollapsibleTrigger
            render={
              <WorkLogButton
                icon={<Icon aria-hidden className={cn("size-3.5", tone)} />}
                label={
                  <>
                    {display.label} · {target.title} · {target.projectTitle}
                  </>
                }
                trailing={<ChevronDownIcon aria-hidden className="size-3.5 text-icon-muted" />}
              />
            }
          />
        </div>
        {item.sentThreadId === undefined ? null : (
          <TargetState
            environmentId={environmentId}
            target={{ id: item.sentThreadId }}
            linkOnly={display.kind !== "working"}
          />
        )}
      </div>
      <CollapsiblePanel>
        <div className="flex min-w-0 flex-col gap-2.5 pt-2 pb-1 ps-7">
          <TargetSummary target={target} />
          <p
            dir="auto"
            className="max-h-80 overflow-y-auto text-sm whitespace-pre-wrap wrap-anywhere text-foreground"
          >
            {item.message}
          </p>
          {item.files.length > 0 ? (
            <RequestList label={gt`Files`}>
              {item.files.map((file) => (
                <FileRow key={file.path} file={file} />
              ))}
            </RequestList>
          ) : null}
          {item.references.length > 0 ? (
            <RequestList label={gt`References`}>
              {item.references.map((reference, index) => (
                // oxlint-disable-next-line react/no-array-index-key -- a card's references never change
                <ReferenceRow key={index} reference={reference} />
              ))}
            </RequestList>
          ) : null}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
