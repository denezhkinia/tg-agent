import { test } from "node:test";
import assert from "node:assert/strict";
import { AgentRuntime } from "./runtime";
import type { LlmClient, LlmResult } from "../ports/llm";
import { LlmError } from "../ports/llm";
import type { ToolRegistry } from "../ports/tools";
import type { ReplySender } from "../ports/replySender";
import type { Observability, ObservabilityEvent } from "../ports/observability";
import { EVENTS } from "../ports/observabilityEvents";

function fakes() {
  const events: ObservabilityEvent[] = [];
  const obs: Observability = { emit: (e) => void events.push(e) };
  const sent: string[] = [];
  let typing = 0;
  const replies: ReplySender = {
    send: async (_c, t) => void sent.push(t),
    notifyTyping: async () => void typing++,
  };
  const toolCalls: string[] = [];
  const tools: ToolRegistry = {
    specs: () => [{ name: "get_current_time", description: "d", parameters: {} }],
    execute: async (name) => {
      toolCalls.push(name);
      return "2026-08-19T00:00:00Z";
    },
  };
  return { events, obs, sent, replies, tools, toolCalls, typingCount: () => typing };
}

const msg = { chatId: "42", text: "который час?", requestId: "r1", spanId: "s1" };

test("tool loop: llm asks tool, then answers", async () => {
  const f = fakes();
  const answers: LlmResult[] = [
    { toolCalls: [{ id: "t1", name: "get_current_time", arguments: "{}" }] },
    { content: "Сейчас полночь" },
  ];
  const llm: LlmClient = { chat: async () => answers.shift()! };
  const rt = new AgentRuntime({ llm, tools: f.tools, replies: f.replies, obs: f.obs });
  await rt.handle(msg);
  assert.deepEqual(f.sent, ["Сейчас полночь"]);
  assert.deepEqual(f.toolCalls, ["get_current_time"]);
  const fin = f.events.find((e) => e.event === EVENTS.handleFinished);
  assert.ok(fin, "handle.finished emitted");
  assert.equal(fin!.outcome, "ok");
  assert.match(String(fin!.fields!.timeline), /llm:\d+ms\(tools\) > get_current_time:\d+ms > llm:\d+ms > reply:\d+ms/);
});

test("/start replies without llm", async () => {
  const f = fakes();
  const llm: LlmClient = {
    chat: async () => {
      throw new Error("llm must not be called");
    },
  };
  const rt = new AgentRuntime({ llm, tools: f.tools, replies: f.replies, obs: f.obs });
  await rt.handle({ ...msg, text: "/start" });
  assert.equal(f.sent.length, 1);
});

test("llm error -> handle.failed + friendly reply", async () => {
  const f = fakes();
  const llm: LlmClient = {
    chat: async () => {
      throw new LlmError("timeout", "slow");
    },
  };
  const rt = new AgentRuntime({ llm, tools: f.tools, replies: f.replies, obs: f.obs });
  await rt.handle(msg);
  const failed = f.events.find((e) => e.event === EVENTS.handleFailed);
  assert.equal(failed?.fields?.errorCode, "timeout");
  assert.equal(f.sent.length, 1); // текст об ошибке пользователю
  assert.ok(!f.sent[0]!.includes("slow"), "no internals leaked");
});

test("tools_unsupported -> retry without tools", async () => {
  const f = fakes();
  let calls = 0;
  const llm: LlmClient = {
    chat: async ({ tools }) => {
      calls++;
      if (tools) throw new LlmError("tools_unsupported", "400");
      return { content: "ответ без tools" };
    },
  };
  const rt = new AgentRuntime({ llm, tools: f.tools, replies: f.replies, obs: f.obs });
  await rt.handle(msg);
  assert.equal(calls, 2);
  assert.deepEqual(f.sent, ["ответ без tools"]);
});

test("tool loop limit -> failed", async () => {
  const f = fakes();
  const llm: LlmClient = {
    chat: async () => ({ toolCalls: [{ id: "x", name: "get_current_time", arguments: "{}" }] }),
  };
  const rt = new AgentRuntime({ llm, tools: f.tools, replies: f.replies, obs: f.obs, maxToolTurns: 3 });
  await rt.handle(msg);
  const failed = f.events.find((e) => e.event === EVENTS.handleFailed);
  assert.equal(failed?.fields?.errorCode, "tool_loop_limit");
});

test("typing notified during llm call", async () => {
  const f = fakes();
  const llm: LlmClient = { chat: async () => ({ content: "ok" }) };
  const rt = new AgentRuntime({ llm, tools: f.tools, replies: f.replies, obs: f.obs });
  await rt.handle(msg);
  assert.ok(f.typingCount() >= 1);
});
