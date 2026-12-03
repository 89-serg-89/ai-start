// src/core/project-orchestrator.ts
import { ArchitectAgent } from "../agents/architect-agent.js";
import { CoderAgent } from "../agents/coder-agent.js";
import { TesterAgent } from "../agents/tester-agent.js";
import { FileSystemTool } from "../tools/file-system.js";
import { LLMProviderFactory } from "./llm-provider.js";
import { SystemConfig } from "../types/index.js";

export class ProjectOrchestrator {
  private architect: ArchitectAgent;
  private coder: CoderAgent;
  private tester: TesterAgent;
  private fs: FileSystemTool;

  constructor(config: SystemConfig) {
    this.architect = new ArchitectAgent(LLMProviderFactory.create(config.coder.llmConfig)); // Архитектору тоже нужна умная модель
    this.coder = new CoderAgent(
      config.coder.name,
      LLMProviderFactory.create(config.coder.llmConfig),
      config.coder.systemPrompt,
    );
    this.tester = new TesterAgent(
      config.tester.name,
      LLMProviderFactory.create(config.tester.llmConfig),
      config.tester.systemPrompt,
    );
    this.fs = new FileSystemTool();
  }

  async buildSite(requirements: string) {
    console.log(`🏗️ Архитектор: Проектируем сайт по требованию: "${requirements}"`);

    // 1. План
    const planRes = await this.architect.execute(requirements);
    if (!planRes.success) return planRes;

    const filesToCreate = planRes.data.files;
    console.log(`📋 План готов. Файлов к созданию: ${filesToCreate.length}`);

    const generatedFiles = [];

    // 2. Генерация кода для каждого файла
    for (const file of filesToCreate) {
      console.log(`\n👨‍💻 Кодируем файл: ${file.name}...`);

      // Просим кодера написать контент для конкретного файла
      const codeTask = `Напиши содержимое для файла '${file.name}'. 
      Описание файла: ${file.description}. 
      Общий контекст проекта: ${requirements}.
      Пиши только код.`;

      const codeRes = await this.coder.execute(codeTask);
      if (codeRes.success) {
        generatedFiles.push({ name: file.name, content: codeRes.data.code });
      }
    }

    // 3. Сохранение
    const projectName = `site-${Date.now()}`;
    const projectPath = await this.fs.saveProjectFiles(generatedFiles, projectName);

    console.log(`\n✅ Сайт собран в папке: ${projectPath}`);
    return { success: true, path: projectPath };
  }
}
