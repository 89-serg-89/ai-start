import { BaseAgent } from "../core/agent.js";
import { AgentResult, ProjectPlan } from "../types/index.js";

export class ArchitectAgent extends BaseAgent {
  constructor(llm: any, systemPrompt: string) {
    super("Architect", llm, systemPrompt);
  }

  async execute(requirements: string): Promise<AgentResult> {
    try {
      // Добавляем требование JSON прямо в задачу, чтобы не засорять общий конфиг
      const prompt = `Создай техническое задание (список файлов) для проекта: "${requirements}".
      
      ВАЖНО: Ответь СТРОГО в формате JSON объекта:
      {"projectName": "название", "files": [{"name": "имя_файла", "description": "описание"}]}
      
      Не пиши никакого текста до или после JSON.`;

      let response = await this.callLLM(prompt);

      // Очистка от markdown и лишнего текста
      response = response
        .replace(/```json/g, "")
        .replace(/```/g, "")
        .trim();
      const start = response.indexOf("{");
      const end = response.lastIndexOf("}");

      if (start === -1 || end === -1) {
        throw new Error("Response does not contain valid JSON structure");
      }

      const jsonStr = response.substring(start, end + 1);
      const plan: ProjectPlan = JSON.parse(jsonStr);

      return { success: true, data: plan };
    } catch (e) {
      console.error("[Architect Error]", e);
      return { success: false, error: `Failed to parse architect plan: ${String(e)}` };
    }
  }
}
