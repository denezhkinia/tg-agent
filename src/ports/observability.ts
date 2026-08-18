export type LogLevel = "debug" | "info" | "warn" | "error";
export type Scalar = string | number | boolean | null;

export type ObservabilityEvent = {
  ts?: string;
  level: LogLevel;
  event: string;
  requestId: string;
  spanId?: string;
  parentSpanId?: string;
  durationMs?: number;
  outcome?: "ok" | "error" | "ignored";
  fields?: Record<string, Scalar>;
};

export interface Observability {
  /** Контракт: не бросает, не возвращает Promise. */
  emit(event: ObservabilityEvent): void;
}
