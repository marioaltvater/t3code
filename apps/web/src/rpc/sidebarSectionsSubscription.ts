import type { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import {
  subscribeDynamicWithSession,
  type EnvironmentRpcStreamFailure,
} from "@t3tools/client-runtime/rpc";
import {
  WS_METHODS,
  type EnvironmentId,
  type SidebarClient,
  type SidebarSectionEvent,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

export function subscribeSidebarSections(
  environmentId: EnvironmentId,
  clientId: string,
  surface: SidebarClient["surface"],
): Stream.Stream<
  SidebarSectionEvent,
  EnvironmentRpcStreamFailure<typeof WS_METHODS.sidebarSectionsConnect>,
  EnvironmentSupervisor.EnvironmentSupervisor
> {
  return subscribeDynamicWithSession(
    WS_METHODS.sidebarSectionsConnect,
    (session) =>
      session.initialConfig.pipe(
        Effect.flatMap((config) =>
          config.environment.capabilities.sidebarSections === true
            ? Effect.succeed({ environmentId, clientId, surface })
            : Effect.never,
        ),
        Effect.catch(() => Effect.never),
      ),
    // A read-only environment must not cancel the bridges for other environments.
    // The subscription waits for a new authorized session before trying this one again.
    { onExpectedFailure: () => Effect.void },
  ).pipe(Stream.map(([, event]) => event));
}
