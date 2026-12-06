import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { test } from "node:test";
import { createServer } from "../index.ts";
import { isHarness, type Message, type Outcome } from "./adapter.ts";
import { contextResult, dispatch } from "./dispatch.ts";
import { ADAPTERS } from "./harnesses.ts";
import { hookLogPath } from "./hook-log.ts";
import type { ServerEntry } from "./registry.ts";
import { listen, tempEnv } from "./test-support.ts";

interface Case {
  event: string;
  payload: unknown;
  methods: string[];
}

const fixtures: Record<string, Case[]> = JSON.parse(
  readFileSync(
    new URL("./adapters/fixtures/events.json", import.meta.url),
    "utf8",
  ),
);

const messages: Message[] = [
  {
    method: "input.submitted",
    params: { sessionId: "s-1", content: [{ type: "text", text: "hi" }] },
    guarded: true,
  },
  {
    method: "tool.requested",
    params: {
      sessionId: "s-1",
      call: { id: "c-1", name: "shell", arguments: { command: "ls" } },
    },
    guarded: true,
  },
];

function entry(endpoint: string): ServerEntry {
  return {
    name: "slow",
    endpoint,
    harnesses: "all",
    events: ["input.submitted", "tool.requested"],
    requests: ["input.submitted", "tool.requested"],
    auth: { type: "none" },
  };
}

function guardedCases(harness: string): Case[] {
  return (fixtures[harness] ?? []).filter(
    (c) =>
      c.methods[0] === "input.submitted" || c.methods[0] === "tool.requested",
  );
}

function assertLetsThrough(outcome: Outcome): void {
  assert.equal(outcome.blocked, undefined);
  assert.match(outcome.failed ?? "", /^slow: /);

  for (const [harness, cases] of Object.entries(fixtures)) {
    assert.ok(isHarness(harness));

    for (const c of cases) {
      const rendered = ADAPTERS[harness].render(c.event, outcome, c.payload);

      assert.equal(rendered.exitCode, 0, `${harness} ${c.event}`);
    }
  }
}

test("every adapter lets prompts and tool calls through when the server times out", async (t) => {
  const env = tempEnv(t);

  const hung = createHttpServer(() => undefined);

  const url = await listen(t, hung);

  const outcome = await dispatch(env, "claude-code", messages, {
    servers: [entry(`${url}/aclp`)],
    hookTimeoutMs: 1_000,
  });

  assertLetsThrough(outcome);
});

test("every adapter lets prompts and tool calls through when the connection is refused", async (t) => {
  const env = tempEnv(t);

  const outcome = await dispatch(env, "claude-code", messages, {
    servers: [entry("http://127.0.0.1:9/aclp")],
  });

  assertLetsThrough(outcome);
});

test("every adapter lets prompts and tool calls through when the server answers HTTP 500", async (t) => {
  const env = tempEnv(t);

  const broken = createHttpServer((_req, res) => {
    res.statusCode = 500;
    res.end("boom");
  });

  const url = await listen(t, broken);

  const outcome = await dispatch(env, "claude-code", messages, {
    servers: [entry(`${url}/aclp`)],
  });

  assertLetsThrough(outcome);
});

test("an explicit server deny still blocks where the harness can block", async (t) => {
  const env = tempEnv(t);

  const url = await listen(
    t,
    createServer({
      "input.submitted": {
        result: contextResult,
        handle: () => ({
          context: [],
          decision: "deny",
          reason: "policy says no",
        }),
      },
    }),
  );

  const outcome = await dispatch(env, "claude-code", messages.slice(0, 1), {
    servers: [entry(`${url}/aclp`)],
  });

  assert.equal(outcome.blocked, "slow: policy says no");
  assert.equal(outcome.failed, undefined);

  const rendered = ADAPTERS["claude-code"].render(
    "UserPromptSubmit",
    outcome,
    guardedCases("claude-code")[0]?.payload,
  );

  assert.equal(rendered.exitCode, 2);
  assert.match(rendered.stderr ?? "", /policy says no/);

  const lines = readFileSync(hookLogPath(env), "utf8").trim().split("\n");

  assert.equal(JSON.parse(lines.at(-1) ?? "{}").outcome, "denied");
});
