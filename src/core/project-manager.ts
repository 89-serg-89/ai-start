import { ArchitectAgent } from "../agents/architect-agent.js";
import { TeamLeadAgent } from "../agents/team-lead-agent.js";
import { FileSystemTool } from "../tools/file-system.js";
import { SystemConfig, ProjectResult } from "../types/index.js";
import { LLMProviderFactory } from "./llm-provider.js";
import { SharedContext } from "./shared-context.js";
import { MessageBus } from "./message-bus.js";
import { MemoryBank } from "./memory-bank.js";

export class ProjectManager {
  private architect: ArchitectAgent;
  private config: SystemConfig;
  private fs: FileSystemTool;
  private context: SharedContext;
  private messageBus: MessageBus;
  private verbose: boolean;
  private memory: MemoryBank;

  constructor(config: SystemConfig, verbose: boolean = false) {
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

    this.fs = new FileSystemTool();
  }

  async startProject(requirements: string): Promise<ProjectResult> {
    console.log(`📢 Manager: Получен заказ.`);

    await this.memory.load();

    const insights = this.memory.getInsights(requirements);
    const crossInsights = this.memory.getCrossInsights(requirements);

    const fullInsights = insights + crossInsights;

    if (fullInsights) {
      console.log(`🧠 [Memory] Использую накопленный опыт...`);
    }

    const planRes = await this.architect.execute(requirements, fullInsights);
    if (!planRes.success) return { success: false, error: planRes.error };

    const { projectName, files } = planRes.data;

    // Определяем порядок генерации: сначала HTML, потом стили, потом скрипты
    const fileOrder = ["index.html", "styles.css", "style.css", "script.js", "app.js"];

    // Сортируем файлы из плана так, чтобы они шли в этом порядке
    const sortedFiles = files.sort((a, b) => {
      const indexA = fileOrder.findIndex((ext) => a.name.endsWith(ext));
      const indexB = fileOrder.findIndex((ext) => b.name.endsWith(ext));
      return (indexA === -1 ? 99 : indexA) - (indexB === -1 ? 99 : indexB);
    });

    // Уникальная папка для сессии
    const sessionFolder = `${projectName.replace(/\s+/g, "_")}_${Date.now()}`;
    console.log(`📐 Architect: ТЗ готово. Рабочая папка: ${sessionFolder}`);

    const teamLead = new TeamLeadAgent(
      LLMProviderFactory.create(this.config.coder.llmConfig),
      LLMProviderFactory.create(this.config.tester.llmConfig),
      this.config,
      sessionFolder,
      this.context,
      this.messageBus,
    );

    const finalFiles: { name: string; content: string }[] = [];
    let hasErrors = false;
    const errorLessons: string[] = [];

    for (const file of sortedFiles) {
      console.log(`\n📄 Разработка файла: ${file.name}`);

      const devRes = await teamLead.developFile(file.name, file.description, requirements);

      if (devRes.success && devRes.content) {
        finalFiles.push({ name: file.name, content: devRes.content });
      } else {
        hasErrors = true;
        errorLessons.push(`Не удалось создать файл ${file.name}: ${devRes.error}`);
        console.error(`⚠️ Не удалось создать файл: ${file.name}`);
        console.error(`   Ошибка: ${devRes.error}`);
      }
    }

    if (finalFiles.length > 0) {
      await teamLead.integrateFiles(finalFiles);

      const path = await this.fs.saveProjectFiles(finalFiles, sessionFolder);

      if (hasErrors) {
        await this.saveToMemory(
          requirements,
          finalFiles.map((f) => f.name),
          false,
          errorLessons,
        );
      } else {
        await this.saveToMemory(
          requirements,
          finalFiles.map((f) => f.name),
          true,
          [],
        );
      }

      console.log(`\n📊 Статистика:`);
      console.log(`   Создано файлов: ${finalFiles.length}`);
      console.log(`   Сообщений между агентами: ${this.messageBus.getMessagesFor("").length}`);

      return { success: true, path };
    }

    await this.saveToMemory(requirements, [], false, ["Ни один файл не был успешно создан"]);
    return { success: false, error: "Проект не собран" };
  }

  private async saveToMemory(task: string, files: string[], success: boolean, lessons: string[]) {
    let type = "general";
    // Простая эвристика для определения типа задачи
    const lowerTask = task.toLowerCase();
    if (lowerTask.includes("калькулятор")) type = "calculator";
    else if (lowerTask.includes("кликер")) type = "clicker";
    else if (lowerTask.includes("todo") || lowerTask.includes("задач")) type = "todo-list";
    else if (lowerTask.includes("сайт") || lowerTask.includes("визитк")) type = "website";
    else if (lowerTask.includes("новост")) type = "news-post";

    await this.memory.save({
      id: Date.now().toString(),
      taskType: type,
      success,
      lessons,
      bestStructure: files,
      timestamp: Date.now(),
    });
  }
}
