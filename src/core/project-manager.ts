import { ArchitectAgent } from "../agents/architect-agent.js";
import { TeamLeadAgent } from "../agents/team-lead-agent.js";
import { FileSystemTool } from "../tools/file-system.js";
import { LLMProviderFactory } from "./llm-provider.js";
import { SystemConfig, ProjectResult } from "../types/index.js";

export class ProjectManager {
  private architect: ArchitectAgent;
  private teamLead: TeamLeadAgent;
  private fs: FileSystemTool;

  constructor(config: SystemConfig) {
    this.architect = new ArchitectAgent(
      LLMProviderFactory.create(config.architect.llmConfig),
      config.architect.systemPrompt,
    );
    this.teamLead = new TeamLeadAgent(
      LLMProviderFactory.create(config.coder.llmConfig),
      LLMProviderFactory.create(config.tester.llmConfig),
      config,
    );
    this.fs = new FileSystemTool();
  }

  async startProject(requirements: string): Promise<ProjectResult> {
    console.log(`📢 Manager: Получен заказ. Передаю Архитектору...`);

    const planRes = await this.architect.execute(requirements);
    if (!planRes.success) return { success: false, error: planRes.error };

    const { projectName, files } = planRes.data;
    console.log(`📐 Architect: ТЗ готово. Проект "${projectName}"`);

    const finalFiles: { name: string; content: string }[] = [];

    for (const file of files) {
      const devRes = await this.teamLead.developFile(file.name, file.description, requirements);
      if (devRes.success && devRes.content) {
        finalFiles.push({ name: file.name, content: devRes.content });
      } else {
        console.error(`❌ Manager: Провал по файлу ${file.name}`);
      }
    }

    if (finalFiles.length > 0) {
      const path = await this.fs.saveProjectFiles(finalFiles, `${projectName || "project"}-${Date.now()}`);
      return { success: true, path };
    }

    return { success: false, error: "Проект не собран: ни один файл не прошел проверку." };
  }
}
