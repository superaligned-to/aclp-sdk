import type { ValidateFunction } from "ajv";
import {
  type ClientInfo,
  type DiscoveryDocument,
  type EventMap,
  type EventMethod,
  eventDefinitions,
} from "./generated.ts";
import { encodeJson, isRecord } from "./json.ts";
import schema from "./schema.json" with { type: "json" };
import { createSchemaValidator } from "./schema-validator.ts";
import { validateSemantics } from "./semantics.ts";

export interface Envelope {
  jsonrpc: "2.0";
  method: string;
  params: Record<string, unknown>;
  id?: string;
}

export interface Response {
  jsonrpc: "2.0";
  id: string | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

function lazy<T>(make: () => T): () => T {
  let value: T | undefined;

  return () => {
    value ??= make();

    return value;
  };
}

const validator = lazy(() => {
  const created = createSchemaValidator();

  created.addSchema(schema);

  return created;
});

const envelopeValidator = lazy(() =>
  validator().compile<Envelope>({
    $ref: `${schema.$id}#/definitions/InvocationEnvelope`,
  }),
);

const responseValidator = lazy(() =>
  validator().compile<Response>({
    oneOf: [
      { $ref: `${schema.$id}#/definitions/SuccessResponse` },
      { $ref: `${schema.$id}#/definitions/ErrorResponse` },
    ],
  }),
);

const discoveryValidator = lazy(() =>
  validator().compile<DiscoveryDocument>({
    $ref: `${schema.$id}#/definitions/DiscoveryDocument`,
  }),
);

const clientValidator = lazy(() =>
  validator().compile<ClientInfo>({
    $ref: `${schema.$id}#/definitions/ClientInfo`,
  }),
);

const parameters = new Map<EventMethod, ValidateFunction>();

function parameterValidator(method: EventMethod): ValidateFunction {
  const cached = parameters.get(method);

  if (cached !== undefined) {
    return cached;
  }

  const compiled = validator().compile({
    $ref: `${schema.$id}${eventDefinitions[method]}`,
  });

  parameters.set(method, compiled);

  return compiled;
}

function jsonValue(value: unknown): boolean {
  try {
    encodeJson(value);

    return true;
  } catch {
    return false;
  }
}

function boundedId(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && Buffer.byteLength(value, "utf8") <= 128)
  );
}

export function isEnvelope(value: unknown): value is Envelope {
  return (
    jsonValue(value) &&
    isRecord(value) &&
    boundedId(value.id) &&
    envelopeValidator()(value)
  );
}

export function isResponse(value: unknown): value is Response {
  return (
    jsonValue(value) &&
    isRecord(value) &&
    boundedId(value.id) &&
    responseValidator()(value)
  );
}

export function isEventMethod(value: string): value is EventMethod {
  return Object.hasOwn(eventDefinitions, value);
}

export function validateParams<Method extends EventMethod>(
  method: Method,
  value: unknown,
): value is EventMap[Method] {
  const validate = parameterValidator(method);

  return (
    jsonValue(value) &&
    validate(value) === true &&
    validateSemantics(method, value)
  );
}

function httpEndpoint(value: string): boolean {
  try {
    const url = new URL(value);

    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.username === "" &&
      url.password === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}

export function isDiscoveryDocument(
  value: unknown,
): value is DiscoveryDocument {
  if (!jsonValue(value) || !discoveryValidator()(value)) {
    return false;
  }

  const events = new Set(value.events);

  return (
    httpEndpoint(value.endpoint) &&
    value.requests.every((method) => events.has(method))
  );
}

export function isClientInfo(value: unknown): value is ClientInfo {
  return jsonValue(value) && clientValidator()(value);
}
