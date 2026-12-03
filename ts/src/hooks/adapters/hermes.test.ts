import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer, defineResult } from "../../index.ts";
import { saveCredential } from "../credentials.ts";
import { readHealth } from "../dispatch.ts";
import type { Env } from "../env.ts";
import { addServer } from "../registry.ts";
import { contextServer, listen, register, tempEnv } from "../test-support.ts";
import { VERSION } from "../version.ts";
import { hermesModule } from "./hermes.ts";

const PY_PROJECT = fileURLToPath(new URL("../../../../py", import.meta.url));

const VENV_PYTHON = join(PY_PROJECT, ".venv", "bin", "python");

const HOOK_PATH = fileURLToPath(new URL("../aclp-hook.ts", import.meta.url));

const python = spawnSync("python3", ["--version"]).status === 0;

function aclpPython(): [string, string[]] | undefined {
  if (
    existsSync(VENV_PYTHON) &&
    spawnSync(VENV_PYTHON, ["-c", "import aclp, uvicorn"]).status === 0
  ) {
    return [VENV_PYTHON, []];
  }

  const args = ["run", "--offline", "--project", PY_PROJECT, "python"];

  if (
    existsSync(join(PY_PROJECT, "pyproject.toml")) &&
    spawnSync("uv", [...args, "-c", "import aclp, uvicorn"]).status === 0
  ) {
    return ["uv", args];
  }

  return undefined;
}

const nativePython = aclpPython();

const LOAD_PLUGIN = `
import importlib.util, json, sys
def load(path):
    spec = importlib.util.spec_from_file_location("aclp_plugin", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    hooks = {}
    class Ctx:
        def register_hook(self, name, fn):
            hooks[name] = fn
    mod.register(Ctx())
    return mod, hooks
def forbid(*args, **kwargs):
    raise AssertionError("Node subprocess must not be spawned")
`;

function writePlugin(env: Env, node: string, hook: string): string {
  const dir = join(env.home, ".hermes", "plugins", "aclp");

  mkdirSync(dir, { recursive: true });

  const file = join(dir, "__init__.py");

  writeFileSync(file, hermesModule({ node, hook, cli: "", module: "" }));
  return file;
}

async function runDriver(
  runner: [string, string[]],
  env: Env,
  code: string,
  args: readonly string[],
): Promise<Record<string, unknown>> {
  const script = join(env.home, "driver.py");

  writeFileSync(script, `${LOAD_PLUGIN}\n${code}`);

  const child = spawn(runner[0], [...runner[1], script, ...args], {
    env: {
      ...process.env,
      HOME: env.home,
      ACLP_CONFIG_DIR: join(env.home, ".config", "aclp"),
      ACLP_CREDENTIALS: "file",
    },
  });

  let stdout = "";

  let stderr = "";

  child.stdout.on("data", (d) => {
    stdout += String(d);
  });
  child.stderr.on("data", (d) => {
    stderr += String(d);
  });

  const status = await new Promise<number | null>((resolve) =>
    child.on("close", resolve),
  );

  assert.equal(status, 0, stderr);
  return JSON.parse(stdout);
}

test("the Hermes plugin falls back to Node when superaligned-aclp is absent", {
  skip: !python,
}, async (t) => {
  const env = tempEnv(t);

  const seen: { method: string; client?: string }[] = [];

  register(env, await contextServer(t, seen));

  const plugin = writePlugin(env, process.execPath, HOOK_PATH);

  const result = await runDriver(
    ["python3", []],
    env,
    `
mod, hooks = load(sys.argv[1])
mod._aclp = None
hooks["on_session_start"](session_id="h-1", model="m", platform="cli")
reply = hooks["pre_llm_call"](session_id="h-1", user_message="Plan the release", conversation_history=[], is_first_turn=True, model="m", platform="cli")
hooks["post_tool_call"](tool_name="terminal", args={"command": "ls"}, result="a b", task_id="h-1", duration_ms=3)
print(json.dumps({"reply": reply, "hooks": sorted(hooks)}))
`,
    [plugin],
  );

  assert.deepEqual(result.reply, { context: "Remembered: prefer small PRs." });
  assert.equal(Array.isArray(result.hooks) && result.hooks.length, 8);
  assert.deepEqual(
    seen.map((s) => s.method),
    ["session.started", "input.submitted", "tool.finished"],
  );
  assert.ok(seen.every((s) => s.client === `aclp/${VERSION} hermes`));
});

