import {
  DESKTOP_PROFILE_BACKEND_ID_PREFIX,
  desktopProfileBackendId,
  type DesktopProfileInput,
  type DesktopProfileRecord,
  type DesktopProfilesState,
} from "@t3tools/contracts/ipc";
import * as NetService from "@t3tools/shared/Net";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopObservability from "../app/DesktopObservability.ts";
import * as DesktopProfile from "../app/DesktopProfile.ts";
import * as DesktopBackendConfiguration from "./DesktopBackendConfiguration.ts";
import * as DesktopBackendPool from "./DesktopBackendPool.ts";
import * as DesktopServerExposure from "./DesktopServerExposure.ts";

const MAX_TCP_PORT = 65_535;

export class DesktopProfileRegistryError extends Schema.TaggedError<DesktopProfileRegistryError>()(
  "DesktopProfileRegistryError",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not read or save the profile list at ${this.path}. Fix or delete the file, then try again.`;
  }
}

export class DesktopProfilesUnavailableError extends Schema.TaggedError<DesktopProfilesUnavailableError>()(
  "DesktopProfilesUnavailableError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Profiles are not available in this app.";
  }
}

/** Runs every profile with its own data on a loopback backend beside the primary. */
export class DesktopProfileBackends extends Context.Service<
  DesktopProfileBackends,
  {
    readonly reconcile: Effect.Effect<void>;
    readonly state: Effect.Effect<DesktopProfilesState, DesktopProfileRegistryError>;
    readonly save: (
      input: DesktopProfileInput,
    ) => Effect.Effect<
      DesktopProfilesState,
      DesktopProfileRegistryError | DesktopProfile.DesktopProfileInputError
    >;
    readonly remove: (
      name: string,
    ) => Effect.Effect<DesktopProfilesState, DesktopProfileRegistryError>;
  }
>()("@t3tools/desktop/backend/DesktopProfileBackends") {}

const { logInfo, logWarning } = DesktopObservability.makeComponentLogger(
  "desktop-profile-backends",
);

/** Optional, so hosts and tests that never provide profiles keep their requirements. */
export const optional = Effect.serviceOption(DesktopProfileBackends).pipe(
  Effect.flatMap(Effect.fromOption),
  Effect.mapError((cause) => new DesktopProfilesUnavailableError({ cause })),
);

const isProfileInstance = (id: string) => id.startsWith(DESKTOP_PROFILE_BACKEND_ID_PREFIX);

export const layer = Layer.effect(
  DesktopProfileBackends,
  Effect.gen(function* () {
    const pool = yield* DesktopBackendPool.DesktopBackendPool;
    const configuration = yield* DesktopBackendConfiguration.DesktopBackendConfiguration;
    const serverExposure = yield* DesktopServerExposure.DesktopServerExposure;
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const fileSystem = yield* FileSystem.FileSystem;
    const net = yield* NetService.NetService;
    const mutex = yield* Semaphore.make(1);
    const signatures = yield* Ref.make(new Map<string, string>());
    // Read by the renderer's frequent topology polls, so kept in memory rather than re-read.
    const labels = yield* Ref.make(new Map<string, string>());

    const registryPath = DesktopProfile.profileRegistryPath({
      appDataDirectory: environment.appDataDirectory,
      isDevelopment: environment.isDevelopment,
      joinPath: environment.path.join,
    });
    const readProfiles = DesktopProfile.readProfileRegistry(registryPath).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
    );
    const readProfilesOrFail = readProfiles.pipe(
      Effect.flatMap(Effect.fromOption),
      Effect.mapError(
        () =>
          new DesktopProfileRegistryError({
            path: registryPath,
            cause: "The file is not a profile list.",
          }),
      ),
    );
    const writeProfiles = (profiles: ReadonlyArray<DesktopProfileRecord>) =>
      DesktopProfile.writeProfileRegistry(registryPath, profiles).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.mapError((cause) => new DesktopProfileRegistryError({ path: registryPath, cause })),
      );

    // The primary backend reads its profile's folders when it starts, so it keeps this one.
    const startupPrimary = Option.flatMap(yield* readProfiles, (profiles) =>
      Option.fromNullishOr(DesktopProfile.primaryProfile(profiles)),
    );

    const allocatePort = Effect.gen(function* () {
      const taken = new Set<number>();
      for (const instance of yield* pool.list) {
        const config = yield* instance.currentConfig;
        if (Option.isSome(config)) taken.add(Number(config.value.httpBaseUrl.port));
      }
      const primaryPort = (yield* serverExposure.backendConfig).port;
      for (let port = primaryPort + 1; port <= MAX_TCP_PORT; port += 1) {
        if (!taken.has(port) && (yield* net.canListenOnHost(port, "127.0.0.1"))) return port;
      }
      return yield* new NetService.NetError({ message: "No loopback port is free." });
    });

    const start = Effect.fn("desktop.profileBackends.start")(function* (
      resolveProfile: NonNullable<
        DesktopBackendConfiguration.DesktopBackendConfiguration["Service"]["resolveProfile"]
      >,
      profile: DesktopProfileRecord,
    ) {
      const id = DesktopBackendPool.BackendInstanceId(desktopProfileBackendId(profile));
      const port = yield* allocatePort;
      yield* logInfo("starting profile backend", { id, port });
      const instance = yield* pool.register({
        id,
        label: Ref.get(labels).pipe(Effect.map((current) => current.get(id) ?? profile.label)),
        configResolve: resolveProfile({ port, profile }),
        onStateDirOwned: () => logWarning("another server is using this profile's T3 home", { id }),
      });
      yield* Ref.update(signatures, (current) =>
        new Map(current).set(id, DesktopProfile.profileBackendSignature(profile)),
      );
      yield* instance.start;
    });

    const reconcile = mutex
      .withPermits(1)(
        Effect.gen(function* () {
          const resolveProfile = configuration.resolveProfile;
          if (resolveProfile === undefined) return;
          const profiles = yield* readProfiles;
          if (Option.isNone(profiles)) {
            return yield* logWarning(
              "the profile list is unreadable; leaving profiles as they are",
              {
                path: registryPath,
              },
            );
          }
          yield* Ref.set(
            labels,
            new Map(
              profiles.value.map((profile) => [desktopProfileBackendId(profile), profile.label]),
            ),
          );
          const primaryName = Option.map(startupPrimary, (profile) => profile.name);
          const wanted = new Map(
            profiles.value
              .filter(
                (profile) => profile.data === "own" && !Option.contains(primaryName, profile.name),
              )
              .map((profile) => [desktopProfileBackendId(profile), profile] as const),
          );
          const running = (yield* pool.list).filter((instance) => isProfileInstance(instance.id));
          const started = yield* Ref.get(signatures);
          for (const instance of running) {
            const profile = wanted.get(instance.id);
            if (
              profile !== undefined &&
              started.get(instance.id) === DesktopProfile.profileBackendSignature(profile)
            ) {
              wanted.delete(instance.id);
              continue;
            }
            yield* logInfo("stopping profile backend", { id: instance.id });
            yield* pool.unregister(instance.id).pipe(Effect.ignore);
          }
          for (const profile of wanted.values()) {
            yield* start(resolveProfile, profile).pipe(
              Effect.catch((error) =>
                logWarning("could not start profile backend", {
                  profile: profile.name,
                  error: error.message,
                }),
              ),
            );
          }
        }),
      )
      .pipe(Effect.withSpan("desktop.profileBackends.reconcile"));

    const state = readProfilesOrFail.pipe(
      Effect.map((profiles): DesktopProfilesState => ({
        profiles,
        primaryProfile: Option.getOrNull(startupPrimary),
      })),
    );

    return DesktopProfileBackends.of({
      reconcile,
      state,
      save: Effect.fn("desktop.profileBackends.save")(function* (input) {
        const profiles = yield* DesktopProfile.saveProfile(yield* readProfilesOrFail, input);
        yield* writeProfiles(profiles);
        yield* reconcile;
        return yield* state;
      }),
      remove: Effect.fn("desktop.profileBackends.remove")(function* (name) {
        const profiles = yield* readProfilesOrFail;
        yield* writeProfiles(profiles.filter((profile) => profile.name !== name));
        yield* reconcile;
        return yield* state;
      }),
    });
  }),
);
