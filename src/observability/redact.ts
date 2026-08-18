import type { Observability, ObservabilityEvent, Scalar } from "../ports/observability";

const FORBIDDEN_EXACT = new Set(["text", "prompt", "messages", "body", "headers"]);
const FORBIDDEN_SUBSTR = ["token", "authorization", "secret", "api_key", "apikey", "password"];
const TOKEN_LIKE = /\d{6,}:[A-Za-z0-9_-]{20,}/;
const MAX_VALUE_LEN = 256;

function cleanFields(fields?: Record<string, Scalar>): Record<string, Scalar> | undefined {
  if (!fields) return undefined;
  const out: Record<string, Scalar> = {};
  for (const [key, value] of Object.entries(fields)) {
    const k = key.toLowerCase();
    if (FORBIDDEN_EXACT.has(k)) continue;
    if (FORBIDDEN_SUBSTR.some((s) => k.includes(s))) continue;
    if (typeof value === "string" && (TOKEN_LIKE.test(value) || value.length > MAX_VALUE_LEN)) {
      out[key] = "[redacted]";
      continue;
    }
    out[key] = value;
  }
  return out;
}

export function redactingObservability(inner: Observability): Observability {
  return {
    emit(event: ObservabilityEvent) {
      inner.emit({ ...event, fields: cleanFields(event.fields) });
    },
  };
}
