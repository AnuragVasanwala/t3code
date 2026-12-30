import type { FileTreeIconConfig } from "@pierre/trees";
import { T3_FILE_ICON_SPRITE, T3_PIERRE_ICONS } from "@t3tools/shared/fileTreeIcons";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import { localRecord } from "~/state/localIcons";

export const FileIconSetId = Schema.Literals(["default", "vscode", "seti"]);
export type FileIconSetId = typeof FileIconSetId.Type;

/** What gen-vscode-assets.mjs writes for one VS Code file icon theme. */
interface GeneratedIconSet {
  readonly file: string;
  readonly folder: string | null;
  readonly sprite: string;
  readonly byFileName: Readonly<Record<string, string>>;
  readonly byFileExtension: Readonly<Record<string, string>>;
}

export interface FileIconSet {
  readonly id: FileIconSetId;
  readonly icons: FileTreeIconConfig;
  /** Icon symbols this set adds to the page. The default set's are always there. */
  readonly sprite: string | null;
  /** The icon for files without their own. */
  readonly file: string | null;
  readonly folder: string | null;
}

const DEFAULT_SET: FileIconSet = {
  id: "default",
  icons: T3_PIERRE_ICONS,
  sprite: null,
  file: null,
  folder: null,
};

// Each is over 200 KB, so only a chosen set loads.
const LOADERS: Readonly<
  Record<Exclude<FileIconSetId, "default">, () => Promise<{ default: unknown }>>
> = {
  vscode: () => import("./modernIcons.generated.json"),
  seti: () => import("./setiIcons.generated.json"),
};

const choice = localRecord("t3code:file-icons:v1", FileIconSetId);
const listeners = new Set<() => void>();
let active = DEFAULT_SET;

function activate(set: FileIconSet): void {
  if (active === set) return;
  active = set;
  for (const listener of listeners) listener();
}

function fromGenerated(id: FileIconSetId, generated: GeneratedIconSet): FileIconSet {
  const symbols = generated.sprite.replace(/^<svg[^>]*>|<\/svg>$/g, "");
  return {
    id,
    icons: {
      set: "none",
      // The default sprite also holds the tree's loading spinner.
      spriteSheet: T3_FILE_ICON_SPRITE.replace(/<\/svg>\s*$/, () => `${symbols}</svg>`),
      remap: { "file-tree-icon-file": generated.file },
      byFileName: generated.byFileName,
      byFileExtension: generated.byFileExtension,
    },
    sprite: generated.sprite,
    file: generated.file,
    folder: generated.folder,
  };
}

const loaded = new Map<FileIconSetId, FileIconSet>([["default", DEFAULT_SET]]);

function load(): void {
  const id = choice.get("set") ?? "default";
  const known = loaded.get(id);
  if (known) return activate(known);
  if (id === "default") return;
  void LOADERS[id]().then(
    (module) => {
      loaded.set(id, fromGenerated(id, module.default as GeneratedIconSet));
      load();
    },
    // The icons on screen stay as they are; choosing the set again retries.
    () => undefined,
  );
}

if (typeof window !== "undefined") {
  load();
  choice.subscribe(load);
}

export const subscribeToFileIconSet = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const activeFileIconSet = (): FileIconSet => active;
export const useFileIconSet = (): FileIconSet =>
  useSyncExternalStore(subscribeToFileIconSet, activeFileIconSet, () => DEFAULT_SET);

export const useFileIconChoice = (): FileIconSetId => choice.use("set") ?? "default";
export const setFileIconChoice = (id: FileIconSetId) => choice.set([["set", id]]);
