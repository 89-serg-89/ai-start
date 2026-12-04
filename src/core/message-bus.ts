export type MessageType = "request" | "response" | "feedback" | "error";

export interface AgentMessage {
  id: string;
  from: string;
  to: string;
  type: MessageType;
  payload: any;
  timestamp: number;
}

export class MessageBus {
  private messages: AgentMessage[] = [];
  private messageIdCounter: number = 0;

  /**
   * Отправить сообщение
   */
  send(from: string, to: string, type: MessageType, payload: any): string {
    const message: AgentMessage = {
      id: `msg-${++this.messageIdCounter}`,
      from,
      to,
      type,
      payload,
      timestamp: Date.now(),
    };

    this.messages.push(message);
    console.log(`📨 [MessageBus] ${from} → ${to} (${type})`);

    return message.id;
  }

  /**
   * Получить сообщения для конкретного агента
   */
  getMessagesFor(agent: string, type?: MessageType): AgentMessage[] {
    return this.messages.filter((m) => m.to === agent && (!type || m.type === type));
  }

  /**
   * Получить последнее сообщение от агента
   */
  getLastMessageFrom(agent: string, type?: MessageType): AgentMessage | null {
    const messages = this.messages
      .filter((m) => m.from === agent && (!type || m.type === type))
      .sort((a, b) => b.timestamp - a.timestamp);

    return messages.length > 0 ? messages[0] : null;
  }

  /**
   * Очистить историю сообщений
   */
  clear(): void {
    this.messages = [];
    this.messageIdCounter = 0;
  }
}
