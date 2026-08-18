import { test } from "node:test";
import assert from "node:assert/strict";
import { EVENTS } from "./observabilityEvents";
import { LlmError } from "./llm";

test("EVENTS is frozen and stable", () => {
  assert.equal(EVENTS.handleFinished, "handle.finished");
  assert.ok(Object.isFrozen(EVENTS));
});

test("LlmError carries code", () => {
  const e = new LlmError("timeout", "boom");
  assert.equal(e.code, "timeout");
});
