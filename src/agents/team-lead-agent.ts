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

      const { report, hasCriticalErrors } = testRes.data;

      // Если нет критических ошибок (или файл не TS/JS), считаем принятым
      if (!hasCriticalErrors) {
        console.log(`✅ TeamLead: Файл ${fileName} принят.`);
        return { success: true, content: currentCode };
      }

      console.log(`⚠️ TeamLead: Критические ошибки в ${fileName}. Исправляем...`);
      task = `ИСПРАВЬ КРИТИЧЕСКИЕ ОШИБКИ В ${fileName}:\n${report}\n\nИсходное требование: ${fileDesc}`;
    }

    return {
      success: false,
      error: `Не удалось создать качественный файл ${fileName} после ${this.maxRetries} попыток.`,
    };
  }
}
