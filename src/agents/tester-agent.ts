import { BaseAgent } from "../core/agent.js";
import { AgentResult } from "../types/index.js";
import { FileSystemTool } from "../tools/file-system.js";
import { SharedContext } from "../core/shared-context.js";
import { MessageBus } from "../core/message-bus.js";
import fs from "fs/promises";
import path from "path";

export interface TestReport {
  report: string;
  reportFile?: string;
  hasCriticalErrors: boolean;
  suggestions?: string[];
}

export class TesterAgent extends BaseAgent {
  private fs: FileSystemTool;

  constructor(
    llm: any,
    systemPrompt: string,
    fsTool: FileSystemTool,
    context?: SharedContext,
    messageBus?: MessageBus,
  ) {
    super("TesterAgent", llm, systemPrompt, context, messageBus);
    this.fs = fsTool;
  }

  async execute(filepathOrContent: string, fileName?: string): Promise<AgentResult> {
    try {
      let code: string;
      let actualFileName: string;

      // Проверяем, является ли входной параметр путем к файлу
      // Путь обычно содержит расширение в конце и не содержит переносов строк в начале
      const isFilePath =
        filepathOrContent.includes(".") &&
        !filepathOrContent.includes("\n") &&
        (filepathOrContent.includes("/") || filepathOrContent.includes("\\"));

      if (isFilePath) {
        // Режим 1: Чтение из файла по пути
        code = await fs.readFile(filepathOrContent, "utf-8");
        actualFileName = path.basename(filepathOrContent);
      } else {
        // Режим 2: Работа с содержимым, переданным напрямую
        code = filepathOrContent;
        actualFileName = fileName || "unknown-file";
      }

      const ext = path.extname(actualFileName).toLowerCase();
      let specificPrompt = "";

      if (ext === ".html") {
        specificPrompt = `Ты HTML Validator.
          1. Проверь наличие <!DOCTYPE>, <html>, <head>, <body>.
          2. ❌ КРИТИЧЕСКАЯ ОШИБКА: Если закрывающие теги написаны как <\\tag> вместо </tag>.
          3. ❌ КРИТИЧЕСКАЯ ОШИБКА: Если в <head> нет <link> на CSS или перед </body> нет <script> на JS.`;
      } else if (ext === ".css") {
        specificPrompt = `Ты CSS Linter. Ищи синтаксические ошибки.`;
      } else if (ext === ".js" || ext === ".ts") {
        specificPrompt = `Ты JS Expert. 
          У тебя есть контекст HTML-файла проекта. Используй лучшие практики тестирования
          1. Если в проекте есть .json файлы, ты НЕ МОЖЕШЬ использовать import/export для них. 
          2. Ты ОБЯЗАН использовать fetch('./file.json') или встроить данные прямо в JS-массив.
          3. Проверь, что все ID из document.getElementById существуют в index.html.
          `;
      } else {
        specificPrompt = `Проверь код на синтаксические ошибки.`;
      }

      const prompt = `${specificPrompt}

        Проанализируй этот код (${actualFileName}):

        \`\`\`
        ${code}
        \`\`\`

        Ответь в формате:
        ❌ КРИТИЧЕСКИЕ ОШИБКИ: (перечисли или напиши "нет")
        ⚠️ ПРЕДУПРЕЖДЕНИЯ: (перечисли или напиши "нет")
        💡 РЕКОМЕНДАЦИИ: (перечисли или напиши "нет")`;

      const report = await this.llm.chat([{ role: "user", content: prompt }]);

      // Сохраняем отчет
      const reportFile = this.fs.generateFilename("report", "md");
      await this.fs.saveReport(reportFile, report);

      const hasCriticalErrors =
        report.includes("❌ КРИТИЧЕСКИЕ ОШИБКИ:") && !report.toLowerCase().includes("критические ошибки: нет");

      const testReport: TestReport = {
        report,
        reportFile,
        hasCriticalErrors,
      };

      return { success: true, data: testReport };
    } catch (e) {
      console.error(`[TesterAgent] Ошибка при тестировании:`, e);
      return { success: false, error: String(e) };
    }
  }
}
