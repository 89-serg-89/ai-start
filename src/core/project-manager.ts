import { ArchitectAgent } from "../agents/architect-agent.js";
import { TeamLeadAgent } from "../agents/team-lead-agent.js";
import { FileSystemTool } from "../tools/file-system.js";
import { LLMProviderFactory } from "./llm-provider.js";
import { SystemConfig, ProjectResult } from "../types/index.js";

export class ProjectManager {
  private architect: ArchitectAgent;
  private config: SystemConfig;
  private fs: FileSystemTool;

  constructor(config: SystemConfig) {
    this.config = config;
    this.architect = new ArchitectAgent(
      LLMProviderFactory.create(config.architect.llmConfig),
      config.architect.systemPrompt,
    );

    this.fs = new FileSystemTool();
  }

  async startProject(requirements: string): Promise<ProjectResult> {
    console.log(`📢 Manager: Получен заказ.`);

    const planRes = await this.architect.execute(requirements);
    if (!planRes.success) return { success: false, error: planRes.error };

    const { projectName, files } = planRes.data;
    // Уникальная папка для сессии
    const sessionFolder = `${projectName.replace(/\s+/g, "_")}_${Date.now()}`;

    console.log(`📐 Architect: ТЗ готово. Рабочая папка: ${sessionFolder}`);

    const teamLead = new TeamLeadAgent(
      LLMProviderFactory.create(this.config.coder.llmConfig),
      LLMProviderFactory.create(this.config.tester.llmConfig),
      this.config,
      sessionFolder,
    );

    const finalFiles: { name: string; content: string }[] = [];

    for (const file of files) {
      const devRes = await teamLead.developFile(file.name, file.description, requirements);
      if (devRes.success && devRes.content) {
        finalFiles.push({ name: file.name, content: devRes.content });
      }
    }

    if (finalFiles.length > 0) {
      await teamLead.integrateFiles(finalFiles);

      // 4. Сохранение
      const path = await this.fs.saveProjectFiles(finalFiles, sessionFolder);
      return { success: true, path };
    }

    return { success: false, error: "Проект не собран" };
  }
}
