import { BaseAgent } from "../core/agent.js";
import { AgentResult } from "../types/index.js";
import { FileSystemTool } from "../tools/file-system.js";
import { SharedContext } from "../core/shared-context.js";
import { MessageBus } from "../core/message-bus.js";

export class CoderAgent extends BaseAgent {
  private fs: FileSystemTool;

  constructor(
    llm: any,
    systemPrompt: string,
    fsTool: FileSystemTool,
    context?: SharedContext,
    messageBus?: MessageBus,
  ) {
    super("CoderAgent", llm, systemPrompt, context, messageBus);
    this.fs = fsTool;
  }

  async execute(task: string): Promise<AgentResult> {
    try {
      // Получаем контекст из SharedContext (приоритет) или из файловой системы
      let existingContext = "";

      if (this.context) {
        existingContext = this.context.getAllFilesContext();
      } else {
        existingContext = await this.fs.getProjectContext();
      }

      const fullPrompt = `
        ЗАДАЧА: ${task}

        КОНТЕКСТ ПРОЕКТА (уже созданные файлы):
        ${existingContext}

        ВАЖНО:
        1. Твой код должен быть связан с существующими файлами (используй их ID, классы, имена переменных).
        2. Если это HTML - включи полную структуру (DOCTYPE, html, head, body).
        3. Если это CSS/JS - используй те же селекторы и ID, что уже есть в HTML.
        4. Верни ТОЛЬКО код внутри блока \`\`\`язык.
        5. Если проект состоит только из html/css/js, НЕ пиши инструкции по установке Node.js или npm. Пиши: 'Просто открой index.html в браузере
        `;

      const response = await this.callLLM(fullPrompt);
      const code = this.fs.extractCodeFromMarkdown(response);

      // Сохраняем в контекст, если он есть
      if (this.context && task.includes("Создай файл")) {
        // Убираем кавычки из имени файла
        const fileNameMatch = task.match(/Создай файл\s+['"]?([^'"\s]+)['"]?/);
        if (fileNameMatch) {
          const fileName = fileNameMatch[1].replace(/['"]/g, "");
          this.context.addFile(fileName, code);
          console.log(`💾 [CoderAgent] Добавлен в контекст: ${fileName}`);
        }
      }

      return { success: true, data: { code } };
    } catch (e) {
      return { success: false, error: String(e) };
    }
  }
}
