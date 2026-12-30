import type { DesktopBridge, DesktopProfilesState } from "@t3tools/contracts/ipc";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-react";

import { markedTextEnglish, type MarkedText } from "@t3tools/client-runtime/errors";
import { appAtomRegistry } from "~/rpc/atomRegistry";

type DesktopProfilesBridge = NonNullable<DesktopBridge["profiles"]>;

class DesktopProfilesUnavailableError extends Schema.TaggedError<DesktopProfilesUnavailableError>()(
  "DesktopProfilesUnavailableError",
  {},
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [msg("Profiles are available in the desktop app.")];
  }
}

class DesktopProfilesLoadError extends Schema.TaggedError<DesktopProfilesLoadError>()(
  "DesktopProfilesLoadError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [msg("Failed to load the profiles.")];
  }
}

export function getDesktopProfilesBridge(): DesktopProfilesBridge | undefined {
  return typeof window === "undefined" ? undefined : window.desktopBridge?.profiles;
}

const loadDesktopProfilesState = Effect.fn("loadDesktopProfilesState")(function* () {
  const bridge = getDesktopProfilesBridge();
  if (!bridge) {
    return yield* new DesktopProfilesUnavailableError();
  }
  return yield* Effect.tryPromise({
    try: (): Promise<DesktopProfilesState> => bridge.getState(),
    catch: (cause) => new DesktopProfilesLoadError({ cause }),
  });
});

export const desktopProfilesStateAtom = Atom.make(loadDesktopProfilesState()).pipe(
  // A hand edit of the list file shows up on the next remount.
  Atom.keepAlive,
  Atom.swr({ staleTime: 5_000, revalidateOnMount: true }),
  Atom.withLabel("desktop:profiles:load"),
);

export function refreshDesktopProfilesState(): void {
  appAtomRegistry.refresh(desktopProfilesStateAtom);
}
