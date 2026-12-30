import type { DesktopProfileColor } from "@t3tools/contracts/ipc";
import { T, useGT } from "gt-react";
import { GlobeIcon, UploadIcon } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { iconFromFile, rasterizeIcon } from "~/lib/iconImage";
import { cn } from "~/lib/utils";
import type { LocalImageIcon, SidebarIcon } from "~/state/localIcons";
import { textDirection } from "~/textDirection";
import {
  initialProjectIconDraft,
  ProjectIconPicker,
  projectIconFromDraft,
} from "../settings/ProjectIconPickerDialog";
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
import { Spinner } from "../ui/spinner";
import { SidebarIconGlyph } from "./SidebarIconGlyph";

const IMAGE_TYPES = "image/png,image/jpeg,image/gif,image/webp,image/avif,image/svg+xml,.ico";

type Mode = "symbol" | "image";

export interface SidebarIconPickerProps {
  readonly target: "thread" | "project" | "profile";
  readonly name: string;
  readonly current: SidebarIcon | undefined;
  /** Draws a symbol or letters in this color and hides the color choice, for a profile. */
  readonly color?: DesktopProfileColor | undefined;
  /** Shown when the target has no icon of its own, such as the thread's provider. */
  readonly fallback: ReactNode;
  readonly onClose: () => void;
  readonly onSelect: (icon: SidebarIcon | undefined) => void;
}

/** Picks a symbol, emoji, letters or an image for a sidebar thread, project or profile. */
export function SidebarIconPickerDialog(props: SidebarIconPickerProps) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogPopup className="w-full sm:w-[32rem]">
        <SidebarIconPickerBody {...props} />
      </DialogPopup>
    </Dialog>
  );
}

function SidebarIconPickerBody(props: SidebarIconPickerProps) {
  const { current } = props;
  const [mode, setMode] = useState<Mode>(current?.kind === "image" ? "image" : "symbol");
  const [draft, setDraft] = useState(() => {
    const initial = initialProjectIconDraft(
      current?.kind === "image" ? undefined : current,
      props.name,
    );
    return props.color ? { ...initial, color: props.color } : initial;
  });
  const [image, setImage] = useState<LocalImageIcon | null>(
    current?.kind === "image" ? current : null,
  );
  const icon = mode === "image" ? image : projectIconFromDraft(draft);
  const save = () => {
    if (!icon) return;
    props.onSelect(icon);
    props.onClose();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {props.target === "thread" ? (
            <T>Choose thread icon</T>
          ) : props.target === "project" ? (
            <T>Choose project icon</T>
          ) : (
            <T>Choose profile icon</T>
          )}
        </DialogTitle>
        <DialogDescription>
          {props.target === "thread" ? (
            <T>Shown at the start of the thread in the sidebar, in place of its provider.</T>
          ) : props.target === "project" ? (
            <T>Shown beside the project wherever it appears.</T>
          ) : (
            <T>Shown wherever the profile is named, in the profile's color.</T>
          )}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-4">
          <div className="flex h-11 items-center gap-3 rounded-lg border border-border/60 px-3 text-sm">
            {icon ? <SidebarIconGlyph icon={icon} className="size-6 shrink-0" /> : props.fallback}
            <span className="min-w-0 flex-1 truncate" dir={textDirection(props.name)}>
              {props.name}
            </span>
          </div>
          <ProjectIconPicker
            draft={draft}
            savedIcon={current?.kind === "lucide" ? current.name : null}
            onDraftChange={setDraft}
            onEnter={save}
            preview={null}
            colors={props.color === undefined}
            extraTab={{
              label: <T>Image</T>,
              active: mode === "image",
              onActiveChange: (active) => setMode(active ? "image" : "symbol"),
              pane: <ImageIconSource onImage={setImage} />,
            }}
          />
        </div>
      </DialogPanel>
      <DialogFooter>
        {current ? (
          <Button
            variant="ghost-destructive"
            className="me-auto"
            onClick={() => {
              props.onSelect(undefined);
              props.onClose();
            }}
          >
            <T>Remove icon</T>
          </Button>
        ) : null}
        <Button variant="outline" onClick={props.onClose}>
          <T>Cancel</T>
        </Button>
        <Button onClick={save} disabled={!icon}>
          <T>Save icon</T>
        </Button>
      </DialogFooter>
    </>
  );
}

function ImageIconSource(props: { readonly onImage: (image: LocalImageIcon) => void }) {
  const gt = useGT();
  const fileInput = useRef<HTMLInputElement>(null);
  const [site, setSite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchSiteIcon = window.desktopBridge?.fetchSiteIcon;

  const load = async (make: () => Promise<LocalImageIcon | null>, failure: string) => {
    setBusy(true);
    setError(null);
    const image = await make().catch(() => null);
    setBusy(false);
    if (image) props.onImage(image);
    else setError(failure);
  };
  const loadSite = () => {
    if (!fetchSiteIcon || site.trim() === "" || busy) return;
    void load(
      async () => {
        const raw = await fetchSiteIcon(site.trim());
        return raw ? rasterizeIcon(raw) : null;
      },
      gt`No icon found for that website.`,
    );
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label render={<div />}>
          <T>From a file</T>
        </Label>
        <Button variant="outline" disabled={busy} onClick={() => fileInput.current?.click()}>
          <UploadIcon aria-hidden />
          <T>Choose image…</T>
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept={IMAGE_TYPES}
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file)
              void load(() => iconFromFile(file), gt`That file is not an image T3 Code can read.`);
          }}
        />
      </div>
      {fetchSiteIcon ? (
        <div className="space-y-1.5">
          <Label htmlFor="sidebar-icon-site">
            <T>From a website</T>
          </Label>
          <div className="flex gap-2">
            <Input
              id="sidebar-icon-site"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="github.com"
              value={site}
              onChange={(event) => setSite(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                loadSite();
              }}
            />
            <Button variant="outline" disabled={busy || site.trim() === ""} onClick={loadSite}>
              {busy ? <Spinner size="sm" tone="muted" /> : <GlobeIcon aria-hidden />}
              <T context="verb, fetches a website's icon">Get icon</T>
            </Button>
          </div>
        </div>
      ) : null}
      <p className={cn("text-xs", error ? "text-destructive-foreground" : "text-muted-foreground")}>
        {error ?? (
          <T>
            The image is resized to a small square and kept on this device. PNG, JPEG, SVG, ICO,
            WebP and GIF all work.
          </T>
        )}
      </p>
    </div>
  );
}
