import { BaseAgent } from "../core/agent.js";
import { AgentResult } from "../types/index.js";

export class ArchitectAgent extends BaseAgent {
  constructor(llm: any, systemPrompt: string) {
    super("Architect", llm, systemPrompt);
  }

  async execute(requirements: string): Promise<AgentResult> {
    try {
      const response = await this.callLLM(`Создай ТЗ для проекта: ${requirements}`);
      const jsonStr = response
        .replace(/```json/g, "")
        .replace(/```/g, "")
        .trim();
      return { success: true, data: JSON.parse(jsonStr) };
    } catch (e) {
      return { success: false, error: String(e) };
    }
  }
}
