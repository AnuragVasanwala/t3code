import {
  desktopProfileNameFromLabel,
  type DesktopProfileColor,
  type DesktopProfileFolder,
  type DesktopProfileInput,
  type DesktopProfileRecord,
} from "@t3tools/contracts/ipc";
import { T, useGT, useMessages } from "gt-react";
import { CheckIcon, PlusIcon, UserRoundIcon } from "lucide-react";
import { lazy, Suspense, useState, type FormEvent } from "react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import {
  ProfileAvatar,
  profileColorLabel,
  profileSwatchClassName,
} from "../profiles/ProfileAvatar";
import { useProfileView } from "../profiles/profileView";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";

// The picker carries the whole icon catalog, so it loads on first use.
const SidebarIconPickerDialog = lazy(() =>
  import("../sidebar/SidebarIconPickerDialog").then((module) => ({
    default: module.SidebarIconPickerDialog,
  })),
);

function withoutIcon(draft: DesktopProfileInput): DesktopProfileInput {
  const { icon: _icon, ...rest } = draft;
  return rest;
}

const PROFILE_COLORS: ReadonlyArray<DesktopProfileColor> = [
  "blue",
  "green",
  "orange",
  "purple",
  "pink",
  "teal",
  "red",
  "yellow",
];

const FOLDERS = {
  data: { own: ".t3-", usual: ".t3" },
  claude: { own: ".claude-", usual: ".claude" },
  codex: { own: ".codex-", usual: ".codex" },
} as const;
type FolderKind = keyof typeof FOLDERS;

function folderPath(kind: FolderKind, folder: DesktopProfileFolder, name: string) {
  return folder === "own" ? `~/${FOLDERS[kind].own}${name || "…"}` : `~/${FOLDERS[kind].usual}`;
}

type EditorState =
  | { readonly mode: "add"; readonly draft: DesktopProfileInput }
  | { readonly mode: "edit"; readonly draft: DesktopProfileInput & { readonly name: string } };

function sameFolders(
  a: Pick<DesktopProfileRecord, "data" | "claude" | "codex">,
  b: Pick<DesktopProfileRecord, "data" | "claude" | "codex">,
) {
  return a.data === b.data && a.claude === b.claude && a.codex === b.codex;
}

