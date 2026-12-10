import { BaseAgent } from "../core/agent.js";
import type { AgentResult } from "../types/index.js";
import { WorkspaceTool } from "../tools/workspace-tool.js";
import { BrowserTestTool } from "../tools/browser-test-tool.js";
import type { BrowserTestConfig, SmokeTestReport, BrowserTestResult } from "../types/browser-test-types.js";
import { SharedContext } from "../core/shared-context.js";
import { MessageBus } from "../core/message-bus.js";
import type { LLMProvider } from "../core/llm-provider.js";
import path from "path";

export interface IntegrationTestInput {
  projectName: string;
  requirements: string;
}

export class IntegrationTesterAgent extends BaseAgent {
  private workspace: WorkspaceTool;
  private browserTest: BrowserTestTool;

  constructor(
    llm: LLMProvider,
    systemPrompt: string,
    workspace: WorkspaceTool,
    browserTest: BrowserTestTool,
    context?: SharedContext,
    messageBus?: MessageBus,
  ) {
    super("IntegrationTesterAgent", llm, systemPrompt, context, messageBus);
    this.workspace = workspace;
    this.browserTest = browserTest;
  }

  /**
   * Запускает smoke-тест всего проекта
   */
  async execute(input: IntegrationTestInput): Promise<AgentResult<SmokeTestReport>> {
    try {
      console.log(`🧪 IntegrationTester: запуск smoke-теста для "${input.projectName}"...`);

      // Настраиваем конфигурацию теста
      const config: BrowserTestConfig = {
        url: "", // Будет автоматически определён как http://localhost:{port}
        timeoutMs: 15000,
        screenshotPath: path.join(
          this.workspace.getWorkspacePath(),
          ".agent",
          "screenshots",
          `smoke-${Date.now()}.png`,
        ),
        headless: true,
      };

      // Запускаем браузерный тест
      const result = await this.browserTest.runSmokeTest(config);

      // Генерируем человекочитаемый отчёт
      const reportText = this.browserTest.generateReport(result);

      // Сохраняем отчёт в файл
      const reportFileName = `smoke-test-${new Date().toISOString().replace(/[:.]/g, "-")}.md`;
      await this.workspace.saveReport(reportFileName, reportText);

      console.log(reportText);

      // Если есть ошибки, анализируем их через LLM
      let analysis = "";
      if (!result.success) {
        console.log("🔍 IntegrationTester: анализ ошибок через LLM...");
        analysis = await this.analyzeErrors(result, input.requirements);
      }

      // Формируем структурированный отчёт
      const smokeReport: SmokeTestReport = {
        passed: result.success,
        totalErrors: result.pageErrors.length + result.failedRequests.length,
        criticalErrors: [
          ...result.pageErrors.map((e) => e.message),
          ...result.failedRequests.map((r) => `${r.url}: ${r.failureText}`),
        ],
        warnings: result.consoleMessages.filter((m) => m.type === "warn").map((m) => m.text),
        summary: result.success
          ? "✅ Все проверки пройдены успешно"
          : `❌ Обнаружено ошибок: ${result.pageErrors.length + result.failedRequests.length}. ${analysis}`,
        details: result,
      };

      // Отправляем событие в шину сообщений
      this.messageBus?.send("IntegrationTesterAgent", "ProjectManager", "response", {
        type: "smoke_test_completed",
        projectName: input.projectName,
        passed: smokeReport.passed,
        reportFile: reportFileName,
      });

      return {
        success: true,
        data: smokeReport,
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`❌ IntegrationTester: ошибка выполнения - ${errorMessage}`);

      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  /**
   * Анализирует ошибки теста через LLM и даёт рекомендации
   */
  private async analyzeErrors(result: BrowserTestResult, requirements: string): Promise<string> {
    const consoleErrors = result.consoleMessages.filter((m) => m.type === "error");
    const pageErrors = result.pageErrors;
    const failedRequests = result.failedRequests;

    const prompt = `
Ты Senior QA Engineer. Проанализируй ошибки smoke-теста веб-приложения и дай конкретные рекомендации по исправлению.

ТРЕБОВАНИЯ К ПРОЕКТУ:
${requirements}

ОШИБКИ CONSOLЕ (${consoleErrors.length}):
${consoleErrors.map((e) => `- ${e.text}${e.location ? ` (в ${e.location.url}:${e.location.lineNumber})` : ""}`).join("\n") || "нет"}

ОШИБКИ СТРАНИЦЫ (uncaught exceptions) (${pageErrors.length}):
${pageErrors.map((e) => `- ${e.message}${e.stack ? "\n  Stack: " + e.stack.split("\n")[0] : ""}`).join("\n") || "нет"}

НЕУДАЧНЫЕ ЗАПРОСЫ (${failedRequests.length}):
${failedRequests.map((r) => `- ${r.method} ${r.url} - ${r.failureText || "unknown error"}`).join("\n") || "нет"}

ЗАДАЧА:
1. Определи критичность каждой ошибки (blocking/major/minor)
2. Найди корневую причину проблем
3. Дай конкретные рекомендации по исправлению (что изменить в коде)
4. Если ошибки связаны с CORS или API, предложи решения
5. Будь конкретен - указывай какие файлы и строки нужно проверить

Ответь кратко, но содержательно (максимум 300 слов).
`;

    try {
      const response = await this.callLLM(prompt);
      return response.trim();
    } catch (error) {
      console.warn("⚠️ Не удалось получить анализ от LLM:", error);
      return "Не удалось проанализировать ошибки автоматически. Проверьте логи выше.";
    }
  }
}
