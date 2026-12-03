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

export const openhands: Adapter = hookAdapter({
  id: "openhands",
  name: "OpenHands",
  support: "lifecycle",
  home: (env) => join(env.home, ".openhands"),
  path: (env, opts) =>
    join(
      opts.scope === "project" ? env.cwd : env.home,
      ".openhands",
      "hooks.json",
    ),
  hooks: HOOKS,
  names: identity(HOOKS.map((h) => h.event)),
  render: contextHook("UserPromptSubmit"),
  notes: [
    "OpenHands loads Claude-Code-compatible hooks from ~/.openhands/hooks.json (user) or .openhands/hooks.json (project).",
  ],
});
