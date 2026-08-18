import type { Observability } from "../ports/observability";

export function safeObservability(inner: Observability): Observability {
  return {
    emit(event) {
      try {
        inner.emit(event);
      } catch {
        /* логирование не имеет права ломать бота */
      }
    },
  };
}
