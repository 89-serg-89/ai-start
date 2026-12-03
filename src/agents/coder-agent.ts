import { BaseAgent } from "../core/agent.js";
import { AgentResult } from "../types/index.js";
import { FileSystemTool } from "../tools/file-system.js";

export class CoderAgent extends BaseAgent {
  private fs: FileSystemTool;

  constructor(llm: any, systemPrompt: string, fsTool: FileSystemTool) {
    super("CoderAgent", llm, systemPrompt);
    this.fs = fsTool;
  }

  async execute(task: string): Promise<AgentResult> {
    try {
      // 1. Смотрим, что уже есть в папке
      const existingContext = await this.fs.getProjectContext();

      const fullPrompt = `
      ЗАДАЧА: ${task}
      
      КОНТЕКСТ ПРОЕКТА (уже созданные файлы):
      ${existingContext}
      
      ВАЖНО: Твой код должен быть связан с существующими файлами (используй их ID, классы, имена переменных).`;

      const response = await this.callLLM(fullPrompt);
      const code = this.fs.extractCodeFromMarkdown(response);

      return { success: true, data: { code } };
    } catch (e) {
      return { success: false, error: String(e) };
    }
  }
}
