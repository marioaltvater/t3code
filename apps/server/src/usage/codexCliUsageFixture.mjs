import * as NodeFS from "node:fs";
import * as NodeReadline from "node:readline";
import * as NodePath from "node:path";

const state = NodePath.join(process.env.CODEX_HOME, "usage-state.json");
const calls = NodePath.join(process.env.CODEX_HOME, "usage-calls.jsonl");
const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const reply = (id, result) => write({ id, result });

NodeReadline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method } = JSON.parse(line);
  NodeFS.appendFileSync(calls, `${JSON.stringify(method)}\n`);
  if (method === "initialize") {
    return reply(id, {
      userAgent: "fixture/0.173.0",
      codexHome: process.env.CODEX_HOME,
      platformFamily: "unix",
      platformOs: "linux",
    });
  }
  if (method === "initialized") return;
  if (method === "account/read") {
    return reply(id, { account: null, requiresOpenaiAuth: false });
  }
  if (method === "config/read") {
    return reply(id, {
      config: {
        model_provider: "hub-relay",
        model_providers: { "hub-relay": { base_url: "https://relay.invalid/v1" } },
      },
      origins: {},
    });
  }
  if (method === "skills/list" || method === "model/list") {
    return reply(id, {
      data:
        method === "model/list"
          ? [
              {
                id: "relay-fixture",
                model: "relay-fixture",
                displayName: "Relay Fixture",
                description: "",
                hidden: false,
                isDefault: true,
                inputModalities: ["text"],
                defaultReasoningEffort: "medium",
                supportedReasoningEfforts: [],
              },
            ]
          : [],
    });
  }
  const { mode, now } = JSON.parse(NodeFS.readFileSync(state, "utf8"));
  if (method !== "account/rateLimits/read" || mode === "failure") {
    return write({ id, error: { code: -32000, message: "private fixture account failure" } });
  }
  const window = (usedPercent, windowDurationMins) => ({
    usedPercent,
    windowDurationMins,
    resetsAt: Math.floor(now / 1000) + (mode === "stale" ? -60 : windowDurationMins * 60),
  });
  reply(id, {
    accountId: "private-fixture-account",
    ordinaryUsageAllowed: false,
    rateLimits: {
      limitId: "codex",
      primary: window(20, 300),
      secondary: window(0, 10080),
    },
    rateLimitResetCredits: {
      availableCount: 2,
      credits: [
        {
          id: "private-fixture-credit",
          status: "available",
          grantedAt: Math.floor(now / 1000),
          resetType: "codexRateLimits",
        },
      ],
    },
  });
});
