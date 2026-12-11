import path from "path";
import { ArchitectAgent } from "../agents/architect-agent.js";
import { TeamLeadAgent } from "../agents/team-lead-agent.js";
import { IntegrationTesterAgent } from "../agents/integration-tester-agent.js";
import { RefinePlannerAgent } from "../agents/refine-planner-agent.js";
import { WorkspaceTool } from "../tools/workspace-tool.js";
import { CommandTool } from "../tools/command-tool.js";
import { BrowserTestTool } from "../tools/browser-test-tool.js";
import { GitTool } from "../tools/git-tool.js";
import type { ProjectFile, ProjectResult, SystemConfig, ChangePlan, RefinementEntry } from "../types/index.js";
import { LLMProviderFactory } from "./llm-provider.js";
import { SharedContext } from "./shared-context.js";
import { MessageBus } from "./message-bus.js";
import { MemoryBank } from "./memory-bank.js";

export class ProjectManager {
  private architect: ArchitectAgent;
  private config: SystemConfig;
  private context: SharedContext;
  private messageBus: MessageBus;
  private verbose: boolean;
  private memory: MemoryBank;

  constructor(config: SystemConfig, verbose = false) {
    this.config = config;
    this.context = new SharedContext();
    this.messageBus = new MessageBus();
    this.verbose = verbose;
    this.memory = new MemoryBank();

    this.architect = new ArchitectAgent(
      LLMProviderFactory.create(config.architect.llmConfig),
      config.architect.systemPrompt,
      this.context,
      this.messageBus,
    );
  }

