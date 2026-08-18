import { test } from "node:test";
import assert from "node:assert/strict";
import { safeObservability } from "./safe";
import { redactingObservability } from "./redact";
import { QueueObservability } from "./queue";
import { StdoutSink } from "./sink";
import type { Observability, ObservabilityEvent } from "../ports/observability";
import { EVENTS } from "../ports/observabilityEvents";

const ev = (over: Partial<ObservabilityEvent> = {}): ObservabilityEvent => ({
  level: "info",
  event: EVENTS.handleFinished,
  requestId: "r1",
  ...over,
});

test("safe: swallow inner throw", () => {
  const bad: Observability = {
    emit: () => {
      throw new Error("boom");
    },
  };
  assert.doesNotThrow(() => safeObservability(bad).emit(ev()));
});

test("redact: forbidden keys and token-like values dropped", () => {
  const got: ObservabilityEvent[] = [];
  const r = redactingObservability({ emit: (e) => void got.push(e) });
  r.emit(
    ev({
      fields: {
        text: "секретный текст",
        authorization: "Bearer abc",
        api_key: "k",
        textLength: 15,
        note: "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      },
    }),
  );
  const f = got[0]!.fields!;
  assert.equal(f.text, undefined);
  assert.equal(f.authorization, undefined);
  assert.equal(f.api_key, undefined);
  assert.equal(f.textLength, 15);
  assert.equal(f.note, "[redacted]");
});

test("queue: bounded, drop-oldest, flush drains in order", () => {
  const got: ObservabilityEvent[] = [];
  const q = new QueueObservability({ emit: (e) => void got.push(e) }, 3);
  for (let i = 0; i < 5; i++) q.emit(ev({ fields: { i } }));
  q.flush();
  // 5 событий, лимит 3: два старых выброшены + событие obs.dropped
  const dropped = got.filter((e) => e.event === EVENTS.obsDropped);
  assert.equal(dropped.length, 1);
  const kept = got.filter((e) => e.event !== EVENTS.obsDropped).map((e) => e.fields!.i);
  assert.deepEqual(kept, [2, 3, 4]);
});

test("sink json: one JSON line, level filter", () => {
  const lines: string[] = [];
  const s = new StdoutSink({ format: "json", level: "info", out: (l) => void lines.push(l) });
  s.emit(ev({ level: "debug" }));
  s.emit(ev({ durationMs: 12 }));
  assert.equal(lines.length, 1);
  const parsed = JSON.parse(lines[0]!);
  assert.equal(parsed.event, "handle.finished");
  assert.equal(parsed.durationMs, 12);
  assert.ok(parsed.ts);
});

test("sink pretty: human line", () => {
  const lines: string[] = [];
  const s = new StdoutSink({ format: "pretty", level: "info", out: (l) => void lines.push(l) });
  s.emit(ev({ durationMs: 1840, outcome: "ok", fields: { toolTurns: 1 } }));
  assert.match(lines[0]!, /INFO\s+r1\s+handle\.finished\s+1840ms\s+ok/);
});
