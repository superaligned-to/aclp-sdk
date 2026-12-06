import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { configDir, type Env } from "./env.ts";

export const MAX_LOG_BYTES = 1_048_576;

const MAX_ERROR_CHARS = 300;

export interface HookLogEntry {
  harness: string;
  event: string;
  server: string;
  durationMs: number;
  outcome: "ok" | "failed" | "denied";
  error?: string;
}

export function hookLogPath(env: Env): string {
  return join(configDir(env), "hook.log");
}

function trim(path: string): void {
  const size = statSync(path, { throwIfNoEntry: false })?.size ?? 0;

  if (size < MAX_LOG_BYTES) {
    return;
  }

  const tail = readFileSync(path, "utf8").slice(-MAX_LOG_BYTES / 2);

  writeFileSync(path, tail.slice(tail.indexOf("\n") + 1), { mode: 0o600 });
}

export function logHook(env: Env, entry: HookLogEntry): void {
  try {
    const path = hookLogPath(env);

    mkdirSync(configDir(env), { recursive: true });
    trim(path);

    const line = JSON.stringify({
      timestamp: new Date().toISOString(),
      harness: entry.harness,
      event: entry.event,
      server: entry.server,
      durationMs: entry.durationMs,
      outcome: entry.outcome,
      error: entry.error?.slice(0, MAX_ERROR_CHARS) ?? null,
    });

    appendFileSync(path, `${line}\n`, { mode: 0o600 });
  } catch {
    return;
  }
}
