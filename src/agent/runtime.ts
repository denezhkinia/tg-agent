import { randomUUID } from "node:crypto";
import type { IncomingMessage, MessageHandler } from "../ports/messageHandler";
import type { ChatMessage, LlmClient, LlmResult, ToolSpec } from "../ports/llm";
import { LlmError } from "../ports/llm";
import type { ToolRegistry } from "../ports/tools";
import type { ReplySender } from "../ports/replySender";
import type { Observability } from "../ports/observability";
import { EVENTS } from "../ports/observabilityEvents";

const SYSTEM_PROMPT =
  "Ты — полезный ассистент в Telegram. Отвечай кратко и по делу. " +
  "Вызывай инструменты только когда они действительно нужны.";
const GREETING = "Привет! Напиши мне любой вопрос — я отвечу с помощью локальной языковой модели.";
const USER_ERROR: Record<string, string> = {
  timeout: "Модель не ответила вовремя. Попробуйте ещё раз.",
  tool_loop_limit: "Не удалось получить ответ: слишком много шагов. Переформулируйте вопрос.",
};
const DEFAULT_USER_ERROR = "Что-то пошло не так. Попробуйте ещё раз позже.";

type Deps = {
  llm: LlmClient;
  tools: ToolRegistry;
  replies: ReplySender;
  obs: Observability;
  now?: () => number;
  typingIntervalMs?: number;
  maxToolTurns?: number;
};

export class AgentRuntime implements MessageHandler {
  private readonly now: () => number;
  private readonly maxToolTurns: number;
  private readonly typingIntervalMs: number;

  constructor(private readonly deps: Deps) {
    this.now = deps.now ?? Date.now;
    this.maxToolTurns = deps.maxToolTurns ?? 5;
    this.typingIntervalMs = deps.typingIntervalMs ?? 5000;
  }

  async handle(msg: IncomingMessage): Promise<void> {
    const startedAt = this.now();
    const timeline: string[] = [];
    let toolTurns = 0;
    this.deps.obs.emit({
      level: "info",
      event: EVENTS.handleStarted,
      requestId: msg.requestId,
      spanId: msg.spanId,
      fields: { chatId: msg.chatId, textLength: msg.text.length },
    });
    try {
      if (msg.text.trim() === "/start") {
        await this.deps.replies.send(msg.chatId, GREETING);
        timeline.push("start");
      } else {
        void this.deps.replies.notifyTyping(msg.chatId);
        const typingTimer = setInterval(
          () => void this.deps.replies.notifyTyping(msg.chatId),
          this.typingIntervalMs,
        );
        try {
          const text = await this.agentLoop(msg, timeline, (n) => (toolTurns = n));
          const t0 = this.now();
          await this.deps.replies.send(msg.chatId, text);
          const replyMs = this.now() - t0;
          timeline.push(`reply:${replyMs}ms`);
          this.deps.obs.emit({
            level: "info",
            event: EVENTS.replySent,
            requestId: msg.requestId,
            spanId: randomUUID(),
            parentSpanId: msg.spanId,
            durationMs: replyMs,
            outcome: "ok",
          });
        } finally {
          clearInterval(typingTimer);
        }
      }
      this.deps.obs.emit({
        level: "info",
        event: EVENTS.handleFinished,
        requestId: msg.requestId,
        spanId: msg.spanId,
        durationMs: this.now() - startedAt,
        outcome: "ok",
        fields: { toolTurns, timeline: timeline.join(" > ") },
      });
    } catch (err) {
      const errorCode =
        err instanceof LlmError ? err.code : err instanceof AgentError ? err.code : "internal";
      this.deps.obs.emit({
        level: "error",
        event: EVENTS.handleFailed,
        requestId: msg.requestId,
        spanId: msg.spanId,
        durationMs: this.now() - startedAt,
        outcome: "error",
        fields: { errorCode, timeline: timeline.join(" > ") },
      });
      try {
        await this.deps.replies.send(msg.chatId, USER_ERROR[errorCode] ?? DEFAULT_USER_ERROR);
      } catch {
        /* канал недоступен — уже залогировано адаптером */
      }
    }
  }

  private async agentLoop(
    msg: IncomingMessage,
    timeline: string[],
    onToolTurn: (n: number) => void,
  ): Promise<string> {
    const messages: ChatMessage[] = [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: msg.text },
    ];
    let tools: ToolSpec[] | undefined = this.deps.tools.specs();
    if (tools.length === 0) tools = undefined;
    let toolTurns = 0;

    for (let turn = 0; turn <= this.maxToolTurns; turn++) {
      const t0 = this.now();
      let result: LlmResult;
      try {
        result = await this.deps.llm.chat({ messages, tools });
      } catch (e) {
        if (e instanceof LlmError && e.code === "tools_unsupported" && tools) {
          tools = undefined;
          result = await this.deps.llm.chat({ messages });
        } else {
          throw e;
        }
      }
      const llmMs = this.now() - t0;
      const hasTools = (result.toolCalls?.length ?? 0) > 0;
      timeline.push(`llm:${llmMs}ms${hasTools ? "(tools)" : ""}`);
      this.deps.obs.emit({
        level: "info",
        event: EVENTS.llmTurn,
        requestId: msg.requestId,
        spanId: randomUUID(),
        parentSpanId: msg.spanId,
        durationMs: llmMs,
        outcome: "ok",
        fields: { hasToolCalls: hasTools },
      });
      if (!hasTools) return result.content ?? "";

      messages.push({ role: "assistant", content: result.content ?? "", toolCalls: result.toolCalls });
      for (const call of result.toolCalls!) {
        const t1 = this.now();
        let output: string;
        let ok = true;
        try {
          const args: unknown = call.arguments ? JSON.parse(call.arguments) : {};
          output = await this.deps.tools.execute(call.name, args);
        } catch {
          ok = false;
          output = `tool "${call.name}" failed`;
        }
        const toolMs = this.now() - t1;
        timeline.push(`${call.name}:${toolMs}ms`);
        this.deps.obs.emit({
          level: ok ? "info" : "warn",
          event: EVENTS.toolExecuted,
          requestId: msg.requestId,
          spanId: randomUUID(),
          parentSpanId: msg.spanId,
          durationMs: toolMs,
          outcome: ok ? "ok" : "error",
          fields: { toolName: call.name },
        });
        messages.push({ role: "tool", content: output, toolCallId: call.id });
      }
      toolTurns++;
      onToolTurn(toolTurns);
    }
    throw new AgentError("tool_loop_limit");
  }
}

export class AgentError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "AgentError";
  }
}
