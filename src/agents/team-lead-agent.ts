import { CoderAgent } from "./coder-agent.js";
import { TesterAgent } from "./tester-agent.js";
import { LLMProvider } from "../core/llm-provider.js";
import { WorkspaceTool } from "../tools/workspace-tool.js";
import { CommandTool } from "../tools/command-tool.js";
import { SharedContext } from "../core/shared-context.js";
import { MessageBus } from "../core/message-bus.js";
import type {
  DevelopFileInput,
  FileResult,
  FileTestReport,
  ProjectFile,
  ProjectPlan,
  SystemConfig,
  FileChange,
  ModifyFileInput,
  ProjectConstraints,
} from "../types/index.js";

export class TeamLeadAgent {
  private coder: CoderAgent;
  private tester: TesterAgent;
  private workspace: WorkspaceTool;
  private cmd: CommandTool;
  private context: SharedContext;
  private messageBus: MessageBus;
  private maxRetries: number;

  constructor(
    coderLLM: LLMProvider,
    testerLLM: LLMProvider,
    systemConfig: SystemConfig,
    workspace: WorkspaceTool,
    cmd: CommandTool,
    context: SharedContext,
    messageBus: MessageBus,
    maxRetries = 3,
  ) {
    this.workspace = workspace;
    this.cmd = cmd;
    this.context = context;
    this.messageBus = messageBus;
    this.maxRetries = maxRetries;

    this.coder = new CoderAgent(coderLLM, systemConfig.coder.systemPrompt, this.workspace, context, messageBus);

    this.tester = new TesterAgent(
      testerLLM,
      systemConfig.tester.systemPrompt,
      this.workspace,
      this.cmd,
      context,
      messageBus,
    );
  }

  /**
   * Новый основной метод.
   * Принимает не разрозненные строки, а полноценную задачу из Architect plan.
   */
  async developFile(input: DevelopFileInput): Promise<FileResult> {
    const { file, plan, requirements } = input;

    console.log(`👷‍♂️ TeamLead: разработка ${file.name} [${file.taskType}]`);

    await this.workspace.markFileStatus(file.name, "in_progress");

    const lessons: string[] = [];
    let lastCode = "";
    let lastTestReport: FileTestReport | undefined;
    let lastError = "";

    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      console.log(`  🔄 Попытка ${attempt}/${this.maxRetries}`);

      await this.workspace.updateFile(file.name, {
        attempts: attempt,
        status: "in_progress",
      });

      const prompt =
        attempt === 1
          ? this.buildInitialPrompt({ file, plan, requirements })
          : this.buildFixPrompt({
              file,
              plan,
              requirements,
              previousCode: lastCode,
              testReport: lastTestReport,
              error: lastError,
            });

      const coderResult = await this.coder.execute(prompt, file);

      if (!coderResult.success) {
        lastError = coderResult.error;

        console.error(`  ❌ CoderAgent ошибка: ${lastError}`);

        await this.workspace.saveReport(
          `develop-${this.safeName(file.name)}-attempt-${attempt}-coder-error.md`,
          lastError,
        );

        continue;
      }

      lastCode = coderResult.data.code;

      console.log(`  🔍 Тестирование ${file.name}...`);

      const testResult = await this.tester.execute({
        fileName: file.name,
        code: lastCode,
        taskType: file.taskType,
        fileDescription: file.description,
        projectRequirements: requirements,
        constraints: plan.constraints,
      });

      if (!testResult.success) {
        lastError = testResult.error;

        console.error(`  ❌ TesterAgent ошибка: ${lastError}`);

        await this.workspace.saveReport(
          `develop-${this.safeName(file.name)}-attempt-${attempt}-tester-error.md`,
          lastError,
        );

        continue;
      }

      lastTestReport = testResult.data;

      await this.workspace.saveReport(
        `develop-${this.safeName(file.name)}-attempt-${attempt}.md`,
        lastTestReport.report,
      );

      await this.workspace.updateFile(file.name, {
        lastReportFile: lastTestReport.reportFile,
      });

      if (!lastTestReport.hasCriticalErrors) {
        const savedPath = await this.workspace.saveCode(file.name, lastCode);

        this.context.addFile(file.name, lastCode);

        await this.workspace.markFileStatus(file.name, "created", {
          attempts: attempt,
          error: undefined,
        });

        this.messageBus.send("TeamLeadAgent", "ProjectManager", "response", {
          type: "file_created",
          fileName: file.name,
          path: savedPath,
        });

        console.log(`  ✅ ${file.name} принят и сохранен`);

        return {
          success: true,
          fileName: file.name,
          path: savedPath,
          content: lastCode,
          attempts: attempt,
          testReport: lastTestReport,
          lessons,
        };
      }

      lastError = lastTestReport.criticalErrors.join("; ");

      lessons.push(`${file.name} (попытка ${attempt}): ${lastTestReport.criticalErrors.join("; ").slice(0, 250)}`);

      console.log(`  ⚠️ Найдены критические ошибки:`);
      for (const issue of lastTestReport.criticalErrors) {
        console.log(`     - ${issue}`);
      }
    }

