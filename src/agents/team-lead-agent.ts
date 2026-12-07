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

    const cssFiles = files.filter((f) => f.name.endsWith(".css")).map((f) => f.name);
    const htmlFile = files.find((f) => f.name === "index.html");
    if (!htmlFile) {
      console.log("  ℹ️ Нет index.html, пропускаю интеграцию");
      return;
    }

    if (htmlFile && cssFiles.length > 0) {
      // Проверяем, есть ли реальное имя файла CSS внутри HTML
      const isLinked = cssFiles.some((cssName) => htmlFile.content.includes(`href="${cssName}"`));

      if (!isLinked) {
        console.warn(`⚠️ [TeamLead] Внимание! Файл ${cssFiles[0]} не подключен в HTML корректно. Исправляю...`);
        // Здесь можно автоматически заменить href на правильное имя
        htmlFile.content = htmlFile.content.replace(/href="[^"]*\.css"/, `href="${cssFiles[0]}"`);
      }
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

  /**
   * Разрабатывает файл, передавая ему весь уже созданный код как контекст
   */
  async developFileWithContext(fileName: string, fileDesc: string): Promise<FileResult> {
    console.log(`👷‍♂️ TeamLead: Генерирую ${fileName} с учетом контекста...`);

    // 1. Собираем контекст из уже готовых файлов
    const context = this.context.getAllFilesContext();

    // 2. Формируем задачу для Coder'а
    const task = `
      ЗАДАЧА: Создай файл '${fileName}'.
      ОПИСАНИЕ: ${fileDesc}

      СУЩЕСТВУЮЩИЙ КОД ПРОЕКТА (ОПИРАЙСЯ НА НЕГО):
      ${context}

      СТРОГИЕ ПРАВИЛА:
      1. Используй ТОЛЬКО те ID и классы, которые уже есть в HTML/CSS выше.
      2. Если ты пишешь CSS, используй классы из HTML.
      3. Если ты пишешь JS, используй ID из HTML и классы из CSS.
      4. Не выдумывай новые имена файлов.
      `;

    // 3. Вызываем Coder'а
    const coderResult = await this.coder.execute(task);

    if (!coderResult.success) return { success: false, error: coderResult.error };

    const code = coderResult.data.code;

    // 4. Сразу сохраняем в общий контекст, чтобы следующий файл его увидел
    this.context.addFile(fileName, code);

    // 5. Тестируем (Tester тоже видит контекст!)
    const testResult = await this.tester.execute(code, fileName);

    if (testResult.success && !testResult.data.hasCriticalErrors) {
      return { success: true, content: code };
    } else {
      // Если есть ошибки, можно добавить цикл исправлений, как было раньше
      return { success: false, error: testResult.error || "Критические ошибки стиля/логики" };
    }
  }
}
