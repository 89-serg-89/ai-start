import fs from "fs/promises";
import path from "path";
import { BaseAgent } from "../core/agent.js";
import type { AgentResult, FileTaskType, FileTestReport, ProjectConstraints } from "../types/index.js";
import { WorkspaceTool } from "../tools/workspace-tool.js";
import { CommandTool } from "../tools/command-tool.js";
import { SharedContext } from "../core/shared-context.js";
import { MessageBus } from "../core/message-bus.js";
import type { LLMProvider } from "../core/llm-provider.js";

export interface TesterInput {
  fileName: string;
  code: string;
  taskType: FileTaskType;
  fileDescription: string;
  projectRequirements: string;
  constraints: ProjectConstraints;
}

/**
 * Оставляем export TestReport для обратной совместимости,
 * но внутри используем строгий FileTestReport.
 */
export type TestReport = FileTestReport;

export class TesterAgent extends BaseAgent {
  private workspace: WorkspaceTool;
  private cmd: CommandTool;

  constructor(
    llm: LLMProvider,
    systemPrompt: string,
    workspace: WorkspaceTool,
    cmdTool: CommandTool,
    context?: SharedContext,
    messageBus?: MessageBus,
  ) {
    super("TesterAgent", llm, systemPrompt, context, messageBus);
    this.workspace = workspace;
    this.cmd = cmdTool;
  }

  async execute(input: TesterInput): Promise<AgentResult<FileTestReport>> {
    try {
      const projectContext = this.context
        ? this.context.getAllFilesContext()
        : await this.workspace.getProjectContext();

      const staticIssues = this.runStaticChecks(input);

      if (input.taskType === "javascript") {
        try {
          // Используем tmpDir напрямую через fs, минуя saveCode() с его защитой от .agent
          const tmpFileName = `syntax-check-${Date.now()}.js`;
          const tmpPath = path.join(this.workspace.getWorkspacePath(), ".agent", "tmp", tmpFileName);

          await fs.mkdir(path.dirname(tmpPath), { recursive: true });
          await fs.writeFile(tmpPath, input.code, "utf-8");

          const syntaxResult = await this.cmd.checkJsSyntax(tmpPath);

          // Убираем временный файл после проверки
          try {
            await fs.unlink(tmpPath);
          } catch {}

          if (!syntaxResult.success) {
            const criticalErrors = [
              ...staticIssues,
              `Синтаксическая ошибка JS (node --check, exit ${syntaxResult.exitCode}): ${syntaxResult.stderr}`,
            ];

            const report: FileTestReport = {
              passed: false,
              hasCriticalErrors: true,
              criticalErrors,
              warnings: [],
              recommendations: [],
              report: `Syntax check failed:\n${syntaxResult.stderr}`,
            };

            report.reportFile = await this.workspace.saveReport(
              `test-${this.safeName(input.fileName)}-${Date.now()}.md`,
              this.buildReadableReport(report),
            );

            return { success: true, data: report };
          }
        } catch (e) {
          // Если не удалось проверить — добавляем warning, но не блокируем
          staticIssues.push(`Не удалось выполнить node --check: ${String(e)}`);
        }
      }

      const prompt = `
        Ты QA Engineer. Проверь файл проекта.

        ФАЙЛ:
        ${input.fileName}

        ТИП ФАЙЛА:
        ${input.taskType}

        ОПИСАНИЕ ФАЙЛА:
        ${input.fileDescription}

        ТРЕБОВАНИЯ ПРОЕКТА:
        ${input.projectRequirements}

        ОГРАНИЧЕНИЯ:
        ${JSON.stringify(input.constraints, null, 2)}

        КОНТЕКСТ УЖЕ СОЗДАННЫХ ФАЙЛОВ:
        ${projectContext}

        ПРОВЕРЯЕМЫЙ КОД:
        \`\`\`
        ${input.code}
        \`\`\`

        СТАТИЧЕСКИ НАЙДЕННЫЕ ПРОБЛЕМЫ:
        ${staticIssues.length ? staticIssues.map((x) => `- ${x}`).join("\n") : "нет"}

        ВАЖНО:
        1. Не вали файл только потому, что он синтаксически похож на код.
        2. Проверяй связи с другими файлами.
        3. Для JS проверяй DOM ID, импорты, экспорты, fetch, обработку ошибок.
        4. Для browser-проекта запрещены Node.js API: fs, path, process, require.
        5. Если JS обращается к элементу HTML, проверь, что элемент реально есть в контексте.
        6. Если файл использует данные из JSON, проверь, что JSON-файл есть в плане/контексте.
        7. Если критических ошибок нет, criticalErrors должен быть пустым массивом.
        8. Предупреждения и рекомендации не должны блокировать сборку, если код рабочий.

        Ответь СТРОГО JSON:
        {
          "passed": true,
          "hasCriticalErrors": false,
          "criticalErrors": [],
          "warnings": [],
          "recommendations": [],
          "report": "краткий человекочитаемый отчет"
        }
        `;

      const response = await this.callLLM(prompt);
      const parsed = this.parseReport(response);

      const mergedCritical = Array.from(new Set([...staticIssues, ...parsed.criticalErrors]));

      const finalReport: FileTestReport = {
        passed: mergedCritical.length === 0,
        hasCriticalErrors: mergedCritical.length > 0,
        criticalErrors: mergedCritical,
        warnings: parsed.warnings,
        recommendations: parsed.recommendations,
        report: this.buildReadableReport({
          ...parsed,
          criticalErrors: mergedCritical,
          hasCriticalErrors: mergedCritical.length > 0,
          passed: mergedCritical.length === 0,
        }),
      };

      const reportFile = await this.workspace.saveReport(
        `test-${this.safeName(input.fileName)}-${Date.now()}.md`,
        finalReport.report,
      );

      finalReport.reportFile = reportFile;

      return {
        success: true,
        data: finalReport,
      };
    } catch (e) {
      console.error(`[TesterAgent] Ошибка при тестировании:`, e);
      return {
        success: false,
        error: String(e),
      };
    }
  }

