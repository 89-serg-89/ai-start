import { BaseAgent } from "../core/agent.js";
import { AgentResult } from "../types/index.js";
import { FileSystemTool } from "../tools/file-system.js";
import fs from "fs/promises";

export class TesterAgent extends BaseAgent {
  private fs = new FileSystemTool();

  constructor(llm: any, systemPrompt: string) {
    super("TesterAgent", llm, systemPrompt);
  }

  async execute(filepath: string): Promise<AgentResult> {
    try {
      const code = await fs.readFile(filepath, "utf-8");
      const report = await this.callLLM(`Проверь этот код на ошибки:\n\`\`\`typescript\n${code}\n\`\`\``);

      // Определяем успех: если есть "❌", значит есть критические баги
      const hasCriticalIssues = report.includes("❌");

      const reportFile = this.fs.generateFilename("report", "md");
      await this.fs.saveCode(reportFile, report);

      return {
        success: true, // Сам агент выполнил свою работу успешно
        data: {
          report, // <-- Важно: передаем текст отчета оркестратору
          reportFile,
          hasCriticalIssues, // <-- Флаг для удобства
        },
      };
    } catch (e) {
      return { success: false, error: String(e) };
    }
  }
}
