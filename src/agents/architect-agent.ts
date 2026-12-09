import { z } from "zod";
import { BaseAgent } from "../core/agent.js";
import type { AgentResult, ProjectPlan } from "../types/index.js";
import { SharedContext } from "../core/shared-context.js";
import { MessageBus } from "../core/message-bus.js";
import type { LLMProvider } from "../core/llm-provider.js";

const FILE_TASK_TYPES = [
  "html",
  "css",
  "javascript",
  "typescript",
  "json",
  "markdown",
  "config",
  "test",
  "other",
] as const;

const PROJECT_TASK_TYPES = [
  "website",
  "spa",
  "todo-list",
  "calculator",
  "news-feed",
  "quote-generator",
  "api-client",
  "node-cli",
  "library",
  "game",
  "general",
] as const;

/** Детерминированная нормализация синонимов — НЕ замалчивание ошибок */
const ALIASES: Record<string, string> = {
  js: "javascript",
  mjs: "javascript",
  ts: "typescript",
  md: "markdown",
  htm: "html",
};

const FileTaskTypeSchema = z
  .string()
  .transform((v) => v.trim().toLowerCase())
  .transform((v) => ALIASES[v] ?? v)
  .pipe(z.enum(FILE_TASK_TYPES));

const CommandSchema = z.union([
  z.object({
    command: z.string(),
    args: z.array(z.string()).default([]),
    reason: z.string().optional(),
    requiresApproval: z.boolean().default(true),
  }),
  z.string().transform((line) => {
    const [command, ...args] = line.trim().split(/\s+/);
    return { command, args, requiresApproval: true, reason: "строковый формат от LLM" };
  }),
]);

const ProjectPlanSchema = z.object({
  projectName: z.string().min(1),
  taskType: z.enum(PROJECT_TASK_TYPES),
  summary: z.string().default(""),
  constraints: z.object({
    runtime: z.enum(["browser", "node", "mixed"]),
    moduleSystem: z.enum(["none", "esm", "commonjs"]),
    allowBinaryFiles: z.boolean().default(false),
    allowExternalDependencies: z.boolean().default(false),
  }),
  files: z
    .array(
      z.object({
        name: z.string().min(1),
        description: z.string().min(1),
        taskType: FileTaskTypeSchema,
        dependsOn: z.array(z.string()).default([]),
        priority: z.number().optional(),
      }),
    )
    .min(1),
  suggestedCommands: z.array(CommandSchema).default([]),
});

export class ArchitectAgent extends BaseAgent {
  private maxAttempts = 2;

  constructor(llm: LLMProvider, systemPrompt: string, context?: SharedContext, messageBus?: MessageBus) {
    super("Architect", llm, systemPrompt, context, messageBus);
  }

  async execute(requirements: string, insights?: string): Promise<AgentResult<ProjectPlan>> {
    let feedback = "";

    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      try {
        const prompt = this.buildPrompt(requirements, insights, feedback);
        const raw = await this.callLLM(prompt);

        let json: unknown;
        try {
          json = JSON.parse(this.cleanJsonResponse(raw));
        } catch {
          feedback = "Ответ не является валидным JSON. Верни ТОЛЬКО JSON-объект без markdown.";
          console.warn(`[Architect] попытка ${attempt}: невалидный JSON, повторяю...`);
          continue;
        }

        const result = ProjectPlanSchema.safeParse(json);

        if (!result.success) {
          feedback = result.error.issues.map((i) => `- ${i.path.join(".") || "(root)"}: ${i.message}`).join("\n");
          console.warn(`[Architect] попытка ${attempt}: план не прошёл валидацию:\n${feedback}`);
          continue;
        }

        const plan: ProjectPlan = {
          ...result.data,
          projectName: this.slugify(result.data.projectName),
          files: this.normalizeFiles(result.data.files),
        };

        this.validatePlan(plan);

        console.log(`📋 Architect план:`);
        console.log(`   Проект: ${plan.projectName} (${plan.taskType})`);
        console.log(`   Runtime: ${plan.constraints.runtime}, modules: ${plan.constraints.moduleSystem}`);
        console.log(`   Файлов: ${plan.files.length}`);
        for (const f of plan.files) {
          console.log(`   - ${f.name} [${f.taskType}]: ${f.description.substring(0, 60)}...`);
        }

        return { success: true, data: plan };
      } catch (e) {
        // validatePlan кидает Error — это тоже повод для retry с фидбеком
        feedback = String(e instanceof Error ? e.message : e);
        console.warn(`[Architect] попытка ${attempt}: ${feedback}`);
      }
    }

    return {
      success: false,
      error: `Architect не смог выдать валидный план после ${this.maxAttempts} попыток:\n${feedback}`,
    };
  }

  private buildPrompt(requirements: string, insights?: string, feedback?: string): string {
    return `
Создай технический план проекта.

ЗАКАЗ:
${requirements}

${insights ? `ИСТОРИЧЕСКИЙ ОПЫТ:\n${insights}` : ""}
${feedback ? `\nПРЕДЫДУЩИЙ ОТВЕТ НЕ ПРОШЁЛ ВАЛИДАЦИЮ. Исправь именно эти проблемы:\n${feedback}\nВерни исправленный JSON целиком.` : ""}

Верни СТРОГО JSON без markdown, без пояснений до или после.

Формат:
{
  "projectName": "short-project-name",
  "taskType": "<одно из списка ниже>",
  "summary": "краткое описание",
  "constraints": {
    "runtime": "browser | node | mixed",
    "moduleSystem": "none | esm | commonjs",
    "allowBinaryFiles": false,
    "allowExternalDependencies": false
  },
  "files": [
    { "name": "index.html", "description": "описание", "taskType": "html", "dependsOn": [], "priority": 10 }
  ],
  "suggestedCommands": []
}

ДОПУСТИМЫЕ ЗНАЧЕНИЯ:
- taskType проекта: ${PROJECT_TASK_TYPES.join(" | ")}
- taskType файла: ${FILE_TASK_TYPES.join(" | ")}

ПРАВИЛА:
1. Каждый файл ОБЯЗАТЕЛЬНО имеет taskType из списка выше. Никаких сокращений.
2. projectName — короткий slug: латиница, цифры, дефисы.
3. Vanilla Browser проект: runtime "browser", только html/css/js/json/md файлы.
4. moduleSystem: "esm" если несколько JS-модулей с import/export, иначе "none".
5. Не добавляй package.json/tsconfig/конфиги сборщиков без явного требования Node/build.
6. Не дроби простые задачи: 3-5 файлов достаточно.
7. dependsOn указывай явно (styles.css и script.js зависят от index.html).
8. suggestedCommands — массив объектов {"command","args"} или пустой []. Только план, не исполнение.
9. Для browser-проекта используй канонические имена: index.html, styles.css, script.js.
    Не изобретай app.js/main.js/style.css без необходимости.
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
      if (file.name.includes("..") || file.name.startsWith("/") || file.name.startsWith(".agent/")) {
        throw new Error(`Небезопасное имя файла: ${file.name}`);
      }
      for (const dep of file.dependsOn ?? []) {
        if (!names.has(dep)) throw new Error(`${file.name} зависит от отсутствующего в плане ${dep}`);
      }
      if (plan.constraints.runtime === "browser" && !/\.(html|css|js|json|md)$/i.test(file.name)) {
        throw new Error(`Browser-проект не должен содержать ${file.name}. Разрешены html/css/js/json/md.`);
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
