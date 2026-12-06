import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Env } from "./env.ts";
import { install, status } from "./install.ts";
import { plan } from "./plan.ts";
import {
  bundledFiles,
  hookBinaryPath,
  hookBinaryVersion,
  needsRuntimeFiles,
  removeRuntime,
  runtimeDir,
  runtimeReady,
  stableRuntime,
  syncRuntime,
} from "./runtime-files.ts";
import { tempEnv } from "./test-support.ts";

test("the bundle is copied to a stable directory, refreshed on reinstall and removed last", (t) => {
  const env = tempEnv(t);

  const dist = join(env.home, "npx-cache", "dist");

  mkdirSync(dist, { recursive: true });

  for (const name of ["aclp.js", "aclp-hook.js", "runtime.js", "chunk-A.js"]) {
    writeFileSync(join(dist, name), `// ${name} v1\n`);
  }

  writeFileSync(join(dist, "index.d.ts"), "export {};\n");

  const files = bundledFiles(dist);

  assert.deepEqual(files.map((f) => f.name).sort(), [
    "aclp-hook.js",
    "aclp.js",
    "chunk-A.js",
    "package.json",
    "runtime.js",
  ]);
  assert.equal(syncRuntime(env, files), true);
  assert.equal(syncRuntime(env, files), false);
  assert.equal(runtimeReady(env, files), true);
  assert.deepEqual(
    JSON.parse(readFileSync(join(runtimeDir(env), "package.json"), "utf8"))
      .type,
    "module",
  );

  const r = stableRuntime(env, "/usr/bin/node");

  assert.equal(r.hook, join(runtimeDir(env), "aclp-hook.js"));
  assert.equal(r.cli, join(runtimeDir(env), "aclp.js"));
  assert.match(r.module, /^file:\/\/.*\/runtime\/runtime\.js$/);

  writeFileSync(join(dist, "chunk-A.js"), "");
  writeFileSync(join(dist, "aclp.js"), "// aclp.js v2\n");

  const next = bundledFiles(dist).filter((f) => f.name !== "chunk-A.js");

  assert.equal(runtimeReady(env, next), false);
  assert.equal(syncRuntime(env, next), true);
  assert.ok(!readdirSync(runtimeDir(env)).includes("chunk-A.js"));
  assert.equal(
    readFileSync(join(runtimeDir(env), "aclp.js"), "utf8"),
    "// aclp.js v2\n",
  );

  removeRuntime(env);
  assert.deepEqual(readdirSync(runtimeDir(env)), []);
  assert.deepEqual(bundledFiles(join(env.home)), []);
});

function placeBinary(
  env: Env,
  body = "#!/bin/sh\necho 'aclp-hook 9.9.9'\n",
): string {
  const binary = hookBinaryPath(env);

  mkdirSync(join(binary, ".."), { recursive: true });
  writeFileSync(binary, body);
  chmodSync(binary, 0o755);

  return binary;
}

function claudeCommands(env: Env): string[] {
  const doc = JSON.parse(
    readFileSync(join(env.home, ".claude", "settings.json"), "utf8"),
  );

  return Object.values<{ hooks: { command: string }[] }[]>(doc.hooks).flatMap(
    (entries) => entries.flatMap((e) => e.hooks.map((h) => h.command)),
  );
}

test("the stable binary path lives in the aclp config dir", (t) => {
  const env = tempEnv(t);

  assert.equal(
    hookBinaryPath(env),
    join(env.home, ".config", "aclp", "bin", "aclp-hook"),
  );
  assert.equal(
    hookBinaryPath({ ...env, platform: "win32" }),
    join(env.home, ".config", "aclp", "bin", "aclp-hook.exe"),
  );
});

test("with the stable binary present, hook commands name it and no node path or runtime copy is needed", (t) => {
  const env = tempEnv(t);

  const binary = placeBinary(env);

  const p = plan("claude-code", env);

  install(p);

  const commands = claudeCommands(env);

  assert.ok(commands.length > 0);
  assert.ok(
    commands.every((c) => c.startsWith(`'${binary}' claude-code `)),
    commands.join("\n"),
  );
  assert.ok(commands.every((c) => !c.includes("node") && !c.includes(".js")));
  assert.equal(needsRuntimeFiles(env, [p]), false);
  assert.equal(status(p).installed, true);
  assert.equal(status(p).legacy, false);
});

test("a binary install still copies the runtime for in-process plugin harnesses", (t) => {
  const env = tempEnv(t);

  placeBinary(env);

  assert.equal(needsRuntimeFiles(env, [plan("opencode", env)]), true);
});

test("without the binary, plans keep the bundled node runtime commands", (t) => {
  const env = tempEnv(t);

  const p = plan("claude-code", env);

  install(p);

  const runtime = stableRuntime(env);

  assert.equal(runtime.binary, undefined);
  assert.equal(needsRuntimeFiles(env, [p]), true);
  assert.ok(
    claudeCommands(env).every((c) =>
      c.startsWith(`'${runtime.node}' '${runtime.hook}' claude-code `),
    ),
  );
});

test("installing over a legacy node command rewrites it in place to the binary", (t) => {
  const env = tempEnv(t);

  install(plan("claude-code", env));

  const legacy = plan("claude-code", env);

  assert.equal(status(legacy).legacy, false);

  const binary = placeBinary(env);

  const migrated = plan("claude-code", env);

  assert.equal(status(migrated).installed, false);
  assert.equal(status(migrated).legacy, true);
  assert.deepEqual(
    install(migrated).map((c) => c.action),
    ["merge"],
  );

  const commands = claudeCommands(env);

  assert.equal(commands.length, new Set(commands).size);
  assert.ok(commands.every((c) => c.startsWith(`'${binary}' claude-code `)));
  assert.equal(status(migrated).installed, true);
  assert.equal(status(migrated).legacy, false);
});

test("the installed binary version comes from --version and failures are tolerated", (t) => {
  const env = tempEnv(t);

  assert.equal(hookBinaryVersion(env), undefined);

  if (process.platform === "win32") {
    return;
  }

  placeBinary(env);
  assert.equal(hookBinaryVersion(env), "9.9.9");

  placeBinary(env, "#!/bin/sh\nexit 3\n");
  assert.equal(hookBinaryVersion(env), undefined);
});
