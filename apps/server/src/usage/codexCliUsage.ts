import { UsageLimitSourceId, type UsageLimitSourceSnapshot } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { withCodexAppServerClient } from "../provider/CodexProvider.ts";
import { codexRateLimitsToLimits } from "../provider/codexUsageLimits.ts";

export const readCodexCliUsage = Effect.fn("UsageLimitSources.readCodexCliUsage")(function* () {
  const cwd = yield* HostProcess.HomeDirectory;
  // Account RPCs use the CLI's ChatGPT backend even when model requests go through a relay.
  const result = yield* Effect.scoped(
    Effect.gen(function* () {
      const { client } = yield* withCodexAppServerClient({
        binaryPath: "codex",
        cwd,
        launchArgs: "--disable plugins --disable apps --disable connectors",
      });
      return yield* client.request("account/rateLimits/read", null);
    }),
  ).pipe(Effect.timeout("12 seconds"), Effect.result);
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const base = {
    id: UsageLimitSourceId.make("local-codex-cli"),
    kind: "codexCli",
    label: "Local Codex CLI account",
    checkedAt,
    accounts: [],
  } as const;
  if (result._tag === "Failure") {
    // Failed reads cannot validate the login. Drop prior values and keep raw errors private.
    return { ...base, codexCli: { windows: [], unavailable: "probeFailed" } } as const;
  }
  const response = result.success;
  const { windows } = codexRateLimitsToLimits({
    snapshot: response.rateLimits,
    rateLimitsByLimitId: response.rateLimitsByLimitId,
    checkedAt,
  });
  const count = response.rateLimitResetCredits?.availableCount;
  return {
    ...base,
    codexCli: {
      windows,
      ...(count !== undefined && Number.isSafeInteger(count) && count >= 0
        ? { bankedCredits: count }
        : {}),
      ...(windows.length === 0 ? { unavailable: "noWindows" } : {}),
    },
  } satisfies UsageLimitSourceSnapshot;
});
