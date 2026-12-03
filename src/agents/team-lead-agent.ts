import { CoderAgent } from "./coder-agent.js";
import { TesterAgent } from "./tester-agent.js";
import { LLMProvider } from "../core/llm-provider.js";
import { FileSystemTool } from "../tools/file-system.js";
import type { SystemConfig } from "../types";

export class TeamLeadAgent {
  private coder: CoderAgent;
  private tester: TesterAgent;
  private fs: FileSystemTool;
  private maxRetries: number = 3;

  // Принимаем готовые экземпляры провайдеров, чтобы использовать разные модели
  constructor(coderLLM: LLMProvider, testerLLM: LLMProvider, systemConfig: SystemConfig) {
    this.coder = new CoderAgent(coderLLM, systemConfig.coder.systemPrompt);
    this.tester = new TesterAgent(testerLLM, systemConfig.tester.systemPrompt);
    this.fs = new FileSystemTool();
  }

  async developFile(fileName: string, fileDesc: string, projectContext: string) {
    console.log(`👷‍♂️ TeamLead: Начинаем разработку ${fileName}...`);

    let currentCode = "";
    let task = `Напиши код для файла '${fileName}'. Описание: ${fileDesc}. Контекст проекта: ${projectContext}.`;

    for (let i = 0; i < this.maxRetries; i++) {
      // 1. Кодим
      const codeRes = await this.coder.execute(task);
      if (!codeRes.success) {
        console.error(`❌ TeamLead: Coder не смог сгенерировать код для ${fileName}`);
        continue;
      }
      currentCode = codeRes.data.code;

      // 2. Сохраняем временный файл для теста
      const tempPath = await this.fs.saveCode(`temp-${fileName}`, currentCode);

      // 3. Тестируем
      const testRes = await this.tester.execute(tempPath);
      if (!testRes.success) continue;

      const report = testRes.data.report;

      // 4. Проверяем наличие критических ошибок
      if (!report.includes("❌")) {
        console.log(`✅ TeamLead: Файл ${fileName} принят без критических ошибок.`);
        return { success: true, content: currentCode };
      }

      console.log(`⚠️ TeamLead: Найдены ошибки в ${fileName}. Отправляю на доработку...`);
      // Обновляем задачу, добавляя отчет об ошибках
      task = `ИСПРАВЬ ОШИБКИ В ФАЙЛЕ ${fileName}:\n${report}\n\nИсходное требование: ${fileDesc}`;
    }

    return {
      success: false,
      error: `Не удалось создать качественный файл ${fileName} после ${this.maxRetries} попыток.`,
    };
  }
}
