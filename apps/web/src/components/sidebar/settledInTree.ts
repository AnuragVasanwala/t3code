import * as Schema from "effect/Schema";

import { useLocalStorage } from "~/hooks/useLocalStorage";

/**
 * Whether the project tree lists settled threads in their folders, below the active ones. Off,
 * they return to the Settled section, which starts collapsed.
 */
export function useSettledInTree() {
  return useLocalStorage("t3code:sidebar:settled-in-tree", true, Schema.Boolean);
}
