export interface ReplySender {
  send(chatId: string, text: string): Promise<void>;
  /** best-effort «печатает…»; ошибки глотает адаптер */
  notifyTyping(chatId: string): Promise<void>;
}
