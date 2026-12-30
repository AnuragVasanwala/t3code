import { ProjectIconOverride } from "@t3tools/contracts/project";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

/** A small PNG made on this device from an uploaded file or a website's icon. */
export const LocalImageIcon = Schema.Struct({
  kind: Schema.Literal("image"),
  src: Schema.String.check(Schema.isPattern(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/)),
});
export type LocalImageIcon = typeof LocalImageIcon.Type;

export const SidebarIcon = Schema.Union([ProjectIconOverride, LocalImageIcon]);
export type SidebarIcon = typeof SidebarIcon.Type;

/**
 * A record kept in this device's storage. Keys carry the environment id, so every profile's
 * backend can share one window's storage.
 */
export function localRecord<A>(storageKey: string, value: Schema.Codec<A>) {
  const decode = Schema.decodeUnknownOption(
    Schema.fromJsonString(Schema.Record(Schema.String, value)),
  );
  const listeners = new Set<() => void>();
  const read = (): Readonly<Record<string, A>> => {
    if (typeof window === "undefined") return {};
    const stored = window.localStorage.getItem(storageKey);
    return stored === null ? {} : Option.getOrElse(decode(stored), () => ({}));
  };
  let entries = read();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  if (typeof window !== "undefined") {
    // Another window of this app, such as a thread pop-out, changed an entry. One listener per
    // record, since every project icon on screen subscribes.
    window.addEventListener("storage", (event) => {
      if (event.key !== storageKey) return;
      entries = read();
      notify();
    });
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  return {
    use: (key: string): A | undefined =>
      useSyncExternalStore(
        subscribe,
        () => entries[key],
        () => undefined,
      ),
    get: (key: string): A | undefined => entries[key],
    subscribe,
    /** Undefined removes the entry. */
    set: (updates: ReadonlyArray<readonly [string, A | undefined]>) => {
      const next = { ...entries };
      for (const [key, entry] of updates) {
        if (entry === undefined) delete next[key];
        else next[key] = entry;
      }
      entries = next;
      window.localStorage.setItem(storageKey, JSON.stringify(entries));
      notify();
    },
  };
}

/** Icons for single threads, by scoped thread key. Threads without one show their provider. */
const threadIcons = localRecord("t3code:thread-icons:v1", SidebarIcon);

export const useThreadIcon = threadIcons.use;
export const readThreadIcon = threadIcons.get;
export const setThreadIcon = (threadKey: string, icon: SidebarIcon | undefined) =>
  threadIcons.set([[threadKey, icon]]);

/**
 * Images for projects, by environment and folder. Projects sync their other icons through the
 * server; an image stays on this device and gives way once the synced icon changes elsewhere.
 */
const ProjectImage = Schema.Struct({ src: LocalImageIcon.fields.src, basis: Schema.String });
const projectImages = localRecord("t3code:project-images:v1", ProjectImage);

interface ProjectIconSource {
  readonly environmentId: string;
  readonly workspaceRoot: string;
  readonly projectIcon?: ProjectIconOverride | null | undefined;
  readonly faviconPath?: string | null | undefined;
}

const projectKey = (project: ProjectIconSource) =>
  `${project.environmentId}\n${project.workspaceRoot}`;
const projectBasis = (project: ProjectIconSource) =>
  JSON.stringify([project.projectIcon ?? null, project.faviconPath ?? null]);

function imageFor(
  project: ProjectIconSource,
  image: typeof ProjectImage.Type | undefined,
): LocalImageIcon | null {
  return image && image.basis === projectBasis(project) ? { kind: "image", src: image.src } : null;
}

export function useProjectImage(project: ProjectIconSource): LocalImageIcon | null {
  return imageFor(project, projectImages.use(projectKey(project)));
}

export function readProjectImage(project: ProjectIconSource): LocalImageIcon | null {
  return imageFor(project, projectImages.get(projectKey(project)));
}

/** Null removes the image from every project given. */
export function setProjectImage(
  projects: ReadonlyArray<ProjectIconSource>,
  image: LocalImageIcon | null,
): void {
  projectImages.set(
    projects.map((project) => [
      projectKey(project),
      image ? { src: image.src, basis: projectBasis(project) } : undefined,
    ]),
  );
}

/** How large project, thread and profile icons draw in the sidebar. */
export const SidebarIconSize = Schema.Literals(["standard", "large"]);
export type SidebarIconSize = typeof SidebarIconSize.Type;

const iconSize = localRecord("t3code:sidebar-icon-size:v1", SidebarIconSize);

export const useSidebarIconSize = (): SidebarIconSize => iconSize.use("size") ?? "large";
export const setSidebarIconSize = (size: SidebarIconSize) => iconSize.set([["size", size]]);

/** The size class for a sidebar row icon at the chosen size. */
export const sidebarIconClassName = (size: SidebarIconSize) =>
  size === "large" ? "size-5" : "size-4";

const colorMode = localRecord("t3code:enhanced-colors:v1", Schema.Boolean);

/** Icons colored by what they stand for, project glyphs with no tile, and tree lines to match. */
export const useEnhancedColors = (): boolean => colorMode.use("enabled") ?? false;
export const readEnhancedColors = (): boolean => colorMode.get("enabled") ?? false;
export const subscribeToEnhancedColors = colorMode.subscribe;
export const setEnhancedColors = (enabled: boolean) => colorMode.set([["enabled", enabled]]);

const statusMotion = localRecord("t3code:enhanced-animations:v1", Schema.Boolean);

/** Tasks show their state as a colored, moving icon that names the agent's current step. */
export const useEnhancedAnimations = (): boolean => statusMotion.use("enabled") ?? true;
export const setEnhancedAnimations = (enabled: boolean) => statusMotion.set([["enabled", enabled]]);

const usageLimits = localRecord("t3code:sidebar-usage-limits:v1", Schema.Boolean);

/** The overview of every provider's limits below the sidebar's title. */
export const useSidebarUsageLimitsShown = (): boolean => usageLimits.use("shown") ?? true;
export const setSidebarUsageLimitsShown = (shown: boolean) => usageLimits.set([["shown", shown]]);
