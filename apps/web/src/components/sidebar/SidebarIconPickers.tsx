import { useGT } from "gt-react";
import { MessageSquareIcon } from "lucide-react";
import { lazy, Suspense, useSyncExternalStore } from "react";

import { useProjectGroupUpdate } from "~/hooks/useProjectGroupUpdate";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import {
  readProjectImage,
  readThreadIcon,
  setProjectImage,
  setThreadIcon,
} from "~/state/localIcons";
import { ProjectFavicon } from "../ProjectFavicon";

// The picker carries the whole icon catalog, so it loads on first use.
const SidebarIconPickerDialog = lazy(() =>
  import("./SidebarIconPickerDialog").then((module) => ({
    default: module.SidebarIconPickerDialog,
  })),
);

type IconPickerRequest =
  | { readonly kind: "thread"; readonly threadKey: string; readonly title: string }
  | { readonly kind: "project"; readonly group: SidebarProjectSnapshot };

let request: IconPickerRequest | null = null;
const listeners = new Set<() => void>();

function show(next: IconPickerRequest | null) {
  request = next;
  for (const listener of listeners) listener();
}

export function openThreadIconPicker(threadKey: string, title: string) {
  show({ kind: "thread", threadKey, title });
}

export function openProjectIconPicker(group: SidebarProjectSnapshot) {
  show({ kind: "project", group });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The icon picker the sidebar's thread and project menus open. Mounted once. */
export function SidebarIconPickers() {
  const gt = useGT();
  const { updateProjectGroup } = useProjectGroupUpdate();
  const current = useSyncExternalStore(
    subscribe,
    () => request,
    () => null,
  );
  if (current === null) return null;
  const close = () => show(null);
  if (current.kind === "thread") {
    return (
      <Suspense fallback={null}>
        <SidebarIconPickerDialog
          target="thread"
          name={current.title}
          current={readThreadIcon(current.threadKey)}
          fallback={
            <MessageSquareIcon aria-hidden className="size-6 shrink-0 text-muted-foreground" />
          }
          onClose={close}
          onSelect={(icon) => setThreadIcon(current.threadKey, icon)}
        />
      </Suspense>
    );
  }
  const { group } = current;
  const image = readProjectImage(group);
  return (
    <Suspense fallback={null}>
      <SidebarIconPickerDialog
        target="project"
        name={group.displayName}
        current={image ?? group.projectIcon ?? undefined}
        fallback={<ProjectFavicon project={group} className="size-6 shrink-0" />}
        onClose={close}
        onSelect={(icon) => {
          // Images stay on this device; other icons sync through the project's server.
          if (icon?.kind === "image") return setProjectImage(group.memberProjects, icon);
          setProjectImage(group.memberProjects, null);
          if (icon === undefined && image) return;
          void updateProjectGroup(
            group.memberProjects,
            { faviconPath: null, projectIcon: icon ?? null },
            gt`Failed to update project icon`,
          );
        }}
      />
    </Suspense>
  );
}
