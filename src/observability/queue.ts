import type { Observability, ObservabilityEvent } from "../ports/observability";
import { EVENTS } from "../ports/observabilityEvents";

export class QueueObservability implements Observability {
  private buffer: ObservabilityEvent[] = [];
  private dropped = 0;
  private scheduled = false;

  constructor(
    private readonly inner: Observability,
    private readonly limit = 256,
  ) {}

  emit(event: ObservabilityEvent): void {
    this.buffer.push(event);
    if (this.buffer.length > this.limit) {
      this.buffer.shift();
      this.dropped++;
    }
    if (!this.scheduled) {
      this.scheduled = true;
      setImmediate(() => this.flush());
    }
  }

  /** Синхронно дослать всё (для shutdown и тестов). */
  flush(): void {
    this.scheduled = false;
    const batch = this.buffer;
    this.buffer = [];
    for (const e of batch) this.inner.emit(e);
    if (this.dropped > 0) {
      const n = this.dropped;
      this.dropped = 0;
      this.inner.emit({
        level: "warn",
        event: EVENTS.obsDropped,
        requestId: "-",
        fields: { droppedCount: n },
      });
    }
  }
}
