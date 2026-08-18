import { test } from "node:test";
import assert from "node:assert/strict";
import { OpenAiCompatLlm } from "./openaiCompat";
import { LlmError } from "../ports/llm";
import type { Observability } from "../ports/observability";

const obs: Observability = { emit: () => {} };

function llmWith(response: () => Promise<Response>) {
  return new OpenAiCompatLlm({
    baseUrl: "http://127.0.0.1:1337/v1",
    model: "qwen3:1.7b",
    timeoutMs: 200,
    obs,
    fetchFn: response,
  });
}

const okJson = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

test("parses content and strips <think>", async () => {
  const llm = llmWith(async () =>
    okJson({
      choices: [{ message: { content: "<think>internal reasoning</think>Ответ: 42" } }],
    }),
  );
  const r = await llm.chat({ messages: [{ role: "user", content: "q" }] });
  assert.equal(r.content, "Ответ: 42");
});

test("parses tool_calls", async () => {
  const llm = llmWith(async () =>
    okJson({
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              { id: "c1", type: "function", function: { name: "get_current_time", arguments: "{}" } },
            ],
          },
        },
      ],
    }),
  );
  const r = await llm.chat({ messages: [{ role: "user", content: "q" }] });
  assert.equal(r.toolCalls?.[0]?.name, "get_current_time");
});

test("timeout -> LlmError(timeout)", async () => {
  const llm = llmWith(
    () =>
      new Promise<Response>((_res, rej) => {
        // имитация зависшего сервера: реагируем только на abort
        setTimeout(() => rej(Object.assign(new Error("aborted"), { name: "AbortError" })), 300);
      }),
  );
  await assert.rejects(
    llm.chat({ messages: [{ role: "user", content: "q" }] }),
    (e: unknown) => e instanceof LlmError && e.code === "timeout",
  );
});

test("http 400 with tools -> tools_unsupported", async () => {
  const llm = llmWith(async () => new Response("bad request", { status: 400 }));
  await assert.rejects(
    llm.chat({
      messages: [{ role: "user", content: "q" }],
      tools: [{ name: "t", description: "d", parameters: {} }],
    }),
    (e: unknown) => e instanceof LlmError && e.code === "tools_unsupported",
  );
});

test("http 500 -> LlmError(http)", async () => {
  const llm = llmWith(async () => new Response("oops", { status: 500 }));
  await assert.rejects(
    llm.chat({ messages: [{ role: "user", content: "q" }] }),
    (e: unknown) => e instanceof LlmError && e.code === "http",
  );
});
