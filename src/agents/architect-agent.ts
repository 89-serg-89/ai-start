import { BaseAgent } from "../core/agent.js";
import { AgentResult, ProjectPlan } from "../types/index.js";

export class ArchitectAgent extends BaseAgent {
  constructor(llm: any, systemPrompt: string) {
    super("Architect", llm, systemPrompt);
  }

  async execute(requirements: string): Promise<AgentResult> {
    try {
      const prompt = `Создай техническое задание (список файлов) для проекта: "${requirements}".
      
      ВАЖНО:
      1. Включай только ТЕКСТОВЫЕ файлы (html, css, js, ts, json, md).
      2. НЕ включай изображения (png, jpg) или бинарные файлы.
      3. Ответь СТРОГО в формате JSON: {"projectName": "string", "files": [{"name": "string", "description": "string"}]}
      4. Не пиши никакого текста до или после JSON.`;

      let response = await this.callLLM(prompt);

      response = response
        .replace(/```json/g, "")
        .replace(/```/g, "")
        .trim();
      const start = response.indexOf("{");
      const end = response.lastIndexOf("}");

      if (start === -1 || end === -1) throw new Error("Invalid JSON structure");

      const jsonStr = response.substring(start, end + 1);
      const plan: ProjectPlan = JSON.parse(jsonStr);

      return { success: true, data: plan };
    } catch (e) {
      console.error("[Architect Error]", e);
      return { success: false, error: `Failed to parse architect plan: ${String(e)}` };
    }
  }
}
