import type { Tool } from "../ports/tools";

export function timeTool(): Tool {
  return {
    spec: {
      name: "get_current_time",
      description: "Возвращает текущую дату и время в ISO 8601 (UTC).",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
    execute: async () => new Date().toISOString(),
  };
}
