import { z } from "zod";
import { BaseAgent } from "../core/agent.js";
import type { AgentResult, ProjectPlan, FileTaskType, PlannedCommand } from "../types/index.js";
import { SharedContext } from "../core/shared-context.js";
import { MessageBus } from "../core/message-bus.js";
import type { LLMProvider } from "../core/llm-provider.js";

// 1. Толерантная схема для файла: принимает "js", "ts" и нормализует их
const RawFileSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  taskType: z.union([
    z.enum(["html", "css", "javascript", "typescript", "json", "markdown", "config", "test", "other"]),
    // Принимаем частые сокращения LLM и приводим к каноническому виду
    z.literal("js").transform(() => "javascript" as FileTaskType),
    z.literal("ts").transform(() => "typescript" as FileTaskType),
    z.literal("md").transform(() => "markdown" as FileTaskType),
  ]),
  dependsOn: z.array(z.string()).optional(),
  priority: z.number().optional(),
});

// 2. Толерантная схема для команд: принимает и объекты, и обычные строки
const RawCommandSchema = z.union([
  z.object({
    command: z.string(),
    args: z.array(z.string()).optional(),
    reason: z.string().optional(),
    requiresApproval: z.boolean().optional(),
  }),
  // Если LLM вернула просто строку "npm install", превращаем её в объект
  z.string().transform((cmd) => ({
    command: cmd.split(" ")[0],
    args: cmd.split(" ").slice(1),
    reason: "Предложено LLM (строковый формат)",
    requiresApproval: true,
  })),
]);

const RawProjectPlanSchema = z.object({
  projectName: z.string().min(1),
  taskType: z
    .enum([
      "website",
      "spa",
      "todo-list",
      "calculator",
      "news-feed",
      "quote-generator",
      "api-client",
      "node-cli",
      "library",
      "general",
    ])
    .catch("general"), // Если LLM выдумала тип проекта, ставим general
  summary: z.string().optional(),
  constraints: z
    .object({
      runtime: z.enum(["browser", "node", "mixed"]).catch("browser"),
      moduleSystem: z.enum(["none", "esm", "commonjs"]).catch("none"),
      allowBinaryFiles: z.boolean().catch(false),
      allowExternalDependencies: z.boolean().catch(false),
    })
    .catch({
      runtime: "browser",
      moduleSystem: "none",
      allowBinaryFiles: false,
      allowExternalDependencies: false,
    }),
  files: z.array(RawFileSchema).min(1),
  suggestedCommands: z.array(RawCommandSchema).optional(),
});

export class ArchitectAgent extends BaseAgent {
  constructor(llm: LLMProvider, systemPrompt: string, context?: SharedContext, messageBus?: MessageBus) {
    super("Architect", llm, systemPrompt, context, messageBus);
  }

  async execute(requirements: string, insights?: string): Promise<AgentResult<ProjectPlan>> {
    try {
      const prompt = `
Создай технический план проекта.

ЗАКАЗ:
${requirements}

${insights ? `ИСТОРИЧЕСКИЙ ОПЫТ:\n${insights}` : ""}

Верни СТРОГО JSON без markdown, без пояснений до или после.

Формат:
{
  "projectName": "short-project-name",
  "taskType": "news-feed | website | spa | todo-list | calculator | quote-generator | api-client | node-cli | library | general",
  "summary": "краткое описание",
  "constraints": {
    "runtime": "browser | node | mixed",
    "moduleSystem": "none | esm | commonjs",
    "allowBinaryFiles": false,
    "allowExternalDependencies": false
  },
  "files": [
    {
      "name": "index.html",
      "description": "описание",
      "taskType": "html | css | javascript | typescript | json | markdown | config | test | other",
      "dependsOn": [],
      "priority": 10
    }
  ],
  "suggestedCommands": []
}

КРИТИЧЕСКИЕ ПРАВИЛА ФОРМАТА:
1. В поле taskType для файлов ЗАПРЕЩЕНО использовать сокращения "js", "ts", "md". Пиши ПОЛНОСТЬЮ: "javascript", "typescript", "markdown".
2. Массив suggestedCommands должен содержать ТОЛЬКО объекты вида {"command": "...", "args": [...]} ЛИБО быть пустым []. НЕ передавай туда обычные строки.
3. Для Vanilla Browser проекта используй runtime: "browser" и moduleSystem: "none" (или "esm" если есть import/export).
4. Не добавляй бинарные файлы, package.json или конфиги сборщиков, если заказ явно не требует Node/build.
5. Зависимости указывай явно в dependsOn.
`;

      let response = await this.callLLM(prompt);
      response = this.cleanJsonResponse(response);

      const parsed = JSON.parse(response);

      // Валидация с автоматической нормализацией "js" -> "javascript" и строк -> объектов
      const validated = RawProjectPlanSchema.parse(parsed);

      const plan: ProjectPlan = {
        ...validated,
        projectName: this.slugify(validated.projectName),
        files: this.normalizeFiles(validated.files as any[]),
        suggestedCommands: (validated.suggestedCommands ?? []) as PlannedCommand[],
      };

      this.validatePlan(plan);

      console.log(`📋 Architect план:`);
      console.log(`   Проект: ${plan.projectName} (${plan.taskType})`);
      console.log(`   Файлов: ${plan.files.length}`);
      plan.files.forEach((f) => console.log(`   - ${f.name} [${f.taskType}]: ${f.description.substring(0, 60)}...`));

      return { success: true, data: plan };
    } catch (e) {
      console.error("[Architect Error]", e);
      return {
        success: false,
        error: `Failed to parse architect plan: ${String(e)}`,
      };
    }
  }

  private cleanJsonResponse(response: string): string {
    return response
      .replace(/```json/gi, "")
      .replace(/```/g, "")
      .trim();
  }

  private normalizeFiles(files: ProjectPlan["files"]): ProjectPlan["files"] {
    const seen = new Set<string>();
    return files.map((file) => {
      const name = file.name.replace(/\\/g, "/").trim();
      if (seen.has(name)) throw new Error(`Дублирующийся файл в плане: ${name}`);
      seen.add(name);
      return {
        ...file,
        name,
        dependsOn: file.dependsOn ?? [],
        priority: file.priority ?? this.defaultPriority(file.taskType),
      };
    });
  }

  private validatePlan(plan: ProjectPlan): void {
    const names = new Set(plan.files.map((f) => f.name));
    for (const file of plan.files) {
      if (file.name.includes("..") || file.name.startsWith("/")) {
        throw new Error(`Небезопасное имя файла: ${file.name}`);
      }
      for (const dep of file.dependsOn ?? []) {
        if (!names.has(dep)) throw new Error(`${file.name} зависит от отсутствующего ${dep}`);
      }
    }
  }

  private defaultPriority(taskType: string): number {
    const map: Record<string, number> = {
      html: 10,
      css: 20,
      json: 30,
      javascript: 40,
      typescript: 40,
      config: 50,
      markdown: 90,
    };
    return map[taskType] ?? 100;
  }

  private slugify(value: string): string {
    return (
      value
        .toLowerCase()
        .trim()
        .replace(/['"]/g, "")
        .replace(/[^a-z0-9а-яё]+/gi, "-")
        .replace(/^-+|-+$/g, "") || "agent-project"
    );
  }
}
