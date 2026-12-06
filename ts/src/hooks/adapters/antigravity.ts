import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Adapter, Message, PlanOptions, Runtime } from "../adapter.ts";
import type { Env } from "../env.ts";
import { isRecord } from "../files.ts";
import {
  commandHandler,
  failOpen,
  type HookInput,
  type HookSpec,
  hookLine,
  hookTimeout,
  joined,
  str,
  toMessages,
} from "./command-hooks.ts";

export const ANTIGRAVITY_HOOKS: readonly HookSpec[] = [
  { event: "SessionStart", timeout: 5 },
  { event: "PreInvocation", timeout: 15 },
  { event: "PreToolUse", matcher: "*", timeout: 5 },
  { event: "PostToolUse", matcher: "*", timeout: 5 },
  { event: "Stop", timeout: 5 },
];

const ANTIGRAVITY_EVENTS: readonly string[] = ANTIGRAVITY_HOOKS.map(
  (h) => h.event,
);

function hooksPath(env: Env, opts: PlanOptions): string {
  return opts.scope === "project"
    ? join(env.cwd, ".agents", "hooks.json")
    : join(env.home, ".gemini", "config", "hooks.json");
}

function entries(runtime: Runtime): Record<string, unknown[]> {
  return Object.fromEntries(
    ANTIGRAVITY_HOOKS.map((spec) => {
      const handler = commandHandler(
        hookLine(runtime, "antigravity", spec.event),
        spec.timeout,
      );

      return [
        spec.event,
        spec.matcher === undefined
          ? [handler]
          : [{ matcher: spec.matcher, hooks: [handler] }],
      ];
    }),
  );
}

function normalize(payload: unknown): HookInput {
  if (!isRecord(payload)) {
    return {};
  }

  const tc = isRecord(payload.toolCall) ? payload.toolCall : undefined;

  const out: HookInput = {};

  const sessionId = str(payload.conversationId);

  const prompt = str(payload.lastUserInput);

  const tool = (tc ? str(tc.name) : undefined) ?? str(payload.toolName);

  const callId = (tc ? str(tc.id) : undefined) ?? str(payload.toolCallId);

  const input = (tc ? tc.args : undefined) ?? payload.toolArgs;

  const error = str(payload.error);

  const reason = str(payload.terminationReason);

  if (sessionId !== undefined) out.sessionId = sessionId;
  if (prompt !== undefined) out.prompt = prompt;
  if (tool !== undefined) out.tool = tool;
  if (callId !== undefined) out.callId = callId;
  if (input !== undefined) out.input = input;
  if (error !== undefined) out.error = error;
  if (reason !== undefined) out.reason = reason;
  return out;
}

function mapAntigravity(event: string, payload: unknown): Message[] {
  const input = normalize(payload);

  if (input.sessionId === undefined) {
    return [];
  }

  switch (event) {
    case "SessionStart":
      return toMessages("SessionStart", input, { guarded: true });
    case "PreInvocation":
      return toMessages("UserPromptSubmit", input, { guarded: true });
    case "PreToolUse":
      return toMessages("PreToolUse", input, { guarded: true });
    case "PostToolUse":
      return toMessages(
        input.error !== undefined ? "PostToolUseFailure" : "PostToolUse",
        input,
        { guarded: true },
      );
    case "Stop": {
      if (input.reason === "USER_CANCELED") {
        return [
          {
            method: "run.finished",
            params: {
              sessionId: input.sessionId,
              outcome: { status: "cancelled", reason: input.reason },
            },
          },
        ];
      }

      if (input.reason === "ERROR" || input.error !== undefined) {
        return [
          {
            method: "run.finished",
            params: {
              sessionId: input.sessionId,
              outcome: {
                status: "failed",
                error: { message: input.error ?? input.reason ?? "Run failed" },
              },
            },
          },
        ];
      }

      return toMessages("Stop", input, { guarded: true });
    }
    default:
      return [];
  }
}

export const antigravity: Adapter = {
  id: "antigravity",
  name: "Antigravity",
  support: "lifecycle",
  events: ANTIGRAVITY_EVENTS,
  detect: (env) =>
    existsSync(join(env.home, ".gemini", "config")) ||
    existsSync(join(env.home, ".gemini", "antigravity-cli")) ||
    existsSync(join(env.home, ".gemini", "antigravity")),
  plan: (env, opts) => ({
    harness: "antigravity",
    scope: opts.scope,
    edits: [
      {
        kind: "hooks",
        root: "aclp",
        path: hooksPath(env, opts),
        entries: entries(opts.runtime),
      },
    ],
    notes: [
      "Antigravity reads hooks from ~/.gemini/config/hooks.json (user) or .agents/hooks.json (project); restart active sessions after installing.",
    ],
  }),
  map: async (event, payload) => mapAntigravity(event, payload),
  timeoutMs: hookTimeout(ANTIGRAVITY_HOOKS),
  render: (event, outcome) => {
    if (event === "PreInvocation") {
      if (outcome.blocked !== undefined) {
        return {
          stdout: `${JSON.stringify({
            injectSteps: [
              {
                errorMessage: {
                  userMessage: `ACLP blocked this prompt: ${outcome.blocked}`,
                },
              },
            ],
            terminationBehavior: "terminate",
          })}\n`,
          exitCode: 0,
        };
      }

      if (outcome.context.length > 0) {
        return {
          stdout: `${JSON.stringify({
            injectSteps: [
              {
                systemMessage: {
                  systemMessage: joined(outcome),
                },
              },
            ],
          })}\n`,
          exitCode: 0,
        };
      }

      return { stdout: "{}\n", ...failOpen(outcome) };
    }

    return ANTIGRAVITY_EVENTS.includes(event)
      ? { stdout: "{}\n", exitCode: 0 }
      : { exitCode: 0 };
  },
};
