import { LLMProvider } from "./llm-provider.js";
import { Message, AgentResult } from "../types/index.js";

export abstract class BaseAgent {
  protected llm: LLMProvider;
  protected name: string;
  protected systemPrompt: string;

  constructor(name: string, llm: LLMProvider, systemPrompt: string) {
    this.name = name;
    this.llm = llm;
    this.systemPrompt = systemPrompt;
  }

  abstract execute(input: any): Promise<AgentResult>;

  protected async callLLM(userMessage: string): Promise<string> {
    console.log(`[${this.name}] Запрос к LLM...`);
    return this.llm.chat([
      { role: "system", content: this.systemPrompt },
      { role: "user", content: userMessage },
    ]);
  }
}
