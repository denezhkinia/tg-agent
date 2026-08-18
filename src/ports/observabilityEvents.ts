export const EVENTS = Object.freeze({
  updateAccepted: "update.accepted",
  updateIgnored: "update.ignored",
  handleStarted: "handle.started",
  handleFinished: "handle.finished",
  handleFailed: "handle.failed",
  llmTurn: "llm.turn",
  toolExecuted: "tool.executed",
  replySent: "reply.sent",
  telegramApiError: "telegram.api_error",
  llmHttpError: "llm.http_error",
  obsDropped: "obs.dropped",
  pollingTick: "polling.tick",
});