export function ProfilesSettingsPanel() {
  const gt = useGT();
  const profiles = useProfileView();
  const [editor, setEditor] = useState<EditorState | null>(null);
  const state = profiles.state;

  if (!profiles.supported) {
    return (
      <SettingsPageContainer>
        <p className="px-3 text-sm text-muted-foreground sm:px-4">
          <T>Profiles are available in the desktop app.</T>
        </p>
      </SettingsPageContainer>
    );
  }

  const nextColor =
    PROFILE_COLORS.find((color) => !state?.profiles.some((profile) => profile.color === color)) ??
    "blue";
  const describe = (profile: Pick<DesktopProfileRecord, "name" | "data" | "claude" | "codex">) =>
    gt`Threads in ${{ data: folderPath("data", profile.data, profile.name) }} · Claude in ${{
      claude: folderPath("claude", profile.claude, profile.name),
    }} · Codex in ${{ codex: folderPath("codex", profile.codex, profile.name) }}`;
  const environmentOf = (name: string | null) =>
    profiles.views.find((view) => view.name === name)?.environmentId ?? null;
  const status = (name: string | null, needsRestart: boolean) => {
    const environmentId = environmentOf(name);
    if (needsRestart) {
      return (
        <Badge size="sm" variant="warning">
          <T>Restart T3 Code to apply</T>
        </Badge>
      );
    }
    if (environmentId === null) {
      return (
        <Badge size="sm" variant="secondary">
          <T context="a profile's backend has not connected yet">Starting</T>
        </Badge>
      );
    }
    return profiles.active?.environmentId === environmentId ? (
      <Badge size="sm" variant="secondary">
        <T context="the profile the window shows now">Shown</T>
      </Badge>
    ) : null;
  };
  const showButton = (name: string | null) => {
    const environmentId = environmentOf(name);
    if (environmentId === null || profiles.active?.environmentId === environmentId) return null;
    return (
      <Button size="sm" variant="outline" onClick={() => profiles.switchTo(environmentId)}>
        <T context="verb, shows a profile's threads in this window">Show</T>
      </Button>
    );
  };
  const primaryName = state?.primaryProfile?.name ?? null;
  const showDefault =
    state !== null && primaryName === null && !state.profiles.some((p) => p.data === "default");

  return (
    <SettingsPageContainer>
      <SettingsSection
        id="profiles"
        title={gt`Profiles`}
        description={gt`Profiles run side by side in this window, each with its own threads, settings and sign-ins. Switch between them with the profile button at the bottom of the sidebar.`}
        headerAction={
          <Button
            size="sm"
            variant="outline"
            disabled={state === null}
            onClick={() =>
              setEditor({
                mode: "add",
                draft: { label: "", color: nextColor, data: "own", claude: "own", codex: "own" },
              })
            }
          >
            <PlusIcon aria-hidden />
            <T>Add profile</T>
          </Button>
        }
      >
        {state?.profiles.map((profile) => {
          // The primary backend keeps the folders it started with until the app restarts.
          const needsRestart =
            profile.name === primaryName && state.primaryProfile !== null
              ? !sameFolders(state.primaryProfile, profile)
              : profile.data === "default";
          return (
            <SettingsRow
              key={profile.name}
              title={
                <span className="flex min-w-0 items-center gap-2">
                  <ProfileAvatar
                    label={profile.label}
                    color={profile.color}
                    icon={profile.icon}
                    className="size-6 text-xs"
                  />
                  <span className="truncate" dir={textDirection(profile.label)}>
                    {profile.label}
                  </span>
                  {status(profile.name, needsRestart)}
                </span>
              }
              description={describe(profile)}
              control={
                <div className="flex gap-2">
                  {needsRestart ? null : showButton(profile.name)}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={profiles.busy}
                    onClick={() => setEditor({ mode: "edit", draft: { ...profile } })}
                  >
                    <T context="verb, edits a profile">Edit</T>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost-destructive"
                    disabled={profiles.busy}
                    onClick={() => void profiles.remove(profile.name)}
                  >
                    <T context="verb, removes a profile from the list">Remove</T>
                  </Button>
                </div>
              }
            />
          );
        })}
        {showDefault ? (
          <SettingsRow
            title={
              <span className="flex min-w-0 items-center gap-2">
                <span className="flex size-6 shrink-0 items-center justify-center">
                  <UserRoundIcon aria-hidden className="size-4.5 text-muted-foreground" />
                </span>
                <T context="the profile that runs without a name">Default</T>
                {status(null, false)}
              </span>
            }
            description={gt`${describe({ name: "", data: "default", claude: "default", codex: "default" })}. Name it to give it a label and a color.`}
            control={
              <div className="flex gap-2">
                {showButton(null)}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={profiles.busy}
                  onClick={() =>
                    setEditor({
                      mode: "add",
                      draft: {
                        label: "",
                        color: nextColor,
                        data: "default",
                        claude: "default",
                        codex: "default",
                      },
                    })
                  }
                >
                  <T context="verb, gives the default profile a name">Name it</T>
                </Button>
              </div>
            }
          />
        ) : null}
      </SettingsSection>
      <p className="-mt-5 px-3 text-xs text-muted-foreground sm:px-4">
        <T>
          Saving a profile with its own threads folder restarts it, which stops its running agents.
          The profile on the usual threads folder picks up changes when T3 Code restarts. Removing a
          profile keeps its folders.
        </T>
      </p>
      {editor ? (
        <ProfileEditorDialog
          editor={editor}
          defaultDataTaken={state?.profiles.some(
            (profile) => profile.data === "default" && profile.name !== editor.draft.name,
          )}
          onClose={() => setEditor(null)}
          onSave={async (draft) => {
            if (await profiles.save(draft)) setEditor(null);
          }}
          busy={profiles.busy}
        />
      ) : null}
    </SettingsPageContainer>
  );
}

