import { ArchitectAgent } from "../agents/architect-agent.js";
import { TeamLeadAgent } from "../agents/team-lead-agent.js";
import { FileSystemTool } from "../tools/file-system.js";
import { LLMProviderFactory } from "./llm-provider.js";
import { SharedContext } from "./shared-context.js";
import { MessageBus } from "./message-bus.js";
import { SystemConfig, ProjectResult } from "../types/index.js";

export class ProjectManager {
  private architect: ArchitectAgent;
  private config: SystemConfig;
  private fs: FileSystemTool;
  private context: SharedContext;
  private messageBus: MessageBus;
  private verbose: boolean;

  constructor(config: SystemConfig, verbose: boolean = false) {
    this.config = config;
    this.context = new SharedContext();
    this.messageBus = new MessageBus();
    this.verbose = verbose;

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

    // 1. Architect создает план
    const planRes = await this.architect.execute(requirements);
    if (!planRes.success) return { success: false, error: planRes.error };

    const { projectName, files } = planRes.data;

    // Уникальная папка для сессии
    const sessionFolder = `${projectName.replace(/\s+/g, "_")}_${Date.now()}`;
    console.log(`📐 Architect: ТЗ готово. Рабочая папка: ${sessionFolder}`);

    // 2. Создаем TeamLead с общим контекстом
    const teamLead = new TeamLeadAgent(
      LLMProviderFactory.create(this.config.coder.llmConfig),
      LLMProviderFactory.create(this.config.tester.llmConfig),
      this.config,
      sessionFolder,
      this.context,
      this.messageBus,
    );

    // 3. Разрабатываем каждый файл с циклом обратной связи
    const finalFiles: { name: string; content: string }[] = [];

    for (const file of files) {
      console.log(`\n📄 Разработка файла: ${file.name}`);

      const devRes = await teamLead.developFile(file.name, file.description, requirements);

      if (devRes.success && devRes.content) {
        finalFiles.push({ name: file.name, content: devRes.content });
      } else {
        console.error(`⚠️ Не удалось создать файл: ${file.name}`);
        console.error(`   Ошибка: ${devRes.error}`);
      }
    }

    // 4. Интеграция файлов
    if (finalFiles.length > 0) {
      await teamLead.integrateFiles(finalFiles);

      // 5. Сохранение
      const path = await this.fs.saveProjectFiles(finalFiles, sessionFolder);

      console.log(`\n📊 Статистика:`);
      console.log(`   Создано файлов: ${finalFiles.length}`);
      console.log(`   Сообщений между агентами: ${this.messageBus.getMessagesFor("").length}`);

      return { success: true, path };
    }

    return { success: false, error: "Проект не собран" };
  }
}
