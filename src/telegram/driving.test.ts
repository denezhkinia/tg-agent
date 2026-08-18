import { test } from "node:test";
import assert from "node:assert/strict";
import { WebhookServer } from "./webhook";
import { PollingLoop } from "./polling";
import type { IncomingMessage, MessageHandler } from "../ports/messageHandler";
import type { Observability } from "../ports/observability";
import type { TgUpdate } from "./client";

const obs: Observability = { emit: () => {} };

function collectingHandler(delayMs = 0) {
  const handled: IncomingMessage[] = [];
  let resolveFirst: () => void;
  const first = new Promise<void>((r) => (resolveFirst = r));
  const handler: MessageHandler = {
    handle: async (m) => {
      handled.push(m);
      resolveFirst();
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    },
  };
  return { handler, handled, first };
}

const upd = (id: number, text?: string): TgUpdate => ({
  update_id: id,
  message: text === undefined ? undefined : { chat: { id: 42 }, text },
});

async function post(port: number, body: unknown, secret?: string) {
  return fetch(`http://127.0.0.1:${port}/webhook`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(secret ? { "x-telegram-bot-api-secret-token": secret } : {}),
    },
    body: JSON.stringify(body),
  });
}

test("webhook: 200 before handle completes; dedup; secret; health/ready", async () => {
  const { handler, handled, first } = collectingHandler(200);
  const srv = new WebhookServer({
    handler,
    obs,
    port: 0,
    url: "https://example.com/webhook",
    secret: "s3cret",
    registerWebhook: async () => {},
  });
  await srv.start();
  const port = srv.port;

  // health/ready
  assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status, 200);
  assert.equal((await fetch(`http://127.0.0.1:${port}/ready`)).status, 200);

  // неверный секрет -> 403, handler не вызван
  assert.equal((await post(port, upd(1, "hi"), "wrong")).status, 403);

  // валидный: 200 отдаётся сразу, до конца handle (delay 200ms)
  const t0 = Date.now();
  const res = await post(port, upd(2, "hi"), "s3cret");
  assert.equal(res.status, 200);
  assert.ok(Date.now() - t0 < 150, "200 must not wait for handler");
  await first;

  // дубль того же update_id игнорируется
  await post(port, upd(2, "hi"), "s3cret");
  // не-текст игнорируется
  await post(port, upd(3), "s3cret");
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(handled.length, 1);
  assert.equal(handled[0]!.chatId, "42");
  assert.ok(handled[0]!.requestId.length > 0);

  await srv.stop();
});

test("polling: deleteWebhook on start, offset advances, dedup by offset", async () => {
  const { handler, handled } = collectingHandler();
  let deleted = false;
  const batches: TgUpdate[][] = [[upd(10, "a"), upd(11, "b")], []];
  const seenOffsets: number[] = [];
  const loop = new PollingLoop({
    handler,
    obs,
    deleteWebhook: async () => void (deleted = true),
    getUpdates: async (offset) => {
      seenOffsets.push(offset);
      return batches.shift() ?? [];
    },
  });
  const running = loop.start();
  await new Promise((r) => setTimeout(r, 50));
  await loop.stop();
  await running;
  assert.ok(deleted);
  assert.deepEqual(handled.map((h) => h.text), ["a", "b"]);
  assert.ok(seenOffsets.includes(12), "offset must advance to last update_id + 1");
});
