export type IncomingMessage = {
  chatId: string;
  text: string;
  requestId: string;
  spanId: string;
};

export interface MessageHandler {
  handle(msg: IncomingMessage): Promise<void>;
}