    /**
     * Важно: даже проваленный файл сохраняем как черновик,
     * но в manifest помечаем failed.
     */
    if (lastCode) {
      const savedPath = await this.workspace.saveCode(file.name, lastCode);

      await this.workspace.markFileStatus(file.name, "failed", {
        attempts: this.maxRetries,
        error: lastError || "Не удалось пройти тестирование",
        lastReportFile: lastTestReport?.reportFile,
      });

      return {
        success: false,
        fileName: file.name,
        path: savedPath,
        content: lastCode,
        attempts: this.maxRetries,
        testReport: lastTestReport,
        error: `Не удалось создать ${file.name} после ${this.maxRetries} попыток. Последняя версия сохранена как failed.`,
        lessons,
      };
    }

    await this.workspace.markFileStatus(file.name, "failed", {
      attempts: this.maxRetries,
      error: lastError || "Coder не вернул код",
    });

    return {
      success: false,
      fileName: file.name,
      attempts: this.maxRetries,
      error: `Не удалось создать ${file.name}: ${lastError || "Coder не вернул код"}`,
      lessons: [],
    };
  }

  async modifyFile(input: ModifyFileInput): Promise<FileResult & { backupPath?: string | null }> {
    const { change, constraints, projectRequirements, changeRequest } = input;

    console.log(`🔧 TeamLead: доработка ${change.name} [${change.action}]`);

    let currentCode = "";
    if (change.action === "modify") {
      currentCode = await this.workspace.readCode(change.name);
      this.context.addFile(change.name, currentCode);
    }

    // Для create регистрируем файл в манифесте, если его там ещё нет
    const manifest = await this.workspace.readManifest();
    if (manifest && !manifest.files[change.name]) {
      manifest.files[change.name] = {
        name: change.name,
        description: change.instruction,
        taskType: change.taskType,
        dependsOn: change.dependsOn ?? [],
        status: "planned",
        attempts: 0,
      };
      await this.workspace.writeManifest(manifest);
    }

    await this.workspace.markFileStatus(change.name, "in_progress");

    const file: ProjectFile = {
      name: change.name,
      description: change.instruction,
      taskType: change.taskType,
      dependsOn: change.dependsOn,
      priority: change.priority,
    };

    const lessons: string[] = [];
    let lastCode = "";
    let lastTestReport: FileTestReport | undefined;
    let lastError = "";

    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      console.log(`  🔄 Попытка ${attempt}/${this.maxRetries}`);
      await this.workspace.updateFile(change.name, { attempts: attempt, status: "in_progress" });

      const prompt = this.buildRefinePrompt({
        file,
        currentCode,
        constraints,
        projectRequirements,
        changeRequest,
        previousCode: attempt > 1 ? lastCode : undefined,
        testReport: lastTestReport,
        error: lastError,
      });

      const coderResult = await this.coder.execute(prompt, file);
      if (!coderResult.success) {
        lastError = coderResult.error;
        console.error(`  ❌ CoderAgent ошибка: ${lastError}`);
        continue;
      }

      lastCode = coderResult.data.code;

      const testResult = await this.tester.execute({
        fileName: change.name,
        code: lastCode,
        taskType: change.taskType,
        fileDescription: `${change.instruction}\n(доработка: ${changeRequest})`,
        projectRequirements: `${projectRequirements}\n\nТЕКУЩАЯ ДОРАБОТКА: ${changeRequest}`,
        constraints,
      });

      if (!testResult.success) {
        lastError = testResult.error;
        continue;
      }

      lastTestReport = testResult.data;
      await this.workspace.saveReport(
        `refine-${this.safeName(change.name)}-attempt-${attempt}.md`,
        lastTestReport.report,
      );

      if (!lastTestReport.hasCriticalErrors) {
        // Бэкап ПЕРЕД записью — только один раз, до первой успешной перезаписи
        const backupPath = await this.backupOnce(change.name);

        const savedPath = await this.workspace.saveCode(change.name, lastCode);
        this.context.addFile(change.name, lastCode);

        await this.workspace.markFileStatus(change.name, "modified", {
          attempts: attempt,
          error: undefined,
          lastReportFile: lastTestReport.reportFile,
        });

        this.messageBus.send("TeamLeadAgent", "ProjectManager", "response", {
          type: "file_modified",
          fileName: change.name,
          path: savedPath,
        });

        console.log(`  ✅ ${change.name} доработан и сохранен`);

        return {
          success: true,
          fileName: change.name,
          path: savedPath,
          content: lastCode,
          attempts: attempt,
          testReport: lastTestReport,
          lessons,
          backupPath,
        };
      }

      lastError = lastTestReport.criticalErrors.join("; ");
      lessons.push(`${change.name} (попытка ${attempt}): ${lastError.slice(0, 250)}`);
      console.log(`  ⚠️ Критические ошибки: ${lastError}`);
    }

    // Провал: НЕ перезаписываем рабочий файл черновиком (в отличие от developFile).
    // Возвращаем исходный статус, чтобы проект остался рабочим.
    await this.workspace.markFileStatus(change.name, change.action === "modify" ? "created" : "failed", {
      error: lastError || "Не удалось пройти тестирование",
      lastReportFile: lastTestReport?.reportFile,
    });

    return {
      success: false,
      fileName: change.name,
      attempts: this.maxRetries,
      testReport: lastTestReport,
      error: `Не удалось доработать ${change.name}: ${lastError || "Coder не вернул код"}`,
      lessons,
    };
  }

  /**
   * Интеграция теперь не переписывает всё подряд через LLM.
   * Сначала делаем дешевые детерминированные проверки.
   */
  async integrateFiles(files: { name: string; content: string }[]): Promise<void> {
    console.log(`\n🔗 TeamLead: фаза интеграции...`);

    const importedFiles = new Set<string>();
    for (const file of files) {
      if (!file.name.endsWith(".js")) continue;
      const imports = file.content.matchAll(/from\s+["']\.\/([^"']+)["']/g);
      for (const match of imports) {
        importedFiles.add(match[1]);
      }
    }

    const htmlFile = files.find((f) => f.name === "index.html");

    if (!htmlFile) {
      console.log("  ℹ️ Нет index.html, пропускаю browser-интеграцию");
      return;
    }

    let html = htmlFile.content;

    const existingFileNames = new Set(files.map((f) => f.name));

    html = html.replace(/<script[^>]*src=["']([^"']+)["'][^>]*><\/script>/gi, (match, src) => {
      const fileName = src.replace(/^\.\//, "").split("?")[0]; // убираем ./ и query params
      if (!existingFileNames.has(fileName)) {
        console.log(`  🗑️ Удалена ссылка на несуществующий JS: ${fileName}`);
        return "";
      }
      return match;
    });

    html = html.replace(/<link[^>]*href=["']([^"']+\.css)["'][^>]*\/?>/gi, (match, href) => {
      const fileName = href.replace(/^\.\//, "").split("?")[0];
      if (!existingFileNames.has(fileName)) {
        console.log(`  🗑️ Удалена ссылка на несуществующий CSS: ${fileName}`);
        return "";
      }
      return match;
    });

    const cssFiles = files.filter((f) => f.name.endsWith(".css")).map((f) => f.name);

    const jsFiles = files.filter((f) => f.name.endsWith(".js")).map((f) => f.name);

    for (const cssFile of cssFiles) {
      if (!html.includes(cssFile)) {
        const link = `<link rel="stylesheet" href="${cssFile}">`;

        if (html.includes("</head>")) {
          html = html.replace("</head>", `  ${link}\n</head>`);
        } else {
          html += `\n${link}`;
        }

        console.log(`  🔧 Подключил CSS: ${cssFile}`);
      }
    }

    for (const jsFile of jsFiles) {
      if (importedFiles.has(jsFile)) {
        console.log(`  ⏭️ Пропуск ${jsFile} (импортируется другим модулем)`);
        continue;
      }

      if (!html.includes(jsFile)) {
        const usesModules = this.looksLikeEsmProject(files);
        const script = usesModules
          ? `<script type="module" src="${jsFile}"></script>`
          : `<script src="${jsFile}"></script>`;

        if (html.includes("</body>")) {
          html = html.replace("</body>", `  ${script}\n</body>`);
        } else {
          html += `\n${script}`;
        }

        console.log(`  🔧 Подключил JS: ${jsFile}`);
      }
    }

    if (html !== htmlFile.content) {
      htmlFile.content = html;
      this.context.addFile(htmlFile.name, html);
      await this.workspace.saveCode(htmlFile.name, html);
    }

    console.log(`  ✅ Интеграция завершена`);
  }

  private buildInitialPrompt(input: { file: ProjectFile; plan: ProjectPlan; requirements: string }): string {
    const { file, plan, requirements } = input;
    const lessons = this.getLessonsBlock(file.taskType);

    return `
      Создай файл: ${file.name}

      ТИП ФАЙЛА:
      ${file.taskType}

      ТИП ПРОЕКТА:
      ${plan.taskType}

      ОПИСАНИЕ ЗАДАЧИ:
      ${file.description || plan.summary || requirements}

      ОГРАНИЧЕНИЯ ПРОЕКТА:
      ${JSON.stringify(plan.constraints, null, 2)}

      ЗАВИСИМОСТИ ФАЙЛА:
      ${file.dependsOn?.length ? file.dependsOn.join(", ") : "нет"}

      СПЕЦИФИЧЕСКИЕ ПРАВИЛА:
      ${this.rulesForFile(file, plan)}
      ${lessons}

      Верни полный код файла ${file.name}.
      `;
  }

  private buildFixPrompt(input: {
    file: ProjectFile;
    plan: ProjectPlan;
    requirements: string;
    previousCode: string;
    testReport?: FileTestReport;
    error: string;
  }): string {
    const { file, plan, requirements, previousCode, testReport, error } = input;
    const lessons = this.getLessonsBlock(file.taskType);

    return `
      Исправь файл: ${file.name}

      ТИП ФАЙЛА:
      ${file.taskType}

      ОПИСАНИЕ:
      ${file.description}

      ОБЩЕЕ ТЗ:
      ${requirements}

      ОГРАНИЧЕНИЯ:
      ${JSON.stringify(plan.constraints, null, 2)}

      ТЕКУЩИЙ КОД:
      \`\`\`
      ${previousCode}
      \`\`\`

      ОТЧЕТ ТЕСТИРОВЩИКА:
      ${testReport?.report ?? error}

      КРИТИЧЕСКИЕ ОШИБКИ, КОТОРЫЕ НУЖНО ИСПРАВИТЬ:
      ${testReport?.criticalErrors?.length ? testReport.criticalErrors.map((x) => `- ${x}`).join("\n") : error}

      ТРЕБОВАНИЯ К ИСПРАВЛЕНИЮ:
      1. Исправь все критические ошибки.
      2. Сохрани совместимость с уже созданными файлами.
      3. Не меняй имя файла.
      4. Не удаляй нужную функциональность.
      5. Верни полный обновленный код файла.
      ${lessons}
      `;
  }

  private rulesForFile(file: ProjectFile, plan: ProjectPlan): string {
    const common = `
      - Не используй заглушки вместо реализации.
      - Не создавай ссылки на несуществующие файлы.
      - Учитывай ограничения runtime/moduleSystem.
      `;

    switch (file.taskType) {
      case "html":
        return `
          ${common}
          - Пиши полный HTML-документ.
          - Все теги должны быть корректно закрыты.
          - Подключи CSS/JS файлы из плана, если они нужны.
          - Если JS использует import/export, подключай через <script type="module">.
          `;

      case "css":
        return `
          ${common}
          - Используй классы и ID, которые есть или будут в index.html.
          - Делай адаптивную верстку.
          - Не добавляй стили для несуществующих элементов без необходимости.
          `;

      case "javascript":
        return `
          ${common}
          - Для browser runtime не используй Node.js API.
          - Проверяй существование DOM-элементов.
          - Для fetch добавь обработку ошибок и loading/empty/error состояния, если это UI.
          - Если используешь import/export, убедись, что это совместимо с moduleSystem проекта.
          `;

      case "json":
        return `
          ${common}
          - Верни валидный JSON.
          - Без комментариев.
          - Без trailing commas.
          `;

      case "markdown":
        return `
          ${common}
          - README должен соответствовать реальному проекту.
          - Не пиши npm install, если проект browser-only и не имеет package.json.
          `;

      default:
        return common;
    }
  }

  private looksLikeEsmProject(files: { name: string; content: string }[]): boolean {
    return files.some((file) => {
      if (!file.name.endsWith(".js")) return false;
      return /\bimport\s.+from\s+["']/.test(file.content) || /\bexport\s+/.test(file.content);
    });
  }

  private safeName(fileName: string): string {
    return fileName.replace(/[^\w.-]/g, "_");
  }

  /**
   * Уроки прошлых прогонов, положенные ProjectManager'ом в SharedContext.
   * Возвращает готовый блок для промпта или пустую строку.
   */
  private getLessonsBlock(fileTaskType?: string): string {
    const raw = this.context.getMetadata("lessons");
    if (typeof raw !== "string" || !raw.trim()) return "";

    if (fileTaskType) {
      const lines = raw.split("\n").filter((line) => {
        const lower = line.toLowerCase();

        // Пропускаем заголовки секций
        if (lower.includes("проверенная структура") || lower.includes("ошибки, которых нужно избегать")) {
          return true;
        }

        // Показываем только ошибки текущего типа файла
        return lower.includes(`${fileTaskType.toLowerCase()}:`) || lower.includes(`(${fileTaskType.toLowerCase()} `);
      });

      if (lines.length <= 1) return ""; // Только заголовок без содержимого

      return `\n📚 РЕЛЕВАНТНЫЕ УРОКИ (${fileTaskType}):\n${lines.join("\n")}`;
    }

    return `\nУРОКИ ИЗ ПРОШЛЫХ ПРОГОНОВ:\n${raw}`;
  }

  /** Бэкапим один раз за вызов modifyFile (чтобы ретраи не перезатёрли оригинал) */
  private refineBackupCache = new Map<string, string | null>();

  private async backupOnce(fileName: string): Promise<string | null> {
    if (this.refineBackupCache.has(fileName)) return this.refineBackupCache.get(fileName)!;
    const refinementId = this.context.getMetadata("refinementId") ?? `refine-${Date.now()}`;
    const backupPath = await this.workspace.backupFile(fileName, String(refinementId));
    this.refineBackupCache.set(fileName, backupPath);
    return backupPath;
  }

  private buildRefinePrompt(input: {
    file: ProjectFile;
    currentCode: string;
    constraints: ProjectConstraints;
    projectRequirements: string;
    changeRequest: string;
    previousCode?: string;
    testReport?: FileTestReport;
    error?: string;
  }): string {
    const { file, currentCode, constraints, projectRequirements, changeRequest } = input;
    const codeToEdit = input.previousCode ?? currentCode;
    const lessons = this.getLessonsBlock(file.taskType);

    const fixBlock = input.previousCode
      ? `
ПРЕДЫДУЩАЯ ВЕРСИЯ НЕ ПРОШЛА ПРОВЕРКУ. Исправь ошибки:
${input.testReport?.criticalErrors?.map((x) => `- ${x}`).join("\n") || input.error}
`
      : "";

    return `
Доработай существующий файл: ${file.name}

ТИП ФАЙЛА: ${file.taskType}

ИСХОДНОЕ ТЗ ПРОЕКТА:
${projectRequirements}

ЗАПРОС НА ДОРАБОТКУ:
${changeRequest}

ЧТО ИЗМЕНИТЬ В ЭТОМ ФАЙЛЕ:
${file.description}

ОГРАНИЧЕНИЯ:
${JSON.stringify(constraints, null, 2)}

ТЕКУЩИЙ КОД ФАЙЛА:
\`\`\`
${codeToEdit}
\`\`\`
${fixBlock}
ТРЕБОВАНИЯ (КРИТИЧЕСКИ ВАЖНО):
1. Это ТОЧЕЧНАЯ правка, а не переписывание. Сохрани весь существующий код, который не относится к задаче.
2. Сохрани существующие имена функций, переменных, ID, классы и публичный API файла.
3. Не удаляй работающую функциональность.
4. Не меняй moduleSystem проекта и способ подключения файла.
5. Верни ПОЛНЫЙ обновленный код файла ${file.name}, а не фрагмент.
${lessons}
`;
  }
}
