import path from "path";
import { ArchitectAgent } from "../agents/architect-agent.js";
import { TeamLeadAgent } from "../agents/team-lead-agent.js";
import { IntegrationTesterAgent } from "../agents/integration-tester-agent.js";
import { WorkspaceTool } from "../tools/workspace-tool.js";
import { CommandTool } from "../tools/command-tool.js";
import { BrowserTestTool } from "../tools/browser-test-tool.js";
import type { ProjectFile, ProjectPlan, ProjectResult, SystemConfig } from "../types/index.js";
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
      3,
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
    const browserTest = new BrowserTestTool(workspace.getWorkspacePath(), logsDir);

    const integrationTester = new IntegrationTesterAgent(
      LLMProviderFactory.create(this.config.tester.llmConfig),
      this.config.tester.systemPrompt, // Можно создать отдельный промпт для integration tester
      workspace,
      browserTest,
      this.context,
      this.messageBus,
    );

    // const smokeResult = await integrationTester.execute({
    //   projectName: plan.projectName,
    //   requirements,
    // });

    // if (smokeResult.success && smokeResult.data) {
    //   if (smokeResult.data.passed) {
    //     console.log("✅ Smoke test пройден успешно!");
    //   } else {
    //     console.warn("⚠️ Smoke test не прошёл, но проект сохранён");
    //     console.warn(`   Ошибок: ${smokeResult.data.totalErrors}`);
    //     console.warn(`   Отчёт: ${smokeResult.data.summary}`);

    //     // Добавляем информацию о smoke test в lessons для будущих прогонов
    //     if (smokeResult.data.criticalErrors.length > 0) {
    //       const lesson = `Smoke test errors in ${plan.projectName}: ${smokeResult.data.criticalErrors.slice(0, 3).join("; ")}`;
    //       this.context.setMetadata("lessons", lesson);
    //     }
    //   }
    // } else {
    //   console.error("❌ Ошибка при выполнении smoke test:", smokeResult.error);
    // }

    const manifest = await workspace.readManifest();

    const success = failedFiles.length === 0 && createdFiles.length > 0;

    await this.saveToMemory({
      taskType: plan.taskType,
      files: createdFiles,
      success,
      lessons: allLessons,
    });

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
}
