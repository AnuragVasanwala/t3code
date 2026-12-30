import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { fetchSiteIcon as fetchIcon } from "../../app/DesktopSiteIcon.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

export const fetchSiteIcon = makeIpcMethod({
  channel: IpcChannels.FETCH_SITE_ICON_CHANNEL,
  payload: Schema.String.check(Schema.isMaxLength(2_048)),
  result: Schema.NullOr(Schema.String),
  handler: Effect.fn("desktop.ipc.siteIcon.fetch")(function* (url) {
    return yield* fetchIcon(url);
  }),
});
