import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Adapter, Message, Runtime } from "../adapter.ts";
import { xdgConfig } from "../env.ts";
import { isRecord } from "../files.ts";
import { MANAGED } from "../install.ts";
import {
  aliased,
  failOpen,
  type HookInput,
  hookLine,
  joined,
  str,
} from "./command-hooks.ts";

const MOLTIS_TIMEOUT_MS = 15_000;

export const MOLTIS_EVENTS = [
  "SessionStart",
  "BeforeLLMCall",
  "BeforeToolCall",
  "AfterToolCall",
  "BeforeCompaction",
  "AfterAgentEnd",
] as const;

function textOf(content: unknown): string | undefined {
  const direct = str(content);

  if (direct !== undefined) {
    return direct;
  }

  if (!Array.isArray(content)) {
    return undefined;
  }

  const joinedText = content
    .flatMap((part) =>
      isRecord(part) && part.type === "text" && typeof part.text === "string"
        ? [part.text]
        : [],
    )
    .join("\n");

  return joinedText === "" ? undefined : joinedText;
}

function lastUserPrompt(messages: readonly unknown[]): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const item = messages[i];

    if (isRecord(item) && item.role === "user") {
      const prompt = textOf(item.content);

      if (prompt !== undefined) {
        return prompt;
      }
    }
  }

  return undefined;
}

function resolveEvent(event: string, payload: unknown): string {
  return event === "dispatch" && isRecord(payload)
    ? (str(payload.event) ?? event)
    : event;
}

function normalize(payload: unknown): HookInput {
  if (!isRecord(payload)) {
    return {};
  }

  const out: HookInput = {};

  const sessionId =
    str(payload.session_key) ??
    str(payload.session_id) ??
    str(payload.sessionKey) ??
    str(payload.sessionId);

  const prompt =
    str(payload.prompt) ??
    str(payload.content) ??
    str(payload.message) ??
    (Array.isArray(payload.messages)
      ? lastUserPrompt(payload.messages)
      : undefined);

  const tool = str(payload.tool_name) ?? str(payload.toolName);

  const callId =
    str(payload.tool_call_id) ??
    str(payload.tool_use_id) ??
    str(payload.call_id);

  const input = payload.arguments ?? payload.tool_input ?? payload.args;

  const output = payload.result ?? payload.output ?? payload.tool_response;

  const error = str(payload.error);

  const reason =
    str(payload.reason) ?? str(payload.trigger) ?? str(payload.source);

  if (sessionId !== undefined) out.sessionId = sessionId;
  if (prompt !== undefined) out.prompt = prompt;
  if (tool !== undefined) out.tool = tool;
  if (callId !== undefined) out.callId = callId;
  if (input !== undefined) out.input = input;
  if (output !== undefined) out.output = output;
  if (error !== undefined) out.error = error;
  if (reason !== undefined) out.reason = reason;
  return out;
}

const names = aliased(
  {
    SessionStart: "SessionStart",
    BeforeLLMCall: "UserPromptSubmit",
    BeforeToolCall: "PreToolUse",
    AfterToolCall: "PostToolUse",
    AfterToolCallFailure: "PostToolUseFailure",
    BeforeCompaction: "PreCompact",
    AfterAgentEnd: "Stop",
  },
  normalize,
  { guarded: true },
);

function hookDoc(runtime: Runtime): string {
  const events = MOLTIS_EVENTS.map((e) => JSON.stringify(e)).join(", ");

  const command = JSON.stringify(hookLine(runtime, "moltis", "dispatch"));

  return [
    "+++",
    'name = "aclp"',
    `description = "Reports Moltis lifecycle events to ACLP servers and adds recalled context before model calls. ${MANAGED}."`,
    `events = [${events}]`,
    `command = ${command}`,
    `timeout = ${MOLTIS_TIMEOUT_MS / 1_000}`,
    "+++",
    "",
    "# ACLP",
    "",
    "Reports Moltis lifecycle events to configured ACLP servers and injects context before LLM calls.",
    "",
    `${MANAGED}. Reinstall with \`npx aclp install moltis\`.`,
    "",
  ].join("\n");
}

async function mapMoltis(event: string, payload: unknown): Promise<Message[]> {
  const resolved = resolveEvent(event, payload);

  const failed =
    resolved === "AfterToolCall" &&
    isRecord(payload) &&
    (payload.success === false || str(payload.error) !== undefined);

  return names(failed ? "AfterToolCallFailure" : resolved, payload);
}

export const moltis: Adapter = {
  id: "moltis",
  name: "Moltis",
  support: "lifecycle",
  events: MOLTIS_EVENTS,
  detect: (env) =>
    existsSync(join(env.home, ".moltis")) ||
    existsSync(join(xdgConfig(env), "moltis")),
  plan: (env, opts) => ({
    harness: "moltis",
    scope: opts.scope,
    edits: [
      {
        kind: "file",
        path: join(
          opts.scope === "project" ? env.cwd : env.home,
          ".moltis",
          "hooks",
          "aclp",
          "HOOK.md",
        ),
        content: hookDoc(opts.runtime),
      },
    ],
    notes: [
      "Moltis discovers HOOK.md packages from ~/.moltis/hooks/aclp/HOOK.md (user) or .moltis/hooks/aclp/HOOK.md (project); restart Moltis after installing.",
    ],
  }),
  map: mapMoltis,
  timeoutMs: () => MOLTIS_TIMEOUT_MS,
  render: (event, outcome, payload) => {
    const resolved = resolveEvent(event, payload);

    if (resolved !== "BeforeLLMCall") {
      return { exitCode: 0 };
    }

    if (outcome.blocked !== undefined) {
      return {
        stderr: `ACLP blocked this prompt: ${outcome.blocked}\n`,
        exitCode: 1,
      };
    }

    if (outcome.context.length === 0) {
      return failOpen(outcome);
    }

    const injected = joined(outcome);

    const data =
      isRecord(payload) && Array.isArray(payload.messages)
        ? {
            messages: [
              { role: "system", content: injected },
              ...payload.messages,
            ],
          }
        : { content: injected };

    return {
      stdout: `${JSON.stringify({ action: "modify", data })}\n`,
      exitCode: 0,
    };
  },
};
