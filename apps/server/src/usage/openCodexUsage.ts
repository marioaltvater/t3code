import { UsageLimitSourceId, type UsageLimitSourceSnapshot } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const timestamp = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
  Schema.makeFilter(
    (s) => Number.isFinite(Date.parse(s)) && DateTime.formatIso(DateTime.makeUnsafe(s)) === s,
  ),
);
const decodeSnapshot = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      version: Schema.Literal(1),
      checkedAt: timestamp,
      openai: Schema.optional(Schema.Unknown),
      anthropic: Schema.optional(Schema.Unknown),
    }),
  ),
);
const decodeAccount = Schema.decodeUnknownOption(
  Schema.Struct({
    windows: Schema.Array(
      Schema.Struct({
        kind: Schema.Literals(["session", "weekly"]),
        observedAt: timestamp,
        resetsAt: Schema.optional(timestamp),
        usedPercent: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
      }),
    ).check(Schema.isMaxLength(2)),
    credits: Schema.optional(Schema.Unknown),
  }),
);
const decodeCredits = Schema.decodeUnknownOption(
  Schema.Struct({
    availableCount: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
    checkedAt: timestamp,
    expiresAt: Schema.Array(timestamp).check(Schema.isMaxLength(100)),
  }),
);

// Only the private collector contacts the hub. Refreshing from a client can only reread this file.
const readSnapshot = Effect.fn("UsageLimitSources.readSnapshot")(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = `${yield* HostProcess.HomeDirectory}/.local/state/t3-opencodex`;
    const path = `${directory}/limits.json`;
    const uid = process.getuid?.();
    const owned = (stat: FileSystem.File.Info) =>
      uid !== undefined && Option.contains(stat.uid, uid) && (stat.mode & 0o077) === 0;
    const parent = yield* fs.lstat(directory);
    if (parent.type !== "Directory" || !owned(parent)) return;
    const entry = yield* fs.lstat(path);
    if (entry.type !== "File" || !owned(entry)) return;
    const file = yield* fs.open(path);
    const info = yield* file.stat;
    if (!owned(info) || info.type !== "File" || info.size > 8192n) return;
    const bytes = yield* file.readAlloc(8193);
    if (Option.isNone(bytes) || bytes.value.length !== Number(info.size)) return;
    return Option.getOrUndefined(decodeSnapshot(new TextDecoder().decode(bytes.value)));
  },
  Effect.scoped,
  Effect.timeout("2 seconds"),
  Effect.orElseSucceed(() => undefined),
);

export const readOpenCodexUsage = Effect.fn("UsageLimitSources.readOpenCodexUsage")(function* () {
  const snapshot = yield* readSnapshot();
  const now = yield* DateTime.now;
  const checkedAt = snapshot?.checkedAt ?? DateTime.formatIso(now);
  const valid = snapshot && Date.parse(checkedAt) <= DateTime.toEpochMillis(now) + 60_000;
  return (["openai", "anthropic"] as const).map((provider): UsageLimitSourceSnapshot => {
    const account = valid ? Option.getOrUndefined(decodeAccount(snapshot[provider])) : undefined;
    const credits = Option.getOrUndefined(decodeCredits(account?.credits));
    const windows = account?.windows ?? [];
    const unavailable = !account || new Set(windows.map((w) => w.kind)).size !== windows.length;
    return {
      id: UsageLimitSourceId.make(`opencodex-${provider}`),
      kind: "openCodex",
      label: provider === "openai" ? "OpenCodex · OpenAI" : "OpenCodex · Anthropic",
      checkedAt,
      accounts: [],
      openCodex: unavailable
        ? { provider, windows: [], unavailable: true }
        : { provider, windows, ...(credits ? { credits } : {}) },
    };
  });
});
