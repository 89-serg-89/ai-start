import { BaseAgent } from "../core/agent.js";
import { AgentResult } from "../types/index.js";
import { FileSystemTool } from "../tools/file-system.js";

export class CoderAgent extends BaseAgent {
  private fs = new FileSystemTool();

  constructor(llm: any, systemPrompt: string) {
    super("CoderAgent", llm, systemPrompt);
  }

  async execute(task: string): Promise<AgentResult> {
    try {
      const response = await this.callLLM(task);
      const code = this.fs.extractCodeFromMarkdown(response);
      return { success: true, data: { code } };
    } catch (e) {
      return { success: false, error: String(e) };
    }
  }
}
