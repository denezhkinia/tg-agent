import type { Tool, ToolRegistry } from "../ports/tools";
import type { ToolSpec } from "../ports/llm";

export class SimpleToolRegistry implements ToolRegistry {
  private readonly byName = new Map<string, Tool>();

  constructor(tools: Tool[]) {
    for (const t of tools) this.byName.set(t.spec.name, t);
  }

  specs(): ToolSpec[] {
    return [...this.byName.values()].map((t) => t.spec);
  }

  execute(name: string, args: unknown): Promise<string> {
    const tool = this.byName.get(name);
    if (!tool) return Promise.reject(new Error(`unknown tool: ${name}`));
    return tool.execute(args);
  }
}