  async startProject(requirements: string): Promise<ProjectResult> {
    console.log(`📢 Manager: Получен заказ.`);

    this.context.clear();

    await this.memory.load();

    const insights = this.memory.getInsights(requirements) + this.memory.getCrossInsights(requirements);

    if (insights.trim()) {
      console.log(`🧠 [Memory] Использую накопленный опыт...`);
    }

    const planRes = await this.architect.execute(requirements, insights);

    if (!planRes.success) {
      return {
        success: false,
        error: planRes.error,
      };
    }

    const plan = planRes.data;

    const typeInsights = this.memory.getInsightsByType(plan.taskType);
    if (typeInsights) {
      this.context.setMetadata("lessons", typeInsights);
    }

    const workspace = new WorkspaceTool("./workspace", plan.projectName);
    await workspace.initManifest(plan, requirements, "fresh");

    const cmd = new CommandTool(
      workspace.getWorkspacePath(),
      path.join(workspace.getWorkspacePath(), ".agent", "logs"),
    );

    console.log(`📐 Architect: ТЗ готов.`);
    console.log(`📁 Рабочая папка: ${workspace.getWorkspacePath()}`);
    console.log(`🧾 Manifest: ${workspace.getManifestPath()}`);

    const teamLead = new TeamLeadAgent(
      LLMProviderFactory.create(this.config.coder.llmConfig),
      LLMProviderFactory.create(this.config.tester.llmConfig),
      this.config,
      workspace,
      cmd,
      this.context,
      this.messageBus,
    );

    const sortedFiles = this.sortFilesByDependencies(plan.files);

    const createdFiles: string[] = [];
    const failedFiles: string[] = [];
    const allLessons: string[] = [];

    for (const file of sortedFiles) {
      console.log(`\n📄 Разработка файла: ${file.name}`);

      const devRes = await teamLead.developFile({ file, plan, requirements });

      allLessons.push(...(devRes.lessons ?? []));

      if (devRes.success) {
        createdFiles.push(file.name);
      } else {
        failedFiles.push(file.name);
        allLessons.push(`${file.name}: ${devRes.error}`);
        console.error(`⚠️ Не удалось создать файл: ${file.name}`);
        console.error(`   Ошибка: ${devRes.error}`);
      }
    }

    const finalFiles = await this.collectCreatedFiles(workspace, createdFiles);

    if (finalFiles.length > 0) {
      await teamLead.integrateFiles(finalFiles);
    }

    console.log("\n🧪 ProjectManager: запуск интеграционного тестирования...");

    const logsDir = path.join(workspace.getWorkspacePath(), ".agent", "logs");

    if (failedFiles.length > 0) {
      console.warn("⚠️ Пропускаю smoke test, так как есть критические ошибки в файлах.");
    } else {
      const browserTest = new BrowserTestTool(workspace.getWorkspacePath(), logsDir);
      const integrationTester = new IntegrationTesterAgent(
        LLMProviderFactory.create(this.config.tester.llmConfig),
        this.config.tester.systemPrompt, // Можно создать отдельный промпт для integration tester
        workspace,
        browserTest,
        this.context,
        this.messageBus,
      );

      const smokeResult = await integrationTester.execute({
        projectName: plan.projectName,
        requirements,
      });

      if (smokeResult.success && smokeResult.data) {
        if (smokeResult.data.passed) {
          console.log("✅ Smoke test пройден успешно!");
        } else {
          console.warn("⚠️ Smoke test не прошёл, но проект сохранён");
          console.warn(`   Ошибок: ${smokeResult.data.totalErrors}`);
          console.warn(`   Отчёт: ${smokeResult.data.summary}`);

          // Добавляем информацию о smoke test в lessons для будущих прогонов
          if (smokeResult.data.criticalErrors.length > 0) {
            const lesson = `Smoke test errors in ${plan.projectName}: ${smokeResult.data.criticalErrors.slice(0, 3).join("; ")}`;
            this.context.setMetadata("lessons", lesson);
          }
        }
      } else {
        console.error("❌ Ошибка при выполнении smoke test:", smokeResult.error);
      }
    }

    const manifest = await workspace.readManifest();

    const success = failedFiles.length === 0 && createdFiles.length > 0;

    await this.saveToMemory({
      taskType: plan.taskType,
      files: createdFiles,
      success,
      lessons: allLessons,
    });

    if (success) {
      console.log("\n📦 ProjectManager: инициализация git репозитория...");
      const git = new GitTool(workspace, logsDir);
      const initResult = await git.init();

      if (initResult.success) {
        // Обновляем манифест - отмечаем что git инициализирован
        if (manifest) {
          manifest.git = { enabled: true, initialized: true };
          await workspace.writeManifest(manifest);
        }

        // Создаем первый коммит
        const commitMessage = `Initial commit: ${plan.projectName} (${plan.taskType})`;
        const commitResult = await git.commit(commitMessage);

        if (commitResult.success) {
          console.log(`✅ Git: создан начальный коммит`);
        } else {
          console.warn(`⚠️ Git: не удалось создать коммит: ${commitResult.stderr}`);
        }
      } else {
        console.warn(`⚠️ Git: не удалось инициализировать репозиторий: ${initResult.stderr}`);
      }
    }

    console.log(`\n📊 Статистика:`);
    console.log(`   Создано файлов: ${createdFiles.length}`);
    console.log(`   Провалено файлов: ${failedFiles.length}`);
    console.log(`   Сообщений между агентами: ${this.messageBus.getMessagesFor("").length}`);

    if (!success) {
      return {
        success: false,
        path: workspace.getWorkspacePath(),
        manifestPath: workspace.getManifestPath(),
        createdFiles,
        failedFiles,
        error: `Проект собран частично. Failed: ${failedFiles.join(", ")}`,
      };
    }

    return {
      success: true,
      path: workspace.getWorkspacePath(),
      manifestPath: workspace.getManifestPath(),
      createdFiles,
      failedFiles,
    };
  }

