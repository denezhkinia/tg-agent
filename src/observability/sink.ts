import type { LogLevel, Observability, ObservabilityEvent } from "../ports/observability";

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

type Opts = { format: "json" | "pretty"; level: LogLevel; out?: (line: string) => void };

export class StdoutSink implements Observability {
  private readonly out: (line: string) => void;

  constructor(private readonly opts: Opts) {
    this.out = opts.out ?? ((line) => process.stdout.write(line + "\n"));
  }

  emit(event: ObservabilityEvent): void {
    if (LEVEL_ORDER[event.level] < LEVEL_ORDER[this.opts.level]) return;
    const withTs = { ...event, ts: event.ts ?? new Date().toISOString() };
    try {
      this.out(this.opts.format === "json" ? JSON.stringify(withTs) : pretty(withTs));
    } catch {
      /* сломанный stdout не должен ронять процесс */
    }
  }
}

function pretty(e: ObservabilityEvent & { ts: string }): string {
  const time = e.ts.slice(11, 19);
  const parts = [time, e.level.toUpperCase().padEnd(5), e.requestId.slice(0, 8), e.event];
  if (e.durationMs !== undefined) parts.push(`${e.durationMs}ms`);
  if (e.outcome) parts.push(e.outcome);
  if (e.fields) {
    for (const [k, v] of Object.entries(e.fields)) parts.push(`${k}=${String(v)}`);
  }
  return parts.join("  ");
}
