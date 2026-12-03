import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { install, ownsCommand, status, uninstall } from "./install.ts";
import { plan } from "./plan.ts";
import { runtime, tempEnv } from "./test-support.ts";

const userHook = {
  matcher: "Bash",
  hooks: [{ type: "command", command: "echo mine", timeout: 3 }],
};

function seed(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
}

test("installing merges beside the user's own hooks and is idempotent", (t) => {
  const env = tempEnv(t);

  const settings = join(env.home, ".claude", "settings.json");

  seed(settings, { model: "opus", hooks: { PostToolUse: [userHook] } });

  const p = plan("claude-code", env, "user", runtime);

  assert.equal(status(p).installed, false);
  assert.deepEqual(
    install(p).map((c) => c.action),
    ["merge"],
  );
  assert.deepEqual(
    install(p).map((c) => c.action),
    ["unchanged"],
  );
  assert.equal(status(p).installed, true);

  const doc = JSON.parse(readFileSync(settings, "utf8"));

  assert.equal(doc.model, "opus");
  assert.deepEqual(doc.hooks.PostToolUse[0], userHook);
  assert.equal(doc.hooks.PostToolUse.length, 2);
  assert.match(
    doc.hooks.UserPromptSubmit[0].hooks[0].command,
    /'\/opt\/aclp\/dist\/aclp-hook\.js' claude-code UserPromptSubmit$/,
  );

  uninstall(p);

  const after = JSON.parse(readFileSync(settings, "utf8"));

  assert.deepEqual(after, {
    model: "opus",
    hooks: { PostToolUse: [userHook] },
  });
  assert.equal(status(p).installed, false);
});

test("reinstalling replaces an older aclp entry instead of adding a second", (t) => {
  const env = tempEnv(t);

  const hooks = join(env.home, ".codex", "hooks.json");

  const stale = {
    hooks: [
      {
        type: "command",
        command: "'/old/node' '/old/aclp-hook.js' codex SessionStart",
        timeout: 5,
      },
    ],
  };

  seed(hooks, { hooks: { SessionStart: [stale] } });

  const p = plan("codex", env, "user", runtime);

  install(p);

  const doc = JSON.parse(readFileSync(hooks, "utf8"));

  assert.equal(doc.hooks.SessionStart.length, 1);
  assert.match(doc.hooks.SessionStart[0].hooks[0].command, /opt\/aclp/);
});

test("ownership is recognised per harness", () => {
  assert.equal(ownsCommand("'/n' '/x/aclp-hook.js' codex Stop", "codex"), true);
  assert.equal(
    ownsCommand("'/n' '/x/aclp-hook.js' codex Stop", "claude-code"),
    false,
  );
  assert.equal(ownsCommand("echo codex Stop", "codex"), false);
});

test("plugin files are written once and never overwrite a user's own file", (t) => {
  const env = tempEnv(t);

  const p = plan("opencode", env, "user", runtime);

  const [edit] = p.edits;

  assert.ok(edit !== undefined && edit.kind === "file");
  assert.deepEqual(
    install(p).map((c) => c.action),
    ["write"],
  );
  assert.match(
    readFileSync(edit.path, "utf8"),
    /import \{ opencodePlugin \} from "file:\/\/\/opt\/aclp\/dist\/runtime\.js"/,
  );
  assert.equal(status(p).installed, true);
  assert.deepEqual(
    uninstall(p).map((c) => c.action),
    ["remove"],
  );

  writeFileSync(edit.path, "export default {};\n");
  assert.throws(() => install(p), /not managed by aclp;/);
  assert.deepEqual(
    uninstall(p).map((c) => c.action),
    ["unchanged"],
  );
});

test("a malformed hooks field is refused rather than clobbered", (t) => {
  const env = tempEnv(t);

  seed(join(env.home, ".claude", "settings.json"), { hooks: [] });

  assert.throws(
    () => install(plan("claude-code", env, "user", runtime)),
    /non-object "hooks"/,
  );
});

test("project scope writes into the working directory", (t) => {
  const env = tempEnv(t);

  const [claude] = plan("claude-code", env, "project", runtime).edits;

  const [pi] = plan("pi", env, "project", runtime).edits;

  const [antigravity] = plan("antigravity", env, "project", runtime).edits;

  const [openhands] = plan("openhands", env, "project", runtime).edits;

  const [moltis] = plan("moltis", env, "project", runtime).edits;

  const [continueEdit] = plan("continue", env, "project", runtime).edits;

  assert.equal(claude?.path, join(env.cwd, ".claude", "settings.json"));
  assert.equal(pi?.path, join(env.cwd, ".pi", "extensions", "aclp.ts"));
  assert.equal(antigravity?.path, join(env.cwd, ".agents", "hooks.json"));
  assert.equal(openhands?.path, join(env.cwd, ".openhands", "hooks.json"));
  assert.equal(
    moltis?.path,
    join(env.cwd, ".moltis", "hooks", "aclp", "HOOK.md"),
  );
  assert.equal(continueEdit?.path, join(env.cwd, ".continue", "settings.json"));
});

test("Antigravity installs under the aclp named root beside user hooks and uninstalls cleanly", (t) => {
  const env = tempEnv(t);

  const hooksPath = join(env.home, ".gemini", "config", "hooks.json");

  const lintChecker = {
    PostToolUse: [
      {
        matcher: "run_command",
        hooks: [{ type: "command", command: "./scripts/lint.sh", timeout: 10 }],
      },
    ],
  };

  seed(hooksPath, { "lint-checker": lintChecker });

  const p = plan("antigravity", env, "user", runtime);

  assert.equal(status(p).installed, false);
  assert.deepEqual(
    install(p).map((c) => c.action),
    ["merge"],
  );
  assert.deepEqual(
    install(p).map((c) => c.action),
    ["unchanged"],
  );
  assert.equal(status(p).installed, true);

  const doc = JSON.parse(readFileSync(hooksPath, "utf8"));

  assert.deepEqual(doc["lint-checker"], lintChecker);
  assert.equal(doc.aclp.PreInvocation[0].timeout, 15);
  assert.equal(doc.aclp.PreToolUse[0].matcher, "*");
  assert.equal(doc.aclp.PostToolUse[0].matcher, "*");
  assert.match(doc.aclp.SessionStart[0].command, /antigravity SessionStart$/);

  uninstall(p);
  assert.deepEqual(JSON.parse(readFileSync(hooksPath, "utf8")), {
    "lint-checker": lintChecker,
  });
  assert.equal(status(p).installed, false);
});