  async refineProject(projectDir: string, changeRequest: string): Promise<ProjectResult> {
    console.log(`📢 Manager: доработка проекта ${projectDir}`);

    this.context.clear();
    await this.memory.load();

    // 1. Резолвим workspace и читаем манифест — он источник истины
    const resolved = path.resolve(projectDir);
    const workspace = new WorkspaceTool(path.dirname(resolved), path.basename(resolved));

    const manifest = await workspace.readManifest();
    if (!manifest) {
      return {
        success: false,
        error: `Не найден manifest.json в ${resolved}. Дорабатывать можно только проекты, созданные через "new".`,
      };
    }

    // 2. Загружаем ВСЕ существующие файлы в контекст (кодеру и тестеру нужен полный проект)
    const fileNames = await workspace.listProjectFiles();
    for (const name of fileNames) {
      this.context.addFile(name, await workspace.readCode(name));
    }

    const typeInsights = this.memory.getInsightsByType(manifest.taskType);
    if (typeInsights) this.context.setMetadata("lessons", typeInsights);

    const refinementId = `refine-${Date.now()}`;
    this.context.setMetadata("refinementId", refinementId);

    // 3. Планируем точечные изменения
    const planner = new RefinePlannerAgent(
      LLMProviderFactory.create(this.config.architect.llmConfig),
      this.config.architect.systemPrompt,
      this.context,
      this.messageBus,
    );

    const planRes = await planner.execute({
      changeRequest,
      originalRequirements: manifest.requirements,
      existingFiles: Object.values(manifest.files),
      projectContext: await workspace.getProjectContext(),
    });

    if (!planRes.success) return { success: false, error: planRes.error };
    const changePlan = planRes.data;

    await workspace.saveJsonReport(`${refinementId}-change-plan.json`, changePlan);

    // 4. Применяем изменения через TeamLead.modifyFile
    const cmd = new CommandTool(
      workspace.getWorkspacePath(),
      path.join(workspace.getWorkspacePath(), ".agent", "logs"),
    );

    const teamLead = new TeamLeadAgent(
      LLMProviderFactory.create(this.config.coder.llmConfig),
      LLMProviderFactory.create(this.config.tester.llmConfig),
      this.config,
      workspace,
      cmd,
      this.context,
      this.messageBus,
    );

    const changedFiles: string[] = [];
    const failedFiles: string[] = [];
    const backups: Record<string, string> = {};
    const allLessons: string[] = [];

    const sortedChanges = this.sortChangesByDependencies(changePlan);

    for (const change of sortedChanges) {
      const res = await teamLead.modifyFile({
        change,
        constraints: manifest.constraints,
        projectRequirements: manifest.requirements,
        changeRequest,
      });

      allLessons.push(...(res.lessons ?? []));

      if (res.success) {
        changedFiles.push(change.name);
        if (res.backupPath) backups[change.name] = res.backupPath;
      } else {
        failedFiles.push(change.name);
        allLessons.push(`${change.name}: ${res.error}`);
      }
    }

    // 5. Интеграция + smoke test
    let smokePassed = false;
    let smokeError = "";

    const logsDir = path.join(workspace.getWorkspacePath(), ".agent", "logs");

    if (failedFiles.length > 0) {
      console.warn("⚠️ Пропускаю smoke test, так как есть критические ошибки в файлах.");
    } else {
      const allFiles = await this.collectCreatedFiles(workspace, await workspace.listProjectFiles());
      await teamLead.integrateFiles(allFiles);

      const browserTest = new BrowserTestTool(workspace.getWorkspacePath(), logsDir);
      const integrationTester = new IntegrationTesterAgent(
        LLMProviderFactory.create(this.config.tester.llmConfig),
        this.config.tester.systemPrompt,
        workspace,
        browserTest,
        this.context,
        this.messageBus,
      );

      const smokeResult = await integrationTester.execute({
        projectName: manifest.projectName,
        requirements: `${manifest.requirements}\n\nДОРАБОТКА: ${changeRequest}`,
      });

      if (smokeResult.success && smokeResult.data) {
        smokePassed = smokeResult.data.passed;
        if (!smokePassed) {
          smokeError = smokeResult.data.criticalErrors.slice(0, 3).join("; ");
          allLessons.push(`Refine smoke errors: ${smokeError}`);
        }
      } else {
        smokeError = smokeResult.error ?? "Smoke test не выполнился";
      }
    }

    const success = failedFiles.length === 0 && changedFiles.length > 0 && smokePassed;

    const git = new GitTool(workspace, logsDir);

    if (!git.isInitialized()) {
      console.log("ℹ️ Git: пытаюсь инициализировать репозиторий...");
      await git.init();
    }

    // 6. Откат при провале — проект не оставляем сломанным
    let rolledBack = false;
    if (!success && changedFiles.length > 0) {
      console.warn("↩️ Доработка не прошла проверки. Откатываю изменённые файлы из бэкапов...");
      for (const change of sortedChanges) {
        if (!changedFiles.includes(change.name)) continue;
        const backup = backups[change.name];
        if (backup) {
          await workspace.restoreFromBackup(backup, change.name);
          await workspace.markFileStatus(change.name, "created", { error: undefined });
        } else {
          // файл был создан в этой доработке — удаляем
          await workspace.deleteProjectFile(change.name);
          await workspace.markFileStatus(change.name, "failed", { error: smokeError || "rolled back" });
        }
      }

      if (git.isInitialized()) {
        console.log("🔄 Git: откатываю последний коммит...");
        const rollbackResult = await git.rollbackLast();
        if (rollbackResult.success) {
          console.log("✅ Git: коммит откачен");
        } else {
          console.warn(`⚠️ Git: не удалось откатить коммит: ${rollbackResult.stderr}`);
        }
      }

      rolledBack = true;
      console.warn("✅ Откат завершён, проект в исходном состоянии");
    }

    // 7. История правок в манифесте
    const entry: RefinementEntry = {
      id: refinementId,
      timestamp: new Date().toISOString(),
      request: changeRequest,
      summary: changePlan.summary,
      files: changedFiles,
      backups,
      success,
      rolledBack,
      error: success ? undefined : smokeError || `Failed: ${failedFiles.join(", ")}`,
    };
    await workspace.appendRefinement(entry);

    await this.saveToMemory({
      taskType: manifest.taskType,
      files: changedFiles,
      success,
      lessons: allLessons,
    });

    if (success && changedFiles.length > 0 && git.isInitialized()) {
      console.log("\n📦 Git: создаю коммит изменений...");
      const commitMessage = `Refine: ${changeRequest.substring(0, 100)}${changeRequest.length > 100 ? "..." : ""}`;
      const commitResult = await git.commit(commitMessage);

      if (commitResult.success) {
        console.log(`✅ Git: создан коммит доработки`);
      } else {
        console.warn(`⚠️ Git: не удалось создать коммит: ${commitResult.stderr}`);
      }
    }

    if (!success) {
      return {
        success: false,
        path: workspace.getWorkspacePath(),
        manifestPath: workspace.getManifestPath(),
        createdFiles: changedFiles,
        failedFiles,
        error: rolledBack
          ? `Доработка не прошла проверки (${entry.error}). Изменения откачены.`
          : `Доработка провалена: ${entry.error}`,
      };
    }

    console.log(`\n✅ Доработка принята: ${changedFiles.join(", ")}`);
    return {
      success: true,
      path: workspace.getWorkspacePath(),
      manifestPath: workspace.getManifestPath(),
      createdFiles: changedFiles,
      failedFiles: [],
    };
  }

