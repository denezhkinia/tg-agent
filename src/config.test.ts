import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "./config";

const base = {
  TELEGRAM_BOT_TOKEN: "123:abc",
  LLM_BASE_URL: "http://127.0.0.1:1337/v1",
  LLM_MODEL: "qwen3:1.7b",
};

test("defaults: webhook mode requires WEBHOOK_URL", () => {
  assert.throws(() => loadConfig(base), /WEBHOOK_URL/);
});

test("webhook config valid", () => {
  const c = loadConfig({ ...base, WEBHOOK_URL: "https://x.example/webhook", WEBHOOK_SECRET: "s" });
  assert.equal(c.mode, "webhook");
  assert.equal(c.port, 8080);
  assert.equal(c.llmTimeoutMs, 120000);
});

test("polling does not require WEBHOOK_URL", () => {
  const c = loadConfig({ ...base, TELEGRAM_MODE: "polling" });
  assert.equal(c.mode, "polling");
});

test("missing token fails fast", () => {
  assert.throws(() => loadConfig({ ...base, TELEGRAM_BOT_TOKEN: undefined }), /TELEGRAM_BOT_TOKEN/);
});
