export type ChatRole = "system" | "user" | "assistant" | "tool";

export type ToolCall = { id: string; name: string; arguments: string };

export type ChatMessage = {
  role: ChatRole;
  content: string;
  toolCallId?: string;
  toolCalls?: ToolCall[];
};

export type ToolSpec = {
  name: string;
  description: string;
  parameters: object; // JSON Schema
};

export type LlmResult = { content?: string; toolCalls?: ToolCall[] };

export interface LlmClient {
  chat(input: { messages: ChatMessage[]; tools?: ToolSpec[] }): Promise<LlmResult>;
}

export type LlmErrorCode = "timeout" | "http" | "tools_unsupported" | "bad_response";

export class LlmError extends Error {
  constructor(
    public readonly code: LlmErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "LlmError";
  }
}