  private sortFilesByDependencies(files: ProjectFile[]): ProjectFile[] {
    const byName = new Map(files.map((file) => [file.name, file]));
    const result: ProjectFile[] = [];
    const visiting = new Set<string>();
    const visited = new Set<string>();

    const visit = (file: ProjectFile): void => {
      if (visited.has(file.name)) return;

      if (visiting.has(file.name)) {
        throw new Error(`Циклическая зависимость файлов: ${file.name}`);
      }

      visiting.add(file.name);

      for (const dep of file.dependsOn ?? []) {
        const depFile = byName.get(dep);
        if (depFile) visit(depFile);
      }

      visiting.delete(file.name);
      visited.add(file.name);
      result.push(file);
    };

    const sortedByPriority = [...files].sort((a, b) => {
      const pa = a.priority ?? 100;
      const pb = b.priority ?? 100;
      return pa - pb;
    });

    for (const file of sortedByPriority) {
      visit(file);
    }

    return result;
  }

  private async collectCreatedFiles(
    workspace: WorkspaceTool,
    createdFiles: string[],
  ): Promise<{ name: string; content: string }[]> {
    const result: { name: string; content: string }[] = [];

    for (const fileName of createdFiles) {
      const content = await workspace.readCode(fileName);
      result.push({ name: fileName, content });
    }

    return result;
  }

  private async saveToMemory(input: {
    taskType: string;
    files: string[];
    success: boolean;
    lessons: string[];
  }): Promise<void> {
    await this.memory.save({
      id: Date.now().toString(),
      taskType: input.taskType,
      success: input.success,
      lessons: input.lessons,
      bestStructure: input.files,
      timestamp: Date.now(),
    });
  }

  private sortChangesByDependencies(plan: ChangePlan): ChangePlan["changes"] {
    const byName = new Map(plan.changes.map((c) => [c.name, c]));
    const result: ChangePlan["changes"] = [];
    const visiting = new Set<string>();
    const visited = new Set<string>();

    const visit = (c: ChangePlan["changes"][number]): void => {
      if (visited.has(c.name)) return;
      if (visiting.has(c.name)) throw new Error(`Циклическая зависимость: ${c.name}`);
      visiting.add(c.name);
      for (const dep of c.dependsOn ?? []) {
        const depChange = byName.get(dep);
        if (depChange) visit(depChange); // зависимости вне плана уже существуют — пропускаем
      }
      visiting.delete(c.name);
      visited.add(c.name);
      result.push(c);
    };

    [...plan.changes].sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100)).forEach(visit);

    return result;
  }
}
