import type { ChatMessage, LlmClient, LlmResult, ToolSpec } from "../ports/llm";
import { LlmError } from "../ports/llm";
import type { Observability } from "../ports/observability";
import { EVENTS } from "../ports/observabilityEvents";

type Opts = {
  baseUrl: string;
  model: string;
  apiKey?: string;
  timeoutMs?: number;
  obs: Observability;
  fetchFn?: (input: string, init: RequestInit) => Promise<Response>;
};

const THINK_RE = /<think>[\s\S]*?<\/think>/g;

export class OpenAiCompatLlm implements LlmClient {
  private readonly fetchFn: (input: string, init: RequestInit) => Promise<Response>;
  private readonly timeoutMs: number;

  constructor(private readonly opts: Opts) {
    this.fetchFn = opts.fetchFn ?? ((input, init) => fetch(input, init));
    this.timeoutMs = opts.timeoutMs ?? 120_000;
  }

  async chat(input: { messages: ChatMessage[]; tools?: ToolSpec[] }): Promise<LlmResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const body: Record<string, unknown> = {
        model: this.opts.model,
        messages: input.messages.map(toWire),
      };
      if (input.tools?.length) {
        body.tools = input.tools.map((t) => ({
          type: "function",
          function: { name: t.name, description: t.description, parameters: t.parameters },
        }));
      }
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (this.opts.apiKey) headers.authorization = `Bearer ${this.opts.apiKey}`;

      let res: Response;
      try {
        res = await this.fetchFn(`${this.opts.baseUrl}/chat/completions`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (e) {
        if ((e as Error).name === "AbortError") throw new LlmError("timeout", "llm request timed out");
        throw new LlmError("http", "llm request failed");
      }
      if (!res.ok) {
        this.opts.obs.emit({
          level: "error",
          event: EVENTS.llmHttpError,
          requestId: "-",
          fields: { status: res.status },
        });
        if (res.status === 400 && input.tools?.length) {
          throw new LlmError("tools_unsupported", "provider rejected tools");
        }
        throw new LlmError("http", `llm http ${res.status}`);
      }
      const json = (await res.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
          };
        }>;
      };
      const message = json.choices?.[0]?.message;
      if (!message) throw new LlmError("bad_response", "no choices in response");
      const toolCalls = message.tool_calls?.map((c) => ({
        id: c.id,
        name: c.function.name,
        arguments: c.function.arguments,
      }));
      const content = (message.content ?? "").replace(THINK_RE, "").trim();
      return { content: content || undefined, toolCalls: toolCalls?.length ? toolCalls : undefined };
    } finally {
      clearTimeout(timer);
    }
  }
}

function toWire(m: ChatMessage): Record<string, unknown> {
  const wire: Record<string, unknown> = { role: m.role, content: m.content };
  if (m.toolCallId) wire.tool_call_id = m.toolCallId;
  if (m.toolCalls?.length) {
    wire.tool_calls = m.toolCalls.map((c) => ({
      id: c.id,
      type: "function",
      function: { name: c.name, arguments: c.arguments },
    }));
  }
  return wire;
}
