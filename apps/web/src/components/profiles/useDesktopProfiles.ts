import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { DesktopProfileInput } from "@t3tools/contracts/ipc";
import { msg, useMessages, type Msg } from "gt-react";
import { useState } from "react";

import {
  desktopProfilesStateAtom,
  getDesktopProfilesBridge,
  refreshDesktopProfilesState,
} from "~/state/desktopProfiles";
import { useEnvironmentQuery } from "~/state/query";
import { stackedThreadToast, toastManager } from "../ui/toast";

async function settle(action: () => Promise<unknown>): Promise<unknown> {
  try {
    await action();
    return null;
  } catch (error) {
    return error ?? new Error("Unknown error");
  }
}

/** The desktop's profiles and their actions, each with a toast on failure. */
export function useDesktopProfiles() {
  const m = useMessages();
  const bridge = getDesktopProfilesBridge();
  const query = useEnvironmentQuery(bridge ? desktopProfilesStateAtom : null);
  const [pending, setPending] = useState(false);

  const run = async (title: string | Msg, action: () => Promise<unknown>): Promise<boolean> => {
    if (!bridge || pending) return false;
    setPending(true);
    const error = await settle(action);
    refreshDesktopProfilesState();
    setPending(false);
    if (error === null) return true;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(title),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, m) ?? error.message)
            : m(msg("Something went wrong.")),
      }),
    );
    return false;
  };

  return {
    supported: bridge !== undefined,
    state: bridge ? query.data : null,
    busy: pending,
    refresh: refreshDesktopProfilesState,
    save: (input: DesktopProfileInput) =>
      run(msg("Could not save the profile"), () => bridge!.save(input)),
    remove: (name: string) => run(msg("Could not remove the profile"), () => bridge!.remove(name)),
  };
}
