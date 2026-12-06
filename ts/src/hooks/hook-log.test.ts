import assert from "node:assert/strict";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { dispatch } from "./dispatch.ts";
import { hookLogPath, logHook, MAX_LOG_BYTES } from "./hook-log.ts";
import { tempEnv } from "./test-support.ts";

test("a failed run is logged as one JSON line without prompt text", async (t) => {
  const env = tempEnv(t);

  await dispatch(
    env,
    "claude-code",
    [
      {
        method: "input.submitted",
        params: {
          sessionId: "s-1",
          content: [{ type: "text", text: "secret prompt" }],
        },
        guarded: true,
      },
    ],
    {
      event: "UserPromptSubmit",
      servers: [
        {
          name: "down",
          endpoint: "http://127.0.0.1:9/aclp",
          harnesses: "all",
          events: ["input.submitted"],
          requests: ["input.submitted"],
          auth: { type: "none" },
        },
      ],
    },
  );

  const text = readFileSync(hookLogPath(env), "utf8");

  const line = JSON.parse(text.trim());

  assert.deepEqual(Object.keys(line), [
    "timestamp",
    "harness",
    "event",
    "server",
    "durationMs",
    "outcome",
    "error",
  ]);
  assert.equal(line.harness, "claude-code");
  assert.equal(line.event, "UserPromptSubmit");
  assert.equal(line.server, "down");
  assert.equal(line.outcome, "failed");
  assert.doesNotMatch(text, /secret prompt/);
});

test("the log stays bounded and never throws", (t) => {
  const env = tempEnv(t);

  logHook(env, {
    harness: "codex",
    event: "Stop",
    server: "s",
    durationMs: 1,
    outcome: "ok",
  });

  writeFileSync(hookLogPath(env), `${"x".repeat(100)}\n`.repeat(12_000));

  logHook(env, {
    harness: "codex",
    event: "Stop",
    server: "s",
    durationMs: 1,
    outcome: "ok",
  });

  assert.ok(statSync(hookLogPath(env)).size < MAX_LOG_BYTES);
  assert.equal(
    JSON.parse(
      readFileSync(hookLogPath(env), "utf8").trim().split("\n").at(-1) ?? "{}",
    ).outcome,
    "ok",
  );

  assert.doesNotThrow(() =>
    logHook(
      { ...env, home: "/dev/null/nope" },
      {
        harness: "codex",
        event: "Stop",
        server: "s",
        durationMs: 1,
        outcome: "ok",
      },
    ),
  );
});
