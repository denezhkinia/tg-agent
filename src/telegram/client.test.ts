import { test } from "node:test";
import assert from "node:assert/strict";
import { TelegramApiClient } from "./client";
import type { Observability } from "../ports/observability";

const obs: Observability = { emit: () => {} };

function client(onCall: (url: string, body: unknown) => unknown) {
  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  const c = new TelegramApiClient({
    token: "123:abc",
    obs,
    fetchFn: (async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      calls.push({ method: url.split("/").pop()!, body });
      return new Response(JSON.stringify({ ok: true, result: onCall(url, body) ?? {} }), { status: 200 });
    }) as never,
  });
  return { c, calls };
}

test("send splits long text into <=4096 chunks", async () => {
  const { c, calls } = client(() => ({}));
  await c.send("42", "A".repeat(5000));
  const sends = calls.filter((x) => x.method === "sendMessage");
  assert.equal(sends.length, 2);
  for (const s of sends) assert.ok(String(s.body.text).length <= 4096);
});

test("send prefers newline boundary", async () => {
  const { c, calls } = client(() => ({}));
  const part1 = "B".repeat(4000);
  await c.send("42", part1 + "\n" + "C".repeat(500));
  const sends = calls.filter((x) => x.method === "sendMessage");
  assert.equal(sends[0]!.body.text, part1);
});

test("notifyTyping swallows errors", async () => {
  const c = new TelegramApiClient({
    token: "123:abc",
    obs,
    fetchFn: (async () => {
      throw new Error("network down");
    }) as never,
  });
  await assert.doesNotReject(c.notifyTyping("42"));
});

test("api error emits telegram.api_error and throws", async () => {
  const events: string[] = [];
  const c = new TelegramApiClient({
    token: "123:abc",
    obs: { emit: (e) => void events.push(e.event) },
    fetchFn: (async () =>
      new Response(JSON.stringify({ ok: false, description: "Bad Request" }), { status: 400 })) as never,
  });
  await assert.rejects(c.send("42", "hi"));
  assert.ok(events.includes("telegram.api_error"));
});
