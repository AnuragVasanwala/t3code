import { DesktopProfileInputSchema, DesktopProfilesStateSchema } from "@t3tools/contracts/ipc";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopProfileBackends from "../../backend/DesktopProfileBackends.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

export const getProfilesState = makeIpcMethod({
  channel: IpcChannels.PROFILES_GET_STATE_CHANNEL,
  payload: Schema.Void,
  result: DesktopProfilesStateSchema,
  handler: Effect.fn("desktop.ipc.profiles.getState")(function* () {
    return yield* (yield* DesktopProfileBackends.optional).state;
  }),
});

export const saveProfile = makeIpcMethod({
  channel: IpcChannels.PROFILES_SAVE_CHANNEL,
  payload: DesktopProfileInputSchema,
  result: DesktopProfilesStateSchema,
  handler: Effect.fn("desktop.ipc.profiles.save")(function* (input) {
    return yield* (yield* DesktopProfileBackends.optional).save(input);
  }),
});

export const removeProfile = makeIpcMethod({
  channel: IpcChannels.PROFILES_REMOVE_CHANNEL,
  payload: Schema.String,
  result: DesktopProfilesStateSchema,
  handler: Effect.fn("desktop.ipc.profiles.remove")(function* (name) {
    return yield* (yield* DesktopProfileBackends.optional).remove(name);
  }),
});
