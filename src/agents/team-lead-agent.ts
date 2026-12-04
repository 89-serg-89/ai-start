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
    console.log(`👷‍♂️ TeamLead: Черновик ${fileName}...`);
    const task = `Напиши ПЕРВОНАЧАЛЬНЫЙ код для '${fileName}'. Описание: ${fileDesc}.`;

    // ... (тут твой текущий цикл генерации черновика) ...
    // Для краткости я пропускаю цикл, он остается тем же, что и был
    // Главное — вернуть success: true, content: code
    return { success: true, content: "dummy" };
  }

  // НОВЫЙ МЕТОД: Связывание файлов
  async integrateFiles(files: { name: string; content: string }[]) {
    console.log(`\n🔗 TeamLead: Начинаю фазу интеграции (связывание файлов)...`);

    const htmlFile = files.find((f) => f.name === "index.html");
    if (!htmlFile) return;

    // Задача для кодера: отредактировать HTML, добавив ссылки
    const integrationTask = `
    ОТРЕДАКТИРУЙ ФАЙЛ index.html.
    
    ТРЕБОВАНИЯ:
    1. Вставь <link rel="stylesheet" href="styles.css"> в тег <head>.
    2. Вставь <script src="script.js"></script> перед закрывающим тегом </body>.
    3. Проверь script.js и styles.css (они ниже). Убедись, что ID и классы в HTML соответствуют тем, что используются в JS и CSS. Если нет — исправь HTML.
    
    КОНТЕКСТ (другие файлы):
    ${files.map((f) => `--- ${f.name} ---\n${f.content}`).join("\n")}
    
    Верни ТОЛЬКО обновленный код index.html.`;

    const result = await this.coder.execute(integrationTask);
    if (result.success) {
      // Обновляем контент HTML в массиве файлов
      const index = files.findIndex((f) => f.name === "index.html");
      if (index !== -1) {
        files[index].content = result.data.code;
        console.log(`✅ TeamLead: Файлы успешно связаны.`);
      }
    }
  }
}