  private runStaticChecks(input: TesterInput): string[] {
    const issues: string[] = [];
    const code = input.code;

    if (!code.trim()) {
      issues.push("Файл пустой.");
    }

    if (input.taskType === "html") {
      if (!/<!doctype html>/i.test(code)) {
        issues.push("HTML: отсутствует <!DOCTYPE html>.");
      }

      if (!/<html[\s>]/i.test(code) || !/<\/html>/i.test(code)) {
        issues.push("HTML: отсутствует корректная пара <html>...</html>.");
      }

      if (!/<head[\s>]/i.test(code) || !/<\/head>/i.test(code)) {
        issues.push("HTML: отсутствует корректная пара <head>...</head>.");
      }

      if (!/<body[\s>]/i.test(code) || !/<\/body>/i.test(code)) {
        issues.push("HTML: отсутствует корректная пара <body>...</body>.");
      }
    }

    if (input.taskType === "json") {
      try {
        JSON.parse(code);
      } catch (e) {
        issues.push(`JSON: невалидный JSON: ${String(e)}`);
      }
    }

    if (input.taskType === "javascript") {
      if (/\beval\s*\(/.test(code)) {
        issues.push("JS: использование eval() запрещено.");
      }

      if (input.constraints.runtime === "browser") {
        if (/\brequire\s*\(/.test(code)) {
          issues.push("Browser JS: require() недоступен в браузере.");
        }

        if (/\bfrom\s+["']fs["']|\bfrom\s+["']path["']/.test(code)) {
          issues.push("Browser JS: импорты Node.js модулей fs/path запрещены.");
        }

        if (/\bprocess\./.test(code)) {
          issues.push("Browser JS: process недоступен в браузере.");
        }
      }

      const badImportRegex = /import\s+.*?\s+from\s+['"]\..*?\.(css|html|txt)['"]/g;
      if (badImportRegex.test(code)) {
        issues.push(
          "JS: Попытка импортировать не-JS файл (CSS/HTML) как модуль. Это вызовет ошибку MIME type в браузере.",
        );
      }
    }

    if (input.taskType === "typescript") {
      if (input.constraints.runtime === "browser") {
        issues.push("Browser-only проект не должен содержать .ts без сборки.");
      }
    }

    if (input.taskType === "css") {
      const noComments = code.replace(/\/\*[\s\S]*?\*\//g, "");
      if (/^\s*\{/m.test(noComments)) {
        issues.push("CSS: блок правил без селектора (возможно, потерян '*').");
      }
      const open = (noComments.match(/\{/g) ?? []).length;
      const close = (noComments.match(/\}/g) ?? []).length;
      if (open !== close) {
        issues.push(`CSS: несбалансированные скобки: { ${open} шт, } ${close} шт.`);
      }
    }

    if (input.taskType === "javascript" && this.context?.hasFile("index.html")) {
      const html = this.context.getFile("index.html")!;
      for (const m of input.code.matchAll(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        if (!new RegExp(`id=["']${m[1]}["']`).test(html)) {
          issues.push(`JS: getElementById('${m[1]}') — элемента с таким id нет в index.html.`);
        }
      }
    }

    return issues;
  }

  private parseReport(response: string): Omit<FileTestReport, "reportFile"> {
    try {
      const cleaned = response
        .replace(/```json/gi, "")
        .replace(/```/g, "")
        .trim();

      const start = cleaned.indexOf("{");
      const end = cleaned.lastIndexOf("}");

      if (start === -1 || end === -1) {
        throw new Error("Tester did not return JSON");
      }

      const raw = JSON.parse(cleaned.slice(start, end + 1));

      const criticalErrors = Array.isArray(raw.criticalErrors) ? raw.criticalErrors.map(String) : [];

      const warnings = Array.isArray(raw.warnings) ? raw.warnings.map(String) : [];

      const recommendations = Array.isArray(raw.recommendations) ? raw.recommendations.map(String) : [];

      return {
        passed: criticalErrors.length === 0,
        hasCriticalErrors: criticalErrors.length > 0,
        criticalErrors,
        warnings,
        recommendations,
        report: String(raw.report ?? ""),
      };
    } catch {
      /**
       * Fallback на старый текстовый формат.
       * Но теперь мы не считаем строку с заголовком "❌ КРИТИЧЕСКИЕ ОШИБКИ:"
       * автоматической ошибкой.
       */
      const criticalSection = this.extractSection(response, "❌ КРИТИЧЕСКИЕ ОШИБКИ:");
      const warningSection = this.extractSection(response, "⚠️ ПРЕДУПРЕЖДЕНИЯ:");
      const recommendationSection = this.extractSection(response, "💡 РЕКОМЕНДАЦИИ:");

      const criticalErrors = this.sectionToItems(criticalSection);
      const warnings = this.sectionToItems(warningSection);
      const recommendations = this.sectionToItems(recommendationSection);

      // Если модель не вернула ни одной распознанной секции — отчёт невалиден.
      // Не пропускаем код молча (fail-closed).
      if (!criticalSection.trim() && !warningSection.trim() && !recommendationSection.trim()) {
        return {
          passed: false,
          hasCriticalErrors: true,
          criticalErrors: ["Тестер вернул нераспознаваемый отчёт. Требуется повторная проверка файла."],
          warnings: [],
          recommendations: [],
          report: response,
        };
      }

      return {
        passed: criticalErrors.length === 0,
        hasCriticalErrors: criticalErrors.length > 0,
        criticalErrors,
        warnings,
        recommendations,
        report: response,
      };
    }
  }

  private extractSection(text: string, title: string): string {
    const index = text.indexOf(title);
    if (index === -1) return "";

    const after = text.slice(index + title.length);
    const nextIndex = after.search(/❌|⚠️|💡/);

    return nextIndex === -1 ? after : after.slice(0, nextIndex);
  }

  private sectionToItems(section: string): string[] {
    const trimmed = section.trim();

    if (!trimmed || /^нет\.?$/i.test(trimmed)) {
      return [];
    }

    return trimmed
      .split("\n")
      .map((line) => line.replace(/^[-*\d.\s]+/, "").trim())
      .filter(Boolean)
      .filter((line) => !/^нет\.?$/i.test(line));
  }

  private buildReadableReport(report: Omit<FileTestReport, "reportFile">): string {
    return `
      # Test Report

      ## Status
      ${report.passed ? "PASSED" : "FAILED"}

      ## Critical Errors
      ${report.criticalErrors.length ? report.criticalErrors.map((x) => `- ${x}`).join("\n") : "нет"}

      ## Warnings
      ${report.warnings.length ? report.warnings.map((x) => `- ${x}`).join("\n") : "нет"}

      ## Recommendations
      ${report.recommendations.length ? report.recommendations.map((x) => `- ${x}`).join("\n") : "нет"}

      ## Raw / Summary
      ${report.report}
      `.trim();
  }

  private safeName(fileName: string): string {
    return fileName.replace(/[^\w.-]/g, "_");
  }
}
