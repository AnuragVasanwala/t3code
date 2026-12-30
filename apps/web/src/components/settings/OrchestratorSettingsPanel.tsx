import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { buildThreadRouteParams } from "~/threadRoutes";
import {
  type OrchestratorTarget,
  useOrchestratorActions,
  useOrchestratorTarget,
} from "../orchestrator/useOrchestrator";
import { OrchestratorIcon } from "../orchestrator/OrchestratorIcon";
import { Button } from "../ui/button";
import { MiddleTruncate } from "../ui/middle-truncate";
import { ProjectDefaultsSettings } from "./ProjectDefaultsSettings";
import { SettingsScopeProvider } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsProjectGroups } from "./useSettingsProjectGroups";

const SESSION_LIST_LIMIT = 10;
const sessionDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function OrchestratorSettingsPanel() {
  const gt = useGT();
  const target = useOrchestratorTarget();
  const actions = useOrchestratorActions();
  const [busy, setBusy] = useState(false);
  const run = (action: (target: OrchestratorTarget) => Promise<unknown>) => () => {
    if (target === null) return;
    setBusy(true);
    void action(target).finally(() => setBusy(false));
  };

  if (target === null) {
    return (
      <SettingsPageContainer>
        <p className="px-3 text-sm text-muted-foreground sm:px-4">
          <T>
            The orchestrator needs a connected environment that allows threads without a project.
          </T>
        </p>
      </SettingsPageContainer>
    );
  }

  const memoryPath = `${target.root}${target.root.includes("/") ? "/" : "\\"}memory`;
  return (
    <SettingsPageContainer>
      <SettingsSection
        title={
          <span className="flex items-center gap-2">
            <OrchestratorIcon />
            <T>Orchestrator</T>
          </span>
        }
      >
        <SettingsRow
          title={gt`Main agent`}
          description={gt`One agent above your projects in this profile. It reads your active and past threads, starts or continues threads in any project, and reports back.`}
          status={<SettingsPath label={gt`Runs in`} path={target.root} />}
          control={
            <div className="flex items-center gap-2">
              {target.project === null ? null : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !target.connected}
                  onClick={run(actions.startSession)}
                >
                  <T>New session</T>
                </Button>
              )}
              <Button size="sm" disabled={busy || !target.connected} onClick={run(actions.open)}>
                {target.project === null ? <T>Set up and open</T> : <T>Open</T>}
              </Button>
            </div>
          }
        />
        <SettingsRow
          title={gt`Memory`}
          description={gt`Markdown notes the orchestrator keeps for itself: an index, your standing rules, one note per project and a daily journal. Ask it to remember or forget something and it updates them. You can also edit the files.`}
          status={<SettingsPath label={gt`Kept in`} path={memoryPath} />}
        />
      </SettingsSection>
      {target.project === null ? (
        <SettingsSection title={gt`Model`}>
          <SettingsRow
            title={gt`Provider, model and effort`}
            description={gt`Set up the orchestrator first. Then choose the provider, model, effort and permissions it uses here.`}
            control={
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !target.connected}
                onClick={run(actions.setUp)}
              >
                <T>Set up</T>
              </Button>
            }
          />
        </SettingsSection>
      ) : (
        <OrchestratorModelSettings target={target} />
      )}
      {target.sessions.length === 0 ? null : <OrchestratorSessions target={target} />}
    </SettingsPageContainer>
  );
}

/** A folder under a settings row, kept on one line with its end, the part that names it, in view. */
function SettingsPath({ label, path }: { label: string; path: string }) {
  return (
    <span className="flex min-w-0 items-baseline gap-1.5">
      <span className="shrink-0">{label}</span>
      <span className="min-w-0 font-mono text-foreground/80">
        <MiddleTruncate value={path} dir="ltr" />
      </span>
    </span>
  );
}

/** The orchestrator's project defaults: the model, effort and permissions new sessions use. */
function OrchestratorModelSettings({ target }: { target: OrchestratorTarget }) {
  const groups = useSettingsProjectGroups();
  const project = target.project;
  const group = groups.find((candidate) =>
    candidate.memberProjects.some(
      (member) => member.environmentId === target.environmentId && member.id === project?.id,
    ),
  );
  if (group === undefined) return null;
  return (
    <SettingsScopeProvider
      singleEnvironment
      search={{ project: group.projectKey, machine: target.environmentId }}
      onChange={() => {}}
    >
      <ProjectDefaultsSettings category="general" orchestrator />
    </SettingsScopeProvider>
  );
}

function OrchestratorSessions({ target }: { target: OrchestratorTarget }) {
  const gt = useGT();
  const navigate = useNavigate();
  return (
    <SettingsSection title={gt`Sessions`}>
      {target.sessions.slice(0, SESSION_LIST_LIMIT).map((session) => (
        <SettingsRow
          key={session.id}
          title={session.title}
          description={sessionDate.format(new Date(session.createdAt))}
          control={
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: buildThreadRouteParams(scopeThreadRef(session.environmentId, session.id)),
                })
              }
            >
              <T>Open</T>
            </Button>
          }
        />
      ))}
    </SettingsSection>
  );
}