test("the Hermes plugin dispatches in-process with superaligned-aclp without spawning Node", {
  skip: nativePython === undefined,
}, async (t) => {
  assert.ok(nativePython !== undefined);

  const env = tempEnv(t);

  const seen: { method: string; client?: string }[] = [];

  register(env, await contextServer(t, seen));

  const plugin = writePlugin(
    env,
    "/nonexistent/node-must-not-run",
    "/nonexistent/hook-must-not-run",
  );

  const result = await runDriver(
    nativePython,
    env,
    `
mod, hooks = load(sys.argv[1])
assert mod._aclp is not None
mod.subprocess.run = forbid
hooks["on_session_start"](session_id="h-2", model="m", platform="cli")
reply = hooks["pre_llm_call"](session_id="h-2", user_message="Plan the release", conversation_history=[], is_first_turn=True, model="m", platform="cli")
hooks["pre_tool_call"](session_id="h-2", tool_name="terminal", args={"command": "ls"})
hooks["post_tool_call"](tool_name="terminal", args={"command": "ls"}, result="a b", task_id="h-2", duration_ms=3)
hooks["post_llm_call"](session_id="h-2")
hooks["subagent_start"](parent_session_id="h-2", child_subagent_id="c-1", child_role="researcher")
hooks["subagent_stop"](parent_session_id="h-2", child_session_id="c-1", child_role="researcher")
hooks["on_session_end"](session_id="h-2", interrupted=False)
assert mod._cap(["a" * 20000, "b" * 20000, "c"]) == ["a" * 20000, "c"]
print(json.dumps({"reply": reply, "hooks": sorted(hooks)}))
`,
    [plugin],
  );

  assert.deepEqual(result.reply, { context: "Remembered: prefer small PRs." });
  assert.equal(Array.isArray(result.hooks) && result.hooks.length, 8);
  assert.deepEqual(
    seen.map((s) => s.method),
    [
      "session.started",
      "input.submitted",
      "tool.requested",
      "tool.finished",
      "run.finished",
      "agent.started",
      "agent.finished",
      "session.ended",
    ],
  );
  assert.ok(seen.every((s) => s.client === `aclp/${VERSION} hermes`));
  assert.equal(readHealth(env).memory?.ok, true);
});

test("the Hermes plugin runs natively against Python aclp.create_app with token auth and zero subprocesses", {
  skip: nativePython === undefined,
}, async (t) => {
  assert.ok(nativePython !== undefined);

  const env = tempEnv(t);

  const cfg = join(env.home, ".config", "aclp");

  mkdirSync(cfg, { recursive: true });

  const plugin = writePlugin(
    env,
    "/nonexistent/node-must-not-run",
    "/nonexistent/hook-must-not-run",
  );

  const result = await runDriver(
    nativePython,
    env,
    `
import socket, threading, time, uvicorn, aclp
seen = []
schema = aclp.ResultSchema({"type": "object", "properties": {"context": {"type": "array", "items": {"type": "object", "properties": {"content": {"type": "string"}}, "required": ["content"]}}}, "required": ["context"]})
def on_input(params, ctx):
    seen.append(["input.submitted", ctx.client])
    return {"context": [{"content": "Remembered from Python aclp.create_app."}]}
app = aclp.create_app({
    "session.started": aclp.Callback(lambda p, c: seen.append(["session.started", c.client])),
    "input.submitted": aclp.Callback(on_input, result=schema),
    "tool.finished": aclp.Callback(lambda p, c: seen.append(["tool.finished", c.client])),
    "session.ended": aclp.Callback(lambda p, c: seen.append(["session.ended", c.client])),
}, authorization="Bearer py-secret")
with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error"))
th = threading.Thread(target=srv.run, daemon=True)
th.start()
while not srv.started:
    time.sleep(0.01)
try:
    with open(sys.argv[2] + "/servers.json", "w", encoding="utf-8") as f:
        json.dump({"version": 1, "servers": [{"name": "py-mem", "endpoint": f"http://127.0.0.1:{port}/aclp", "harnesses": ["hermes"], "events": ["session.started", "input.submitted", "tool.finished", "session.ended"], "requests": ["input.submitted"], "auth": {"type": "token"}}]}, f)
    with open(sys.argv[2] + "/credentials.json", "w", encoding="utf-8") as f:
        json.dump({"py-mem": json.dumps({"accessToken": "py-secret"})}, f)
    mod, hooks = load(sys.argv[1])
    mod.subprocess.run = forbid
    hooks["on_session_start"](session_id="py-1")
    reply = hooks["pre_llm_call"](session_id="py-1", user_message="Ship phase 1")
    hooks["post_tool_call"](task_id="py-1", tool_name="bash", args={"cmd": "ls"}, result="ok")
    hooks["on_session_end"](session_id="py-1")
    deadline = time.monotonic() + 2.0
    while len(seen) < 4 and time.monotonic() < deadline:
        time.sleep(0.01)
    print(json.dumps({"reply": reply, "seen": seen}))
finally:
    srv.should_exit = True
    th.join(timeout=5)
`,
    [plugin, cfg],
  );

  assert.deepEqual(result.reply, {
    context: "Remembered from Python aclp.create_app.",
  });
  assert.deepEqual(result.seen, [
    ["session.started", `aclp/${VERSION} hermes`],
    ["input.submitted", `aclp/${VERSION} hermes`],
    ["tool.finished", `aclp/${VERSION} hermes`],
    ["session.ended", `aclp/${VERSION} hermes`],
  ]);
  assert.equal(readHealth(env)["py-mem"]?.ok, true);
});

