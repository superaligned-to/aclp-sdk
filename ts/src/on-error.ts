import type { EventMethod } from "./protocol/index.ts";

export type OnError = "allow" | "deny";

export const FAIL_CLOSED_METHODS: readonly EventMethod[] = [
  "tool.requested",
  "permission.requested",
];

export function isOnError(value: unknown): value is OnError {
  return value === "allow" || value === "deny";
}

export function onErrorFor(method: string, configured?: OnError): OnError {
  if (configured !== undefined) {
    return configured;
  }

  return (FAIL_CLOSED_METHODS as readonly string[]).includes(method)
    ? "deny"
    : "allow";
}
