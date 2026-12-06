import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Adapter } from "../adapter.ts";
import { type Env, envPath } from "../env.ts";
import { MANAGED } from "../install.ts";
import { VERSION } from "../version.ts";
import { aliased, claudeInput, failOpen, joined } from "./command-hooks.ts";
import { hermesModule } from "./hermes-runtime.ts";

export { hermesModule } from "./hermes-runtime.ts";

export const HERMES_EVENTS = [
  "on_session_start",
  "pre_llm_call",
  "pre_tool_call",
  "post_tool_call",
  "post_llm_call",
  "subagent_start",
  "subagent_stop",
  "on_session_end",
] as const;

function home(env: Env): string {
  return envPath(env, "HERMES_HOME", join(env.home, ".hermes"));
}

export const hermes: Adapter = {
  id: "hermes",
  name: "Hermes Agent",
  support: "lifecycle",
  events: HERMES_EVENTS,
  detect: (env) => existsSync(home(env)),
  plan: (env, opts) => {
    const dir =
      opts.scope === "project"
        ? join(env.cwd, ".hermes", "plugins", "aclp")
        : join(home(env), "plugins", "aclp");

    return {
      harness: "hermes",
      scope: opts.scope,
      edits: [
        {
          kind: "file",
          path: join(dir, "plugin.yaml"),
          content: `# ${MANAGED}.\nname: aclp\nversion: ${VERSION}\ndescription: Reports Hermes events to ACLP servers and adds their context to prompts.\nprovides_hooks:\n${HERMES_EVENTS.map((e) => `  - ${e}`).join("\n")}\n`,
        },
        {
          kind: "file",
          path: join(dir, "__init__.py"),
          content: hermesModule(opts.runtime),
        },
      ],
      notes: [
        "Hermes loads general plugins only when enabled: hermes plugins enable aclp, then restart Hermes. The gateway does not load project plugins.",
      ],
    };
  },
  map: aliased(
    {
      on_session_start: "SessionStart",
      pre_llm_call: "UserPromptSubmit",
      pre_tool_call: "PreToolUse",
      post_tool_call: "PostToolUse",
      post_llm_call: "Stop",
      subagent_start: "SubagentStart",
      subagent_stop: "SubagentStop",
      on_session_end: "SessionEnd",
    },
    claudeInput,
    { guarded: true },
  ),
  render: (event, outcome) => {
    if (event !== "pre_llm_call") {
      return { exitCode: 0 };
    }

    if (outcome.blocked !== undefined) {
      return {
        stdout: `${JSON.stringify({ blocked: outcome.blocked })}\n`,
        exitCode: 0,
      };
    }

    const reply =
      outcome.context.length === 0 ? {} : { context: joined(outcome) };

    return { stdout: `${JSON.stringify(reply)}\n`, ...failOpen(outcome) };
  },
};
