import type { ToolSpec } from "./llm";

export interface Tool {
  spec: ToolSpec;
  execute(args: unknown): Promise<string>;
}

export interface ToolRegistry {
  specs(): ToolSpec[];
  execute(name: string, args: unknown): Promise<string>;
}
