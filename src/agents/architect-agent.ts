import { z } from "zod";
import { BaseAgent } from "../core/agent.js";
import type { AgentResult, ProjectPlan } from "../types/index.js";
import { SharedContext } from "../core/shared-context.js";
import { MessageBus } from "../core/message-bus.js";
import type { LLMProvider } from "../core/llm-provider.js";

const FileTaskTypeSchema = z.enum([
  "html",
  "css",
  "javascript",
  "typescript",
  "json",
  "markdown",
  "config",
  "test",
  "other",
]);

const ProjectTaskTypeSchema = z.enum([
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
]);

const ProjectPlanSchema = z.object({
  projectName: z.string().min(1),
  taskType: ProjectTaskTypeSchema,
  summary: z.string().optional(),

  constraints: z.object({
    runtime: z.enum(["browser", "node", "mixed"]),
    moduleSystem: z.enum(["none", "esm", "commonjs"]),
    allowBinaryFiles: z.boolean(),
    allowExternalDependencies: z.boolean(),
  }),

  files: z
    .array(
      z.object({
        name: z.string().min(1),
        description: z.string().min(1),
        taskType: FileTaskTypeSchema,
        dependsOn: z.array(z.string()).optional(),
        priority: z.number().optional(),
      }),
    )
    .min(1),

  suggestedCommands: z
    .array(
      z.object({
        command: z.string(),
        args: z.array(z.string()).optional(),
        reason: z.string().optional(),
        requiresApproval: z.boolean().optional(),
      }),
    )
    .optional(),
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
          "taskType": "website | spa | todo-list | calculator | news-feed | quote-generator | api-client | node-cli | library | general",
          "summary": "краткое описание проекта",
          "constraints": {
            "runtime": "browser | node | mixed",
            "moduleSystem": "none | esm | commonjs",
            "allowBinaryFiles": false,
            "allowExternalDependencies": false
          },
          "files": [
            {
              "name": "index.html",
              "description": "что должно быть в файле",
              "taskType": "html",
              "dependsOn": [],
              "priority": 10
            }
          ],
          "suggestedCommands": []
        }

        ПРАВИЛА:
        1. Каждый файл ОБЯЗАТЕЛЬНО должен иметь taskType.
        2. projectName должен быть коротким slug-like именем: латиница, цифры, дефисы.
        3. Для простого браузерного приложения используй:
          - runtime: "browser"
          - moduleSystem: "esm" если несколько JS-модулей
          - moduleSystem: "none" если один простой script.js
        4. Не добавляй бинарные файлы.
        5. Не добавляй package.json, tsconfig.json, vite.config.ts, если заказ явно не требует Node/TypeScript/build-инструменты.
        6. Для Vanilla Browser проекта разрешены только html, css, js, json, md.
        7. Если используешь несколько JS-файлов через import/export, в HTML должен быть script type="module".
        8. Не дроби приложение на слишком много файлов. Для простых задач достаточно 3-5 файлов.
        9. Зависимости указывай явно:
          - styles.css обычно зависит от index.html
          - script.js обычно зависит от index.html
          - data.json обычно используется script.js
        10. suggestedCommands пока только планируй, НЕ считай что они будут выполнены автоматически.
        `;

      let response = await this.callLLM(prompt);
      response = this.cleanJsonResponse(response);

      const parsed = JSON.parse(response);
      const validated = ProjectPlanSchema.parse(parsed);

      const plan: ProjectPlan = {
        ...validated,
        projectName: this.slugify(validated.projectName),
        files: this.normalizeFiles(validated.files),
        suggestedCommands: validated.suggestedCommands ?? [],
      };

      this.validatePlan(plan);

      console.log(`📋 Architect план:`);
      console.log(`   Проект: ${plan.projectName}`);
      console.log(`   Тип проекта: ${plan.taskType}`);
      console.log(`   Runtime: ${plan.constraints.runtime}`);
      console.log(`   Modules: ${plan.constraints.moduleSystem}`);
      console.log(`   Файлов: ${plan.files.length}`);

      for (const file of plan.files) {
        console.log(`   - ${file.name} [${file.taskType}]: ${file.description.substring(0, 70)}...`);
      }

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

      if (seen.has(name)) {
        throw new Error(`Architect вернул дублирующийся файл: ${name}`);
      }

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
      if (file.name.includes("..") || file.name.startsWith("/") || file.name.startsWith(".agent/")) {
        throw new Error(`Небезопасное имя файла в плане: ${file.name}`);
      }

      for (const dep of file.dependsOn ?? []) {
        if (!names.has(dep)) {
          throw new Error(`Файл ${file.name} зависит от несуществующего файла ${dep}`);
        }
      }

      if (plan.constraints.runtime === "browser") {
        const allowed = /\.(html|css|js|json|md)$/i.test(file.name);

        if (!allowed) {
          throw new Error(`Browser-проект не должен содержать файл ${file.name}. Разрешены html/css/js/json/md.`);
        }
      }
    }
  }

  private defaultPriority(taskType: string): number {
    switch (taskType) {
      case "html":
        return 10;
      case "css":
        return 20;
      case "json":
        return 30;
      case "javascript":
        return 40;
      case "typescript":
        return 40;
      case "config":
        return 50;
      case "markdown":
        return 90;
      default:
        return 100;
    }
  }

  private slugify(value: string): string {
    const slug = value
      .toLowerCase()
      .trim()
      .replace(/['"]/g, "")
      .replace(/[^a-z0-9а-яё]+/gi, "-")
      .replace(/^-+|-+$/g, "");

    return slug || "agent-project";
  }
}
