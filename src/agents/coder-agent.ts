import { BaseAgent } from "../core/agent.js";
import type { AgentResult, ProjectFile } from "../types/index.js";
import { WorkspaceTool } from "../tools/workspace-tool.js";
import { SharedContext } from "../core/shared-context.js";
import { MessageBus } from "../core/message-bus.js";
import type { LLMProvider } from "../core/llm-provider.js";

export class CoderAgent extends BaseAgent {
  private workspace: WorkspaceTool;

  constructor(
    llm: LLMProvider,
    systemPrompt: string,
    workspace: WorkspaceTool,
    context?: SharedContext,
    messageBus?: MessageBus,
  ) {
    super("CoderAgent", llm, systemPrompt, context, messageBus);
    this.workspace = workspace;
  }

  async execute(task: string, file?: ProjectFile): Promise<AgentResult<{ code: string }>> {
    try {
      const dependencies = file?.dependsOn || [];

      const existingContext =
        this.context && dependencies.length > 0
          ? this.context.getRelevantContext(dependencies)
          : this.context
            ? this.context.getAllFilesContext()
            : await this.workspace.getProjectContext();

      const fullPrompt = `
        ${task}

        КОНТЕКСТ ПРОЕКТА:
        ${existingContext}
        `;

      const response = await this.callLLM(fullPrompt);
      const code = this.workspace.extractCodeFromMarkdown(response);

      if (!code.trim()) {
        return {
          success: false,
          error: "CoderAgent вернул пустой код",
        };
      }

      return {
        success: true,
        data: { code },
      };
    } catch (e) {
      return {
        success: false,
        error: String(e),
      };
    }
  }
}
