import { CoderAgent } from "./coder-agent.js";
import { TesterAgent } from "./tester-agent.js";
import { LLMProvider } from "../core/llm-provider.js";
import { FileSystemTool } from "../tools/file-system.js";
import type { SystemConfig, FileResult } from "../types";

export class TeamLeadAgent {
  private coder: CoderAgent;
  private tester: TesterAgent;
  private fs: FileSystemTool;
  private maxRetries: number = 3;

  // Принимаем готовые экземпляры провайдеров, чтобы использовать разные модели
  constructor(coderLLM: LLMProvider, testerLLM: LLMProvider, systemConfig: SystemConfig, sessionFolder: string) {
    this.fs = new FileSystemTool(sessionFolder);
    this.coder = new CoderAgent(coderLLM, systemConfig.coder.systemPrompt, this.fs);
    this.tester = new TesterAgent(testerLLM, systemConfig.tester.systemPrompt, this.fs);
  }

  async developFile(fileName: string, fileDesc: string, projectContext: string): Promise<FileResult> {
    console.log(`👷‍♂️ TeamLead: Разработка ${fileName}...`);

    const task = `Напиши код для файла '${fileName}'. Описание: ${fileDesc}.`;

    for (let i = 0; i < this.maxRetries; i++) {
      const codeRes = await this.coder.execute(task);
      if (!codeRes.success) continue;

      const currentCode = codeRes.data.code;
      const tempPath = await this.fs.saveCode(`temp-${fileName}`, currentCode);
      const testRes = await this.tester.execute(tempPath);

      if (!testRes.success) continue;

      const { hasCriticalErrors } = testRes.data;

      if (!hasCriticalErrors) {
        console.log(`✅ TeamLead: Файл ${fileName} принят.`);
        return { success: true, content: currentCode };
      }

      console.log(`⚠️ TeamLead: Ошибки в ${fileName}. Исправляю...`);
    }

    return { success: false, error: `Не удалось создать ${fileName}` };
  }
}
