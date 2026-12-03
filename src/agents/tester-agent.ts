import { BaseAgent } from "../core/agent.js";
import { AgentResult } from "../types/index.js";
import { FileSystemTool } from "../tools/file-system.js";
import fs from "fs/promises";
import path from "path";

export class TesterAgent extends BaseAgent {
  private fs = new FileSystemTool();

  constructor(llm: any, systemPrompt: string) {
    super("TesterAgent", llm, systemPrompt);
  }

  async execute(filepath: string): Promise<AgentResult> {
    try {
      const code = await fs.readFile(filepath, "utf-8");
      const ext = path.extname(filepath).toLowerCase();

      let specificPrompt = "";

      // Выбираем стратегию проверки в зависимости от типа файла
      if (ext === ".html") {
        specificPrompt = `Ты HTML Validator. Проверь разметку на наличие незакрытых тегов и грубые ошибки. 
        НЕ требуй TypeScript. Если структура верная — пиши "Ошибок не найдено".`;
      } else if (ext === ".css") {
        specificPrompt = `Ты CSS Linter. Ищи синтаксические ошибки. Игнорируй стилистические предпочтения.`;
      } else if (ext === ".js" || ext === ".ts") {
        specificPrompt = `Ты JS/TS Expert. Ищи ❌ КРИТИЧЕСКИЕ ошибки (синтаксис, undefined variables). 
        Если код рабочий, но есть советы по стилю — пиши их в 💡 РЕКОМЕНДАЦИИ. Не блокируй успех за мелочи.`;
      } else {
        specificPrompt = `Проверь код на синтаксические ошибки.`;
      }

      const prompt = `${specificPrompt}
      
      Проанализируй этот код:
      \`\`\`
      ${code}
      \`\`\``;

      const report = await this.llm.chat([{ role: "user", content: prompt }]); // Используем прямой вызов LLM

      const reportFile = this.fs.generateFilename("report", "md");
      await this.fs.saveCode(reportFile, report);

      // Для HTML/CSS мы почти всегда считаем успехом, если нет явного "Syntax Error"
      const isCritical = report.includes("❌ КРИТИЧЕСКИЕ") && (ext === ".ts" || ext === ".js");

      return {
        success: true,
        data: { report, reportFile, hasCriticalErrors: isCritical },
      };
    } catch (e) {
      return { success: false, error: String(e) };
    }
  }
}