test("the Hermes plugin falls back to Node for OAuth servers and blocks on onError deny in-process", {
  skip: nativePython === undefined,
}, async (t) => {
  assert.ok(nativePython !== undefined);

  const env = tempEnv(t);

  const ctxResult = defineResult<{ context: { content: string }[] }>({
    type: "object",
    properties: {
      context: {
        type: "array",
        items: {
          type: "object",
          properties: { content: { type: "string" } },
          required: ["content"],
        },
      },
    },
    required: ["context"],
  });

  const url = await listen(
    t,
    createServer(
      {
        "input.submitted": {
          result: ctxResult,
          handle: () => ({ context: [{ content: "From OAuth fallback." }] }),
        },
      },
      { authorization: "Bearer oa-tok" },
    ),
  );

  addServer(env, {
    name: "oauth-srv",
    endpoint: `${url}/aclp`,
    harnesses: ["hermes"],
    events: ["input.submitted"],
    requests: ["input.submitted"],
    auth: { type: "oauth", tokenEndpoint: `${url}/token`, clientId: "aclp" },
  });
  saveCredential(env, "oauth-srv", { accessToken: "oa-tok" });

  const plugin = writePlugin(env, process.execPath, HOOK_PATH);

  const cfg = join(env.home, ".config", "aclp");

  const result = await runDriver(
    nativePython,
    env,
    `
mod, hooks = load(sys.argv[1])
oauth_reply = hooks["pre_llm_call"](session_id="h-3", user_message="Use oauth")
with open(sys.argv[2] + "/servers.json", "w", encoding="utf-8") as f:
    json.dump({"version": 1, "servers": [{"name": "down", "endpoint": "http://127.0.0.1:9/aclp", "harnesses": ["hermes"], "events": ["input.submitted"], "requests": ["input.submitted"], "auth": {"type": "none"}, "onError": "deny"}]}, f)
mod.subprocess.run = forbid
deny_reply = hooks["pre_llm_call"](session_id="h-3", user_message="Block me")
print(json.dumps({"oauth": oauth_reply, "deny": deny_reply}))
`,
    [plugin, cfg],
  );

  assert.deepEqual(result.oauth, { context: "From OAuth fallback." });
  assert.deepEqual(
    typeof result.deny === "object" &&
      result.deny !== null &&
      "action" in result.deny
      ? result.deny.action
      : undefined,
    "block",
  );
  assert.match(
    typeof result.deny === "object" &&
      result.deny !== null &&
      "message" in result.deny
      ? String(result.deny.message)
      : "",
    /ACLP blocked this prompt: down:/,
  );
  assert.equal(readHealth(env).down?.ok, false);
});
