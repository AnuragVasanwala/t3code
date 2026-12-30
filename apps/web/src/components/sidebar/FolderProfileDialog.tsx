import { T } from "gt-react";

import { ProfileGlyph, useProfileName } from "../profiles/ProfileGlyph";
import type { ProfileView } from "../profiles/profileView";
import { useOpenProfileWorkspace } from "../profiles/useOpenProfileWorkspace";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

export type ProfileWorkspace = ReturnType<typeof useOpenProfileWorkspace>;

/** Asks which profile gets the folders dropped while the sidebar shows several. */
export function FolderProfileDialog(props: {
  readonly folders: readonly File[];
  readonly profiles: readonly ProfileView[];
  readonly onChoose: (workspace: ProfileWorkspace) => void;
  readonly onClose: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup className="max-w-sm">
        <DialogHeader>
          <DialogTitle>
            <T>Add project to which profile?</T>
          </DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {props.folders.map(({ name }) => name).join(", ")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-2">
            {props.profiles.map((profile) => (
              <ProfileChoice key={profile.name ?? ""} profile={profile} onChoose={props.onChoose} />
            ))}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function ProfileChoice(props: {
  readonly profile: ProfileView;
  readonly onChoose: (workspace: ProfileWorkspace) => void;
}) {
  const nameOf = useProfileName();
  const workspace = useOpenProfileWorkspace(props.profile);
  return (
    <Button variant="outline" disabled={!workspace.ready} onClick={() => props.onChoose(workspace)}>
      <ProfileGlyph view={props.profile} className="size-4 text-3xs" />
      <span className="min-w-0 flex-1 truncate text-start">{nameOf(props.profile)}</span>
    </Button>
  );
}
