import { CoderAgent } from "./coder-agent.js";
import { TesterAgent, TestReport } from "./tester-agent.js";
import { LLMProvider } from "../core/llm-provider.js";
import { FileSystemTool } from "../tools/file-system.js";
import { SharedContext } from "../core/shared-context.js";
import { MessageBus } from "../core/message-bus.js";
import type { SystemConfig, FileResult } from "../types";

export class TeamLeadAgent {
  private coder: CoderAgent;
  private tester: TesterAgent;
  private fs: FileSystemTool;
  private context: SharedContext;
  private messageBus: MessageBus;
  private maxRetries: number = 3;

  constructor(
    coderLLM: LLMProvider,
    testerLLM: LLMProvider,
    systemConfig: SystemConfig,
    sessionFolder: string,
    context: SharedContext,
    messageBus: MessageBus,
  ) {
    this.fs = new FileSystemTool(sessionFolder);
    this.context = context;
    this.messageBus = messageBus;

    this.coder = new CoderAgent(coderLLM, systemConfig.coder.systemPrompt, this.fs, context, messageBus);

    this.tester = new TesterAgent(testerLLM, systemConfig.tester.systemPrompt, this.fs, context, messageBus);
  }

  /**
   * Разработать файл с циклом обратной связи Coder ↔ Tester
   */
  async developFile(fileName: string, fileDesc: string, projectRequirements: string): Promise<FileResult> {
    console.log(`👷‍♂️ TeamLead: Начинаю разработку ${fileName}...`);

    let code = "";
    let attempts = 0;

    while (attempts < this.maxRetries) {
      attempts++;
      console.log(`  🔄 Попытка ${attempts}/${this.maxRetries}`);

      // 1. Генерируем код через CoderAgent
      const task = `Создай файл '${fileName}'. 
        Описание: ${fileDesc}
        Требования проекта: ${projectRequirements}`;

      const coderResult = await this.coder.execute(task);

      if (!coderResult.success) {
        console.error(`  ❌ CoderAgent ошибка: ${coderResult.error}`);
        return { success: false, error: coderResult.error };
      }

      code = coderResult.data.code;

      // 2. Тестируем код через TesterAgent
      console.log(`  🔍 Тестирование ${fileName}...`);
      const testResult = await this.tester.execute(code, fileName);

      if (!testResult.success) {
        console.error(`  ❌ TesterAgent ошибка: ${testResult.error}`);
        continue; // Пробуем еще раз
      }

      const testReport: TestReport = testResult.data;

      // 3. Если критических ошибок нет - успех
      if (!testReport.hasCriticalErrors) {
        console.log(`  ✅ ${fileName} прошел тестирование!`);

        // Сохраняем в общий контекст
        this.context.addFile(fileName, code);

        // Сохраняем на диск
        await this.fs.saveCode(fileName, code);

        return { success: true, content: code };
      }

      // 4. Есть критические ошибки - передаем отчет обратно кодеру
      console.log(`  ⚠️ Найдены критические ошибки. Исправляем...`);
      console.log(`  📝 Отчет тестера:\n${testReport.report.substring(0, 200)}...`);

      const fixPrompt = `
        ИСПРАВЬ КОД ДЛЯ ФАЙЛА: ${fileName}

        ИСХОДНАЯ ЗАДАЧА: ${fileDesc}

        ОТЧЕТ ТЕСТИРОВЩИКА:
        ${testReport.report}

        ТРЕБОВАНИЯ:
        1. Исправь ВСЕ критические ошибки (❌)
        2. Учти рекомендации (💡), если они важны
        3. Сохрани совместимость с другими файлами проекта
        4. Верни ТОЛЬКО исправленный код

        Текущий код:
        \`\`\`
        ${code}
        \`\`\``;

      const fixResult = await this.coder.execute(fixPrompt);

      if (fixResult.success) {
        code = fixResult.data.code;
      } else {
        console.error(`  ❌ Не удалось исправить код: ${fixResult.error}`);
      }
    }

    // Превышено количество попыток
    console.error(`  ❌ Превышено количество попыток для ${fileName}`);
    return {
      success: false,
      error: `Не удалось создать ${fileName} после ${this.maxRetries} попыток. Последняя версия сохранена.`,
    };
  }

  /**
   * Интеграция всех файлов (проверка связей между ними)
   */
  async integrateFiles(files: { name: string; content: string }[]): Promise<void> {
    console.log(`\n🔗 TeamLead: Начинаю фазу интеграции...`);

    const htmlFile = files.find((f) => f.name === "index.html");
    if (!htmlFile) {
      console.log("  ℹ️ Нет index.html, пропускаю интеграцию");
      return;
    }

    // Проверяем связи HTML с CSS и JS
    const integrationTask = `
      ПРОВЕРЬ И ИСПРАВЬ СВЯЗИ МЕЖДУ ФАЙЛАМИ В ПРОЕКТЕ.

      ФАЙЛЫ ПРОЕКТА:
      ${files.map((f) => `--- ${f.name} ---\n${f.content}`).join("\n\n")}

      ЗАДАЧИ:
      1. Проверь, что в index.html есть <link rel="stylesheet" href="styles.css"> в <head>
      2. Проверь, что в index.html есть <script src="script.js"></script> перед </body>
      3. Проверь, что все ID и классы из script.js существуют в HTML
      4. Проверь, что все селекторы из styles.css используются в HTML

      Если найдешь несоответствия - ИСПРАВЬ index.html.

      Верни ТОЛЬКО обновленный код index.html.`;

    const result = await this.coder.execute(integrationTask);

    if (result.success) {
      const updatedHtml = result.data.code;
      const index = files.findIndex((f) => f.name === "index.html");

      if (index !== -1) {
        files[index].content = updatedHtml;
        this.context.addFile("index.html", updatedHtml);
        await this.fs.saveCode("index.html", updatedHtml);
        console.log(`  ✅ Файлы успешно интегрированы`);
      }
    } else {
      console.error(`  ❌ Ошибка интеграции: ${result.error}`);
    }
  }
}
