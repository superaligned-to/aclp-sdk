import { join } from "node:path";
import type { Adapter } from "../adapter.ts";
import { contextHook, identity } from "./command-hooks.ts";
import { hookAdapter } from "./hook-adapter.ts";

const HOOKS = [
  { event: "SessionStart", timeout: 5 },
  { event: "UserPromptSubmit", timeout: 15 },
  { event: "PreToolUse", matcher: "*", timeout: 5 },
  { event: "PostToolUse", matcher: "*", timeout: 5 },
  { event: "PreCompact", timeout: 5 },
  { event: "Stop", timeout: 10 },
  { event: "SessionEnd", timeout: 5 },
] as const;

export const continueCli: Adapter = hookAdapter({
  id: "continue",
  name: "Continue",
  support: "lifecycle",
  home: (env) => join(env.home, ".continue"),
  path: (env, opts) =>
    join(
      opts.scope === "project" ? env.cwd : env.home,
      ".continue",
      "settings.json",
    ),
  hooks: HOOKS,
  names: identity(HOOKS.map((h) => h.event)),
  render: contextHook("UserPromptSubmit"),
  notes: [
    "Continue reads Claude-Code-compatible hooks from ~/.continue/settings.json (user) or .continue/settings.json (project).",
  ],
});
