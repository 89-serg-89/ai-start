import { z } from "zod";
import { BaseAgent } from "../core/agent.js";
import { SharedContext } from "../core/shared-context.js";
import { MessageBus } from "../core/message-bus.js";
import { FILE_TASK_TYPES, FILE_TASK_TYPE_ALIASES } from "../types/index.js";
import type { LLMProvider } from "../core/llm-provider.js";
import type { AgentResult, ChangePlan, ManifestFileEntry } from "../types/index.js";

const FileTaskTypeSchema = z
  .string()
  .transform((v) => v.trim().toLowerCase())
  .transform((v) => FILE_TASK_TYPE_ALIASES[v] ?? v)
  .pipe(z.enum(FILE_TASK_TYPES));

export const ChangePlanSchema = z.object({
  summary: z.string().min(1),
  changes: z
    .array(
      z.object({
        name: z.string().min(1),
        action: z.enum(["modify", "create"]),
        taskType: FileTaskTypeSchema,
        instruction: z.string().min(1),
        dependsOn: z.array(z.string()).default([]),
        priority: z.number().optional(),
      }),
    )
    .min(1)
    .max(8),
});

export class RefinePlannerAgent extends BaseAgent {
  private maxAttempts = 2;

  constructor(llm: LLMProvider, systemPrompt: string, context?: SharedContext, messageBus?: MessageBus) {
    super("RefinePlanner", llm, systemPrompt, context, messageBus);
  }

  async execute(input: {
    changeRequest: string;
    originalRequirements: string;
    existingFiles: ManifestFileEntry[];
    projectContext: string;
  }): Promise<AgentResult<ChangePlan>> {
    let feedback = "";

    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      try {
        const prompt = this.buildPrompt(input, feedback);
        const raw = await this.callLLM(prompt);

        let json: unknown;
        try {
          json = JSON.parse(this.cleanJsonResponse(raw));
        } catch {
          feedback = "Ответ не является валидным JSON. Верни ТОЛЬКО JSON-объект без markdown.";
          continue;
        }

        const result = ChangePlanSchema.safeParse(json);
        if (!result.success) {
          feedback = result.error.issues.map((i) => `- ${i.path.join(".") || "(root)"}: ${i.message}`).join("\n");
          console.warn(`[RefinePlanner] попытка ${attempt}: план не прошёл валидацию:\n${feedback}`);
          continue;
        }

        const plan = result.data;
        this.validateAgainstWorkspace(plan, input.existingFiles);

        console.log(`📋 RefinePlanner: ${plan.summary}`);
        for (const c of plan.changes) {
          console.log(`   - [${c.action}] ${c.name}: ${c.instruction.slice(0, 70)}`);
        }

        return { success: true, data: plan };
      } catch (e) {
        feedback = String(e instanceof Error ? e.message : e);
        console.warn(`[RefinePlanner] попытка ${attempt}: ${feedback}`);
      }
    }

    return {
      success: false,
      error: `RefinePlanner не смог выдать валидный план после ${this.maxAttempts} попыток:\n${feedback}`,
    };
  }

  private validateAgainstWorkspace(plan: ChangePlan, existing: ManifestFileEntry[]): void {
    const existingNames = new Set(existing.map((f) => f.name));
    const plannedCreates = new Set(plan.changes.filter((c) => c.action === "create").map((c) => c.name));
    const seen = new Set<string>();

    for (const change of plan.changes) {
      if (change.name.includes("..") || change.name.startsWith("/") || change.name.startsWith(".agent/")) {
        throw new Error(`Небезопасное имя файла: ${change.name}`);
      }
      if (seen.has(change.name)) throw new Error(`Дублирующийся файл в плане: ${change.name}`);
      seen.add(change.name);

      if (change.action === "modify" && !existingNames.has(change.name)) {
        throw new Error(`action "modify" для несуществующего файла ${change.name}. Используй "create".`);
      }
      if (change.action === "create" && existingNames.has(change.name)) {
        throw new Error(`action "create" для уже существующего файла ${change.name}. Используй "modify".`);
      }
      for (const dep of change?.dependsOn || []) {
        if (!existingNames.has(dep) && !plannedCreates.has(dep)) {
          throw new Error(`${change.name} зависит от отсутствующего файла ${dep}`);
        }
      }

      this.detectCycles(plan.changes);
    }
  }

  private buildPrompt(
    input: {
      changeRequest: string;
      originalRequirements: string;
      existingFiles: ManifestFileEntry[];
      projectContext: string;
    },
    feedback?: string,
  ): string {
    const fileList = input.existingFiles.map((f) => `- ${f.name} [${f.taskType}]: ${f.description}`).join("\n");

    return `
Спланируй МИНИМАЛЬНЫЕ точечные правки существующего проекта.

ИСХОДНОЕ ТЗ ПРОЕКТА:
${input.originalRequirements}

ЗАПРОС НА ДОРАБОТКУ:
${input.changeRequest}

СУЩЕСТВУЮЩИЕ ФАЙЛЫ:
${fileList}

ТЕКУЩИЙ КОД ПРОЕКТА:
${input.projectContext}

${feedback ? `ПРЕДЫДУЩИЙ ОТВЕТ НЕ ПРОШЁЛ ВАЛИДАЦИЮ. Исправь именно эти проблемы:\n${feedback}\nВерни исправленный JSON целиком.` : ""}

Верни СТРОГО JSON без markdown:
{
  "summary": "краткое описание доработки",
  "changes": [
    {
      "name": "script.js",
      "action": "modify",
      "taskType": "javascript",
      "instruction": "что конкретно изменить, с привязкой к существующим функциям/ID",
      "dependsOn": ["index.html"],
      "priority": 40
    }
  ]
}

ПРАВИЛА:
1. Трогай МИНИМУМ файлов. Не переписывай то, что не относится к запросу.
2. "modify" — только для файлов из списка существующих. "create" — только для новых.
3. Никаких "delete" — удаление файлов не поддерживается.
4. instruction должен быть конкретным: какие функции/элементы добавить или изменить.
5. Сохраняй канонические имена и текущую архитектуру (moduleSystem, ID, классы).
6. Для browser-проекта только html/css/js/json/md файлы.
7. Максимум 8 изменений. Обычно достаточно 1-3.
8. dependsOn — только файлы, которые реально существуют или создаются в этом же плане.
`;
  }

  private cleanJsonResponse(response: string): string {
    const cleaned = response
      .replace(/```json/gi, "")
      .replace(/```/g, "")
      .trim();
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start === -1 || end === -1) return cleaned;
    return cleaned.slice(start, end + 1);
  }

  /**
   * Проверяет наличие циклических зависимостей в плане изменений
   */
  private detectCycles(changes: ChangePlan["changes"]): void {
    const byName = new Map(changes.map((c) => [c.name, c]));
    const visiting = new Set<string>();
    const visited = new Set<string>();

    const visit = (change: ChangePlan["changes"][number]): void => {
      if (visited.has(change.name)) return;
      if (visiting.has(change.name)) {
        const cycleFiles = Array.from(visiting).join(" → ");
        throw new Error(
          `Циклическая зависимость в плане: ${cycleFiles} → ${change.name}. ` +
            `Убери dependsOn, который создаёт цикл.`,
        );
      }

      visiting.add(change.name);

      for (const dep of change.dependsOn ?? []) {
        const depChange = byName.get(dep);
        if (depChange) {
          visit(depChange);
        }
      }

      visiting.delete(change.name);
      visited.add(change.name);
    };

    for (const change of changes) {
      visit(change);
    }
  }
}