function ProfileEditorDialog(props: {
  readonly editor: EditorState;
  readonly defaultDataTaken: boolean | undefined;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onSave: (draft: DesktopProfileInput) => Promise<void>;
}) {
  const gt = useGT();
  const m = useMessages();
  const [draft, setDraft] = useState<DesktopProfileInput>(props.editor.draft);
  const [pickingIcon, setPickingIcon] = useState(false);
  const name =
    props.editor.mode === "edit"
      ? props.editor.draft.name
      : desktopProfileNameFromLabel(draft.label);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name === "") return;
    void props.onSave(draft);
  };
  const folderField = (kind: FolderKind, title: string) => (
    <div className="space-y-1.5">
      <Label>{title}</Label>
      <Select
        value={draft[kind]}
        onValueChange={(value) => setDraft({ ...draft, [kind]: value as DesktopProfileFolder })}
      >
        <SelectTrigger size="sm" className="w-full" aria-label={title}>
          <SelectValue>{folderPath(kind, draft[kind], name)}</SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          <SelectItem hideIndicator value="own">
            {gt`Its own folder (${{ path: folderPath(kind, "own", name) }})`}
          </SelectItem>
          <SelectItem
            hideIndicator
            value="default"
            disabled={kind === "data" && props.defaultDataTaken === true}
          >
            {gt`The usual folder (${{ path: folderPath(kind, "default", name) }})`}
          </SelectItem>
        </SelectPopup>
      </Select>
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogPopup className="w-full sm:w-[28rem]">
        <form className="flex min-h-0 flex-col" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>
              {props.editor.mode === "edit" ? <T>Edit profile</T> : <T>Add profile</T>}
            </DialogTitle>
            <DialogDescription>
              <T>
                The sidebar shows this name, color and icon. The folders hold its threads and
                sign-ins.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="profile-name">
                  <T>Name</T>
                </Label>
                <Input
                  id="profile-name"
                  autoFocus
                  autoComplete="off"
                  maxLength={40}
                  value={draft.label}
                  placeholder={gt`Work`}
                  onChange={(event) => setDraft({ ...draft, label: event.currentTarget.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label render={<div />}>
                  <T>Color</T>
                </Label>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={gt`Color`}>
                  {PROFILE_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      role="radio"
                      aria-checked={draft.color === color}
                      aria-label={m(profileColorLabel(color))}
                      onClick={() => setDraft({ ...draft, color })}
                      className={cn(
                        "flex size-6 items-center justify-center rounded-full text-white outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground",
                        profileSwatchClassName(color),
                      )}
                    >
                      {draft.color === color ? (
                        <CheckIcon aria-hidden className="size-3.5" />
                      ) : null}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label render={<div />}>
                  <T>Icon</T>
                </Label>
                <div className="flex items-center gap-3">
                  <ProfileAvatar
                    label={draft.label}
                    color={draft.color}
                    icon={draft.icon}
                    className="size-8 text-sm"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setPickingIcon(true)}
                  >
                    {draft.icon ? <T>Change icon…</T> : <T>Choose icon…</T>}
                  </Button>
                  {draft.icon ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setDraft(withoutIcon(draft))}
                    >
                      <T>Use the first letter</T>
                    </Button>
                  ) : null}
                </div>
              </div>
              {folderField("data", gt`Threads, settings and app sign-ins`)}
              {folderField("claude", gt`Claude sign-in`)}
              {folderField("codex", gt`Codex sign-in`)}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={props.onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={name === "" || props.busy}>
              {props.editor.mode === "edit" ? <T>Save</T> : <T>Add profile</T>}
            </Button>
          </DialogFooter>
        </form>
        {pickingIcon ? (
          <Suspense fallback={null}>
            <SidebarIconPickerDialog
              target="profile"
              name={draft.label.trim() || gt`New profile`}
              current={draft.icon}
              color={draft.color}
              fallback={
                <ProfileAvatar label={draft.label} color={draft.color} className="size-6 text-xs" />
              }
              onClose={() => setPickingIcon(false)}
              onSelect={(icon) => setDraft(icon ? { ...draft, icon } : withoutIcon(draft))}
            />
          </Suspense>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
