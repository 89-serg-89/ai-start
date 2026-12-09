import { BaseAgent } from "../core/agent.js";
import type { AgentResult } from "../types/index.js";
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

  async execute(task: string): Promise<AgentResult<{ code: string }>> {
    try {
      const existingContext = this.context
        ? this.context.getAllFilesContext()
        : await this.workspace.getProjectContext();

      const fullPrompt = `
        ${task}

        КОНТЕКСТ ПРОЕКТА:
        ${existingContext}

        ОБЩИЕ ПРАВИЛА:
        1. Верни ТОЛЬКО код внутри одного блока \`\`\`.
        2. Не пиши пояснения до или после кода.
        3. Не выдумывай новые файлы, если задача просит конкретный файл.
        4. Используй существующие ID, классы, функции и имена файлов из контекста.
        5. Если нужно исправить код — верни полный обновленный файл, а не фрагмент.
        6. Не оставляй TODO-заглушки вместо реализации.
        7. Не используй eval().
        8. Не обращайся к DOM-элементам без проверки, если элемент может отсутствовать.
        9. Если проект browser-only, не используй Node.js API: fs, path, process, require.
        10. Если используются import/export в browser JS, учитывай, что HTML должен подключать script type="module".
        11. Никогда не повторяй одну и ту же логическую конструкцию более 2 раз подряд. Если условие становится слишком сложным, вынеси его в отдельную функцию.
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
