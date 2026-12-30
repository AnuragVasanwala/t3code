import {
  createFileTreeIconResolver,
  getBuiltInSpriteSheet,
  type FileTreeIcons,
} from "@pierre/trees";
import { T3_FILE_ICON_SPRITE, T3_PIERRE_ICONS } from "@t3tools/shared/fileTreeIcons";
import { fileIconPathForMimeType } from "@t3tools/shared/mediaPreview";
import { fileBasename } from "@t3tools/shared/path";

import {
  activeFileIconSet,
  subscribeToFileIconSet,
  type FileIconSet,
} from "~/bundledThemes/fileIconSet";
import type { ContextChipAccentKind } from "~/lib/contextChipAccents";

export interface PierreIconResolution {
  name: string;
  token?: string;
}

const PIERRE_ICON_SPRITE_ID = "t3code-pierre-file-icon-sprite";

export { T3_PIERRE_ICONS };

const icons: FileTreeIcons = T3_PIERRE_ICONS;

const completeIconResolver = createFileTreeIconResolver(icons);

let setResolver: { set: FileIconSet; resolver: typeof completeIconResolver } | null = null;

/** The chosen set's icon. Files without one get the `default` token, as in the built-in set. */
function resolveChosenIcon(pathValue: string, set: FileIconSet): PierreIconResolution | null {
  if (set.file === null) return resolveFileIcon(pathValue);
  if (setResolver?.set !== set) {
    setResolver = { set, resolver: createFileTreeIconResolver(set.icons) };
  }
  const icon = setResolver.resolver.resolveIcon("file-tree-icon-file", pathValue);
  return icon.name === set.file ? { ...icon, token: "default" } : icon;
}

const LANGUAGE_EXTENSION_ALIASES: Record<string, string> = {
  bash: "sh",
  csharp: "cs",
  elixir: "ex",
  haskell: "hs",
  javascript: "js",
  jsx: "jsx",
  kotlin: "kt",
  markdown: "md",
  mdx: "mdx",
  plaintext: "txt",
  powershell: "ps1",
  python: "py",
  ruby: "rb",
  rust: "rs",
  shell: "sh",
  shellscript: "sh",
  swift: "swift",
  typescript: "ts",
  tsx: "tsx",
  yaml: "yml",
};

export function basenameOfPath(pathValue: string): string {
  const slashIndex = pathValue.lastIndexOf("/");
  return slashIndex === -1 ? pathValue : pathValue.slice(slashIndex + 1);
}

const LANGUAGE_FILE_NAMES: Record<string, string> = {
  dockerfile: "Dockerfile",
};

export function syntheticFileNameForLanguageId(languageId: string): string {
  const normalized = languageId.toLowerCase();
  const lookup = (names: Record<string, string>) =>
    Object.hasOwn(names, normalized) ? names[normalized] : undefined;
  return lookup(LANGUAGE_FILE_NAMES) ?? `file.${lookup(LANGUAGE_EXTENSION_ALIASES) ?? normalized}`;
}

export function resolvePierreIconForEntry(
  pathValue: string,
  kind: "file" | "directory",
  mimeType?: string,
  // A component passes the set it subscribed to; React Compiler would cache a hidden read.
  set: FileIconSet = activeFileIconSet(),
): PierreIconResolution | null {
  if (kind === "directory") {
    return set.folder === null ? null : { name: set.folder, token: "default" };
  }
  const icon = resolveChosenIcon(pathValue, set);
  return icon?.token === "default" && mimeType
    ? resolveChosenIcon(fileIconPathForMimeType(pathValue, mimeType), set)
    : icon;
}

function resolveFileIcon(pathValue: string) {
  // @pierre/trees only splits paths on `/` and reads extensions from plain objects
  // (so `.constructor` resolves to Object.prototype).
  const icon = completeIconResolver.resolveIcon("file-tree-icon-file", fileBasename(pathValue));
  const token: unknown = icon?.token;
  return token === undefined || typeof token === "string"
    ? icon
    : completeIconResolver.resolveIcon("file-tree-icon-file", "file");
}

const DOCUMENT_CHIP_KINDS: Readonly<Record<string, ContextChipAccentKind>> = {
  "t3-file-icon-pdf": "doc-pdf",
  "t3-file-icon-word": "doc-word",
  "t3-file-icon-spreadsheet": "doc-spreadsheet",
  "t3-file-icon-slides": "doc-slides",
  "t3-file-icon-epub": "doc-epub",
};

export function documentChipKindForFileName(fileName: string) {
  const icon = resolveFileIcon(fileName);
  return icon ? DOCUMENT_CHIP_KINDS[icon.name] : undefined;
}

export function hasSpecificPierreIconForFileName(fileName: string): boolean {
  return resolvePierreIconForEntry(fileName, "file")?.token !== "default";
}

/** Puts the icon sprite in `target` once. An icon finds its symbol only in its own document. */
export function ensurePierreIconSprite(
  target = typeof document === "undefined" ? undefined : document,
): void {
  if (!target?.body) return;
  addSprite(
    target,
    PIERRE_ICON_SPRITE_ID,
    () => `${getBuiltInSpriteSheet("complete")}${T3_FILE_ICON_SPRITE}`,
  );
  const { id, sprite } = activeFileIconSet();
  if (sprite !== null) addSprite(target, `${PIERRE_ICON_SPRITE_ID}-${id}`, () => sprite);
}

// A chosen set loads after the first icons are on screen.
subscribeToFileIconSet(() => ensurePierreIconSprite());

function addSprite(target: Document, id: string, markup: () => string): void {
  if (target.getElementById(id)) return;
  const container = target.createElement("div");
  container.id = id;
  container.setAttribute("aria-hidden", "true");
  container.style.position = "absolute";
  container.style.width = "0";
  container.style.height = "0";
  container.style.overflow = "hidden";
  container.style.pointerEvents = "none";
  container.innerHTML = markup();
  target.body.append(container);
}
