import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as AgentMessages from "./AgentMessages.ts";
import * as ProfilePeers from "./ProfilePeers.ts";

const encodeAnswer = Schema.encodeEffect(Schema.toCodecJson(ProfilePeers.AgentAnswer));

const refused = HttpServerResponse.empty({ status: 403 });

/** Only another profile of this app can sign a request. A browser page never sends one. */
export const layer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    // Taken here: a handler sees only the services of the whole server, and these are not.
    const peers = yield* ProfilePeers.ProfilePeers;
    const agentMessages = yield* AgentMessages.AgentMessages;
    yield* router.add(
      "POST",
      ProfilePeers.AGENT_MESSAGES_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const length = Number(request.headers["content-length"]);
        if (request.headers.origin !== undefined || !(length <= ProfilePeers.MAX_REQUEST_BYTES)) {
          return refused;
        }
        const verified = yield* peers.verify({
          body: yield* request.text,
          time: request.headers[ProfilePeers.TIME_HEADER],
          signature: request.headers[ProfilePeers.SIGNATURE_HEADER],
        });
        if (verified === undefined) return refused;
        const answer = yield* agentMessages.answerPeer(verified);
        return HttpServerResponse.jsonUnsafe(yield* encodeAnswer(answer), {
          headers: { "cache-control": "no-store" },
        });
      }).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 400 }))),
    );
  }),
);
