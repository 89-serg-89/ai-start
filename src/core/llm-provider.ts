import OpenAI from "openai";
import { LLMConfig, Message } from "../types/index.js";

export interface LLMProvider {
  chat(messages: Message[]): Promise<string>;
}

export class LLMProviderFactory {
  static create(config: LLMConfig): LLMProvider {
    return new PolzaProvider(config);
  }
}

class PolzaProvider implements LLMProvider {
  private client: OpenAI;
  private config: LLMConfig;

  constructor(config: LLMConfig) {
    this.config = config;
    this.client = new OpenAI({
      apiKey: config.apiKey,
      baseURL: config.additionalConfig?.baseURL,
    });
  }

  async chat(messages: Message[]): Promise<string> {
    const completion = await this.client.chat.completions.create({
      model: this.config.modelName,
      messages: messages as any,
      temperature: this.config.temperature,
      max_tokens: this.config.maxTokens,
      reasoning_effort: this.config.reasoning?.effort || "medium",
    });
    return completion.choices[0]?.message?.content || "";
  }
}
